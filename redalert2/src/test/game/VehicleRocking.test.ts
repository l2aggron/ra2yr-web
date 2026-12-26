// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { ROCK_MAX_ANGLE, Vehicle } from '@/game/gameobject/Vehicle';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { Warhead } from '@/game/Warhead';
import { Vector2, Vector3 } from 'three';

/**
 * Retail's rocker, checked against gamemd.exe:
 *   TechnoClass::Rock            0x70B280 — speed = (0.04 - 0.000025*dist) * magnitude / Weight,
 *                                           nothing below 0.01, saturating at 0.05
 *   TechnoClass::UpdateBodyTilt  0x70B570 — angle += speed each frame; speed -= 0.005 heading
 *                                           back to level, -= 0.002 still rising; |angle| <= PI/4;
 *                                           the rock ends on the frame it swings back through level
 *   ParasiteClass::Update        0x629FD0 — Rock(source two leptons off the hull, 1.5f, false)
 */

const applyRocking = (self: any, facing: number, magnitude: number, distance: number) =>
    Vehicle.prototype.applyRocking.call(self, facing, magnitude, distance);

const tick = (self: any) => (Vehicle.prototype as any).tickRocking.call(self);

// Built on the prototype: applyRocking delegates to applyRockingSpeed, so the
// fixture has to carry the real method rather than a bag of fields.
const vehicle = (weight: number, consideredAircraft = false): any =>
    Object.assign(Object.create(Vehicle.prototype), {
        rules: { weight, consideredAircraft },
        rocking: undefined as any,
        rockingSeq: 0,
    });

test('AC-2: the crush flag limits both forwards pivots but leaves sideways rocking alone', () => {
    const peak = (facing: number, crushFlag: boolean) => {
        const unit = vehicle(3.5);
        unit.crushFlag = crushFlag;
        unit.applyRockingSpeed(facing, 0.05);
        return Math.max(...rockToLevel(unit));
    };
    for (const facing of [0, 180]) {
        expect(peak(facing, false)).toBeGreaterThan(0.31415927);
        expect(peak(facing, true)).toBe(0.31415927);
    }
    expect(peak(90, true)).toBe(peak(90, false));
});

/** Runs a rock to completion, returning the tilt seen on each tick. */
function rockToLevel(self: any, limit = 500): number[] {
    const angles: number[] = [];
    while (self.rocking && angles.length < limit) {
        tick(self);
        angles.push(self.rocking ? self.rocking.angle : 0);
    }
    return angles;
}

describe('Vehicle.applyRocking — retail TechnoClass::Rock 0x70B280', () => {
    test('the tilt speed falls off with the source distance and the unit weight', () => {
        // A Rhino ([HTNK] Weight=3.5) taking a Terror Drone tick: 1.5 magnitude, 2 leptons.
        const rhino = vehicle(3.5);
        applyRocking(rhino, 90, 1.5, 2);
        expect(rhino.rocking.speed).toBeCloseTo(((0.04 - 0.000025 * 2) * 1.5) / 3.5, 8);
        expect(rhino.rocking.speed).toBeCloseTo(0.0171214, 6);
        // Same blow ten leptons out (retail's warhead rocker distance) is weaker.
        const farther = vehicle(3.5);
        applyRocking(farther, 90, 1.5, 10);
        expect(farther.rocking.speed).toBeLessThan(rhino.rocking.speed);
        // Half the weight, twice the tilt speed.
        const light = vehicle(1.75);
        applyRocking(light, 90, 1.5, 2);
        expect(light.rocking.speed).toBeCloseTo(2 * rhino.rocking.speed, 8);
    });

    test('a unit too heavy for the blow does not rock at all', () => {
        // (0.04 - 0.00005) * 1.5 / 8 = 0.00749 rad/frame, under retail's 0.01 floor.
        const heavy = vehicle(8);
        applyRocking(heavy, 90, 1.5, 2);
        expect(heavy.rocking).toBeUndefined();
        // Nudging the weight just under the floor's crossing point makes it rock again.
        const lighter = vehicle(5.9);
        applyRocking(lighter, 90, 1.5, 2);
        expect(lighter.rocking.speed).toBeGreaterThanOrEqual(0.01);
    });

    test('the tilt speed saturates at 0.05 rad/frame', () => {
        const light = vehicle(0.5);
        applyRocking(light, 90, 1.5, 2);
        // Unclamped this would be 0.1199.
        expect(light.rocking.speed).toBe(0.05);
        const saturating = vehicle(3.5);
        applyRocking(saturating, 90, Infinity, 2);
        expect(saturating.rocking.speed).toBe(0.05);
    });

    test('aircraft never rock', () => {
        const disc = vehicle(0.5, true);
        applyRocking(disc, 90, 1.5, 2);
        expect(disc.rocking).toBeUndefined();
    });

    test('a repeated drone tick keeps the tilt and bumps the sequence the renderer keys on', () => {
        const rhino = vehicle(3.5);
        applyRocking(rhino, 90, 1.5, 2);
        expect(rhino.rocking.seq).toBe(1);
        tick(rhino);
        tick(rhino);
        expect(rhino.rocking.angle).toBeGreaterThan(0);
        const midway = rhino.rocking.angle;
        // Rock (asm:1342739-1342742) writes only RockingSidewaysPerFrame (+0x330);
        // it never touches the angle at +0x328/+0x32C, so a rock landing mid-swing
        // keeps the tilt the body already has and only refreshes the speed.
        applyRocking(rhino, 90, 1.5, 2);
        expect(rhino.rocking.seq).toBe(2);
        expect(rhino.rocking.angle).toBe(midway);
        // The counter is per vehicle, not per rock, so a rock that starts on the
        // very tick the previous one ended still reads as a new one.
        rockToLevel(rhino);
        expect(rhino.rocking).toBeUndefined();
        applyRocking(rhino, -90, 1.5, 2);
        expect(rhino.rocking.seq).toBe(3);
        expect(rhino.rocking.angle).toBe(0);
    });

});

describe('Vehicle.applyRockingSpeed — retail HandleOverload 0x471A50 writes RockingSidewaysPerFrame directly', () => {
    const applyRockingSpeed = (self: any, facing: number, speed: number) =>
        (Vehicle.prototype as any).applyRockingSpeed.call(self, facing, speed);

    test('applyRockingSpeed integrates a 0.03 rock', () => {
        const mastermind = vehicle(3.5);
        applyRockingSpeed(mastermind, 90, 0.03);
        expect(mastermind.rocking.speed).toBe(0.03);
        expect(mastermind.rocking.facing).toBe(90);
        expect(mastermind.rocking.seq).toBe(1);
        const angles = rockToLevel(mastermind);
        expect(angles.length).toBeGreaterThan(0);
        expect(Math.max(...angles)).toBeGreaterThan(0.03);
        expect(Math.max(...angles)).toBeLessThanOrEqual(ROCK_MAX_ANGLE);
        expect(mastermind.rocking).toBeUndefined();
    });

    test('applyRockingSpeed ignores Weight and the 0.01 floor', () => {
        // Weight=8 refuses a drone tick in applyRocking; the overload write does not care.
        const heavy = vehicle(8);
        applyRockingSpeed(heavy, -90, 0.015);
        expect(heavy.rocking.speed).toBe(0.015);
        expect(heavy.rocking.facing).toBe(-90);
        const light = vehicle(0.5);
        applyRockingSpeed(light, 90, 0.015);
        expect(light.rocking.speed).toBe(0.015);
    });
});

describe('the tilt state has one writer — Rock 0x70B280 and HandleOverload 0x471A50 both only set the speed', () => {
    const applyRockingSpeed = (self: any, facing: number, speed: number) =>
        (Vehicle.prototype as any).applyRockingSpeed.call(self, facing, speed);

    /** The speed Rock computes for a Rhino ([HTNK] Weight=3.5) taking a drone tick. */
    const DRONE_TICK_SPEED = ((0.04 - 0.000025 * 2) * 1.5) / 3.5;

    // AC-12
    test('a second overload write on the same side keeps the angle and overwrites the speed', () => {
        const mastermind = vehicle(3.5);
        applyRockingSpeed(mastermind, 90, 0.03);
        for (let i = 0; i < 5; i++) {
            tick(mastermind);
        }
        const midway = mastermind.rocking.angle;
        expect(midway).toBeCloseTo(0.158, 6);
        expect(mastermind.rocking.speed).toBeLessThan(0.03);
        applyRockingSpeed(mastermind, 90, 0.03);
        expect(mastermind.rocking.angle).toBe(midway);
        expect(mastermind.rocking.speed).toBe(0.03);
        expect(mastermind.rocking.facing).toBe(90);
        expect(mastermind.rocking.seq).toBe(2);
        // The refreshed speed pushes the hull past the peak a single 0.03 rock reaches.
        const angles = rockToLevel(mastermind);
        expect(Math.max(...angles)).toBeGreaterThan(0.354);
        expect(Math.max(...angles)).toBeLessThanOrEqual(ROCK_MAX_ANGLE);
        expect(mastermind.rocking).toBeUndefined();
    });

    // AC-13
    test('an opposite-side write mid-swing drives the hull back through level and ends the rock', () => {
        const mastermind = vehicle(3.5);
        applyRockingSpeed(mastermind, 90, 0.03);
        for (let i = 0; i < 5; i++) {
            tick(mastermind);
        }
        const midway = mastermind.rocking.angle;
        applyRockingSpeed(mastermind, -90, 0.03);
        // The pivot stays where the tilt is measured from; only the sign flips.
        expect(mastermind.rocking.facing).toBe(90);
        expect(mastermind.rocking.angle).toBe(midway);
        expect(mastermind.rocking.speed).toBe(-0.03);
        expect(mastermind.rocking.seq).toBe(2);
        const angles = rockToLevel(mastermind);
        for (let i = 1; i < angles.length; i++) {
            expect(angles[i]).toBeLessThanOrEqual(angles[i - 1]);
        }
        expect(Math.min(...angles)).toBeGreaterThanOrEqual(0);
        expect(mastermind.rocking).toBeUndefined();
        // A fresh 0.03 rock takes 32 frames; being knocked back cuts it short.
        const fresh = vehicle(3.5);
        applyRockingSpeed(fresh, 90, 0.03);
        expect(angles.length).toBeLessThan(rockToLevel(fresh).length);
    });

    test('an opposite-side write at level restarts the rock about the other pivot', () => {
        const mastermind = vehicle(3.5);
        applyRockingSpeed(mastermind, 90, 0.03);
        applyRockingSpeed(mastermind, -90, 0.03);
        expect(mastermind.rocking.facing).toBe(-90);
        expect(mastermind.rocking.angle).toBe(0);
        expect(mastermind.rocking.speed).toBe(0.03);
        expect(mastermind.rocking.seq).toBe(2);
    });

    test('a same-side write while the hull is coming back down restarts the swing without resetting the angle', () => {
        const mastermind = vehicle(3.5);
        applyRockingSpeed(mastermind, 90, 0.03);
        while (mastermind.rocking.speed >= 0 || mastermind.rocking.angle <= 0) {
            tick(mastermind);
            expect(mastermind.rocking).toBeDefined();
        }
        const comingDown = mastermind.rocking.angle;
        expect(comingDown).toBeGreaterThan(0);
        expect(mastermind.rocking.speed).toBeLessThan(0);
        applyRockingSpeed(mastermind, 90, 0.03);
        expect(mastermind.rocking.angle).toBe(comingDown);
        expect(mastermind.rocking.speed).toBe(0.03);
        expect(mastermind.rocking.seq).toBe(2);
        const angles = rockToLevel(mastermind);
        expect(Math.max(...angles)).toBeGreaterThan(comingDown);
        expect(Math.max(...angles)).toBeLessThanOrEqual(ROCK_MAX_ANGLE);
        expect(Math.min(...angles)).toBeGreaterThanOrEqual(0);
        expect(mastermind.rocking).toBeUndefined();
    });

    // AC-14
    test('Rock and the overload write are one path', () => {
        const droneRocked = vehicle(3.5);
        applyRocking(droneRocked, 90, 1.5, 2);
        const directlyWritten = vehicle(3.5);
        applyRockingSpeed(directlyWritten, 90, DRONE_TICK_SPEED);
        expect(droneRocked.rocking).toEqual(directlyWritten.rocking);
        // The 0.01 floor stays in the Rock entry, not in the shared writer.
        const heavy = vehicle(8);
        applyRocking(heavy, 90, 1.5, 2);
        expect(heavy.rocking).toBeUndefined();
        applyRockingSpeed(heavy, 90, 0.00749);
        expect(heavy.rocking.speed).toBe(0.00749);
    });
});

describe('Vehicle rocking decay — retail TechnoClass::UpdateBodyTilt 0x70B570', () => {
    test('a Rhino rocked by a drone tick swings out and back in 21 frames, peaking at 8.6 degrees', () => {
        const rhino = vehicle(3.5);
        applyRocking(rhino, 90, 1.5, 2);
        const angles = rockToLevel(rhino);
        expect(angles.length).toBe(21);
        expect(Math.max(...angles)).toBeCloseTo(0.1506, 4);
        expect((Math.max(...angles) * 180) / Math.PI).toBeCloseTo(8.63, 2);
        // The first frames are the swing out, the last frames the swing back.
        expect(angles[0]).toBeCloseTo(0.0171, 4);
        expect(angles[12]).toBeCloseTo(0.1506, 4);
        expect(rhino.rocking).toBeUndefined();
        // Monotone out, then monotone back.
        const peakAt = angles.indexOf(Math.max(...angles));
        for (let i = 1; i <= peakAt; i++) {
            expect(angles[i]).toBeGreaterThan(angles[i - 1]);
        }
        for (let i = peakAt + 1; i < angles.length; i++) {
            expect(angles[i]).toBeLessThan(angles[i - 1]);
        }
    });

    test('the sign of the rock follows the facing side it was applied from', () => {
        const left = vehicle(3.5);
        applyRocking(left, 90, 1.5, 2);
        const right = vehicle(3.5);
        applyRocking(right, -90, 1.5, 2);
        // The port carries the side in the facing, so both tilt the same way about
        // their own (opposite) pivots — the tilt itself is always positive.
        expect(left.rocking.facing).toBe(90);
        expect(right.rocking.facing).toBe(-90);
        expect(left.rocking.speed).toBe(right.rocking.speed);
    });

    test('a saturated rock is capped at PI/4 and still returns to level', () => {
        const light = vehicle(0.5);
        applyRocking(light, 90, 1.5, 2);
        const angles = rockToLevel(light);
        expect(Math.max(...angles)).toBeCloseTo(ROCK_MAX_ANGLE, 6);
        expect(Math.max(...angles)).toBeLessThanOrEqual(ROCK_MAX_ANGLE);
        expect(light.rocking).toBeUndefined();
        expect(angles.length).toBe(41);
    });

    test('a heavier unit rocks less and for less time than a lighter one', () => {
        const heavy = vehicle(4);
        const lightish = vehicle(2);
        applyRocking(heavy, 90, 1.5, 2);
        applyRocking(lightish, 90, 1.5, 2);
        const heavyAngles = rockToLevel(heavy);
        const lightAngles = rockToLevel(lightish);
        expect(Math.max(...heavyAngles)).toBeLessThan(Math.max(...lightAngles));
        expect(heavyAngles.length).toBeLessThan(lightAngles.length);
    });
});

describe('ParasiteableTrait rocks the victim on every damage tick — retail 0x629FD0', () => {
    const setup = (organic: boolean) => {
        const calls: Array<[number, number, number]> = [];
        const target = {
            isDestroyed: false,
            isCrashing: false,
            zone: 0,
            isVehicle: () => true,
            healthTrait: { getHitPoints: () => 400 },
            applyRocking: (facing: number, magnitude: number, distance: number) => {
                calls.push([facing, magnitude, distance]);
            },
        };
        const weapon = {
            rules: { damage: 50 },
            getCooldownTicks: () => 0,
            expireCooldown: () => undefined,
            warhead: {
                rules: { rocker: true, culling: false, paralyzes: 0 },
                computeDamage: (damage: number) => damage,
                inflictDamage: () => undefined,
            },
        };
        const trait = new ParasiteableTrait(target);
        trait.infest({ rules: { organic }, isDestroyed: false, owner: {} }, weapon);
        return { trait, target, calls };
    };

    const run = (trait: any, target: any, ticks: number) => {
        const gameState = { generateRandom: () => 0.9, rules: { audioVisual: {} } };
        for (let i = 0; i < ticks; i++) {
            trait[NotifyTick.onTick](target, gameState);
        }
    };

    test('a Terror Drone rocks with retail magnitude 1.5 from two leptons out', () => {
        const { trait, target, calls } = setup(false);
        run(trait, target, 1);
        expect(calls).toEqual([[90, 1.5, 2]]);
    });

    test('every damage tick rocks, even when the random side repeats', () => {
        const { trait, target, calls } = setup(false);
        run(trait, target, 4);
        expect(calls.length).toBe(4);
        expect(calls.every(([, magnitude, distance]) => magnitude === 1.5 && distance === 2)).toBe(true);
        expect(new Set(calls.map(([facing]) => facing))).toEqual(new Set([90]));
    });

    test('an organic parasite saturates the rock instead of scaling it by weight', () => {
        const { trait, target, calls } = setup(true);
        // The organic branch waits out its own cooldown first.
        run(trait, target, 40);
        expect(calls.length).toBeGreaterThan(0);
        expect(calls[0][1]).toBe(Infinity);
        expect(calls[0][2]).toBe(2);
    });
});

describe('the warhead rocker — retail BulletClass::Detonate 0x489280', () => {
    const rockOf = (rocker: boolean, baseDamage: number) => {
        const calls: Array<[number, number, number]> = [];
        const victim = {
            isVehicle: () => true,
            direction: 0,
            position: { getMapPosition: () => new Vector2(3, 0) },
            applyRocking: (facing: number, magnitude: number, distance: number) => {
                calls.push([facing, magnitude, distance]);
            },
        };
        (Warhead.prototype as any).rockVehicle.call({ rules: { rocker } }, victim, baseDamage, new Vector3(0, 0, 0));
        return calls;
    };

    test('the magnitude is the blast damage over 100, from ten leptons out', () => {
        const [call] = rockOf(true, 150);
        expect(call[1]).toBe(1.5);
        expect(call[2]).toBe(10);
    });

    test('a blow of 30 or less rocks nothing', () => {
        expect(rockOf(true, 30)).toEqual([]);
        expect(rockOf(true, 31).length).toBe(1);
    });

    test('the magnitude saturates at 4, so a nuke does not rock harder than a V3', () => {
        expect(rockOf(true, 1000)[0][1]).toBe(4);
        expect(rockOf(true, 400)[0][1]).toBe(4);
    });

    test('a warhead without Rocker never rocks', () => {
        expect(rockOf(false, 1000)).toEqual([]);
    });
});
