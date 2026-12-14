import { describe, expect, test } from 'bun:test';
// Projectile sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';
import { Game } from '@/game/Game';

// SPEC-PROJ-17: retail BulletClass shrapnel 0x46A310 (asm 179225-179237) admits a ring-cell
// occupier O only when O != Owner, Owner != null and !Owner->House->IsAlliedWith(O)
// (0x4F9A90, asked from the Owner's side only). Owner is bullet+0xB0, the shooter; for a
// sub-bullet the parent's shooter (c:84823-84830). The bullet's target gets no exemption.
const SPACE = (rx: number, ry: number) => ({ rx, ry, name: `${rx},${ry}` });

/** One-way alliance edges [from, to]: `from` counts `to` as allied. */
type Edges = [string, string][];

function fragmentTargets(opts: {
    target: any;
    occupants: any[]; // each placed on its own tile east of the detonation tile
    edges: Edges;
    firer?: any; // the bullet's own shooter (fromObject)
    inherited?: any; // a sub-bullet's parent shooter (inheritedOwner)
    fromPlayer: string; // the house the bullet was launched for
    isShrapnel?: boolean;
    firerExpired?: boolean; // the shooter died or went into limbo while the bullet flew
}) {
    const tiles = [SPACE(10, 10), ...opts.occupants.map((_, i) => SPACE(11 + i, 10))];
    const byCoords = new Map(tiles.map(t => [`${t.rx},${t.ry}`, t]));
    const occupantOf = new Map(tiles.slice(1).map((t, i) => [t, opts.occupants[i]]));
    const tileOf = new Map(tiles.slice(1).map((t, i) => [opts.occupants[i], t]));
    // a fragment aims at its occupier's tile (createTarget(..., obj.tile))
    opts.occupants.forEach((o, i) => { o.tile = tiles[i + 1]; });
    // A fragment counts as picked only when it was created before the random remainder
    // started: the remainder draws random numbers after the ring walk queried occupiers.
    let occupancyQueried = false;
    let randomPhase = false;
    const picked: any[] = [];
    const p: any = Object.create(Projectile.prototype);
    p.rules = { shrapnelCount: 10, shrapnelWeapon: 'Frag' };
    if (opts.firer) p.fromObject = opts.firer;
    if (opts.inherited) p.inheritedOwner = opts.inherited;
    p.isShrapnel = opts.isShrapnel ?? false;
    p.fromPlayer = opts.fromPlayer;
    p.fromWeapon = { type: WeaponType.Primary, rules: { rof: 1, damage: 1, limboLaunch: false }, warhead: { rules: { sonic: true }, canDamage: () => true }, projectileRules: { isAntiAir: false } };
    p.baseDamageMultiplier = 1;
    p.veteranDamageMult = 1;
    p.position = { tile: tiles[0] };
    Object.defineProperty(p, 'tile', { get: () => tiles[0] });
    Object.defineProperty(p, 'tileElevation', { get: () => 0 });
    p.collisionHelper = { computeDetonationZone: () => 0 };
    p.target = { obj: opts.target, tile: tiles[0] };
    p.createSubProjectile = (_g: any, t: any) => {
        if (!randomPhase) picked.push(t);
    };
    const isAlliedWith = (house: string, other: string) => opts.edges.some(([a, b]) => a === house && b === other);
    const alliances = {
        isAlliedWith,
        // mutual: both directions present (the old filter read this one)
        areAllied: (a: string, b: string) => isAlliedWith(a, b) && isAlliedWith(b, a),
    };
    const game: any = {
        destroyObject: () => undefined,
        isValidTarget: () => true,
        generateRandomInt: () => {
            if (occupancyQueried) randomPhase = true;
            return 0;
        },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        alliances,
        // The real Game.isAlliedWithObject (directed, source's house to target's house), so a
        // flip of its direction in Game.ts turns this suite red.
        isAlliedWithObject: (source: any, target: any) =>
            Game.prototype.isAlliedWithObject.call({ alliances } as any, source, target),
        rules: {
            getWeapon: () => ({ name: 'Frag', projectile: 'FragProj', range: 3, minimumRange: 0 }),
            getProjectile: () => ({ isAntiAir: false }),
            combatDamage: {}, general: { prism: { type: 'GAPRIS' } },
        },
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => byCoords.get(`${x},${y}`) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: {
                getObjectsOnTileByLayer: (t: any) => {
                    occupancyQueried = true;
                    return occupantOf.has(t) ? [occupantOf.get(t)] : [];
                },
            },
            getGroundObjectsOnTile: () => [],
        },
    };
    if (opts.firerExpired) {
        p.expireOwner(opts.firer);
    }
    p.detonate(game);
    return {
        /** Objects picked as fragment targets (technos; terrain is aimed at its tile). */
        objs: picked.filter(t => t.obj).map(t => t.obj),
        /** Whether a picked fragment was aimed at this occupier's tile. */
        tilePicked: (occupant: any) => picked.some(t => t.tile === tileOf.get(occupant)),
    };
}

const techno = (owner: string) => ({
    owner, isTechno: () => true, isTerrain: () => false, isInfantry: () => false, isBuilding: () => false,
});
const tree = () => ({ isTechno: () => false, isTerrain: () => true, isInfantry: () => false, isBuilding: () => false });

describe('shrapnel target filter (SPEC-PROJ-17, retail 0x46A310)', () => {
    test('1.9i AC-1: an occupier of the bullet owner\'s house is skipped', () => {
        const shooter = techno('me');
        const mine = techno('me');
        const enemy = techno('enemy');
        const hit = fragmentTargets({ target: techno('enemy'), occupants: [mine, enemy], edges: [], firer: shooter, fromPlayer: 'me' });
        expect(hit.objs).not.toContain(mine);
        expect(hit.objs).toContain(enemy);
    });

    test('1.9i AC-1: the shooter itself standing in a ring cell is skipped', () => {
        const shooter = techno('me');
        const enemy = techno('enemy');
        const hit = fragmentTargets({ target: techno('enemy'), occupants: [shooter, enemy], edges: [], firer: shooter, fromPlayer: 'me' });
        expect(hit.objs).not.toContain(shooter);
        expect(hit.objs).toContain(enemy);
    });

    test('1.9i AC-2: an occupier whose house the owner\'s house counts as allied is skipped', () => {
        const friend = techno('friend');
        const enemy = techno('enemy');
        // one-way edge from the owner's side is enough
        const hit = fragmentTargets({ target: techno('enemy'), occupants: [friend, enemy], edges: [['me', 'friend']], firer: techno('me'), fromPlayer: 'me' });
        expect(hit.objs).not.toContain(friend);
        expect(hit.objs).toContain(enemy);
    });

    test('1.9i AC-3: an occupier whose house alone counts the owner as allied can be picked', () => {
        // 'fan' counts 'me' as allied, 'me' does not count 'fan'. The bullet is aimed at a fan unit.
        const fanTarget = techno('fan');
        const fanBystander = techno('fan');
        const hit = fragmentTargets({ target: fanTarget, occupants: [fanBystander], edges: [['fan', 'me']], firer: techno('me'), fromPlayer: 'me' });
        expect(hit.objs).toContain(fanBystander);
    });

    test('1.9i AC-4: an ally of the target\'s house that the owner does not count as allied can be picked', () => {
        const victimAlly = techno('enemyFriend');
        const hit = fragmentTargets({
            target: techno('enemy'), occupants: [victimAlly],
            edges: [['enemy', 'enemyFriend'], ['enemyFriend', 'enemy']], firer: techno('me'), fromPlayer: 'me',
        });
        expect(hit.objs).toContain(victimAlly);
    });

    test('1.9i AC-5: a bullet with no owner picks no occupier, techno or terrain', () => {
        const enemy = techno('enemy');
        const oak = tree();
        const hit = fragmentTargets({ target: techno('third'), occupants: [enemy, oak], edges: [], fromPlayer: 'me' });
        expect(hit.objs).toEqual([]);
        expect(hit.tilePicked(enemy)).toBe(false);
        expect(hit.tilePicked(oak)).toBe(false);
    });

    test('1.9i AC-6: the bullet\'s own target in a ring cell can be picked', () => {
        const victim = techno('enemy');
        const hit = fragmentTargets({ target: victim, occupants: [victim], edges: [], firer: techno('me'), fromPlayer: 'me' });
        expect(hit.objs).toContain(victim);
    });

    test('1.9i AC-7: a sub-bullet filters by the parent\'s shooter', () => {
        const parentShooter = techno('me');
        const mine = techno('me');
        const enemy = techno('enemy');
        const hit = fragmentTargets({
            target: techno('enemy'), occupants: [mine, enemy], edges: [],
            inherited: parentShooter, fromPlayer: 'me', isShrapnel: true,
        });
        expect(hit.objs).not.toContain(mine);
        expect(hit.objs).toContain(enemy);
    });

    test('1.9i AC-8: an owner that changed house in flight filters by its current house', () => {
        // launched for 'me', the shooter now belongs to 'captor'
        const shooter = techno('captor');
        const formerMate = techno('me');
        const captorMate = techno('captor');
        const hit = fragmentTargets({ target: techno('third'), occupants: [formerMate, captorMate], edges: [], firer: shooter, fromPlayer: 'me' });
        expect(hit.objs).toContain(formerMate);
        expect(hit.objs).not.toContain(captorMate);
    });

    test('1.9h AC-12: a bullet whose shooter died in flight picks no occupier', () => {
        // Retail PointerExpired 0x4684E0 nulls +0xB0 when the shooter leaves (c:83357-83359),
        // so the ring walk sees Owner == null and admits nobody (c:84937-84961).
        const shooter = techno('me');
        const enemy = techno('enemy');
        const oak = tree();
        const hit = fragmentTargets({ target: techno('enemy'), occupants: [enemy, oak], edges: [], firer: shooter, fromPlayer: 'me', firerExpired: true });
        expect(hit.objs).toEqual([]);
        expect(hit.tilePicked(enemy)).toBe(false);
        expect(hit.tilePicked(oak)).toBe(false);
    });

    test('1.9i AC-9: with an owner, a terrain occupier can be picked, the targeted tree included', () => {
        const oak = tree();
        const hit = fragmentTargets({ target: oak, occupants: [oak], edges: [], firer: techno('me'), fromPlayer: 'me' });
        expect(hit.tilePicked(oak)).toBe(true);
    });
});
