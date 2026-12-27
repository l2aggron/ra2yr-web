// The Slave Miner economy, end to end, in one Yuri base
// (SPEC-SLAV-4/5/6, 14..22, 27..30, and the sidebar's PrerequisiteProcAlternate).
//
// Why this exists: [[yr-slave-miner-retail]] and
// [[yr-sidebar-refresh-proc-alternate]] each left review checks that only the
// running game can answer -- an enslaved slave ignoring an order, a miner
// packing up on its own when its patch runs out, the workforce following it,
// the art a slave digs and carries with, a killed slave coming back on its own
// timer, and the War Factory cameo surviving the morph. They are all facts
// about ONE scene, so they are measured in one continuous run rather than in
// eight scenarios that each pay a boot.
//
// The scene is deterministic on purpose: every ore overlay within
// `CLEAR_RADIUS` of the start is removed and two patches are planted at
// `ORE_DISTANCE` on opposite sides of the base, `2 * ORE_DISTANCE` apart --
// wider than `SlaveMinerShortScan` (8), so the miner standing at one patch
// genuinely has no ore in its short scan once that patch is mined out, and
// the long scan can only find the other one. The staging itself lives in
// `lib/slaveMiner.mjs`, which `slave-miner-order-lockout-cursor` shares.
//
// Retail reference: SlaveManagerClass::ProcessDeployAction 0x6AFD60 (the
// relocation), ProcessSlaves 0x6AF6C0 (the workforce), LostSlave 0x6B0A20 (the
// respawn timer), [General] SlaveMinerShortScan=8 / SlaveMinerLongScan=48 /
// SlaveMinerScanCorrection=3, [General] PrerequisiteProcAlternate=SMIN,
// [SLAV] IsSelectableCombatant=no, [YAREFN] SlaveRegenRate, [SLAV] HarvestRate=150
// (InfantryClass::Mission_Harvest 0x522E70) and [YAREFN] SlaveReloadRate=25
// (ProcessSlaves 0x6AF6C0 state 5): the "rates" stage, AC-17 of
// [[yr-slave-miner-rates]].
import {
    ObjectType, OrderType, HarvesterStatus, LandType,
    caption, markAction, frameCast, revealCast, selectUnits,
} from '../lib/game.mjs';
import {
    ORE_DISTANCE, PATCH_REACH, FRAME_PADDINGS, ringDistance,
    SCENE_MAP, toYuriSkirmish, stageYuriScene, plantOre, clearOre,
    readMiner, readSlaves, orderAtTile, readGeneralKeys,
    installTickHook, readTick, untilTick,
} from '../lib/slaveMiner.mjs';
import { SequenceType } from '../../src/game/art/SequenceType.ts';

export const description =
    'A Yuri base end to end: enslaved slaves take no orders, dig with Shovel and carry with Carry, '
    + 'a killed one comes back on SlaveRegenRate, the miner relocates itself around a blocked cell, '
    + 'the workforce follows it, and the War Factory cameo never blinks out';

// The scenario walks the lobby itself: the local player has to be Yuri, and
// the country is a saved preference the lobby reads before it exists.
export const boot = 'menu';

// The map and the start position are pinned (`SCENE_MAP`): the scene is
// surveyed outward from the MCV, so a different spawn is a different scene.
// `E2E_MAP` still wins, for trying the staging somewhere else.
export const map = SCENE_MAP;

const POLL_MS = 250;
/**
 * Budgets in simulation ticks (speed 6 runs 60 of them a second): a loaded
 * machine slows the game and the wall clock alike, so a wall-time budget turns
 * load into a false red.
 */
const DEPLOY_TICKS = 1800;
const WORKFORCE_TICKS = 600;
const RELOCATE_TICKS = 6000;
const LOADED_SLAVE_TICKS = 3000;
/** How long the enslaved slave is watched ignoring its move order. */
const LOCKOUT_TICKS = 300;
/** How long the workforce is left alone after a redeploy before it is read. */
const SETTLE_TICKS = 360;
/** ...and the ceiling on waiting for the carrier's delivery inside that. */
const DELIVERY_TICKS = 1800;
/** The art section: how often it reads, its budget, and the samples each kind needs. */
const ART_POLL_MS = 200;
const ART_TICKS = 3600;
const ART_MIN_SAMPLES = 3;
/** How long past `SlaveRegenRate` a killed slave is waited for. */
const REGEN_MARGIN_TICKS = 120;
/**
 * Ticks of slack around `SlaveRegenRate` the verdict allows. The roster is read
 * by a tick hook, so the one tick left is the order of the kill and the
 * building's own tick inside the frame.
 */
const REGEN_SLACK = 1;
/**
 * The rates stage (task yr-slave-miner-rates, AC-17): how long it may run and
 * how many same-visit bale gaps it needs. A visit is 4 bales (SLAV Storage=4),
 * so 3 gaps, 450 ticks at HarvestRate=150, then the walk home and the rest.
 */
const RATES_TICKS = 1800;
const RATES_MIN_GAPS = 2;
/** Ticks of slack on HarvestRate the verdict allows (AC-17 says 150 +-1). */
const BALE_SLACK = 1;
/** The states in which a slave is paying its load in at the refinery. */
const UNLOADING = [HarvesterStatus.Docking, HarvesterStatus.PreparingToUnload,
    HarvesterStatus.Unloading];
/** 1x1 buildings tried, in order, when a cell has to be made undeployable. */
const BLOCKERS = ['YAWALL', 'GAWALL', 'NAWALL', 'GAPILL', 'CAFNCB'];

/** The house's purse, read on its own: the delivery check waits on it. */
const readCredits = (page) => page.evaluate(() => window.__ra2debug.localPlayer.credits);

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

/**
 * Arm the deploy the miner has queued: the moment it starts, a 1x1 building
 * lands on the footprint the miner would unfold onto, on a cell other than the
 * one it stands on. Placing it earlier does not force a retry: the drive can
 * stop beside the blocker on a cell that still fits, and the miner then deploys
 * with the retry never run. The hook wraps this one task instance and changes
 * no game code.
 */
const armDeployBlock = (page, names, buildingType) => page.evaluate(([candidates, type]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const scene = window.__e2eScene;
    const miner = debug.localPlayer.getOwnedObjects(true).find((object) => object.isSpawned
        && !object.isDestroyed && object.name === scene.minerName);
    const task = miner?.unitOrderTrait.getTasks()
        .find((queued) => queued.constructor?.name === 'DeployIntoTask');
    if (!task) return null;
    // `Art.getObject` REGISTERS defaulted art for a name the rules do not
    // have, so the rules are asked first.
    const blocker = candidates.find((name) => game.rules.hasObject(name, type)
        && game.art.hasObject(name, type)
        && game.art.getObject(name, type).foundation.width === 1
        && game.art.getObject(name, type).foundation.height === 1);
    if (!blocker) return { error: `none of [${candidates.join(', ')}] is a 1x1 building` };
    const trap = {
        blocker, task, at: null, placed: null, blockedUnderIt: null, retryMove: null, lastError: null,
    };
    window.__e2eDeployTrap = trap;
    // The retry is the `MoveTask` the deploy pushes as its own child. Its
    // attempt counter rises before that push, so the counter alone stays
    // green with the step removed.
    const tickOnce = task.onTick.bind(task);
    task.onTick = (unit) => {
        const finished = tickOnce(unit);
        const step = task.children.find((child) => child.constructor?.name === 'MoveTask');
        if (step && !trap.retryMove) {
            trap.retryMove = { tick: game.currentTick, rx: step.targetTile.rx, ry: step.targetTile.ry };
        }
        return finished;
    };
    const start = task.onStart.bind(task);
    task.onStart = (unit) => {
        start(unit);
        trap.at = { tick: game.currentTick, rx: unit.tile.rx, ry: unit.tile.ry };
        const { width, height } = game.art.getObject(scene.deployedName, type).foundation;
        for (let dx = width - 1; dx >= 0 && !trap.placed; dx--) {
            for (let dy = height - 1; dy >= 0 && !trap.placed; dy--) {
                const tile = game.map.tiles.getByMapCoords(unit.tile.rx + dx, unit.tile.ry + dy);
                if (!tile || tile === unit.tile) continue;
                if (game.map.tileOccupation.getGroundObjectsOnTile(tile)
                    .some((object) => !object.isSmudge())) continue;
                const wall = game.createObject(type, blocker);
                game.changeObjectOwner(wall, unit.owner);
                try {
                    game.spawnObject(wall, tile);
                    trap.placed = { id: wall.id, rx: tile.rx, ry: tile.ry };
                } catch (error) {
                    trap.lastError = String(error);
                    wall.owner?.removeOwnedObject(wall);
                    wall.dispose();
                }
            }
        }
        trap.blockedUnderIt = !game.getConstructionWorker(unit.owner).canPlaceAt(
            scene.deployedName, unit.tile, { ignoreAdjacent: true, ignoreObjects: [unit] });
    };
    return { blocker };
}, [names, buildingType]);

const readDeployTrap = (page) => page.evaluate(() => {
    const trap = window.__e2eDeployTrap;
    if (!trap) return null;
    return {
        blocker: trap.blocker, at: trap.at, placed: trap.placed,
        blockedUnderIt: trap.blockedUnderIt, retryMove: trap.retryMove, lastError: trap.lastError,
    };
});

/**
 * Kill a slave and record the roster from a tick hook: the verdict is a tick
 * count, and one animation frame may run several ticks.
 */
const killSlaveAndWatch = (page, victimId) => page.evaluate((id) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const count = () => me.getOwnedObjects(true).filter((object) => object.isSpawned
        && !object.isDestroyed && object.isInfantry?.() && object.rules.slaved).length;
    const before = count();
    game.destroyObject(game.getObjectById(id), undefined);
    const killTick = game.currentTick;
    const rows = [];
    const watch = { rows, killTick, before, after: count(), done: false };
    window.__e2eRegen = watch;
    window.__e2eTickHooks.push((tick) => {
        if (!watch.done) rows.push({ tick, slaves: count() });
    });
    return { killTick, before, after: watch.after };
}, victimId);

const readRegenWatch = (page) => page.evaluate(() => {
    const watch = window.__e2eRegen;
    watch.done = true;
    const first = watch.rows.find((row) => row.slaves >= watch.before);
    return {
        killTick: watch.killTick, before: watch.before, after: watch.after,
        samples: watch.rows.length,
        last: watch.rows[watch.rows.length - 1] ?? null,
        firstFull: first ?? null,
        rows: watch.rows,
    };
});

/**
 * Watch every slave from a tick hook: a bale is the tick its load goes up, a
 * gap counts only when the slave stayed Harvesting since its previous bale
 * (the same visit to the same cell), and the rest after a payment runs from
 * the tick its load drops to 0 to the first tick it is no longer Idle -- the
 * tick its next GatherOreTask starts.
 */
const watchSlaveRates = (page) => page.evaluate(([idle, harvesting]) => {
    const me = window.__ra2debug.localPlayer;
    const state = new Map();
    const watch = { bales: [], gaps: [], pauses: [], done: false };
    window.__e2eRates = watch;
    window.__e2eTickHooks.push((tick) => {
        if (watch.done) return;
        for (const slave of me.getOwnedObjects(true)) {
            if (!slave.isSpawned || slave.isDestroyed || !slave.isInfantry?.()
                || !slave.rules.slaved || !slave.harvesterTrait) continue;
            const harvester = slave.harvesterTrait;
            const load = harvester.ore + harvester.gems;
            const seen = state.get(slave.id) ?? { load, lastBale: null, broke: true, paidAt: null };
            if (load > seen.load) {
                watch.bales.push({ id: slave.id, tick, rx: slave.tile.rx, ry: slave.tile.ry, load });
                if (seen.lastBale !== null && !seen.broke) {
                    watch.gaps.push({ id: slave.id, tick, gap: tick - seen.lastBale, rx: slave.tile.rx, ry: slave.tile.ry });
                }
                seen.lastBale = tick;
                seen.broke = false;
            }
            else if (harvester.status !== harvesting) {
                seen.broke = true;
            }
            if (load === 0 && seen.load > 0) {
                seen.paidAt = tick;
                seen.lastBale = null;
            }
            if (seen.paidAt !== null && harvester.status !== idle) {
                watch.pauses.push({ id: slave.id, paidAt: seen.paidAt, released: tick,
                    pause: tick - seen.paidAt, status: harvester.status });
                seen.paidAt = null;
            }
            seen.load = load;
            state.set(slave.id, seen);
        }
    });
}, [HarvesterStatus.Idle, HarvesterStatus.Harvesting]);

const readRatesWatch = (page, stop = false) => page.evaluate((end) => {
    const watch = window.__e2eRates;
    if (end) watch.done = true;
    return { bales: watch.bales, gaps: watch.gaps, pauses: watch.pauses };
}, stop);

const regenIsFull = (page) => page.evaluate(() => {
    const watch = window.__e2eRegen;
    return watch.rows.some((row) => row.slaves >= watch.before);
});

/**
 * Poll the miner (and the sidebar with it) until `done(row)` or the budget
 * runs out. `each(row, index)` runs after every poll, for the checks that have
 * to act at a moment inside the drive.
 */
/** Every `step`-th row plus the last one, so a long table stays readable. */
const everyNth = (rows, step) => rows
    .filter((row, index) => index % step === 0 || index === rows.length - 1);

async function watchMiner(page, { ticks, done, each = null }) {
    const rows = [];
    const started = Date.now();
    await untilTick(page, ticks, {
        pollMs: POLL_MS,
        each: async () => {
            const row = await readMiner(page);
            row.t = Number(((Date.now() - started) / 1000).toFixed(1));
            rows.push(row);
            if (each) await each(row);
            return done(row, rows);
        },
    });
    return rows;
}

// ---------------------------------------------------------------------- run

export async function run({ page, config, expect, table, section, log }) {
    await toYuriSkirmish(page, log, { map: config.map ?? map });

    section('staging a Yuri base');
    const general = await readGeneralKeys(page);
    log(`  [General] SlaveMinerShortScan=${general.shortScan}`
        + ` SlaveMinerLongScan=${general.longScan}`
        + ` SlaveMinerScanCorrection=${general.scanCorrection}`
        + ` SlaveMinerKickFrameDelay=${general.kickFrameDelay}`);
    const { scene, staged, oreA, oreB, restock } = await stageYuriScene(page, { expect, log });
    await installTickHook(page);

    // Read the sidebar and commit the order before anything slow: the miner
    // is the only PROC source on the field and it is still a vehicle, which is
    // the state PrerequisiteProcAlternate is about, and its own kick would
    // otherwise pick the destination 150 ticks from now.
    const packed = await readMiner(page);
    await selectUnits(page, [staged.report.miner[0]]);
    await orderAtTile(page, [staged.report.miner[0]], OrderType.Gather, scene.cellsA[0]);
    // One read of the sidebar with the miner on its way, taken here rather than
    // fished out of the poll loop below: the drive to the near patch is three
    // tiles and can be over before the framing and the 1.5 s of `markAction`
    // are, which left the drive with zero samples on the run of 2026-09-07.
    const driving = await readMiner(page);

    // The start location is wherever the map put it, and near an edge the pan
    // clamps: the camera cannot centre on the scene and part of the cast falls
    // off screen at the zoom that would otherwise fit. Backing the zoom off
    // widens the slack faster than the clamp grows, so the first padding that
    // gets everyone on screen is the one the run is watched at.
    const revealed = await revealCast(page);
    log(`  revealed ${revealed.members.length} actors, shrouded [${revealed.shrouded.join(', ')}]`);
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding });
        framed.padding = padding;
        log(`  framed at padding ${padding}: ${JSON.stringify(framed)}`);
        if (framed.visible) break;
    }
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud before the run starts', revealed);
    expect(framed.fits, 'the whole scene fits in the viewport at the zoom that took', framed);
    expect(framed.visible, 'every actor is on screen (any map-edge clamp stayed inside the slack)', framed);

    // The camera is where it stays; only now does the recording's action begin.
    await markAction(page, {
        caption: 'Yuri Slave Miner economy\ntwo ore patches, a base, and two Slave Miners',
    });

    // ---------------------------------------------- the packed miner is PROC
    await caption(page, 'Sidebar AC-2: the Slave Miner is still packed\nthe War Factory cameo is already in the sidebar');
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
        ticks: DEPLOY_TICKS,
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
    const whilePacked = [driving, ...deployRows.filter((row) => !row.deployed)];
    expect(!driving.deployed && whilePacked.every((row) => row.warFactory),
        'and the cameo stood on the packed miner while it drove',
        { samples: whilePacked.length,
          without: whilePacked.filter((row) => !row.warFactory).length,
          driving });

    // The slaves arrive on the build-up, a few ticks after the morph.
    const slavesNumber = await page.evaluate(([name, type]) =>
        window.__ra2debug.game.rules.getObject(name, type).slavesNumber,
    [scene.deployedName, ObjectType.Building]);
    let workforce = [];
    await untilTick(page, WORKFORCE_TICKS, {
        each: async () => {
            workforce = await readSlaves(page);
            return workforce.length === slavesNumber;
        },
    });
    table('  the workforce', workforce, ['id', 'rx', 'ry', 'enslaved', 'status', 'empty', 'site']);
    section('the deployed miner takes on its workforce');
    expect(workforce.length === slavesNumber,
        `it holds SlavesNumber (${slavesNumber}) slaves`,
        { slaves: workforce.length, slavesNumber });
    expect(workforce.every((slave) => slave.enslaved), 'every one of them is enslaved to it',
        workforce.map((slave) => slave.enslaved));

    // --------------------------------------- the pace a slave digs and rests at
    await caption(page, 'AC-17: the workforce digs at [SLAV] HarvestRate\none bale every 150 ticks, then a SlaveReloadRate rest after paying');
    const rates = await page.evaluate(([minerName, building]) => {
        const debug = window.__ra2debug;
        const slave = debug.localPlayer.getOwnedObjects(true)
            .find((object) => object.isInfantry?.() && object.rules.slaved);
        return {
            slave: slave?.name ?? null,
            harvestRate: slave?.rules.harvestRate ?? null,
            reloadRate: debug.game.rules.getObject(minerName, building).slaveReloadRate,
        };
    }, [scene.deployedName, ObjectType.Building]);
    await watchSlaveRates(page);
    const ratesStart = await readTick(page);
    await untilTick(page, RATES_TICKS, {
        each: async () => {
            await restock();
            const seen = await readRatesWatch(page);
            return seen.gaps.length >= RATES_MIN_GAPS && seen.pauses.length >= 1;
        },
    });
    const measured = await readRatesWatch(page, true);
    const ratesTicks = (await readTick(page)) - ratesStart;
    table('  same-visit bale gaps (ticks)', measured.gaps, ['id', 'tick', 'gap', 'rx', 'ry']);
    table('  the rest after a payment (ticks)', measured.pauses, ['id', 'paidAt', 'released', 'pause', 'status']);
    section('a slave takes a bale every HarvestRate ticks (AC-17, SPEC-SLAV-51)');
    log(`  [${rates.slave}] HarvestRate=${rates.harvestRate} [${scene.deployedName}] SlaveReloadRate=${rates.reloadRate};`
        + ` ${measured.bales.length} bales, ${measured.gaps.length} same-visit gaps,`
        + ` ${measured.pauses.length} rests in ${ratesTicks} ticks (${(ratesTicks / 60).toFixed(1)} s at speed 6)`);
    for (const pause of measured.pauses) {
        log(`  slave ${pause.id} paid at tick ${pause.paidAt} and went back out at ${pause.released}:`
            + ` ${pause.pause} ticks (${(pause.pause / 60).toFixed(2)} s)`);
    }
    const offPace = measured.gaps.filter((row) => Math.abs(row.gap - rates.harvestRate) > BALE_SLACK);
    expect(measured.gaps.length >= RATES_MIN_GAPS && offPace.length === 0,
        `every same-visit bale gap is HarvestRate (${rates.harvestRate}) +-${BALE_SLACK} ticks`,
        { gaps: measured.gaps.map((row) => row.gap), offPace, wanted: rates.harvestRate });
    // Logged next to AC-17: the unit tests (AC-4/AC-5) pin the rest exactly;
    // here it is the measured number the spec quotes (SPEC-SLAV-39).
    expect(measured.pauses.length >= 1
        && measured.pauses.every((row) => row.pause === rates.reloadRate),
    `a slave rests SlaveReloadRate (${rates.reloadRate}) ticks after it pays (SPEC-SLAV-39)`,
    { pauses: measured.pauses.map((row) => row.pause), wanted: rates.reloadRate });

    // ------------------------------------------------ the art a slave works in
    await caption(page, 'AC-4: the workforce at the near patch\nShovel while it digs, Carry while it walks its load');
    const artRows = [];
    const lastSeen = new Map();
    // A renderable follows the sim by up to a frame, so only a state that has
    // held for a whole poll is asked what art it is playing: a sample taken
    // inside the transition would be measuring the lag, not the choice.
    const isDigging = (row) => row.settled && row.status === HarvesterStatus.Harvesting;
    const isCarrying = (row) => row.settled && row.moving && row.empty === false;
    let artPoll = 0;
    await untilTick(page, ART_TICKS, {
        pollMs: ART_POLL_MS,
        each: async () => {
            await restock();
            for (const slave of await readSlaves(page)) {
                const was = lastSeen.get(slave.id);
                const settled = !!was && was.status === slave.status
                    && was.moving === slave.moving && was.empty === slave.empty;
                lastSeen.set(slave.id, slave);
                artRows.push({
                    poll: artPoll, id: slave.id, status: slave.status, empty: slave.empty,
                    moving: slave.moving, seq: slave.seq, settled,
                });
            }
            artPoll++;
            return artRows.filter(isDigging).length >= ART_MIN_SAMPLES
                && artRows.filter(isCarrying).length >= ART_MIN_SAMPLES;
        },
    });
    const settledArt = artRows.filter((row) => row.settled);
    const digging = artRows.filter(isDigging);
    const carrying = artRows.filter(isCarrying);
    table('  what the workforce renderables are playing', everyNth(artRows, 9),
        ['poll', 'id', 'status', 'empty', 'moving', 'seq', 'settled']);
    section('a slave digs with Shovel and walks its load with Carry (AC-4)');
    log(`  SequenceType Shovel=${SequenceType.Shovel} Carry=${SequenceType.Carry}`
        + ` Walk=${SequenceType.Walk} Ready=${SequenceType.Ready};`
        + ` ${settledArt.length} settled samples of ${artRows.length},`
        + ` ${digging.length} harvesting, ${carrying.length} moving loaded`);
    expect(digging.length >= ART_MIN_SAMPLES && digging.every((row) => row.seq === SequenceType.Shovel),
        'every settled sample of a slave in HarvesterStatus.Harvesting was playing Shovel',
        { samples: digging.length, wanted: SequenceType.Shovel,
          sequences: [...new Set(digging.map((row) => row.seq))] });
    expect(carrying.length >= ART_MIN_SAMPLES && carrying.every((row) => row.seq === SequenceType.Carry),
        'and every settled sample of a loaded slave on the move was playing Carry',
        { samples: carrying.length, wanted: SequenceType.Carry,
          sequences: [...new Set(carrying.map((row) => row.seq))] });

    // ---------------------------------- a killed slave comes back by itself
    await caption(page, 'AC-R5: one slave is killed\nthe miner rebuilds it on SlaveRegenRate, and not before');
    const regenRate = await page.evaluate(([name, type]) =>
        window.__ra2debug.game.rules.getObject(name, type).slaveRegenRate,
    [scene.deployedName, ObjectType.Building]);
    const roster = await readSlaves(page);
    // Never the slave the lockout section is about to hijack (workforce[0]).
    const victim = roster[roster.length - 1];
    const killed = await killSlaveAndWatch(page, victim.id);
    log(`  [${scene.deployedName}] SlaveRegenRate=${regenRate} ticks`
        + ` (${(regenRate / 60).toFixed(2)} s at 60 ticks/s);`
        + ` killed slave ${victim.id} at tick ${killed.killTick}:`
        + ` ${killed.before} -> ${killed.after} slaves`);
    await untilTick(page, regenRate + REGEN_MARGIN_TICKS, {
        each: async () => {
            await restock();
            return regenIsFull(page);
        },
    });
    const regen = await readRegenWatch(page);
    const early = regen.rows.filter((row) => row.tick < killed.killTick + regenRate - REGEN_SLACK);
    table('  the roster after the kill, every 40th tick',
        regen.rows.filter((row, index) => index % 40 === 0), ['tick', 'slaves']);
    section('a killed slave comes back SlaveRegenRate ticks later (SPEC-SLAV-22)');
    expect(killed.after === killed.before - 1, 'the kill took the roster down by one',
        { before: killed.before, after: killed.after });
    expect(early.length > 0 && early.every((row) => row.slaves === killed.before - 1),
        `the roster stayed at ${killed.before - 1} for the whole timer`,
        { samples: early.length, counts: [...new Set(early.map((row) => row.slaves))],
          upTo: killed.killTick + regenRate - REGEN_SLACK });
    expect(regen.firstFull !== null,
        `and the workforce was full again within ${regenRate + REGEN_MARGIN_TICKS} ticks`,
        { samples: regen.samples, last: regen.last, wanted: killed.before });
    const regenDelta = (regen.firstFull?.tick ?? Infinity) - killed.killTick;
    log(`  the roster was ${killed.before} again at tick ${regen.firstFull?.tick}:`
        + ` ${regenDelta} ticks (${(regenDelta / 60).toFixed(2)} s) after the kill,`
        + ` SlaveRegenRate is ${regenRate} (${(regenRate / 60).toFixed(2)} s)`);
    expect(Math.abs(regenDelta - regenRate) <= REGEN_SLACK,
        'the gap is SlaveRegenRate, not some other timer',
        { measured: regenDelta, slaveRegenRate: regenRate, slack: REGEN_SLACK,
          killTick: killed.killTick, fullAt: regen.firstFull?.tick ?? null });

    // ------------------------------------------- an enslaved slave takes none
    await caption(page, 'AC-2: an enslaved slave is ordered to march off\nit may be selected, but it takes no order');
    const subject = workforce[0];
    const orderTile = await page.evaluate(() => window.__e2eScene.orderTile);
    const selection = await selectUnits(page, [subject.id]);
    const startDistance = ringDistance(subject, orderTile);
    const master = await readMiner(page);
    await orderAtTile(page, [subject.id], OrderType.Move, orderTile);
    const lockout = [];
    await untilTick(page, LOCKOUT_TICKS, {
        each: async () => {
            await restock();
            const slaves = await readSlaves(page);
            const now = slaves.find((slave) => slave.id === subject.id);
            if (!now) return true;
            lockout.push({
                ...now,
                toTarget: ringDistance(now, orderTile),
                toMaster: ringDistance(now, master),
            });
            return false;
        },
    });
    table('  the enslaved slave under a move order', lockout,
        ['id', 'rx', 'ry', 'enslaved', 'status', 'toTarget', 'toMaster']);
    section('an enslaved slave is selectable but takes no orders (SPEC-SLAV-4/5)');
    expect(selection.includes(subject.id), 'it is in the selection the click would make',
        { selected: selection, subject: subject.id });
    // Not "it never gets closer to the target": a slave's own cycle -- ore
    // cell, refinery, ore cell -- moves it a couple of cells in every
    // direction, and on the first run of this scenario that drift alone took
    // 2 rings off a Chebyshev distance of 11 and read as obedience. What
    // obedience would look like is LEAVING the master: the whole harvest
    // cycle happens inside SlaveMinerShortScan of it, and the ordered cell is
    // further away than that. The positive control is the freed slave below,
    // which does walk there.
    const closest = Math.min(...lockout.map((row) => row.toTarget));
    const furthestFromMaster = Math.max(...lockout.map((row) => row.toMaster));
    log(`  it started ${startDistance} rings from the ordered cell and got no closer`
        + ` than ${closest}; it never left ring ${furthestFromMaster} around its master`
        + ` at ${master.rx},${master.ry} (SlaveMinerShortScan ${general.shortScan})`);
    expect(furthestFromMaster <= general.shortScan,
        'it never left its master\'s short scan -- it worked the patch instead of marching off',
        { furthest: furthestFromMaster, shortScan: general.shortScan,
          master: { rx: master.rx, ry: master.ry } });
    expect(closest > general.shortScan,
        'and it never came anywhere near the cell it was ordered to',
        { start: startDistance, closest, shortScan: general.shortScan, target: orderTile });
    expect(lockout.every((row) => row.enslaved),
        'and it is still enslaved throughout', lockout.map((row) => row.enslaved));

    // ------------------------------- harvest-order the miner to the far patch
    await caption(page, 'AC-R7: waiting for a slave to fill up\nits load has to survive the move');
    let loadedId = null;
    await untilTick(page, LOADED_SLAVE_TICKS, {
        each: async () => {
            await restock();
            const slaves = await readSlaves(page);
            // Never the slave the lockout hijacked with a move order: its return
            // trip was cancelled, so it would prove nothing about delivering.
            const loaded = slaves.find((slave) => slave.empty === false && slave.id !== subject.id);
            if (loaded) loadedId = loaded.id;
            return !!loaded;
        },
    });
    expect(loadedId !== null, 'a slave picked up ore at the near patch', { loadedId });
    const beforeOrder = await readMiner(page);
    const oldSite = { rx: beforeOrder.rx, ry: beforeOrder.ry };
    expect(beforeOrder.deployed && ringDistance(beforeOrder, scene.centreA) <= PATCH_REACH,
        'the miner is still the one deployed at the near patch',
        { at: oldSite, patchA: scene.centreA });

    await caption(page, 'AC-R1: harvest order on the far patch\nit packs up, drives across the base and redeploys');
    await selectUnits(page, [beforeOrder.id]);
    await orderAtTile(page, [beforeOrder.id], OrderType.Gather, scene.cellsB[0]);

    let wentMobile = false;
    let driveOrdered = false;
    let carried = false;
    let boardedLoaded = false;
    let trapArmed = null;
    let trapCaptioned = false;
    const driveSamples = [];
    const orderRows = await watchMiner(page, {
        ticks: RELOCATE_TICKS,
        each: async (row) => {
            await restock();
            if (!row.deployed) wentMobile = true;
            // AC-R3: the footprint it is about to unfold onto is taken at the
            // moment its deploy starts.
            if (!row.deployed && !trapArmed) {
                trapArmed = await armDeployBlock(page, BLOCKERS, ObjectType.Building);
            }
            if (trapArmed && !trapCaptioned && (await readDeployTrap(page))?.placed) {
                trapCaptioned = true;
                await caption(page, 'AC-R3: a wall lands on its deploy footprint\nit must step to another cell and still deploy');
            }
            const slaves = await readSlaves(page);
            const carrier = slaves.find((slave) => slave.id === loadedId);
            if (carrier && carrier.empty === false) carried = true;
            // A slave that boards the vehicle is gone from the map and comes out as a
            // new unit. It boards only after it paid (ReturnToMinerTask).
            if (carried && wentMobile && !carrier) boardedLoaded = true;
            // The crew stays enslaved to the vehicle: the slave that ignored the
            // order above ignores one now too (SPEC-SLAV-6).
            const now = slaves.find((slave) => slave.id === subject.id);
            if (wentMobile && !driveOrdered && now) {
                await orderAtTile(page, [subject.id], OrderType.Move, orderTile);
                driveOrdered = true;
            }
            if (driveOrdered && now) driveSamples.push({ ...now, toTarget: ringDistance(now, orderTile) });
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

    section('a footprint taken as the deploy starts sends it to another cell (AC-R3)');
    const trap = await readDeployTrap(page);
    log(`  deploy trap: ${JSON.stringify(trap)}`);
    expect(!!trapArmed && !trapArmed.error,
        'the deploy queued behind the drive was found and armed', { trapArmed });
    expect(!!trap?.placed,
        'a 1x1 building landed on its footprint the moment the deploy started', trap);
    expect(trap?.blockedUnderIt === true,
        'and the cell the miner stood on would no longer hold its building', trap);
    expect(!!trap?.retryMove,
        'so the deploy ran its retry: a MoveTask of its own to another cell',
        { retryMove: trap?.retryMove ?? null, blockedAt: trap?.at ?? null });
    expect(!!trap?.at && !(afterOrder.rx === trap.at.rx && afterOrder.ry === trap.at.ry),
        'and it deployed on another cell, not the one that was taken',
        { deployedAt: { rx: afterOrder.rx, ry: afterOrder.ry }, blockedAt: trap?.at ?? null });
    expect(ringDistance(afterOrder, scene.centreB) <= PATCH_REACH && !afterOrder.onOre,
        'still beside the far patch and still off the ore',
        { at: { rx: afterOrder.rx, ry: afterOrder.ry }, patchB: scene.centreB,
          rings: ringDistance(afterOrder, scene.centreB), onOre: afterOrder.onOre });

    section('it really crossed the base');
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

    section('the slave stays enslaved while its miner drives (SPEC-SLAV-6)');
    table('  the same slave once its miner packed up', everyNth(driveSamples, 2),
        ['id', 'rx', 'ry', 'enslaved', 'status', 'toTarget']);
    expect(driveSamples.length > 0, 'it was ordered away while the miner was driving',
        { samples: driveSamples.length });
    expect(driveSamples.every((row) => row.enslaved), 'and it stayed enslaved to the vehicle throughout',
        driveSamples.filter((row) => !row.enslaved));

    // The workforce has to follow the miner, and the loaded one has to pay up.
    // `empty` alone does not say "delivered": a slave tops its load up over
    // several trips to the ore, so it is loaded most of the time. The delivery
    // is the moment it is at the refinery paying in, or the moment it is empty
    // again -- either one, seen at least once after the redeploy.
    await caption(page, 'AC-R7: after the redeploy\nthe slaves work the new patch and the carrier pays up');
    const carrierTrail = [];
    let delivered = boardedLoaded;
    let migrated = false;
    let paid = false;
    let afterMove = [];
    const redeployTick = await readTick(page);
    let trailPoll = 0;
    await untilTick(page, DELIVERY_TICKS, {
        each: async () => {
            await restock();
            afterMove = await readSlaves(page);
            const now = afterMove.find((slave) => slave.id === loadedId);
            if (now) {
                carrierTrail.push({ poll: trailPoll, rx: now.rx, ry: now.ry, status: now.status, empty: now.empty });
                if (now.empty === true || UNLOADING.includes(now.status)) delivered = true;
            }
            trailPoll++;
            // The site a slave remembers is the one it last worked, so the whole
            // workforce has moved only once every one of them names the new patch.
            migrated = afterMove.filter((slave) => slave.id !== subject.id)
                .every((slave) => slave.site && ringDistance(slave.site, scene.centreB) <= PATCH_REACH);
            // `Unloading` is not `paid`: the bails are credited as they drain, and
            // breaking out the moment the status appears reads the purse a second
            // before it moves (measured 2026-09-07: 11400 -> 11400).
            paid = (await readCredits(page)) > afterOrder.credits;
            return delivered && migrated && paid && (await readTick(page)) - redeployTick >= SETTLE_TICKS;
        },
    });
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
        'and it paid the load in, at the vehicle or after the redeploy, instead of stalling',
        { slave: loadedId, statuses: [...new Set(carrierTrail.map((row) => row.status))],
          sawEmpty: carrierTrail.some((row) => row.empty === true) });
    expect(afterCredits > afterOrder.credits,
        'the house was paid for the ore the workforce brought in after the move',
        { atRedeploy: afterOrder.credits, after: afterCredits });

    // ---------------------------------------------------- mine the patch out
    await caption(page, 'AC-5: the far patch runs out\nnobody orders the miner: it must pack up by itself');
    const restockedA = await plantOre(page, oreA, ObjectType.Overlay);
    const beforeAuto = await readMiner(page);
    // Ore grows and spreads while the run is under way, and the long scan
    // reaches 48 cells: without a fresh sweep the miner can find a patch the
    // scene never planted, and did (2026-09-07, deployed nine rings from
    // patch A). Everything but patches A and B goes, so the long scan has one
    // answer. The sweep runs BEFORE patch B is taken: the miner decides on its
    // 10-tick gate, and a gate that falls between "B mined out" and "the rest
    // swept" can send it to stray ore. The 2026-11-25 run (the first with the
    // slower slaves of yr-slave-miner-rates, which moved the timeline)
    // deployed 14 rings from patch A, most likely that way. With B still
    // standing, a gate in between finds B in its short scan and stays put.
    const swept = await clearOre(page, {
        centre: { rx: beforeAuto.rx, ry: beforeAuto.ry },
        radius: general.longScan,
        keep: [...oreA, ...scene.cellsB],
        tiberium: LandType.Tiberium,
    });
    const removed = await mineOut(page, scene.cellsB);
    log(`  patch B: ${removed.removed} ore overlays removed;`
        + ` patch A restocked to ${restockedA.ore} cells;`
        + ` ${swept.removed} other ore overlays swept within the long scan`
        + ` (${general.longScan}) of the miner`);

    let autoMobile = false;
    const autoRows = await watchMiner(page, {
        ticks: RELOCATE_TICKS,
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
