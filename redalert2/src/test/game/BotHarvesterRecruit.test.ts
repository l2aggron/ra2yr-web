import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { MissionController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missionController';
import { Mission, requestUnits, grabCombatants } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/mission';
import { Vector2 } from '@/game/math/Vector2';
import { AiTriggerDatabase } from '@/game/ai/thirdpartbot/builtIn/bot/logic/ai-ini/aiTriggerDb';

// Task yr-ai-harvester-unload-queue-stall, rework round 2 (bot houses).
// A DEFENSIVE GUARD, not the cause of the reported freeze (that cause is the
// waiting cell beyond HarvesterTooFarDistance, HarvesterUnloadQueue.test.ts).
// Stock aimd.ini names HARV (TaskForce 0ECCF03C-G) and CMIN (0ECC96CC-G), but
// only in the teams "Soviet War Miner" / "Allied Chrono Miner", whose scripts
// (0ECC9B0C-G 0=58,15; 0ECC92DC-G 0=58,1) readScriptMeta files as `guard`, so
// getEligibleAttackTriggers never turns them into attack missions. The guard
// keeps a mod's attack team naming a miner from taking the bot's working miners:
// retail never recruits one -- FootClass::CanBeRecruited @0x4DA230 and the
// TeamClass member checks @0x6EA610 / @0x6F1E20 all require
// MissionClass::IsRecruitableMission (@0x5B36E0) of the unit's current mission,
// and rulesmd.ini [Harvest] has Recruitable=no.

class RequestingMission extends Mission {
    constructor(name: string, private action: any, private priority = 50) {
        super(name, () => undefined);
    }
    _onAiUpdate() {
        return this.action;
    }
    getGlobalDebugText() {
        return undefined;
    }
    getPriority() {
        return this.priority;
    }
}

function context(units: any[]) {
    const byId = new Map(units.map((u) => [u.id, u]));
    const game: any = {
        getGameObjectData: (id: number) => byId.get(id),
        getVisibleUnits: () => units.map((u) => u.id),
        getCurrentTick: () => 0,
    };
    const actions: any = { setUnitDebugText: () => undefined, orderUnits: () => undefined };
    return { game, player: { name: 'bot', actions }, matchAwareness: {} } as any;
}

const unit = (id: number, name: string, rules: any) => ({
    id, name, rules: { name, ...rules }, tile: { rx: 10, ry: 10 }, owner: 'bot',
});

describe('the bot never recruits a working harvester (AC-13)', () => {
    test('a mission requesting HARV by type does not get the bot\'s miner', () => {
        const controller = new MissionController(() => undefined);
        const mission = new RequestingMission('attack_harv', requestUnits({ HARV: 50 }));
        controller.addMission(mission);
        const miner = unit(1, 'HARV', { harvester: true, isSelectableCombatant: false });
        const ctx = context([miner]);
        controller.onAiUpdate(ctx);
        controller.onAiUpdate(ctx);
        expect(mission.getUnitIds()).toEqual([]);
    });

    test('a Chrono Miner is not granted either', () => {
        const controller = new MissionController(() => undefined);
        const mission = new RequestingMission('attack_cmin', requestUnits({ CMIN: 50 }));
        controller.addMission(mission);
        const ctx = context([unit(2, 'CMIN', { harvester: true })]);
        controller.onAiUpdate(ctx);
        expect(mission.getUnitIds()).toEqual([]);
    });

    test('a grab for combatants skips a harvester even if a mod marks it a combatant', () => {
        const controller = new MissionController(() => undefined);
        const mission = new RequestingMission('defence', grabCombatants(new Vector2(10, 10), 20));
        controller.addMission(mission);
        const ctx = context([unit(3, 'HARV', { harvester: true, isSelectableCombatant: true })]);
        controller.onAiUpdate(ctx);
        expect(mission.getUnitIds()).toEqual([]);
    });

    test('the same request still gets a tank (the grant itself works)', () => {
        const controller = new MissionController(() => undefined);
        const mission = new RequestingMission('attack_tank', requestUnits({ HTNK: 50 }));
        controller.addMission(mission);
        const ctx = context([unit(4, 'HTNK', { isSelectableCombatant: true })]);
        controller.onAiUpdate(ctx);
        expect(mission.getUnitIds()).toEqual([4]);
    });
});

/** A minimal ai(md).ini: sections are maps of key -> value. */
function ini(sections: Record<string, Record<string, string>>) {
    const section = (values: Record<string, string>) => ({
        entries: new Map(Object.entries(values)),
        getString: (key: string, fallback = '') => values[key] ?? fallback,
        getNumber: (key: string, fallback = 0) => (values[key] === undefined ? fallback : Number(values[key])),
    });
    return { getSection: (name: string) => (sections[name] ? section(sections[name]) : undefined) };
}

/** An AITriggerTypes value: skirmish, weight 50, every difficulty, side 0. */
const trigger = (name: string, team: string) =>
    [name, team, '<all>', '1', '-1', '<none>', '0'.repeat(64), '50', '0', '100', '1', '0', '0', '0', '0', '1', '1', '1'].join(',');

describe('harvester TaskForces never become attack missions (AC-13, guard)', () => {
    const aiIni = ini({
        TaskForces: { 0: 'TF_HARV', 1: 'TF_TANK', 2: 'TF_MIXED' },
        TF_HARV: { Name: 'mod miner raid', 0: '1,HARV' },
        TF_TANK: { Name: 'tanks', 0: '3,HTNK' },
        TF_MIXED: { Name: 'tanks and a miner', 0: '2,HTNK', 1: '1,CMIN' },
        TeamTypes: { 0: 'T_HARV', 1: 'T_TANK', 2: 'T_MIXED' },
        T_HARV: { Name: 'miner raid', TaskForce: 'TF_HARV', Script: 'S_ATTACK' },
        T_TANK: { Name: 'tank raid', TaskForce: 'TF_TANK', Script: 'S_ATTACK' },
        T_MIXED: { Name: 'mixed raid', TaskForce: 'TF_MIXED', Script: 'S_ATTACK' },
        S_ATTACK: {},
        AITriggerTypes: { A_HARV: trigger('miner raid', 'T_HARV'), A_TANK: trigger('tank raid', 'T_TANK'), A_MIXED: trigger('mixed raid', 'T_MIXED') },
    });

    test('a team naming HARV or CMIN is dropped; the tank team stays', () => {
        const db = new AiTriggerDatabase(aiIni as any, () => 100);
        expect(db.entries.map((e) => e.teamType.id)).toEqual(['T_TANK']);
    });

    test('the rules lookup decides for a modded harvester name', () => {
        const db = new AiTriggerDatabase(aiIni as any, () => 100, undefined, (name) => name === 'HTNK');
        expect(db.entries.map((e) => e.teamType.id)).toEqual(['T_HARV']);
    });
});
