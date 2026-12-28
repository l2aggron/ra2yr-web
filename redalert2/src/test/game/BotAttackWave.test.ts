import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { Vector2 } from '@/game/math/Vector2';
import { MovementZone } from '@/game/type/MovementZone';
import { getEnemyStartLocations } from '@/game/ai/thirdpartbot/builtIn/bot/logic/map/map';
import { AttackMission } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/attackMission';

// SPEC-BOT-31..34 (task bot-allied-wave-strength). The roster is retail's 5 GGI + 5 E1 team at the harasser's 0.8:
// 8 units wanted, 5 are the minimum. LAUNCH_AT is the personality's patience, DISSOLVE is retail's
// [General] DissolveUnfilledTeamDelay.
const LAUNCH_AT = 900;
const DISSOLVE = 5000;
const RALLY = new Vector2(20, 20);

type Unit = { id: number; name: string; rx: number; ry: number; owner: string; rules: Record<string, unknown> };
const fighter = { isSelectableCombatant: true, harvester: false, naval: false };

function scene(takesFreeFighters = true) {
    const units = new Map<number, Unit>();
    const hostiles: { unitId: number }[] = [];
    let tick = 0;
    const game = {
        getCurrentTick: () => tick,
        getEnemyUnitsGlobal: () => [...units.values()].filter(u => u.owner !== 'Bot').map(u => u.id),
        rulesApi: { general: { dissolveUnfilledTeamDelay: DISSOLVE } },
        getGameObjectData: (id: number) => {
            const u = units.get(id);
            return u && { ...u, primaryWeapon: u.name === 'HTNK' ? { name: '120mm' } : undefined, tile: { rx: u.rx, ry: u.ry } };
        },
        getUnitData: (id: number) => game.getGameObjectData(id),
        getVisibleUnits: (player: string, _side: string, filter: (r: unknown) => boolean = () => true) =>
            [...units.values()].filter((u) => u.owner === player && filter(u.rules)).map((u) => u.id),
        getPlayerData: (name: string) => ({ name, startLocation: RALLY, isCombatant: true }),
        getGeneralRules: () => ({}),
    };
    const unassignedUnitIds = new Set<number>();
    const context = {
        unassignedUnitIds,
        game,
        player: { name: 'Bot' },
        actionBatcher: { push: () => {} },
        matchAwareness: {
            getMainRallyPoint: () => RALLY,
            getHostilesNearPoint2d: () => hostiles,
            getHostilesNearPoint: () => hostiles,
        },
    } as any;
    const mission = new AttackMission(
        'attack', 1, RALLY, new Vector2(80, 80), 10,
        { composition: { GGI: 5, E1: 5 }, minimumUnits: 5, maximumUnits: 8 } as any,
        () => {}, LAUNCH_AT, null, 'center', undefined, takesFreeFighters,
    );
    const add = (name: string, rx = 20, rules: Record<string, unknown> = {}) => {
        const id = units.size + 1;
        unassignedUnitIds.add(id);
        units.set(id, { id, name, rx, ry: 20, owner: 'Bot', rules: { ...fighter, ...rules } });
        return id;
    };
    return {
        mission, hostiles, units,
        join: (name: string, count: number, rules = {}) => {
            for (let i = 0; i < count; i++) mission.addUnit(add(name, 20, rules));
        },
        add,
        at: (t: number) => { tick = t; return mission._onAiUpdate(context) as any; },
        attacking: () => mission.isUnitsLocked(),
    };
}

describe('the attack wave of the built-in bot', () => {
    test('SPEC-BOT-31: it keeps asking for the full roster until its patience ends', () => {
        const s = scene();
        s.join('GGI', 3);
        s.join('E1', 4);
        s.at(0);
        for (const t of [300, 600, LAUNCH_AT]) {
            expect(Object.keys(s.at(t).unitNameToPriority)).toEqual(['GGI']);
        }
        expect(s.attacking()).toBe(false);
    });

    test('SPEC-BOT-31: the full roster leaves at once', () => {
        const s = scene();
        s.join('GGI', 4);
        s.join('E1', 4);
        s.at(0);
        expect(s.attacking()).toBe(true);
    });

    test('SPEC-BOT-32: after the patience the minimum is enough, less than the minimum is not', () => {
        const s = scene();
        s.join('GGI', 4);
        s.at(0);
        s.at(LAUNCH_AT + 1);
        expect(s.attacking()).toBe(false);
        s.join('E1', 1);
        s.at(LAUNCH_AT + 2);
        expect(s.attacking()).toBe(true);
    });

    test('SPEC-BOT-32: a team below its minimum is dissolved after DissolveUnfilledTeamDelay', () => {
        const s = scene();
        s.join('GGI', 4);
        s.at(0);
        expect(s.at(DISSOLVE).type).toBe('request');
        expect(s.at(DISSOLVE + 1)).toMatchObject({ type: 'disband', reason: 'UnableToAcquireUnits' });
    });

    describe('SPEC-BOT-33: free fighters at the rally point leave with it', () => {
        const ready = (takes = true) => {
            const s = scene(takes);
            s.join('GGI', 4);
            s.join('E1', 4);
            return s;
        };
        test('tanks near the rally point go; a distant one, a miner, a ship and an aircraft stay', () => {
            const s = ready();
            const tank = s.add('MTNK');
            s.add('MTNK', 70);
            s.add('CMIN', 20, { harvester: true });
            s.add('DEST', 20, { naval: true });
            s.add('ORCA', 20, { movementZone: MovementZone.Fly });
            const action = s.at(0);
            expect(action.type).toBe('requestSpecific');
            expect(action.unitIds.filter((id: number) => id > 8)).toEqual([tank]);
        });
        test('they stay while the base is under attack', () => {
            const s = ready();
            s.add('MTNK');
            s.add('AMCV', 20, { constructionYard: true, isSelectableCombatant: false });
            s.units.set(99, { id: 99, name: 'HTNK', rx: 22, ry: 20, owner: 'Enemy', rules: fighter });
            s.hostiles.push({ unitId: 99 });
            expect(s.at(0).type).toBe('noop');
            expect(s.attacking()).toBe(true);
        });
        test('air and naval teams leave tanks behind', () => {
            for (const rules of [{ movementZone: MovementZone.Fly }, { naval: true }]) {
                const s = scene();
                s.join('GGI', 4, rules);
                s.join('E1', 4, rules);
                const tank = s.add('MTNK');
                const action = s.at(0);
                if (rules.naval) expect(action.type).toBe('noop');
                else {
                    expect(action.type).toBe('requestSpecific');
                    expect(action.unitIds).not.toContain(tank);
                }
                expect(s.attacking()).toBe(true);
            }
        });
        test('an easy bot leaves them at home', () => {
            const s = ready(false);
            s.add('MTNK');
            expect(s.at(0).type).toBe('noop');
            expect(s.attacking()).toBe(true);
        });
    });
});

test('SPEC-BOT-34: only an enemy still in the match gives a direction', () => {
    const players: Record<string, unknown> = {
        Observer: { isCombatant: false, startLocation: undefined },
        Beaten: { isCombatant: false, startLocation: new Vector2(1, 1) },
        Bot: { isCombatant: true, startLocation: RALLY },
        Friend: { isCombatant: true, startLocation: new Vector2(2, 2) },
        Enemy: { isCombatant: true, startLocation: new Vector2(80, 80) },
    };
    const game = {
        getPlayers: () => Object.keys(players),
        getPlayerData: (name: string) => players[name],
        areAlliedPlayers: (a: string, b: string) => [a, b].includes('Friend'),
    } as any;
    expect(getEnemyStartLocations(game, 'Bot')).toEqual([new Vector2(80, 80)]);
});
