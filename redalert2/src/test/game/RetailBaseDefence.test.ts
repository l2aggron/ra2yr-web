import '@/game/gameobject/trait/HarvesterTrait';
import type { Building } from '@/game/gameobject/Building';
import { test, expect } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';

import { encode, restore } from '@/game/snapshot';
import * as nodes from '@/game/house/baseNodes';

import type { BaseNode } from '@/game/MapHouses';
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

async function setup() {
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), MAP_NAME);
    const game = await createHeadlessGame({ mapFile, gameOpts: skirmishOpts(),
        gameId: 'retail-house', timestamp: 1765670400000, localPlayerName: 'Human' });
    game.start();
    const ai = game.getCombatants().find(p => p.isAi)!;
    return { game, ai };
}
const placeholder = (): BaseNode => ({ name: '-1', pseudo: -1, rx: 0, ry: 0 });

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
    game.generateRandomInt = (l,h) => {
        draws.push([l,h]);
        return l < 0 ? 0 : l;
    };
    return { game, ai, hp, yard, build, tile, draws };
}

for (const [label, category] of [['air',0],['armour',1],['infantry',2],['none',2]] as const) {
    test('AC-5 weakest quadrant and enemy ' + label, async () => {
        const { game, ai, hp, build, draws } = await scene();
        const names = ['NAFLAK','TESLA','NALASR','NABNKR'];
        const types = names.map(n => game.rules.getBuilding(n) as TechnoRules);
        types.forEach((t,i) => Object.assign(t, { prerequisite: [], techLevel: 1,
            antiAirValue: i === 0 ? 10 : 0, antiArmorValue: i === 1 ? 20 : 0,
            antiInfantryValue: i === 2 ? 30 : i === 3 ? 40 : 0 }));
        // Leave just the south quadrant empty.
        build('NAFLAK',51,90);
        build('TESLA',58,96);
        build('NALASR',45,96);
        ai.enemyHouse = label === 'none' ? undefined : game.getCombatants().find(p => p !== ai);
        if (ai.enemyHouse) {
            const mix = [100,200,300];
            mix[category] += 3000;
            hp.forces.set(ai.enemyHouse, mix);
        }
        const node = placeholder();
        nodes.chooseNode(game,ai,[node],node);
        const expected = [[0,99]];
        if (ai.enemyHouse) for (const v of hp.forces.get(ai.enemyHouse)!) {
            const f = Math.trunc((3000+v)*Math.fround(.01)*5);
            expected.push([-f,f]);
        }
        if (category === 2) expected.push([1,70]);
        expect(draws).toEqual(expected);
        expect(node.name).toBe(names[category === 2 ? 3 : category]);
        expect(node.ry).toBeGreaterThan(100);
        game.dispose();
    });
}

test('AC-5 coverage precedes angular distance', async () => {
    const { game, ai, build, hp, tile } = await scene(90);
    const t = game.rules.getBuilding('NALASR') as TechnoRules;
    Object.assign(t, { prerequisite: [], antiInfantryValue: 100 });
    game.rules.ai.baseDefenses[1] = ['NALASR'];
    build('NALASR',50,92);
    const edge = hp.edges.get(ai)!;
    edge.cells = new Set([tile(51,94),tile(54,94)]);
    const n = placeholder();
    nodes.chooseNode(game,ai,[n],n);
    expect([n.rx,n.ry]).toEqual([55,95]);
    game.dispose();
});

test('4x4 ring, no second ring, no absent yard, line fill and spacer', async () => {
    const { game, ai, yard, hp, tile, draws } = await scene(90);
    const n = placeholder();
    const list: BaseNode[] = [yard,n];
    hp.nodes.set(ai,list);
    nodes.chooseNode(game,ai,list,n);
    const ring = list.slice(1);
    expect(ring.map(w => [w.rx-50,w.ry-89])).toEqual([
        [5,5],[0,5],[5,0],[0,0],[5,4],[0,4],[5,3],[0,3],[5,2],[0,2],[5,1],[0,1],
        [4,5],[4,0],[3,5],[3,0],[2,5],[2,0],[1,5],[1,0],
    ]);
    expect(draws).toEqual([[0,99]]);
    const rules = game.rules.getBuilding('NAWALL');
    for (const w of ring.slice(0,2)) {
        expect(nodes.placeNode(game,ai,{rules} as any,list,w,undefined)).toBe('placed');
    }
    expect(ring.filter(w => hp.isNodeBuilt(ai,w)).length).toBe(6);
    expect(hp.edges.get(ai)!.marks.has(tile(52,95))).toBe(true);
    for (const prefix of [list,[{ ...yard, rx: 41 }]]) {
        const more = placeholder();
        const copy = [...prefix, more];
        nodes.chooseNode(game,ai,copy,more);
        expect(copy.filter(w => w.name === 'NAWALL').length).toBe(prefix.length-1);
    }
    game.dispose();
});

for (const reason of ['candidate','site']) test('delete when no ' + reason, async () => {
    const { game, ai, hp, draws } = await scene();
    if (reason === 'candidate') game.rules.ai.baseDefenses[1] = [];
    else {
        hp.edges.get(ai)!.cells.clear();
        (game.rules.getBuilding('NALASR') as TechnoRules).prerequisite = [];
    }
    const node = placeholder();
    const list = [node];
    nodes.chooseNode(game,ai,list,node);
    expect(draws[0]).toEqual([0,99]);
    expect(list.length).toBe(0);
    game.dispose();
});

test('WallTower keeps its type and gives its following placeholder the same cell', async () => {
    const { game, ai, draws } = await scene();
    game.rules.general.wallTower = 'NAWALL';
    game.rules.ai.baseDefenses[1] = ['NALASR'];
    Object.assign(game.rules.getBuilding('NALASR'), { prerequisite: [], antiInfantryValue: 10 });
    const tower = { name: 'NAWALL', rx: 0, ry: 0 };
    const child = placeholder();
    nodes.chooseNode(game,ai,[tower,child],tower);
    expect([tower.name,child.name]).toEqual(['NAWALL','NALASR']);
    expect(tower.rx).toBeGreaterThan(0);
    expect([child.rx,child.ry]).toEqual([tower.rx,tower.ry]);
    expect(draws).toEqual([[0,99]]);
    game.dispose();
});

test('a bunker keeps its tank in the force until destruction', async () => {
    const { game, ai, hp, tile } = await scene();
    const tank = game.createObject(ObjectType.Vehicle, 'HTNK');
    game.changeObjectOwner(tank,ai);
    const before = hp.forces.get(ai)?.[1] ?? 0;
    game.spawnObject(tank,tile(46,94));
    game.limboObject(tank,{ keepRendered: true, inTankBunker: true });
    expect(hp.forces.get(ai)![1]).toBeGreaterThan(before);
    game.destroyObject(tank);
    expect(hp.forces.get(ai)![1]).toBe(before);
    game.dispose();
});

test('actual cost on gain, transfer, limbo and loss', async () => {
    const { game, ai, hp, tile } = await scene();
    const human = game.getCombatants().find(p => p !== ai)!;
    const unit = game.createObject(ObjectType.Vehicle, 'HTNK');
    game.changeObjectOwner(unit,ai);
    const amount = game.sellTrait.computePurchaseValue(unit.rules,ai);
    const before = hp.forces.get(ai)?.[1] ?? 0;
    game.spawnObject(unit,tile(46,94));
    expect(hp.forces.get(ai)?.[1]).toBe(before + amount);
    game.changeObjectOwner(unit,human);
    expect(hp.forces.get(ai)?.[1]).toBe(before);
    const total = hp.forces.get(human)![1];
    const price = game.sellTrait.computePurchaseValue(unit.rules,human);
    game.limboObject(unit,{});
    expect(hp.forces.get(human)?.[1]).toBe(total - price);
    game.unlimboObject(unit,tile(46,94));
    expect(hp.forces.get(human)?.[1]).toBe(total);
    game.unspawnObject(unit);
    expect(hp.forces.get(human)?.[1]).toBe(total - price);
    game.dispose();
});

test('Brutal xeb5 12000 ticks, repeated and restored', async () => {
    async function run(reload: boolean) {
        let { game, ai } = await setup();
        const hashes: number[] = [];
        const seen = new Map<number,string>();
        const log = console.log;
        try {
            console.log = () => {};
            for (let i = 1; i <= 12000; i++) {
                game.update();
                for (const obj of ai.buildings) {
                    const b = obj as unknown as Building;
                    if (!seen.has(b.id)) seen.set(b.id, i+' '+b.name+' '+b.tile.rx+','+b.tile.ry);
                }
                if (!(i%200)) hashes.push(game.getHash());
                if (reload && i === 6000) {
                    const data = encode(game);
                    game.dispose();
                    ({ game, ai } = await setup());
                    restore(game,data);
                    expect(game.getHash()).toBe(hashes.at(-1)!);
                }
            }
            const buildings = [...ai.buildings] as unknown as Building[];
            if (!reload) log([...seen.values()].join(' | '), 'walls', buildings.filter(b => b.rules.wall).length);
            expect(buildings.some(b => b.name === 'NAWEAP')).toBe(true);
            expect(buildings.filter(b => b.rules.isBaseDefense).length).toBeGreaterThanOrEqual(3);
            return hashes;
        } finally {
            console.log = log;
            game.dispose();
        }
    }
    const first = await run(false);
    expect(await run(false)).toEqual(first);
    expect(await run(true)).toEqual(first);
}, 290000);
