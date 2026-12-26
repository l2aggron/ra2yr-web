import { describe, expect, test } from 'bun:test';
// Weapon sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Vector3 } from '@/game/math/Vector3';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { EventType } from '@/game/event/EventType';
import { DiskLaserTrait } from '@/game/trait/DiskLaserTrait';

// Task yr-disk-spin-and-laser, AC-5..AC-8 (SPEC-LASER-7, -10, -11).
// Retail TechnoClass::FireWeapon 0x6FDD50 (gamemd.exe.c:633277-633294) builds a
// DiskLaserClass for a DiskLaser weapon and returns without a bullet; the hit
// is MapClass::DamageArea 0x489280 called from the last step of
// DiskLaserClass::Update 0x4A7340 (.c:140756), 16 frames after the first, and
// a link cancelled before then (target gone, out of Range, firer crashing)
// never hits.

const LEPTONS = 256;
const RANGE_TILES = 7;

function scenario(options: { targetIsBuilding?: boolean; targetAt?: number } = {}) {
    const detonations: any[] = [];
    const projectiles: any[] = [];
    const events: any[] = [];
    const warhead = { rules: {}, detonate: (...args: any[]) => detonations.push({ tick: game.currentTick, args }) };
    // A stock [Normal] house: ROF and firepower multipliers 1.0 (SPEC-DIFF-5/6).
    const owner = { name: 'yuri', removeOwnedObject() { }, rofMultiplier: 1, firepowerMultiplier: 1 };
    const disc: any = {
        id: 1, name: 'DISK', owner, zone: ZoneType.Air, isSpawned: true, isDestroyed: false, isDisposed: false, isCrashing: false,
        rules: { burst: 1, distributedFire: false, radialFireSegments: 0 },
        art: { turretOffset: 0 },
        direction: 0, turretTrait: { facing: 0 },
        crateBonuses: { firepower: 1 },
        position: { worldPosition: new Vector3(1000, 600, 1000), getMapPosition: () => ({ x: 1000, y: 1000 }) },
        isUnit: () => true, isVehicle: () => true, isAircraft: () => false, isInfantry: () => false, isBuilding: () => false, isTechno: () => true,
    };
    // Cells are created on demand, one object per (rx, ry), like the map's own.
    const cells = new Map<string, any>();
    const cellAt = (x: number, z: number) => {
        const rx = Math.floor(x / LEPTONS), ry = Math.floor(z / LEPTONS);
        const key = `${rx},${ry}`;
        if (!cells.has(key)) cells.set(key, { rx, ry, z: 0, terrainType: -1 });
        return cells.get(key);
    };
    const victim: any = {
        id: 2, name: 'HTNK', isSpawned: true, isDestroyed: false, isDisposed: false, tileElevation: 0,
        isBuilding: () => !!options.targetIsBuilding,
        getFoundation: () => ({ width: 3, height: 3 }),
    };
    /** Move the victim: its coordinates and the cell it stands in (a building's centre cell). */
    const moveVictim = (x: number, z: number) => {
        victim.position = { worldPosition: new Vector3(x, 0, z) };
        victim.tile = cellAt(x - (options.targetIsBuilding ? LEPTONS : 0), z - (options.targetIsBuilding ? LEPTONS : 0));
        victim.centerTile = cellAt(x, z);
    };
    moveVictim(1000 + (options.targetAt ?? 5 * LEPTONS), 1000);
    const tile = options.targetIsBuilding ? victim.centerTile : victim.tile;
    // Like Target: the cell is taken once, when the order is given.
    const target: any = { obj: victim, tile, getWorldCoords: () => victim.position.worldPosition, getBridge: () => undefined };
    const rules: any = {
        name: 'DiskLaser', damage: 90, rof: 80, range: RANGE_TILES, burst: 1, diskLaser: true, laserDuration: 15,
        report: ['FloatingDiscAttack'],
    };
    const weapon = new Weapon(WeaponType.Primary, disc, rules, warhead as any, { name: 'InvisibleAll' } as any, new FlhCoords([0, 0, 75]), {} as any);
    const diskLaserTrait = new DiskLaserTrait();
    const fakeProjectile = {
        isAircraft: () => false, tileElevation: 0,
        position: {
            tile, tileElevation: 0, worldPosition: new Vector3(1000, 600, 1000),
            moveToLeptons() { }, moveByLeptons() { }, moveByLeptons3() { },
        },
    };
    const game: any = {
        currentTick: 100,
        events: { dispatch: (event: any) => events.push({ tick: game.currentTick, event }) },
        map: { isWithinHardBounds: () => true, tileOccupation: { getBridgeOverlayOnTile: () => undefined } },
        diskLaserTrait,
        createProjectile: () => { projectiles.push(game.currentTick); return fakeProjectile; },
        spawnObject() { },
        generateRandomInt: (min: number) => min,
    };
    /** One game frame: the firer's own update is over, then the game-level traits tick. */
    const frame = (beforeLinks?: () => void) => {
        beforeLinks?.();
        diskLaserTrait[NotifyTick.onTick](game);
        game.currentTick++;
    };
    /** A hit is a DamageArea call, or a bullet launched to carry one. */
    const hitTicks = () => [...projectiles, ...detonations.map((d) => d.tick)];
    const steps = () => events.filter((e) => e.event.type === EventType.DiskLaserStep);
    return { disc, victim, target, weapon, game, frame, hitTicks, detonations, steps, diskLaserTrait, moveVictim, events };
}

describe('the DiskLaser link applies its hit at step 8 (SPEC-LASER-11)', () => {
    test('firing launches no bullet and hits nothing; the hit lands 16 frames after the first ring step', () => {
        const s = scenario();
        const fireTick = s.game.currentTick;
        s.frame(() => s.weapon.fire(s.target, s.game));
        expect(s.hitTicks()).toEqual([]);
        for (let i = 0; i < 20; i++) s.frame();
        expect(s.hitTicks()).toEqual([fireTick + 16]);
        const stepTicks = s.steps().map((e) => e.tick);
        expect(stepTicks).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16].map((t) => fireTick + t));
        const final = s.steps().filter((e) => e.event.final);
        expect(final.map((e) => e.tick)).toEqual([fireTick + 16]);
        expect(s.diskLaserTrait.getLinks().length).toBe(0);
    });

    test('the hit is DamageArea at the target as it stands at step 8, with the shot damage, the firer, and no explosion anim', () => {
        const s = scenario();
        s.frame(() => s.weapon.fire(s.target, s.game));
        for (let i = 0; i < 10; i++) s.frame();
        const orderCell = s.target.tile;
        s.moveVictim(1000 + 6 * LEPTONS, 1200);
        expect(s.victim.tile).not.toBe(orderCell);
        for (let i = 0; i < 10; i++) s.frame();
        expect(s.detonations.length).toBe(1);
        const [, damage, tile, elevation, centre, , , target, info, friendly, smudge, spread, storm, explodeAnim] = s.detonations[0].args;
        expect(damage).toBe(90);
        // The cell the target stands in at step 8, not the one it stood in when
        // the order was given: with no CellSpread that is the only cell searched.
        expect(tile).toBe(s.victim.tile);
        expect(elevation).toBe(0);
        expect([centre.x, centre.z]).toEqual([1000 + 6 * LEPTONS, 1200]);
        expect(target).toBe(s.target);
        expect(info.obj).toBe(s.disc);
        expect(info.player).toBe(s.disc.owner);
        expect([friendly, smudge, spread, storm, explodeAnim]).toEqual([false, undefined, undefined, false, false]);
        const beam = s.steps().find((e) => e.event.final)!.event.segments[0];
        expect([beam.to.x, beam.to.z]).toEqual([1000 + 6 * LEPTONS, 1200]);
        expect(beam.durationTicks).toBe(15);
        expect(beam.endIntensity).toBe(0);
    });

    test('a building that moved (or a centre cell that changed) is hit in its centre cell of the moment', () => {
        const s = scenario({ targetIsBuilding: true });
        s.frame(() => s.weapon.fire(s.target, s.game));
        s.moveVictim(1000 + 5 * LEPTONS, 1000 + 2 * LEPTONS);
        for (let i = 0; i < 20; i++) s.frame();
        expect(s.detonations[0].args[2]).toBe(s.victim.centerTile);
        expect(s.detonations[0].args[2]).not.toBe(s.target.tile);
    });

    test('a firer off the hard map bounds fires nothing, as the bullet path refuses', () => {
        const s = scenario();
        s.game.map.isWithinHardBounds = () => false;
        s.frame(() => s.weapon.fire(s.target, s.game));
        for (let i = 0; i < 20; i++) s.frame();
        expect(s.hitTicks()).toEqual([]);
        expect(s.diskLaserTrait.getLinks().length).toBe(0);
        expect(s.events.length).toBe(0);
    });

    test('a promoted firer with a firepower crate carries both multipliers into the hit', () => {
        const s = scenario();
        s.disc.crateBonuses.firepower = 2;
        s.disc.veteranTrait = { getVeteranRofMultiplier: () => 1, getVeteranDamageMultiplier: () => 1.5 };
        s.frame(() => s.weapon.fire(s.target, s.game));
        for (let i = 0; i < 20; i++) s.frame();
        expect(s.detonations.map((d) => d.args[1])).toEqual([90 * 2 * 1.5]);
    });
});

describe('a DiskLaser link cancelled mid-sweep never hits (SPEC-LASER-7)', () => {
    test('the target dies mid-sweep: no hit, no beam, the link is gone', () => {
        const s = scenario();
        s.frame(() => s.weapon.fire(s.target, s.game));
        for (let i = 0; i < 7; i++) s.frame();
        s.victim.isDestroyed = true;
        for (let i = 0; i < 20; i++) s.frame();
        expect(s.hitTicks()).toEqual([]);
        expect(s.steps().some((e) => e.event.final)).toBe(false);
        expect(s.diskLaserTrait.getLinks().length).toBe(0);
    });

    test('the target leaves the weapon Range mid-sweep: no hit', () => {
        const s = scenario();
        s.frame(() => s.weapon.fire(s.target, s.game));
        for (let i = 0; i < 7; i++) s.frame();
        s.victim.position.worldPosition = new Vector3(1000 + RANGE_TILES * LEPTONS + 1, 0, 1000);
        for (let i = 0; i < 20; i++) s.frame();
        expect(s.hitTicks()).toEqual([]);
        expect(s.diskLaserTrait.getLinks().length).toBe(0);
    });

    test('the firer is destroyed, or starts crashing, mid-sweep: no hit', () => {
        for (const kill of [(disc: any) => { disc.isDestroyed = true; }, (disc: any) => { disc.isCrashing = true; }]) {
            const s = scenario();
            s.frame(() => s.weapon.fire(s.target, s.game));
            for (let i = 0; i < 7; i++) s.frame();
            kill(s.disc);
            for (let i = 0; i < 20; i++) s.frame();
            expect(s.hitTicks()).toEqual([]);
        }
    });

    test('the range is flat from an airborne firer, and a building counts 64 leptons closer per foundation cell', () => {
        // 7 tiles + 6 cells * 64 = 2176 leptons: a 3x3 building just inside is still hit.
        const inside = scenario({ targetIsBuilding: true, targetAt: RANGE_TILES * LEPTONS + 6 * 64 });
        inside.frame(() => inside.weapon.fire(inside.target, inside.game));
        for (let i = 0; i < 20; i++) inside.frame();
        expect(inside.detonations.length).toBe(1);
        const outside = scenario({ targetIsBuilding: true, targetAt: RANGE_TILES * LEPTONS + 6 * 64 + 1 });
        outside.frame(() => outside.weapon.fire(outside.target, outside.game));
        for (let i = 0; i < 20; i++) outside.frame();
        expect(outside.detonations.length).toBe(0);
    });
});

describe('the ring follows the firer (SPEC-LASER-10)', () => {
    test('every step centres its segments on the firer FLH where the firer is at that step', () => {
        const s = scenario();
        s.frame(() => s.weapon.fire(s.target, s.game));
        s.frame();
        s.disc.position.worldPosition = new Vector3(1300, 600, 1100);
        s.frame();
        const [first, second] = s.steps().map((e) => e.event);
        const centreOf = (event: any) => {
            const xs = event.segments.flatMap((g: any) => [g.from, g.to]);
            return xs.map((p: any) => (Math.hypot(p.x - (event === first ? 1000 : 1300), p.z - (event === first ? 1000 : 1100))));
        };
        // The table rounds to whole leptons, so a point sits within 1 of 240.
        expect(centreOf(first).every((r: number) => Math.abs(r - 240) < 1)).toBe(true);
        expect(centreOf(second).every((r: number) => Math.abs(r - 240) < 1)).toBe(true);
        expect(first.segments[0].from.y).toBe(600 + 75);
        expect(second.segments.map((g: any) => g.endIntensity)).toEqual([0.5, 0.5]);
        expect(second.segments.map((g: any) => g.durationTicks)).toEqual([7, 7]);
    });
});
