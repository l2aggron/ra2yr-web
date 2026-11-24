import { describe, expect, test } from 'bun:test';
// Projectile sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';

// SPEC-PROJ-17: retail BulletClass shrapnel 0x46A310 admits an occupier only when it is
// not the bullet's target (bullet+0xB0) and not allied with the target's house.
const SPACE = (rx: number, ry: number) => ({ rx, ry, name: `${rx},${ry}` });

function fragmentTargets(opts: {
    target: any;
    occupants: any[]; // each placed on its own tile east of the detonation tile
    allied: (a: any, b: any) => boolean;
    firer: any;
}) {
    const tiles = [SPACE(10, 10), ...opts.occupants.map((_, i) => SPACE(11 + i, 10))];
    const byCoords = new Map(tiles.map(t => [`${t.rx},${t.ry}`, t]));
    const occupantOf = new Map(tiles.slice(1).map((t, i) => [t, opts.occupants[i]]));
    const created: any[] = [];
    const p: any = Object.create(Projectile.prototype);
    p.rules = { shrapnelCount: 10, shrapnelWeapon: 'Frag' };
    p.fromObject = opts.firer;
    p.fromPlayer = opts.firer.owner;
    p.fromWeapon = { type: WeaponType.Primary, rules: { rof: 1, damage: 1, limboLaunch: false }, warhead: { rules: { sonic: true }, canDamage: () => true }, projectileRules: { isAntiAir: false } };
    p.baseDamageMultiplier = 1;
    p.veteranDamageMult = 1;
    p.position = { tile: tiles[0] };
    Object.defineProperty(p, 'tile', { get: () => tiles[0] });
    Object.defineProperty(p, 'tileElevation', { get: () => 0 });
    p.collisionHelper = { computeDetonationZone: () => 0 };
    p.target = { obj: opts.target, tile: tiles[0] };
    p.createSubProjectile = (_g: any, t: any) => created.push(t);
    const game: any = {
        destroyObject: () => undefined,
        isValidTarget: () => true,
        generateRandomInt: () => 0,
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        alliances: { areAllied: opts.allied },
        rules: {
            getWeapon: () => ({ name: 'Frag', projectile: 'FragProj', range: 3, minimumRange: 0 }),
            getProjectile: () => ({ isAntiAir: false }),
            combatDamage: {}, general: { prism: { type: 'GAPRIS' } },
        },
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => byCoords.get(`${x},${y}`) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getObjectsOnTileByLayer: (t: any) => (occupantOf.has(t) ? [occupantOf.get(t)] : []) },
            getGroundObjectsOnTile: () => [],
        },
    };
    p.detonate(game);
    return created.filter(t => t.obj).map(t => t.obj);
}

const techno = (owner: string) => ({
    owner, isTechno: () => true, isTerrain: () => false, isInfantry: () => false, isBuilding: () => false,
});
const alliedSides = (pairs: [string, string][]) => (a: string, b: string) =>
    a === b || pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

describe('shrapnel target filter (SPEC-PROJ-17, retail 0x46A310)', () => {
    test('AC-1: the bullet\'s own target is never a fragment target', () => {
        const victim = techno('enemy');
        const bystander = techno('third');
        const hit = fragmentTargets({ target: victim, occupants: [victim, bystander], allied: alliedSides([]), firer: techno('me') });
        expect(hit).not.toContain(victim);
        expect(hit).toContain(bystander);
    });

    test('AC-2: an ally of the target\'s house is skipped even when the firer is not allied to it', () => {
        const victim = techno('enemy');
        const victimAlly = techno('enemyFriend');
        const hit = fragmentTargets({ target: victim, occupants: [victimAlly], allied: alliedSides([['enemy', 'enemyFriend']]), firer: techno('me') });
        expect(hit).not.toContain(victimAlly);
    });

    test('AC-3: the firer\'s own unit near the target can be picked unless allied with the target\'s house', () => {
        const victim = techno('enemy');
        const mine = techno('me');
        const mineAllied = techno('meFriend');
        const allied = alliedSides([['me', 'meFriend']]);
        const hit = fragmentTargets({ target: victim, occupants: [mine, mineAllied], allied, firer: techno('me') });
        expect(hit).toContain(mine);
        expect(hit).toContain(mineAllied);
        const hit2 = fragmentTargets({ target: victim, occupants: [mine], allied: alliedSides([['me', 'enemy']]), firer: techno('me') });
        expect(hit2).not.toContain(mine);
    });

    test('a target with no owner (a tree) spares no bystander', () => {
        const bystander = techno('third');
        // A terrain fragment is aimed at the tile, not the object (createTarget(undefined, tile)),
        // so this helper, which lists target objects, cannot see whether the tree target itself
        // was skipped; only the bystander half is asserted.
        const tree = { isTechno: () => false, isTerrain: () => true, isBuilding: () => false };
        const hit = fragmentTargets({ target: tree, occupants: [bystander], allied: alliedSides([]), firer: techno('me') });
        expect(hit).toContain(bystander);
    });
});
