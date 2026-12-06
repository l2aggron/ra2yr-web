// The War Miner's retail rates, in the running game (task yr-harvester-retail-gaps-rates,
// yr-port 5.5g; captions and labels are written "5.5g AC-n"). One grouped scene, one miner:
//
//   act 1  5.5g AC-16  a War Miner spawned on one planted ore cell takes a bale every
//                      9 x HarvesterLoadRate + 1 = 19 ticks (SPEC-HARV-15)
//   act 2  5.5g AC-17  the same miner, loaded with ore and gems and ordered to dock: the dump
//          5.5g AC-18  credits one ore type per gate pass, ore at E+16 and gems at E+31, and
//                      the miner leaves the dock at E+47 (SPEC-HARV-17); E is the tick it docks
//   act 3  5.5g AC-19  it leaves with no ore within 48 cells: LookingForOreSite for 105
//                      ticks, then Idle (SPEC-HARV-5, -18)
//
// The unit tests (src/test/game/HarvesterRates.test.ts) pin the logic on a stub map; this
// is the running game's answer to the same numbers. Everything is read per TICK: the page
// wraps game.update (installTickHook), so a 15-tick dump gap cannot slip between two
// polls, and the act 3 caption and the ore clearance that sets act 3 up happen on the exact
// tick the miner docks or leaves. Ticks are printed next to seconds (60 ticks/s at speed 6).
//
// The scene: an NAREFN near the MCV (its free War Miner is removed, so one miner pays in),
// every ore overlay within CLEAR_RADIUS of the planted cell removed, one ore cell planted a
// few cells east of the refinery pad, and the cast miner spawned onto that cell after the
// action mark, so the recording opens on the framed refinery and the planted cell.
import {
    ObjectType, OrderType, HarvesterStatus, LandType,
    caption, markAction, revealCast, frameCast, spawnOnTile, orFail,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import {
    installTickHook, untilTick, plantOre, clearOre, findOpenCell, withOreIds, FRAME_PADDINGS,
} from '../lib/slaveMiner.mjs';
import { BuildStatus } from '../../src/game/gameobject/BuildStatus.ts';
import { TiberiumType } from '../../src/engine/type/TiberiumType.ts';

export const map = 'bayopigs.map';

export const description =
    'War Miner retail rates (5.5g): a bale every 19 ticks on one planted cell (AC-16), the dock dump of '
    + 'ore at E+16 and gems at E+31 (AC-17) and the departure at E+47 (AC-18), and LookingForOreSite '
    + 'held 105 ticks before Idle with no ore within 48 cells (AC-19)';

const REFINERY = 'NAREFN';
const MINER = 'HARV';
/** Refinery offsets from the MCV tried in order; the first that spawns wins. */
const REFINERY_OFFSETS = [[-6, 0], [-6, 2], [-7, -1], [-5, 3], [-8, 1], [-6, -3]];
/** Cells east of the pad tried for the planted ore cell, nearest first. */
const ORE_OFFSETS = [[3, 0], [3, 1], [3, -1], [4, 0], [4, 1], [4, -1], [5, 0], [3, 2], [3, -2]];
/**
 * Ore overlays removed around the planted cell, at staging and again on the dock tick.
 * TiberiumLongScan is 48 (rings 1..47), so 60 leaves a margin past the act 3 scan.
 */
const CLEAR_RADIUS = 60;
const LONG_SCAN_RING = 47;
/** Bales act 1 logs before it hands the miner to act 2 (5 gaps). */
const ACT1_BALES = 6;
/** The load act 2 docks with: two ore types, so two dump cycles before the empty one. */
const CARGO = { ore: 8, gems: 4 };
/** Expected numbers (stock [General] HarvesterLoadRate 2, HarvesterDumpRate .016). */
const BALE_GAP = 9 * 2 + 1;
// ceiling: the stock [General] HarvesterDumpRate (0.016); a rules file that sets the key would
// need the rate the running game reads (rules.general.harvesterDumpRate) here.
/** Retail Mission_Unload 0x73D630: the first dump on E + ceil(.016 x 900) + 1 = E+16. */
const FIRST_DUMP = Math.ceil(0.016 * 900) + 1;
/** A dump zeroes the stage value only, so the next gate pass is ceil(.016 x 900) = 15 ticks on. */
const DUMP_GAP = Math.ceil(0.016 * 900);
/** Ore at E+16, gems at E+31, the empty store found at E+46, the dock left one tick later. */
const GEMS_DUMP = FIRST_DUMP + DUMP_GAP;
const LEAVE = FIRST_DUMP + 2 * DUMP_GAP + 1;
const LOOKING_TICKS = 105;
/** Tick budgets: each act waits at most this long for its event. */
const ACT1_BUDGET = 900;
const ACT2_BUDGET = 3600;
const ACT3_BUDGET = 600;
/** Wall-time polls of the build-up before a Dock order on the refinery is valid. */
const BUILDUP_POLLS = 120;

let TICKS_PER_SECOND = 60;
const secs = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;
const ticksAndSecs = (ticks) => `${ticks} ticks (${secs(ticks)})`;

const CAPTIONS = {
    act1: '5.5g AC-16 -- harvester-rates act 1: a War Miner mines one planted ore cell\n'
        + 'one bale every 9 x HarvesterLoadRate + 1 = 19 ticks',
    act2: '5.5g AC-17, AC-18, 5.5ct AC-6 -- act 2: the miner docks with ore and gems\n'
        + 'one ore type per gate pass: ore at E+16, gems at E+31, leaves at E+47; docked throughout',
    act3: '5.5g AC-19 -- act 3: no ore within 48 cells\n'
        + 'LookingForOreSite for 105 ticks, then Idle with no new scan',
};

// ------------------------------------------------------------------- staging

const mcvTile = (page) => page.evaluate(() => {
    const anchor = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) throw new Error('the local player owns no spawned unit to anchor the scene on');
    return { rx: anchor.tile.rx, ry: anchor.tile.ry };
});

/** Open the cast with the refinery; the miner joins it when it spawns. */
const openCast = (page, refineryId) => page.evaluate((id) => {
    const game = window.__ra2debug.game;
    const refinery = game.getObjectById(id);
    if (!refinery) throw new Error(`no object #${id}`);
    window.__e2eCast = { game, refinery };
    const foundation = refinery.getFoundation();
    // ReturnOreTask.findRefineryDockingTile: the east column's middle row.
    return {
        tile: { rx: refinery.tile.rx, ry: refinery.tile.ry },
        foundation: { width: foundation.width, height: foundation.height },
        pad: { rx: refinery.tile.rx + foundation.width - 1, ry: refinery.tile.ry + Math.floor(foundation.height / 2) },
        buildStatus: refinery.buildStatus,
    };
}, refineryId);

const refineryStatus = (page) => page.evaluate(() => window.__e2eCast.refinery.buildStatus);

/** Remove every War Miner the local player owns (the refinery's FreeUnit). */
const removeFreeMiners = (page) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const removed = [];
    for (const object of debug.localPlayer.getOwnedObjects()) {
        if (object.isSpawned && object.name === name) {
            object.unitOrderTrait.cancelAllTasks();
            debug.game.unspawnObject(object);
            object.dispose?.();
            removed.push(object.id);
        }
    }
    return removed;
}, MINER);

/** Remove every terrain object that spawns ore (a tiberium tree) within CLEAR_RADIUS of `centre`. */
const removeOreTrees = (page, centre) => page.evaluate(([c, radius]) => {
    const game = window.__ra2debug.game;
    const doomed = new Set();
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
            const tile = game.map.tiles.getByMapCoords(c.rx + dx, c.ry + dy);
            if (!tile) continue;
            for (const object of game.map.tileOccupation.getObjectsOnTile(tile)) {
                if (object.isTerrain?.() && object.rules.spawnsTiberium) doomed.add(object);
            }
        }
    }
    const removed = [...doomed].map((object) => `${object.name}@${object.tile.rx},${object.tile.ry}`);
    for (const object of doomed) game.unspawnObject(object);
    return removed;
}, [centre, CLEAR_RADIUS]);

/**
 * The per-tick recorder. After every tick it logs the cast miner's load, status and
 * dock state and the house's credits, on change, and runs the two act switches:
 * - E (the post-tick status turns Unloading; PreparingToUnload lasts inside one tick):
 *   every ore overlay within CLEAR_RADIUS of the miner's last ore site is removed, so
 *   the scan it runs on leaving finds nothing (act 3's premise);
 * - L (the first tick after E off the dock): the act 3 caption, and the count of ore
 *   cells left within LONG_SCAN_RING of the scan origin.
 */
const installRecorder = (page) => page.evaluate(([cfg]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const state = {
        minerId: null, loads: [], statuses: [], credits: [], docked: [],
        dockTick: null, leaveTick: null, cleared: null, oreLeftAtLeave: null,
    };
    window.__hr = state;
    const last = { load: null, status: null, credits: null, docked: null };
    const onDock = [cfg.statuses.preparing, cfg.statuses.unloading, cfg.statuses.docking];
    const clearAround = (centre, radius) => {
        const doomed = [];
        for (let dx = -radius; dx <= radius; dx++) {
            for (let dy = -radius; dy <= radius; dy++) {
                const tile = game.map.tiles.getByMapCoords(centre.rx + dx, centre.ry + dy);
                if (!tile || tile.landType !== cfg.tiberium) continue;
                for (const object of game.map.tileOccupation.getObjectsOnTile(tile)) {
                    if (object.isOverlay?.() && object.isTiberium?.()) doomed.push(object);
                }
            }
        }
        for (const overlay of doomed) game.unspawnObject(overlay);
        return doomed.length;
    };
    const oreWithin = (centre, ring) => {
        let cells = 0;
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                const tile = game.map.tiles.getByMapCoords(centre.rx + dx, centre.ry + dy);
                if (tile && tile.landType === cfg.tiberium) cells++;
            }
        }
        return cells;
    };
    window.__e2eTickHooks.push((tick) => {
        if (state.minerId === null) return;
        const miner = game.getObjectById(state.minerId);
        if (!miner || !miner.isSpawned) return;
        const harvester = miner.harvesterTrait;
        const load = harvester.ore + harvester.gems;
        if (load !== last.load) {
            state.loads.push({ tick, ore: harvester.ore, gems: harvester.gems });
            last.load = load;
        }
        if (harvester.status !== last.status) {
            state.statuses.push({ tick, status: harvester.status });
            last.status = harvester.status;
        }
        const credits = debug.localPlayer.credits;
        if (credits !== last.credits) {
            state.credits.push({ tick, credits });
            last.credits = credits;
        }
        const docked = window.__e2eCast.refinery.dockTrait.isDocked(miner);
        if (docked !== last.docked) {
            state.docked.push({ tick, docked });
            last.docked = docked;
        }
        if (state.dockTick === null && state.armed && harvester.status === cfg.statuses.unloading) {
            state.dockTick = tick;
            const site = harvester.lastOreSite ?? miner.tile;
            state.scanOrigin = { rx: site.rx, ry: site.ry };
            state.cleared = clearAround(state.scanOrigin, cfg.clearRadius);
        }
        if (state.dockTick !== null && state.leaveTick === null && tick > state.dockTick
            && !onDock.includes(harvester.status)) {
            state.leaveTick = tick;
            game.debugText.value = cfg.act3Caption;
            state.oreLeftAtLeave = oreWithin(state.scanOrigin, cfg.longScanRing);
        }
    });
    return true;
}, [{
    tiberium: LandType.Tiberium,
    clearRadius: CLEAR_RADIUS,
    longScanRing: LONG_SCAN_RING,
    act3Caption: CAPTIONS.act3,
    statuses: {
        docking: HarvesterStatus.Docking,
        preparing: HarvesterStatus.PreparingToUnload,
        unloading: HarvesterStatus.Unloading,
    },
}]);

const readRecord = (page) => page.evaluate(() => window.__hr);

/** Spawn the miner on the planted cell, join it to the cast and start the recorder on it. */
const spawnMiner = async (page, cell) => {
    const spawned = orFail(await spawnOnTile(page, MINER, ObjectType.Vehicle, cell), `spawn ${MINER}`);
    await page.evaluate((id) => {
        const game = window.__ra2debug.game;
        window.__e2eCast.miner = game.getObjectById(id);
        window.__hr.minerId = id;
    }, spawned.id);
    return spawned;
};

/** Load the miner with ore and gems and order it to the refinery, in one evaluate. */
const loadAndDock = (page, cargo) => page.evaluate(([load, dock, gemsType, oreType, line]) => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const harvester = cast.miner.harvesterTrait;
    harvester.ore = load.ore;
    harvester.gems = load.gems;
    debug.game.debugText.value = line;
    window.__hr.armed = true;
    debug.actionsApi.orderUnits([cast.miner.id], dock, cast.refinery.id);
    return {
        tick: debug.game.currentTick,
        ore: harvester.ore, gems: harvester.gems, storage: cast.miner.rules.storage,
        oreValue: debug.game.rules.getTiberium(oreType).value,
        gemsValue: debug.game.rules.getTiberium(gemsType).value,
        credits: debug.localPlayer.credits,
    };
}, [cargo, OrderType.Dock, TiberiumType.Gems, TiberiumType.Ore, CAPTIONS.act2]);

const statusName = (status) => HarvesterStatus[status] ?? String(status);
const gaps = (ticks) => ticks.slice(1).map((tick, index) => tick - ticks[index]);

// ----------------------------------------------------------------------- run

export async function run({ page, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    TICKS_PER_SECOND = speed.ticksPerSecond;
    log(`  game speed ${speed.speed} (lobby ${speed.lobbySpeed}): ${TICKS_PER_SECOND} ticks/s`);
    expect(speed.lobbySpeed === 6, 'the skirmish runs at game speed 6 (network speed)', speed);

    section('staging: a refinery, its free miner removed, one planted ore cell');
    const home = await mcvTile(page);
    let refinery = null;
    for (const [dx, dy] of REFINERY_OFFSETS) {
        const spawned = await spawnOnTile(page, REFINERY, ObjectType.Building, { rx: home.rx + dx, ry: home.ry + dy });
        if (spawned.error) { log(`  ${REFINERY} at +${dx},${dy} refused: ${spawned.error}`); continue; }
        refinery = spawned;
        break;
    }
    expect(refinery !== null, `a ${REFINERY} could be placed near the MCV`, { tried: REFINERY_OFFSETS, home });
    const geometry = await openCast(page, refinery.id);
    log(`  ${REFINERY}#${refinery.id} at ${geometry.tile.rx},${geometry.tile.ry},`
        + ` foundation ${geometry.foundation.width}x${geometry.foundation.height}, pad ${geometry.pad.rx},${geometry.pad.ry}`);

    let buildStatus = geometry.buildStatus;
    for (let poll = 0; poll < BUILDUP_POLLS && buildStatus !== BuildStatus.Ready; poll++) {
        await page.waitForTimeout(250);
        buildStatus = await refineryStatus(page);
    }
    expect(buildStatus === BuildStatus.Ready, 'the refinery finished its build-up', { buildStatus });
    // FreeUnitTrait spawns its War Miner on BuildUp -> Ready; give it a tick to land.
    await untilTick(page, 2);
    const removed = await removeFreeMiners(page);
    log(`  removed the free ${MINER}: ${JSON.stringify(removed)}`);

    const candidates = ORE_OFFSETS.map(([dx, dy]) => ({ rx: geometry.pad.rx + dx, ry: geometry.pad.ry + dy }));
    const cell = orFail(await findOpenCell(page, candidates, [LandType.Clear, LandType.Road, LandType.Rough]),
        'find a bare cell east of the pad');
    const cleared = await clearOre(page, { centre: cell, radius: CLEAR_RADIUS, keep: [], tiberium: LandType.Tiberium });
    log(`  ore cell ${cell.rx},${cell.ry}; ${cleared.removed} map ore overlays removed within ${CLEAR_RADIUS} cells`);
    // A tiberium tree (TerrainType SpawnsTiberium, TiberiumTreeTrait) plants fresh ore around
    // itself on a cooldown: run 2 (2026-12-06) found 5 ore cells inside ring 47 at the leave
    // tick, 48 ticks after the dock-tick clearance, and act 3 never ran. The trees go too.
    const trees = await removeOreTrees(page, cell);
    log(`  ${trees.length} ore-spawning terrain objects removed within ${CLEAR_RADIUS} cells: ${JSON.stringify(trees)}`);
    // OreSpread picks the overlay id from the tile's dx/dy, which findOpenCell does not return.
    const cellDxDy = await page.evaluate(([rx, ry]) => {
        const tile = window.__ra2debug.game.map.tiles.getByMapCoords(rx, ry);
        return { rx, ry, dx: tile.dx, dy: tile.dy };
    }, [cell.rx, cell.ry]);
    const oreCells = withOreIds([cellDxDy]);
    const planted = await plantOre(page, oreCells, ObjectType.Overlay);
    expect(planted.ore === 1, 'the ore cell took its overlay', planted);

    await installTickHook(page);
    await installRecorder(page);

    // ------------------------------------------------------------- framing
    // The miner spawns after the mark, on the planted cell; the box also holds the
    // refinery's surroundings, where act 3's wait cell (RadialTileFinder 1..5) lies.
    const extraTiles = [
        cell,
        { rx: geometry.tile.rx - 2, ry: geometry.tile.ry - 3 },
        { rx: geometry.tile.rx + geometry.foundation.width + 2, ry: geometry.tile.ry + geometry.foundation.height + 2 },
    ];
    const revealed = await revealCast(page, null, { extraTiles });
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding, extraTiles });
        framed.padding = padding;
        if (framed.visible) break;
    }
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, padding: framed.padding, box: framed.box })}`);
    section('framing');
    expect(revealed.clear, 'the refinery and the planted cell are out of the shroud', revealed.shrouded);
    expect(framed.visible, 'the refinery and the planted cell are on screen', framed);

    await markAction(page, { caption: CAPTIONS.act1 });

    // ------------------------------------------------------- act 1: the bales
    section('act 1 -- 5.5g AC-16: bales on one planted cell');
    const miner = await spawnMiner(page, cell);
    log(`  ${MINER}#${miner.id} spawned on ${cell.rx},${cell.ry}`);
    const shown = await revealCast(page, ['miner']);
    expect(shown.clear, 'the miner is out of the shroud', shown.shrouded);
    await untilTick(page, ACT1_BUDGET, {
        pollMs: 100,
        each: async () => (await readRecord(page)).loads.filter((row) => row.ore + row.gems > 0).length >= ACT1_BALES,
    });
    let record = await readRecord(page);
    const bales = record.loads.filter((row) => row.ore + row.gems > 0).slice(0, ACT1_BALES);
    const baleTicks = bales.map((row) => row.tick);
    const baleGaps = gaps(baleTicks);
    const harvesting = record.statuses.find((row) => row.status === HarvesterStatus.Harvesting);
    table('act 1 bales', bales.map((row, index) => ({ bale: index + 1, tick: row.tick, ore: row.ore, gap: index ? baleGaps[index - 1] : '-' })));
    log(`  Harvesting from tick ${harvesting?.tick}; first bale ${baleTicks[0]}`
        + ` (${harvesting ? ticksAndSecs(baleTicks[0] - harvesting.tick) : '-'} after the scan)`);
    expect(bales.length === ACT1_BALES && baleGaps.every((gap) => gap === BALE_GAP),
        `5.5g AC-16 every bale gap on one cell is ${ticksAndSecs(BALE_GAP)}`,
        { gaps: baleGaps, ticks: baleTicks, seconds: baleGaps.map(secs) });

    // ------------------------------------------------------- act 2: the dump
    section('act 2 -- 5.5g AC-17, AC-18: the dock dump of ore and gems');
    const ordered = await loadAndDock(page, CARGO);
    log(`  loaded ${JSON.stringify(ordered)}`);
    await untilTick(page, ACT2_BUDGET, {
        pollMs: 200,
        each: async () => (await readRecord(page)).leaveTick !== null,
    });
    record = await readRecord(page);
    const dockTick = record.dockTick;
    const afterDock = record.credits.filter((row) => dockTick !== null && row.tick > dockTick);
    const deltas = afterDock.map((row) => {
        const before = [...record.credits].reverse().find((earlier) => earlier.tick < row.tick);
        return { at: row.tick - dockTick, tick: row.tick, delta: row.credits - (before?.credits ?? 0) };
    });
    const expectedDeltas = [
        { at: FIRST_DUMP, delta: CARGO.ore * ordered.oreValue },
        { at: GEMS_DUMP, delta: CARGO.gems * ordered.gemsValue },
    ];
    log(`  docked (Unloading) at tick ${dockTick}; ${record.cleared} ore overlays cleared then`
        + ` around ${JSON.stringify(record.scanOrigin)}`);
    table('act 2 credit changes after E', deltas.map((row) => ({ ...row, seconds: secs(row.at) })));
    expect(dockTick !== null && JSON.stringify(deltas.map(({ at, delta }) => ({ at, delta })))
        === JSON.stringify(expectedDeltas),
        `5.5g AC-17 the dump credits ore at E+${FIRST_DUMP} and gems at E+${GEMS_DUMP}`
        + ` (${secs(FIRST_DUMP)}, ${secs(GEMS_DUMP)})`,
        { dockTick, deltas, expected: expectedDeltas });
    const leave = record.leaveTick !== null && dockTick !== null ? record.leaveTick - dockTick : null;
    const undock = record.docked.find((row) => dockTick !== null && row.tick > dockTick && !row.docked);
    // The departure is the harvester status leaving Docking/PreparingToUnload/Unloading.
    // DockTrait.onTick undocks a unit whose tile is not its getDockTile(i). Before 5.5ct the
    // refinery's dock tile was the foundation centre, not the pad ReturnOreTask parks on, so
    // the flag dropped one tick after the dock (E+1); now both read refineryDockMapCoords.
    log(`  left at tick ${record.leaveTick} (E+${leave}); DockTrait undocked at tick ${undock?.tick}`
        + ` (E+${undock && dockTick !== null ? undock.tick - dockTick : '-'})`);
    expect(leave === LEAVE,
        `5.5g AC-18 the emptied miner leaves the dock at E+${LEAVE} (${secs(LEAVE)})`,
        { dockTick, leaveTick: record.leaveTick, leave });
    expect(dockTick !== null && record.leaveTick !== null && (!undock || undock.tick >= record.leaveTick),
        '5.5ct AC-6 the refinery reports the miner docked on every tick of the dump (no undock before it leaves)',
        { dockTick, leaveTick: record.leaveTick, undockTick: undock?.tick ?? null });

    // --------------------------------------------- act 3: LookingForOreSite
    section('act 3 -- 5.5g AC-19: no ore within 48 cells');
    await untilTick(page, ACT3_BUDGET, {
        pollMs: 200,
        each: async () => {
            const now = await readRecord(page);
            return now.statuses.some((row) => row.tick > now.leaveTick && row.status === HarvesterStatus.Idle);
        },
    });
    record = await readRecord(page);
    const fromLeave = record.statuses.filter((row) => row.tick >= record.leaveTick);
    table('act 3 statuses from the leave tick', fromLeave.map((row) => ({ tick: row.tick, status: statusName(row.status), afterLeave: row.tick - record.leaveTick })));
    const looking = fromLeave.find((row) => row.status === HarvesterStatus.LookingForOreSite);
    const idleIndex = fromLeave.findIndex((row) => looking && row.tick > looking.tick && row.status === HarvesterStatus.Idle);
    const idle = idleIndex >= 0 ? fromLeave[idleIndex] : null;
    const between = looking && idle ? fromLeave.filter((row) => row.tick > looking.tick && row.tick < idle.tick) : null;
    log(`  ore cells within ring ${LONG_SCAN_RING} of the scan origin at the leave tick: ${record.oreLeftAtLeave}`);
    expect(record.oreLeftAtLeave === 0, '5.5g AC-19 no ore lies within 48 cells of the scan origin when the miner leaves',
        { oreCells: record.oreLeftAtLeave, origin: record.scanOrigin });
    expect(!!looking && !!idle && idle.tick - looking.tick === LOOKING_TICKS && between.length === 0,
        `5.5g AC-19 the miner holds LookingForOreSite ${ticksAndSecs(LOOKING_TICKS)} before it goes Idle`,
        { lookingTick: looking?.tick ?? null, idleTick: idle?.tick ?? null,
            held: looking && idle ? idle.tick - looking.tick : null, otherStatuses: between });
}
