// Six full War Miners crowd one refinery: none may freeze while it waits its
// turn (yr-ai-harvester-unload-queue-stall AC-2/3/4/8/9).
//
// Why this exists: the play report has an AI harvester that lost its place
// at the refinery and never moved again. The unit tests pin the task logic;
// this scenario is the running game's own answer -- six loaded miners queued
// on one pad, packed on its exit cells, sampled about once a second of game
// time, with a freeze detector that names the miner, its tile and its status
// the moment one of them stops changing while the dock makes no progress.
//
// The crowd shape is the HYPOTHESIS the scene was built to trigger (while A
// unloads, B holds the queueing cell and late arrivals bail CloseEnough on
// the pad's exit cells, so A cannot leave) -- not an established mechanism:
// the unfixed engine did NOT stall under it (all six unloaded in 88.9 s; see
// kflow/wiki/hypothesis-harvester-pad-exit-box.md). The scenario is kept as
// a regression guard over the queue's observable contract, AC-2/3/4/8/9.
//
// The scene: one NAREFN for the local player near the MCV, six HARV spawned
// on the cells east of its foundation (MINER_LAYOUT), each with
// `harvesterTrait.ore` set to Storage and a Dock order on the refinery
// (DockOrder.process pushes ReturnOreTask with explicitOrder=true, so
// HarvesterTooFarDistance does not park anyone). Act 2 spawns three fresh
// miners and a Grizzly beside the one that waits.
//
// Game time is read off `game.currentTick`; the tick rate is read back from
// the running game (`gameSpeedState`, 60/s at speed 6), so every budget below
// is in ticks of that rate and printed next to seconds.
import {
    ObjectType, OrderType, HarvesterStatus,
    caption, markAction, revealCast, frameCast, despawnOwned, spawnOnTile, castAttack, castSelect,
    orFail,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { BuildStatus } from '../../src/game/gameobject/BuildStatus.ts';
import { TiberiumType } from '../../src/engine/type/TiberiumType.ts';

export const description =
    'Regression guard (player miners, Dock orders; the bot reproduction is bot-harvester-stall): six full War Miners crowd one refinery: every one unloads (AC-8), leaves the pad (AC-4), '
    + 'the next reserves the freed dock (AC-3), no waiter blocks the pad exit (AC-2), '
    + 'and a waiter under fire keeps its cycle (AC-9)';

const REFINERY = 'NAREFN';
const MINER = 'HARV';
/**
 * Act 2's shooter: a Grizzly (300 hp, heavy armour, 90mm range 5). A GI died
 * to the miners' return fire before it landed one shot; the Grizzly survives
 * long enough to hit once, and is then removed from the map, because 90mm at 65 a shot
 * would kill a 1000 hp miner well inside the act.
 */
const ATTACKER = 'MTNK';
/** Cells from the victim the shooter spawns at. */
const SHOOTER_GAP = 3;
/** Samples the victim is watched after the shooter is removed: its hp must not fall further. */
const CEASEFIRE_SAMPLES = 3;
/**
 * The crowd. Six miners packed on the cells directly east of the foundation:
 * two columns, x = rx+width (the pad's exit column: the queueing cell and the
 * pad's exit cells) and x = rx+width+1, rows ry..ry+2 -- every cell a waiter
 * or a leaver needs. All six get their Dock order in one tick. This is the
 * shape that boxes the pad in: while A unloads, B holds the queueing cell and
 * the late arrivals bail CloseEnough on the exit cells, so A cannot leave.
 */
const MINER_LAYOUT = [
    [0, 0], [0, 1], [0, 2],   // column rx+width   (queueing cell / exit cells)
    [1, 0], [1, 1], [1, 2],   // column rx+width+1
];
const MINERS = MINER_LAYOUT.length;

/**
 * The budgets, in seconds of game time. They become ticks once the running
 * game has said what it ticks at (`setTickRate`, from `gameSpeedState`): 60/s
 * at speed 6, and an `E2E_GAME_SPEED` override scales every budget and every
 * printed second with it.
 */
const ACT1_SECONDS = 180;
const FREEZE_SECONDS = 30;
const LEAVE_PAD_SECONDS = 10;
const RESERVE_SECONDS = 5;
const ATTACK_SECONDS = 30;
/** Act 2: three fresh miners on the first cells of MINER_LAYOUT; the waiter must show within this. */
const ACT2_MINERS = 3;
const ACT2_WAITER_SECONDS = 10;
const ACT2_SECONDS = 120;
/**
 * AC-2 dwell: a non-holder waiter may cross the pad or an exit cell, not camp
 * on it. Ten seconds, not five: a waiter that loses a strict move re-enters
 * the refinery scan for 5 s (SPEC-HARV-4, HarvesterTrait's LookingForRefinery
 * period) before it is re-tasked, and the sample grain adds up to one period
 * on top (measured 181 ticks under load). A dwell past that is a real camp.
 */
const EXIT_DWELL_SECONDS = 10;

let TICKS_PER_SECOND = 60;
let ACT1_TICKS, FREEZE_TICKS, LEAVE_PAD_TICKS, RESERVE_TICKS, ATTACK_TICKS,
    ACT2_WAITER_TICKS, ACT2_TICKS, EXIT_DWELL_TICKS;
function setTickRate(ticksPerSecond) {
    TICKS_PER_SECOND = ticksPerSecond;
    ACT1_TICKS = ACT1_SECONDS * ticksPerSecond;
    FREEZE_TICKS = FREEZE_SECONDS * ticksPerSecond;
    LEAVE_PAD_TICKS = LEAVE_PAD_SECONDS * ticksPerSecond;
    RESERVE_TICKS = RESERVE_SECONDS * ticksPerSecond;
    ATTACK_TICKS = ATTACK_SECONDS * ticksPerSecond;
    ACT2_WAITER_TICKS = ACT2_WAITER_SECONDS * ticksPerSecond;
    ACT2_TICKS = ACT2_SECONDS * ticksPerSecond;
    EXIT_DWELL_TICKS = EXIT_DWELL_SECONDS * ticksPerSecond;
}
setTickRate(TICKS_PER_SECOND);
const seconds = (ticks) => Number((ticks / TICKS_PER_SECOND).toFixed(1));

/** The reporting period in wall ms; at speed 6 that is about 61 ticks of game time per sample. */
const SAMPLE_MS = 1000;
/** A loaded MovingToRefinery miner counts as a waiter for AC-3 only within this
 *  Chebyshev distance of the pad: ReturnOreTask asks for the reservation once
 *  the harvester is near the refinery, so one still on the road is not queued. */
const WAITER_RADIUS = 6;
/** The refinery build-up has to finish before a Dock order on it is valid. */
const BUILDUP_POLLS = 120;
const CREDITS = 10000;

/** Refinery offsets from the MCV tried in order; the first that spawns wins. */
const REFINERY_OFFSETS = [[-6, 0], [-6, 2], [-7, -1], [-5, 3], [-8, 1], [-6, -3]];

const FRAME_PADDINGS = [0.85, 0.7, 0.55, 0.45, 0.35];

/** A miner that is on the pad paying in, or about to. */
const ON_PAD = [HarvesterStatus.Docking, HarvesterStatus.PreparingToUnload, HarvesterStatus.Unloading];

// ------------------------------------------------------------------- staging

const mcvTile = (page) => page.evaluate(() => {
    const anchor = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) throw new Error('the local player owns no spawned unit to anchor the scene on');
    return { rx: anchor.tile.rx, ry: anchor.tile.ry };
});

/** Start the cast the way spawnCast would, so castAttack finds `game`. */
const openCast = (page) => page.evaluate(() => {
    window.__e2eCast = { game: window.__ra2debug.game };
    return true;
});

const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    const cast = window.__e2eCast;
    if (Array.isArray(cast[name])) cast[name].push(object);
    else cast[name] = object;
    return { key: name, id: object.id, name: object.name, tile: `${object.tile.rx},${object.tile.ry}` };
}, [key, id]);

/** The refinery's foundation, pad cell and the three exit cells east of it. */
const refineryGeometry = (page) => page.evaluate(() => {
    const refinery = window.__e2eCast.refinery;
    const foundation = refinery.getFoundation();
    // ReturnOreTask.findRefineryDockingTile: the canonical pad is the east
    // column's middle row of the foundation.
    const pad = {
        rx: refinery.tile.rx + foundation.width - 1,
        ry: refinery.tile.ry + Math.floor(foundation.height / 2),
    };
    const exits = [-1, 0, 1].map((dy) => ({ rx: pad.rx + 1, ry: pad.ry + dy }));
    const dockTiles = refinery.dockTrait.getAllDockTiles().map((tile) => ({ rx: tile.rx, ry: tile.ry }));
    return {
        tile: { rx: refinery.tile.rx, ry: refinery.tile.ry },
        foundation: { width: foundation.width, height: foundation.height },
        pad, exits, dockTiles,
        queueingCell: refinery.art.queueingCell
            ? { x: refinery.art.queueingCell.x, y: refinery.art.queueingCell.y } : null,
        buildStatus: refinery.buildStatus,
    };
});

const refineryStatus = (page) => page.evaluate(() => window.__e2eCast.refinery.buildStatus);

/** Fill every miner, bring the house to a known balance, and order the dock. */
const loadAndOrder = (page, refineryId, orderType) => page.evaluate(([targetId, order, credits, ore]) => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    debug.localPlayer.credits = credits;
    const loaded = cast.miners.map((miner) => {
        miner.harvesterTrait.ore = miner.rules.storage;
        miner.harvesterTrait.gems = 0;
        return { id: miner.id, ore: miner.harvesterTrait.ore, storage: miner.rules.storage,
            hp: miner.healthTrait.getHitPoints(), dock: miner.rules.dock };
    });
    debug.actionsApi.orderUnits(cast.miners.map((miner) => miner.id), order, targetId);
    const oreValue = debug.game.rules.getTiberium(ore).value;
    return { loaded, credits: debug.localPlayer.credits, oreValue };
}, [refineryId, orderType, CREDITS, TiberiumType.Ore]);

// -------------------------------------------------------------------- probes

/** One row per sample: the miners, the dock and the house, all off the sim. */
const queueProbe = () => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const refinery = cast.refinery;
    const dock = refinery.dockTrait;
    const docks = dock.getAllDockTiles().length;
    const reserved = [];
    for (let i = 0; i < docks; i++) if (dock.hasReservedDockAt(i)) reserved.push(i);
    const docked = dock.getDockedUnits().map((unit) => unit.id);
    // `reservedDocks` is a private field on the TS side; at runtime it is the
    // array the reservation api reads, and it is the only place that says WHO
    // holds the reservation.
    const reservedBy = (dock.reservedDocks ?? []).map((unit) => unit?.id ?? null);
    const miners = cast.miners.map((miner) => ({
        id: miner.id,
        alive: miner.isSpawned && !miner.isDestroyed,
        rx: miner.tile.rx,
        ry: miner.tile.ry,
        status: miner.harvesterTrait.status,
        ore: miner.harvesterTrait.ore,
        hp: miner.healthTrait.getHitPoints(),
        tasks: miner.unitOrderTrait.getTasks().length,
        reserved: dock.hasReservedDockForUnit(miner),
        docked: dock.isDocked(miner),
    }));
    const attacker = cast.shooter;
    return {
        tick: game.currentTick,
        miners,
        reserved, reservedBy, docked,
        available: dock.getAvailableDockCount(),
        credits: debug.localPlayer.credits,
        attacker: attacker ? {
            alive: attacker.isSpawned && !attacker.isDestroyed,
            rx: attacker.tile.rx, ry: attacker.tile.ry,
            hp: attacker.healthTrait.getHitPoints(),
            attacking: attacker.isSpawned && attacker.unitOrderTrait.getTasks().some(task => task instanceof attacker.e2eAttackTask),
        } : null,
    };
};

const readQueue = (page) => page.evaluate(queueProbe);

const statusName = (status) => HarvesterStatus[status] ?? String(status);

/** Flatten one sample into a printable row per miner. */
const minerRows = (row) => row.miners.map((miner) => ({
    t: row.t, tick: row.tick, id: miner.id, tile: `${miner.rx},${miner.ry}`,
    status: statusName(miner.status), ore: miner.ore, hp: miner.hp,
    reserved: miner.reserved, docked: miner.docked,
}));

const everyNth = (rows, step) => rows
    .filter((row, index) => index % step === 0 || index === rows.length - 1);

const sameCell = (a, b) => a.rx === b.rx && a.ry === b.ry;

/**
 * The freeze detector. A miner that still carries ore and whose tile AND
 * status have not changed for FREEZE_TICKS is frozen ONLY IF the dock made no
 * progress over that same window -- the holder (`reservedBy`) and the docked
 * set never changed. A parked waiter legitimately sits still in
 * MovingToRefinery for its whole wait, and the sixth of six waits 25-30 s in
 * a healthy queue; what marks the bug is everyone standing while the dock
 * goes nowhere. Returns the first frozen miner, or null; still miners whose
 * dock did move are kept in `stillMiners` for diagnosis.
 */
const stillMiners = [];
function frozenMiner(rows) {
    const last = rows[rows.length - 1];
    if (!last.miners.some((miner) => miner.ore > 0)) return null;
    for (const miner of last.miners) {
        if (miner.ore === 0 || !miner.alive) continue;
        // Walk back to the last sample where this miner looked different.
        let since = last.tick;
        let sinceIndex = rows.length - 1;
        for (let index = rows.length - 2; index >= 0; index--) {
            const earlier = rows[index].miners.find((entry) => entry.id === miner.id);
            if (!earlier || !sameCell(earlier, miner) || earlier.status !== miner.status) break;
            since = rows[index].tick;
            sinceIndex = index;
        }
        const still = last.tick - since;
        if (still < FREEZE_TICKS) continue;
        const dockStates = new Set(rows.slice(sinceIndex)
            .map((row) => JSON.stringify([row.reservedBy, row.docked])));
        const report = {
            id: miner.id, tile: `${miner.rx},${miner.ry}`, status: statusName(miner.status),
            ore: miner.ore, stillTicks: still, stillSeconds: seconds(still),
            sinceTick: since, dockStatesSeen: dockStates.size,
        };
        if (dockStates.size > 1) {
            if (!stillMiners.some((entry) => entry.id === miner.id && entry.sinceTick === since)) {
                stillMiners.push(report);
            }
            continue;
        }
        return report;
    }
    return null;
}

/** A loaded miner queued near the pad: the AC-3 waiter, and act 2's victim. */
const isLoadedWaiter = (miner, pad) => miner.ore > 0 && !miner.reserved && !miner.docked
    && (miner.status === HarvesterStatus.MovingToRefinery
        || miner.status === HarvesterStatus.LookingForRefinery)
    && Math.max(Math.abs(miner.rx - pad.rx), Math.abs(miner.ry - pad.ry)) <= WAITER_RADIUS;

/**
 * AC-3 as a state: the maximal runs of consecutive samples in which the dock
 * is free while a loaded miner is heading for it, and the holder changes seen.
 * A run's end is the first non-free sample (or the last sample, marked open).
 */
function freeDockRuns(rows, pad) {
    const freeRuns = [];
    const reReservations = [];
    let open = null;
    let lastHolder = null;
    for (const row of rows) {
        const waiters = row.miners.filter((miner) => miner.ore > 0
            && miner.status === HarvesterStatus.MovingToRefinery
            && Math.max(Math.abs(miner.rx - pad.rx), Math.abs(miner.ry - pad.ry)) <= WAITER_RADIUS);
        // (AC-3 keeps its own predicate: the holder counts as served, and a
        // LookingForRefinery miner is re-scanning rather than queued.)
        const holder = row.reservedBy.find((id) => id !== null) ?? null;
        if (holder !== null && holder !== lastHolder) {
            reReservations.push({ tick: row.tick, from: lastHolder, to: holder });
        }
        if (holder !== null) lastHolder = holder;
        const free = row.available > 0 && holder === null && waiters.length > 0;
        if (free && !open) {
            open = { startTick: row.tick, endTick: null, waitersWithOre: waiters.map((miner) => miner.id), nextHolder: null };
        } else if (!free && open) {
            open.endTick = row.tick;
            open.ticks = row.tick - open.startTick;
            open.seconds = seconds(open.ticks);
            open.nextHolder = holder;
            freeRuns.push(open);
            open = null;
        }
    }
    if (open) {
        const last = rows[rows.length - 1];
        open.endTick = `${last.tick} (open)`;
        open.ticks = last.tick - open.startTick;
        open.seconds = seconds(open.ticks);
        freeRuns.push(open);
    }
    return { freeRuns, reReservations };
}

/**
 * AC-2 as a dwell: for every miner that is a non-holder waiter (ore > 0, not
 * the reservation holder, MovingToRefinery or LookingForRefinery), the maximal
 * runs of consecutive samples on the same forbidden cell.
 */
function exitDwells(rows, forbidden) {
    const dwells = [];
    const open = new Map();
    const close = (id, endTick) => {
        const run = open.get(id);
        if (!run) return;
        run.endTick = endTick;
        run.ticks = endTick - run.startTick;
        run.seconds = seconds(run.ticks);
        dwells.push(run);
        open.delete(id);
    };
    for (const row of rows) {
        for (const miner of row.miners) {
            const waiter = miner.ore > 0 && !miner.reserved && !miner.docked
                && (miner.status === HarvesterStatus.MovingToRefinery
                    || miner.status === HarvesterStatus.LookingForRefinery);
            const onForbidden = waiter && forbidden.some((cell) => sameCell(cell, miner));
            const tile = `${miner.rx},${miner.ry}`;
            const run = open.get(miner.id);
            if (run && (!onForbidden || run.tile !== tile)) close(miner.id, row.tick);
            if (onForbidden && !open.has(miner.id)) {
                open.set(miner.id, { id: miner.id, tile, status: statusName(miner.status),
                    startTick: row.tick, endTick: null });
            }
        }
    }
    const last = rows[rows.length - 1];
    for (const id of [...open.keys()]) close(id, last.tick);
    return dwells;
}

/**
 * Take the shooter off the map. The local player's action queue cannot order
 * an enemy unit and no move task can be built from this side of the bridge,
 * so the one deterministic way to stop its fire is to unspawn it -- the way
 * slave-miner-economy despawns what would keep acting.
 */
const removeShooter = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const shooter = cast.shooter;
    if (!shooter || !shooter.isSpawned) return { removed: false };
    shooter.unitOrderTrait.cancelAllTasks();
    cast.game.unspawnObject(shooter);
    shooter.dispose?.();
    return { removed: true, id: shooter.id };
});

/** Sample the queue every SAMPLE_MS until `until(rows)` or the tick budget runs out. */
async function watchQueue(page, { budgetTicks, until, each = null }) {
    const rows = [];
    const first = await readQueue(page);
    const startTick = first.tick;
    for (;;) {
        await page.waitForTimeout(SAMPLE_MS);
        const row = await readQueue(page);
        row.t = seconds(row.tick - startTick);
        rows.push(row);
        if (each) await each(row, rows);
        if (until(row, rows)) return rows;
        if (row.tick - startTick >= budgetTicks) return rows;
    }
}

// ----------------------------------------------------------------------- run

export async function run({ page, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    setTickRate(speed.ticksPerSecond);
    log(`  game speed ${speed.speed} (lobby ${speed.lobbySpeed}): ${TICKS_PER_SECOND} ticks/s;`
        + ` freeze ${FREEZE_TICKS} ticks, act 1 ${ACT1_TICKS} ticks`);
    section('staging one refinery and six full miners');
    const home = await mcvTile(page);
    await openCast(page);
    const at = (dx, dy) => ({ rx: home.rx + dx, ry: home.ry + dy });

    let refinery = null;
    for (const [dx, dy] of REFINERY_OFFSETS) {
        const spawned = await spawnOnTile(page, REFINERY, ObjectType.Building, at(dx, dy));
        if (spawned.error) { log(`  ${REFINERY} at +${dx},${dy} refused: ${spawned.error}`); continue; }
        refinery = spawned;
        break;
    }
    expect(refinery !== null, `a ${REFINERY} could be placed near the MCV`, { tried: REFINERY_OFFSETS, home });
    await addToCast(page, 'refinery', refinery.id);
    const geometry = await refineryGeometry(page);
    log(`  ${REFINERY}#${refinery.id} at ${geometry.tile.rx},${geometry.tile.ry}`
        + ` foundation ${geometry.foundation.width}x${geometry.foundation.height};`
        + ` pad ${geometry.pad.rx},${geometry.pad.ry}; dock tiles ${JSON.stringify(geometry.dockTiles)};`
        + ` queueing cell ${JSON.stringify(geometry.queueingCell)}`);

    // The miners: MINER_LAYOUT, packed against the foundation's east edge.
    await page.evaluate(() => { window.__e2eCast.miners = []; });
    const eastEdge = geometry.tile.rx + geometry.foundation.width;
    const spawnedMiners = [];
    for (let index = 0; index < MINERS; index++) {
        const [dx, dy] = MINER_LAYOUT[index];
        const tile = { rx: eastEdge + dx, ry: geometry.tile.ry + dy };
        const miner = orFail(await spawnOnTile(page, MINER, ObjectType.Vehicle, tile), `spawn ${MINER} #${index}`);
        await addToCast(page, 'miners', miner.id);
        spawnedMiners.push(miner);
    }
    log(`  miners ${spawnedMiners.map((miner) => `#${miner.id}@${miner.tile.rx},${miner.tile.ry}`).join(' ')}`);

    // The build-up has to finish before DockOrder.isValid accepts the refinery.
    let buildStatus = geometry.buildStatus;
    for (let poll = 0; poll < BUILDUP_POLLS && buildStatus !== BuildStatus.Ready; poll++) {
        await page.waitForTimeout(250);
        buildStatus = await refineryStatus(page);
    }
    expect(buildStatus === BuildStatus.Ready, 'the refinery finished its build-up', { buildStatus });

    // ------------------------------------------------------------- framing
    const revealed = await revealCast(page);
    log(`  revealed ${JSON.stringify(revealed.members)}`);
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding });
        framed.padding = padding;
        log(`  framed at padding ${padding}: ${JSON.stringify(framed)}`);
        if (framed.visible) break;
    }
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed.shrouded);
    expect(framed.visible, 'every actor is on screen (any map-edge clamp stayed inside the slack)', framed);
    await castSelect(page, 'miners');

    await markAction(page, {
        caption: 'harvester-unload-queue -- AC-8: six full War Miners crowd one refinery, none may freeze',
    });

    // ------------------------------------------------------- act 1: the queue
    const ordered = await loadAndOrder(page, refinery.id, OrderType.Dock);
    log(`  loaded ${JSON.stringify(ordered.loaded)}; credits ${ordered.credits}; ore value ${ordered.oreValue}`);
    const storage = ordered.loaded[0].storage;
    expect(ordered.loaded.every((miner) => miner.ore === storage && storage > 0),
        `every miner carries Storage (${storage}) bails of ore`, ordered.loaded);
    expect(ordered.loaded.every((miner) => miner.dock.includes(REFINERY)),
        `${MINER} may dock at ${REFINERY} (rules Dock=)`, ordered.loaded[0].dock);

    let frozen = null;
    const captionShown = new Set();
    const leavePad = new Map();
    const padTile = geometry.pad;

    const rows = await watchQueue(page, {
        budgetTicks: ACT1_TICKS,
        each: async (row, all) => {
            const previous = all.length > 1 ? all[all.length - 2] : null;
            // AC-3: the dock frees (a docked miner left, or the pad emptied);
            // the next waiter must hold the reservation within RESERVE_TICKS.
            if (previous && previous.docked.length > 0 && row.docked.length === 0
                && row.miners.some((miner) => miner.ore > 0) && !captionShown.has('ac3')) {
                captionShown.add('ac3');
                await caption(page, 'AC-3: dock freed, next miner reserves it within 5 s');
            }
            // AC-4: a miner that just emptied must be off the pad within LEAVE_PAD_TICKS.
            for (const miner of row.miners) {
                const before = previous?.miners.find((entry) => entry.id === miner.id);
                if (before && before.ore > 0 && miner.ore === 0) {
                    leavePad.set(miner.id, { emptiedAt: row.tick, leftAt: null });
                    if (!captionShown.has('ac4')) {
                        captionShown.add('ac4');
                        await caption(page, 'AC-4: an emptied miner leaves the pad within 10 s');
                    }
                }
                const record = leavePad.get(miner.id);
                if (record && record.leftAt === null && !sameCell(miner, padTile)) record.leftAt = row.tick;
            }
            frozen = frozenMiner(all);
        },
        // Stop only once the last miner is off the pad too: a run that stops
        // on the emptying sample cannot see the departure AC-4 asks for.
        until: (row) => frozen !== null
            || (row.miners.every((miner) => miner.ore === 0)
                && [...leavePad.values()].every((record) => record.leftAt !== null)),
    });
    table('  the queue, per miner', everyNth(rows, 3).flatMap(minerRows),
        ['t', 'tick', 'id', 'tile', 'status', 'ore', 'hp', 'reserved', 'docked']);
    table('  the dock', everyNth(rows, 3).map((row) => ({
        t: row.t, tick: row.tick, docked: row.docked, reservedBy: row.reservedBy,
        available: row.available, credits: row.credits,
    })), ['t', 'tick', 'docked', 'reservedBy', 'available', 'credits']);

    const last = rows[rows.length - 1];
    section('the Dock order took (staging check)');
    const early = rows[Math.min(2, rows.length - 1)];
    expect(early.miners.every((miner) => miner.status !== HarvesterStatus.Idle
        && miner.status !== HarvesterStatus.LookingForOreSite && miner.status !== HarvesterStatus.Harvesting),
        'every miner is heading for the refinery by the third sample after the order',
        minerRows(early));

    section('AC-8: no miner freezes; every miner unloads');
    table('  still miners whose dock kept moving (diagnosis, not a failure)', stillMiners,
        ['id', 'tile', 'status', 'ore', 'sinceTick', 'stillTicks', 'stillSeconds', 'dockStatesSeen']);
    expect(frozen === null,
        `no loaded miner stood still for ${seconds(FREEZE_TICKS)} s (${FREEZE_TICKS} ticks) while the dock made no progress (AC-8)`,
        frozen ?? { samples: rows.length, stillButServed: stillMiners.length });
    expect(last.miners.every((miner) => miner.ore === 0),
        `all ${MINERS} miners reached ore 0 within ${seconds(ACT1_TICKS)} s (${ACT1_TICKS} ticks) (AC-8)`,
        { elapsed: `${last.t} s (${Math.round(last.t * TICKS_PER_SECOND)} ticks)`,
          miners: last.miners.map((miner) => ({ id: miner.id, ore: miner.ore, status: statusName(miner.status) })) });
    const paid = MINERS * storage * ordered.oreValue;
    expect(last.credits >= CREDITS + paid,
        `the house was paid for every load (${MINERS} x ${storage} x ${ordered.oreValue} = ${paid}) (AC-8)`,
        { before: CREDITS, after: last.credits, paid });

    section('AC-4: an emptied miner leaves the pad');
    const departures = [...leavePad.entries()].map(([id, record]) => ({
        id, emptiedAt: record.emptiedAt, leftAt: record.leftAt,
        ticks: record.leftAt === null ? null : record.leftAt - record.emptiedAt,
        seconds: record.leftAt === null ? null : seconds(record.leftAt - record.emptiedAt),
    }));
    table('  departures', departures, ['id', 'emptiedAt', 'leftAt', 'ticks', 'seconds']);
    expect(departures.length === MINERS, 'every miner was seen emptying', { seen: departures.length });
    const lastTick = rows[rows.length - 1].tick;
    const stuck = departures.filter((entry) => entry.ticks === null
        ? lastTick - entry.emptiedAt >= LEAVE_PAD_TICKS   // never left before the budget ended
        : entry.ticks > LEAVE_PAD_TICKS);
    expect(stuck.length === 0,
        `each emptied miner was off the pad within ${seconds(LEAVE_PAD_TICKS)} s (${LEAVE_PAD_TICKS} ticks) (AC-4)`,
        stuck.length ? { stuck, lastTick } : departures);

    section('AC-3: a free dock with waiters is reserved again promptly');
    // Samples land every few seconds of game time (page.evaluate cost), so a
    // free->reserved transition usually falls between two of them and cannot
    // be counted. What CAN be measured is how long the dock is SEEN free while
    // a loaded miner is heading for it: every maximal run of consecutive
    // samples with the dock free (available > 0, nobody reserved) and at least
    // one MovingToRefinery miner with ore within WAITER_RADIUS of the pad.
    // The slack is one sample period (~1 s of game time at speed 6, ~61 ticks
    // as measured), because a run's true start is anywhere inside the gap
    // before its first sample.
    const { freeRuns, reReservations } = freeDockRuns(rows, padTile);
    const samplePeriod = rows.length > 1
        ? Math.max(...rows.slice(1).map((row, index) => row.tick - rows[index].tick)) : 0;
    table('  free-dock runs with waiters', freeRuns,
        ['startTick', 'endTick', 'ticks', 'seconds', 'waitersWithOre', 'nextHolder']);
    expect(reReservations.length > 0,
        'at least one re-reservation was observed (the reserved holder changed) (AC-3)',
        { holders: reReservations });
    const slow = freeRuns.filter((run) => run.ticks > RESERVE_TICKS + samplePeriod);
    expect(slow.length === 0,
        `the dock was never seen free with a loaded waiter for more than ${seconds(RESERVE_TICKS)} s`
        + ` (${RESERVE_TICKS} ticks) plus one sample period of slack (${samplePeriod} ticks) (AC-3)`,
        slow.length ? { slow, samplePeriod } : { runs: freeRuns.length, samplePeriod });

    section('AC-2: no waiter camps on the pad or its exit');
    // A dwell rule, not a presence rule: the reservation holder drives onto
    // the pad through these cells, and a waiter crosses them on its way to a
    // queueing tile -- both are transients. What AC-2 forbids is a non-holder
    // parked there: consecutive samples on the same forbidden tile.
    const dwells = exitDwells(rows, [padTile, ...geometry.exits]);
    table('  dwell runs of non-holder waiters on the pad / exit cells', dwells,
        ['id', 'tile', 'status', 'startTick', 'endTick', 'ticks', 'seconds']);
    const camping = dwells.filter((run) => run.ticks > EXIT_DWELL_TICKS + samplePeriod);
    expect(camping.length === 0,
        `no non-holder waiting miner stayed on the pad ${padTile.rx},${padTile.ry} or its exit cells`
        + ` ${geometry.exits.map((cell) => `${cell.rx},${cell.ry}`).join(' ')} for more than`
        + ` ${seconds(EXIT_DWELL_TICKS)} s (${EXIT_DWELL_TICKS} ticks) plus one sample period of slack`
        + ` (${samplePeriod} ticks) (AC-2)`,
        camping.length ? { camping, samplePeriod } : { dwells: dwells.length, samples: rows.length });

    // ------------------------------------------------ act 2: a waiter under fire
    // The waiting state is manufactured, not hoped for: the act-1 miners have
    // scattered into the ore field by now, so three FRESH full miners go on
    // the first free cells of MINER_LAYOUT and get one Dock order together.
    // The first six have finished their checks and are now mining off camera.
    await despawnOwned(page, spawnedMiners.map(miner => miner.id));
    await page.evaluate(() => { window.__e2eCast.miners = []; });
    section('AC-9: a waiting miner under fire keeps its cycle');
    const act2Cells = MINER_LAYOUT.map(([dx, dy]) => ({ rx: eastEdge + dx, ry: geometry.tile.ry + dy }));
    const freeCells = await page.evaluate((cells) => {
        const game = window.__ra2debug.game;
        return cells.filter((cell) => {
            const tile = game.map.tiles.getByMapCoords(cell.rx, cell.ry);
            return tile && !game.map.tileOccupation.getGroundObjectsOnTile(tile)
                .some((object) => object.isUnit?.() || object.isBuilding?.());
        });
    }, act2Cells);
    const reloaded = [];
    for (const cell of freeCells) {
        if (reloaded.length === ACT2_MINERS) break;
        const miner = await spawnOnTile(page, MINER, ObjectType.Vehicle, cell);
        if (miner.error) { log(`  act-2 ${MINER} at ${cell.rx},${cell.ry} refused: ${miner.error}`); continue; }
        await addToCast(page, 'miners', miner.id);
        await page.evaluate((id) => {
            const cast = window.__e2eCast;
            (cast.act2Miners ??= []).push(cast.game.getObjectById(id));
        }, miner.id);
        reloaded.push(miner.id);
    }
    expect(reloaded.length === ACT2_MINERS,
        `${ACT2_MINERS} fresh act-2 miners spawned on free MINER_LAYOUT cells`,
        { spawned: reloaded, freeCells });
    const act2Revealed = await revealCast(page, ['refinery', 'act2Miners']);
    let act2Framed;
    for (const padding of FRAME_PADDINGS) {
        act2Framed = await frameCast(page, null, { padding });
        if (act2Framed.visible) break;
    }
    expect(act2Revealed.clear, 'the act-2 miners are out of the shroud', act2Revealed.shrouded);
    expect(act2Framed.visible, 'the act-2 miners are on screen', act2Framed);
    await castSelect(page, 'act2Miners');
    await caption(page, 'AC-9: a waiting miner takes fire and keeps its cycle');
    const act2Loaded = await page.evaluate(([targetId, order]) => {
        const debug = window.__ra2debug;
        const cast = window.__e2eCast;
        for (const miner of cast.act2Miners) {
            miner.harvesterTrait.ore = miner.rules.storage;
            miner.harvesterTrait.gems = 0;
        }
        debug.actionsApi.orderUnits(cast.act2Miners.map((miner) => miner.id), order, targetId);
        return cast.act2Miners.map((miner) => ({ id: miner.id, ore: miner.harvesterTrait.ore,
            tile: `${miner.tile.rx},${miner.tile.ry}` }));
    }, [refinery.id, OrderType.Dock]);
    log(`  act-2 miners loaded and Dock-ordered ${JSON.stringify(act2Loaded)}`);

    // The first sample where one of the three holds the dock and another is a
    // loaded waiter near the pad (the AC-3 predicate) names the victim.
    const isReloadedWaiter = (miner) => reloaded.includes(miner.id) && isLoadedWaiter(miner, padTile);
    const act2StartTick = (await readQueue(page)).tick;
    const waiting = await watchQueue(page, {
        budgetTicks: ACT2_WAITER_TICKS,
        until: (row) => row.miners.some(isReloadedWaiter)
            && row.miners.some((miner) => reloaded.includes(miner.id) && (miner.docked || miner.reserved)),
    });
    const waitRow = waiting[waiting.length - 1];
    const victim = waitRow.miners.find(isReloadedWaiter);
    expect(!!victim,
        `one reloaded miner is waiting within ${WAITER_RADIUS} cells of the pad while the other holds the dock`
        + ' (AC-9 precondition)',
        { pad: padTile, lastRows: waiting.slice(-3).flatMap(minerRows) });
    const victimIndex = await page.evaluate((id) =>
        window.__e2eCast.miners.findIndex((miner) => miner.id === id), victim.id);
    await page.evaluate((index) => { window.__e2eCast.victim = window.__e2eCast.miners[index]; }, victimIndex);

    // The shooter: a Grizzly SHOOTER_GAP cells from the waiter, on the side
    // away from the foundation, so it opens fire where the waiter stands
    // rather than driving in from the frame's edge.
    const away = {
        x: Math.sign(victim.rx - (geometry.tile.rx + geometry.foundation.width / 2)) || 1,
        y: Math.sign(victim.ry - (geometry.tile.ry + geometry.foundation.height / 2)) || 0,
    };
    let shooter = null;
    const g = SHOOTER_GAP;
    for (const [dx, dy] of [[g * away.x, 0], [0, g * (away.y || 1)], [0, -g * (away.y || 1)], [-g * away.x, 0]]) {
        const clear = await page.evaluate(({ rx, ry, dx, dy, g }) => {
            const { map } = window.__ra2debug.game;
            const origin = map.tiles.getByMapCoords(rx, ry);
            for (let i = 1; i <= g; i++) {
                const tile = map.tiles.getByMapCoords(rx + i * dx / g, ry + i * dy / g);
                if (!tile || tile.z !== origin.z || tile.rampType !== 0
                    || map.getGroundObjectsOnTile(tile).some(obj => !obj.isSmudge()
                        && !(obj.isOverlay() && obj.isTiberium()))) return false;
            }
            return true;
        }, { rx: victim.rx, ry: victim.ry, dx, dy, g });
        if (!clear) continue;
        const spawned = await spawnOnTile(page, ATTACKER, ObjectType.Vehicle,
            { rx: victim.rx + dx, ry: victim.ry + dy }, { house: 'enemy' });
        if (spawned.error) { log(`  ${ATTACKER} at +${dx},${dy} from the waiter refused: ${spawned.error}`); continue; }
        shooter = spawned;
        break;
    }
    expect(shooter !== null, `a ${ATTACKER} could be placed ${SHOOTER_GAP} cells from the waiter`, { victim, away });
    await addToCast(page, 'shooter', shooter.id);
    await page.evaluate(async () => {
        const cast = window.__e2eCast;
        const health = cast.shooter.healthTrait;
        health.maxHitPoints = 3000;
        health.setInitialHitPoints(health.maxHitPoints);
        cast.shooter.e2eAttackTask = (await import('/src/game/gameobject/task/AttackTask.ts')).AttackTask;
    });
    log(`  shooter ${shooter.name}#${shooter.id} at ${shooter.tile.rx},${shooter.tile.ry}`);
    const revealedAgain = await revealCast(page, ['refinery', 'miners', 'shooter']);
    let framedAgain = await frameCast(page, null, { padding: framed.padding });
    if (!framedAgain.visible) {
        for (const padding of FRAME_PADDINGS) {
            framedAgain = await frameCast(page, null, { padding });
            log(`  re-framed at padding ${padding}: ${JSON.stringify(framedAgain)}`);
            if (framedAgain.visible) break;
        }
    }
    expect(revealedAgain.clear, 'the shooter and the cast are out of the shroud', revealedAgain.shrouded);
    expect(framedAgain.visible, 'the shooter and the cast are on screen', framedAgain);

    await castSelect(page, ['victim', 'shooter']);
    const weapon = await castAttack(page, 'shooter', 'victim');
    log(`  ${ATTACKER}#${shooter.id} fires ${weapon} at miner #${victim.id} waiting at ${victim.rx},${victim.ry}`
        + ` (${statusName(victim.status)}, hp ${victim.hp})`);

    const startHp = victim.hp;
    let firstHitTick = null;
    let movedAfterHit = false;
    let samplesAfterHit = 0;
    const hpAfterHit = [];
    const victimNow = (row) => row.miners.find((miner) => miner.id === victim.id);
    const underFire = await watchQueue(page, {
        budgetTicks: 2 * ATTACK_TICKS,
        each: async (row, all) => {
            frozen = frozenMiner(all);
            const now = victimNow(row);
            if (firstHitTick === null && now.hp < startHp) {
                firstHitTick = row.tick;
                // One hit is the whole point; a Grizzly left firing would kill
                // the miner inside the act (90mm is 65 a shot). It is removed
                // from the map on this sample, and the victim's hp is watched
                // for CEASEFIRE_SAMPLES more samples to prove the fire stopped.
                const removed = await removeShooter(page);
                log(`  first hit at tick ${row.tick} (hp ${now.hp}); the ${ATTACKER} is removed: ${JSON.stringify(removed)}`);
            } else if (firstHitTick === null && row.attacker?.alive && !row.attacker.attacking) {
                // Keep the pressure on until the hit: a unit that lost its
                // target order idles.
                await castAttack(page, 'shooter', 'victim');
            } else if (firstHitTick !== null) {
                samplesAfterHit++;
                hpAfterHit.push({ tick: row.tick, hp: now.hp });
            }
            if (firstHitTick !== null && (!sameCell(now, victim) || now.status !== victim.status)) {
                movedAfterHit = true;
            }
        },
        // The 30 s budget counts from the first hit; a shooter that never
        // lands one is given the same 30 s from the start. After the hit the
        // watch runs at least CEASEFIRE_SAMPLES samples for the ceasefire check.
        until: (row) => frozen !== null
            || (firstHitTick === null && row.t * TICKS_PER_SECOND >= ATTACK_TICKS)
            || (firstHitTick !== null && samplesAfterHit >= CEASEFIRE_SAMPLES
                && (movedAfterHit || victimNow(row).ore === 0
                    || row.tick - firstHitTick >= ATTACK_TICKS)),
    });
    table('  the miner under fire', underFire.map((row) => {
        const now = row.miners.find((miner) => miner.id === victim.id);
        return { t: row.t, tick: row.tick, tile: `${now.rx},${now.ry}`, status: statusName(now.status),
            ore: now.ore, hp: now.hp, reserved: now.reserved, docked: now.docked,
            attackerHp: row.attacker?.hp ?? null, attackerAlive: row.attacker?.alive ?? null };
    }), ['t', 'tick', 'tile', 'status', 'ore', 'hp', 'reserved', 'docked', 'attackerHp', 'attackerAlive']);

    const hit = firstHitTick !== null;
    const moved = movedAfterHit;
    const finalVictim = underFire[underFire.length - 1].miners.find((miner) => miner.id === victim.id);
    expect(hit, `the ${ATTACKER} actually hit the waiting miner (AC-9 precondition)`,
        { startHp, minHp: Math.min(...underFire.map((row) => row.miners.find((miner) => miner.id === victim.id).hp)) });
    expect(finalVictim.alive, 'the miner survived the fire (the shooter was removed after its first hit)',
        { hp: finalVictim.hp, startHp });
    const ceasefire = hpAfterHit.slice(0, CEASEFIRE_SAMPLES);
    expect(ceasefire.length >= 2 && ceasefire[0].hp <= ceasefire[ceasefire.length - 1].hp,
        `the victim's hp stopped falling once the ${ATTACKER} was removed`
        + ` (the sample after the hit vs ${CEASEFIRE_SAMPLES - 1} samples later)`,
        { hpAfterHit: ceasefire });
    expect(moved,
        `the attacked waiter changed tile or status within ${seconds(ATTACK_TICKS)} s (${ATTACK_TICKS} ticks) of the first hit (AC-9)`,
        { firstHitTick, lastTick: underFire[underFire.length - 1].tick, from: { tile: `${victim.rx},${victim.ry}`, status: statusName(victim.status) },
          to: { tile: `${finalVictim.rx},${finalVictim.ry}`, status: statusName(finalVictim.status) } });
    expect(frozen === null, 'and the freeze detector stayed quiet under fire (AC-9)', frozen ?? { samples: underFire.length });

    // The act ends with the cycle complete: all three act-2 miners paid in.
    // "Paid in" is the FIRST sample a miner is seen at ore 0 -- the end state
    // is no use, exactly as in act 1: a miner that unloaded early is back on
    // the ore field with fresh bails by the time the last one empties.
    await caption(page, 'AC-9: the three act-2 miners finish their cycle');
    const firstZero = new Map();
    const noteZeros = (row) => {
        for (const miner of row.miners) {
            if (reloaded.includes(miner.id) && miner.ore === 0 && !firstZero.has(miner.id)) {
                firstZero.set(miner.id, row.tick);
            }
        }
    };
    for (const row of [...waiting, ...underFire]) noteZeros(row);
    const act2Rows = await watchQueue(page, {
        budgetTicks: ACT2_TICKS,
        each: (row, all) => { frozen = frozenMiner(all); noteZeros(row); },
        until: () => frozen !== null || firstZero.size === reloaded.length,
    });
    const act2Last = act2Rows[act2Rows.length - 1] ?? underFire[underFire.length - 1];
    const act2Final = act2Last.miners.filter((miner) => reloaded.includes(miner.id));
    const zeros = reloaded.map((id) => ({
        id, firstZeroTick: firstZero.get(id) ?? null,
        seconds: firstZero.has(id) ? seconds(firstZero.get(id) - act2StartTick) : null,
    }));
    table('  act-2 miners: first sample at ore 0', zeros, ['id', 'firstZeroTick', 'seconds']);
    table('  act-2 miners at the end', act2Final.map((miner) => ({
        id: miner.id, tile: `${miner.rx},${miner.ry}`, status: statusName(miner.status), ore: miner.ore, hp: miner.hp,
    })), ['id', 'tile', 'status', 'ore', 'hp']);
    expect(frozen === null, 'no act-2 miner froze while the cycle completed (AC-9)', frozen ?? { samples: act2Rows.length });
    expect(firstZero.size === reloaded.length,
        `all ${ACT2_MINERS} act-2 miners were seen at ore 0 within ${seconds(ACT2_TICKS)} s (${ACT2_TICKS} ticks) (AC-9)`,
        { elapsed: `${seconds(act2Last.tick - act2StartTick)} s (${act2Last.tick - act2StartTick} ticks)`, zeros });

    await caption(page, 'Done: six loads paid in, the queue never froze\nthe tables above hold the numbers');
    await page.waitForTimeout(2000);
}
