import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { RadialTileFinder } from '@/game/map/tileFinder/RadialTileFinder';
import { LandType } from '@/game/type/LandType';
import { HarvesterStatus, HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType as O } from '@/engine/type/ObjectType';
import { EventType } from '@/game/event/EventType';
import { Game } from '@/game/Game';
import { Player } from '@/game/Player';
import { SideType } from '@/game/SideType';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { IqRules } from '@/game/rules/IqRules';
import { HouseProduction } from '@/game/house/HouseProduction';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

test('3.4b-2 AC-1 integer lists', () => {
    const general = new GeneralRules();
    general.readIni(new IniFile('[General]\nParadropPlane=PDPLANE\nPrerequisitePower=A\nPrerequisiteFactory=B\nPrerequisiteBarracks=C\nPrerequisiteRadar=D\nPrerequisiteTech=E\nPrerequisiteProc=F\nHarvestersPerRefinery=2,2,1\nAISlaveMinerNumber=4,3,2').getSection('General') as any);
    expect(general.harvestersPerRefinery).toEqual([2, 2, 1]);
    expect(general.aiSlaveMinerNumber).toEqual([4, 3, 2]);
});
test('3.4b-2 AC-2 IQ default and override', () => {
    const iq = new IqRules();
    expect(iq.readIni(new IniFile('[IQ]\nProduction=5').getSection('IQ')).harvester).toBe(3);
    expect(iq.readIni(new IniFile('[IQ]\nHarvester=2').getSection('IQ')).harvester).toBe(2);
});

function fixture(yuri = false) {
    const parentCountry = yuri ? 'YuriCountry' : 'Russians';
    const objects: any[] = [];
    const house: any = {
        country: { name: 'Child', parentCountry, side: yuri ? SideType.Yuri : SideType.Nod },
        isAi: true, difficultyIndex: 1, iq: 2, credits: 500, buildings: new Set(),
        production: { maxTechLevel: 3, meetsStolenTech: () => true },
        objectsByType: new Map([[O.Building, objects]]), getOwnedObjects: Player.prototype.getOwnedObjects,
        getOwnedObjectsByType: () => [],
    };
    const types: any = {};
    for (const [index, name] of ['CMIN', 'HARV', 'OTHER', 'NAREFN', 'YAREFN', 'SMIN', 'TANK'].entries()) {
        types[name] = { name, index, owner: ['Russians'], requiredHouses: [], forbiddenHouses: [],
            techLevel: 3, isAvailableTo: () => true };
    }
    types.CMIN.owner = ['Child'];
    types.NAREFN.aiBasePlanningSide = 1;
    Object.assign(types.YAREFN, { owner: ['YuriCountry'], aiBasePlanningSide: 2, undeploysInto: 'SMIN' });
    const draws: number[] = [];
    const game: any = {
        currentTick: 0, isCampaign: true, getAllPlayers: () => [house],
        rules: { general: { harvesterUnit: ['CMIN', 'HARV', 'OTHER'], harvestersPerRefinery: [3, 2, 1],
            aiSlaveMinerNumber: [4, 3, 2], fillEarliestTeamProbability: [100, 100, 100] },
            iq: { harvester: 2, production: 5 }, ai: { buildRefineries: ['NAREFN', 'YAREFN'] },
            findCountryByName: (name: string) => name,
            getObject: (name: string) => types[name], hasObject: (name: string) => !!types[name] },
        generateRandomInt: (_: number, max: number) => { draws.push(max); return 0; },
        teams: [{ owner: house, creationTick: 0, type: {}, missingTypes: () => [{ type: O.Vehicle, typeName: 'TANK' }] }],
        sellTrait: { computePurchaseValue: () => 100 },
        countdownTimer: { getHash: () => 0 }, afterTickCallbacks: [], pendingDepartures: [], getHashFields: Game.prototype.getHashFields,
    };
    const hp = game.houseProduction = new HouseProduction(game);
    function add(resourceGatherer: boolean, resourceDestination = false, limbo = false) {
        objects.push({ rules: { resourceGatherer, resourceDestination }, limboData: limbo ? {} : undefined });
    }
    if (!yuri) add(false, true);
    function failScan(nearby = false, dock = true) {
        const harvesterTrait = new HarvesterTrait(1);
        const unit = { owner: house, type: O.Vehicle, rules: { harvester: true, dock: ['NAREFN'] },
            tile: { rx: 0, ry: 0 }, isInfantry: () => false, harvesterTrait };
        const ore = { rx: 1, ry: 0, landType: LandType.Tiberium };
        house.buildings.add({ name: dock ? 'NAREFN' : 'NAWEAP' });
        game.rules.general.tiberiumLongScan = 3;
        let scannedNearUnit = false;
        game.map = {
            terrain: { getPassableSpeed: () => 0 }, mapBounds: { isWithinBounds: () => true },
            tiles: { getByMapCoords: (x: number, y: number) => {
                if (x === 1 && y === 0) scannedNearUnit = true;
                return nearby && x === 1 && y === 0 ? ore : undefined;
            } },
            getObjectsOnTile: (tile: any) => tile === ore ? [{ isOverlay: () => true, isTiberium: () => true,
                traits: { get: () => ({ getBailCount: () => 1, getTiberiumType: () => 0 }) } }] : [],
        };
        game.rules.getTiberium = () => ({ value: 1 });
        Object.assign(harvesterTrait, { lastOreSite: { rx: 10, ry: 0 } });
        const task = new GatherOreTask(game);
        task.onStart(unit);
        expect(task.onTick(unit)).toBe(true);
        expect(harvesterTrait.status).toBe(HarvesterStatus.LookingForOreSite);
        return scannedNearUnit;
    }
    function choose() {
        hp.chooseFor(house);
        return hp.choice(house, O.Vehicle)?.name;
    }
    return { house, game, types, draws, add, failScan, choose };
}

test('3.4b-2 AC-3 first parent match', () => expect(fixture().choose()).toBe('HARV'));
test('3.4b-2 AC-4 both flags on deployed miner', () => {
    const f = fixture();
    f.add(true, true);
    f.add(true);
    f.add(true);
    expect(f.choose()).toBe('HARV');
});
test('3.4b-2 AC-5 equality falls through to team', () => {
    const f = fixture();
    f.add(true);
    f.add(true);
    expect(f.choose()).toBe('TANK');
});
test('AC-10 a freed worker with ResourceGatherer does not fill a harvester slot', () => {
    const f = fixture();
    f.add(true);
    f.add(true);
    f.house.getOwnedObjects().at(-1).rules.slaved = true;
    expect(f.choose()).toBe('HARV');
});
test('3.4b-2 AC-6 no matching side uses slave cap', () => {
    const f = fixture();
    f.house.country.side = SideType.Yuri;
    f.add(true);
    f.add(true);
    expect(f.choose()).toBe('HARV');
});
test('3.4b-2 AC-7 low IQ', () => {
    const f = fixture();
    f.house.iq--;
    expect(f.choose()).toBe('TANK');
});
for (const level of [-1, 4]) test('3.4b-2 AC-8 tech level ' + level, () => {
    const f = fixture();
    f.types.HARV.techLevel = level;
    expect(f.choose()).toBe('TANK');
});
test('3.4b-2 AC-9 no extra scan outside campaigns', () => {
    const f = fixture();
    f.game.houseProduction = undefined;
    expect(f.failScan(true)).toBe(false);
});
test('3.4b-2 AC-9 ore near the unit keeps A open after a dry lastOreSite', () => {
    const f = fixture();
    f.failScan(true);
    expect(f.choose()).toBe('HARV');
});
test('3.4b-2 AC-9 no Dock building keeps A open', () => {
    const f = fixture();
    f.failScan(false, false);
    expect(f.choose()).toBe('HARV');
});
test('3.4b-2 AC-9 both scans empty and a dock: failed scan closes A permanently', () => {
    const f = fixture();
    f.failScan();
    f.game.currentTick = 800;
    expect(f.choose()).toBe('TANK');
});
test('3.4b-2 AC-10 first fitting refinery', () => {
    const f = fixture(true);
    Object.assign(f.types.NAREFN, { owner: ['YuriCountry'], forbiddenHouses: ['YuriCountry'],
        aiBasePlanningSide: 2, undeploysInto: 'OTHER' });
    expect(f.choose()).toBe('SMIN');
});
test('3.4b-2 AC-11 B ignores IQ, money, tech and failed scan', () => {
    const f = fixture(true);
    f.house.iq = f.house.credits = f.house.production.maxTechLevel = 0;
    f.failScan();
    expect(f.choose()).toBe('SMIN');
});
test('3.4b-2 AC-12 deployed miner reaches cap', () => {
    const f = fixture(true);
    f.add(true);
    f.add(true);
    f.add(true, true);
    expect(f.choose()).toBe('TANK');
});
test('3.4b-2 AC-13 limbo excluded', () => {
    const f = fixture();
    f.add(true);
    f.add(true, false, true);
    expect(f.choose()).toBe('HARV');
});
test('3.4b-2 AC-14 only infantry and aircraft draw', () => {
    const f = fixture();
    f.choose();
    expect(f.draws).toHaveLength(2);
});
test('3.4b-2 AC-15 pending team bypassed', () => {
    const f = fixture();
    // A second tank increases demand but must not displace the harvester.
    f.game.teams.push(f.game.teams[0]);
    expect(f.choose()).toBe('HARV');
});
test('3.4b-2 AC-16 failed scan changes hash', () => {
    const f = fixture();
    f.game.teams = [];
    const hash = () => Game.prototype.getFieldsHash.call(f.game);
    const before = hash();
    f.failScan();
    expect(hash()).not.toBe(before);
});

const gameRes = locateGameRes();
async function mission(name: string) {
    const mapFile = loadMapFile(await loadHeadlessEngine(gameRes.dir!), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'house-harvesters', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    return game;
}
for (const [id, name, expected] of [[17, 'BadGuy1 House', 'SMIN'], [18, 'BadGuy2 House', undefined]] as const) {
    test.skipIf(!gameRes.dir)('3.4b-2 AC-' + id + ' sov07tmd', async () => {
        const game = await mission('sov07tmd.map');
        const house = game.getPlayerByName(name);
        game.houseProduction!.chooseFor(house);
        expect(game.houseProduction!.choice(house, O.Vehicle)?.name).toBe(expected);
        if (id === 18) {
            const miner = house.getOwnedObjects().find(obj => obj.name === 'HARV')!;
            game.limboObject(miner, {});
            game.houseProduction!.chooseFor(house);
            expect(game.houseProduction!.choice(house, O.Vehicle)?.name).toBe('HARV');
        }
    }, 120000);
}
test.skipIf(!gameRes.dir)('3.4b-2 AC-19 all06umd factory waits for production', async () => {
    const game = await mission('all06umd.map');
    const house = game.getPlayerByName('YuriCountry');
    expect(house.iq).toBe(4);
    const factory = [...house.buildings].find(obj => obj.name === 'YAWEAP')!;
    expect(factory).toBeDefined();
    let miner: any;
    game.events.subscribe((event: any) => {
        if (event.type === EventType.FactoryProduceUnit && event.target.owner === house && event.target.name === 'SMIN') {
            miner = event.target;
        }
    });
    for (let i = 0; i < 64; i++) {
        game.update();
        expect(game.houseProduction!.item(factory) === undefined).toBe(true);
    }
    expect(miner).toBeUndefined();
    house.productionBegun = true;
    for (let i = 0; i < 5000 && !miner; i++) game.update();
    expect(miner).toBeDefined();
    const radius = game.rules.general.slaveMinerLongScan;
    const ore = new RadialTileFinder(game.map.tiles, game.map.mapBounds, miner.tile, miner.getFoundation(),
        1, radius, tile => tile.landType === LandType.Tiberium).getNextTile();
    expect(ore).toBeUndefined();
}, 120000);
test.skipIf(!gameRes.dir)('3.4b-2 AC-24 all04dmd', async () => {
    // all06umd's factory exit has no ore within SlaveMinerLongScan.
    const game = await mission('all04dmd.map');
    const house = game.getPlayerByName('YuriCountry');
    house.productionBegun = true;
    // Reinforcements can mine independently of the factory.
    const miners = new Set<any>();
    game.events.subscribe((event: any) => {
        if (event.type === EventType.FactoryProduceUnit && event.target.owner === house && event.target.name === 'SMIN') {
            miners.add(event.target);
        }
        if (event.type === EventType.ObjectMorph && miners.has(event.from)) {
            miners.add(event.to);
        }
    });
    for (let i = 0; i < 5000; i++) {
        game.update();
        if (house.hasOwnedObject((obj: any) => miners.has(obj.slaveOwnerMiner) && obj.harvesterTrait?.isHarvesting())) {
            console.log('all04dmd harvesting on tick', game.currentTick);
            return;
        }
    }
    throw new Error('No harvesting slave within 5000 ticks');
}, 120000);
