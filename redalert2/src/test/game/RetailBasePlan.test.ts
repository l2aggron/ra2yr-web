import '@/game/gameobject/trait/HarvesterTrait';
import type { Building } from '@/game/gameobject/Building';
import { test, expect } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { Rules } from '@/game/rules/Rules';
import { Engine } from '@/engine/Engine';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';

import { removeFoundation } from '@/game/house/baseEdge';
import { encode, restore } from '@/game/snapshot';
import * as plan from '@/game/house/basePlan';
import * as site from '@/game/house/baseSite';
import * as nodes from '@/game/house/baseNodes';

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
const allied = 'GACNST GAPOWR GAPILE GAREFN GAWEAP GAYARD GAAIRC GATECH GAROBO GACSPH GAWEAT GAGAP GAOREP';
const orders = {
    Americans: allied.replace('GAAIRC', 'AMRADR'),
    British: allied,
    French: allied.replace('GATECH', 'GATECH GTGCAN'),
    Russians: 'NACNST NAPOWR NAHAND NAREFN NAWEAP NARADR NAYARD NATECH NAIRON NAMISL NAINDP',
    YuriCountry: 'YACNST YAPOWR YABRCK YAREFN YAWEAP NAPSIS YAYARD YATECH YAPSYT YAGRND NACLON YAGNTC YAPPET',
};
for (const [country, order] of Object.entries(orders)) test(country + ' plan and draws', async () => {
    await loadHeadlessEngine(locateGameRes().dir!);
    const stock = { rules: new Rules(Engine.rules!), gameOpts: { superWeapons: true } } as Parameters<typeof plan.generatePlan>[0];
    for (const d of [0, 1, 2]) {
        const house = { country: stock.rules.getCountry(country), difficultyIndex: d, production: { maxTechLevel: 10 } };
        const expected = order.split(' ');
        const draws: number[][] = [];
        const result = plan.generatePlan(stock, house as any, (lo, hi) => {
            draws.push([lo, hi]);
            return draws.length === 1 ? hi : lo;
        });
        const extras = (country === 'YuriCountry' ? 3 : 2) - d;
        const defenses = [25, country === 'Russians' || country === 'YuriCountry' ? 22 : 20, 6][d];
        expect(draws).toEqual(Array.from({ length: extras + defenses }, (_, i) => [3, expected.length + i - 1]));
        expected.push(extras ? expected[3] : '-1');
        expected.splice(4, 0, ...Array(defenses - Number(!extras)).fill('-1'), ...Array(Math.max(0, extras - 1)).fill(expected[3]));
        expect(result.map(n => n.name)).toEqual(expected);
    }
}, 120000);

test('edge order, overlap removal and observed GAPOWR offset', async () => {
    const { game, ai } = await setup();
    const hp = game.houseProduction!;
    const tile = (x: number, y: number) => game.map.tiles.getByMapCoords(x, y)!;
    for (let x = 40; x <= 62; x++) for (let y = 86; y <= 106; y++)
        if (tile(x, y)) Object.assign(tile(x, y), { z: 0, rampType: 0 });
    const building = (name: string, x: number) => ({ name, owner: ai, rules: game.rules.getBuilding(name),
        art: game.art.getObject(name, ObjectType.Building), tile: tile(x, 96) } as any);
    const yard = building('GACNST', 51);
    const plant = building('GAPOWR', 55);
    hp.baseSpawnCells.set(ai, yard.tile);
    hp.trackBuilding(yard, true);
    const edge = hp.edges.get(ai)!;
    const cells = () => [...edge.cells].map(t => [t.rx, t.ry]);
    const ring = [];
    for (let x = 50; x <= 55; x++) for (let y = 95; y <= 100; y++)
        if (x === 50 || x === 55 || y === 95 || y === 100) ring.push([x, y]);
    expect(cells()).toEqual(ring);
    const flat = Object.create(game);
    flat.map = { ...game.map, tiles: game.map.tiles, isWithinBounds: () => true, getGroundObjectsOnTile: () => [] };
    flat.getConstructionWorker = () => ({ canPlaceAt: () => true });
    const siteTile = site.findSite(flat, ai, plant.rules);
    expect([siteTile?.rx, siteTile?.ry]).toEqual([47, 94]);
    hp.trackBuilding(plant, true);
    expect(cells()).toEqual([...ring.filter(([x,y]) => x !== 55 || y === 95 || y >= 98),
        [56,95],[56,98],[57,95],[57,96],[57,97],[57,98]]);
    flat.map.getGroundObjectsOnTile = (t: any) => t === tile(54,96) ? [yard] : [];
    yard.isBuilding = () => true;
    removeFoundation(flat, edge, plant);
    expect(cells()).toEqual([...ring.filter(([x,y]) => x !== 55 || y === 95 || y >= 98),[55,96],[55,97]]);
    game.dispose();
}, 120000);

test('AC-4 fourth blocked attempt removes node', async () => {
    const { game, ai } = await setup();
    const mcv = ai.getOwnedObjectsByType(ObjectType.Vehicle)[0] as any;
    const node = { name: 'NAPOWR', rx: mcv.tile.rx, ry: mcv.tile.ry, attempts: 0 };
    const list = [node];
    game.houseProduction!.trackBuilding({ owner: ai, tile: mcv.tile, rules: game.rules.getBuilding('NACNST'),
        art: game.art.getObject('NACNST', ObjectType.Building) } as any, true);
    for (let i = 1; i <= 4; i++) {
        expect(nodes.placeNode(game, ai, { rules: game.rules.getBuilding(node.name) } as any, list, node, undefined)).toBe('blocked');
        expect(node.attempts).toBe(i);
        expect(list.length).toBe(i === 4 ? 0 : 1);
    }
    game.dispose();
}, 120000);

test('replacement after attack', async () => {
    const { game, ai } = await setup();
    for (const name of ['NALASR', 'NAPOWR', 'NAHAND']) {
        const node = { name, rx: 0, ry: 0, placed: true };
        expect(nodes.canReplace(game, ai, node, game.currentTick - 399)).toBe(name !== 'NAHAND');
        expect(nodes.canReplace(game, ai, node, game.currentTick - 400)).toBe(true);
    }
    game.dispose();
}, 120000);

test('Brutal builds a deterministic base in 6000 ticks', async () => {
    async function run() {
        const { game, ai } = await setup();
        const seen = new Map<string, [string, number, number, number]>();
        const hashes: number[] = [];
        const log = console.log;
        try {
            console.log = () => {};
            for (let tick = 1; tick <= 6000; tick++) {
                game.update();
                for (const obj of ai.buildings) {
                    const b = obj as unknown as Building;
                    if (!seen.has(obj.id)) seen.set(obj.id, [b.name, tick, b.tile.rx, b.tile.ry]);
                }
                if (tick % 200 === 0) hashes.push(game.getHash());
            }
        } finally {
            console.log = log;
        }
        console.log(JSON.stringify([...seen.values()]));
        // Defence production precedes the war factory, checked in the 12000-tick match.
        expect([...ai.buildings].map(b => b.name)).toEqual(expect.arrayContaining(['NACNST','NAPOWR','NAHAND','NAREFN','NABNKR']));
        const before = game.houseProduction!.debugState();
        const snapshot = encode(game);
        game.dispose();
        const loaded = await setup();
        restore(loaded.game, snapshot);
        expect(loaded.game.houseProduction!.debugState()).toEqual(before);
        expect(loaded.game.getHash()).toBe(hashes.at(-1)!);
        loaded.game.dispose();
        return hashes;
    }
    expect(await run()).toEqual(await run());
}, 180000);
