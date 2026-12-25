import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const { dir } = locateGameRes();
const mission = test.skipIf(!dir);
const timeout = 120_000;
let engine: ReturnType<typeof loadHeadlessEngine> | undefined;

async function setup(waypoint = 1) {
    const name = 'sov06lmd.map';
    const mapFile = loadMapFile(await (engine ??= loadHeadlessEngine(dir!)), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'off-map-entry',
        timestamp: 1765670400000, localPlayerName: mapFile.basic.player!,
    });
    const map = game.map;
    const owner = game.getAllPlayers().find((p: { name: string }) => p.name === 'Russians');
    const unit = game.createUnitForPlayer(game.rules.getObject('SMCV', ObjectType.Vehicle), owner);
    const start = map.getTileAtWaypoint(waypoint);
    const goal = map.getTileAtWaypoint(0);
    game.spawnObject(unit, start);
    if (!map.isWithinBounds(start)) unit.inPlayfield = false;
    return { game, map, unit, start, goal };
}

async function drive() {
    const scene = await setup();
    const { game, unit, goal } = scene;
    const move = new MoveTask(game, goal, false, { closeEnoughTiles: 1 });
    unit.unitOrderTrait.addTask(move);
    game.start();
    return { ...scene, move };
}

mission('1.7 AC-18 SMCV drives over off-map cells from waypoint 1', async () => {
    const { game, unit, map, start } = await drive();
    let crossed = false;
    for (let i = 0; i < 200 && !map.isWithinBounds(unit.tile); i++) {
        game.update();
        if (unit.tile !== start && !map.isWithinBounds(unit.tile)) crossed = true;
    }
    expect(crossed).toBe(true);
    expect(map.isWithinBounds(unit.tile)).toBe(true);
}, timeout);

mission('1.7 AC-19 a reservation rebuilds the off-map path around the blocked cell', async () => {
    const { map, unit, start, goal } = await setup();
    const terrain = map.terrain;
    const path = (allowOffMap: boolean) => terrain.computePath(unit.rules.speedType, false, start, false, goal, false,
        { allowOffMap, bestEffort: false }).map((node: { tile: unknown }) => node.tile);
    const first = path(true);
    expect(first[0] === goal).toBe(true);
    const blocked = first.find((tile: unknown) => tile !== start && !map.isWithinBounds(tile));
    expect(blocked).toBeDefined();
    expect(path(false)).toHaveLength(0);
    terrain.reserveCell(blocked, false);
    const second = path(true);
    expect(second.includes(blocked)).toBe(false);
    expect(second[0] === goal).toBe(true);
    terrain.releaseCell(blocked, false);
    const islands = terrain.getIslandIdMap(unit.rules.speedType, false, false, true);
    expect(islands.get(blocked, false)).toBeDefined();
    expect(islands.get(blocked, false)).toBe(islands.get(goal, false));
}, timeout);

mission('1.7 AC-20 entry rejects a remaining route that goes back outside', async () => {
    const { game, map, unit, start, move } = await drive();
    for (let i = 0; i < 200 && !map.isWithinBounds(unit.tile); i++) game.update();
    expect(map.isWithinBounds(unit.tile)).toBe(true);
    // Paths run from goal to start. Model a later excursion on the cached route.
    move['path']!.splice(1, 0, { tile: start });
    game.update();
    expect(unit.inPlayfield).toBe(true);
    expect(move['path']!.length).toBeGreaterThan(0);
    expect(move['path']!.every(node => map.isWithinBounds(node.tile))).toBe(true);
}, timeout);

mission('1.7 AC-21 ordinary spawns start in the playfield', async () => {
    const { unit } = await setup(0);
    expect(unit.inPlayfield).toBe(true);
}, timeout);

mission('1.7 AC-22 the state hash includes the entry flag', async () => {
    const { game, unit } = await setup();
    const outside = game.getHash();
    unit.inPlayfield = true;
    expect(game.getHash()).not.toBe(outside);
}, timeout);
