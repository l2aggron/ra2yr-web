import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { expect, test } from 'bun:test';
import { ArmorType } from '@/game/type/ArmorType';
import { MovementZone, ObjectType, OrderType, Vector2, QueueType, StanceType, ZoneType } from '@/game/ai/thirdpartbot/builtIn/game-api';
import { Harvester } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/harvester';
import { AttackMission, AttackMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/attackMission';
import { RetreatMission } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/retreatMission';
import { MissionController } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missionController';
import { DefenceMissionFactory, isBaseUnderAttack } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/defenceMission';
import { BaseBuildingMission } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/baseBuildingMission';
import { getAttackWeight, manageAttackMicro } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/squads/common';

function weapon(damage: number, rof: number, maxRange: number, flak: number, heavy: number, aa = false) {
    return {
        rules: { damage, rof }, maxRange,
        projectileRules: { isAntiGround: true, isAntiAir: aa },
        warheadRules: { verses: new Map([[ArmorType.Flak, flak], [ArmorType.Heavy, heavy]]) },
    };
}

const m60 = weapon(15, 20, 4, 0.8, 0.25);
const missile = weapon(40, 40, 8, 0.2, 1, true);
const ggi: any = { id: 1, name: 'GGI', tile: { rx: 0, ry: 0 }, rules: {}, primaryWeapon: m60, secondaryWeapon: missile };
const conscript: any = { id: 2, tile: { rx: 3, ry: 0 }, rules: { armor: ArmorType.Flak }, zone: ZoneType.Ground };

test('AC-1: choose the weapon by armor and air capability', () => {
    expect(manageAttackMicro(ggi, conscript)?.orderType).toBe(OrderType.Attack);
    const tank = { ...conscript, rules: { armor: ArmorType.Heavy } };
    expect(manageAttackMicro(ggi, tank)?.orderType).toBe(OrderType.DeploySelected);
    const gi = { ...ggi, name: 'E1', secondaryWeapon: weapon(25, 15, 5, 1, 0.4) };
    expect(manageAttackMicro(gi, conscript)?.orderType).toBe(OrderType.DeploySelected);
    const air = { ...conscript, zone: ZoneType.Air };
    expect(getAttackWeight(ggi, air)).not.toBeNull();
    expect(manageAttackMicro(ggi, air)?.orderType).toBe(OrderType.DeploySelected);
    expect(getAttackWeight(gi, air)).toBeNull();
});

test('AC-2: return to the rifle for a conscript or to move into range', () => {
    const deployed = { ...ggi, stance: StanceType.Deployed };
    expect(manageAttackMicro(deployed, conscript)?.orderType).toBe(OrderType.DeploySelected);
    const tank = { ...conscript, rules: { armor: ArmorType.Heavy } };
    expect(manageAttackMicro(deployed, tank)?.orderType).toBe(OrderType.Attack);
    expect(manageAttackMicro(deployed, { ...tank, tile: { rx: 9, ry: 0 } })?.orderType).toBe(OrderType.DeploySelected);
});

function priority(name: string, copies: number, others: number, difficultyId = 'brutal', credits = 1500, aa = 0,
    { refinery = true, miners = 2, air = 0, land = 0, country = 'Americans' } = {}) {
    const option = { name, type: ObjectType.Building, isBaseDefense: name === 'GAPILL' };
    const owned = [
        ...Array(copies).fill(option),
        ...Array(miners).fill({ name: 'CMIN', type: ObjectType.Vehicle, harvester: true }),
        ...(refinery ? [{ name: 'GAREFN', type: ObjectType.Building, refinery }] : []),
        ...Array(others - Number(refinery)).fill({ name: 'GAPOWR', type: ObjectType.Building }),
        ...Array(aa).fill({ name: 'NASAM', type: ObjectType.Building, isBaseDefense: true }),
    ];
    const game = {
        rulesApi: { vehicleRules: new Map([['CMIN', { hasOwner: (c: string) => c === 'Americans' }]]) },
        getVisibleUnits: (_: string, __: string, filter: any) => owned.map((_, i) => i).filter(i => filter(owned[i])),
        getUnitData: (id: number) => ({ rules: owned[id], primaryWeapon: {
            projectileRules: { isAntiGround: ['GAPILL', 'YAPSYT'].includes(owned[id].name) },
        } }),
    };
    const mission = new BaseBuildingMission(QueueType.Armory, () => {}, { difficultyId, defensePriorityMultiplier: 0.5 } as any);
    return (mission as any).getPriorityForBuildingOption(option, game, { credits, country }, {
        totalOffensiveAirThreat: air, totalAvailableAntiAirFirepower: 0,
        totalOffensiveLandThreat: land, totalAvailableAntiGroundFirepower: 0, totalDefensivePower: 0,
    });
}

test('AC-3: the plan starts after four buildings and respects both caps', () => {
    for (const [difficulty, first, planned] of [['brutal', 5, 2], ['normal', 5, 1], ['easy', 6, 1]] as const) {
        expect(priority('GAPILL', 0, first - 1, difficulty)).toBe(0);
        expect(priority('GAPILL', 0, first, difficulty, 1500, 1)).toBe(0.5);
        expect(priority('GAPILL', planned, first, difficulty)).toBe(0);
    }
    expect(priority('GAPILL', 6, 20)).toBeLessThanOrEqual(0);
    expect(priority('GAPILL', 2, 20, 'easy', 1500, 1)).toBeLessThanOrEqual(0);
});

const rally = new Vector2(0, 0);

function scene() {
    const units: { id: number; name: string; owner: string; type: ObjectType; rules: Record<string, unknown>;
        tile: { rx: number; ry: number }; maxHitPoints: number }[] = [];
    function add(name: string, type: ObjectType, rules = {}, owner = 'Bot', rx = 0) {
        const id = units.length;
        if (owner === 'Bot') unassignedUnitIds.add(id);
        units.push({ id, name, owner, type, tile: { rx, ry: 0 }, maxHitPoints: 100,
            rules: { name, type, isSelectableCombatant: type !== ObjectType.Building, ...rules } });
        return id;
    }
    const unassignedUnitIds = new Set<number>();
    const enemies = () => units.filter(u => u.owner !== 'Bot').map(u => u.id);
    const game = {
        getCurrentTick: () => 30,
        generateRandomInt: () => 0,
        getPlayerData: () => ({ name: 'Bot', country: 'Americans' }),
        getPlayers: () => ['Bot'],
        getEnemyUnitsGlobal: enemies,
        getGameObjectData: (id: number) => units[id],
        getUnitData: (id: number) => units[id],
        getVisibleUnits: (_: string, side: string, filter = (_rules: unknown) => true) =>
            units.filter(u => (u.owner === 'Bot') === (side === 'self') && filter(u.rules)).map(u => u.id),
        rulesApi: { general: { dissolveUnfilledTeamDelay: 5000 } },
    };
    const context = {
        unassignedUnitIds,
        game, player: { name: 'Bot', production: { getAvailableObjects: () => [] } },
        matchAwareness: {
            getMainRallyPoint: () => rally,
            getHostilesNearPoint2d: (point: Vector2, radius: number) =>
                enemies().filter(id => Math.abs(units[id].tile.rx - point.x) <= radius).map(unitId => ({ unitId })),
        },
    } as any;
    const missions: AttackMission[] = [];
    const controller = { getMissions: () => missions, addMission: (mission: AttackMission) => missions.push(mission) } as any;
    return { add, context, missions, controller };
}

test('AC-9: defend buildings within the base, up to eight cells from each', () => {
    function defenses(building: number, hostile: number) {
        const s = scene();
        s.add('GACNST', ObjectType.Building, { constructionYard: true });
        s.add('GAPOWR', ObjectType.Building, {}, 'Bot', building);
        s.add('E2', ObjectType.Infantry, {}, 'Enemy', hostile);
        new DefenceMissionFactory().maybeCreateMissions(s.context, s.controller, () => {});
        return s.missions.length;
    }
    expect(defenses(25, 33)).toBe(1);
    expect(defenses(20, 29)).toBe(0);
    expect(defenses(30, 31)).toBe(0);
});

test('AC-10: replace each Guardian with two GIs against infantry and keep Guardians against armor', () => {
    function request(infantry: number) {
        const s = scene();
        for (let i = 0; i < 5; i++) {
            if (i < infantry) s.add('E2', ObjectType.Infantry, {}, 'Enemy');
            else s.add('HTNK', ObjectType.Vehicle, {}, 'Enemy');
        }
        const entry = { taskForce: { units: { GGI: 2, E1: 1, MTNK: 1 } }, trigger: {}, totalCost: 1800 };
        const db = { getEligibleAttackTriggers: () => [entry], pickWeighted: () => entry };
        new AttackMissionFactory(undefined, db as any).maybeCreateMissions(s.context, s.controller, () => {}, null);
        const action = s.missions[0]._onAiUpdate(s.context);
        if (action.type !== 'request') throw new Error('Expected a roster request');
        return action.unitNameToPriority;
    }
    const foot = request(4);
    expect(foot.GGI).toBeUndefined();
    expect(foot.E1).toBeCloseTo(5 * foot.MTNK);
    const armor = request(1);
    expect(armor.GGI).toBeCloseTo(2 * armor.E1);
});

function wave(name: string, count: number, id = 'wave') {
    return new AttackMission(id, 1, rally, new Vector2(80, 80), 10,
        { composition: { [name]: count }, minimumUnits: 1, maximumUnits: count }, () => {}, 900,
        null, 'center', undefined, true);
}

test('AC-11: launch at 4000 and 1.5 times the strongest opponent, without summing opponents', () => {
    function launch(own: number, enemy: number) {
        const s = scene();
        const mission = wave('MTNK', 10);
        mission.addUnit(s.add('MTNK', ObjectType.Vehicle, { cost: 1000 }));
        s.add('MTNK', ObjectType.Vehicle, { cost: own - 1000 });
        s.add('HTNK', ObjectType.Vehicle, { cost: enemy - 1000 }, 'Red');
        s.add('NALASR', ObjectType.Building, { cost: 1000, isBaseDefense: true }, 'Red');
        s.add('HTNK', ObjectType.Vehicle, { cost: 2000 }, 'Blue');
        return mission._onAiUpdate(s.context);
    }
    expect(launch(4500, 3000)).toMatchObject({ type: 'requestSpecific', unitIds: [0, 1] });
    expect(launch(4200, 3000).type).toBe('request');
    expect(launch(4000, 2500).type).toBe('requestSpecific');
    expect(launch(3999, 2500).type).toBe('request');
});

test('AC-12: a flying team takes free fliers and leaves airport-bound aircraft and tanks', () => {
    const s = scene();
    const mission = wave('JUMPJET', 1);
    const flying = { movementZone: MovementZone.Fly };
    const leader = s.add('JUMPJET', ObjectType.Infantry, flying);
    mission.addUnit(leader);
    const wing = s.add('JUMPJET', ObjectType.Infantry, flying);
    s.add('ORCA', ObjectType.Aircraft, { ...flying, airportBound: true });
    s.add('MTNK', ObjectType.Vehicle);
    expect(mission._onAiUpdate(s.context)).toMatchObject({ type: 'requestSpecific', unitIds: [leader, wing] });
});

test('AC-13: collector priority drops to zero at two per refinery', () => {
    const s = scene();
    const rule = new Harvester(15, 1, 2);
    const priority = () => rule.getPriority(s.context.game, s.context.player, {} as any, null);
    for (let i = 0; i < 2; i++) s.add('GAREFN', ObjectType.Building, { refinery: true });
    for (let i = 0; i < 3; i++) s.add('CMIN', ObjectType.Vehicle, { harvester: true });
    expect(priority()).toBe(20);
    s.add('CMIN', ObjectType.Vehicle, { harvester: true });
    expect(priority()).toBe(0);
});

test('AC-1: a Guardian only picks aircraft within missile range', () => {
    const air = { ...conscript, zone: ZoneType.Air };
    expect(getAttackWeight(ggi, air)).not.toBeNull();
    expect(getAttackWeight(ggi, { ...air, tile: { rx: 12, ry: 0 } })).toBeNull();
});

for (const shortage of [{ refinery: false }, { miners: 1 }]) {
    test('AC-3: only measured threats justify guns during ' + JSON.stringify(shortage), () => {
        expect(priority('GAPILL', 0, 8, 'normal', 1500, 0, shortage)).toBe(0);
        expect(priority('GAPILL', 0, 8, 'normal', 1500, 0, { ...shortage, land: 15 })).toBe(2);
    });
}

test('AC-3: measured air threat outranks the ground plan', () => {
    const rank = (name: string) => priority(name, 0, 8, 'normal', 1500, 0, { air: 9 });
    expect(rank('NASAM')).toBeGreaterThan(rank('GAPILL'));
});

test('AC-3: normal leaves two of seven slots for air defence', () => {
    expect(priority('GAPILL', 5, 12, 'normal')).toBe(0);
    expect(priority('GAPILL', 4, 12, 'normal')).toBeGreaterThan(0);
});

test('AC-3: Psychic Towers count as guns and Yuri needs no factory miners', () => {
    const yuri = { country: 'YuriCountry', miners: 0, refinery: false };
    expect(priority('YAPSYT', 0, 5, 'normal', 1500, 0, yuri)).toBeGreaterThan(0);
    expect(priority('YAPSYT', 1, 5, 'normal', 1500, 0, yuri)).toBe(0);
    expect(priority('YAPSYT', 2, 9, 'easy', 1500, 1, { ...yuri, land: 30 })).toBeLessThan(0);
});

for (const [name, type, rules] of [
    ['HARV', ObjectType.Vehicle, { harvester: true }],
    ['YAREFN', ObjectType.Building, { enslaves: 'SLAV' }],
] as const) {
    test('AC-9: armed ' + name + ' starts defence but does not block a wave', () => {
        const s = scene();
        s.add('GACNST', ObjectType.Building, { constructionYard: true });
        s.add('GAREFN', ObjectType.Building, { refinery: true }, 'Bot', 20);
        const miner = s.add(name, type, rules, 'Enemy', 27);
        Object.assign(s.context.game.getUnitData(miner), { primaryWeapon: m60 });
        new DefenceMissionFactory().maybeCreateMissions(s.context, s.controller, () => {});
        expect(s.missions.length).toBe(1);
        expect(isBaseUnderAttack(s.context)).toBe(false);
    });
}

test('AC-11: enemy Psychic Towers contribute to army strength', () => {
    const s = scene();
    const team = wave('MTNK', 10);
    team.addUnit(s.add('MTNK', ObjectType.Vehicle, { cost: 4000 }));
    s.add('YAPSYT', ObjectType.Building, { cost: 3000 }, 'Enemy');
    expect(team._onAiUpdate(s.context).type).toBe('request');
});

for (const departed of [false, true]) {
    test('AC-11: one wave claims the tanks, first already departed = ' + departed, () => {
        const s = scene();
        s.context.player.actions = { setUnitDebugText: () => {} };
        const controller = new MissionController(() => {});
        const first = wave('E1', 10, 'first');
        const second = wave('E1', 10, 'second');
        for (const team of [first, second]) {
            controller.addMission(team);
            team.addUnit(s.add('E1', ObjectType.Infantry, { cost: 200 }));
        }
        const tanks = Array.from({ length: 5 }, () => s.add('MTNK', ObjectType.Vehicle, { cost: 1000 }));
        s.add('HTNK', ObjectType.Vehicle, { cost: 3000 }, 'Enemy');
        if (departed) {
            first._onAiUpdate(s.context);
            tanks.forEach(id => first.addUnit(id));
            first._onAiUpdate = () => ({ type: 'noop' } as any);
        }
        const { unassignedUnitIds, ...context } = s.context;
        const update = first._onAiUpdate.bind(first);
        first._onAiUpdate = ctx => {
            expect([...ctx.unassignedUnitIds]).toEqual(departed ? [] : tanks);
            return update(ctx);
        };
        controller.onAiUpdate(context);
        expect(first.isUnitsLocked()).toBe(true);
        expect(second.isUnitsLocked()).toBe(false);
        expect(first.getUnitIds()).toEqual([0, ...tanks]);
        expect(second.getUnitIds()).toEqual([1]);
    });
}

test('AC-11: a preparing wave cannot count tanks claimed by a retreat this pass', () => {
    const s = scene();
    s.context.player.actions = { setUnitDebugText: () => {} };
    const tanks = Array.from({ length: 5 }, () => s.add('MTNK', ObjectType.Vehicle, { cost: 1000 }));
    const retreat = new RetreatMission('retreat', rally, tanks, () => {});
    const second = wave('E1', 10, 'second');
    const gi = s.add('E1', ObjectType.Infantry, { cost: 200 });
    second.addUnit(gi);
    s.add('HTNK', ObjectType.Vehicle, { cost: 3000 }, 'Enemy');
    const controller = new MissionController(() => {});
    controller.addMission(retreat);
    controller.addMission(second);
    controller.onAiUpdate(s.context);
    expect(retreat.getUnitIds()).toEqual(tanks);
    expect(second.isUnitsLocked()).toBe(false);
    expect(second.getUnitIds()).toEqual([gi]);
});
