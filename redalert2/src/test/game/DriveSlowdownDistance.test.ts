import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { LocomotorType } from '@/game/type/LocomotorType';
import { LocomotorFactory } from '@/game/gameobject/locomotor/LocomotorFactory';
import { DriveLocomotor } from '@/game/gameobject/locomotor/DriveLocomotor';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-drive-slowdown-distance (5.3zb), AC-1..AC-9.
//
// Retail Drive 0x4B0F20 and Ship 0x6A05F0 step the speed fraction (Foot+0x578)
// once per frame for an Accelerates=yes type: inside SlowdownDistance of the
// locomotor's Destination it falls by N x DeaccelerationFactor, floored at the
// float 0.3; outside it rises by AccelerationFactor up to the target. N is
// TechnoClass::GetMaxSpeed 0x70EFE0 = TechnoType+0x678, the byte the loader
// makes from `Speed` (asm 1356875-1356905). The fraction is 0 for a stopped
// unit: the Process tail (Drive 0x4B0828, Ship 0x69FEF0) zeroes it once the
// locomotor has no Destination, no HeadToCoord and no path.
//
// The Locomotor, Speed, Accelerates and AccelerationFactor lines are verbatim
// from the retail rulesmd.ini (kflow/sources/gamemd-decompile/cache/rulesmd.ini);
// the leading comment gives the source line. [TUNED], [FAST] and [FASTER] are
// synthetic.
const TYPES = `[APOC]
; rulesmd.ini:7802
Speed=4
; rulesmd.ini:7821
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
[DEST]
; rulesmd.ini:7093
Speed=6
; rulesmd.ini:7112
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C}
[MTNK]
; rulesmd.ini:6616
Speed=7
; rulesmd.ini:6634
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:6641
Accelerates=false
[V3]
; rulesmd.ini:7749
Speed=4
; rulesmd.ini:7768
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:7776
AccelerationFactor=0.01
[TUNED]
Speed=6
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
DeaccelerationFactor=0.01
SlowdownDistance=300
[FAST]
Speed=100
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
[FASTER]
Speed=250
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
[NOSPEED]
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
`;

const ini = new IniFile(TYPES);
const rulesOf = (name: string) => new TechnoRules(ObjectType.Vehicle, ini.getSection(name) as any, 0, {} as any);

const CELL = 256;
const FLOOR = Math.fround(0.3);

type Step = {
    /** Rounded distance to the destination before this tick's step. */
    d: number;
    /** Speed fraction before and after this tick's step. */
    before: number;
    after: number;
    /** Leptons moved in this game tick. */
    moved: number;
    x: number;
    y: number;
};

/**
 * Drive a unit `cells` cells along +x the way MoveTask does: one waypoint per
 * cell, and a finished waypoint re-enters tick() in the same game tick.
 */
function drive(rules: TechnoRules, cells: number, startOffset = 0): { steps: Step[]; locomotor: any } {
    const game: any = {
        currentTick: 100,
        // Flat clear land at full health: the speed target is 1 (5.3zc).
        rules: { general: {}, audioVisual: { conditionYellow: 0.5 } },
        map: { isWithinBounds: () => true, terrain: { getPassableSpeed: () => 1 } },
    };
    const position = new Vector2(CELL / 2 + startOffset, CELL / 2);
    const unit: any = {
        rules,
        direction: FacingUtil.fromMapCoords(new Vector2(1, 0)),
        tile: { rx: 0, ry: 0, z: 0, rampType: 0 },
        onBridge: false,
        isInfantry: () => false,
        isVehicle: () => true,
        healthTrait: { getHitPoints: () => 100, getMaxHitPoints: () => 100 },
        moveTrait: { maxSpeed: rules.speed, velocity: new Vector3() },
        position: { getMapPosition: () => position.clone() },
    };
    const locomotor: any = new LocomotorFactory(game).create(unit);
    const destination = new Vector2(cells * CELL + CELL / 2, CELL / 2);
    // MoveTask keeps the path reversed: the last node is the next waypoint.
    const path: any[] = [];
    for (let k = cells; k >= 1; k--) {
        path.push({ tile: { rx: k, ry: 0, z: 0, rampType: 0 } });
    }
    const steps: Step[] = [];
    let open: Step | undefined;
    while (path.length) {
        const waypoint = locomotor.selectNextWaypoint(unit, path);
        const waypointLeptons = new Vector2(waypoint.tile.rx * CELL + CELL / 2, CELL / 2);
        const turn = locomotor.onNewWaypoint(unit, waypointLeptons, destination);
        expect(turn).toBeUndefined();
        for (let guard = 0; ; guard++) {
            if (guard > 5000) {
                throw new Error('the unit does not reach its waypoint');
            }
            if (!open) {
                open = {
                    d: Math.trunc(destination.clone().sub(position).length()),
                    before: locomotor.speedFraction,
                    after: NaN, moved: 0, x: 0, y: 0,
                };
            }
            const { distance, done } = locomotor.tick(unit, waypointLeptons, destination);
            position.x += distance.x;
            position.y += distance.z;
            open.moved += Math.abs(distance.x) + Math.abs(distance.z);
            unit.tile = { rx: Math.floor(position.x / CELL), ry: Math.floor(position.y / CELL), z: 0, rampType: 0 };
            if (done) {
                // Same game tick: MoveTask takes the next waypoint and ticks again.
                break;
            }
            open.after = locomotor.speedFraction;
            open.x = position.x;
            open.y = position.y;
            steps.push(open);
            open = undefined;
            game.currentTick++;
        }
        path.splice(path.indexOf(waypoint));
    }
    if (open) {
        open.after = locomotor.speedFraction;
        open.x = position.x;
        open.y = position.y;
        steps.push(open);
    }
    expect(position.x).toBe(destination.x);
    expect(position.y).toBe(destination.y);
    return { steps, locomotor };
}

describe('TechnoRules reads the slowdown keys (SPEC-LOCO-31, SPEC-LOCO-34)', () => {
    test('AC-1: Speed=6 gives speedByte 15, Speed=4 gives 10, Speed=7 gives 17', () => {
        expect(rulesOf('DEST').speedByte).toBe(15);
        expect(rulesOf('APOC').speedByte).toBe(10);
        expect(rulesOf('MTNK').speedByte).toBe(17);
    });

    test('AC-2: Speed of 100 or more gives speedByte 255', () => {
        expect(rulesOf('FAST').speedByte).toBe(255);
        expect(rulesOf('FASTER').speedByte).toBe(255);
    });

    test('a type with no Speed key gets speedByte 0', () => {
        expect(rulesOf('NOSPEED').speedByte).toBe(0);
    });

    test('AC-3: a type that sets neither key gets DeaccelerationFactor 0.002 and SlowdownDistance 500', () => {
        const rules = rulesOf('APOC');
        expect(rules.deaccelerationFactor).toBe(0.002);
        expect(rules.slowdownDistance).toBe(500);
    });

    test('AC-3: the keys are read when a type sets them', () => {
        const rules = rulesOf('TUNED');
        // INIClass::ReadDouble keeps the float32 of the text (SPEC-RULES-20); TechnoType+DeaccelerationFactor is a double holding it (fstp qword, asm 1354135).
        expect(rules.deaccelerationFactor).toBe(Math.fround(0.01));
        expect(rules.slowdownDistance).toBe(300);
    });
});

describe('Drive speed fraction near the destination (SPEC-LOCO-31..33)', () => {
    test('AC-4: inside SlowdownDistance the fraction falls by speedByte x DeaccelerationFactor each tick', () => {
        const rules = rulesOf('APOC');
        expect(rules.accelerates).toBe(true);
        const { steps } = drive(rules, 8);
        const slow = steps.filter((step) => step.d < 500);
        const falling = slow.filter((step) => step.after > FLOOR);
        // 1 -> 0.3 at 10 x 0.002 a tick takes 35 ticks; the last one lands on the floor.
        expect(falling.length).toBe(34);
        expect(slow[0].before).toBe(1);
        expect(slow[0].after).toBe(1 - 10 * 0.002);
        for (const step of falling) {
            expect(step.after).toBe(step.before - 10 * 0.002);
        }
        // The fall starts at the first tick closer than 500 and not before.
        const firstSlow = steps.indexOf(slow[0]);
        expect(steps[firstSlow - 1].d).toBeGreaterThanOrEqual(500);
        expect(steps[firstSlow - 1].after).toBe(1);
    });

    test('AC-4: the movement per tick follows the fraction (floor of fraction x floor(maxSpeed), 0x4DB1A0)', () => {
        const rules = rulesOf('APOC');
        const { steps } = drive(rules, 8);
        const cruise = Math.floor(rules.speed);
        expect(cruise).toBe(15);
        // Every tick but the arrival one moves floor(fraction x floor(maxSpeed)).
        for (const step of steps.slice(0, -1)) {
            const speed = step.after * cruise;
            expect(step.moved).toBeCloseTo(speed > 1 ? Math.floor(speed) : speed, 9);
        }
        const atFloor = steps.filter((step) => step.after === FLOOR).slice(0, -1);
        expect(atFloor.length).toBeGreaterThan(10);
        for (const step of atFloor) {
            // floor(0.3f x 15) = 4 leptons a tick against 15 at cruise.
            expect(step.moved).toBeCloseTo(4, 9);
        }
    });

    test('AC-4: DeaccelerationFactor and SlowdownDistance of the type are the ones used', () => {
        const rules = rulesOf('TUNED');
        const { steps } = drive(rules, 8);
        const slow = steps.filter((step) => step.d < 300);
        expect(steps[steps.indexOf(slow[0]) - 1].after).toBe(1);
        // Retail 0x4B0F20: fild N (15), fmul qword DeaccelerationFactor (float32 0.01), fsubr the
        // fraction 1. Both steps are exact under chop, so the JS expression gives the retail double.
        expect(slow[0].after).toBe(1 - 15 * Math.fround(0.01));
        expect(steps.filter((step) => step.d >= 300 && step.after < step.before).length).toBe(0);
    });

    test('AC-5: the fall stops at Math.fround(0.3) and stays there up to the stop', () => {
        const { steps } = drive(rulesOf('APOC'), 8);
        const slow = steps.filter((step) => step.d < 500);
        const firstFloor = slow.findIndex((step) => step.after === FLOOR);
        expect(firstFloor).toBe(34);
        // The 35th step would give 0.3 in double arithmetic, below the float 0.3.
        expect(slow[firstFloor].before - 10 * 0.002).toBeLessThan(FLOOR);
        for (const step of slow.slice(firstFloor)) {
            expect(step.after).toBe(FLOOR);
        }
        expect(FLOOR).toBe(0.30000001192092896);
        expect(Math.min(...slow.map((step) => step.after))).toBe(FLOOR);
    });

    test('AC-5: a move shorter than SlowdownDistance runs at the floor from its first tick', () => {
        const { steps } = drive(rulesOf('APOC'), 1);
        expect(steps[0].before).toBe(0);
        expect(steps.length).toBeGreaterThan(30);
        for (const step of steps) {
            expect(step.d).toBeLessThan(500);
            expect(step.after).toBe(FLOOR);
        }
    });

    test('AC-6: at SlowdownDistance or farther the fraction rises by AccelerationFactor, capped at 1', () => {
        const rules = rulesOf('APOC');
        expect(rules.accelerationFactor).toBe(0.03);
        const { steps } = drive(rules, 8);
        expect(steps[0].before).toBe(0);
        expect(steps[0].after).toBe(0.03);
        const far = steps.filter((step) => step.d >= 500);
        const rising = far.filter((step) => step.before < 1);
        // 0 -> 1 at 0.03 a tick: 33 full steps and one capped step.
        expect(rising.length).toBe(34);
        for (const step of rising) {
            expect(step.after).toBe(Math.min(step.before + 0.03, 1));
        }
        expect(rising[rising.length - 1].after).toBe(1);
        expect(far.filter((step) => step.before === 1).length).toBeGreaterThan(20);
        for (const step of far.filter((item) => item.before === 1)) {
            expect(step.after).toBe(1);
        }
    });

    test('AC-6: the AccelerationFactor of the type is the step', () => {
        const rules = rulesOf('V3');
        // AccelerationFactor is a ReadDouble key (fstp qword, asm 1354144): the float32 of 0.01.
        // The step adds it to the fraction (fadd, exact here).
        const step = Math.fround(0.01);
        expect(rules.accelerationFactor).toBe(step);
        const { steps } = drive(rules, 8);
        expect(steps[0].after).toBe(step);
        expect(steps[1].after).toBe(step + step);
    });

    test('AC-6: a unit exactly SlowdownDistance away still accelerates; one lepton closer it is slowed', () => {
        // 2 cells = 512 leptons; a start 12 leptons in leaves exactly 500.
        const at = drive(rulesOf('APOC'), 2, 12).steps[0];
        expect(at.d).toBe(500);
        expect(at.after).toBe(0.03);
        const inside = drive(rulesOf('APOC'), 2, 13).steps[0];
        expect(inside.d).toBe(499);
        expect(inside.after).toBe(FLOOR);
    });

    test('AC-7: a Ship-CLSID type built through LocomotorFactory follows the same rule', () => {
        const rules = rulesOf('DEST');
        expect(rules.locomotor).toBe(LocomotorType.Ship);
        const { steps, locomotor } = drive(rules, 8);
        expect(locomotor).toBeInstanceOf(DriveLocomotor);
        const slow = steps.filter((step) => step.d < 500);
        expect(slow[0].before).toBe(1);
        expect(slow[0].after).toBe(1 - 15 * 0.002);
        const falling = slow.filter((step) => step.after > FLOOR);
        // 1 -> 0.3 at 15 x 0.002 a tick: 23 steps stay above the floor.
        expect(falling.length).toBe(23);
        for (const step of falling) {
            expect(step.after).toBe(step.before - 15 * 0.002);
        }
        expect(steps[steps.length - 1].after).toBe(FLOOR);
    });

    test('AC-8: an Accelerates=no type moves at baseSpeed up to the stop', () => {
        const rules = rulesOf('MTNK');
        expect(rules.accelerates).toBe(false);
        const { steps } = drive(rules, 8);
        const cruise = Math.floor(rules.speed);
        expect(cruise).toBe(27);
        // 2048 leptons at 27 a tick: 75 full steps and the arrival step.
        expect(steps.length).toBe(76);
        for (const step of steps.slice(0, -1)) {
            expect(step.moved).toBeCloseTo(cruise, 9);
        }
        expect(steps.filter((step) => step.d < 500).length).toBeGreaterThan(10);
    });

    test('AC-9: the same move simulated twice gives bit-identical positions', () => {
        const first = drive(rulesOf('APOC'), 8).steps;
        const second = drive(rulesOf('APOC'), 8).steps;
        expect(second.length).toBe(first.length);
        expect(first.length).toBeGreaterThan(100);
        for (let i = 0; i < first.length; i++) {
            expect(Object.is(second[i].x, first[i].x)).toBe(true);
            expect(Object.is(second[i].y, first[i].y)).toBe(true);
            expect(Object.is(second[i].after, first[i].after)).toBe(true);
        }
    });
});
