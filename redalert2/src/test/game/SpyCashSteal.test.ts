import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { RadarRules } from '@/game/rules/general/RadarRules';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { AgentTrait, InfiltrationBranch } from '@/game/gameobject/trait/AgentTrait';

// Task spy-cash-steal-rounding (yr-port 1.8n-4): BuildingClass::Infiltrate 0x4571E0 branch C takes
// Math::RoundToInt(money x float32 p) under x87 control word 0x0E7F, so the exact product is cut toward zero.

const arrays: Record<string, number[]> = {
    RadarEventSuppressionDistances: [8, 8, 8, 8, 8, 6],
    RadarEventVisibilityDurations: [200, 200, 200, 200, 200, 200],
    RadarEventDurations: [400, 400, 400, 600, 400, 400],
};
const radarRules = new RadarRules();
radarRules.readIni({ getNumberArray: (k: string) => arrays[k], getNumber: () => 1, getDouble: () => 1 });
const radar = new RadarTrait();

const house = (name: string, credits: number): any => ({
    name, credits, buildings: new Set(), radarTrait: { activeEvents: [] as any[] },
});

function steal(credits: number, p: number) {
    const victim = house('victim', credits);
    const spy = house('spy', 0);
    const target: any = {
        name: 'BLDG', owner: victim, tile: { rx: 10, ry: 10, z: 0 },
        rules: { radar: false, power: 0, storage: 5, spySat: false },
    };
    const game: any = {
        currentTick: 100,
        rules: { general: { radar: radarRules, spyMoneyStealPercent: p }, ai: { buildTech: [] } },
        events: { dispatch: () => undefined },
        traits: { get: () => radar },
        mapShroudTrait: { isSpySatActive: () => false },
    };
    const outcome = new AgentTrait().infiltrate({ owner: spy }, target, game);
    return { victim, spy, outcome };
}

const SCALE = 2 ** 24;
const CREDITS = 2130706433; // 2^31 - 2^24 + 1
const M = SCALE - 1; // p = 1 - 2^-24, exact in float32
const reference = (credits: number, m: number) => Number((BigInt(credits) * BigInt(m)) >> 24n);

const PAIRS: Array<[number, number]> = [
    [CREDITS, M],
    [2130706433, 16777213],
    [2147483647, 16777215],
    [1073741825, 16777215],
    [1001, 8388608],
    [123456, 11744051],
];

describe('spy cash steal rounding', () => {
    test('1.8n-4 AC-1 the spy gains 2130706305 credits at p = 1 - 2^-24', () => {
        const { spy, outcome } = steal(CREDITS, M / SCALE);
        expect(outcome.branch).toBe(InfiltrationBranch.Cash);
        expect(spy.credits).toBe(2130706305);
    });
    test('1.8n-4 AC-2 the victim keeps 128 credits at p = 1 - 2^-24', () => {
        expect(steal(CREDITS, M / SCALE).victim.credits).toBe(128);
    });
    test('1.8n-4 AC-3 1001 credits at p = 0.5 move 500', () => {
        const { spy, victim } = steal(1001, 0.5);
        expect(spy.credits).toBe(500);
        expect(victim.credits).toBe(501);
    });
    test.each(PAIRS)('1.8n-4 AC-4 credits %p, m %p: the spy gains the BigInt floor', (credits, m) => {
        expect(steal(credits, m / SCALE).spy.credits).toBe(reference(credits, m));
    });
    test.each(PAIRS)('1.8n-4 AC-5 credits %p, m %p: the victim loses what the spy gains', (credits, m) => {
        const { spy, victim } = steal(credits, m / SCALE);
        expect(credits - victim.credits).toBe(spy.credits);
    });
    test('1.8n-4 AC-6 p above 1 moves all credits', () => {
        const { spy, victim } = steal(1000, 1.5);
        expect(spy.credits).toBe(1000);
        expect(victim.credits).toBe(0);
    });
    test('1.8n-4 AC-7 p below 0 moves nothing', () => {
        const { spy, victim } = steal(1000, -0.5);
        expect(spy.credits).toBe(0);
        expect(victim.credits).toBe(1000);
    });
});
