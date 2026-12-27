import { MovementZone } from '../../src/game/type/MovementZone.ts';
import { SUB_CELLS } from '../../src/game/gameobject/infantry/subCells.ts';

const installed = new WeakSet();
let scenario = { name: 'unknown' };
const counts = new Map();

export function setStaging(name, staging, mode = process.env.E2E_STAGING ?? 'enforce') {
    if (mode !== 'report' && mode !== 'enforce') throw new Error('E2E_STAGING must be enforce or report');
    scenario = { name, mode, free: staging?.free };
    if (mode === 'report') counts.set(name, 0);
}

export function stagingSummary() {
    for (const [name, count] of counts) console.log(`[staging] ${name}: ${count} violations`);
}

const listening = new WeakSet();
const crashes = new WeakMap();
const prefix = '[e2e] Game.update at tick ';

// Boot can finish after the first tick. Keep the event for the runner.
export function updateCrash(page) {
    if (!crashes.has(page)) crashes.set(page, new Promise(resolve => {
        page.on('console', message => {
            const line = message.text();
            if (line.startsWith(prefix)) resolve(new Error(line));
        });
    }));
    return crashes.get(page);
}

export async function installStaging(page) {
    updateCrash(page);
    const { name, mode } = scenario;
    if (mode === 'report' && !listening.has(page)) {
        listening.add(page);
        page.on('console', message => {
            const line = message.text();
            if (!line.startsWith(`[staging] ${name} `)) return;
            counts.set(name, counts.get(name) + 1);
            console.log(line);
        });
    }
    await page.evaluate(async options => {
        const { guardSpawns } = await import('/e2e/lib/staging.mjs');
        const { startCellAt } = await import('/src/game/startPlacement.ts');
        guardSpawns(window.__ra2debug.game, startCellAt, options);
    }, scenario);
}

// Chromium prints the error, the wrapper, then its immediate caller.
export function engineCaller(stack) {
    return /https?:\/\/[^/\s]+\/src\//.test(stack?.split('\n', 3)[2]);
}

function placementError(game, object, tile, startCellAt) {
    if (!tile) return 'missing tile';
    if (object.isBuilding()) {
        try {
            // A neutral house has no worker. Any other gives the same answer here:
            // only the adjacency and the shroud depend on the house.
            const worker = game.constructionWorkers.get(object.owner) ?? [...game.constructionWorkers.values()][0];
            // spawnObject takes the foundation origin, already normalized.
            if (!worker.canPlaceAt(object.name, tile, {
                normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true,
            })) return 'canPlaceAt refused the foundation';
        } catch (error) {
            return `canPlaceAt: ${error.message ?? error}`;
        }
        return;
    }

    const { map } = game;
    const deck = !!object.onBridge;
    const bridge = map.tileOccupation.getBridgeOnTile(tile);
    // ceiling: without a raised overlay the engine cannot identify a requested
    // deck. Leave that case open until startCellAt supports a layer argument.
    if (deck && !bridge) return;
    let world = game;
    const overlay = bridge ?? map.tileOccupation.getBridgeOverlayOnTile?.(tile);
    if (overlay) {
        const ground = map.getGroundObjectsOnTile(tile);
        // Terrain treats the bridge and its support overlays as the surface.
        const layer = ground.filter(obj => obj !== overlay && !!obj.onBridge === deck
            && !(obj.isOverlay?.() && (obj.isBridge?.() || obj.isBridgePlaceholder?.())));
        world = { map: {
            tiles: map.tiles, mapBounds: map.mapBounds,
            getGroundObjectsOnTile: () => layer,
            terrain: { getPassableSpeed: (cell, speed, infantry) =>
                map.terrain.getPassableSpeed(cell, speed, infantry, deck, ground) },
        } };
    }
    const hit = startCellAt(world, object.rules, tile.rx, tile.ry);
    if (!hit) return 'blocked or impassable cell';
    if (hit.subCell === undefined) return;
    // A scenario may choose the sub-cell itself. Only a taken or missing one moves.
    const wanted = object.position.subCell;
    const taken = world.map.getGroundObjectsOnTile(tile)
        .some(obj => obj.isInfantry() && obj.position.subCell === wanted);
    if (taken || !SUB_CELLS.includes(wanted)) object.position.subCell = hit.subCell;
}

function needsPlacementCheck(object) {
    return object.isBuilding() || ((object.isVehicle() || object.isInfantry())
        && object.rules.movementZone !== MovementZone.Fly);
}

export function guardSpawns(game, startCellAt, { name, mode, free }, report = console.log) {
    if (installed.has(game)) return;
    const exempt = typeof free === 'string' && free.trim();
    installed.add(game);
    const update = game.update;
    game.update = function (...args) {
        try {
            return update.apply(this, args);
        } catch (error) {
            if (!game.e2eUpdateError) {
                game.e2eUpdateError = `Game.update at tick ${game.currentTick}: ${String(error).replace(/[\r\n]+/g, ' ')}`;
                report(`[e2e] ${game.e2eUpdateError}`);
            }
            throw error;
        }
    };
    // Candidate searches must reject the same cells in report and enforce mode.
    game.e2ePlacement = (object, origin, radius = 0) => {
        // An exempt scene can request an exact overlap and still search for legal neighbours.
        if (exempt && radius === 0) return origin;
        if (!needsPlacementCheck(object)) return origin;
        const reason = placementError(game, object, origin, startCellAt);
        if (!reason) return origin;
        for (let r = 1; r <= radius; r++) {
            for (let dx = -r; dx <= r; dx++) {
                for (let dy = -r; dy <= r; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                    const tile = game.map.tiles.getByMapCoords(origin.rx + dx, origin.ry + dy);
                    if (tile && !placementError(game, object, tile, startCellAt)) return tile;
                }
            }
        }
        throw new Error(`${object.name} at ${origin.rx},${origin.ry}: ${reason}`);
    };
    if (exempt) return;
    const spawn = game.spawnObject;
    game.spawnObject = function (object, tile) {
        if (needsPlacementCheck(object) && !engineCaller(new Error().stack)) {
            const reason = placementError(game, object, tile, startCellAt);
            if (reason) {
                const line = `[staging] ${name} ${object.name} at ${tile?.rx},${tile?.ry}: ${reason}`;
                if (mode !== 'report') throw new Error(line);
                report(line);
            }
        }
        return spawn.apply(this, arguments);
    };
}
