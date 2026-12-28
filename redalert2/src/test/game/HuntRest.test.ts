import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { ObjectType } from '@/engine/type/ObjectType';
import type { MapFile } from '@/data/MapFile';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { MovementZone as Z } from '@/game/type/MovementZone';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { building, centre, fakeGame, house, tank } from './teamFakes';

import { Mission } from '@/game/type/Mission';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { applyMapMission } from '@/game/gameobject/task/StandingMissionTask';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { PlantC4Task } from '@/game/gameobject/task/PlantC4Task';
import { CaptureBuildingTask } from '@/game/gameobject/task/CaptureBuildingTask';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';

class Shot extends Task {
    onTick() { return false; }
}

function scene(human = false) {
    const owner = house('Russians', { isAi: !human }), enemy = house('Americans');
    const game: any = fakeGame([owner, enemy]);
    game.map.isWithinBounds = (t: any) => t.rx >= 0 && t.rx < 10 && t.ry === 0;
    const unit: any = tank(owner, { x: centre(0), y: centre(0) });
    unit.tile = game.tileAt(0, 0);
    unit.rules.movementZone = Z.Normal;
    unit.berserkTrait = { isActive: () => false };
    const weapon = { rules: {}, projectileRules: { isAntiGround: true }, warhead: { rules: { verses: new Map([[0, 1]]) } } };
    unit.primaryWeapon = weapon;
    const log: string[] = [];
    game.generateRandomInt = (lo: number, hi: number) => { log.push(lo + '..' + hi); return 2; };
    game.areFriendly = game.isAlliedWithObject;
    Object.assign(owner, { difficultyIndex: 0 });
    Object.assign(game.rules.general, { disabledDisguiseDetectionPercent: [100], paradrop: {}, normalTargetingDelay: 27 });
    const attack: any = unit.attackTrait = Object.assign(new AttackTrait({} as any, game.map.tileOccupation), {
        isFireIllegal: () => false,
        chosenWeapon: () => weapon,
        vhpThreatScore: (obj: any) => 100000 - obj.x,
        createAttackTask: (_game: any, target: any, _tile: any, weapon: any) => new Shot(),
    });
    const plant = (x = 2, armed = false, value = 0) => {
        const b: any = building(enemy, x, 0, { weapon: armed ? weapon : undefined });
        b.rules.threatPosed = value;
        b.tile = game.tileAt(x, 0);
        return b;
    };

    Object.assign(unit, { isSpawned: true, moveTrait: {}, isVehicle: () => unit.type === ObjectType.Vehicle, isInfantry: () => unit.type === ObjectType.Infantry });
    const scan = attack.findGreatestThreat.bind(attack);
    attack.findGreatestThreat = (...args: any[]) => {
        log.push('scan ' + (args[2] ?? 0));
        return scan(...args);
    };
    const hunt = new HuntTask(game);
    const pass = () => hunt.onTick(unit);
    const orders = unit.unitOrderTrait;
    return { game, unit, enemy, attack, hunt, plant, log, pass, orders };
}

test('1.6d-6 AC-1 Rate and jitter schedule the next scan', () => {
    const { game, pass, log } = scene();
    for (; game.currentTick < 16; game.currentTick++) pass();
    expect(log.filter(x => x.startsWith('scan'))).toHaveLength(1);
    pass();
    expect(log.filter(x => x.startsWith('scan'))).toHaveLength(2);
});
test('1.6d-6 AC-2 timer, scan, cadence', () => {
    const { pass, log } = scene();
    pass();
    expect(log).toEqual(['0..2', 'scan 0', '0..2']);
});
test('1.6d-6 AC-3 StupidHunt spends cadence alone', () => {
    const { unit, pass, log } = scene();
    unit.rules.stupidHunt = true;
    pass();
    expect(log).toEqual(['0..2']);
});
for (const free of [true, false]) {
    test(`1.6d-6 AC-${free ? 4 : 5} unarmed MCV placement free=${free}`, () => {
        const { unit, game, orders, log } = scene();
        unit.attackTrait = undefined;
        unit.rules.deploysInto = 'GACNST';
        game.rules.ai = { buildConst: ['GACNST'] };
        game.getConstructionWorker = () => ({ canPlaceAt: (_: string, tile: any) => free && tile === unit.tile });
        applyMapMission(unit, Mission.Hunt, game);
        expect(orders.tasks[0]).toBeInstanceOf(HuntTask);
        expect(orders.tasks.shift().onTick(unit)).toBe(true);
        expect(orders.tasks.map((t: Task) => t.constructor)).toEqual(free ? [DeployIntoTask] : []);
        expect(log.some(x => x.startsWith('scan'))).toBe(false);
    });
}
for (const ac of [6, 7, 8]) {
    test(`1.6d-6 AC-${ac} campaign march requires a human base`, () => {
        const { game, enemy, pass, orders } = scene();
        game.isCampaign = ac !== 8;
        enemy.isAi = false;
        const tile = game.tileAt(5, 0);
        game.houseProduction = { base: (p: any) => ({ tile: ac !== 7 && p === enemy ? tile : undefined }) };
        expect(pass()).toBe(ac === 6);
        if (ac === 6) {
            expect(orders.tasks[0]).toBeInstanceOf(MoveTask);
            expect(orders.tasks[0].targetTile).toBe(tile);
        } else expect(orders.tasks).toHaveLength(0);
    });
}
function infantry(human = false) {
    const f = scene(human);
    f.unit.type = ObjectType.Infantry;
    const b = f.plant();
    b.buildStatus = BuildStatus.Ready;
    b.rules.capturable = true;
    return { ...f, b };
}
for (const neutral of [false, true]) {
    test(`1.6d-6 AC-9 unarmed engineer captures, NeedsEngineer=${neutral}`, () => {
        const { unit, game, orders, b } = infantry();
        unit.rules.engineer = true;
        unit.attackTrait = unit.primaryWeapon = undefined;
        b.owner.isNeutral = b.rules.needsEngineer = b.rules.insignificant = neutral;
        applyMapMission(unit, Mission.Hunt, game);
        expect(orders.tasks[0]).toBeInstanceOf(HuntTask);
        expect(orders.tasks.shift().onTick(unit)).toBe(true);
        expect(orders.tasks[0]).toBeInstanceOf(CaptureBuildingTask);
        expect(orders.tasks[0].target).toBe(b);
    });
}
for (const building of [true, false]) {
    test(`1.6d-6 AC-${building ? 10 : 11} C4 against building=${building}`, () => {
        const { unit, b, pass, orders, hunt } = infantry();
        unit.c4 = unit.rules.c4 = true;
        if (building) b.c4ChargeTrait = {};
        else b.type = ObjectType.Vehicle;
        // The approach keeps the mission on Hunt (asm:371816-371826): one kill does not end the hunt.
        expect(pass()).toBe(building);
        expect(building ? orders.tasks[0] : hunt.children[0]).toBeInstanceOf(building ? PlantC4Task : Shot);
        expect(orders.tasks).toHaveLength(building ? 1 : 0);
    });
}
test('1.6d-6 AC-10 acquired C4 takes precedence over engineer capture', () => {
    const { unit, b, pass, orders } = infantry();
    unit.rules.engineer = unit.c4 = true;
    b.rules.capturable = false;
    b.c4ChargeTrait = {};
    expect(pass()).toBe(true);
    expect(orders.tasks[0]).toBeInstanceOf(PlantC4Task);
});
for (const state of ['ready', 'assault', 'full', 'selling', 'weak', 'human', 'campaign', 'berserk']) {
    const ac = state === 'ready' ? 12 : state === 'human' ? 14 : 13;
    test(`1.6d-6 AC-${ac} neutral garrison ${state}`, () => {
        const { unit, game, b, pass, orders, hunt } = infantry(state === 'human');
        game.isCampaign = state === 'campaign';
        unit.berserkTrait.isActive = () => state === 'berserk';
        unit.rules.occupier = state !== 'assault';
        unit.rules.assaulter = state === 'assault';
        b.owner.isNeutral = b.rules.insignificant = b.rules.canBeOccupied = true;
        if (state === 'human') unit.team = {}; // Isolate the passive gate from the human threat gate.
        b.garrisonTrait = { units: [], maxOccupants: state === 'full' ? 0 : 2, canBeOccupied: () => state !== 'weak' };
        if (state === 'selling') b.buildStatus = BuildStatus.BuildDown;
        expect(pass()).toBe(ac === 12);
        expect(hunt.children).toHaveLength(0);
        if (ac === 12) expect(orders.tasks[0]).toBeInstanceOf(GarrisonBuildingTask);
        else expect(orders.tasks).toHaveLength(0);
    });
}
for (const ammo of [0, 1, 2]) {
    test(`1.6d-6 AC-${ammo === 2 ? 15 : 16} aircraft ammo=${ammo}`, () => {
        const { unit, plant, orders, pass, log } = scene();
        unit.type = ObjectType.Aircraft;
        unit.ammo = ammo;
        if (ammo === 2) plant().rules.storage = 100;
        expect(pass()).toBe(true);
        expect(log).toEqual(ammo === 0 ? ['0..2'] : ammo === 1 ? ['scan 64', 'scan 0'] : ['scan 64']);
        if (ammo === 2) expect(orders.tasks[0]).toBeInstanceOf(Shot);
        else expect(orders.tasks).toHaveLength(0);
    });
}
test('1.6d-6 AC-16 campaign aircraft skip the storage scan and leave Hunt', () => {
    const { unit, game, pass, log } = scene();
    game.isCampaign = true;
    unit.type = ObjectType.Aircraft;
    unit.ammo = 1;
    expect(pass()).toBe(true);
    expect(log).toEqual(['scan 0']);
});
test('1.6d-6 AC-18 berserk infantry retain the hunt and force an attack', () => {
    const { unit, pass, orders, hunt, b } = infantry();
    unit.berserkTrait.isActive = () => true;
    unit.c4 = true;
    b.c4ChargeTrait = {};
    expect(pass()).toBe(false);
    expect(hunt.children[0]).toBeInstanceOf(Shot);
    expect(orders.tasks).toHaveLength(0);
});
test('1.6d-6 AC-17 Stop between acquiring and starting an attack', () => {
    const { unit, plant, orders, hunt } = scene();
    plant();
    const runner = new TaskRunner();
    orders.addTask(hunt);
    runner.tick(orders.tasks, unit);
    expect(hunt.children[0]).toBeInstanceOf(Shot);
    const children = hunt.children;
    orders.clearOrders();
    orders.cancelAllTasks();
    expect(hunt.children).toBe(children);
    runner.tick(orders.tasks, unit);
    expect(orders.tasks).toHaveLength(0);
});

test('1.6d-6 AC-9 campaign refuses an insignificant NeedsEngineer house', () => {
    const { unit, game, orders, b, pass } = infantry();
    game.isCampaign = true;
    unit.rules.engineer = true;
    unit.attackTrait = unit.primaryWeapon = undefined;
    b.owner.isNeutral = b.rules.needsEngineer = b.rules.insignificant = true;
    expect(pass()).toBe(false);
    expect(orders.tasks).toHaveLength(0);
});

test('1.6d-6 AC-18 berserk aircraft waits between unsuccessful scans', () => {
    const { unit, game, pass, log } = scene();
    unit.type = ObjectType.Aircraft;
    unit.ammo = 1;
    unit.berserkTrait.isActive = () => true;
    expect(pass()).toBe(false);
    game.currentTick++;
    expect(pass()).toBe(false);
    expect(log).toEqual(['scan 64', 'scan 0', '0..2']);
});

test('1.6d-6 AC-16 empty aircraft leaves its team before cadence', () => {
    const { unit, pass, log } = scene();
    unit.type = ObjectType.Aircraft;
    unit.ammo = 0;
    unit.team = { liberateMember(member: any) {
        expect(member).toBe(unit);
        log.push('leave');
    } };
    expect(pass()).toBe(true);
    expect(log).toEqual(['leave', '0..2']);
});

const MAP_NAME = 'xeb5.map';
const SEED_GAME_ID = 'hunt-threat-test';
const SEED_TIMESTAMP = 1_765_670_400_000;
function skirmishOpts(): GameOpts {
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    return {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
        multiEngineer: false, noDogEngiKills: false, mapName: MAP_NAME, mapTitle: MAP_NAME, mapDigest: '',
        mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
        humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
        aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
    };
}

async function skirmishGame(mapFile: MapFile) {
    return createHeadlessGame({
        mapFile, gameOpts: skirmishOpts(), gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP, localPlayerName: 'Human',
    });
}

const res = locateGameRes();
/** `walker`: the side of the engineer; the plant is the other side's. The human's own MCV stands beside them. */
async function skirmish(walker: 'ai' | 'human' = 'ai') {
    const map = loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME);
    const game: any = await skirmishGame(map);
    game.start();
    const human = game.getPlayerByName('Human');
    const ai = game.getAllPlayers().find((p: any) => p.isAi && !p.isNeutral);
    const start = map.waypoints[0];
    const tile = (x: number) => game.map.tiles.getByMapCoords(start.rx + x, start.ry + 4);
    const spawn = (type: ObjectType, name: string, owner: any, x: number) => {
        const obj = game.createObject(type, name);
        game.changeObjectOwner(obj, owner);
        game.spawnObject(obj, tile(x));
        return obj;
    };
    const plant = spawn(ObjectType.Building, 'GAPOWR', walker === 'ai' ? human : ai, 0);
    const unit = spawn(ObjectType.Infantry, 'SENGINEER', walker === 'ai' ? ai : human, -3);
    unit.unitOrderTrait.clearOrders();
    unit.unitOrderTrait.cancelAllTasks();
    return { game, unit, plant, tile };
}

test.skipIf(!res.dir)('1.6d-6 AC-4 real [AI] BuildConst matches all three MCVs', async () => {
    await loadHeadlessEngine(res.dir!);
    const rules = new Rules(Engine.rules!);
    for (const [name, yard] of [['AMCV', 'GACNST'], ['SMCV', 'NACNST'], ['PCV', 'YACNST']]) {
        expect((rules.getObject(name, ObjectType.Vehicle) as any).deploysInto).toBe(yard);
        expect(rules.ai.buildConst).toContain(yard);
    }
}, 120000);

test.skipIf(!res.dir)('1.6d-6 AC-4 real AI AMCV on Hunt becomes GACNST', async () => {
    const map = loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME);
    const game: any = await skirmishGame(map);
    game.start();
    const ai = game.getAllPlayers().find((p: any) => p.isAi && !p.isNeutral);
    const worker = game.getConstructionWorker(ai);
    const start = map.waypoints[1];
    let tile;
    for (let dy = -6; dy <= 6 && !tile; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
            const cell = game.map.tiles.getByMapCoords(start.rx + dx, start.ry + dy);
            if (cell && worker.canPlaceAt('GACNST', cell, { ignoreAdjacent: true })) {
                tile = cell;
                break;
            }
        }
    }
    expect(tile).toBeDefined();
    const mcv = game.createObject(ObjectType.Vehicle, 'AMCV');
    game.changeObjectOwner(mcv, ai);
    game.spawnObject(mcv, tile);
    mcv.unitOrderTrait.clearOrders();
    mcv.unitOrderTrait.cancelAllTasks();
    applyMapMission(mcv, Mission.Hunt, game);
    const yard = () => ai.getOwnedObjectsByType(ObjectType.Building).find((b: any) => b.name === 'GACNST');
    expect(yard()).toBeUndefined();
    for (let i = 0; i < 600 && !yard(); i++) game.update();
    expect(yard()).toBeDefined();
    expect(mcv.isSpawned).toBe(false);
}, 120000);

test.skipIf(!res.dir)('1.6d-6 AC-19 real AI engineer captures GAPOWR', async () => {
    const { game, unit, plant } = await skirmish();
    const owner = unit.owner;
    // Its first yard would call every unit of the house to the base (SPEC-SKAI-21) and end the hunt.
    owner.quietAi = true;
    expect(owner.isAi).toBe(true);
    expect(plant.owner.name).not.toBe(owner.name);
    applyMapMission(unit, Mission.Hunt, game);
    for (let i = 0; i < 600 && plant.owner !== owner; i++) game.update();
    // Names: a failed match of two houses prints the whole game, 600 MB.
    expect(plant.owner.name).toBe(owner.name);
}, 120000);
test('1.6d-6 AC-12 the entry order ends when its building is gone before the unit arrives', () => {
    let inside = false;
    const unit: any = { tile: {}, moveTrait: { isDisabled: () => false } };
    const target: any = { isBuilding: () => false, tile: {} };
    const game: any = { map: { tileOccupation: { isTileOccupiedBy: () => inside } } };
    const task = new PlantC4Task(game, target);
    expect(task.onTick(unit)).toBe(false);
    expect(task.children).toHaveLength(1);
    expect(task.onTick(unit)).toBe(false); // the approach still runs
    task.children.length = 0; // MoveInsideTask failed: no cell of the target is left
    expect(task.onTick(unit)).toBe(true);
});

test('Hunt refuses a non-capturable target returned by the weapon scan', () => {
    const { unit, game, orders, b } = infantry();
    unit.rules.engineer = true;
    b.rules.capturable = false;
    unit.attackTrait.findGreatestThreat = () => ({ target: b });
    applyMapMission(unit, Mission.Hunt, game);
    orders.tasks.shift().onTick(unit);
    expect(orders.tasks.some((t: unknown) => t instanceof CaptureBuildingTask)).toBe(false);
});
