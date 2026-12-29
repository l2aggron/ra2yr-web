import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test, spyOn } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { Team } from '@/game/team/Team';
import { TeamData } from '@/game/team/TeamData';
import { house, fakeGame, E1, MTNK, teamType, inf, unit } from './teamFakes';
import { updateComputerHouses } from '@/game/house/HouseProduction';
import { SideType } from '@/game/SideType';
import { FactoryType } from '@/game/rules/TechnoRules';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { ObjectType } from '@/engine/type/ObjectType';
import { readMapHouse } from '@/game/MapHouses';
import { Game } from '@/game/Game';
import { activeCount } from '@/game/team/aiTriggerConditions';
import { canField } from '@/game/team/aiTriggerConditions';
import { readAiTriggers } from '@/game/team/AiTriggerType';
import { AiTriggerSelection } from '@/game/team/AiTriggerSelection';

async function mission() {
    const name = 'sov06lmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'mission-ai-triggers', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    return { game, yuri: game.getPlayerByName('YuriCountry'), enemy: game.getPlayerByName('Russians') };
}

test('3.4 AC-44 map lines', async () => {
    const { game } = await mission();
    const local = game.aiTriggers?.lines.filter((l: any) => !l.isGlobal) ?? [];
    expect(local).toHaveLength(14);
    expect(game.aiTriggers.lines.filter((l: any) => l.isGlobal)).toHaveLength(165);
    expect(game.rules.general).toMatchObject({
        teamDelays: [2000, 2500, 3500], aiMinorSuperReadyPercent: Math.fround(0.7),
        aiTriggerSuccessWeightDelta: 20, aiTriggerFailureWeightDelta: -50, aiTriggerTrackRecordCoefficient: 1,
    });
    expect(local.filter((l: any) => l.owner === 'YuriCountry')).toHaveLength(12);
}, 120000);

async function preparedMission() {
    const { game, yuri, enemy } = await mission();
    expect(yuri.aiTriggersActive).toBe(false);
    const tile = game.map.tiles.getByMapCoords(80, 75);
    const factory = game.createObject(ObjectType.Building, 'NAWEAP');
    factory.placeFinished();
    game.changeObjectOwner(factory, enemy);
    game.spawnObject(factory, tile);
    yuri.enemyHouse = enemy;
    return { game, yuri };
}

function supplyDefence(game: Game, yuri: any) {
    // The two defensive teams that action 4 of 09231BFC makes, for a test that does not run the mission so far.
    for (const id of ['0890193C', '0890148C']) {
        const type = game.teamData!.findTeamType(id)!;
        if (!type.liveInstances) new Team(game, type, yuri);
    }
}

test('3.4 AC-45 selection before action 74', async () => {
    const { game, yuri } = await preparedMission();
    supplyDefence(game, yuri);
    const state = game.aiTriggers.state(yuri);
    state.left = 0;
    game.aiTriggers.update(yuri);
    expect(game.teams).toHaveLength(2);
    yuri.aiTriggersActive = true;
    state.left = 0;
    game.aiTriggers.update(yuri);
    expect(game.teams).toHaveLength(3);
}, 120000);

test('3.4 AC-46 first five YuriCountry selections', async () => {
    const { game, yuri } = await preparedMission();
    const ticks: number[] = [];
    const picks: string[] = [];
    const ai = game.aiTriggers;
    const select = ai.select.bind(ai);
    ai.select = (house: any) => {
        const result = select(house);
        if (!house.aiTriggersActive) expect(result).toHaveLength(0);
        if (house === yuri) {
            ticks.push(game.currentTick);
            for (const type of result) {
                const line = ai.lines.find((l: any) => l.team1 === type && l.owner === 'YuriCountry');
                picks.push(game.currentTick + ' ' + line.id + ' ' + line.name);
            }
        }
        return result;
    };
    while (!yuri.aiTriggersActive && game.currentTick < 4075) game.update();
    expect(yuri.aiTriggersActive).toBe(true);
    expect(yuri.productionBegun).toBe(true);
    expect(game.currentTick - 1).toBe(1785);
    // Action 4 of 09231BFC has made the two defensive teams that the minimum asks for.
    expect(ai.state(yuri).defenceTeams).toBe(2);
    while (game.currentTick < 14076) {
        const before = picks.length;
        game.update();
        if (picks.length > before) {
            const line = ai.lines.find((l: any) => l.id === picks[before].split(' ')[1]);
            expect(game.teams.some((t: Team) => t.type === line.team1 && t.owner === yuri &&
                t.creationTick === game.currentTick - 1)).toBe(true);
        }
    }
    console.log('YuriCountry', ticks, picks);
    expect(yuri.aiTriggersActive).toBe(true);
    expect(ticks).toEqual([4075, 6575, 9075, 11575, 14075]);
    // Which line wins depends on every draw before it, so only its house and tick are pinned.
    expect(picks[0]).toMatch(/^4075 /);
}, 180000);

test('3.4 AC-42 skirmish', async () => {
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), MAP_NAME);
    const game = await createHeadlessGame({ mapFile, gameOpts: skirmishOpts(),
        gameId: 'mission-ai-triggers', timestamp: 1765670400000, localPlayerName: 'Human' });
    expect(game.aiTriggers?.lines.length).toBeGreaterThan(0);
}, 120000);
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

const row = 'Wave,A,<all>,9,-1,E1,0100000003000000,100.9,2.8,200.7,0,0,0,0,<none>,1,1,1';
function fixture(ignoreGlobal = false) {
    const h: any = house('YuriCountry', { countryId: 2 });
    const enemy: any = house('Russians');
    Object.assign(h, { difficultyIndex: 1, enemyHouse: enemy, buildings: [], aiTriggersActive: true, production: { maxTechLevel: 10 } });
    h.country.side = SideType.Yuri;
    const g: any = fakeGame([enemy, h], { isCampaign: true });
    enemy.isAi = false;
    const general = Object.assign(g.rules.general, {
        teamDelays: [2000,2500,3500], totalAITeamCap: [30,30,30], useMinDefenseRule: false,
        minimumAIDefensiveTeams: [1,1,1], maximumAIDefensiveTeams: [2,2,2],
        aiTriggerSuccessWeightDelta: 20, aiTriggerFailureWeightDelta: -50, aiTriggerTrackRecordCoefficient: 1,
        aiMinorSuperReadyPercent: Math.fround(0.7),
    });
    const e1 = { techLevel: 2, owner: ['Russians'], prerequisite: ['MISSING'] };
    Object.assign(g.rules, { infantryRules: new Map([['E1',e1]]), vehicleRules: new Map([['MTNK',{techLevel: 6}]]),
        aircraftRules: new Map(), buildingRules: new Map(), getObject: (name: string) => name === 'E1' ? e1 : { techLevel: 6, owner: [] } });
    g.teamData = new TeamData(g.rules);
    const a = g.teamData.findOrAllocateTeamType('A'), b = g.teamData.findOrAllocateTeamType('B');
    a.taskForce = teamType([]).taskForce;
    b.taskForce = teamType([]).taskForce;
    const draws: number[][] = [];
    let roll = 1;
    g.generateRandomInt = (lo: number, hi: number) => { draws.push([lo,hi]); return roll; };
    function load(global: string, local = '', enabled = '') {
        return readAiTriggers(new IniFile('[AITriggerTypes]\n' + global),
            new IniFile('[AITriggerTypes]\n' + local + '\n[AITriggerTypesEnable]\n' + enabled), g.teamData, g.rules);
    }
    const lines = load('X=' + row);
    const line = lines[0];
    const ai = g.aiTriggers = new AiTriggerSelection(g, lines, 1, ignoreGlobal);
    const state = ai.state(h);
    const pick = () => ai.select(h);
    function second() {
        const other = load('Y=' + row.replace(',A,', ',B,'))[0];
        lines.push(other);
        return other;
    }
    return { g,h,enemy,a,b,general,ai,state,load,line,lines,draws,pick,second,roll: (n: number) => roll = n };
}
type Fixture = ReturnType<typeof fixture>;
function reject(id: number, change: (f: Fixture) => void) {
    test('3.4 AC-' + id, () => {
        const f = fixture();
        expect(f.pick()).toEqual([f.a]);
        change(f);
        expect(f.pick()).toEqual([]);
    });
}
test('3.4 AC-39 add the track record last', () => {
    const f = fixture();
    Object.assign(f.line, { attempts: 10, successes: 4, weight: 200 });
    f.line.registerFailure(f.general);
    expect(f.line.weight).toBeLessThan(149);
    expect(f.pick()).toEqual([f.a]);
    expect(f.draws.at(-1)).toEqual([1, 148]);
});

test('3.4 AC-5 zero-extend all three weights', () => {
    const f = fixture();
    f.line.read(row.replace('100.9,2.8,200.7', '-10,-20,-1'), f.g.teamData, f.g.rules);
    expect(f.pick()).toEqual([f.a]);
    expect([f.line.weight, f.line.minWeight, f.line.maxWeight]).toEqual([4294967286, 4294967276, 4294967295]);
});

test('3.4 AC-34 no candidate reaches the roll', () => {
    const f = fixture();
    f.line.weight = 1;
    f.roll(2);
    expect(f.pick()).toEqual([]);
});

test('3.4 AC-7 cut before trimming lookup fields', () => {
    const f = fixture();
    f.g.rules.buildingRules.set('NAWEAP', {});
    const line = f.load('X=Wave, A , <all>, 9, 0, NAWEAP, 0100000003000000,100,2,200,0,0,0,0, B ,1,1,1')[0];
    expect([line.team1, line.owner, line.objectName, line.team2]).toEqual([f.a, '<all>', 'NAWEAP', f.b]);
    line.read('Wave,' + ' '.repeat(22) + 'AB', f.g.teamData, f.g.rules);
    expect(line.team1).toBe(f.a);
});

test('3.4 AC-8 first delay uses house difficulty', () => {
    const f = fixture();
    f.h.difficultyIndex = 2;
    const ai = new AiTriggerSelection(f.g, f.lines, 0, false);
    expect(ai.state(f.h).left).toBe(3675);
});

test('3.4 AC-21 Easy slider with house difficulty 2', () => {
    const f = fixture();
    f.h.difficultyIndex = 2;
    const ai = new AiTriggerSelection(f.g, f.lines, 0, false);
    f.line.enabled = [false, true, true];
    expect(ai.select(f.h)).toEqual([]);
    f.line.enabled = [true, false, false];
    expect(ai.select(f.h)).toEqual([f.a]);
});

for (const [kind, name] of [[ObjectType.Infantry, 'E1'], [ObjectType.Building, 'NAWEAP'],
    [ObjectType.Aircraft, 'ORCA'], [ObjectType.Vehicle, 'MTNK']] as const) {
    test('3.4 AC-25 DontScore ' + name, () => {
        const f = fixture();
        f.g.rules.buildingRules.set('NAWEAP', {});
        const obj = unit(f.h, kind, name, {});
        Object.assign(obj.rules, { dontScore: true });
        expect(activeCount(f.h, name, f.g.rules)).toBe(kind === ObjectType.Vehicle ? 1 : 0);
    });
}

test('3.4 AC-25 only Tank Bunker vehicles count in limbo', () => {
    const f = fixture();
    const obj = unit(f.h, ObjectType.Vehicle, 'MTNK', {});
    Object.assign(obj, { isSpawned: false, limboData: { inTankBunker: true } });
    expect(activeCount(f.h, 'MTNK', f.g.rules)).toBe(1);
    Object.assign(obj, { limboData: { inTransport: true } });
    expect(activeCount(f.h, 'MTNK', f.g.rules)).toBe(0);
});

test('3.4 AC-29 factory and member need a common country', () => {
    const f = fixture();
    f.a.taskForce.entries = [E1(1)];
    const rules = { factory: FactoryType.InfantryType, owner: ['Americans'] };
    f.h.buildings.push({ isSpawned: true, buildStatus: BuildStatus.Ready, rules });
    expect(f.pick()).toEqual([]);
    rules.owner.push('Russians');
    expect(f.pick()).toEqual([f.a]);
});

test('3.4 AC-29 a naval vehicle needs a naval factory', () => {
    const f = fixture();
    f.a.taskForce.entries = [MTNK(1)];
    f.g.rules.getObject = () => ({ naval: true, owner: ['Russians'] });
    const rules = { factory: FactoryType.UnitType, naval: false, owner: ['Russians'] };
    f.h.buildings.push({ isSpawned: true, buildStatus: BuildStatus.Ready, rules });
    expect(f.pick()).toEqual([]);
    rules.factory = FactoryType.NavalUnitType;
    rules.naval = true;
    expect(f.pick()).toEqual([f.a]);
});

test('3.4 AC-1', () => {
    expect(fixture().load('X='+row,'Y='+row).map(l => [l.id,l.isGlobal,l.isEnabled]))
        .toEqual([['X',true,true],['Y',false,false]]);
});
test('3.4 AC-2', () => {
    expect(fixture().load('X='+row+'\nY='+row,'x=Map,B').map(l => [l.name,l.isGlobal,l.isEnabled]))
        .toEqual([['Map',false,true],['Wave',true,true]]);
});
test('3.4 AC-3', () => {
    const f = fixture(true);
    expect(f.pick()).toEqual([]);
    f.line.isGlobal = false;
    expect(f.pick()).toEqual([f.a]);
});
test('3.4 AC-4', () => {
    expect(fixture().load('X='+row,'Y='+row,'x=no\ny=yes').map(l => l.isEnabled)).toEqual([false,true]);
});
test('3.4 AC-5', () => expect(fixture().line).toMatchObject({ weight:100, minWeight:2, maxWeight:200 }));
test('3.4 AC-6 fork d drops the line token', () => {
    const f = fixture();
    f.a.taskForce.entries = [E1(1)];
    f.b.taskForce.entries = [MTNK(2)];
    expect(f.load('X='+row.replace('<none>','B'))[0]?.techLevel).toBe(6);
});
test('3.4 AC-7', () => {
    const f = fixture();
    const warn = spyOn(console,'warn').mockImplementation(() => {});
    try {
        f.load('badId='+row.replace(',A,',',BAD,').replace('<none>','BAD'));
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toContain('badId');
    } finally { warn.mockRestore(); }
});
test('3.4 AC-8', () => expect(fixture().state.left).toBe(2675));
test('3.4 AC-9', () => {
    const {g,state,h} = fixture();
    h.aiTriggersActive = false;
    g.currentTick = 2674;
    updateComputerHouses(g);
    expect(state.start).toBe(0);
    g.currentTick++;
    updateComputerHouses(g);
    expect([state.start,state.left]).toEqual([2675,2500]);
});
for (const [id,key] of [[10,'isInPlayerControl'],[11,'isNeutral']] as const) {
    test('3.4 AC-'+id, () => {
        const {h,g,draws} = fixture();
        g.currentTick = 2675;
        h[key] = true;
        updateComputerHouses(g);
        expect(draws).toEqual([]);
        h[key] = false;
        updateComputerHouses(g);
        expect(draws.length).toBeGreaterThan(0);
    });
}
reject(12, f => f.h.aiTriggersActive = false);
test('3.4 AC-13', () => {
    const f = fixture();
    f.h.aiTriggersActive = false;
    f.pick();
    expect(f.draws).toEqual([[1,100]]);
});
reject(14, f => {
    f.state.ratio = readMapHouse(new IniFile('[H]\nRatioAITriggerTeam=20').getSection('H'),new Map([['Red', {} as any]]),5,1,0,0).ratioAITriggerTeam;
    f.roll(21);
});
for (const id of [15,16]) test('3.4 AC-'+id, () => {
    const {g,a,h,state} = fixture();
    a.isBaseDefense = true;
    const team = new Team(g,a,h);
    expect(state.defenceTeams).toBe(1);
    if (id === 16) { team.destroy(); expect(state.defenceTeams).toBe(0); }
});
test('3.4 AC-17', () => {
    const {g,h,b,general,pick,state,a} = fixture();
    general.totalAITeamCap[1] = 2;
    b.isBaseDefense = true;
    const old = new Team(g,b,h);
    g.currentTick++;
    const young = new Team(g,b,h);
    expect(pick()).toEqual([a]);
    expect([old.isDestroyed,young.isDestroyed,state.defenceTeams]).toEqual([true,false,1]);
});
reject(18, f => { f.general.totalAITeamCap[1] = 2; new Team(f.g,f.b,f.h); new Team(f.g,f.b,f.h); });
reject(19, f => f.general.useMinDefenseRule = true);
reject(51, f => { f.a.isBaseDefense = true; f.state.defenceTeams = 3; });
reject(20, f => f.h.enemyHouse = undefined);
reject(21, f => f.line.enabled[1] = false);
reject(22, f => f.line.owner = 'Russians');
reject(23, f => { f.line.side = 3; expect(f.pick()).toEqual([f.a]); f.h.country.side = SideType.GDI; });
reject(24, f => f.line.techLevel = 11);
for (const [id,condition] of [[25,0],[26,1],[27,4],[28,6]]) test('3.4 AC-'+id, () => {
    const f = fixture();
    f.line.condition = condition;
    f.enemy.credits = 0;
    const sw = { rules: { type: 3 }, chargeTicks: 31, rechargeTicks: 100 };
    f.h.superWeaponsTrait = { getAll: () => [sw] };
    const obj = inf(condition === 0 ? f.enemy : f.h);
    obj.isSpawned = false;
    expect(f.pick()).toEqual([]);
    obj.isSpawned = true;
    f.enemy.credits = 1;
    sw.chargeTicks = 30;
    expect(f.pick()).toEqual([f.a]);
});
for (const id of [29,30]) test('3.4 AC-'+id, () => {
    const f = fixture();
    f.a.taskForce.entries = [E1(3)];
    const factory = { isSpawned:true, buildStatus:BuildStatus.Ready, poweredTrait:{isPoweredOn:()=>true},
        rules:{factory:FactoryType.InfantryType,owner:['Russians']} };
    f.h.buildings.push(factory);
    expect(f.pick()).toEqual([f.a]);
    factory.poweredTrait.isPoweredOn = () => false;
    expect(f.pick()).toEqual([]);
    factory.poweredTrait.isPoweredOn = () => true;
    factory.buildStatus = BuildStatus.BuildDown;
    expect(f.pick()).toEqual([]);
});
for (const id of [31,32]) test('3.4 AC-'+id, () => {
    const f = fixture();
    f.a.taskForce.entries = [E1(4)];
    const obj = inf(f.h);
    expect(f.pick()).toEqual([f.a]);
    if (id === 31) obj.recruitableB = false;
    else f.a.taskForce.entries.push(MTNK(1));
    expect(f.pick()).toEqual([]);
});
reject(50, f => { f.a.max = 1; new Team(f.g,f.a,f.h).isRunning = true; });
for (const id of [33,34]) test('3.4 AC-'+id, () => {
    const f = fixture();
    f.line.weight = 1.9;
    f.second().weight = id === 33 ? 5000 : 2.8;
    f.roll(id === 33 ? 1 : 2);
    expect(f.pick()).toEqual([f.b]);
    expect(f.draws).toEqual([[1,100],[1,id === 33 ? 5000 : 3]]);
});
reject(35, f => {
    const t = new Team(f.g,f.a,f.h);
    expect(f.pick()).toEqual([]);
    t.isRunning = t.isReforming = true;
});
test('3.4 AC-36', () => {
    const {g,h,line,a,b} = fixture();
    line.team2 = b;
    g.currentTick = 2675;
    updateComputerHouses(g);
    expect(g.teams.map((t: Team) => t.type)).toEqual([a,b]);
    expect(g.teams.every((t: Team) => t.owner === h)).toBe(true);
});
test('3.4 AC-37', () => {
    const f = fixture();
    f.line.team2 = f.b;
    f.pick();
    expect([f.a.autocreate,f.b.autocreate]).toEqual([true,true]);
});
for (const id of [38,39,40]) test('3.4 AC-'+id, () => {
    const {g,h,a,line,second} = fixture();
    const other = second();
    other.team1 = a;
    const success = id !== 39;
    for (const l of [line,other]) Object.assign(l,{ attempts:3,successes:success?3:0,weight:id===40?199:100 });
    const t = new Team(g,a,h);
    t.isSuccess = success;
    t.destroy();
    for (const l of [line,other]) expect([l.weight,l.successes,l.attempts]).toEqual([id===40?200:success?121.5:48.5,success?4:0,4]);
});
test('3.4 AC-41', () => {
    const {g,state,line} = fixture();
    Object.assign(g,{countdownTimer:{getHash:()=>0},afterTickCallbacks:[],pendingDepartures:[],getHashFields:Game.prototype.getHashFields});
    const hash = () => Game.prototype.getFieldsHash.call(g);
    const hashes = [hash()];
    state.left++; hashes.push(hash());
    state.defenceTeams++; hashes.push(hash());
    line.weight += 0.5; hashes.push(hash());
    expect(new Set(hashes).size).toBe(4);
});

test('3.4 AC-25 power, civilian and Iron Curtain conditions', () => {
    const f = fixture();
    const civilian = house('Civilian');
    f.g.getCivilianPlayer = () => civilian;
    f.enemy.powerTrait = { power: 100, drain: 0 };
    f.line.condition = 2;
    expect(f.pick()).toEqual([]);
    f.enemy.powerTrait.power = 99;
    expect(f.pick()).toEqual([f.a]);
    f.line.condition = 3;
    f.enemy.powerTrait.power = 0;
    expect(f.pick()).toEqual([]);
    f.enemy.powerTrait.drain = 1;
    expect(f.pick()).toEqual([f.a]);
    f.line.condition = 7;
    inf(f.enemy);
    expect(f.pick()).toEqual([]);
    inf(civilian);
    expect(f.pick()).toEqual([f.a]);
    f.line.condition = 5;
    const sw = { rules: { type: 3 }, chargeTicks: 30, rechargeTicks: 100 };
    f.h.superWeaponsTrait = { getAll: () => [sw] };
    expect(f.pick()).toEqual([]);
    sw.rules.type = 1;
    expect(f.pick()).toEqual([f.a]);
});

test('3.4 AC-17 eviction feeds back before the next draw', () => {
    const f = fixture();
    f.general.totalAITeamCap[1] = 2;
    f.a.isBaseDefense = true;
    const old = new Team(f.g, f.a, f.h);
    new Team(f.g, f.b, f.h).isRunning = true;
    f.second();
    const draw = f.g.generateRandomInt;
    f.g.generateRandomInt = (lo: number, hi: number) => {
        if (f.draws.length) {
            expect(old.isDestroyed).toBe(true);
            expect(f.line.weight).toBe(50);
            expect(f.state.defenceTeams).toBe(0);
        }
        return draw(lo, hi);
    };
    expect(f.pick()).toEqual([f.b]);
    expect(f.draws).toHaveLength(2);
});

test('skirmish AC-10 enable keys ignore values and TechLevel -1 counts as 11', () => {
    const { g, a } = fixture();
    a.taskForce.entries = [E1(1)];
    g.rules.getObject('E1').techLevel = -1;
    const map = new IniFile('[AITriggerTypes]\nY=' + row + '\n[AITriggerTypesEnable]\nY=no');
    const [line] = readAiTriggers(undefined, map, g.teamData, g.rules, false);
    expect([line.isEnabled, line.techLevel]).toEqual([true, 11]);
});

test('skirmish AC-10 a recruit cannot replace a factory', () => {
    const { g, h, a } = fixture();
    a.taskForce.entries = [E1(1)];
    inf(h);
    expect(canField(g, h, a)).toBeTrue();
    g.isCampaign = false;
    expect(canField(g, h, a)).toBeFalse();
});
