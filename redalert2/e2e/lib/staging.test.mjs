import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { MovementZone } from '@/game/type/MovementZone';
import { SpeedType } from '@/game/type/SpeedType';
import { startCellAt } from '@/game/startPlacement';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { spawnOnTile } from './game.mjs';
import { engineCaller, guardSpawns } from './staging.mjs';

test('AC-3 only the immediate Chromium caller identifies an engine spawn', () => {
    const top = 'Error\n    at Game.game.spawnObject (http://localhost:4060/e2e/lib/staging.mjs:42:17)\n';
    const engine = '    at ConstructionWorker.placeAt (http://localhost:4060/src/game/ConstructionWorker.ts?t=123:132:19)';
    const scenario = '    at eval (eval at evaluate (:303:30), <anonymous>:12:18)';
    expect(engineCaller(top + engine + '\n' + scenario)).toBe(true);
    expect(engineCaller(top + scenario + '\n' + engine)).toBe(false);
    expect(engineCaller(top + '    at http://localhost:4060/src/game/Game.ts:33:9')).toBe(true);
});

const tile = { rx: 12, ry: 8 };
const building = { name: 'YAWEAP', isBuilding: () => true };
const fakeGame = () => ({
    constructionWorkers: new Map([[{}, { canPlaceAt() { throw new Error('map edge'); } }]]),
    spawnObject: (object) => object,
});

test('AC-1 report logs once and proceeds after an edge exception, even after two installs', () => {
    const game = fakeGame();
    const lines = [];
    const options = { name: 'edge', mode: 'report' };
    for (let i = 0; i < 2; i++) guardSpawns(game, startCellAt, options, line => lines.push(line));
    expect(game.spawnObject(building, tile)).toBe(building);
    expect(lines).toEqual(['[staging] edge YAWEAP at 12,8: canPlaceAt: map edge']);
});

test('AC-4 only a nonblank reason exempts a scene', () => {
    for (const free of [' ', 'test overlapping foundations']) {
        const game = fakeGame();
        guardSpawns(game, startCellAt, { name: 'edge', free });
        game.map = { tiles: { getByMapCoords: (rx, ry) => ({ rx, ry }) } };
        expect(() => game.e2ePlacement(building, tile, 1)).toThrow('map edge');
        if (free.trim()) expect(game.e2ePlacement(building, tile)).toBe(tile);
        const spawn = () => game.spawnObject(building, tile);
        if (free.trim()) expect(spawn()).toBe(building);
        else expect(spawn).toThrow('[staging] edge YAWEAP at 12,8: canPlaceAt: map edge');
    }
});

const { dir } = locateGameRes();
test.skipIf(!dir)('AC-1/2 foundations block buildings and vehicles, infantry fill three sub-cells', async () => {
    const name = 'all04dmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir), name);
    const site = mapFile.structures.find(b => b.owner === 'YuriCountry' && b.name === 'YAWEAP');
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'staging-test', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    const owner = game.getPlayerByName('YuriCountry');
    guardSpawns(game, startCellAt, { name: 'blocked' });
    const occupied = game.map.tiles.getByMapCoords(site.rx, site.ry);
    const factory = game.createObject(2, 'YAWEAP');
    game.changeObjectOwner(factory, owner);
    expect(() => game.spawnObject(factory, occupied)).toThrow('canPlaceAt');
    const before = owner.buildings.size;
    const page = { evaluate: (fn, args) => {
        const previous = globalThis.window;
        try {
            globalThis.window = { __ra2debug: { game, localPlayer: owner } };
            return fn(args);
        } finally {
            if (previous === undefined) delete globalThis.window;
            else globalThis.window = previous;
        }
    } };
    expect(spawnOnTile(page, 'YAWEAP', 2, occupied).error).toContain('canPlaceAt');
    expect(owner.buildings.size).toBe(before);
    const tank = game.createUnitForPlayer(game.rules.getObject('MTNK', 7), owner);
    expect(() => game.spawnObject(tank, occupied)).toThrow('blocked');
    const rules = game.rules.getObject('E1', 3);
    let free;
    for (let x = -10; x <= 10 && !free; x++)
        free = startCellAt(game, tank.rules, site.rx + x, site.ry)?.tile;
    expect(free).toBeDefined();
    const spawn = (subCell) => {
        const man = game.createUnitForPlayer(rules, owner);
        if (subCell !== undefined) man.position.subCell = subCell;
        game.spawnObject(man, free);
        return man.position.subCell;
    };
    expect(spawn(3)).toBe(3);
    expect(spawn(3)).not.toBe(3);
    spawn();
    expect(() => spawn()).toThrow('blocked');
}, 120000);

for (const [name, speedType, movementZone] of [
    ['MTNK', SpeedType.Track, MovementZone.Crusher],
    ['ROBO', SpeedType.Hover, MovementZone.Amphibious],
]) {
    test(`AC-2 a disc can spawn over a building while ${name} cannot`, () => {
        const game = fakeGame();
        game.map = {
            tileOccupation: { getBridgeOnTile: () => undefined },
            tiles: { getByMapCoords: () => tile }, mapBounds: { isWithinBounds: () => true },
            getGroundObjectsOnTile: () => [{ ...building, isSmudge: () => false, isOverlay: () => false }],
        };
        guardSpawns(game, startCellAt, { name: 'flight' });
        const vehicle = { name, rules: { speedType, movementZone }, isBuilding: () => false, isVehicle: () => true };
        const disc = { ...vehicle, name: 'DISK', rules: { speedType: SpeedType.Hover, movementZone: MovementZone.Fly } };
        expect(() => game.e2ePlacement(vehicle, tile)).toThrow('blocked');
        expect(() => game.spawnObject(vehicle, tile)).toThrow('blocked');
        expect(game.e2ePlacement(disc, tile)).toBe(tile);
        expect(game.spawnObject(disc, tile)).toBe(disc);
    });
}

test('AC-2 naval ground and deck use separate occupants and movement speeds', () => {
    const bridge = {};
    const support = { isSmudge: () => false, isOverlay: () => true,
        isTiberium: () => false, isBridgePlaceholder: () => true };
    const unit = (speedType, onBridge) => ({
        name: 'unit', rules: { speedType }, onBridge,
        isBuilding: () => false, isVehicle: () => true, isSmudge: () => false, isOverlay: () => false,
    });
    const ship = unit(4, false);
    const tank = unit(1, true);
    const ground = [bridge, tank, support];
    const game = {
        ...fakeGame(),
        map: {
            tileOccupation: { getBridgeOnTile: () => bridge },
            tiles: { getByMapCoords: () => tile }, mapBounds: { isWithinBounds: () => true },
            getGroundObjectsOnTile: () => ground,
            terrain: { getPassableSpeed: (_, speed, infantry, deck) => speed === (deck ? 1 : 4) ? 1 : 0 },
        },
    };
    guardSpawns(game, startCellAt, { name: 'bridge' });
    expect(game.spawnObject(ship, tile)).toBe(ship);
    expect(() => game.spawnObject(tank, tile)).toThrow('blocked');
    ground[1] = ship;
    expect(game.spawnObject(tank, tile)).toBe(tank);
    expect(() => game.spawnObject(ship, tile)).toThrow('blocked');
    expect(game.spawnObject({ ...unit(7, false), rules: { speedType: SpeedType.Winged, movementZone: MovementZone.Fly } }, tile)).toBeDefined();
    ground.splice(1, 1);
    game.map.tileOccupation.getBridgeOnTile = () => undefined;
    game.map.tileOccupation.getBridgeOverlayOnTile = () => bridge;
    game.map.terrain.getPassableSpeed = () => 1;
    expect(game.spawnObject(unit(1, false), tile)).toBeDefined();
});

test('a search checks the whole foundation, respects its radius and never spawns a rejected candidate', () => {
    const game = fakeGame();
    game.map = { tiles: { getByMapCoords: (rx, ry) => ({ rx, ry }) } };
    const worker = [...game.constructionWorkers.values()][0];
    worker.canPlaceAt = (name, at) => name === building.name && at.rx === 14 && at.ry === 8;
    guardSpawns(game, startCellAt, { name: 'search' });
    expect(() => game.e2ePlacement(building, tile, 1)).toThrow('foundation');
    expect(game.e2ePlacement(building, tile, 2)).toEqual({ rx: 14, ry: 8 });
});
