import { describe, expect, test } from 'bun:test';
// Weapon sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first settles it.
import '@/game/gameobject/trait/HarvesterTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Vector3 } from '@/game/math/Vector3';
import { Techno } from '@/game/gameobject/Techno';
import { ObjectType } from '@/engine/type/ObjectType';

// Task yr-gattling-building-decay-grace, AC-1..AC-3.
// Retail keeps the frame of the last launched bullet on the techno
// (TechnoClass+0x120 LastFireBulletFrame): the constructor writes -100
// (gamemd.exe.asm:1304056) and TechnoClass::FireWeapon 0x6FDD50 writes
// CurrentFrame only once a bullet is out (asm:1323781-1323782). A DiskLaser
// weapon returns before that, with no bullet.

const SHOT_TICK = 250;

function scenario(options: { diskLaser?: boolean; drain?: boolean; spawnFails?: boolean; offMap?: boolean } = {}) {
    const projectiles: number[] = [];
    const diskLinks: number[] = [];
    const drains: number[] = [];
    const firer: any = {
        id: 1, name: 'YAGGUN', owner: { removeOwnedObject() { } },
        isDestroyed: false,
        lastFireTick: -100,
        rules: { burst: 1, distributedFire: false, radialFireSegments: 0 },
        art: { turretOffset: 0 },
        direction: 0, turretTrait: { facing: 0 },
        crateBonuses: { firepower: 1 },
        position: { worldPosition: new Vector3(1000, 0, 1000), getMapPosition: () => ({ x: 1000, y: 1000 }) },
        isUnit: () => false, isVehicle: () => false, isAircraft: () => false, isInfantry: () => false, isBuilding: () => true, isTechno: () => true,
        getFoundationCenterOffset: () => ({ x: 0, y: 0 }),
    };
    if (options.drain) {
        firer.drainTrait = { startDrain: () => drains.push(game.currentTick) };
    }
    if (options.spawnFails) {
        firer.airSpawnTrait = { prepareLaunch: () => null, availableSpawns: 0 };
    }
    const victim: any = { id: 2, isTechno: () => true, owner: {} };
    const target: any = { obj: victim, tile: { rx: 5, ry: 4 } };
    const rules: any = {
        name: 'AGGattling', damage: 20, rof: 20, range: 6, burst: 1,
        diskLaser: !!options.diskLaser, drainWeapon: !!options.drain, spawner: !!options.spawnFails,
    };
    const weapon = new Weapon(WeaponType.Primary, firer, rules, { rules: {} } as any, { name: 'InvisibleLow' } as any, new FlhCoords([0, 0, 0]), {} as any);
    const fakeProjectile = {
        isAircraft: () => false, tileElevation: 0,
        position: {
            tile: target.tile, tileElevation: 0, worldPosition: new Vector3(1000, 0, 1000),
            moveToLeptons() { }, moveByLeptons() { }, moveByLeptons3() { },
        },
    };
    const game: any = {
        currentTick: SHOT_TICK,
        events: { dispatch() { } },
        map: { isWithinHardBounds: () => !options.offMap },
        diskLaserTrait: { fire: () => diskLinks.push(game.currentTick) },
        createProjectile: () => { projectiles.push(game.currentTick); return fakeProjectile; },
        spawnObject() { },
        generateRandomInt: (min: number) => min,
    };
    return { firer, weapon, target, game, projectiles, diskLinks, drains };
}

describe('LastFireTick follows the launched bullet (AC-1)', () => {
    test('a shot that launches a bullet stamps the current tick on the firer', () => {
        const s = scenario();
        s.weapon.fire(s.target, s.game);
        expect(s.projectiles).toEqual([SHOT_TICK]);
        expect(s.firer.lastFireTick).toBe(SHOT_TICK);
        // A later shot moves it on.
        s.game.currentTick = SHOT_TICK + 30;
        s.weapon.expireCooldown();
        s.weapon.fire(s.target, s.game);
        expect(s.firer.lastFireTick).toBe(SHOT_TICK + 30);
    });
});

describe('a shot without a bullet leaves LastFireTick alone (AC-2)', () => {
    test('a DiskLaser link is no bullet', () => {
        const s = scenario({ diskLaser: true });
        s.weapon.fire(s.target, s.game);
        expect(s.diskLinks).toEqual([SHOT_TICK]);
        expect(s.firer.lastFireTick).toBe(-100);
    });
    test('a drain weapon only links the drain', () => {
        const s = scenario({ drain: true });
        s.weapon.fire(s.target, s.game);
        expect(s.drains).toEqual([SHOT_TICK]);
        expect(s.firer.lastFireTick).toBe(-100);
    });
    test('a spawner with nothing to launch fires nothing', () => {
        const s = scenario({ spawnFails: true });
        s.weapon.fire(s.target, s.game);
        expect(s.projectiles).toEqual([]);
        expect(s.firer.lastFireTick).toBe(-100);
    });
    test('a firer outside the map bounds launches nothing', () => {
        const s = scenario({ offMap: true });
        s.weapon.fire(s.target, s.game);
        expect(s.firer.lastFireTick).toBe(-100);
    });
});

describe('a new techno starts at LastFireTick -100 (AC-3)', () => {
    test('the constructor writes -100, as TechnoClass does', () => {
        const techno = new Techno(ObjectType.Building as any, 'YAGGUN', { cost: 1000, defaultToGuardArea: false } as any, {} as any);
        expect(techno.lastFireTick).toBe(-100);
    });
});
