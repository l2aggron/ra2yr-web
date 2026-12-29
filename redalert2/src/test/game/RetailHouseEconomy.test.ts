import '@/game/gameobject/trait/HarvesterTrait';
import { HouseFactory } from '@/game/house/HouseFactory';
import { GameFactory } from '@/game/GameFactory';
import type { Building } from '@/game/gameobject/Building';
import { test, expect, afterEach } from 'bun:test';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ObjectType } from '@/engine/type/ObjectType';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { encode, restore } from '@/game/snapshot';
import { Team } from '@/game/team/Team';
import { AutoRepairTrait } from '@/game/gameobject/trait/AutoRepairTrait';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import type { TechnoRules } from '@/game/rules/TechnoRules';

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

const active = new Set<Awaited<ReturnType<typeof createHeadlessGame>>>();
afterEach(() => {
    for (const game of active) game.dispose();
    active.clear();
});

async function setup(pair=false, teams=false, yuri=false, third=false) {
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), MAP_NAME);
    const opts = skirmishOpts();
    if (yuri) opts.aiPlayers[0]!.countryId = new Rules(Engine.rules!).getMultiplayerCountries().findIndex(c=>c.name === 'YuriCountry');
    if (pair) opts.aiPlayers[1] = {...opts.aiPlayers[0]!,colorId:2,startPos:2};
    if (third) opts.aiPlayers[2] = {...opts.aiPlayers[0]!,colorId:3,startPos:3};
    if (teams) for (const bot of opts.aiPlayers) if (bot) bot.teamId = 3;
    const game = await createHeadlessGame({ mapFile, gameOpts: opts,
        gameId: 'retail-house', timestamp: 1765670400000, localPlayerName: 'Human' });
    active.add(game);
    game.start();
    const ai = game.getCombatants().find(p => p.isAi)!;
    return { game, ai };
}


async function scene(yardY = 96) {
    const { game, ai } = await setup();
    const hp = game.houseProduction!;
    const tile = (x: number, y: number) => game.map.tiles.getByMapCoords(x, y)!;
    for (let x = 40; x <= 62; x++) for (let y = 86; y <= 106; y++)
        if (tile(x, y)) Object.assign(tile(x, y), { z: 0, rampType: 0 });
    const yard = { name: 'NACNST', rx: 51, ry: yardY, placed: true };
    hp.baseSpawnCells.set(ai, tile(51, yardY));
    const build = (name: string, x: number, y: number) =>
        game.getConstructionWorker(ai).placeAt(name, tile(x,y), true)[0];
    build(yard.name, yard.rx, yard.ry);
    const draws: number[][] = [];
    const random = game.generateRandomInt.bind(game);
    game.generateRandomInt = (l,h) => {
        if (draws.length > 500) throw new Error('unexpected random loop');
        draws.push([l,h]);
        return random(l,h);
    };
    return { game, ai, hp, yard, build, tile, draws };
}
test('AC-6 empty choices run the unit chooser and fall through without a yard', async () => {
    const {game, ai} = await setup();
    const hp = game.houseProduction!;
    for (const mode of [0,1,2]) {
        hp.state(ai).mode = mode;
        const calls: string[] = [];
        hp['autoBuild'] = (_,open) => {
            calls.push('B');
            open.set(ObjectType.Building, game.rules.getBuilding('NAPOWR'));
        };
        hp['chooseType'] = (_,kind) => {
            calls.push(kind === ObjectType.Vehicle ? 'V' : kind === ObjectType.Infantry ? 'I' : 'A');
            return undefined;
        };
        hp.chooseFor(ai);
        expect(calls.join('')).toBe(mode === 2 ? 'VIAB' : 'BVIA');
    }
});

test('AC-6 exit table and conditional scenario draw', async () => {
    const { game, ai, hp, build, draws } = await scene();
    const state = hp.state(ai);
    for (const mode of [0,1,2]) for (const credits of [999,1000]) for (const building of [true,false]) {
        state.mode = mode;
        ai.credits = credits;
        hp.exitAttempt(ai, building);
        expect(state.mode).toBe(credits >= 1000 ? 0 : building ? 2 : 1);
    }
    ai.credits = 999;
    build('NAHAND',42,90);
    state.mode = 2;
    draws.length = 0;
    hp.exitAttempt(ai,false);
    expect(draws.length).toBe(0);
    build('NAWEAP',47,90);
    const power = ai.powerTrait!;
    Object.defineProperty(power,'power',{value: -1, configurable: true});
    state.mode = 2;
    draws.length = 0;
    hp.exitAttempt(ai,false);
    expect(draws.length).toBe(0);
    Object.defineProperty(power,'power',{value: power.drain});
    for (const roll of [0,1]) for (const building of [false,true]) {
        state.mode = 2;
        game.generateRandomInt = (lo,hi) => { draws.push([lo,hi]); return roll; };
        hp.exitAttempt(ai,building);
        expect(draws.splice(0)).toEqual([[0,1]]);
        expect(state.mode).toBe(building || roll ? 2 : 1);
    }
});

test('AC-6 a yard cannot block unit choices when the building lacks prerequisites', async () => {
    const {game,ai,hp} = await scene();
    hp.state(ai).mode = 1;
    hp['choices'].set(ai,new Map([[ObjectType.Building,game.rules.getBuilding('NAWEAP') as TechnoRules]]));
    const calls: ObjectType[] = [];
    hp['chooseType'] = (_,kind) => { calls.push(kind); return undefined; };
    hp.chooseFor(ai);
    expect(calls.includes(ObjectType.Infantry)).toBe(true);
});

test('AC-6 production pass, including a missing factory and a miner', async () => {
    const {game,ai,hp,build} = await scene();
    build('NAWEAP',42,90);
    build('NAREFN',56,90);
    for (const [mode,name,expected] of [
        [0,'HTNK','BIA'],[1,'HTNK','B'],[2,'HTNK','IA'],[2,'HARV',''],[2,'SUB','IAB'],[2,'MTNK','IAB'],
    ] as const) {
        const calls: string[] = [];
        hp.state(ai).mode = mode;
        const type = game.rules.getObject(name,ObjectType.Vehicle) as TechnoRules;
        hp['choices'].set(ai,new Map([[ObjectType.Vehicle,type]]));
        hp['autoBuild'] = (_,open) => { calls.push('B'); open.set(ObjectType.Building,game.rules.getBuilding('NAPOWR') as TechnoRules); };
        hp['chooseType'] = (_,kind) => { calls.push(kind === ObjectType.Infantry ? 'I' : 'A'); return undefined; };
        hp.chooseFor(ai);
        expect(calls.join('')).toBe(expected);
    }
});

for (const [age,barracks,sale] of [[900,false,true],[899,false,false],[900,true,false]] as const)
test('AC-7 last attack '+age+' barracks '+barracks, async () => {
    const {game,ai} = await setup();
    const hp = game.houseProduction!;
    const b = game.getConstructionWorker(ai).placeAt(barracks?'NAHAND':'NAPOWR',game.map.tiles.getByMapCoords(51,96)!,true)[0];
    let hunts = 0;
    game.allToHunt = () => { hunts++; };
    hp.lastAttack.set(ai,game.currentTick-age);
    hp.aiStep(ai);
    expect(b.buildStatus === BuildStatus.BuildDown).toBe(sale);
    expect(hunts).toBe(+sale);
});

test('script 30 orders a recurring sale even with a factory under attack',async () => {
    const {game,ai,hp} = await scene();
    const team = {game,owner:ai,cursor:0,stepCompleted:false,type:{script:{lines:[{action:30,argument:0}]}}};
    Team.prototype['step'].call(team as unknown as Team);
    expect(team.stepCompleted).toBe(true);
    expect(hp.state(ai).aiMode).toBe(4);
    let hunts = 0;
    game.allToHunt = () => { hunts++; };
    hp.aiStep(ai);
    hp.aiStep(ai);
    expect(hunts).toBe(2);
    expect([...ai.buildings].every(b=>(b as unknown as Building).buildStatus === BuildStatus.BuildDown)).toBe(true);
});

test('AC-8 a foreign MCV alone cannot replace the country BaseUnit', async () => {
    const {game,ai} = await setup();
    const hp = game.houseProduction!;
    expect(hp.economy(ai).base).toBe(true);
    const mcv = ai.getOwnedObjectsByType(ObjectType.Vehicle)[0];
    const foreign = game.createObject(ObjectType.Vehicle,'AMCV');
    game.changeObjectOwner(foreign,ai);
    game.spawnObject(foreign,game.map.tiles.getByMapCoords(46,94)!);
    game.changeObjectOwner(mcv,game.getCombatants().find(p => !p.isAi)!);
    expect(hp.economy(ai).base).toBe(false);
});

test('AC-8 economy thresholds and NeedsMoney balance',async () => {
    const {game,ai,hp} = await scene();
    const e = hp.economy(ai);
    const r = e.refinery!, h = e.harvester!, f = e.weapons!;
    expect([r.name,h.name,f.name]).toEqual(['NAREFN','HARV','NAWEAP']);
    const cost = (t: TechnoRules) => game.sellTrait.computePurchaseValue(t,ai);
    for (const [changes,threshold] of [
        [{dest:true,gather:true},0], [{refinery:undefined,war:true},cost(h)],
        [{refinery:undefined},cost(h)+cost(f)], [{harvester:undefined},cost(r)],
        [{dest:true,war:true},cost(h)], [{dest:true},cost(r)], [{},cost(r)+1],
    ] as const) {
        const row = {...e,...changes};
        ai.credits = threshold;
        expect(hp.fine(ai,row)).toBe(true);
        if (threshold) {
            ai.credits--;
            expect(hp.fine(ai,row)).toBe(false);
        }
    }
    ai.credits = cost(r)+1;
    expect(hp.fine(ai,{...e,weapons:undefined})).toBe(false);
    ai.credits = cost(r);
    expect(hp.needsMoney(ai,e)).toBe(false);
    hp['choices'].set(ai,new Map([[ObjectType.Building,r]]));
    expect(hp.needsMoney(ai,e)).toBe(true);
    hp['items'].set([...ai.buildings][0] as unknown as Building,{rules:r,balance:100} as any);
    ai.credits = 100;
    expect(hp.needsMoney(ai,e)).toBe(false);
    ai.credits--;
    expect(hp.needsMoney(ai,e)).toBe(true);
});

test('AC-8 a producing ResourceGatherer covers the unpaid balance', async () => {
    const {ai,hp} = await scene();
    const e = {...hp.economy(ai), dest:true};
    const h = e.harvester!;
    hp['choices'].set(ai, new Map([[ObjectType.Vehicle,h]]));
    ai.credits = 100;
    expect(hp.needsMoney(ai,e)).toBe(true);
    hp['items'].set([...ai.buildings][0] as unknown as Building, {
        rules: {type:ObjectType.Vehicle, resourceGatherer:true, harvester:false}, balance:100,
    } as any);
    expect(hp.needsMoney(ai,e)).toBe(false);
    ai.credits--;
    expect(hp.needsMoney(ai,e)).toBe(true);
});

test('AC-8 Yuri recovery uses the slave miner and the global construction scan',async () => {
    const {game,ai} = await setup(false,false,true);
    const hp = game.houseProduction!;
    const e = hp.economy(ai);
    expect(e.harvester?.name).toBeUndefined();
    expect(e.refinery?.name).toBe('YAREFN');
    ai.credits = game.sellTrait.computePurchaseValue(e.refinery!,ai);
    expect(hp.fine(ai,e)).toBe(true);
    ai.credits--;
    expect(hp.fine(ai,e)).toBe(false);
    expect(hp.fine(ai,{...e,gather:true})).toBe(true);
    const human = game.getCombatants().find(p=>!p.isAi)!;
    const at = (x:number) => game.map.tiles.getByMapCoords(x,96)!;
    const foreign = game.getConstructionWorker(human).placeAt('GAREFN',at(51),true)[0];
    const own = game.getConstructionWorker(ai).placeAt('YAPOWR',at(46),true)[0];
    // Exclude the map's civilian buildings from this two-entry array.
    const world = game.getWorld();
    const all = world.getAllObjects;
    world.getAllObjects = () => [own,foreign];
    expect(hp.needsMoney(ai,{...e,dest:true})).toBe(true);
    world.getAllObjects = () => [foreign,own];
    expect(hp.needsMoney(ai,{...e,dest:true})).toBe(false);
    world.getAllObjects = all;
    foreign.setBuildStatus(BuildStatus.Ready,game);
    expect(hp.needsMoney(ai,{...e,dest:true})).toBe(true);
});

for (const target of ['miner','refinery','hunt']) test('AC-8 reverse sale '+target, async () => {
    const {game,ai,hp,build,yard} = await scene();
    const list = [yard,...[42,46,50].map(rx=>({name:'NAPOWR',rx,ry:88,placed:true})),{name:'NAHAND',rx:55,ry:90}];
    const plants = list.slice(1,4).map(n=>build(n.name,n.rx,n.ry));
    hp.nodes.set(ai,list);
    const e = hp.economy(ai);
    const miner = target === 'miner';
    const type = miner ? e.harvester! : e.refinery!;
    ai.credits = game.sellTrait.computePurchaseValue(type,ai)-plants[0].purchaseValue;
    let hunts = 0;
    game.allToHunt = () => { hunts++; };
    if (target === 'hunt') hp.nodes.set(ai,[]);
    hp.raiseMoney(ai,{...e,dest:miner,war:miner});
    expect(hunts).toBe(+(target === 'hunt'));
    if (target !== 'hunt') {
        expect(plants.map(p=>p.buildStatus === BuildStatus.BuildDown)).toEqual([false,true,true]);
        expect(hp.state(ai).mode).toBe(miner?2:1);
        expect(hp.choice(ai,type.type)?.name).toBe(type.name);
    }
});

test('repair reserve and one start per house period',async () => {
    const {game,ai,hp,build,draws} = await scene();
    const pair = [42,46].map(x=>build('NAPOWR',x,88));
    for (const b of pair) { b.setBuildStatus(BuildStatus.Ready,game); b.healthTrait.setHitPoints(10); }
    const count = () => pair.filter(b=>!b.traits.get(AutoRepairTrait).isDisabled()).length;
    draws.length = 0;
    game.rules.difficulty[ai.difficultyIndex].repairDelay = 0.02;
    ai.credits = game.rules.ai.creditReserve-1;
    hp.repair(ai);
    expect(count()).toBe(0);

    ai.credits++;
    hp.repair(ai);
    hp.repair(ai);
    expect(count()).toBe(1);
    expect(draws).toEqual([[4,36]]);
    Object.assign(game,{currentTick:hp.state(ai).repairUntil});
    hp.repair(ai);
    expect(count()).toBe(1);
    Object.assign(game,{currentTick:hp.state(ai).repairUntil+1});
    hp.repair(ai);
    expect(count()).toBe(2);
});

for (const [difficulty,delay] of [15,25,100].entries()) test('Guard deployment '+delay,async () => {
    const {game,ai,hp,tile} = await scene();
    Object.assign(ai,{difficultyIndex:difficulty});
    const u = game.createObject(ObjectType.Infantry,'E1');
    game.changeObjectOwner(u,ai);
    game.spawnObject(u,tile(46,94));
    const start = game.currentTick;
    game.generateRandomInt = (lo,hi) => {
        expect([lo,hi]).toEqual([0,2]);
        return difficulty;
    };
    const period = 27 + difficulty;
    const pass = (age:number) => {
        Object.assign(game,{currentTick:start+age});
        hp.deployGuards(ai);
    };
    const due = period * Math.ceil((delay+1)/period);
    for (let age=0; age<due; age++) {
        pass(age);
        expect(u.deployerTrait.isDeployed()).toBe(false);
    }
    u.team = {};
    pass(due);
    hp.deployGuards(ai);
    expect(u.deployerTrait.isDeployed()).toBe(false);
    u.team = undefined;
    u.guardArea = {tile:tile(47,94)};
    pass(due+period);
    expect(u.deployerTrait.isDeployed()).toBe(false);
    u.guardArea = {tile:u.tile};
    const original = u.rules;
    for (const flags of [{deployFire:false},{deployer:false},{undeployDelay:0},{immuneToRadiation:true}]) {
        Object.assign(original, flags);
        hp.deployGuards(ai);
        expect(u.deployerTrait.isDeployed()).toBe(false);
        Object.assign(original, {deployFire:true,deployer:true,undeployDelay:-1,immuneToRadiation:false});
    }
    hp.deployGuards(ai);
    for (let age=1; age<due; age++) {
        pass(due+period+age);
        expect(u.deployerTrait.isDeployed()).toBe(false);
    }
    pass(2*due+period);
    expect(u.deployerTrait.isDeployed()).toBe(true);
    hp.deployGuards(ai);
    expect(u.deployerTrait.isDeployed()).toBe(true);
});

test('AC-18 a real cancelled walk is on Guard at once and deploys where it ends', async () => {
    const {game,ai,hp,tile} = await scene();
    Object.assign(ai,{difficultyIndex:0});
    const u = game.createObject(ObjectType.Infantry,'E1');
    game.changeObjectOwner(u,ai);
    game.spawnObject(u,tile(46,94));
    const orders = u.unitOrderTrait;
    orders.addTask(new MoveTask(game,tile(46,100),false));
    const step = () => {
        Object.assign(game,{currentTick:game.currentTick+1});
        u.update(game);
        hp.deployGuards(ai);
    };
    for (let i=0; i<10; i++) step();
    expect(u.isMoving).toBe(true);
    expect(hp.state(ai).guards.has(u.id)).toBe(false);
    orders.cancelAllTasks();
    hp.deployGuards(ai);
    const guard = hp.state(ai).guards.get(u.id)!;
    expect(guard.since).toBe(game.currentTick);
    guard.since -= 100;
    guard.next = game.currentTick+1;
    step();
    expect([u.isMoving,guard.stopping,u.deployerTrait.isDeployed()]).toEqual([true,true,false]);
    let ticks = 0;
    while (!u.deployerTrait.isDeployed() && ticks++ < 60) step();
    expect(u.deployerTrait.isDeployed()).toBe(true);
    expect(u.isMoving).toBe(false);
    expect(ticks).toBeLessThan(27);
});

for (const teams of [false, true]) test('computer teams at tick zero survive deployment and defeat, team D ' + teams, async () => {
    const {game, ai} = await setup(true, teams);
    const other = game.getCombatants().find(p => p.isAi && p !== ai)!;
    const human = game.getCombatants().find(p => !p.isAi)!;
    expect(game.currentTick).toBe(0);
    expect(game.alliances.areAllied(ai, other)).toBe(teams);
    while (!ai.buildings.size && game.currentTick < 106) game.update();
    expect([...ai.buildings].some(b => b.rules.constructionYard)).toBe(true);
    expect(game.alliances.areAllied(ai, other)).toBe(teams);
    human.hasOwnedObject = () => false;
    game.updateDefeatedPlayers([human]);
    expect(human.defeated).toBe(true);
    expect(game.alliances.areAllied(ai, other)).toBe(teams);
});

test('defeating a max-IQ computer leaves the other two unteamed computers hostile', async () => {
    const {game, ai} = await setup(true, false, false, true);
    const [other, defeated] = game.getCombatants().filter(p => p.isAi && p !== ai);
    defeated.iq = game.rules.iq.maxIqLevels;
    defeated.hasOwnedObject = () => false;
    game.updateDefeatedPlayers([defeated]);
    expect(defeated.defeated).toBe(true);
    expect(game.alliances.areAllied(ai, other)).toBe(false);
});

test('defeat check follows triggers and precedes the house AI step', async () => {
    const {game, ai} = await setup();
    const order: string[] = [];
    Object.assign(game, {currentTick: 1});
    game.aiTriggers!.update = house => { if (house === ai) order.push('trigger'); };
    game.updateDefeatedPlayers = players => { if (players.includes(ai)) order.push('defeat'); };
    game.houseProduction!.aiStep = house => { if (house === ai) order.push('AI'); };
    game.houseProduction!.chooseFor = house => { if (house === ai) order.push('choose'); };
    game.update();
    expect(order).toEqual(['trigger','defeat','AI','choose']);
});

test('AIMode retains an existing attack at exactly 900 and leaves it at 901', async () => {
    const {game, ai, hp} = await scene();
    for (const [age, credits, mode] of [[899,10000,3],[900,10000,3],[901,10000,0],[902,24,1],[903,25,0]]) {
        hp.lastAttack.set(ai,game.currentTick-age);
        ai.credits = credits;
        hp.aiStep(ai);
        expect(hp.state(ai).aiMode).toBe(mode);
    }
});

async function run(limit:number,reload=false) {
    let {game,ai} = await setup();
    const hashes:number[] = [];
    const log = console.log;
    const seen = new Set<number>();
    const teams = new WeakSet<object>();
    const human = game.getCombatants().find(p=>!p.isAi)!;
    const initial = human.getOwnedObjects();
    let loss = 0, defeat = 0;
    try {
        console.log = () => {};
        expect(game.houseProduction!.debugState().houses.some(h=>h.economy !== undefined)).toBe(true);
        for (let i=1;i<=limit;i++) {
            game.update();
            if (limit>6000) {
                for (const b of ai.buildings as unknown as Set<Building>) if (!seen.has(b.id)) {
                    seen.add(b.id);
                    log('MATCH',i,b.name,b.tile.rx+','+b.tile.ry);
                }
                for (const t of game.teams) if (!teams.has(t)) {
                    teams.add(t);
                    log('MATCH',i,'team',t.type.name,t.type.id);
                }
                if (!loss && initial.some(o=>!human.getOwnedObjects(true).includes(o))) loss = i;
                if (!defeat && human.defeated) defeat = i;
                if (!(i%2000)) log('MATCH',i,'credits',ai.credits);
            }
            if (i<=6000 && !(i%200)) hashes.push(game.getHash());
            if (reload && i===3000) {
                const data = encode(game);
                game.dispose();
                active.delete(game);
                ({game,ai} = await setup());
                restore(game,data);
                expect(game.getHash()).toBe(hashes.at(-1)!);
            }
        }
        if (limit>6000) {
            log('MATCH loss',loss,'defeat',defeat);
            expect(seen.size).toBeGreaterThan(5);
        }
        return hashes;
    } finally {
        console.log = log;
        game.dispose();
        active.delete(game);
    }
}

test.skipIf(process.env.RETAIL_AI_LONG !== '1')('Brutal xeb5 24000 ticks', async () => {
    await run(24000);
}, 300000);

test('Brutal xeb5 economy, deterministic replay and restore',async () => {
    const first = await run(6000);
    expect(await run(6000)).toEqual(first);
    expect(await run(6000,true)).toEqual(first);
}, 300000);

test('GameFactory.create takes the logger directly after skipStalemate', () => {
    expect(GameFactory.create.length).toBe(16);
});

for (const name of ['GAYARD','NAPOWR']) test('refused construction '+name, async () => {
    const {game,ai,hp,yard,build} = await scene();
    build('NAPOWR',42,88);
    const factory = [...ai.buildings].find(b => b.name === yard.name) as unknown as Building;
    const nodes = [yard,{name,rx:0,ry:0},{name:'NAHAND',rx:0,ry:0}];
    hp.nodes.set(ai,nodes);
    const item = new HouseFactory(game.rules.getBuilding(name) as TechnoRules,0,1,0);
    item.stage = 54;
    hp['items'].set(factory,item);
    if (name === 'NAPOWR') game.getConstructionWorker(ai).canPlaceAt = () => false;
    hp.updateBuilding(factory);
    expect(hp.item(factory) === undefined).toBe(true);
    expect(hp.state(ai).navalAllowed).toBe(name !== 'GAYARD');
    const open = new Map();
    hp['autoBuild'](ai,open);
    expect(open.get(ObjectType.Building)?.name).toBe(name === 'GAYARD' ? 'NAHAND' : name);
    if (name === 'GAYARD') {
        const hash = game.getHash();
        const snapshot = encode(game);
        hp.state(ai).navalAllowed = true;
        expect(game.getHash()).not.toBe(hash);
        const fresh = await setup();
        restore(fresh.game,snapshot);
        expect(fresh.game.houseProduction!.state(fresh.ai).navalAllowed).toBe(false);
    }
});

test('rubble releases the owner spacing marks', async () => {
    const {game,ai,hp,build} = await scene();
    const marks = hp['edges'].get(ai)!.marks;
    const count = marks.size;
    const lab = build('YACOMD',42,88);
    expect(lab.rules.leaveRubble).toBe(true);
    expect(marks.size).toBeGreaterThan(count);
    game.destroyObject(lab,undefined,true);
    expect(marks.size).toBe(count);
});

test('a second rescue during BuildDown counts the pending sale', async () => {
    const {game,ai,hp,yard,build} = await scene();
    const nodes = [42,46,50].map(rx => ({name:'NAPOWR',rx,ry:88,placed:true}));
    const plants = nodes.map(n => build(n.name,n.rx,n.ry));
    hp.nodes.set(ai,[yard,...nodes]);
    const e = {...hp.economy(ai),dest:true,war:true};
    ai.credits = game.sellTrait.computePurchaseValue(e.harvester!,ai)-plants[0].purchaseValue+1;
    hp.economy = () => e;
    expect(hp.needsMoney(ai,e)).toBe(true);
    hp.aiStep(ai);
    expect(plants.filter(p => p.buildStatus === BuildStatus.BuildDown).length).toBe(1);
    hp.aiStep(ai);
    expect(plants.filter(p => p.buildStatus === BuildStatus.BuildDown).length).toBe(1);
});
