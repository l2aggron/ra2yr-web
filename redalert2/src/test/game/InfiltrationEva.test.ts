import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { RadarRules, RadarEventType } from '@/game/rules/general/RadarRules';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { AgentTrait, InfiltrationBranch } from '@/game/gameobject/trait/AgentTrait';
import { BuildingInfiltrationEvent } from '@/game/event/BuildingInfiltrationEvent';
import { RadarEvent } from '@/game/event/RadarEvent';
import { InfiltrateBuildingTask } from '@/game/gameobject/task/InfiltrateBuildingTask';
import { FactoryType } from '@/game/rules/TechnoRules';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

// Task infiltration-eva-lines (yr-port 1.8n-2): BuildingClass::Infiltrate 0x4571E0 raises radar event 9 and plays
// the EVA line of the first matching branch (R, P, T, S, C, F) to the victim and the spy.

const iniRules = () => {
    const rules = new RadarRules();
    rules.readIni({ getNumber: () => 1, getDouble: () => 1 });
    return rules;
};
const at = (rx: number, ry: number): any => ({ rx, ry, z: 0 });
const radar = new RadarTrait();
const B = InfiltrationBranch;

function house(name: string, extra: any = {}): any {
    return {
        name, credits: 1000, buildings: new Set(), radarTrait: { activeEvents: [] as any[] },
        powerTrait: { setBlackoutFor: () => undefined },
        production: { addStolenTech: () => undefined, addVeteranType: () => undefined },
        ...extra,
    };
}
function setup(spec: { rules?: any; superWeapon?: boolean; factoryType?: any; buildTech?: boolean; victimSpySat?: boolean } = {}) {
    const victim = house('victim');
    const spy = house('spy');
    const timer = { resetTimer: () => { timer.resets++; }, resets: 0 };
    const target: any = {
        name: 'BLDG', owner: victim, tile: at(10, 10),
        rules: { radar: false, power: 0, storage: 0, aiBasePlanningSide: 0, spySat: false, factory: spec.factoryType ?? FactoryType.None, ...spec.rules },
        superWeaponTrait: spec.superWeapon ? { getSuperWeapon: () => timer } : undefined,
        factoryTrait: spec.factoryType !== undefined ? { type: spec.factoryType } : undefined,
    };
    const dispatched: any[] = [];
    const resets: any[] = [];
    const game: any = {
        currentTick: 100,
        rules: {
            general: { radar: iniRules(), spyPowerBlackout: 10, spyMoneyStealPercent: 0.5 },
            ai: { buildTech: spec.buildTech ? ['BLDG'] : [] },
        },
        events: { dispatch: (e: any) => dispatched.push(e) },
        traits: { get: (c: any) => (c === RadarTrait ? radar : undefined) },
        mapShroudTrait: { isSpySatActive: () => !!spec.victimSpySat, reshroudMap: (h: any) => resets.push(h) },
    };
    const agent: any = { owner: spy };
    return { victim, spy, target, game, agent, dispatched, resets, timer };
}
const run = (s: ReturnType<typeof setup>) => new AgentTrait().infiltrate(s.agent, s.target, s.game);

const BRANCH_SPECS: Array<[InfiltrationBranch, any]> = [
    [B.Radar, { rules: { radar: true } }],
    [B.Power, { rules: { power: 10 } }],
    [B.TechSteal, { buildTech: true }],
    [B.SuperWeapon, { superWeapon: true }],
    [B.Cash, { rules: { storage: 5 } }],
    [B.Veteran, { factoryType: FactoryType.UnitType }],
    [B.None, {}],
];

describe('event 9 creation', () => {
    test('1.8n-2 AC-1 infiltration adds one BuildingInfiltrated at the building tile to the victim', () => {
        const s = setup();
        run(s);
        expect(s.victim.radarTrait.activeEvents).toEqual([{ startTick: 100, tile: at(10, 10), type: RadarEventType.BuildingInfiltrated }]);
    });
    test('1.8n-2 AC-2 infiltration adds one BuildingInfiltrated at the building tile to the spy owner', () => {
        const s = setup();
        run(s);
        expect(s.spy.radarTrait.activeEvents).toEqual([{ startTick: 100, tile: at(10, 10), type: RadarEventType.BuildingInfiltrated }]);
    });
    test('1.8n-2 AC-3 a second infiltration at offset (0,0) still dispatches a RadarEvent to the victim', () => {
        const s = setup();
        run(s);
        s.dispatched.length = 0;
        run(s);
        const events = s.dispatched.filter((e) => e instanceof RadarEvent && e.target === s.victim);
        expect(events.length).toBe(1);
    });
    test('1.8n-2 AC-4 addEventForPlayer returns true when it creates an event', () => {
        const s = setup();
        expect(radar.addEventForPlayer(RadarEventType.BuildingInfiltrated, s.victim, at(1, 1), s.game, true)).toBe(true);
    });
    test('1.8n-2 AC-5 addEventForPlayer returns false when it suppresses an event', () => {
        const s = setup();
        radar.addEventForPlayer(RadarEventType.UnitRepaired, s.victim, at(1, 1), s.game, true);
        expect(radar.addEventForPlayer(RadarEventType.UnitRepaired, s.victim, at(1, 1), s.game, true)).toBe(false);
    });
});

describe('branch chain', () => {
    test.each(BRANCH_SPECS)('1.8n-2 AC-6 a building matching only %p reports that branch', (branch, spec) => {
        expect(run(setup(spec))?.branch).toBe(branch);
    });
    test('1.8n-2 AC-7 a Radar and Power building starts no power blackout', () => {
        const s = setup({ rules: { radar: true, power: 10 } });
        let blackouts = 0;
        s.victim.powerTrait.setBlackoutFor = () => { blackouts++; };
        expect(run(s)?.branch).toBe(B.Radar);
        expect(blackouts).toBe(0);
    });
    test('1.8n-2 AC-8 a BuildTech building with a super weapon leaves the super weapon timer unchanged', () => {
        const s = setup({ buildTech: true, superWeapon: true });
        expect(run(s)?.branch).toBe(B.TechSteal);
        expect(s.timer.resets).toBe(0);
    });
    test('1.8n-2 AC-9 a victim with a SpySat building still reports Radar for a radar building and calls reshroudMap', () => {
        const s = setup({ rules: { radar: true }, victimSpySat: true });
        const outcome = run(s);
        expect(outcome?.branch).toBe(B.Radar);
        expect(outcome?.victimSpySat).toBe(true);
        expect(s.resets.length).toBe(1);
    });
    test('1.8n-5 AC-12 a radar building infiltrated calls reshroudMap for the victim', () => {
        const s = setup({ rules: { radar: true } });
        run(s);
        expect(s.resets).toEqual([s.victim]);
    });
    test('1.8n-5 AC-13 a victim whose SpySat flag is off reports victimSpySat false', () => {
        const s = setup({ rules: { radar: true } });
        s.victim.buildings.add({ rules: { spySat: true } });
        expect(run(s)?.victimSpySat).toBe(false);
    });
});

describe('SoundHandler', () => {
    const VICTIM: Record<number, string[]> = {
        [B.Radar]: ['EVA_RadarSabotaged'],
        [B.Power]: ['EVA_PowerSabotaged'],
        [B.TechSteal]: ['EVA_TechnologyStolen'],
        [B.SuperWeapon]: ['EVA_BuildingInfiltrated'],
        [B.Cash]: ['EVA_CashStolen'],
        [B.Veteran]: ['EVA_TechnologyStolen'],
    };
    const SPY: Record<number, string[]> = {
        [B.Radar]: ['EVA_BuildingInfRadarSabotaged'],
        [B.Power]: ['EVA_BuildingInfiltrated', 'EVA_EnemyBasePoweredDown'],
        [B.TechSteal]: ['EVA_BuildingInfiltrated', 'EVA_NewTechnologyAcquired'],
        [B.SuperWeapon]: ['EVA_BuildingInfiltrated'],
        [B.Cash]: ['EVA_BuildingInfCashStolen'],
        [B.Veteran]: ['EVA_BuildingInfiltrated', 'EVA_NewTechnologyAcquired'],
    };
    const victim: any = { name: 'victim' };
    const spy: any = { name: 'spy' };
    const other: any = { name: 'other' };
    function sound(me: any) {
        const plays: string[] = [];
        const eva: any = { play: (n: string) => plays.push(n), silence: () => undefined };
        const game: any = { rules: { colors: new Map() } };
        const handler: any = new SoundHandler(game, { playEffect: () => undefined } as any, eva, { play: () => undefined } as any, undefined, { addSystemMessage: () => undefined } as any, { get: (k: string) => k } as any, me);
        return { handler, plays };
    }
    const event = (branch: InfiltrationBranch, o: { victimEvent?: boolean; spyEvent?: boolean; victimSpySat?: boolean } = {}) =>
        new BuildingInfiltrationEvent({ owner: victim, tile: at(1, 1) }, { owner: spy }, {
            branch, victimEvent: o.victimEvent ?? true, spyEvent: o.spyEvent ?? true, victimSpySat: o.victimSpySat ?? false,
        });
    const withLines: Array<[InfiltrationBranch]> = [[B.Radar], [B.Power], [B.TechSteal], [B.SuperWeapon], [B.Cash], [B.Veteran]];

    test.each(withLines)('1.8n-2 AC-10 branch %p plays the victim lines in order', (branch) => {
        const { handler, plays } = sound(victim);
        handler.handleGameEvent(event(branch));
        expect(plays).toEqual(VICTIM[branch]);
    });
    test.each(withLines)('1.8n-2 AC-11 branch %p plays the spy lines in order', (branch) => {
        const { handler, plays } = sound(spy);
        handler.handleGameEvent(event(branch));
        expect(plays).toEqual(SPY[branch]);
    });
    test('9.37 AC-2 Cloning Vats make no veterans: they have no Factory key', () => {
        const s = setup({ factoryType: FactoryType.InfantryType, rules: { factory: FactoryType.None, cloning: true } });
        const kinds: any[] = [];
        s.spy.production.addVeteranType = (kind: any) => kinds.push(kind);
        expect(run(s).branch).toBe(B.None);
        expect(kinds).toEqual([]);
    });
    test('1.8n-2 AC-12 a third player hears nothing', () => {
        const { handler, plays } = sound(other);
        for (const [branch] of withLines) handler.handleGameEvent(event(branch));
        expect(plays).toEqual([]);
    });
    const noSuper: Array<[InfiltrationBranch, string]> = [B.Radar, B.Power, B.TechSteal, B.Cash, B.Veteran]
        .flatMap((b) => [[b, 'victim'], [b, 'spy']] as Array<[InfiltrationBranch, string]>);
    test.each(noSuper)('1.8n-2 AC-13 branch %p without the %p event plays nothing', (branch, role) => {
        const { handler, plays } = sound(role === 'victim' ? victim : spy);
        handler.handleGameEvent(event(branch, { victimEvent: role !== 'victim', spyEvent: role !== 'spy' }));
        expect(plays).toEqual([]);
    });
    test('1.8n-2 AC-14 a SuperWeapon branch plays EVA_BuildingInfiltrated to the victim without a created event', () => {
        const { handler, plays } = sound(victim);
        handler.handleGameEvent(event(B.SuperWeapon, { victimEvent: false }));
        expect(plays).toEqual(['EVA_BuildingInfiltrated']);
    });
    test('1.8n-2 AC-15 Radar with victimSpySat plays nothing to the victim', () => {
        const { handler, plays } = sound(victim);
        handler.handleGameEvent(event(B.Radar, { victimSpySat: true }));
        expect(plays).toEqual([]);
    });
    test('1.8n-2 AC-16 Radar with victimSpySat plays nothing to the spy', () => {
        const { handler, plays } = sound(spy);
        handler.handleGameEvent(event(B.Radar, { victimSpySat: true }));
        expect(plays).toEqual([]);
    });
    test('1.8n-2 AC-17 a type 9 RadarEvent plays nothing', () => {
        const { handler, plays } = sound(victim);
        handler.handleGameEvent(new RadarEvent(victim, RadarEventType.BuildingInfiltrated, at(1, 1), true));
        expect(plays).toEqual([]);
    });
    test('1.8n-2 a BuildingInfiltration event without an outcome plays nothing', () => {
        const { handler, plays } = sound(victim);
        handler.handleGameEvent(new BuildingInfiltrationEvent({ owner: victim, tile: at(1, 1) }, { owner: spy }));
        expect(plays).toEqual([]);
    });
});

describe('InfiltrateBuildingTask', () => {
    test('1.8n-2 the task passes the infiltrate outcome into the BuildingInfiltrationEvent', () => {
        const s = setup({ rules: { storage: 5 } });
        s.agent.agentTrait = new AgentTrait();
        s.game.unspawnObject = () => undefined;
        const task: any = new InfiltrateBuildingTask(s.game, s.target);
        task.onEnter(s.agent);
        const ev = s.dispatched.find((e) => e instanceof BuildingInfiltrationEvent);
        expect(ev.outcome.branch).toBe(B.Cash);
        expect(ev.outcome.victimEvent).toBe(true);
    });
});
