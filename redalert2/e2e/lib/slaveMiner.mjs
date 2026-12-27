// Staging for the Yuri slave-miner scenarios: the lobby walk that puts the
// local player on Yuri, the deterministic two-patch scene around the start
// location, and the probes both scenarios read the miner and its workforce
// with.
//
// Extracted from `slave-miner-economy` when `slave-miner-order-lockout-cursor`
// needed the same base: the scene is the expensive half of either run (a lobby
// reload, an ore sweep and a four-building base), and two copies of it would
// drift apart the moment one of them was tuned.

import { ObjectType, LandType, orFail } from './game.mjs';
import { toMenu, toSkirmish, openSkirmish } from './browser.mjs';
import { OreSpread } from '../../src/game/map/OreSpread.ts';
import { OverlayTibType } from '../../src/engine/type/OverlayTibType.ts';

/** Tiles from the base to each ore patch; the two patches are twice this apart. */
export const ORE_DISTANCE = 6;
/** Every ore overlay this far from the start is removed, so only the plants count. */
export const CLEAR_RADIUS = 30;
/** A patch is a square of this side; at least MIN_ORE_TILES of it must take. */
export const PATCH_SIDE = 3;
export const MIN_ORE_TILES = 5;
/** Bails per planted cell (TiberiumTrait.maxBails - 1 is the ceiling). */
export const ORE_VALUE = 10;
/**
 * How far from a patch centre a miner may park and still count as "beside" it.
 * `findDeployableCell` searches rings from the targeted ore cell, and the patch
 * itself is unbuildable, so the answer sits just outside the patch square.
 */
export const PATCH_REACH = 4;

/**
 * Zoom fractions `frameCast` is asked for, in order. The first one that gets
 * the whole cast on screen is kept -- the start location is wherever the map
 * put it, and near an edge the pan clamps, so the zoom that fits arithmetically
 * can still leave someone off screen.
 */
export const FRAME_PADDINGS = [0.85, 0.7, 0.55, 0.45, 0.35];

/**
 * Cells apart the way the engine counts them: `RadialTileFinder` walks rings,
 * so `SlaveMinerShortScan` 8 means a Chebyshev 8, not a Euclidean one. The
 * first run of the economy scenario parked a second miner at Euclidean 10 from
 * a patch, which is ring 7 -- inside the short scan -- so that miner deployed
 * itself mid-run and the workforce check counted ten slaves instead of five.
 */
export const ringDistance = (a, b) =>
    Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

// --------------------------------------------------------------- lobby setup

/**
 * The map and the start position both scenarios stage on.
 *
 * They are PINNED, and that is the whole point. Neither the country nor the
 * spawn is a lobby api, and left alone the lobby gives the human
 * `RANDOM_START_POS` (`PregameController.initOptions`, `GameOptRandomGen`), so
 * every boot dropped the base somewhere else on the map -- and the scene is
 * surveyed from the MCV outward, so a start beside a cliff, a shore or the map
 * edge picks a different axis, different patch cells and a different building
 * layout than the run before it. Measured 2026-09-07: consecutive runs of
 * `slave-miner-economy` staged around different start locations and the run
 * that failed did so on the terrain, not on the miner. With both keys written
 * the survey answers the same thing every time, which is what makes two green
 * runs in a row mean anything.
 */
export const SCENE_MAP = 'bayopigs.map';
export const SCENE_START_POS = 0;

/**
 * Into a skirmish the local player plays as Yuri, on the pinned map and the
 * pinned start position.
 *
 * None of the three is a lobby api: `PregameController.initOptions` reads
 * `StorageKey.LastPlayerCountry` (`_r_lastCountry`), `LastPlayerStartPos`
 * (`_r_lastStartPos`) and `LastMap` (`_r_lastMap`) out of localStorage when it
 * builds `gameOpts`, and the lobby is built the moment Skirmish is clicked. So
 * the list of countries is read out of the lobby once, the preferences are
 * written, and the page is walked back to the menu so the next lobby is built
 * with them.
 */
export async function toYuriSkirmish(page, log, { map = SCENE_MAP, startPos = SCENE_START_POS } = {}) {
    await openSkirmish(page);
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    const countries = await page.evaluate(() =>
        window.__ra2debug.skirmishLobby.formModel?.availablePlayerCountries ?? []);
    // The form list prepends Random and Observer to the playable countries,
    // and countryId indexes the playable ones.
    const countryId = countries.findIndex((name) => /yuri/i.test(name)) - 2;
    if (countryId < 0) {
        throw new Error(`no Yuri country in the lobby list [${countries.join(', ')}]`);
    }
    log(`  lobby countries [${countries.join(', ')}] -> Yuri is countryId ${countryId}`);
    await page.evaluate(([id, pos]) => {
        localStorage.setItem('_r_lastCountry', String(id));
        localStorage.setItem('_r_lastStartPos', String(pos));
    }, [countryId, startPos]);
    await toMenu(page);
    const state = await toSkirmish(page, { map });
    const seat = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const me = debug.localPlayer;
        const location = debug.game.map.startingLocations[me.startLocation];
        return {
            country: me.country?.name ?? null,
            startLocation: me.startLocation,
            at: location ? { rx: location.x, ry: location.y } : null,
            mapName: debug.game.gameOpts?.mapName ?? null,
        };
    });
    if (!/yuri/i.test(seat.country ?? '')) {
        throw new Error(`the local player is ${seat.country}, not Yuri -- the saved country did not take`);
    }
    if (seat.startLocation !== startPos) {
        throw new Error(`the local player took start location ${seat.startLocation}, not the pinned`
            + ` ${startPos} -- the saved start position did not take (${JSON.stringify(seat)})`);
    }
    log(`  local player plays ${seat.country} on ${seat.mapName},`
        + ` start location ${seat.startLocation} at ${seat.at?.rx},${seat.at?.ry} (both pinned)`);
    return state;
}

// ------------------------------------------------------------------- staging

/**
 * Clear the map's own ore around the start and choose the axis the two patches
 * will sit on: the first of the four cardinal directions where both patch
 * squares hold enough plantable cells and the miner has somewhere to deploy.
 * Returns the cells to plant (with their `dx`/`dy`, which decide the overlay
 * id) so the caller can compute the ids with the engine's own `OreSpread`.
 */
export const surveyScene = (page, cfg) => page.evaluate((c) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const anchor = me.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned && o.isVehicle?.());
    if (!anchor) return { error: 'the local player owns no spawned vehicle to anchor the scene on' };
    const home = { rx: anchor.tile.rx, ry: anchor.tile.ry };
    const tileAt = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);

    // The map's own ore would decide the relocation instead of the plants.
    let cleared = 0;
    const doomed = [];
    for (let dx = -c.clearRadius; dx <= c.clearRadius; dx++) {
        for (let dy = -c.clearRadius; dy <= c.clearRadius; dy++) {
            const tile = tileAt(home.rx + dx, home.ry + dy);
            if (!tile || tile.landType !== c.tiberium) continue;
            for (const object of game.map.tileOccupation.getObjectsOnTile(tile)) {
                if (object.isOverlay?.() && object.isTiberium?.()) doomed.push(object);
            }
        }
    }
    for (const overlay of doomed) {
        game.unspawnObject(overlay);
        cleared++;
    }

    const worker = game.getConstructionWorker(me);
    const canPlace = (name, tile) => {
        if (!tile) return false;
        try {
            return !!worker.canPlaceAt(name, tile, { ignoreAdjacent: true });
        } catch (error) {
            // canPlaceAt walks the foundation and throws at the map edge; that
            // cell simply is not a candidate.
            return false;
        }
    };
    const plantable = (tile) => !!tile
        && c.clearLand.includes(tile.landType)
        && !game.map.tileOccupation.getGroundObjectsOnTile(tile)
            .find((object) => !object.isSmudge() && !object.isUnit());
    const patchCells = (centre) => {
        const cells = [];
        const half = (c.patchSide - 1) / 2;
        for (let dx = -half; dx <= half; dx++) {
            for (let dy = -half; dy <= half; dy++) {
                const tile = tileAt(centre.rx + dx, centre.ry + dy);
                if (plantable(tile)) cells.push({ rx: tile.rx, ry: tile.ry, dx: tile.dx, dy: tile.dy });
            }
        }
        return cells;
    };
    /** The nearest cell to `from` (within `radius`) where `name` can be placed. */
    const placementNear = (name, from, radius) => {
        for (let ring = 0; ring <= radius; ring++) {
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const tile = tileAt(from.rx + dx, from.ry + dy);
                    if (canPlace(name, tile)) return { rx: tile.rx, ry: tile.ry };
                }
            }
        }
        return null;
    };

    const minerRules = game.rules.getObject(c.minerName, c.vehicleType);
    const deployedName = minerRules.deploysInto;
    if (!deployedName) return { error: `${c.minerName} declares no DeploysInto` };

    const tried = [];
    for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const centreA = { rx: home.rx + ux * c.oreDistance, ry: home.ry + uy * c.oreDistance };
        const centreB = { rx: home.rx - ux * c.oreDistance, ry: home.ry - uy * c.oreDistance };
        const cellsA = patchCells(centreA);
        const cellsB = patchCells(centreB);
        const start = placementNear(deployedName, { rx: home.rx + ux * 2, ry: home.ry + uy * 2 }, 3);
        tried.push({ axis: `${ux},${uy}`, a: cellsA.length, b: cellsB.length, start: !!start });
        if (cellsA.length < c.minOre || cellsB.length < c.minOre || !start) continue;
        return {
            home,
            axis: { x: ux, y: uy },
            perp: { x: -uy, y: ux },
            deployedName,
            centreA, centreB, cellsA, cellsB,
            minerCell: start,
            cleared,
            tried,
        };
    }
    return { error: `no axis holds two plantable patches and a deploy cell: ${JSON.stringify(tried)}` };
}, cfg);

/**
 * Put the surveyed ore on the map with the engine's own overlay ids, and skip
 * any cell that still carries some -- so the same call plants a patch and,
 * later, restocks it. Five slaves strip a nine-cell patch of its eleven bails
 * apiece in well under a minute of wall time, and a patch that empties on its
 * own would set the miner relocating before the scenario asks it to.
 */
export const plantOre = (page, cells, overlayType) => page.evaluate(([wanted, overlayName]) => {
    const game = window.__ra2debug.game;
    let planted = 0;
    let kept = 0;
    for (const cell of wanted) {
        const tile = game.map.tiles.getByMapCoords(cell.rx, cell.ry);
        if (tile.landType === cell.tiberium) { kept++; continue; }
        const name = game.rules.getOverlayName(cell.id);
        const overlay = game.createObject(overlayName, name);
        overlay.overlayId = cell.id;
        overlay.value = cell.value;
        try {
            game.spawnObject(overlay, tile);
        } catch (error) {
            overlay.dispose?.();
            continue;
        }
        if (tile.landType === cell.tiberium) planted++;
    }
    return { planted, kept, ore: planted + kept };
}, [cells, overlayType]);

/**
 * Raise the base and the cast: a construction yard, a power plant, a barracks
 * and the war factory whose cameo the sidebar checks watch, plus the working
 * miner itself, and a surveyor standing at each patch so `frameCast` frames
 * the whole corridor the miner will cross.
 */
export const spawnScene = (page, cfg) => page.evaluate((c) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const scene = c.scene;
    const tileAt = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);
    const at = (alongAxis, alongPerp) => ({
        rx: scene.home.rx + scene.axis.x * alongAxis + scene.perp.x * alongPerp,
        ry: scene.home.ry + scene.axis.y * alongAxis + scene.perp.y * alongPerp,
    });
    const worker = game.getConstructionWorker(me);
    const canPlace = (name, tile) => {
        if (!tile) return false;
        try {
            return !!worker.canPlaceAt(name, tile, { ignoreAdjacent: true });
        } catch (error) {
            return false;
        }
    };
    const placeBuilding = (name, from) => {
        for (let ring = 0; ring <= 8; ring++) {
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const tile = tileAt(from.rx + dx, from.ry + dy);
                    if (!canPlace(name, tile)) continue;
                    // Buildings do not go through createUnitForPlayer (it takes
                    // units only); createObject + changeObjectOwner is the path
                    // the map loader itself uses.
                    const building = game.createObject(c.buildingType, name);
                    game.changeObjectOwner(building, me);
                    try {
                        game.spawnObject(building, tile);
                    } catch (error) {
                        // Staging refused this candidate. Try the next tile.
                        building.owner.removeOwnedObject(building);
                        building.dispose();
                        continue;
                    }
                    return building;
                }
            }
        }
        return null;
    };
    const placeUnit = (name, type, from) => {
        for (let ring = 0; ring <= 5; ring++) {
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const tile = tileAt(from.rx + dx, from.ry + dy);
                    if (!tile) continue;
                    const unit = game.createUnitForPlayer(game.rules.getObject(name, type), me);
                    try {
                        game.spawnObject(unit, tile);
                        return unit;
                    } catch (error) {
                        // Staging refused this candidate. Try the next tile.
                        unit.owner.removeOwnedObject(unit);
                        unit.dispose();
                    }
                }
            }
        }
        return null;
    };

    const members = { game };
    const report = {};
    const fail = [];
    for (const [key, name, along, across] of c.buildings) {
        const building = placeBuilding(name, at(along, across));
        if (!building) { fail.push(name); continue; }
        members[key] = building;
        report[key] = [building.id, building.name, building.tile.rx, building.tile.ry];
    }
    if (fail.length) return { error: `could not place ${fail.join(', ')}` };

    // The miner starts packed, in the middle of its own base. It is given its
    // harvest order before the framing, because its own kick (SPEC-SLAV-32)
    // fires SlaveMinerKickFrameDelay = 150 ticks after the spawn and would
    // otherwise choose the destination itself.
    const miner = placeUnit(c.minerName, c.vehicleType, at(c.minerAt[0], c.minerAt[1]));
    if (!miner) return { error: `could not spawn the ${c.minerName}` };
    members.miner = miner;
    report.miner = [miner.id, miner.name, miner.tile.rx, miner.tile.ry];

    const surveyors = [];
    for (const along of [c.oreDistance, -c.oreDistance]) {
        const surveyor = placeUnit(c.surveyorName, c.infantryType, at(along, 1));
        if (!surveyor) return { error: `could not spawn a ${c.surveyorName} surveyor` };
        surveyors.push(surveyor);
    }
    members.surveyors = surveyors;
    report.surveyors = surveyors.map((unit) => [unit.id, unit.name, unit.tile.rx, unit.tile.ry]);

    window.__e2eCast = members;
    window.__e2eScene = {
        ...scene,
        minerName: c.minerName,
        tiberium: c.tiberium,
        // Away from the ore in both axes, so a slave working a patch cannot
        // drift toward it by chance and read as obedience.
        orderTile: at(-(c.oreDistance), -4),
    };
    return { report };
}, cfg);

/**
 * Remove every ore overlay within `radius` of `centre` except the cells in
 * `keep`.
 *
 * `surveyScene` does this once at staging, but ore GROWS and SPREADS
 * (`OreSpread`), and `SlaveMinerLongScan` is 48 cells -- so by the time a run
 * asks the miner to find ore on its own, minutes later, the map can hold ore
 * the staging never planted. Measured 2026-09-07: an unordered relocation
 * deployed at 70,29, nine rings from the patch the scene meant it to find.
 * Calling this just before the question is asked is what makes the answer
 * about the two planted patches and nothing else.
 */
export const clearOre = (page, cfg) => page.evaluate((c) => {
    const game = window.__ra2debug.game;
    const kept = new Set(c.keep.map((cell) => `${cell.rx},${cell.ry}`));
    const doomed = [];
    for (let dx = -c.radius; dx <= c.radius; dx++) {
        for (let dy = -c.radius; dy <= c.radius; dy++) {
            const rx = c.centre.rx + dx;
            const ry = c.centre.ry + dy;
            if (kept.has(`${rx},${ry}`)) continue;
            const tile = game.map.tiles.getByMapCoords(rx, ry);
            if (!tile || tile.landType !== c.tiberium) continue;
            for (const object of game.map.tileOccupation.getObjectsOnTile(tile)) {
                if (object.isOverlay?.() && object.isTiberium?.()) doomed.push(object);
            }
        }
    }
    for (const overlay of doomed) game.unspawnObject(overlay);
    return { removed: doomed.length, radius: c.radius, kept: kept.size };
}, cfg);

/** The first of `cells` that is bare ground of a land type in `land`. */
export const findOpenCell = (page, cells, land) => page.evaluate(([wanted, allowed]) => {
    const game = window.__ra2debug.game;
    for (const cell of wanted) {
        const tile = game.map.tiles.getByMapCoords(cell.rx, cell.ry);
        if (!tile || !allowed.includes(tile.landType)) continue;
        const objects = game.map.tileOccupation.getGroundObjectsOnTile(tile)
            .filter((object) => !object.isSmudge());
        if (!objects.length) return { rx: tile.rx, ry: tile.ry, z: tile.z };
    }
    return { error: `none of ${wanted.length} candidate cells is bare ground` };
}, [cells, land]);

/** Ore cells with the overlay ids the engine's own `OreSpread` gives them. */
export const withOreIds = (cells) => cells.map((cell) => ({
    rx: cell.rx, ry: cell.ry, value: ORE_VALUE, tiberium: LandType.Tiberium,
    id: OreSpread.calculateOverlayId(OverlayTibType.Ore, cell),
}));

/**
 * The whole Yuri scene in one call: survey, plant both patches, raise the base
 * and the cast. Returns the scene geometry, the spawn report, the two ore cell
 * lists and a `restock()` that tops both patches back up (five slaves strip a
 * nine-cell patch faster than a run takes, and an empty patch sets the miner
 * relocating before the scenario asks it to). `minerAt` is the miner's cell as
 * `[along the patch axis, across it]` from the base centre.
 */
export async function stageYuriScene(page, { expect, log, minerAt = [0, 2] }) {
    const scene = orFail(await surveyScene(page, {
        clearRadius: CLEAR_RADIUS,
        oreDistance: ORE_DISTANCE,
        patchSide: PATCH_SIDE,
        minOre: MIN_ORE_TILES,
        minerName: 'SMIN',
        vehicleType: ObjectType.Vehicle,
        tiberium: LandType.Tiberium,
        clearLand: [LandType.Clear, LandType.Road, LandType.Rough],
    }), 'survey the scene');
    log(`  home ${scene.home.rx},${scene.home.ry}; axis ${scene.axis.x},${scene.axis.y};`
        + ` ${scene.cleared} map ore overlays cleared within ${CLEAR_RADIUS} tiles`);
    log(`  patch A ${scene.centreA.rx},${scene.centreA.ry} (${scene.cellsA.length} cells),`
        + ` patch B ${scene.centreB.rx},${scene.centreB.ry} (${scene.cellsB.length} cells);`
        + ` SMIN deploys into ${scene.deployedName}`);

    const oreA = withOreIds(scene.cellsA);
    const oreB = withOreIds(scene.cellsB);
    const restock = () => Promise.all([
        plantOre(page, oreA, ObjectType.Overlay),
        plantOre(page, oreB, ObjectType.Overlay),
    ]);
    const plantedA = await plantOre(page, oreA, ObjectType.Overlay);
    const plantedB = await plantOre(page, oreB, ObjectType.Overlay);
    log(`  planted ${plantedA.planted} ore cells at patch A and ${plantedB.planted} at patch B`);
    expect(plantedA.ore >= MIN_ORE_TILES && plantedB.ore >= MIN_ORE_TILES,
        'both patches took the ore they were planted with',
        { a: plantedA.ore, b: plantedB.ore, wanted: MIN_ORE_TILES });

    const staged = orFail(await spawnScene(page, {
        scene,
        buildings: [
            ['conyard', 'YACNST', -2, -4],
            ['power', 'YAPOWR', 2, -4],
            ['barracks', 'YABRCK', -2, 4],
            ['warFactory', 'YAWEAP', 2, 4],
        ],
        minerName: 'SMIN',
        minerAt,
        surveyorName: 'INIT',
        vehicleType: ObjectType.Vehicle,
        buildingType: ObjectType.Building,
        infantryType: ObjectType.Infantry,
        oreDistance: ORE_DISTANCE,
        tiberium: LandType.Tiberium,
    }), 'raise the base');
    log(`  cast ${JSON.stringify(staged.report)}`);

    return { scene, staged, oreA, oreB, restock };
}

// ------------------------------------------------------------------- ticks

/**
 * Wrap `game.update` once, so a page-side recorder pushed on
 * `window.__e2eTickHooks` runs after every simulation tick. A timer cannot do
 * this: one animation frame may run several ticks, and a sampler between frames
 * sees only the last of them.
 */
export const installTickHook = (page) => page.evaluate(() => {
    if (window.__e2eTickHooks) return;
    const game = window.__ra2debug.game;
    const hooks = [];
    window.__e2eTickHooks = hooks;
    const original = game.update.bind(game);
    game.update = (...args) => {
        const before = game.currentTick;
        const result = original(...args);
        if (game.currentTick !== before) {
            for (const hook of hooks) hook(game.currentTick);
        }
        return result;
    };
});

export const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

/**
 * Poll until `each()` answers true or the simulation has run `budget` ticks.
 * The budget is in ticks because a loaded machine slows the game and the wall
 * clock alike: a wall-time budget turns that load into a false red. The one
 * wall-clock limit is `stallMs` without a single new tick, which means the game
 * stopped. Returns the ticks run and whether `each` ended the wait.
 */
export async function untilTick(page, budget, { pollMs = 250, stallMs = 60_000, each = null } = {}) {
    const start = await readTick(page);
    let last = start;
    let lastMoved = Date.now();
    for (;;) {
        if (each && await each()) {
            return { ticks: last - start, stopped: true };
        }
        const tick = await readTick(page);
        if (tick !== last) {
            last = tick;
            lastMoved = Date.now();
        } else if (Date.now() - lastMoved > stallMs) {
            throw new Error(`the simulation stalled at tick ${tick}: no new tick for ${stallMs} ms`);
        }
        if (tick - start >= budget) return { ticks: tick - start, stopped: false };
        await page.waitForTimeout(pollMs);
    }
}

// -------------------------------------------------------------------- probes

/** The one Slave Miner on the field, mobile or deployed, and the sidebar. */
export const minerProbe = () => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const scene = window.__e2eScene;
    const miner = me.getOwnedObjects(true).find((object) => object.isSpawned
        && !object.isDestroyed
        && (object.name === scene.minerName || object.name === scene.deployedName));
    const miners = me.getOwnedObjects(true).filter((object) => object.isSpawned
        && !object.isDestroyed
        && (object.name === scene.minerName || object.name === scene.deployedName));
    const sidebar = debug.gameScreen?.playerUi?.sidebarModel;
    const cameos = sidebar
        ? sidebar.tabs.flatMap((tab) => tab.items.map((item) => item.target?.rules?.name))
        : [];
    return {
        tick: game.currentTick,
        miner: miner ? miner.name : '-',
        id: miner ? miner.id : null,
        rx: miner ? miner.tile.rx : null,
        ry: miner ? miner.tile.ry : null,
        deployed: !!miner && !miner.isVehicle?.(),
        miners: miners.length,
        tasks: miner ? miner.unitOrderTrait.getTasks().length : 0,
        onOre: !!miner && miner.tile.landType === scene.tiberium,
        warFactory: cameos.includes('YAWEAP'),
        cameos: cameos.length,
        credits: me.credits,
    };
};

/**
 * Every slave the local player owns, and what it is doing -- including the
 * sequence its RENDERABLE is playing, which is the only place the art choice
 * (Shovel while digging, Carry while walking loaded) is observable.
 */
export const slaveProbe = () => {
    const debug = window.__ra2debug;
    const me = debug.localPlayer;
    const renderables = debug.renderableManager;
    return me.getOwnedObjects(true)
        .filter((object) => object.isSpawned && !object.isDestroyed
            && object.isInfantry?.() && object.rules.slaved)
        .map((slave) => ({
            id: slave.id,
            rx: slave.tile.rx,
            ry: slave.tile.ry,
            enslaved: !!slave.slaveOwnerMiner
                && slave.slaveOwnerMiner.isSpawned && !slave.slaveOwnerMiner.isDestroyed,
            status: slave.harvesterTrait?.status ?? null,
            empty: slave.harvesterTrait ? slave.harvesterTrait.isEmpty() : null,
            moving: !!slave.isMoving,
            seq: renderables?.getRenderableByGameObject(slave)?.currentSequenceParams?.type ?? null,
            site: slave.harvesterTrait?.lastOreSite
                ? { rx: slave.harvesterTrait.lastOreSite.rx, ry: slave.harvesterTrait.lastOreSite.ry }
                : null,
        }));
};

export const readMiner = (page) => page.evaluate(minerProbe);
export const readSlaves = (page) => page.evaluate(slaveProbe);

/** Order through the same api the UI uses, at a map cell rather than an object. */
export const orderAtTile = (page, ids, orderType, tile) =>
    page.evaluate(([unitIds, order, rx, ry]) =>
        window.__ra2debug.actionsApi.orderUnits(unitIds, order, rx, ry),
    [ids, orderType, tile.rx, tile.ry]);

/** The `[General]` keys the miner's own behaviour is measured against. */
export const readGeneralKeys = (page) => page.evaluate(() => {
    const general = window.__ra2debug.game.rules.general;
    return {
        shortScan: general.slaveMinerShortScan,
        longScan: general.slaveMinerLongScan,
        scanCorrection: general.slaveMinerScanCorrection,
        kickFrameDelay: general.slaveMinerKickFrameDelay,
    };
});
