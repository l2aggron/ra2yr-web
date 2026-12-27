import { describe, expect, test } from 'bun:test';
import { getAirstrikeTintIntensity, tickAirstrikeTintPulse } from '@/game/gameobject/trait/AirstrikeTintPulse';

// Task yr-airstrike-tint-pulse. Two retail routines ported verbatim:
//
//  - TechnoClass::UpdateAirstrikeTintStage @0x70E920, the per-frame automaton
//    that drives AirstrikeTintStage/AirstrikeTintTimer off the mark's own
//    AirstrikeTimer (`timerTicks`) - `tickAirstrikeTintPulse` below.
//  - TechnoClass::GetAirstrikeTintIntensity @0x70E4B0, the pure curve that
//    turns (stage, remaining tint frames) into a 1/256 multiplier applied to
//    a base intensity - `getAirstrikeTintIntensity` below.
//
// The numbers are retail's: the stage lengths and the curve's end points as the two
// routines have them, not what the port happens to return.

function makeMark(overrides: { tintStage: number; tintTicks: number; timerTicks: number }): any {
    return {
        source: {},
        color: [0, 0, 0],
        ...overrides,
    };
}

function makeGame(generateRandomInt: (min: number, max: number) => number = () => 0): any {
    return { generateRandomInt };
}

describe('Airstrike tint pulse - the stage automaton @0x70E920', () => {
    test('AC-3 stage 0 unconditionally enters stage 1 with a 6-frame tint timer', () => {
        const mark = makeMark({ tintStage: 0, tintTicks: 999, timerTicks: 100000 });
        tickAirstrikeTintPulse(mark, makeGame());
        expect(mark.tintStage).toBe(1);
        expect(mark.tintTicks).toBe(6);
    });

    test('AC-4 tintTicks counts down by one while it is above 1, holding the stage', () => {
        for (const stage of [1, 4]) {
            const mark = makeMark({ tintStage: stage, tintTicks: 4, timerTicks: 100000 });
            tickAirstrikeTintPulse(mark, makeGame());
            expect(mark.tintStage).toBe(stage);
            expect(mark.tintTicks).toBe(3);
            tickAirstrikeTintPulse(mark, makeGame());
            expect(mark.tintStage).toBe(stage);
            expect(mark.tintTicks).toBe(2);
        }
    });

    // The unconditional branches of the automaton (0070E984-0070EC6B), minus
    // stage 2 (random duration, AC-6) and stage 5 (timerTicks-gated, AC-7/AC-8).
    const EXPIRY_TABLE: Array<[number, number, number]> = [
        [1, 2, 4],
        [3, 4, 64],
        [4, 5, 64],
        [7, 8, 4],
        [8, 9, 20],
    ];
    for (const [from, to, ticks] of EXPIRY_TABLE) {
        test(`AC-5 stage ${from} expiring moves to stage ${to} with tintTicks=${ticks}`, () => {
            const mark = makeMark({ tintStage: from, tintTicks: 1, timerTicks: 100000 });
            tickAirstrikeTintPulse(mark, makeGame());
            expect(mark.tintStage).toBe(to);
            expect(mark.tintTicks).toBe(ticks);
        });
    }

    test('AC-6 stage 2 expiring moves to stage 3 with tintTicks = 20 + RandomRanged(-5, 5)', () => {
        let capturedArgs: [number, number] | undefined;
        const low = makeMark({ tintStage: 2, tintTicks: 1, timerTicks: 100000 });
        tickAirstrikeTintPulse(low, makeGame((min, max) => {
            capturedArgs = [min, max];
            return -5;
        }));
        // Randomizer::RandomRanged(-5, 5) @0x65C7E0: both bounds included.
        expect(capturedArgs).toEqual([-5, 5]);
        expect(low.tintStage).toBe(3);
        expect(low.tintTicks).toBe(15);

        const high = makeMark({ tintStage: 2, tintTicks: 1, timerTicks: 100000 });
        tickAirstrikeTintPulse(high, makeGame(() => 5));
        expect(high.tintStage).toBe(3);
        expect(high.tintTicks).toBe(25);

        const mid = makeMark({ tintStage: 2, tintTicks: 1, timerTicks: 100000 });
        tickAirstrikeTintPulse(mid, makeGame(() => 0));
        expect(mid.tintStage).toBe(3);
        expect(mid.tintTicks).toBe(20);
    });

    test('AC-7 stage 5 expiring with timerTicks >= 158 loops back to stage 4 with tintTicks=64', () => {
        for (const timerTicks of [158, 200]) {
            const mark = makeMark({ tintStage: 5, tintTicks: 1, timerTicks });
            tickAirstrikeTintPulse(mark, makeGame());
            expect(mark.tintStage).toBe(4);
            expect(mark.tintTicks).toBe(64);
        }
    });

    test('AC-8 stage 5 expiring with timerTicks < 158 moves to stage 6 without charging tintTicks', () => {
        const mark = makeMark({ tintStage: 5, tintTicks: 1, timerTicks: 157 });
        tickAirstrikeTintPulse(mark, makeGame());
        expect(mark.tintStage).toBe(6);
        // 0070EB52 writes only the stage field; the tint-timer fields are
        // never touched on this branch, so the expiring remainder is left as-is.
        expect(mark.tintTicks).toBe(1);
    });

    test('AC-9 stage 6 holds while timerTicks is above 30', () => {
        for (const timerTicks of [31, 158]) {
            const mark = makeMark({ tintStage: 6, tintTicks: 1, timerTicks });
            tickAirstrikeTintPulse(mark, makeGame());
            expect(mark.tintStage).toBe(6);
        }
    });

    test('AC-10 stage 6 at timerTicks <= 30 moves to stage 7 with tintTicks=6', () => {
        for (const timerTicks of [30, 10, 0]) {
            const mark = makeMark({ tintStage: 6, tintTicks: 1, timerTicks });
            tickAirstrikeTintPulse(mark, makeGame());
            expect(mark.tintStage).toBe(7);
            expect(mark.tintTicks).toBe(6);
        }
    });

    test('AC-11 stage 9 expiring moves to stage 10', () => {
        const mark = makeMark({ tintStage: 9, tintTicks: 1, timerTicks: 100000 });
        tickAirstrikeTintPulse(mark, makeGame());
        expect(mark.tintStage).toBe(10);
    });

    test('AC-12 stage 10 is terminal', () => {
        const mark = makeMark({ tintStage: 10, tintTicks: 0, timerTicks: 5 });
        tickAirstrikeTintPulse(mark, makeGame());
        expect(mark.tintStage).toBe(10);
        tickAirstrikeTintPulse(mark, makeGame());
        expect(mark.tintStage).toBe(10);
    });
});

describe('Airstrike tint pulse - the intensity curve @0x70E4B0', () => {
    // f in 1/256ths, per AC-13's table. Chosen rem values are picked so the
    // /6 and /20 branches do not divide evenly, exercising the truncation.
    const F_TABLE: Array<[number, number, number]> = [
        [1, 0, 512],    // (12-0)*256/6 = 512 exact
        [7, 11, 42],    // (12-11)*256/6 = 42.67 -> 42
        [2, 0, 512],
        [8, 999, 512],  // constant, independent of rem
        [3, 0, 256],    // (0+20)*256/20 = 256 exact
        [9, 7, 345],    // (7+20)*256/20 = 345.6 -> 345
        [4, 0, 512],    // (128-0)*256/64 = 512
        [4, 50, 312],   // (128-50)*256/64 = 312
        [5, 0, 256],    // (0+64)*256/64 = 256
        [5, 10, 296],   // (10+64)*256/64 = 296
        [6, 0, 256],
        [6, 12345, 256], // constant, independent of rem
    ];
    for (const [stage, rem, f] of F_TABLE) {
        test(`AC-13 stage ${stage} at rem=${rem} scales by f=${f}/256`, () => {
            // Read the multiplier back out through a neutral base intensity of
            // 256 (1.0x): (256 * f) >> 8 === f exactly, for every f in the table.
            expect(getAirstrikeTintIntensity(stage, rem, 256)).toBe(f);
        });
    }

    test('AC-14 stages 1..9 scale the input intensity by f/256 with an arithmetic shift', () => {
        // stage 7, rem 11 -> f=42 (AC-13); 1000*42 = 42000 >> 8 = 164 (floor).
        expect(getAirstrikeTintIntensity(7, 11, 1000)).toBe(164);
        // stage 3, rem 0 -> f=256 (1.0x): the input passes through unscaled.
        expect(getAirstrikeTintIntensity(3, 0, 777)).toBe(777);
    });

    test('AC-14 stages 1..9 clamp the scaled result to 2000', () => {
        // stage 6 -> f=256 (1.0x): 3000 would pass through unclamped were it
        // not for the ceiling this range enforces.
        expect(getAirstrikeTintIntensity(6, 0, 3000)).toBe(2000);
        // Just under the ceiling is left alone.
        expect(getAirstrikeTintIntensity(6, 0, 1999)).toBe(1999);
    });

    test('AC-15 stage 0 returns the input intensity unchanged and unclamped', () => {
        expect(getAirstrikeTintIntensity(0, 0, 5000)).toBe(5000);
        expect(getAirstrikeTintIntensity(0, 999, 1)).toBe(1);
    });

    test('AC-15 stage 10 and beyond return the input intensity unchanged and unclamped', () => {
        expect(getAirstrikeTintIntensity(10, 0, 5000)).toBe(5000);
        expect(getAirstrikeTintIntensity(11, 0, 5000)).toBe(5000);
    });
});
