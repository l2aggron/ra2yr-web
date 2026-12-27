import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { LocomotorType } from '@/game/type/LocomotorType';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';
import { LocomotorFactory } from '@/game/gameobject/locomotor/LocomotorFactory';
import { DriveLocomotor } from '@/game/gameobject/locomotor/DriveLocomotor';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-drive-fraction-target (5.3zc, 5.5h merged in), AC-1..AC-14.
//
// Retail Drive (0x4B3C8D-0x4B3E02, asm 314537-314659) and Ship set the target
// of the speed fraction (locomotor +0x50) at every cell step, from the cell
// the unit enters next: the float32 land percent of its SpeedType, capped at
// 1.0, times TrackedUphill/WheeledUphill (higher ground) or
// TrackedDownhill/WheeledDownhill (lower ground), 0 replaced by 0.5, times 0.75
// at or below ConditionYellow. The fraction step 0x4B0F20 then walks the
// fraction to that target, and the speed (0x4DB1A0) is the fraction times the
// max speed with no land factor after it. Stop_Moving 0x4AFE00 caps the target
// at the float 0.3.
//
// [APOC] Speed and Locomotor and [DEST] Speed and Locomotor are verbatim from
// the retail rulesmd.ini (kflow/sources/gamemd-decompile/cache/rulesmd.ini).
// SpeedType is set explicitly (stock APOC gets Track from Crusher=yes). The
// other types are synthetic.
const TYPES = `[APOC]
; rulesmd.ini:7802
Speed=4
; rulesmd.ini:7821
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
SpeedType=Track
[JEEP]
Speed=4
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
SpeedType=Wheel
[ROLL]
Speed=7
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
SpeedType=Track
Accelerates=false
[DEST]
; rulesmd.ini:7093
Speed=6
; rulesmd.ini:7112
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C}
`;

const ini = new IniFile(TYPES);
const rulesOf = (name: string) => new TechnoRules(ObjectType.Vehicle, ini.getSection(name) as any, 0, {} as any);

const CELL = 256;
const FLOOR = Math.fround(0.3);
// Non-stock factors, so each of the four keys is told apart from the others.
const GENERAL = {
    trackedUphill: Math.fround(0.8),
    trackedDownhill: Math.fround(1.2),
    wheeledUphill: Math.fround(0.6),
    wheeledDownhill: Math.fround(1.1),
};
const ROAD_SPEED = 0.95;

type TileSpec = { speed?: number; z?: number };
type Step = {
    /** Fraction before and after this tick, the target at its start and end. */
    before: number;
    after: number;
    targetAtStart: number;
    target: number;
    moved: number;
    x: number;
};

function makeGame() {
    return {
        currentTick: 100,
        rules: {
            general: { ...GENERAL },
            audioVisual: { conditionYellow: 0.5 },
            getLandRules: (landType: LandType) => ({
                getSpeedModifier: () => (landType === LandType.Road ? ROAD_SPEED : 1),
            }),
        },
        map: {
            isWithinBounds: () => true,
            terrain: {
                // The mock does not cap at 1.0, so the locomotor's own cap is visible.
                getPassableSpeed: (tile: any) => tile.speed,
            },
        },
    };
}

function makeUnit(rules: TechnoRules, tiles: any[], position: Vector2, hitPoints = 100) {
    return {
        rules,
        direction: FacingUtil.fromMapCoords(new Vector2(1, 0)),
        tile: tiles[Math.floor(position.x / CELL)],
        onBridge: false,
        isInfantry: () => false,
        isVehicle: () => true,
        healthTrait: { getHitPoints: () => hitPoints, getMaxHitPoints: () => 100 },
        moveTrait: {
            maxSpeed: rules.speed,
            // A stand-in for the 0.75 damage factor other readers see: the
            // locomotor must not read it.
            baseSpeed: hitPoints <= 50 ? rules.speed * 0.75 : rules.speed,
            velocity: new Vector3(),
        },
        position: { getMapPosition: () => position.clone() },
    };
}

function makeTiles(specs: TileSpec[]) {
    return specs.map((spec, rx) => ({ rx, ry: 0, z: spec.z ?? 0, rampType: 0, speed: spec.speed ?? 1 }));
}

/**
 * Drive a unit from the centre of tile 0 to the centre of the last tile along
 * +x the way MoveTask does: one waypoint per cell, and a finished waypoint
 * re-enters tick() in the same game tick. `stopFromTick` passes isStopping to
 * every tick from that step on.
 */
function drive(rules: TechnoRules, specs: TileSpec[], opts: { hitPoints?: number; stopFromTick?: number } = {}) {
    const game = makeGame();
    const tiles = makeTiles(specs);
    const position = new Vector2(CELL / 2, CELL / 2);
    const unit: any = makeUnit(rules, tiles, position, opts.hitPoints);
    const locomotor: any = new LocomotorFactory(game as any).create(unit);
    const cells = specs.length - 1;
    const destination = new Vector2(cells * CELL + CELL / 2, CELL / 2);
    const path: any[] = [];
    for (let k = cells; k >= 1; k--) {
        path.push({ tile: tiles[k] });
    }
    const steps: Step[] = [];
    const targets: number[] = [];
    let open: Step | undefined;
    while (path.length) {
        const waypoint = locomotor.selectNextWaypoint(unit, path);
        targets.push(locomotor.speedTarget);
        const waypointLeptons = new Vector2(waypoint.tile.rx * CELL + CELL / 2, CELL / 2);
        expect(locomotor.onNewWaypoint(unit, waypointLeptons, destination)).toBeUndefined();
        for (let guard = 0; ; guard++) {
            if (guard > 5000) {
                throw new Error('the unit does not reach its waypoint');
            }
            if (!open) {
                open = { before: locomotor.speedFraction, after: NaN, targetAtStart: locomotor.speedTarget, target: NaN, moved: 0, x: 0 };
            }
            const stopping = opts.stopFromTick !== undefined && steps.length >= opts.stopFromTick;
            const { distance, done } = locomotor.tick(unit, waypointLeptons, destination, !path.length, stopping);
            position.x += distance.x;
            position.y += distance.z;
            open.moved += Math.abs(distance.x) + Math.abs(distance.z);
            unit.tile = tiles[Math.floor(position.x / CELL)];
            if (done) {
                break;
            }
            open.after = locomotor.speedFraction;
            open.target = locomotor.speedTarget;
            open.x = position.x;
            steps.push(open);
            open = undefined;
            game.currentTick++;
        }
        path.splice(path.indexOf(waypoint));
    }
    if (open) {
        open.after = locomotor.speedFraction;
        open.target = locomotor.speedTarget;
        open.x = position.x;
        steps.push(open);
    }
    expect(position.x).toBe(destination.x);
    return { steps, targets, locomotor };
}

/** One cell step from the centre of tile 0 into tile 1; returns the target. */
function targetInto(rules: TechnoRules, from: TileSpec, into: TileSpec, opts: { hitPoints?: number; onBridge?: boolean } = {}): number {
    const game = makeGame();
    const tiles = makeTiles([from, into]);
    const position = new Vector2(CELL / 2, CELL / 2);
    const unit: any = makeUnit(rules, tiles, position, opts.hitPoints);
    unit.onBridge = !!opts.onBridge;
    const locomotor: any = new LocomotorFactory(game as any).create(unit);
    locomotor.selectNextWaypoint(unit, [{ tile: tiles[1] }]);
    return locomotor.speedTarget;
}

const cells = (count: number, spec: TileSpec = {}): TileSpec[] => Array.from({ length: count }, () => ({ ...spec }));

describe('GeneralRules reads the slope keys (SPEC-LOCO-25)', () => {
    const REQUIRED = [
        'ParadropPlane=PDPLANE',
        'PrerequisitePower=GAPOWR',
        'PrerequisiteFactory=GAWEAP',
        'PrerequisiteBarracks=GAPILE',
        'PrerequisiteRadar=GAAIRC',
        'PrerequisiteTech=GATECH',
        'PrerequisiteProc=GAREFN',
    ].join('\n');
    const general = (extra: string) => {
        const rules = new GeneralRules();
        rules.readIni(new IniFile(`[General]\n${REQUIRED}\n${extra}\n`).getSection('General') as any);
        return rules;
    };

    test('AC-1: with the four keys absent each factor is 1.0', () => {
        const rules = general('');
        expect(rules.trackedUphill).toBe(1);
        expect(rules.trackedDownhill).toBe(1);
        expect(rules.wheeledUphill).toBe(1);
        expect(rules.wheeledDownhill).toBe(1);
    });

    test('AC-1: the stock lines (rulesmd.ini:401-404) read as float32', () => {
        const rules = general([
            'TrackedUphill=1.0       ; coefficient for tracked vehicle movement uphill',
            'TrackedDownhill=1.2      ; coefficient for tracked vehicle movement downhill',
            'WheeledUphill=1.0         ; coefficient for wheeled vehicle movement uphill',
            'WheeledDownhill=1.2     ; coefficient for wheeled vehicle movement downhill',
        ].join('\n'));
        expect(rules.trackedUphill).toBe(1);
        expect(rules.trackedDownhill).toBe(Math.fround(1.2));
        expect(rules.wheeledUphill).toBe(1);
        expect(rules.wheeledDownhill).toBe(Math.fround(1.2));
    });
});

describe('the target of the speed fraction (SPEC-LOCO-24, SPEC-LOCO-25)', () => {
    test('AC-2: a cell step sets the target to the float32 land percent of the next cell', () => {
        expect(targetInto(rulesOf('APOC'), {}, { speed: 0.7 })).toBe(Math.fround(0.7));
        expect(targetInto(rulesOf('APOC'), { speed: 0.7 }, { speed: 1 })).toBe(1);
        // The cell entered next decides, not the cell the unit stands on.
        expect(targetInto(rulesOf('JEEP'), { speed: 0.5 }, { speed: 0.9 })).toBe(Math.fround(0.9));
    });

    test('AC-2: a land percent above 1.0 is capped at 1.0', () => {
        expect(targetInto(rulesOf('APOC'), {}, { speed: 1.5 })).toBe(1);
    });

    test('AC-2: a level difference of 2 or more reads the Road percent', () => {
        // On a bridge the unit stands 4 levels above its cell's ground.
        expect(targetInto(rulesOf('APOC'), {}, { speed: 0.7 }, { onBridge: true })).toBe(Math.fround(ROAD_SPEED));
        // Two levels up: Road, and the uphill factor on top of it.
        expect(targetInto(rulesOf('APOC'), {}, { speed: 0.7, z: 2 })).toBe(Math.fround(ROAD_SPEED) * GENERAL.trackedUphill);
        expect(targetInto(rulesOf('APOC'), {}, { speed: 0.7, z: 1 })).not.toBe(Math.fround(ROAD_SPEED));
    });

    test('AC-7: higher ground takes TrackedUphill for Track and WheeledUphill for Wheel', () => {
        expect(targetInto(rulesOf('APOC'), {}, { z: 1 })).toBe(GENERAL.trackedUphill);
        expect(targetInto(rulesOf('JEEP'), {}, { z: 1 })).toBe(GENERAL.wheeledUphill);
        expect(targetInto(rulesOf('APOC'), {}, { z: 1, speed: 0.7 })).toBe(Math.fround(0.7) * GENERAL.trackedUphill);
    });

    test('AC-8: lower ground takes TrackedDownhill or WheeledDownhill after the 1.0 cap', () => {
        expect(targetInto(rulesOf('APOC'), { z: 1 }, { z: 0 })).toBe(GENERAL.trackedDownhill);
        expect(targetInto(rulesOf('JEEP'), { z: 1 }, { z: 0 })).toBe(GENERAL.wheeledDownhill);
        // 1.5 is capped first: the result is 1.2, not 1.8.
        expect(targetInto(rulesOf('APOC'), { z: 1 }, { z: 0, speed: 1.5 })).toBe(GENERAL.trackedDownhill);
        // Level ground takes no factor.
        expect(targetInto(rulesOf('APOC'), { z: 1 }, { z: 1 })).toBe(1);
    });

    test('AC-9: a land percent of 0 gives the target 0.5', () => {
        expect(targetInto(rulesOf('APOC'), {}, { speed: 0 })).toBe(0.5);
    });

    test('AC-10: at or below ConditionYellow the target takes 0.75', () => {
        expect(targetInto(rulesOf('APOC'), {}, {}, { hitPoints: 50 })).toBe(0.75);
        expect(targetInto(rulesOf('APOC'), {}, {}, { hitPoints: 51 })).toBe(1);
        expect(targetInto(rulesOf('APOC'), {}, { speed: 0.7 }, { hitPoints: 20 })).toBe(Math.fround(0.7) * 0.75);
    });

    test('AC-10: the damage factor is applied once per cell step, and the speed reads no other damage factor', () => {
        const rules = rulesOf('ROLL');
        const { steps, targets } = drive(rules, cells(4), { hitPoints: 40 });
        for (const target of targets) {
            expect(target).toBe(0.75);
        }
        for (const step of steps.slice(0, -1)) {
            expect(step.moved).toBeCloseTo(Math.floor(0.75 * rules.speed), 9);
        }
    });

    test('AC-12: a Ship-CLSID type built through LocomotorFactory takes the same target', () => {
        const rules = rulesOf('DEST');
        expect(rules.locomotor).toBe(LocomotorType.Ship);
        const game = makeGame();
        const tiles = makeTiles([{}, { speed: 0.7 }]);
        const unit: any = makeUnit(rules, tiles, new Vector2(CELL / 2, CELL / 2));
        const locomotor: any = new LocomotorFactory(game as any).create(unit);
        expect(locomotor).toBeInstanceOf(DriveLocomotor);
        locomotor.selectNextWaypoint(unit, [{ tile: tiles[1] }]);
        expect(locomotor.speedTarget).toBe(Math.fround(0.7));
    });
});

describe('the fraction step walks to the target (SPEC-LOCO-29, SPEC-LOCO-32, SPEC-LOCO-35)', () => {
    test('AC-3: below the target the fraction rises by AccelerationFactor up to the target', () => {
        const rules = rulesOf('APOC');
        const target = Math.fround(0.7);
        const { steps } = drive(rules, cells(12, { speed: 0.7 }));
        expect(steps[0].before).toBe(0);
        const rising = steps.filter((step) => step.before < target && step.after > step.before);
        // 0 -> 0.7f at 0.03 a tick: 23 full steps and one capped step.
        expect(rising.length).toBe(24);
        expect(rising[22].after).toBeLessThan(target);
        for (const step of rising) {
            expect(step.after).toBe(Math.min(step.before + 0.03, target));
        }
        expect(Math.max(...steps.map((step) => step.after))).toBe(target);
    });

    test('AC-4: above the target, outside the slowdown zone, the fraction falls by N x DeaccelerationFactor down to the target', () => {
        const rules = rulesOf('APOC');
        const target = Math.fround(0.7);
        // Clear land first: the fraction reaches 1. Ore from cell 8 on, far
        // from the destination at cell 20.
        const specs = [...cells(8), ...cells(13, { speed: 0.7 })];
        const { steps } = drive(rules, specs);
        // The cell step into ore comes after that tick's fraction step (retail
        // runs 0x4B0F20 before the movement): the new target shows from the
        // next tick on.
        const stepped = steps.findIndex((step) => step.target === target);
        expect(stepped).toBeGreaterThan(0);
        expect(steps[stepped].before).toBe(1);
        expect(steps[stepped].after).toBe(1);
        const first = stepped + 1;
        const falling = steps.slice(first).filter((step) => step.after < step.before && step.after >= target);
        // 1 -> 0.7f at 10 x 0.002 a tick, the last step clamped to the target.
        let expected = 0;
        for (let f = 1; f > target; expected++) {
            f = Math.max(f - 10 * 0.002, target);
        }
        expect(expected).toBeGreaterThanOrEqual(15);
        expect(falling.length).toBe(expected);
        expect(steps.indexOf(falling[falling.length - 1])).toBe(first + expected - 1);
        for (const step of falling) {
            expect(step.after).toBe(Math.max(step.before - 10 * 0.002, target));
        }
        expect(falling[falling.length - 1].after).toBe(target);
        // Before the slowdown zone the fraction holds the target.
        const held = steps.slice(first + expected).filter((step) => step.x < 20 * CELL + CELL / 2 - 600);
        expect(held.length).toBeGreaterThan(10);
        for (const step of held) {
            expect(step.after).toBe(target);
        }
    });

    test('AC-5: inside the slowdown zone on 70 % land the speed bottoms out at trunc(0.3f x maxSpeed)', () => {
        const rules = rulesOf('APOC');
        expect(rules.speed).toBeCloseTo(15.75, 2);
        const { steps } = drive(rules, cells(9, { speed: 0.7 }));
        const atFloor = steps.filter((step) => step.after === FLOOR).slice(0, -1);
        expect(atFloor.length).toBeGreaterThan(10);
        for (const step of atFloor) {
            expect(step.moved).toBeCloseTo(Math.trunc(FLOOR * rules.speed), 9);
        }
        expect(Math.trunc(FLOOR * rules.speed)).toBe(4);
    });

    test('AC-6: with Accelerates=no the fraction equals the target every tick, clamped to 1.0', () => {
        const rules = rulesOf('ROLL');
        expect(rules.accelerates).toBe(false);
        // Clear, then ore, then one level down (target 1.2).
        const specs = [...cells(3, { z: 1 }), ...cells(3, { z: 1, speed: 0.7 }), ...cells(3, { z: 0 })];
        const { steps } = drive(rules, specs);
        // The fraction is the target the tick started with: a cell step inside
        // the tick takes effect on the next one. SetSpeedPercentage (0x4D3710)
        // clamps it to 1.0.
        for (const step of steps) {
            expect(step.after).toBe(Math.min(step.targetAtStart, 1));
        }
        // Clear to ore, ore to the lower cell, then level ground again.
        expect(steps.filter((step) => step.target !== step.targetAtStart).length).toBe(3);
        expect(steps.some((step) => step.after === Math.fround(0.7))).toBe(true);
        expect(steps.some((step) => step.targetAtStart === GENERAL.trackedDownhill)).toBe(true);
        for (const step of steps.slice(0, -1)) {
            expect(step.moved).toBeCloseTo(Math.floor(step.after * Math.floor(rules.speed)), 9);
        }
    });

    test('AC-8: a target of 1.2 leaves the fraction at 1.0 (SetSpeedPercentage 0x4D3710 clamps it)', () => {
        // Accelerates=no: the fraction takes the target, through the setter.
        const roll = rulesOf('ROLL');
        const flat = drive(roll, cells(4, { z: 1 })).steps;
        const down = drive(roll, [...cells(2, { z: 1 }), ...cells(3, { z: 0 })]).steps;
        const onDownhill = down.filter((step) => step.targetAtStart === GENERAL.trackedDownhill);
        expect(onDownhill.length).toBeGreaterThan(3);
        for (const step of onDownhill) {
            expect(step.after).toBe(1);
        }
        expect(Math.max(...down.map((step) => step.after))).toBe(1);
        expect(Math.max(...down.slice(0, -1).map((step) => step.moved))).toBe(Math.max(...flat.slice(0, -1).map((step) => step.moved)));
        // Accelerates=yes: the rise stops at 1.0, not at 1.2.
        const apoc = drive(rulesOf('APOC'), [...cells(3, { z: 1 }), ...cells(20, { z: 0 })]).steps;
        expect(apoc.some((step) => step.target === GENERAL.trackedDownhill)).toBe(true);
        expect(Math.max(...apoc.map((step) => step.after))).toBe(1);
    });

    test('AC-8: on 70 % land the downhill factor shows below 1.0 (0.7f x 1.2f)', () => {
        const roll = rulesOf('ROLL');
        const { steps } = drive(roll, [...cells(2, { z: 1, speed: 0.7 }), ...cells(3, { z: 0, speed: 0.7 })]);
        const target = Math.fround(0.7) * GENERAL.trackedDownhill;
        const onDownhill = steps.slice(0, -1).filter((step) => step.after === target);
        expect(onDownhill.length).toBeGreaterThan(3);
        for (const step of onDownhill) {
            // floor(floor(27.569) x 0.84) = floor(22.68) = 22.
            expect(step.moved).toBeCloseTo(22, 9);
        }
    });

    test('the speed truncates maxSpeed before the fraction (0x4DB1A0)', () => {
        // APOC: floor(15.754) = 15, x 0.7f = 10.5 -> 10 (not floor(11.03) = 11).
        const apoc = rulesOf('APOC');
        const apocSteps = drive(apoc, cells(16, { speed: 0.7 })).steps;
        const apocCruise = apocSteps.filter((step) => step.after === Math.fround(0.7) && step.x < 15 * CELL - 600);
        expect(apocCruise.length).toBeGreaterThan(20);
        for (const step of apocCruise) {
            expect(step.moved).toBeCloseTo(10, 9);
        }
        // MTNK-like ROLL (Speed=7, Track): floor(27.569) = 27, x 0.7f = 18.9 -> 18 (not 19).
        const roll = rulesOf('ROLL');
        const rollSteps = drive(roll, cells(6, { speed: 0.7 })).steps.slice(1, -1);
        expect(rollSteps.length).toBeGreaterThan(10);
        for (const step of rollSteps) {
            expect(step.moved).toBeCloseTo(18, 9);
        }
        // Full speed: floor(27.569) = 27.
        const full = drive(roll, cells(4)).steps.slice(0, -1);
        for (const step of full) {
            expect(step.moved).toBeCloseTo(27, 9);
        }
    });

    test('AC-11: isStopping caps the target at the float 0.3', () => {
        const rules = rulesOf('ROLL');
        const { steps } = drive(rules, cells(6), { stopFromTick: 5 });
        for (const step of steps.slice(0, 5)) {
            expect(step.target).toBe(1);
        }
        for (const step of steps.slice(5)) {
            expect(step.target).toBe(FLOOR);
            expect(step.after).toBe(FLOOR);
        }
        for (const step of steps.slice(5, -1)) {
            expect(step.moved).toBeCloseTo(Math.trunc(FLOOR * rules.speed), 9);
        }
    });

    test('AC-11: a target already below 0.3 is kept, and the fraction falls to it past the slowdown floor', () => {
        const rules = rulesOf('APOC');
        const target = Math.fround(0.2);
        const { steps } = drive(rules, cells(4, { speed: 0.2 }), { stopFromTick: 3 });
        for (const step of steps.slice(3)) {
            expect(step.target).toBe(target);
        }
        // Stop_Moving clears the Destination, so the slowdown branch (floor 0.3)
        // does not run; the outside branch walks the fraction to the target.
        expect(steps[steps.length - 1].after).toBe(target);
    });

    test('AC-11: with Accelerates=yes a stopping unit falls by N x DeaccelerationFactor toward 0.3 far from its destination', () => {
        const rules = rulesOf('APOC');
        const { steps } = drive(rules, cells(16), { stopFromTick: 60 });
        expect(steps[59].after).toBe(1);
        const falling = steps.slice(60).filter((step) => step.after > FLOOR);
        expect(falling.length).toBeGreaterThan(5);
        for (const step of falling) {
            expect(step.after).toBe(step.before - 10 * 0.002);
        }
    });

    test('AC-14: the same move simulated twice gives bit-identical positions', () => {
        const specs = [...cells(4), ...cells(4, { speed: 0.7 }), { z: 1 }, ...cells(4, { z: 0, speed: 0.5 })];
        const first = drive(rulesOf('APOC'), specs, { hitPoints: 45 }).steps;
        const second = drive(rulesOf('APOC'), specs, { hitPoints: 45 }).steps;
        expect(second.length).toBe(first.length);
        expect(first.length).toBeGreaterThan(100);
        for (let i = 0; i < first.length; i++) {
            expect(Object.is(second[i].x, first[i].x)).toBe(true);
            expect(Object.is(second[i].after, first[i].after)).toBe(true);
        }
    });
});

describe('MoveTrait keeps the damage factor out of maxSpeed (SPEC-LOCO-24)', () => {
    const trait = (health: number, locomotor = LocomotorType.Vehicle) => new MoveTrait({
        rules: { speed: 20, locomotor, speedType: SpeedType.Track },
        crateBonuses: { speed: 1 },
        healthTrait: { health },
        isVehicle: () => true,
    } as any, {} as any);

    test('AC-13: a damaged non-Hover vehicle keeps baseSpeed at 0.75 x maxSpeed', () => {
        const damaged = trait(50);
        expect(damaged.maxSpeed).toBe(20);
        expect(damaged.baseSpeed).toBe(0.75 * damaged.maxSpeed);
        const healthy = trait(51);
        expect(healthy.maxSpeed).toBe(20);
        expect(healthy.baseSpeed).toBe(20);
        const hover = trait(10, LocomotorType.Hover);
        expect(hover.baseSpeed).toBe(hover.maxSpeed);
    });
});
