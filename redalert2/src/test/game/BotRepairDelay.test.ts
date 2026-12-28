import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { QueueController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/queueController';
import { GameApi } from '@/game/api/GameApi';
import { QueueStatus } from '@/game/player/production/ProductionQueue';
import { AiRules } from '@/game/rules/AiRules';
import { DifficultyRules, DIFFICULTY_SECTIONS } from '@/game/rules/DifficultyRules';

// SPEC-BOT-29, SPEC-DIFF-11. Orders take effect after the update.
function scene(count = 3, difficultyIndex = 1, normal = '.02', reserve = 100) {
    const ini = new IniFile(`[AI]
CreditReserve=${reserve}
[Easy]
RepairDelay=.02
[Normal]
RepairDelay=${normal}
[Difficult]
RepairDelay=.05`);
    const rules = {
        ai: new AiRules().readIni(ini.getSection('AI')),
        difficulty: DIFFICULTY_SECTIONS.map(name => new DifficultyRules().readIni(ini.getSection(name))),
        vehicleRules: new Map(),
    };
    const house = { name: 'bot', credits: 500, difficultyIndex, isCombatant: () => true };
    const owned = Array.from({ length: count }, (_, i) => ({
        id: count - i, hitPoints: 50, maxHitPoints: 100, hasWrenchRepair: false, buildStatus: BuildStatus.Ready,
        rules: { type: ObjectType.Building, repairable: true, clickRepairable: true, constructionYard: i === 0 },
    }));
    let now = 0;
    const starts: number[] = [];
    const ids: number[] = [];
    const draws: number[][] = [];
    const game = Object.assign(new GameApi({ rules, getPlayerByName: () => house }, true), {
        getCurrentTick: () => now,
        getVisibleUnits: (_name: string, _kind: string, filter: (r: any) => boolean) =>
            owned.filter(o => filter(o.rules)).map(o => o.id),
        getUnitData: (id: number) => owned[count - id],
        generateRandomInt: (min: number, max: number) => {
            draws.push([min, max]);
            return draws.length % 2 ? min : max;
        },
    });
    const controller = new QueueController();
    const production = { getAvailableObjects: () => [], getQueueData: () => ({ status: QueueStatus.Idle, items: [] }) };
    const actions = { toggleRepairWrench: (id: number) => { ids.push(id); starts.push(now); } };
    function update(tick: number) {
        now = tick;
        const before = ids.length;
        controller.onAiUpdate({ game, player: { name: 'bot', actions, production } } as any, null, new Map(), () => undefined);
        for (const id of ids.slice(before)) owned[count - id].hasWrenchRepair = true;
    }
    return { house, owned, starts, ids, draws, update };
}

test('AC-1 starts one repair in owned order when the timer is free', () => {
    const s = scene();
    s.update(100);
    expect(s.ids).toEqual([3]);
    s.update(104);
    expect(s.ids).toEqual([3]);
    s.update(105);
    expect(s.ids).toEqual([3, 2]);
});

test('AC-2 draws from the assigned section, including a modded delay', () => {
    const cases = [scene(1, 0), scene(1, 1), scene(1, 2), scene(1, 1, '.125')];
    for (const s of cases) s.update(100);
    expect(cases.map(s => s.draws)).toEqual([[[4, 35]], [[4, 35]], [[11, 90]], [[28, 225]]]);
});

test('AC-3 keeps the mean gap at the mean draw plus one frame over 200 starts at periods 1 and 9', () => {
    for (const period of [1, 9]) {
        const s = scene(200);
        for (let tick = 0; tick <= 8000 && s.starts.length < 200; tick += period) s.update(tick);
        expect(s.starts).toHaveLength(200);
        expect(new Set(s.ids).size).toBe(200);
        const mean = (s.starts[199] - s.starts[0]) / 199;
        expect(Math.abs(mean / ((100 * 4 + 99 * 35) / 199 + 1) - 1)).toBeLessThanOrEqual(.02);
    }
});

test('AC-4 requires CreditReserve even for the construction yard', () => {
    for (const reserve of [100, 230]) {
        const s = scene(3, 1, '.02', reserve);
        s.house.credits = reserve - 1;
        s.update(100);
        expect(s.ids).toEqual([]);
        expect(s.draws).toEqual([]);
        s.house.credits++;
        s.update(101);
        expect(s.ids).toEqual([3]);
        s.update(105);
        expect(s.ids).toEqual([3, 2]);
    }
});

test('AC-5 skips active repairs without spending a timer draw', () => {
    const s = scene();
    s.owned[0].hasWrenchRepair = true;
    s.update(100);
    expect(s.ids).toEqual([2]);
    expect(s.draws).toHaveLength(1);
});

test('AC-6 passes over a building that cannot take a wrench order', () => {
    const cases: ((o: any) => void)[] = [
        o => { o.rules.clickRepairable = false; }, // [YAREFN] ClickRepairable=no
        o => { o.buildStatus = BuildStatus.BuildUp; },
        o => { o.buildStatus = BuildStatus.BuildDown; },
    ];
    for (const spoil of cases) {
        const s = scene();
        spoil(s.owned[0]);
        s.update(100);
        expect(s.ids).toEqual([2]);
        expect(s.draws).toHaveLength(1);
    }
});
