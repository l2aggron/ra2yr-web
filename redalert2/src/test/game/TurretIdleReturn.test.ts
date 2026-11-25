import { describe, expect, test } from 'bun:test';
// Game/TechnoRules sit in an import cycle; loading HarvesterTrait first gives
// the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { TurretTrait, turretMayIdle } from '@/game/gameobject/trait/TurretTrait';
import { DriveLocomotor } from '@/game/gameobject/locomotor/DriveLocomotor';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-turret-idle-return, AC-1..AC-9.
// Retail UnitClass::UpdateRotation 0x736990, idle branch (loc_736B21, asm
// 1416680-1416781): with the turret not turning, no Target, no SpawnManager,
// not a deployed IsSimpleDeployer and `CurrentFrame - LastFireBulletFrame >=
// GuardAreaTargetingDelay + 5` (jge), the turret is asked to face the hull when
// the unit has no Destination, and the bearing of the Destination otherwise.

const GUARD_AREA_TARGETING_DELAY = 36;
// First frame the idle rule may act: GuardAreaTargetingDelay + 5.
const GRACE = GUARD_AREA_TARGETING_DELAY + 5;
const NOW = 1000;
const HULL = 90;

function makeGame(currentTick = NOW): any {
    return {
        currentTick,
        rules: { general: { guardAreaTargetingDelay: GUARD_AREA_TARGETING_DELAY } },
        map: { terrain: { getPassableSpeed: () => 1 } },
    };
}

function vehicle(options: { ticksSinceFire?: number; moving?: boolean } = {}) {
    const trait = new TurretTrait();
    const unit: any = {
        rules: { rot: 5, turretSpins: false, accelerates: false, speedType: 0 },
        direction: 0,
        lastFireTick: NOW - (options.ticksSinceFire ?? GRACE),
        isUnit: () => true,
        isVehicle: () => true,
        isBuilding: () => false,
        isInfantry: () => false,
        onBridge: false,
        tile: { rx: 0, ry: 0 },
        attackTrait: { currentTarget: undefined },
        moveTrait: { isIdle: () => !options.moving, baseSpeed: 0, maxSpeed: 0, velocity: new Vector3() },
        position: { getMapPosition: () => new Vector2(0, 0) },
        turretTrait: trait,
    };
    // The turret spawns on the hull at 0; the hull then turns away to HULL.
    (trait as any)[NotifySpawn.onSpawn](unit);
    unit.direction = HULL;
    const game = makeGame();
    return {
        unit,
        game,
        trait,
        tick: () => (trait as any)[NotifyTick.onTick](unit, game),
        desired: () => (trait as any).desiredFacing as number,
    };
}

describe('TurretTrait idle return (SPEC-TSPIN-5)', () => {
    test('AC-1: no target, idle, grace over -> the turret asks for the hull direction', () => {
        const v = vehicle({ ticksSinceFire: GRACE });
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-1: the turret keeps following the hull while it stays idle', () => {
        const v = vehicle({ ticksSinceFire: 500 });
        v.tick();
        expect(v.desired()).toBe(HULL);
        // Let the turret finish the turn, then turn the hull again.
        (v.trait as any).facing = HULL;
        v.unit.direction = 180;
        v.tick();
        expect(v.desired()).toBe(180);
    });

    test('AC-1: a unit that never fired (lastFireTick -100, as retail) is not held at spawn', () => {
        const v = vehicle();
        v.unit.lastFireTick = -100;
        v.game.currentTick = 0;
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-2: one tick before the grace ends the desired facing is unchanged; on the grace tick it turns', () => {
        const v = vehicle({ ticksSinceFire: GRACE - 1 });
        v.tick();
        expect(v.desired()).toBe(0);
        v.game.currentTick++;
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-3: an attack target holds the turret', () => {
        const v = vehicle();
        v.unit.attackTrait.currentTarget = { obj: {} };
        v.tick();
        expect(v.desired()).toBe(0);
        v.unit.attackTrait.currentTarget = undefined;
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-4: a turning turret is not given a new facing until it arrives', () => {
        const v = vehicle();
        (v.trait as any).desiredFacing = 45;
        v.tick();
        expect(v.desired()).toBe(45);
        (v.trait as any).facing = 45;
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-5: a deployed IsSimpleDeployer holds the turret', () => {
        const v = vehicle();
        v.unit.rules.isSimpleDeployer = true;
        let deployed = true;
        v.unit.deployerTrait = { isDeployed: () => deployed };
        v.tick();
        expect(v.desired()).toBe(0);
        deployed = false;
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-5: a deployed vehicle that is not IsSimpleDeployer still returns', () => {
        const v = vehicle();
        v.unit.deployerTrait = { isDeployed: () => true };
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-6: a spawner (airSpawnTrait) holds the turret', () => {
        const v = vehicle();
        v.unit.airSpawnTrait = {};
        v.tick();
        expect(v.desired()).toBe(0);
        delete v.unit.airSpawnTrait;
        v.tick();
        expect(v.desired()).toBe(HULL);
    });

    test('AC-7: a building turret does not run the idle rule', () => {
        const v = vehicle();
        v.unit.isVehicle = () => false;
        v.unit.isBuilding = () => true;
        v.tick();
        expect(v.desired()).toBe(0);
        expect(turretMayIdle(v.unit, v.game)).toBe(false);
    });

    test('a moving vehicle is left to its locomotor', () => {
        const v = vehicle({ moving: true });
        v.tick();
        expect(v.desired()).toBe(0);
    });

    test('a TurretSpins turret keeps spinning, the idle rule does not touch it', () => {
        const v = vehicle();
        v.unit.rules.turretSpins = true;
        v.unit.rules.rot = 100;
        v.tick();
        expect(v.desired()).toBe((8 * 360) / 256);
        // Between ticks the turret has arrived; the gate still refuses it, so
        // DriveLocomotor never aims a spinning turret either.
        expect(v.trait.isRotating()).toBe(false);
        expect(turretMayIdle(v.unit, v.game)).toBe(false);
    });
});

describe('DriveLocomotor turret on the move (SPEC-TSPIN-6)', () => {
    const waypoint = new Vector2(0, 256);
    const destination = new Vector2(256, 0);
    const destinationFacing = FacingUtil.fromMapCoords(new Vector2(256, 0));
    const waypointFacing = FacingUtil.fromMapCoords(new Vector2(0, 256));

    test('AC-8: no target, grace over -> the turret faces the destination, not the waypoint', () => {
        expect(destinationFacing).not.toBe(waypointFacing);
        const v = vehicle({ moving: true, ticksSinceFire: GRACE });
        new DriveLocomotor(v.game).tick(v.unit, waypoint, destination);
        expect(v.desired()).toBe(destinationFacing);
    });

    test('AC-9: no target, fired fewer than 41 ticks ago -> the desired facing is unchanged', () => {
        const v = vehicle({ moving: true, ticksSinceFire: GRACE - 1 });
        new DriveLocomotor(v.game).tick(v.unit, waypoint, destination);
        expect(v.desired()).toBe(0);
        v.game.currentTick++;
        new DriveLocomotor(v.game).tick(v.unit, waypoint, destination);
        expect(v.desired()).toBe(destinationFacing);
    });

    test('an attack target is aimed at regardless of the grace', () => {
        const v = vehicle({ moving: true, ticksSinceFire: 0 });
        v.unit.attackTrait.currentTarget = {
            obj: { position: { getMapPosition: () => new Vector2(-256, 0) } },
        };
        new DriveLocomotor(v.game).tick(v.unit, waypoint, destination);
        expect(v.desired()).toBe(FacingUtil.fromMapCoords(new Vector2(-256, 0)));
    });

    test('a cell target (force-fire at ground) is aimed at while moving, regardless of the grace', () => {
        const v = vehicle({ moving: true, ticksSinceFire: 0 });
        v.unit.attackTrait.currentTarget = { obj: undefined, tile: { rx: -1, ry: 0 } };
        new DriveLocomotor(v.game).tick(v.unit, waypoint, destination);
        const unitPos = v.unit.position.getMapPosition();
        const expected = FacingUtil.fromMapCoords(new Vector2(-0.5 * 256 - unitPos.x, 0.5 * 256 - unitPos.y));
        expect(v.desired()).toBe(expected);
        expect(v.desired()).not.toBe(destinationFacing);
    });
});
