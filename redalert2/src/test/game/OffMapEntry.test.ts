import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { expect, test } from 'bun:test';
import type { Terrain } from '@/game/map/Terrain';
import { Coords } from '@/game/Coords';
import { ObjectType } from '@/engine/type/ObjectType';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { openMission } from '@/test/support/missionRun';

const { dir } = locateGameRes();
const mission = test.skipIf(!dir);
const timeout = 120_000;
let engine: ReturnType<typeof loadHeadlessEngine> | undefined;

async function setup(waypoint = 1, type = 'SMCV') {
    const name = 'sov06lmd.map';
    const mapFile = loadMapFile(await (engine ??= loadHeadlessEngine(dir!)), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'off-map-entry',
        timestamp: 1765670400000, localPlayerName: mapFile.basic.player!,
    });
    const map = game.map;
    const owner = game.getAllPlayers().find((p: { name: string }) => p.name === 'Russians');
    const unit = game.createUnitForPlayer(game.rules.getObject(type, ObjectType.Vehicle), owner);
    const start = map.getTileAtWaypoint(waypoint);
    const goal = map.getTileAtWaypoint(0);
    game.spawnObject(unit, start);
    return { game, map, unit, start, goal };
}

async function drive(type = 'SMCV') {
    const scene = await setup(1, type);
    scene.unit.inPlayfield = false;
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

mission('1.7 AC-18 LCRF hovers onto the map', async () => {
    const { game, unit, map, start } = await drive('LCRF');
    game.update();
    // A hover can swing off its path on a turn. Probe the adjacent off-map cell.
    const center = (rx: number, ry: number) => ({
        x: (rx + 0.5) * Coords.LEPTONS_PER_TILE,
        y: (ry + 0.5) * Coords.LEPTONS_PER_TILE,
    });
    expect(unit.moveTrait.locomotor['stepRefused'](unit, center(start.rx, start.ry - 1),
        center(start.rx + 1, start.ry))).toBe(false);
    for (let i = 0; i < 300 && !unit.inPlayfield; i++) game.update();
    expect(unit.inPlayfield).toBe(true);
    expect(map.isWithinBounds(unit.tile)).toBe(true);
}, timeout);

mission('1.7 AC-19 detour around an off-map vehicle', async () => {
    const { game, unit, map, move } = await drive();
    game.update();
    const path = move['path']!;
    const terrain: Terrain = map.terrain;
    const compute = terrain.computePath.bind(terrain);
    let firstDetourLength: number | undefined;
    terrain.computePath = (...args) => {
        const route = compute(...args);
        if (args[6]?.maxExpandedNodes === 15) firstDetourLength ??= route.length;
        return route;
    };
    const blocked = path[path.length - 3].tile;
    expect(map.isWithinBounds(blocked)).toBe(false);
    const blocker = game.createUnitForPlayer(unit.rules, unit.owner);
    game.spawnObject(blocker, blocked);
    for (let i = 0; i < 300 && !unit.inPlayfield; i++) {
        game.update();
        expect(unit.tile === blocked).toBe(false);
    }
    // A later full replan can hide a failed local detour.
    expect(firstDetourLength).toBeGreaterThan(0);
    expect(unit.inPlayfield).toBe(true);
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

mission('1.7 AC-20 mid-leg entry waits for an inside waypoint', async () => {
    const { game, map, unit, start } = await drive();
    const trait = unit.moveTrait;
    for (let i = 0; i < 50 && trait.moveState !== MoveState.Moving; i++) game.update();
    expect(trait.moveState).toBe(MoveState.Moving);
    const waypoint = trait.currentWaypoint!.tile;
    expect(unit.tile === start).toBe(true);
    // Project the first step onto the top edge, where a ramp rises one level at fixed dy.
    const bounds = map.mapBounds;
    const edge = bounds['mapBuildableSize'];
    const inside = map.isWithinBounds.bind(map);
    map.isWithinBounds = (tile: typeof start) => tile === start || tile === waypoint
        ? bounds.isWithinBounds({ dx: edge.x + 1, dy: edge.y, z: tile === start ? 0 : 1 })
        : inside(tile);
    expect(map.isWithinBounds(unit.tile)).toBe(true);
    expect(map.isWithinBounds(waypoint)).toBe(false);
    game.update();
    expect(unit.inPlayfield).toBe(false);
    let reachedOutside = false;
    for (let i = 0; i < 200; i++) {
        game.update();
        if (unit.tile === waypoint) reachedOutside = true;
        if (!map.isWithinBounds(unit.tile)) expect(unit.inPlayfield).toBe(false);
    }
    expect(reachedOutside).toBe(true);
    expect(unit.inPlayfield).toBe(true);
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

mission('1.7 AC-21 a spawn takes the playfield flag from its cell (Unlimbo 0x6F6CA0, c:628158)', async () => {
    const outside = await setup(1);
    expect(outside.map.isWithinBounds(outside.start)).toBe(false);
    expect(outside.unit.inPlayfield).toBe(false);
    const { unit } = await setup(0);
    expect(unit.inPlayfield).toBe(true);
}, timeout);

mission('1.7 AC-22 the state hash includes the entry flag', async () => {
    const { game, unit } = await setup();
    unit.inPlayfield = false;
    const outside = game.getHash();
    unit.inPlayfield = true;
    expect(game.getHash()).not.toBe(outside);
}, timeout);

mission('sov04dmd conscripts that the map places outside walk in', async () => {
    const name = 'sov04dmd.map';
    const mapFile = loadMapFile(await (engine ??= loadHeadlessEngine(dir!)), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'off-map-entry',
        timestamp: 1765670400000, localPlayerName: mapFile.basic.player!,
    });
    game.start();
    const outside = game.localPlayer!.getOwnedObjects().filter((o: any) => o.isUnit() && !game.map.isWithinBounds(o.tile));
    expect(outside.map((o: any) => o.tile.rx + ',' + o.tile.ry).sort()).toEqual(['75,151', '75,160', '77,161', '79,161', '81,160']);
    expect(outside.every((o: any) => o.inPlayfield === false)).toBe(true);
    for (let i = 0; i < 700 && outside.some((o: any) => !o.inPlayfield); i++) game.update();
    expect(outside.filter((o: any) => !game.map.isWithinBounds(o.tile)).map((o: any) => o.tile.rx + ',' + o.tile.ry)).toEqual([]);
    game.dispose();
}, timeout);

// Retail oracle, scene hunt-outside (2026-12-27): both men stand outside with +0x3D5 set and walk in. FindPath skips its
// zone check when an end of the path lies outside (c:39189-39195).
for (const [order, start] of [
    ['a move order', (game: any, man: any, inside: any) => man.unitOrderTrait.addTask(new MoveTask(game, inside, false))],
    ['a hunt', (game: any, man: any) => man.unitOrderTrait.addTask(new HuntTask(game))],
] as [string, (game: any, man: any, inside: any) => void][]) {
    mission(`9.40 a man who left the playfield comes back on ${order}`, async () => {
        const game: any = await openMission('all06umd');
        const yuri = game.getPlayerByName('YuriCountry');
        const man = game.createUnitForPlayer(game.rules.getObject('INIT', ObjectType.Infantry), yuri);
        // Three passable cells outside, then six inside, on one row.
        const row = Array.from({ length: 9 }, (_, i) => i - 3);
        const open = (tile: any) => tile && game.map.terrain.getPassableSpeed(tile, man.rules.speedType, true, false, [], false, false, true) > 0;
        const at = (x: number, y: number) => game.map.tiles.getByMapCoords(x, y);
        const edge = game.map.tiles.getAll().find((t: any) => row.every(i => open(at(t.rx + i, t.ry)) &&
            game.map.isWithinBounds(at(t.rx + i, t.ry)) === (i >= 0)));
        game.spawnObject(man, at(edge.rx - 2, edge.ry));
        expect(game.map.isWithinBounds(man.tile)).toBe(false);
        man.inPlayfield = true; // His script team walked him out.
        start(game, man, at(edge.rx + 5, edge.ry));
        for (let i = 0; i < 600 && !game.map.isWithinBounds(man.tile); i++) game.update();
        expect(game.map.isWithinBounds(man.tile)).toBe(true);
        game.dispose();
    }, timeout);
}
