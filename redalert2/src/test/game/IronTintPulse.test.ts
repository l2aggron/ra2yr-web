import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { InvulnerableTrait } from '@/game/gameobject/trait/InvulnerableTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { getIronTintIntensity, tickIronTintPulse } from '@/game/gameobject/trait/IronTintPulse';

// Task yr-object-tints-retail (yr-port 5.4t). Two retail routines:
//
//  - the Iron Curtain tint-stage automaton @0x70E5A0, run from
//    TechnoClass::Update off IronTintTimer (+0x198) / IronTintStage (+0x1A4)
//    and the Iron Curtain's own timer (+0x18C) - `tickIronTintPulse`;
//  - the brightness curve @0x70E380, which scales the draw's intensity by a
//    per-stage factor in 1/256ths - `getIronTintIntensity`.
//
// `[AudioVisual]` gains the three `[ColorAdd]` indices the draws read beside
// LaserTargetColor: IronCurtainColor (Rules+0x18A8), BerserkColor (+0x18AC)
// and ForceShieldColor (+0x18B0).

function makeGame(generateRandomInt: (min: number, max: number) => number = () => 0): any {
    return { generateRandomInt, currentTick: 0 };
}

function readAudioVisual(body: string): AudioVisualRules {
    const ini = new IniFile(`[AudioVisual]\n${body}\n`);
    return new AudioVisualRules().readIni(ini.getSection('AudioVisual') as any);
}

describe('[AudioVisual] tint colour indices', () => {
    test('AC-1 BerserkColor is read as an integer', () => {
        // The stock line, inline comment included (rulesmd.ini:627).
        const av = readAudioVisual('BerserkColor=4;0');
        expect(av.berserkColor).toBe(4);
    });

    test('AC-2 IronCurtainColor and ForceShieldColor are read as integers', () => {
        const av = readAudioVisual('IronCurtainColor=0;4\nForceShieldColor=6');
        expect(av.ironCurtainColor).toBe(0);
        expect(av.forceShieldColor).toBe(6);
        expect(readAudioVisual('IronCurtainColor=4').ironCurtainColor).toBe(4);
    });

    test('AC-2 the three indices default to 0 when the key is absent', () => {
        const av = readAudioVisual('Gravity=6');
        expect(av.ironCurtainColor).toBe(0);
        expect(av.forceShieldColor).toBe(0);
        expect(av.berserkColor).toBe(0);
    });
});

describe('Iron Curtain tint pulse - the stage automaton @0x70E5A0', () => {
    test('AC-3 the pulse steps 0 -> 1 -> 2 -> 3 -> 4 -> 5 with durations 6/4/20/8/16', () => {
        const state = { tintStage: 0, tintTicks: 0 };
        const game = makeGame(() => 0);
        const entered: Array<[number, number, number]> = [];
        let last = 0;
        for (let tick = 0; tick < 60 && entered.length < 5; tick++) {
            tickIronTintPulse(state, 700, game);
            if (state.tintStage !== last) {
                entered.push([tick, state.tintStage, state.tintTicks]);
                last = state.tintStage;
            }
        }
        // [tick the stage was entered on, stage, the timer it was charged with]
        expect(entered).toEqual([
            [0, 1, 6],
            [6, 2, 4],
            [10, 3, 20],
            [30, 4, 8],
            [38, 5, 16],
        ]);
    });

    test('AC-3 the remainder counts down by one per tick while the stage holds', () => {
        const state = { tintStage: 1, tintTicks: 6 };
        const seen: number[] = [];
        for (let i = 0; i < 5; i++) {
            tickIronTintPulse(state, 700, makeGame());
            expect(state.tintStage).toBe(1);
            seen.push(state.tintTicks);
        }
        expect(seen).toEqual([5, 4, 3, 2, 1]);
    });

    test('AC-4 stage 2 expiring draws Random(-5, 5) from the synced generator', () => {
        const calls: Array<[number, number]> = [];
        for (const [roll, ticks] of [[-5, 15], [0, 20], [5, 25]] as const) {
            const state = { tintStage: 2, tintTicks: 1 };
            tickIronTintPulse(state, 700, makeGame((min, max) => {
                calls.push([min, max]);
                return roll;
            }));
            expect(state.tintStage).toBe(3);
            expect(state.tintTicks).toBe(ticks);
        }
        expect(calls).toEqual([[-5, 5], [-5, 5], [-5, 5]]);
    });

    test('AC-4 no other transition touches the generator', () => {
        let calls = 0;
        const game = makeGame(() => {
            calls++;
            return 0;
        });
        for (const stage of [0, 1, 3, 4, 5, 6, 7, 8, 9, 10]) {
            tickIronTintPulse({ tintStage: stage, tintTicks: 1 }, 20, game);
            tickIronTintPulse({ tintStage: stage, tintTicks: 1 }, 700, game);
        }
        expect(calls).toBe(0);
    });

    test('AC-5 stage 5 expiring with 54 or more curtain ticks left returns to stage 4', () => {
        for (const left of [54, 55, 700]) {
            const state = { tintStage: 5, tintTicks: 1 };
            tickIronTintPulse(state, left, makeGame());
            expect([state.tintStage, state.tintTicks]).toEqual([4, 8]);
        }
    });

    test('AC-5 stage 5 expiring with fewer than 54 curtain ticks left enters stage 6', () => {
        const state = { tintStage: 5, tintTicks: 1 };
        tickIronTintPulse(state, 53, makeGame());
        expect(state.tintStage).toBe(6);
    });

    test('AC-6 stage 6 holds above 30 curtain ticks and enters stage 7 at 30 or fewer', () => {
        const state = { tintStage: 6, tintTicks: 0 };
        tickIronTintPulse(state, 31, makeGame());
        expect(state.tintStage).toBe(6);
        tickIronTintPulse(state, 30, makeGame());
        expect([state.tintStage, state.tintTicks]).toEqual([7, 6]);
    });

    test('AC-6 the closing flash runs 7 -> 8 -> 9 -> 10 with durations 6/4/20', () => {
        const table: Array<[number, number, number | undefined]> = [
            [7, 8, 4],
            [8, 9, 20],
            [9, 10, undefined],
        ];
        for (const [from, to, ticks] of table) {
            const state = { tintStage: from, tintTicks: 1 };
            tickIronTintPulse(state, 20, makeGame());
            expect(state.tintStage).toBe(to);
            if (ticks !== undefined) {
                expect(state.tintTicks).toBe(ticks);
            }
        }
        // Stage 10 is terminal while the curtain lasts.
        const done = { tintStage: 10, tintTicks: 0 };
        tickIronTintPulse(done, 5, makeGame());
        expect(done.tintStage).toBe(10);
    });

    test('AC-7 an object that is not under the Iron Curtain has stage 0', () => {
        for (const stage of [0, 1, 4, 6, 9, 10]) {
            const state = { tintStage: stage, tintTicks: 3 };
            tickIronTintPulse(state, 0, makeGame());
            expect(state.tintStage).toBe(0);
        }
    });
});

describe('Iron Curtain tint pulse - the curve @0x70E380', () => {
    // [stage, remainder, factor in 1/256ths]. Each row is the retail formula
    // of that stage, evaluated by hand (gamemd.exe.c:644398-644431).
    const CURVE: Array<[number, number, number]> = [
        [1, 6, 256], // ((12 - 6) << 8) / 6
        [1, 3, 384],
        [1, 1, 469], // 2816 / 6, truncated
        [2, 4, 512],
        [2, 1, 512],
        [3, 25, 627], // (461*25 + 1020) / 20: the longest roll opens above 2x
        [3, 20, 512],
        [3, 15, 396],
        [3, 10, 281],
        [3, 1, 74],
        [4, 8, 51], // (1024 - 77*8) / 8
        [4, 4, 89],
        [4, 1, 118],
        [5, 16, 128], // (77*16 + 816) / 16
        [5, 8, 89],
        [5, 1, 55],
        [6, 0, 51],
        [6, 99, 51],
        [7, 6, 51], // (3072 - 461*6) / 6
        [7, 3, 281],
        [7, 1, 435],
        [8, 4, 512],
        [9, 20, 512], // ((20 + 20) << 8) / 20
        [9, 10, 384],
        [9, 1, 268],
    ];
    for (const [stage, rem, factor] of CURVE) {
        test(`AC-8 stage ${stage} with ${rem} ticks left scales by ${factor}/256`, () => {
            expect(getIronTintIntensity(stage, rem, 256)).toBe(factor);
        });
    }

    test('AC-8 stages 0 and 10 pass the intensity through unchanged', () => {
        expect(getIronTintIntensity(0, 0, 1000)).toBe(1000);
        expect(getIronTintIntensity(10, 0, 1000)).toBe(1000);
        // No 2000 ceiling outside stages 1..9 either.
        expect(getIronTintIntensity(0, 0, 2500)).toBe(2500);
    });

    test('AC-8 the result is (x * f) >> 8 with a ceiling of 2000', () => {
        expect(getIronTintIntensity(6, 0, 1000)).toBe(199); // 51000 >> 8
        expect(getIronTintIntensity(2, 1, 1000)).toBe(2000);
        expect(getIronTintIntensity(2, 1, 1200)).toBe(2000);
        expect(getIronTintIntensity(9, 1, 1000)).toBe(1046); // 268000 >> 8
    });
});

describe('InvulnerableTrait drives the pulse', () => {
    function tick(trait: InvulnerableTrait, game: any): void {
        game.currentTick++;
        (trait as any)[NotifyTick.onTick]({}, game);
    }

    test('AC-7 an untouched object stays on stage 0', () => {
        const trait = new InvulnerableTrait();
        const game = makeGame();
        tick(trait, game);
        expect(trait.tintStage).toBe(0);
        expect(trait.forceShielded).toBe(false);
    });

    test('AC-3 AC-5 AC-6 a 750-tick curtain runs the whole pulse and ends on stage 0', () => {
        const trait = new InvulnerableTrait();
        const game = makeGame(() => 0);
        trait.setActiveFor(750, game.currentTick);
        const firstTick = new Map<number, number>();
        const stageTicks = new Map<number, number>();
        for (let i = 1; i <= 750; i++) {
            tick(trait, game);
            if (!firstTick.has(trait.tintStage)) {
                firstTick.set(trait.tintStage, i);
            }
            stageTicks.set(trait.tintStage, (stageTicks.get(trait.tintStage) ?? 0) + 1);
        }
        expect(firstTick.get(1)).toBe(1);
        expect(firstTick.get(2)).toBe(7);
        expect(firstTick.get(3)).toBe(11);
        expect(firstTick.get(4)).toBe(31);
        expect(firstTick.get(5)).toBe(39);
        // 4 <-> 5 loops in 24-tick periods until fewer than 54 curtain ticks
        // remain when a stage 5 ends; stage 6 then waits for 30.
        expect(firstTick.get(6)).toBe(703);
        expect(firstTick.get(7)).toBe(720);
        expect(firstTick.get(8)).toBe(726);
        expect(firstTick.get(9)).toBe(730);
        // The curtain itself ends on tick 750, which resets the stage.
        expect(trait.isActive()).toBe(false);
        expect(trait.tintStage).toBe(0);
        // Stage 6, the flat dark hold, is the short gap before the closing
        // flash - the object spends the curtain in the 4 <-> 5 pulse.
        expect(stageTicks.get(6)).toBe(17);
        expect((stageTicks.get(4) ?? 0) + (stageTicks.get(5) ?? 0)).toBe(672);
    });

    test('a second curtain restarts the pulse from stage 0 (TechnoClass::IronCurtain @0x70E2B0)', () => {
        const trait = new InvulnerableTrait();
        const game = makeGame(() => 0);
        trait.setActiveFor(750, game.currentTick);
        for (let i = 0; i < 100; i++) {
            tick(trait, game);
        }
        expect(trait.tintStage).toBeGreaterThan(3);
        trait.setActiveFor(750, game.currentTick);
        expect(trait.tintStage).toBe(0);
        tick(trait, game);
        expect([trait.tintStage, trait.tintTicks]).toEqual([1, 6]);
    });

    test('the Force Shield flag follows the last application', () => {
        const trait = new InvulnerableTrait();
        const game = makeGame();
        trait.setActiveFor(500, game.currentTick, true);
        expect(trait.forceShielded).toBe(true);
        trait.setActiveFor(750, game.currentTick);
        expect(trait.forceShielded).toBe(false);
    });
});
