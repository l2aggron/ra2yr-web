import { expect, spyOn, test } from 'bun:test';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { ObjectType } from '@/engine/type/ObjectType';
import { HouseFactory } from '@/game/house/HouseFactory';
import type { TechnoRules } from '@/game/rules/TechnoRules';
import { placeNode } from '@/game/house/baseNodes';
import { encode, restore } from '@/game/snapshot';

async function fresh(name: string) {
    Bun.gc(true);
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'house-base-nodes', timestamp: 1000, localPlayerName: mapFile.basic.player });
    game.start();
    return game;
}

test('3.4c AC-19..21 all01umd sells the old device and waits for the new one to die', async () => {
    const game = await fresh('all01umd.map');
    const fired = new Map<string, number>();
    const manager = game.triggers;
    const execute = manager.executeActions.bind(manager);
    const observer = spyOn(manager, 'executeActions').mockImplementation((instance: any, ...args: any[]) => {
        fired.set(instance.trigger.id, game.currentTick);
        return execute(instance, ...args);
    });
    try {
        const player = game.getPlayerByName('Americans');
        const house = game.getPlayerByName('Confederation');
        const advance = () => {
            game.update();
            if (game.currentTick % 200 === 0) Bun.gc(true);
        };
        for (let i = 0; i < 1500; i++) advance();
        // Apply the ownership change of engineer captures. The map checks ownership and power.
        for (const obj of game.world.getAllObjects()) {
            if (/^CAPOWR0[1-8]$/.test(obj.name)) game.changeObjectOwner(obj, player);
        }
        for (let i = 0; i < 3000 && !fired.has('0B8A090C'); i++) advance();
        expect(fired.has('0951879C')).toBe(true);
        expect(fired.has('0B8A090C')).toBe(true);
        for (let i = 0; i < 100; i++) advance();
        expect([...house.buildings].some((b: any) => b.name === 'YAPPET')).toBe(false);
        // A soldier who wanders over the site holds the finished device back until he leaves.
        for (let i = 0; i < 400 && ![...house.buildings].some((b: any) => b.name === 'YAPPPT'); i++) advance();
        const device = [...house.buildings].find((b: any) => b.name === 'YAPPPT');
        expect([device?.tile.rx, device?.tile.ry]).toEqual([46, 69]);
        for (let i = 100; i < 1000; i++) advance();
        expect(fired.has('0BD650AC')).toBe(true);
        expect(fired.has('0BD6117C')).toBe(false);
        expect(fired.has('089EC79C')).toBe(false);
        expect(house.buildings.has(device)).toBe(true);
        expect(fired.has('045CEF3C')).toBe(true); // Kill_ConYard
        expect([...house.buildings].some(b => b.name === 'YACNST')).toBe(false);
        game.destroyObject(device);
        for (let i = 0; i < 300; i++) {
            advance();
            expect([...house.buildings].some(b => b.name === 'YAPPPT')).toBe(false);
        }
        expect(fired.has('0BD6117C')).toBe(true);
        expect(fired.has('089EC79C')).toBe(true);
    } finally {
        observer.mockRestore();
        game.dispose();
    }
}, 240000);

test('3.4c AC-17 campaign snapshot keeps a node, open choice and paid stages', async () => {
    const name = 'all01umd.map';
    const game = await fresh(name);
    const house = game.getPlayerByName('Confederation');
    const yard = [...house.buildings].find((b: any) => b.name === 'YACNST');
    house.productionBegun = true;
    for (let i = 0; i < 25; i++) game.update();
    const hp = game.houseProduction;
    expect(hp.choice(house, ObjectType.Building)?.name).toBe('YAPPPT');
    expect(hp.item(yard)?.stage).toBeGreaterThan(0);
    // Add a wall node on the occupied yard cell so placement must refuse it.
    const nodes = hp.nodes.get(house)!;
    const wall = { name: 'GAWALL', rx: yard.tile.rx, ry: yard.tile.ry };
    nodes.push(wall);
    const rules = game.rules.getObject(wall.name, ObjectType.Building);
    expect(placeNode(game, house, new HouseFactory(rules as TechnoRules, 0, 54, 0), nodes, wall, undefined)).toBe('refused');
    expect(nodes.map(n => n.name)).toEqual(['YAPPPT']);
    nodes[0].rx = 0;
    const before = hp.debugState();
    const snapshot = encode(game);
    game.dispose();
    const loaded = await fresh(name);
    const restoredHouse = loaded.getPlayerByName('Confederation');
    loaded.houseProduction.nodes.get(restoredHouse)!.push(wall);
    restore(loaded, snapshot);
    const restoredNodes = loaded.houseProduction.nodes.get(loaded.getPlayerByName('Confederation'))!;
    expect(restoredNodes.map(n => n.name)).toEqual(['YAPPPT']);
    expect(loaded.houseProduction.debugState()).toEqual(before);
    loaded.dispose();
}, 120000);

// Counts are [nodes, unbuilt] at scenario load, before triggers or production.
const campaigns: Record<string, Record<string, number[]>> = {
    all01umd: { Confederation: [1, 1] },
    all02umd: { YuriCountry: [21, 0] },
    all03umd: { Americans: [1, 1] },
    all04dmd: { YuriCountry: [9, 0] },
    all05umd: { 'BadGuy1 House': [12, 0], 'BadGuy2 House': [4, 0] },
    all06umd: {},
    all07smd: { YuriCountry: [13, 0], Yuri2: [5, 0], Yuri3: [13, 13] },
    sov01umd: { Confederation: [1, 1] },
    sov02smd: { 'BadGuy1 House': [32, 17], 'BadGuy2 House': [52, 52], 'BadGuy3 House': [5, 5], 'Einstein House': [6, 0] },
    sov03umd: {},
    sov04dmd: { YuriCountry: [6, 0] },
    sov05umd: {},
    sov06lmd: { YuriCountry: [7, 0] },
    sov07tmd: { 'BadGuy1 House': [36, 0], 'BadGuy2 House': [35, 0], 'BadGuy3 House': [69, 0] },
};

for (const [name, expected] of Object.entries(campaigns)) {
    test('3.4c AC-1,2,5 initial nodes ' + name, async () => {
        const game = await fresh(name + '.map');
        try {
            const hp = game.houseProduction;
            const counts = Object.fromEntries([...hp.nodes].map(([house, nodes]) => [
                house.name, [nodes.length, nodes.filter(n => !hp.isNodeBuilt(house, n)).length],
            ]));
            expect(counts).toEqual(expected);
            if (name === 'sov01umd') {
                for (let i = 0; i < 9; i++) game.update();
                expect(hp.choice(game.getPlayerByName('Confederation'), ObjectType.Building)).toBeUndefined();
            }
        } finally {
            game.dispose();
        }
    }, 60000);
}

test('3.4c AC-26 sov02smd BadGuy3 chooses GAPOWR before its first ATESLA', async () => {
    const game = await fresh('sov02smd.map');
    try {
        const house = game.getPlayerByName('BadGuy3 House');
        const hp = game.houseProduction;
        const nodes = hp.nodes.get(house)!;
        // Stage the two pillboxes independently of the mission trigger for production.
        for (const { name, rx, ry } of nodes.slice(0, 2)) {
            game.getConstructionWorker(house).placeAt(name, game.map.tiles.getByMapCoords(rx, ry)!, true);
        }
        expect(nodes.find(n => !hp.isNodeBuilt(house, n))?.name).toBe('ATESLA');
        for (let i = 0; i < 17; i++) game.update();
        expect(hp.choice(house, ObjectType.Building)?.name).toBe('GAPOWR');
        expect(nodes[3].name).toBe('ATESLA');
    } finally {
        game.dispose();
    }
}, 60000);
