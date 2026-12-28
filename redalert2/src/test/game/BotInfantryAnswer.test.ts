import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { expect, test } from 'bun:test';
import { ArmorType } from '@/game/type/ArmorType';
import { MovementZone, ObjectType, OrderType, Vector2, QueueType, StanceType, ZoneType } from '@/game/ai/thirdpartbot/builtIn/game-api';
import { Harvester } from '@/game/ai/thirdpartbot/builtIn/bot/logic/building/harvester';
import { AttackMission, AttackMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/attackMission';
import { DefenceMissionFactory } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/defenceMission';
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

function priority(name: string, copies: number, others: number, difficultyId = 'brutal', credits = 1500, aa = 0) {
    const option = { name, type: ObjectType.Building, isBaseDefense: name === 'GAPILL' };
    const owned = [
        ...Array(copies).fill(option),
        ...Array(others).fill({ name: 'GAPOWR', type: ObjectType.Building }),
        ...Array(aa).fill({ name: 'NASAM', type: ObjectType.Building, isBaseDefense: true }),
    ];
    const game = {
        getVisibleUnits: (_: string, __: string, filter: any) => owned.map((_, i) => i).filter(i => filter(owned[i])),
        getUnitData: (id: number) => ({ rules: owned[id], primaryWeapon: {
            projectileRules: { isAntiGround: owned[id].name === 'GAPILL' },
        } }),
    };
    const mission = new BaseBuildingMission(QueueType.Armory, () => {}, { difficultyId, defensePriorityMultiplier: 0.5 } as any);
    return (mission as any).getPriorityForBuildingOption(option, game, { credits }, {
        totalOffensiveLandThreat: 0, totalAvailableAntiGroundFirepower: 0, totalDefensivePower: 0,
    });
}

test('AC-3: the plan starts after four buildings and respects both caps', () => {
    for (const [difficulty, first, planned] of [['brutal', 5, 2], ['normal', 5, 1], ['easy', 6, 1]] as const) {
        expect(priority('GAPILL', 0, first - 1, difficulty)).toBe(0);
        expect(priority('GAPILL', 0, first, difficulty, 1500, 1)).toBe(4);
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
        units.push({ id, name, owner, type, tile: { rx, ry: 0 }, maxHitPoints: 100,
            rules: { name, type, isSelectableCombatant: type !== ObjectType.Building, ...rules } });
        return id;
    }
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

function wave(name: string, count: number) {
    return new AttackMission('wave', 1, rally, new Vector2(80, 80), 10,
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
