import { SideType } from '@/game/SideType';
import { PrereqCategory } from '@/game/rules/GeneralRules';
import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType as O } from '@/engine/type/ObjectType';
import { Game } from '@/game/Game';
import { Team } from '@/game/team/Team';
import { FactoryType as F, TechnoRules } from '@/game/rules/TechnoRules';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { FactoryStatus, FactoryTrait } from '@/game/gameobject/trait/FactoryTrait';
import { NotifyOwnerChange } from '@/game/gameobject/trait/interface/NotifyOwnerChange';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { TechnoTypeExistsCondition } from '@/game/trigger/condition/TechnoTypeExistsCondition';
import { HouseProduction, updateComputerHouses } from '@/game/house/HouseProduction';
import { computerCanBuild } from '@/game/house/computerCanBuild';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';

import { IniFile } from '@/data/IniFile';
import { readMapHouse } from '@/game/MapHouses';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';

function fixture(kind = O.Infantry) {
    const draws: number[] = [], exits: number[] = [], free: any[] = [];
    const types = ['A', 'B', 'C'].map((name, index): any => ({
        name, index, type: kind, techLevel: 1, naval: false, cost: 101, isAvailableTo: () => true,
    }));
    const visits: O[] = [];
    const house: any = {
        isAi: true, isNeutral: false, iq: 0, productionBegun: true, credits: 500, difficultyIndex: 1,
        buildings: new Set(), country: { name: 'Americans' },
        production: { maxTechLevel: 5, meetsStolenTech: () => true, getFactoryCount: () => 1,
            buildSpeedModifier: 1, getPrimaryFactory: () => undefined, getAllQueues: () => [] },
        getOwnedObjectsByType: (type: O) => { visits.push(type); return free.filter(obj => obj.type === type); },
        hasOwnedObject: () => false, addUnitsBuilt: () => {},
    };
    const game: any = {
        visits,
        currentTick: 0, isCampaign: true, teams: [], getAllPlayers: () => [house],
        generateRandomInt: (_min: number, max: number) => { draws.push(max); return max === draw ? draw - 1 : max; },
        rules: {
            general: { fillEarliestTeamProbability: [0, 100, 0], placementDelay: .05 }, iq: { production: 5 },
            getObject: (name: string) => types.find(t => t.name === name),
            hasObject: (_name: string, type: O) => type === kind, missionControl: () => ({ recruitable: true }),
        },
        traits: { get: () => ({ getBuildTimeFrames: () => 108 }) },
        sellTrait: { computePurchaseValue: (t: any) => t.cost },
        countdownTimer: { getHash: () => 0 }, afterTickCallbacks: [], pendingDepartures: [], getHashFields: Game.prototype.getHashFields,
    };
    const hp = game.houseProduction = new HouseProduction(game);
    function team(...counts: number[]) {
        const entries = counts.map((count, i) => ({ count, typeName: types[i].name, type: kind }));
        return new Team(game, { waypoint: -1, liveInstances: 0, tagName: null, taskForce: { entries } } as any, house);
    }
    function factory() {
        const trait = new FactoryTrait(kind === O.Vehicle ? F.UnitType : kind === O.Aircraft ? F.AircraftType : F.InfantryType);
        const b: any = { owner: house, id: house.buildings.size + 1, name: 'TEST', rules: { naval: false },
            buildStatus: BuildStatus.Ready, warpedOutTrait: { isActive: () => false }, factoryTrait: trait };
        trait.produceGroundUnitAt = () => { exits.push(b.id); };
        trait.produceAircraftAt = () => false;
        house.buildings.add(b);
        return b;
    }
    const b = factory();
    const choose = () => updateComputerHouses(game);
    const choice = () => hp.choice(house, kind)?.name;
    function tick(now: number) {
        game.currentTick = now;
        hp.updateBuilding(b);
        hp.tickItems();
    }
    function start() {
        team(1);
        choose();
        tick(1);
    }
    function finish() {
        start();
        for (let i = 2; i <= 109; i++) tick(i);
    }
    return { game, hp, house, b, factory, team, choose, choice, types, draws, free, tick, start, finish, exits };
}

test('3.4b AC-1 IQ starts production', () => {
    const f = fixture();
    f.house.productionBegun = false;
    f.house.iq = 5;
    f.start();
    expect(f.hp.item(f.b)?.rules.name).toBe('A');
});
test('3.4b AC-2 IQ latches between chooser ticks', () => {
    const f = fixture();
    f.house.productionBegun = false;
    f.team(1);
    f.choose();
    f.game.currentTick = 1;
    f.house.iq = 5;
    f.choose();
    f.house.iq = 0;
    f.tick(2);
    expect(f.hp.item(f.b)).toBeDefined();
});
test('3.4b AC-3 action 3 gates the start', () => {
    const f = fixture();
    f.house.productionBegun = false;
    f.start();
    expect(f.choice()).toBe('A');
    expect(f.hp.item(f.b)).toBeUndefined();
});
const draw = 2147483646;
test('3.4b AC-4 eighth tick in kind order', () => {
    const f = fixture();
    f.team(1);
    f.game.rules.general.fillEarliestTeamProbability[1] = 0;
    f.game.currentTick = 7;
    f.choose();
    expect(f.draws).toEqual([]);
    f.game.currentTick++;
    f.choose();
    expect(f.draws).toEqual([draw, draw, 0, draw]);
    expect(f.game.visits).toEqual([O.Vehicle, O.Infantry, O.Aircraft]);
});
for (const [id, flag] of [[5, 'isInPlayerControl'], [6, 'isNeutral']] as const) {
    test('3.4b AC-' + id + ' skips ' + flag, () => {
        const f = fixture();
        f.house[flag] = true;
        f.choose();
        expect(f.draws).toEqual([]);
    });
}
test('3.4b AC-7 open choice suppresses a draw', () => {
    const f = fixture();
    f.team(1);
    f.choose();
    f.game.currentTick = 8;
    f.choose();
    expect(f.draws.length).toBe(5);
});
test('3.4b AC-8 empty demand', () => {
    const f = fixture();
    f.choose();
    expect(f.draws).toEqual([draw, draw, draw]);
});
for (let flags = 0; flags < 16; flags++) {
    test('3.4b AC-9 flags ' + flags, () => {
        const f = fixture(), t = f.team(1);
        t.type.reinforce = !!(flags & 1);
        t.isForcedActive = !!(flags & 2);
        t.isHasBeen = !!(flags & 4);
        t.isFullStrength = !!(flags & 8);
        f.choose();
        expect(f.choice()).toBe([0, 1, 3, 5, 7, 8, 9].includes(flags) ? 'A' : undefined);
    });
}
test('3.4b AC-10 multiplicity', () => {
    const f = fixture(), t = f.team(3, 1);
    t.members.push(f.types[0], f.types[0]);
    expect(t.missingTypes().map(e => e.typeName)).toEqual(['A', 'B']);
});
for (const reason of ['free', 'limbo', 'team', 'mission', 'mark', 'owner']) {
    test('3.4b AC-11 ' + reason, () => {
        const f = fixture();
        f.team(1);
        f.free.push({ ...f.types[0], owner: reason === 'owner' ? {} : f.house, isSpawned: true,
            limboData: reason === 'limbo' ? {} : undefined, team: reason === 'team' ? {} : undefined,
            recruitableA: reason !== 'mark' });
        f.game.rules.missionControl = () => ({ recruitable: reason !== 'mission' });
        f.choose();
        expect(f.choice()).toBe(reason === 'free' ? undefined : 'A');
    });
}
test('3.4b AC-12 earliest', () => {
    const f = fixture();
    f.team(0, 1, 1);
    f.game.currentTick = 8;
    f.team(3);
    f.choose();
    expect(f.choice()).toBe('B');
});
test('3.4b AC-13 new maximum restarts the list', () => {
    const f = fixture();
    f.game.rules.general.fillEarliestTeamProbability[1] = 0;
    f.team(2, 3, 1);
    f.choose();
    expect(f.draws).toEqual([draw, draw, 1, draw]);
    expect(f.choice()).toBe('C');
});
test('3.4b AC-14 price', () => {
    const f = fixture();
    f.team(1, 1);
    f.types[0].cost = 501;
    f.types[1].cost = 500;
    f.choose();
    expect(f.choice()).toBe('B');
});
test('3.4b AC-15 prerequisite', () => {
    const f = fixture();
    f.types[0].prerequisite = ['MISSING'];
    expect(computerCanBuild(f.house, f.types[0])).toBe(true);
});
test('3.4b AC-16 owner', () => {
    const f = fixture();
    f.types[0].owner = ['Russians'];
    expect(computerCanBuild(f.house, f.types[0])).toBe(true);
});
test('3.4b AC-17 tech', () => {
    const f = fixture();
    for (const level of [-1, 6]) {
        f.types[0].techLevel = level;
        expect(computerCanBuild(f.house, f.types[0])).toBe(false);
    }
});
test('3.4b AC-17 PrerequisiteOverride bypasses tech level', () => {
    const f = fixture();
    Object.assign(f.types[0], { prerequisiteOverride: [f.b.name], techLevel: -1, buildLimit: 1 });
    expect(computerCanBuild(f.house, f.types[0])).toBe(true);
});
test('3.4b AC-17 Secret Lab bypasses tech level', () => {
    const f = fixture();
    f.b.secretProduction = f.types[0];
    Object.assign(f.types[0], { techLevel: -1, buildLimit: 1 });
    expect(computerCanBuild(f.house, f.types[0])).toBe(true);
});
for (const count of [1, 2, 3]) {
    test('3.4b AC-17 BuildLimit -2 with built count ' + count, () => {
        const f = fixture();
        Object.assign(f.types[0], { prerequisiteOverride: [f.b.name], buildLimit: -2 });
        f.house.getLimitedUnitsBuilt = (name: string) => name === 'A' ? count : 0;
        expect(computerCanBuild(f.house, f.types[0])).toBe(count < 2);
    });
}
test('3.4b AC-17 missing stolen tech', () => {
    const f = fixture();
    f.house.production.meetsStolenTech = (type: TechnoRules) => type !== f.types[0];
    expect(computerCanBuild(f.house, f.types[0])).toBe(false);
});
for (const field of ['requiredHouses', 'forbiddenHouses']) {
    test('3.4b AC-17 refused by ' + field, () => {
        const f = fixture();
        Object.assign(f.types[0], {
            isAvailableTo: TechnoRules.prototype.isAvailableTo, requiredHouses: [], forbiddenHouses: [],
            [field]: [field === 'requiredHouses' ? 'Russians' : 'Americans'],
        });
        expect(computerCanBuild(f.house, f.types[0])).toBe(false);
    });
}
test('3.4b AC-18 next building tick', () => {
    const f = fixture();
    f.team(1);
    f.choose();
    expect(f.hp.item(f.b)).toBeUndefined();
    f.game.currentTick++;
    f.b.factoryTrait[NotifyTick.onTick](f.b, f.game);
    expect(f.hp.item(f.b)?.timerStart).toBe(1);
});
test('3.4b AC-19 credits', () => {
    const f = fixture();
    f.team(1);
    f.choose();
    f.house.credits = 10;
    f.tick(1);
    expect(f.hp.item(f.b)).toBeUndefined();
});
for (const status of [BuildStatus.BuildUp, BuildStatus.BuildDown]) {
    test('3.4b AC-20 status ' + status, () => {
        const f = fixture();
        f.b.buildStatus = status;
        f.start();
        expect(f.hp.item(f.b)).toBeUndefined();
    });
}
test('3.4b AC-21 naval', () => {
    const f = fixture(O.Vehicle);
    f.types[0].naval = true;
    f.start();
    expect(f.hp.item(f.b)).toBeUndefined();
});
test('3.4b AC-22 two barracks', () => {
    const f = fixture(), other = f.factory();
    f.start();
    f.hp.updateBuilding(other);
    expect([f.b, other].map(b => f.hp.item(b)?.rules.name)).toEqual(['A', 'A']);
    expect(f.hp.item(other)).not.toBe(f.hp.item(f.b));
});
test('3.4b AC-23 exit tick', () => {
    const f = fixture();
    f.finish();
    expect(f.exits).toEqual([]);
    f.tick(110);
    expect(f.exits).toEqual([1]);
});
test('3.4b AC-24 hold', () => {
    const f = fixture();
    f.start();
    f.house.credits = 0;
    f.tick(3);
    expect(f.hp.item(f.b)?.stage).toBe(0);
    f.house.credits = 100;
    f.tick(4);
    expect(f.hp.item(f.b)?.stage).toBe(0);
    f.tick(5);
    expect(f.hp.item(f.b)?.stage).toBe(1);
});
test('3.4b AC-25 first debit uses the new stage', () => {
    const f = fixture();
    f.types[0].cost = 53;
    f.start();
    f.tick(3);
    expect(f.hp.item(f.b)?.stage).toBe(1);
    expect(f.hp.item(f.b)?.balance).toBe(52);
});
test('3.4b AC-25 exact cost', () => {
    const f = fixture();
    f.finish();
    f.tick(110);
    expect(f.house.credits).toBe(399);
});
test('3.4b AC-26 open through completion', () => {
    const f = fixture();
    f.finish();
    expect(f.choice()).toBe('A');
});
test('3.4b AC-27 reset before placement', () => {
    const f = fixture();
    f.finish();
    let choice = 'unset';
    f.b.factoryTrait.produceGroundUnitAt = () => { choice = f.choice() ?? 'closed'; };
    f.tick(110);
    expect(choice).toBe('closed');
    expect(f.hp.item(f.b)).toBeUndefined();
});
test('3.4b AC-28 busy link', () => {
    const f = fixture();
    f.finish();
    f.b.factoryTrait.status = FactoryStatus.Delivering;
    f.tick(110);
    expect(f.choice()).toBe('A');
    f.b.factoryTrait.status = FactoryStatus.Idle;
    f.tick(154);
    expect(f.exits).toEqual([]);
    f.tick(155);
    expect(f.exits).toEqual([1]);
});
test('3.4b AC-29 door', () => {
    const f = fixture(O.Vehicle);
    f.finish();
    f.b.factoryTrait.isDoorMissionRunning = () => true;
    f.tick(110);
    expect(f.choice()).toBeUndefined();
    f.factory();
    f.tick(155);
    expect(f.exits).toEqual([2]);
});
test('3.4b AC-30 no dock', () => {
    const f = fixture(O.Aircraft);
    f.types[0].airportBound = true;
    f.finish();
    expect(f.house.credits).toBe(399);
    f.tick(110);
    expect(f.house.credits).toBe(500);
});
test('3.4b AC-31 capture', () => {
    const f = fixture();
    f.start();
    f.tick(3);
    expect(f.house.credits).toBeLessThan(500);
    f.b.owner = {};
    f.b.factoryTrait[NotifyOwnerChange.onChange](f.b, f.house, f.game);
    expect(f.house.credits).toBe(500);
    expect(f.choice()).toBeUndefined();
});
test('3.4b AC-31 unspawn refunds a partial item once', () => {
    const f = fixture();
    f.start();
    f.tick(3);
    expect(f.house.credits).toBe(499);
    f.b.factoryTrait[NotifyUnspawn.onUnspawn](f.b, f.game);
    expect(f.house.credits).toBe(500);
    expect(f.hp.item(f.b)).toBeUndefined();
    f.b.factoryTrait[NotifyUnspawn.onUnspawn](f.b, f.game);
    expect(f.house.credits).toBe(500);
});
test('3.4b AC-31 capture refunds at the current price for the old owner', () => {
    const f = fixture();
    f.start();
    f.tick(3);
    expect(f.hp.item(f.b)?.balance).toBe(100);
    f.game.sellTrait.computePurchaseValue = (type: TechnoRules, owner: unknown) =>
        type === f.types[0] && owner === f.house ? 121 : 101;
    f.b.owner = {};
    f.b.factoryTrait[NotifyOwnerChange.onChange](f.b, f.house, f.game);
    expect(f.house.credits).toBe(520);
});
test('3.4b AC-31 a price that fell during the item takes the credits to 0 at most', () => {
    const f = fixture();
    f.start();
    f.tick(3);
    const { balance } = f.hp.item(f.b)!;
    let credits = 30;
    // Player.credits throws below 0.
    Object.defineProperty(f.house, 'credits', {
        get: () => credits,
        set: (value: number) => {
            if (value < 0) throw new RangeError('credits');
            credits = value;
        },
    });
    f.game.sellTrait.computePurchaseValue = () => balance - 40;
    f.b.factoryTrait[NotifyOwnerChange.onChange](f.b, f.house, f.game);
    expect(credits).toBe(0);
    expect(f.hp.item(f.b)).toBeUndefined();
});
function engine() {
    const { dir, searched } = locateGameRes();
    if (!dir) throw new Error('Missing gameres-export in ' + searched.join(', '));
    return loadHeadlessEngine(dir);
}
test('3.4b AC-32 (sov06lmd)', async () => {
    const name = 'sov06lmd.map';
    const mapFile = loadMapFile(await engine(), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'house-team-production', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    const type = game.teamData.teamTypes.find((t: any) => t.id === '089037DC' && t.houseName === 'Americans' &&
        t.taskForce?.entries.length && t.taskForce.entries.every((e: any) => e.typeName === 'LUNR'));
    expect(type).toBeDefined();
    const team = new Team(game, type, game.getPlayerByName('Americans'));
    expect(team.members).toHaveLength(0);
    for (let i = 0; i < 6000 && !team.isFullStrength; i++) game.update();
    expect(team.isFullStrength).toBe(true);
    console.log('sov06lmd', type.id, 'full on tick', game.currentTick - 1);
}, 120000);
for (const field of ['choice', 'stage', 'retry']) {
    test('3.4b AC-33 ' + field, () => {
        const f = fixture();
        const hash = () => Game.prototype.getFieldsHash.call(f.game);
        f.team(1);
        if (field !== 'choice') {
            f.choose();
            f.tick(1);
        }
        if (field === 'retry') {
            for (let i = 2; i <= 109; i++) f.tick(i);
            f.b.factoryTrait.status = FactoryStatus.Delivering;
        }
        const before = hash();
        if (field === 'choice') f.choose();
        else if (field === 'stage') f.hp.item(f.b)!.stage++;
        else f.tick(110);
        expect(hash()).not.toBe(before);
    });
}
test('3.4b AC-34 skirmish starts without campaign base nodes', async () => {
    const mapFile = loadMapFile(await engine(), 'xeb5.map');
    const game = await createHeadlessGame({ mapFile, gameOpts: skirmishOpts(),
        gameId: 'house-team-production', timestamp: 1765670400000, localPlayerName: 'Human' });
    expect(game.houseProduction?.nodes.size).toBe(0);
    game.dispose();
}, 120000);
test('3.4b AC-35 event 60', () => {
    const f = fixture();
    const event = new TechnoTypeExistsCondition({ params: [0, 1, 'A'] }, {}, false);
    event.init(f.game);
    expect(event.check(f.game)).toBe(false);
    f.start();
    expect(event.check(f.game)).toBe(true);
});

const MAP_NAME = 'xeb5.map';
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

// Campaign base nodes use the same debit, timer and factory lifecycle as team production.
function baseFixture() {
    const f = fixture(O.Building);
    const { game, house, hp, b, types } = f;
    b.factoryTrait = new FactoryTrait(F.BuildingType);
    game.rules.ai = { buildConst: ['TEST'] };
    const cells = new Map<number, any>();
    function cell(rx: number, ry: number) {
        const key = rx * 512 + ry;
        if (!cells.has(key)) cells.set(key, { rx, ry, objects: [] });
        return cells.get(key);
    }
    const site = cell(10, 20);
    const other = cell(11, 21);
    const centre = cell(30, 40);
    hp.setCentre(house, centre);
    game.map = { tiles: { getByMapCoords: cell }, getGroundObjectsOnTile: (tile: any) => tile.objects };
    game.art = { getObject: () => ({ foundation: { width: 2, height: 2 } }) };
    game.alliances = { isAlliedWith: (from: any, to: any) => from.friend && to === house };
    const placements: any[] = [];
    const worker = {
        canPlaceAt: () => true,
        placeAt(name: string, tile: any, normalized: boolean, price: number) {
            placements.push([name, tile.rx, tile.ry, normalized, price]);
            tile.objects.push(object('building', house, name, tile));
            return tile.objects;
        },
    };
    game.getConstructionWorker = () => worker;
    const tasks: any[] = [];
    function object(kind: string, owner = house, name = 'A', tile = site) {
        return { owner, name, tile, isBuilding: () => kind === 'building', isOverlay: () => kind === 'overlay',
            isTerrain: () => kind === 'tree', isSmudge: () => false, isTechno: () => kind === 'unit',
            moveTrait: { isMoving: () => false, unreservePathNodes() {} },
            unitOrderTrait: { getTasks: () => tasks, addTask: (task: any) => tasks.push(task),
                addTaskToFront: (task: any) => tasks.unshift(task) } };
    }
    types[0].techLevel = -1;
    const nodes = types.slice(0, 2).map((t, i) => ({ name: t.name, rx: 10 + 5 * i, ry: 20 }));
    hp.setNodes(house, nodes);
    function build(now = 0) {
        game.currentTick = now;
        f.choose();
        for (let i = 1; i <= 110; i++) f.tick(now + i);
    }
    return { ...f, site, other, centre, object, tasks, placements, worker, build, nodes: hp.nodes.get(house)! };
}

test('3.4c AC-1 read numbered keys in order up to NodeCount', () => {
    const section = new IniFile('[H]\nNodeCount=2\n001=B,2,3\n000=A,1,2\n002=C,3,4\n').getSection('H');
    expect(readMapHouse(section, new Map([['Red', {} as any]]), 5, 1, 0, 0).baseNodes).toEqual([
        { name: 'A', rx: 1, ry: 2 }, { name: 'B', rx: 2, ry: 3 },
    ]);
});

test('3.4c AC-2..3,6,7,16 yard and cadence gate the choice, production gates the start', () => {
    const f = baseFixture();
    f.house.buildings.clear();
    f.choose();
    expect(f.choice()).toBeUndefined();
    const withoutYard = f.draws.splice(0);
    f.house.buildings.add(f.b);
    f.game.currentTick = 7;
    f.choose();
    expect(f.choice()).toBeUndefined();
    f.house.productionBegun = false;
    f.house.credits = 11;
    f.game.currentTick = 8;
    f.choose();
    expect(f.choice()).toBe('A');
    expect(f.draws).toEqual(withoutYard);
    f.tick(9);
    expect(f.hp.item(f.b)).toBeUndefined();
    f.house.productionBegun = true;
    f.tick(10);
    expect(f.hp.item(f.b)?.rules.name).toBe('A');
});

for (const [kind, next] of [['owner', 'A'], ['type', 'A'], ['corner', 'A'], ['exact', 'B'],
    ['wall', 'B'], ['other wall', 'A'], ['covered wall', 'B']]) {
    test('3.4c AC-4..5 ' + kind, () => {
        const f = baseFixture();
        f.types[0].wall = kind.includes('wall');
        f.site.objects.push(f.object(kind === 'wall' || kind === 'other wall' ? 'overlay' : 'building',
            kind === 'owner' || f.types[0].wall ? {} : f.house,
            ['type', 'other wall', 'covered wall'].includes(kind) ? 'C' : 'A', kind === 'corner' ? f.other : f.site));
        f.choose();
        expect(f.choice()).toBe(next);
    });
}

test('3.4c AC-8,15 exact placement and two losses', () => {
    const f = baseFixture();
    for (const tick of [0, 112, 224]) {
        f.site.objects.length = 0;
        f.build(tick);
        expect(f.placements.at(-1)).toEqual(['A', 10, 20, true, 101]);
    }
    expect(f.placements).toHaveLength(3);
});

test('3.4c AC-9..10 a passing allied tank keeps its move while the yard retries', () => {
    const f = baseFixture();
    const move = new MoveTask(f.game, f.centre, false);
    f.tasks.push(move);
    f.site.objects.push(f.object('unit', { friend: true }, 'TNK'));
    f.build();
    expect(f.tasks).toHaveLength(1);
    expect(f.tasks[0]).toBe(move);
    expect(f.hp.item(f.b)?.retryAt).toBe(155);
    f.site.objects.length = 0;
    f.tick(155);
    expect(f.placements).toHaveLength(1);
});

test('3.4c AC-10 scatter an ally whose destination is its own cell', () => {
    const f = baseFixture();
    f.tasks.push(new MoveTask(f.game, f.site, false));
    f.site.objects.push(f.object('unit', { friend: true }));
    f.build();
    expect(f.tasks[0]).toBeInstanceOf(ScatterTask);
});

test('3.4c AC-9..10 scatter the house unit and retry', () => {
    const f = baseFixture();
    f.site.objects.push(f.object('unit', f.house));
    f.build();
    expect(f.tasks[0]).toBeInstanceOf(ScatterTask);
    expect(f.hp.item(f.b)?.retryAt).toBe(155);
});

test('3.4c AC-11 a later tree overrides an allied mover on the first cell', () => {
    const f = baseFixture();
    f.site.objects.push(f.object('unit', { friend: true }));
    f.other.objects.push(f.object('tree', {}, 'TREE', f.other));
    f.build();
    expect(f.house.credits).toBe(500);
    expect(f.hp.item(f.b)).toBeUndefined();
    expect([f.nodes[0].rx, f.nodes[0].ry]).toEqual([0, 0]);
});

test('3.4c AC-9..10 scatter allies and retry beyond the failure limit', () => {
    const f = baseFixture();
    f.other.objects.push(f.object('unit', { friend: true }, 'U', f.other));
    f.build();
    expect(f.tasks[0]).toBeInstanceOf(ScatterTask);
    expect(f.choice()).toBeUndefined();
    for (let i = 1; i <= 128; i++) {
        expect(f.hp.item(f.b)?.retryAt).toBe(110 + 45 * i);
        f.tick(110 + 45 * i);
    }
    f.other.objects.length = 0;
    f.tick(110 + 45 * 129 - 1);
    expect(f.placements).toHaveLength(0);
    f.tick(110 + 45 * 129);
    expect(f.placements).toHaveLength(1);
    expect(f.house.credits).toBe(399);
});

for (const kind of ['overlay', 'tree', 'building', 'unit', 'unlimbo']) {
    test('3.4c AC-11..12,14 refund, clear matching cells and retry at centre after ' + kind, () => {
        const f = baseFixture();
        f.nodes[1].rx = 10;
        f.nodes.push({ name: 'A', rx: 25, ry: 20 });
        if (kind === 'unlimbo') f.worker.canPlaceAt = () => false;
        else f.other.objects.push(f.object(kind, {}));
        f.build();
        expect(f.house.credits).toBe(500);
        expect(f.hp.item(f.b)).toBeUndefined();
        expect(f.nodes.map(n => [n.rx, n.ry])).toEqual([[0, 0], [0, 0], [25, 20]]);
        f.worker.canPlaceAt = () => true;
        f.build(112);
        expect(f.placements).toEqual([['A', 30, 40, true, 101]]);
        expect([f.nodes[0].rx, f.nodes[0].ry]).toEqual([30, 40]);
    });
}

for (const flag of ['wall', 'gate']) {
    test('3.4c AC-13 delete refused ' + flag, () => {
        const f = baseFixture();
        f.types[0][flag] = true;
        f.site.objects.push(f.object('tree'));
        f.build();
        expect(f.nodes.map(n => n.name)).toEqual(['B']);
        expect(f.house.credits).toBe(500);
    });
}

test('3.4c AC-18 changed cell changes campaign hash', () => {
    const f = baseFixture();
    const hash = () => Game.prototype.getFieldsHash.call(f.game);
    const before = hash();
    f.nodes[1].ry++;
    expect(hash()).not.toBe(before);
});

test('3.4c AC-3,8 second yard resolves the next unbuilt node of the same type', () => {
    const f = baseFixture();
    f.nodes.push({ name: 'A', rx: 25, ry: 20 });
    const second = f.factory();
    second.factoryTrait = new FactoryTrait(F.BuildingType);
    f.choose();
    for (let tick = 1; tick <= 110; tick++) {
        f.tick(tick);
        f.hp.updateBuilding(second);
    }
    expect(f.placements).toEqual([['A', 10, 20, true, 101], ['A', 25, 20, true, 101]]);
});

test('3.4c AC-11,12,14 blocked centre refunds again without advancing the list', () => {
    const f = baseFixture();
    f.other.objects.push(f.object('tree'));
    f.centre.objects.push(f.object('building', {}, 'C', f.centre));
    f.build();
    f.build(112);
    expect(f.house.credits).toBe(500);
    expect(f.placements).toHaveLength(0);
    f.game.currentTick = 224;
    f.choose();
    expect(f.choice()).toBe('A');
});

function powerFixture(side = SideType.GDI) {
    const f = baseFixture();
    const { game, house, types } = f;
    house.country.side = side;
    house.powerTrait = { power: 99, drain: 25, getBlackoutDuration: () => 0, isDrained: () => false };
    types[0].power = -75;
    types[2].power = 100;
    types[2].prerequisite = ['LAB', 'POWER'];
    game.rules.general.prereqCategories = new Map([[PrereqCategory.Power, ['P1', 'P2']]]);
    const keys = new Map([['GDIPowerPlant', 'C'], ['ThirdPowerPlant', 'Y'], ['NodRegularPower', 'R'], ['NodAdvancedPower', 'C']]);
    game.rules.getIni = () => ({ getSection: (section: string) => section === 'General'
        ? { getString: (key: string) => keys.get(key) } : undefined });
    return f;
}

test('3.4c AC-23 insert before the first unmet node and choose only on the next pass', () => {
    const { nodes, site, object, game, choose, choice, types } = powerFixture();
    site.objects.push(object('building'));
    types[1].power = -75;
    choose();
    expect(nodes).toEqual([{ name: 'A', rx: 10, ry: 20 }, { name: 'C', rx: 0, ry: 0 }, { name: 'B', rx: 15, ry: 20 }]);
    expect(choice()).toBeUndefined();
    game.currentTick = 8;
    choose();
    expect(choice()).toBe('C');
});

for (const skip of ['balance', 'yard', 'no drain', 'blackout', 'disc']) {
    test('3.4c AC-23..24 choose directly with ' + skip, () => {
        const { house, game, types, choose, choice, nodes } = powerFixture();
        const power = house.powerTrait;
        if (skip === 'balance') power.power = 100;
        if (skip === 'yard') game.rules.ai.buildConst.push('A');
        if (skip === 'no drain') {
            power.power = 0;
            types[0].power = 0;
        }
        if (skip === 'blackout') power.getBlackoutDuration = () => 1;
        if (skip === 'disc') power.isDrained = () => true;
        choose();
        expect(choice()).toBe('A');
        expect(nodes).toHaveLength(2);
    });
}

for (const [side, owned, plant] of [
    [SideType.GDI, [], 'C'], [SideType.Yuri, [], 'Y'],
    [SideType.Nod, ['LAB'], 'R'], [SideType.Nod, ['P2'], 'R'], [SideType.Nod, ['LAB', 'P2'], 'C'],
] as const) {
    test('3.4c AC-25 plant for ' + side + ' with ' + owned.join(','), () => {
        const { house, choose, nodes } = powerFixture(side);
        for (const name of owned) house.buildings.add({ name });
        choose();
        expect(nodes[0].name).toBe(plant);
    });
}
