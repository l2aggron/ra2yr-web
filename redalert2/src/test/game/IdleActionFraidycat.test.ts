import { describe, expect, test } from 'bun:test';
// Warhead -> GameObject sits in an import cycle with the trait registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { Infantry } from '@/game/gameobject/Infantry';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { Task } from '@/game/gameobject/task/system/Task';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { StanceType } from '@/game/gameobject/infantry/StanceType';

// Task 5.5cd yr-idle-action-fraidycat-roll. Retail InfantryClass::ProcessIdleAction
// 0x51CDB0 (c:239553-239660), vtable +0x478, called from Mission_Guard 0x4D5070
// and Mission_AreaGuard 0x4D6AA0 once the gate 0x5216D0 lets it through:
// 1. the idle timer (+0x168) is re-armed to
//    trunc((f*1800 - f*450) * r + f*450), f = IdleActionFrequency
//    (Rules+0x1710), r one synchronous draw (c:239575-239583);
// 2. a Fraidycat (+0xEBF) of a house that is not human (0x50B730) with a
//    panic counter (+0x6D4) above 50 calls Scatter(empty, 1, 0) and returns,
//    with no roll (c:239584-239586, c:239654-239657);
// 3. v = Range(0, 10); a COW draws a second Range(0, 10) and takes v = 8 when
//    it is below 5 (c:239588-239591);
// 4. v = 8 runs (Scatter) IF the type is COW, OR the house is not human and
//    the type is Fraidycat (c:239626-239639). Other values turn or play Idle1
//    or Idle2, which this engine leaves to the renderer.
// The port draws the 0..10 roll only where it decides something (decision F2).

// INIClass::ReadDouble 0x5283D0 parses `.15` through sscanf("%f"): the float32 nearest 0.15.
const FREQUENCY = Math.fround(0.15);

interface Draw {
    kind: 'random' | 'int';
    min?: number;
    max?: number;
}

/** A game stub: the draw log, a scripted `generateRandom` and a scripted queue of `generateRandomInt` answers. */
function fakeGame(o: { random?: number; ints?: number[] } = {}) {
    const draws: Draw[] = [];
    const ints = [...(o.ints ?? [])];
    const game: any = {
        draws,
        rules: { audioVisual: { idleActionFrequency: FREQUENCY } },
        generateRandom() {
            draws.push({ kind: 'random' });
            return o.random ?? 0.5;
        },
        generateRandomInt(min: number, max: number) {
            draws.push({ kind: 'int', min, max });
            return ints.length ? ints.shift()! : 0;
        },
    };
    return game;
}

interface SoldierOpts {
    name?: string;
    house?: 'ai' | 'human' | 'neutral';
    fraidycat?: boolean;
    panic?: number;
}

/** A real Infantry from Infantry.factory, with a real UnitOrderTrait. */
function soldier(o: SoldierOpts = {}) {
    const name = o.name ?? 'CIV1';
    const rules = { name, fraidycat: o.fraidycat ?? true, fearless: false, speed: 4 };
    const house = o.house ?? 'ai';
    const owner = { isAi: house === 'ai', isNeutral: house === 'neutral', isCombatant: () => true };
    const unit: any = Infantry.factory(name, rules as any, owner as any, {} as any);
    unit.owner = owner;
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.panicTrait.frames = o.panic ?? 0;
    return unit;
}

/**
 * One tick of the idle trait on the tick its timer runs out: the unit has
 * been idle and the timer stands at 0, so this tick runs the idle action.
 */
function runIdleAction(unit: any, game: any) {
    const trait: any = unit.idleActionTrait;
    trait.idle = true;
    trait.cooldownTicks = 0;
    game.draws.length = 0;
    trait[NotifyTick.onTick](unit, game);
}

const scatters = (unit: any): ScatterTask[] => unit.unitOrderTrait.getTasks().filter((t: Task) => t instanceof ScatterTask);
const awayFrom = (task: ScatterTask) => (task as any).options?.awayFrom;
const intDraws = (game: any) => game.draws.filter((d: Draw) => d.kind === 'int');

describe('idle action, InfantryClass::ProcessIdleAction 0x51CDB0', () => {
    test('5.5cd gate 0x5216D0: a prone infantryman runs no idle action and draws nothing until it stands', () => {
        const game = fakeGame({ ints: [8] });
        const unit = soldier({ panic: 51 });
        unit.panicTrait.prone = true;
        runIdleAction(unit, game);
        expect({ draws: game.draws.length, tasks: unit.unitOrderTrait.getTasks().length, due: unit.idleActionTrait.actionDueThisTick() })
            .toEqual({ draws: 0, tasks: 0, due: false });
        unit.panicTrait.prone = false;
        unit.idleActionTrait[NotifyTick.onTick](unit, game);
        expect(scatters(unit).length).toBe(1);
    });

    test('5.5cd gate 0x5216D0: a deployed Fraidycat with a panic counter of 51 runs no idle action', () => {
        const game = fakeGame({ ints: [8] });
        const unit = soldier({ panic: 51 });
        unit.stance = StanceType.Deployed;
        runIdleAction(unit, game);
        expect({ draws: game.draws.length, tasks: unit.unitOrderTrait.getTasks().length }).toEqual({ draws: 0, tasks: 0 });
    });

    test('5.5cd AC-1: an AI Fraidycat with a panic counter of 51 queues one ScatterTask with no awayFrom', () => {
        const game = fakeGame({ ints: [3] });
        const unit = soldier({ panic: 51 });
        runIdleAction(unit, game);
        const tasks = unit.unitOrderTrait.getTasks();
        expect(tasks.length).toBe(1);
        expect(tasks[0]).toBeInstanceOf(ScatterTask);
        expect(awayFrom(tasks[0])).toBeUndefined();
    });

    test('5.5cd AC-1: a neutral Fraidycat with a panic counter of 51 takes the same run', () => {
        const game = fakeGame({ ints: [3] });
        const unit = soldier({ house: 'neutral', panic: 51 });
        runIdleAction(unit, game);
        expect(scatters(unit).length).toBe(1);
    });

    test('5.5cd AC-2: the panic branch draws no generateRandomInt(0, 10), only the one generateRandom', () => {
        const game = fakeGame({ ints: [3] });
        const unit = soldier({ panic: 51 });
        runIdleAction(unit, game);
        expect(game.draws).toEqual([{ kind: 'random' }]);
    });

    test('5.5cd AC-3: at a panic counter of 50 the idle action draws one generateRandomInt(0, 10) after its generateRandom', () => {
        const game = fakeGame({ ints: [3] });
        const unit = soldier({ panic: 50 });
        runIdleAction(unit, game);
        expect(game.draws).toEqual([{ kind: 'random' }, { kind: 'int', min: 0, max: 10 }]);
    });

    test('5.5cd AC-4: a roll of 8 queues one ScatterTask with no awayFrom', () => {
        const game = fakeGame({ ints: [8] });
        const unit = soldier({ panic: 50 });
        runIdleAction(unit, game);
        const tasks = unit.unitOrderTrait.getTasks();
        expect(tasks.length).toBe(1);
        expect(tasks[0]).toBeInstanceOf(ScatterTask);
        expect(awayFrom(tasks[0])).toBeUndefined();
    });

    for (const roll of [0, 1, 2, 3, 4, 5, 6, 7, 9, 10]) {
        test(`5.5cd AC-5: a roll of ${roll} queues no task`, () => {
            const game = fakeGame({ ints: [roll] });
            const unit = soldier({ panic: 0 });
            runIdleAction(unit, game);
            expect(intDraws(game)).toEqual([{ kind: 'int', min: 0, max: 10 }]);
            expect(unit.unitOrderTrait.getTasks().length).toBe(0);
        });
    }

    test('5.5cd AC-6: an idle action that queues no ScatterTask reports actionDueThisTick() true', () => {
        for (const o of [
            { game: fakeGame({ ints: [3] }), unit: soldier({ panic: 0 }) },
            { game: fakeGame({ ints: [8] }), unit: soldier({ house: 'human', panic: 0 }) },
            { game: fakeGame(), unit: soldier({ name: 'E1', fraidycat: false }) },
        ]) {
            runIdleAction(o.unit, o.game);
            expect(scatters(o.unit).length).toBe(0);
            expect(o.unit.idleActionTrait.actionDueThisTick()).toBe(true);
        }
    });

    test('5.5cd AC-7: an idle action that queues a ScatterTask reports actionDueThisTick() false', () => {
        for (const o of [
            { game: fakeGame({ ints: [3] }), unit: soldier({ panic: 51 }) },
            { game: fakeGame({ ints: [8] }), unit: soldier({ panic: 0 }) },
        ]) {
            runIdleAction(o.unit, o.game);
            expect(scatters(o.unit).length).toBe(1);
            expect(o.unit.idleActionTrait.actionDueThisTick()).toBe(false);
        }
    });

    test('5.5cd AC-8: a human-house Fraidycat with a counter of 300 and a stub roll of 8 queues no task', () => {
        const game = fakeGame({ ints: [8, 8] });
        const unit = soldier({ house: 'human', panic: 300 });
        runIdleAction(unit, game);
        expect(unit.unitOrderTrait.getTasks().length).toBe(0);
    });

    test('5.5cd AC-9: an infantryman that is neither Fraidycat nor COW draws no generateRandomInt', () => {
        for (const house of ['ai', 'human', 'neutral'] as const) {
            const game = fakeGame({ ints: [8] });
            const unit = soldier({ name: 'E1', fraidycat: false, house, panic: 300 });
            runIdleAction(unit, game);
            expect(intDraws(game)).toEqual([]);
            expect(unit.unitOrderTrait.getTasks().length).toBe(0);
        }
    });

    test('5.5cd AC-10: a human-house COW with rolls 3 then 4 queues one ScatterTask', () => {
        const game = fakeGame({ ints: [3, 4] });
        const unit = soldier({ name: 'COW', house: 'human', panic: 0 });
        runIdleAction(unit, game);
        expect(intDraws(game)).toEqual([{ kind: 'int', min: 0, max: 10 }, { kind: 'int', min: 0, max: 10 }]);
        expect(scatters(unit).length).toBe(1);
        expect(unit.unitOrderTrait.getTasks().length).toBe(1);
    });

    test('5.5cd AC-10: the COW test ignores case, as __strcmpi does', () => {
        const game = fakeGame({ ints: [3, 4] });
        const unit = soldier({ name: 'cow', house: 'human', fraidycat: false, panic: 0 });
        runIdleAction(unit, game);
        expect(scatters(unit).length).toBe(1);
    });

    test('5.5cd AC-11: a human-house COW with rolls 3 then 5 queues no task', () => {
        const game = fakeGame({ ints: [3, 5] });
        const unit = soldier({ name: 'COW', house: 'human', panic: 0 });
        runIdleAction(unit, game);
        expect(intDraws(game).length).toBe(2);
        expect(unit.unitOrderTrait.getTasks().length).toBe(0);
    });

    for (const [random, ticks] of [[0, 67], [0.5, 168], [0.999, 269]] as const) {
        test(`5.5cd AC-12: generateRandom ${random} re-arms the timer to ${ticks} ticks`, () => {
            const game = fakeGame({ random, ints: [3] });
            const unit = soldier({ name: 'E1', fraidycat: false });
            runIdleAction(unit, game);
            expect(unit.idleActionTrait.debugGetState().cooldownTicks).toBe(ticks);
        });
    }

    test('5.5cd AC-12: entering idle arms the timer with the same formula', () => {
        const game = fakeGame({ random: 0.5 });
        const unit = soldier({ name: 'E1', fraidycat: false });
        unit.idleActionTrait[NotifyTick.onTick](unit, game);
        expect(unit.idleActionTrait.debugGetState()).toEqual({ cooldownTicks: 168, idle: true });
    });

    test('5.5cd AC-13: AudioVisualRules reads IdleActionFrequency=.15 as 0.15 (its float32, unscaled)', () => {
        const ini = new IniFile('[AudioVisual]\nIdleActionFrequency=.15\n');
        const audioVisual: any = new AudioVisualRules().readIni(ini.getSection('AudioVisual') as any);
        expect(audioVisual.idleActionFrequency).toBe(Math.fround(0.15));
        expect(audioVisual.idleActionFrequency).toBeCloseTo(0.15, 7);
    });
});
