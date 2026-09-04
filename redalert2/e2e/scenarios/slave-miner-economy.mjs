// The Slave Miner economy, end to end, in one Yuri base
// (SPEC-SLAV-4/5/6, 14..21, 27..30, and the sidebar's PrerequisiteProcAlternate).
//
// Why this exists: [[yr-slave-miner-retail]] and
// [[yr-sidebar-refresh-proc-alternate]] each left review checks that only the
// running game can answer -- an enslaved slave ignoring an order, a miner
// packing up on its own when its patch runs out, the workforce following it,
// and the War Factory cameo surviving the morph. They are all facts about ONE
// scene, so they are measured in one continuous run rather than in five
// scenarios that each pay a boot.
//
// The scene is deterministic on purpose: every ore overlay within
// `CLEAR_RADIUS` of the start is removed and two patches are planted at
// `ORE_DISTANCE` on opposite sides of the base, `2 * ORE_DISTANCE` apart --
// wider than `SlaveMinerShortScan` (8), so the miner standing at one patch
// genuinely has no ore in its short scan once that patch is mined out, and
// the long scan can only find the other one.
//
// Retail reference: SlaveManagerClass::ProcessDeployAction 0x6AFD60 (the
// relocation), ProcessSlaves 0x6AF6C0 (the workforce), [General]
// SlaveMinerShortScan=8 / SlaveMinerLongScan=48 / SlaveMinerScanCorrection=3,
// [General] PrerequisiteProcAlternate=SMIN, [SLAV] IsSelectableCombatant=no.
import {
    ObjectType, OrderType, LandType, HarvesterStatus,
    caption, markAction, frameCast, selectUnits, orFail,
} from '../lib/game.mjs';
import { toMenu, toSkirmish, click } from '../lib/browser.mjs';
import { OreSpread } from '../../src/game/map/OreSpread.ts';
import { OverlayTibType } from '../../src/engine/type/OverlayTibType.ts';

export const description =
    'A Yuri base end to end: enslaved slaves take no orders, the miner relocates itself, '
    + 'the workforce follows it, and the War Factory cameo never blinks out';

// The scenario walks the lobby itself: the local player has to be Yuri, and
// the country is a saved preference the lobby reads before it exists.
export const boot = 'menu';

/** Tiles from the base to each ore patch; the two patches are twice this apart. */
const ORE_DISTANCE = 6;
/** Every ore overlay this far from the start is removed, so only the plants count. */
const CLEAR_RADIUS = 30;
/** A patch is a square of this side; at least MIN_ORE_TILES of it must take. */
const PATCH_SIDE = 3;
const MIN_ORE_TILES = 5;
/** Bails per planted cell (TiberiumTrait.maxBails - 1 is the ceiling). */
const ORE_VALUE = 10;

const POLL_MS = 250;
/** Deploy, drive and build-up budgets, in polls. */
const DEPLOY_POLLS = 120;
const RELOCATE_POLLS = 400;
const LOADED_SLAVE_POLLS = 200;
/** How long the enslaved slave is watched ignoring its move order. */
const LOCKOUT_POLLS = 20;
/** How long the workforce is left alone after a redeploy before it is read. */
const SETTLE_POLLS = 24;
/** ...and the ceiling on waiting for the carrier's delivery inside that. */
const DELIVERY_POLLS = 120;
/**
 * How far from a patch centre a miner may park and still count as "beside" it.
 * `findDeployableCell` searches rings from the targeted ore cell, and the patch
 * itself is unbuildable, so the answer sits just outside the patch square.
 */
const PATCH_REACH = 4;
/** The states in which a slave is paying its load in at the refinery. */
const UNLOADING = [HarvesterStatus.Docking, HarvesterStatus.PreparingToUnload,
    HarvesterStatus.Unloading];

/**
 * Zoom fractions `frameCast` is asked for, in order. The first one that gets
 * the whole cast on screen is kept -- see the framing section in run().
 */
const FRAME_PADDINGS = [0.85, 0.7, 0.55, 0.45, 0.35];

/**
 * Cells apart the way the engine counts them: `RadialTileFinder` walks rings,
 * so `SlaveMinerShortScan` 8 means a Chebyshev 8, not a Euclidean one. The
 * first run of this scenario parked a second miner at Euclidean 10 from a
 * patch, which is ring 7 -- inside the short scan -- so that miner deployed
 * itself mid-run and the workforce check counted ten slaves instead of five.
 */
const ringDistance = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

// --------------------------------------------------------------- lobby setup

/**
 * Into a skirmish the local player plays as Yuri.
 *
 * The country is not a lobby api: `PregameController.initOptions` reads
 * `StorageKey.LastPlayerCountry` (`_r_lastCountry` in localStorage) when it
 * builds `gameOpts`, and the lobby is built the moment Skirmish is clicked. So
 * the list of countries is read out of the lobby once, the preference is
 * written, and the page is reloaded so the next lobby is built with it.
 */
async function toYuriSkirmish(page, log) {
    await click(page, 'Skirmish');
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
    await page.evaluate((id) => localStorage.setItem('_r_lastCountry', String(id)), countryId);
    await toMenu(page);
    const state = await toSkirmish(page);
    const country = await page.evaluate(() => window.__ra2debug.localPlayer.country?.name ?? null);
    if (!/yuri/i.test(country ?? '')) {
        throw new Error(`the local player is ${country}, not Yuri -- the saved country did not take`);
    }
    log(`  local player plays ${country}`);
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
const surveyScene = (page, cfg) => page.evaluate((c) => {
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
const plantOre = (page, cells, overlayType) => page.evaluate(([wanted, overlayName]) => {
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
const spawnScene = (page, cfg) => page.evaluate((c) => {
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
                        building.dispose?.();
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
                        unit.dispose?.();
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
    const miner = placeUnit(c.minerName, c.vehicleType, at(0, 2));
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

// -------------------------------------------------------------------- probes

/** The one Slave Miner on the field, mobile or deployed, and the sidebar. */
const minerProbe = () => {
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

/** Every slave the local player owns, and what it is doing. */
const slaveProbe = () => {
    const debug = window.__ra2debug;
    const me = debug.localPlayer;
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
            site: slave.harvesterTrait?.lastOreSite
                ? { rx: slave.harvesterTrait.lastOreSite.rx, ry: slave.harvesterTrait.lastOreSite.ry }
                : null,
        }));
};

const readMiner = (page) => page.evaluate(minerProbe);
const readSlaves = (page) => page.evaluate(slaveProbe);

/** Order through the same api the UI uses, at a map cell rather than an object. */
const orderAtTile = (page, ids, orderType, tile) =>
    page.evaluate(([unitIds, order, rx, ry]) =>
        window.__ra2debug.actionsApi.orderUnits(unitIds, order, rx, ry),
    [ids, orderType, tile.rx, tile.ry]);

/** Take the ore off `cells` -- the patch the miner is standing on runs out. */
const mineOut = (page, cells) => page.evaluate((wanted) => {
    const game = window.__ra2debug.game;
    const doomed = [];
    for (const cell of wanted) {
        const tile = game.map.tiles.getByMapCoords(cell.rx, cell.ry);
        if (!tile) continue;
        for (const object of game.map.tileOccupation.getObjectsOnTile(tile)) {
            if (object.isOverlay?.() && object.isTiberium?.()) doomed.push(object);
        }
    }
    for (const overlay of doomed) game.unspawnObject(overlay);
    return { removed: doomed.length };
}, cells);

const despawn = (page, id) => page.evaluate((unitId) => {
    const game = window.__ra2debug.game;
    const object = game.getObjectById(unitId);
    game.unspawnObject(object);
    object.dispose?.();
    return true;
}, id);

/**
 * Poll the miner (and the sidebar with it) until `done(row)` or the budget
 * runs out. `each(row, index)` runs after every poll, for the checks that have
 * to act at a moment inside the drive.
 */
/** Every `step`-th row plus the last one, so a long table stays readable. */
const everyNth = (rows, step) => rows
    .filter((row, index) => index % step === 0 || index === rows.length - 1);

async function watchMiner(page, { polls, done, each = null }) {
    const rows = [];
    const started = Date.now();
    for (let poll = 0; poll < polls; poll++) {
        await page.waitForTimeout(POLL_MS);
        const row = await readMiner(page);
        row.t = Number(((Date.now() - started) / 1000).toFixed(1));
        rows.push(row);
        if (each) await each(row, poll);
        if (done(row, rows)) return rows;
    }
    return rows;
}

// ---------------------------------------------------------------------- run

export async function run({ page, expect, table, section, log }) {
    await toYuriSkirmish(page, log);

    section('staging a Yuri base');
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
        + ` ${scene.minerName ?? 'SMIN'} deploys into ${scene.deployedName}`);

    const withIds = (cells) => cells.map((cell) => ({
        rx: cell.rx, ry: cell.ry, value: ORE_VALUE, tiberium: LandType.Tiberium,
        id: OreSpread.calculateOverlayId(OverlayTibType.Ore, cell),
    }));
    const oreA = withIds(scene.cellsA);
    const oreB = withIds(scene.cellsB);
    // Both patches are kept stocked for as long as the scenario needs them:
    // five slaves strip a patch faster than the run takes, and a patch that
    // empties on its own sets the miner relocating before it is asked to.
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
        surveyorName: 'INIT',
        vehicleType: ObjectType.Vehicle,
        buildingType: ObjectType.Building,
        infantryType: ObjectType.Infantry,
        oreDistance: ORE_DISTANCE,
        tiberium: LandType.Tiberium,
    }), 'raise the base');
    log(`  cast ${JSON.stringify(staged.report)}`);

    // Read the sidebar and commit the order before anything slow: the miner
    // is the only PROC source on the field and it is still a vehicle, which is
    // the state PrerequisiteProcAlternate is about, and its own kick would
    // otherwise pick the destination 150 ticks from now.
    const packed = await readMiner(page);
    await selectUnits(page, [staged.report.miner[0]]);
    await orderAtTile(page, [staged.report.miner[0]], OrderType.Gather, scene.cellsA[0]);

    // The start location is wherever the map put it, and near an edge the pan
    // clamps: the camera cannot centre on the scene and part of the cast falls
    // off screen at the zoom that would otherwise fit. Backing the zoom off
    // widens the slack faster than the clamp grows, so the first padding that
    // gets everyone on screen is the one the run is watched at.
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding });
        framed.padding = padding;
        log(`  framed at padding ${padding}: ${JSON.stringify(framed)}`);
        if (framed.visible) break;
    }
    section('framing');
    expect(framed.fits, 'the whole scene fits in the viewport at the zoom that took', framed);
    expect(framed.visible, 'every actor is on screen (any map-edge clamp stayed inside the slack)', framed);

    // The camera is where it stays; only now does the recording's action begin.
    await markAction(page, {
        caption: 'Yuri Slave Miner economy\ntwo ore patches, a base, and two Slave Miners',
    });

    // ---------------------------------------------- the packed miner is PROC
    await caption(page, 'The Slave Miner is still packed\nthe War Factory cameo is already in the sidebar');
    section('a packed miner satisfies PROC (PrerequisiteProcAlternate=SMIN)');
    log(`  ${JSON.stringify(packed)}`);
    expect(packed.miners === 1 && !packed.deployed,
        'one miner is on the field and it is still a vehicle -- no refinery stands',
        { miners: packed.miners, miner: packed.miner, deployed: packed.deployed });
    expect(packed.warFactory,
        'the War Factory cameo is in the sidebar off the packed miner alone',
        { cameos: packed.cameos, warFactory: packed.warFactory });

    // -------------------------------------- the harvest order it already has
    const deployRows = await watchMiner(page, {
        polls: DEPLOY_POLLS,
        each: () => restock(),
        done: (row) => row.deployed,
    });
    table('  the miner takes its harvest order', everyNth(deployRows, 4),
        ['t', 'tick', 'miner', 'rx', 'ry', 'deployed', 'onOre', 'warFactory']);
    const deployed = deployRows[deployRows.length - 1];
    section('a mobile miner ordered onto ore drives there and deploys (SPEC-SLAV-1/2/19)');
    expect(deployed.deployed, `the miner became a ${scene.deployedName}`, deployed);
    expect(ringDistance(deployed, scene.centreA) <= PATCH_REACH,
        'it deployed beside the patch it was aimed at',
        {
            at: { rx: deployed.rx, ry: deployed.ry }, patchA: scene.centreA,
            rings: ringDistance(deployed, scene.centreA), reach: PATCH_REACH,
        });
    expect(!deployed.onOre, 'and beside it, never on an ore cell (SPEC-SLAV-15/19)',
        { onOre: deployed.onOre });
    const whilePacked = deployRows.filter((row) => !row.deployed);
    expect(whilePacked.length > 0 && whilePacked.every((row) => row.warFactory),
        'and the cameo stood on the packed miner for the whole drive',
        { samples: whilePacked.length,
          without: whilePacked.filter((row) => !row.warFactory).length });

    // The slaves arrive on the build-up, a few ticks after the morph.
    await page.waitForTimeout(4000);
    const workforce = await readSlaves(page);
    table('  the workforce', workforce, ['id', 'rx', 'ry', 'enslaved', 'status', 'empty', 'site']);
    const slavesNumber = await page.evaluate(([name, type]) =>
        window.__ra2debug.game.rules.getObject(name, type).slavesNumber,
    [scene.deployedName, ObjectType.Building]);
    section('the deployed miner takes on its workforce');
    expect(workforce.length === slavesNumber,
        `it holds SlavesNumber (${slavesNumber}) slaves`,
        { slaves: workforce.length, slavesNumber });
    expect(workforce.every((slave) => slave.enslaved), 'every one of them is enslaved to it',
        workforce.map((slave) => slave.enslaved));

    // ------------------------------------------- an enslaved slave takes none
    await caption(page, 'An enslaved slave is ordered to march off\nit may be selected, but it takes no order');
    const subject = workforce[0];
    const orderTile = await page.evaluate(() => window.__e2eScene.orderTile);
    const selection = await selectUnits(page, [subject.id]);
    const startDistance = ringDistance(subject, orderTile);
    await orderAtTile(page, [subject.id], OrderType.Move, orderTile);
    const lockout = [];
    for (let poll = 0; poll < LOCKOUT_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        await restock();
        const slaves = await readSlaves(page);
        const now = slaves.find((slave) => slave.id === subject.id);
        if (!now) break;
        lockout.push({ ...now, toTarget: ringDistance(now, orderTile) });
    }
    table('  the enslaved slave under a move order', lockout,
        ['id', 'rx', 'ry', 'enslaved', 'status', 'toTarget']);
    section('an enslaved slave is selectable but takes no orders (SPEC-SLAV-4/5)');
    expect(selection.includes(subject.id), 'it is in the selection the click would make',
        { selected: selection, subject: subject.id });
    const closest = Math.min(...lockout.map((row) => row.toTarget));
    expect(closest >= startDistance - 1,
        'it never walks toward the cell it was ordered to',
        { start: startDistance, closest, target: orderTile });
    expect(lockout.every((row) => row.enslaved),
        'and it is still enslaved throughout', lockout.map((row) => row.enslaved));

    // ------------------------------- harvest-order the miner to the far patch
    await caption(page, 'Waiting for a slave to fill up\nits load has to survive the move');
    let loadedId = null;
    for (let poll = 0; poll < LOADED_SLAVE_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        await restock();
        const slaves = await readSlaves(page);
        // Never the slave the lockout hijacked with a move order: its return
        // trip was cancelled, so it would prove nothing about delivering.
        const loaded = slaves.find((slave) => slave.empty === false && slave.id !== subject.id);
        if (loaded) { loadedId = loaded.id; break; }
    }
    expect(loadedId !== null, 'a slave picked up ore at the near patch', { loadedId });
    const beforeOrder = await readMiner(page);
    const oldSite = { rx: beforeOrder.rx, ry: beforeOrder.ry };
    expect(beforeOrder.deployed && ringDistance(beforeOrder, scene.centreA) <= PATCH_REACH,
        'the miner is still the one deployed at the near patch',
        { at: oldSite, patchA: scene.centreA });

    await caption(page, 'Harvest order on the far patch\nit packs up, drives across the base and redeploys');
    await selectUnits(page, [beforeOrder.id]);
    await orderAtTile(page, [beforeOrder.id], OrderType.Gather, scene.cellsB[0]);

    let wentMobile = false;
    let freedOrdered = false;
    let carried = false;
    const freed = [];
    const orderRows = await watchMiner(page, {
        polls: RELOCATE_POLLS,
        each: async (row) => {
            await restock();
            if (!row.deployed) wentMobile = true;
            const slaves = await readSlaves(page);
            const carrier = slaves.find((slave) => slave.id === loadedId);
            if (carrier && carrier.empty === false) carried = true;
            // The undeploy frees the workforce: the same slave that ignored the
            // order above must take one now (SPEC-SLAV-6).
            const now = slaves.find((slave) => slave.id === subject.id);
            if (wentMobile && !freedOrdered && now && !now.enslaved) {
                await orderAtTile(page, [subject.id], OrderType.Move, orderTile);
                freedOrdered = true;
            }
            if (freedOrdered && now) freed.push({ ...now, toTarget: ringDistance(now, orderTile) });
        },
        done: (row) => wentMobile && row.deployed,
    });
    table('  the ordered relocation', everyNth(orderRows, 4),
        ['t', 'tick', 'miner', 'rx', 'ry', 'deployed', 'onOre', 'warFactory', 'credits']);

    section('an ordered deployed miner packs up, drives and redeploys (SPEC-SLAV-18/19)');
    const afterOrder = orderRows[orderRows.length - 1];
    expect(wentMobile, 'the harvest order packed the miner up into a vehicle',
        { states: [...new Set(orderRows.map((row) => row.miner))] });
    expect(afterOrder.deployed, 'and it redeployed at the end of the drive', afterOrder);
    expect(ringDistance(afterOrder, scene.centreB) <= PATCH_REACH,
        'it redeployed beside the far patch',
        {
            at: { rx: afterOrder.rx, ry: afterOrder.ry }, patchB: scene.centreB,
            rings: ringDistance(afterOrder, scene.centreB), reach: PATCH_REACH,
        });
    expect(!afterOrder.onOre, 'and beside it, never on an ore cell (SPEC-SLAV-15/19)',
        { onOre: afterOrder.onOre });
    expect(ringDistance(afterOrder, oldSite) >= ORE_DISTANCE,
        'it really crossed the base rather than shuffling in place',
        {
            from: oldSite, to: { rx: afterOrder.rx, ry: afterOrder.ry },
            rings: ringDistance(afterOrder, oldSite),
        });

    section('the War Factory cameo survives the morph (sidebar AC-2)');
    const blinked = orderRows.filter((row) => !row.warFactory);
    expect(blinked.length === 0,
        'every sample through the undeploy and the redeploy still had the cameo',
        { samples: orderRows.length, without: blinked.length, first: blinked[0] });

    section('the freed slave takes orders again (SPEC-SLAV-6)');
    table('  the same slave once its miner packed up', everyNth(freed, 2),
        ['id', 'rx', 'ry', 'enslaved', 'status', 'toTarget']);
    expect(freed.length > 0, 'the undeploy freed it while the miner was driving',
        { samples: freed.length });
    const freedClosest = Math.min(...freed.map((row) => row.toTarget));
    expect(freedClosest <= freed[0].toTarget - 2,
        'and it walked toward the cell it was ordered to',
        { start: freed[0].toTarget, closest: freedClosest, target: orderTile });

    // The workforce has to follow the miner, and the loaded one has to pay up.
    // `empty` alone does not say "delivered": a slave tops its load up over
    // several trips to the ore, so it is loaded most of the time. The delivery
    // is the moment it is at the refinery paying in, or the moment it is empty
    // again -- either one, seen at least once after the redeploy.
    await caption(page, 'After the redeploy\nthe slaves work the new patch and the carrier pays up');
    const carrierTrail = [];
    let delivered = false;
    let migrated = false;
    let afterMove = [];
    for (let poll = 0; poll < DELIVERY_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        await restock();
        afterMove = await readSlaves(page);
        const now = afterMove.find((slave) => slave.id === loadedId);
        if (now) {
            carrierTrail.push({ poll, rx: now.rx, ry: now.ry, status: now.status, empty: now.empty });
            if (now.empty === true || UNLOADING.includes(now.status)) delivered = true;
        }
        // The site a slave remembers is the one it last worked, so the whole
        // workforce has moved only once every one of them names the new patch.
        // The slave the lockout hijacked is left out: its cycle was cut by a
        // move order, not by the relocation.
        migrated = afterMove.filter((slave) => slave.id !== subject.id)
            .every((slave) => slave.site && ringDistance(slave.site, scene.centreB) <= PATCH_REACH);
        if (delivered && migrated && poll >= SETTLE_POLLS) break;
    }
    const afterCredits = (await readMiner(page)).credits;
    table('  the workforce after the redeploy', afterMove,
        ['id', 'rx', 'ry', 'enslaved', 'status', 'empty', 'site']);
    section('the workforce follows the miner (SPEC-SLAV-27/29/30)');
    const crew = afterMove.filter((slave) => slave.id !== subject.id);
    expect(crew.length >= 3, 'the workforce is still there after the move',
        { slaves: afterMove.length, counted: crew.length });
    expect(migrated,
        'every ore site the workforce works is at the new patch, not the one the miner left',
        { sites: crew.map((slave) => ({ id: slave.id, status: slave.status, site: slave.site })),
          oldPatch: scene.centreA, newPatch: scene.centreB, reach: PATCH_REACH });
    const stillOld = crew.filter((slave) => slave.site
        && ringDistance(slave.site, scene.centreA) <= PATCH_REACH);
    expect(stillOld.length === 0, 'and none of them is still walking to the old one',
        { sites: stillOld.map((slave) => slave.site), oldPatch: scene.centreA });
    table('  the slave that was carrying when the order landed',
        everyNth(carrierTrail, 4), ['poll', 'rx', 'ry', 'status', 'empty']);
    expect(carried, 'it was still carrying its ore while the miner drove',
        { slave: loadedId, carried });
    expect(delivered,
        'and it paid the load in after the redeploy instead of stalling',
        { slave: loadedId, statuses: [...new Set(carrierTrail.map((row) => row.status))],
          sawEmpty: carrierTrail.some((row) => row.empty === true) });
    expect(afterCredits > afterOrder.credits,
        'the house was paid for the ore the workforce brought in after the move',
        { atRedeploy: afterOrder.credits, after: afterCredits });

    // ---------------------------------------------------- mine the patch out
    await caption(page, 'The far patch runs out\nnobody orders the miner: it must pack up by itself');
    const restockedA = await plantOre(page, oreA, ObjectType.Overlay);
    const removed = await mineOut(page, scene.cellsB);
    log(`  patch B: ${removed.removed} ore overlays removed;`
        + ` patch A restocked to ${restockedA.ore} cells`);
    const beforeAuto = await readMiner(page);

    let autoMobile = false;
    const autoRows = await watchMiner(page, {
        polls: RELOCATE_POLLS,
        each: (row) => { if (!row.deployed) autoMobile = true; },
        done: (row) => autoMobile && row.deployed,
    });
    table('  the unordered relocation', everyNth(autoRows, 4),
        ['t', 'tick', 'miner', 'rx', 'ry', 'deployed', 'onOre', 'tasks', 'warFactory']);

    section('the miner relocates on its own when its patch runs out (SPEC-SLAV-14/15/16/17)');
    const afterAuto = autoRows[autoRows.length - 1];
    expect(autoMobile, 'it packed itself up with no order given',
        { states: [...new Set(autoRows.map((row) => row.miner))] });
    expect(afterAuto.deployed, 'and deployed again at the end of the drive', afterAuto);
    expect(ringDistance(afterAuto, scene.centreA) <= PATCH_REACH,
        'beside the patch it found in the long scan',
        {
            at: { rx: afterAuto.rx, ry: afterAuto.ry }, patchA: scene.centreA,
            rings: ringDistance(afterAuto, scene.centreA), reach: PATCH_REACH,
        });
    expect(!afterAuto.onOre, 'and beside it, never on an ore cell', { onOre: afterAuto.onOre });
    expect(ringDistance(afterAuto, beforeAuto) >= ORE_DISTANCE,
        'it crossed back rather than shuffling in place',
        {
            from: { rx: beforeAuto.rx, ry: beforeAuto.ry },
            to: { rx: afterAuto.rx, ry: afterAuto.ry },
            rings: ringDistance(afterAuto, beforeAuto),
        });

    section('the cameo does not blink out during the unordered relocation either');
    const autoBlinked = autoRows.filter((row) => !row.warFactory);
    expect(autoBlinked.length === 0,
        'every sample of the self-driven morph still had the War Factory cameo',
        { samples: autoRows.length, without: autoBlinked.length, first: autoBlinked[0] });

    await caption(page, 'Done: the miner works the patch it found\nthe tables above hold the numbers');
    await page.waitForTimeout(2000);
}
