// A relocation cancelled mid-drive: the miner must NOT deploy where it was
// heading, and it must owe a full kick delay from wherever it ends up
// (SPEC-SLAV-31/32/33 live; unit test AC-10's live twin).
//
// Why this exists: [[yr-slave-miner-retail]] review round 3 left the check
// "cancel a relocation mid-drive by ordering it elsewhere: it must not deploy
// where it was heading, and re-kicks from where it ends up" as a human item.
// Two mechanisms decide it and neither is visible in a screenshot --
// `UnitOrderTrait.addOrder` dropping the not-yet-started `DeployIntoTask` when
// a fresh non-queued order lands, and `SlaveMinerTrait.tickMobile` resetting
// `idleTicks` for as long as the miner has tasks -- so the answer is a tick
// count, which is what this scenario measures.
//
// The scene is the shared two-patch Yuri base (`lib/slaveMiner.mjs`): patch A
// and patch B sit `2 * ORE_DISTANCE` apart on one axis, so a cell beside A is
// inside `SlaveMinerShortScan` (8) of A and far outside it of B. The miner is
// sent to B, caught on the road, and told to Move to that cell instead.
//
// What each assertion is worth (this scenario is not asked to stage its red by
// breaking the build, so it names what would go red instead):
//   - if `UnitOrderTrait.addOrder` KEPT the queued `DeployIntoTask` behind the
//     fresh Move, the miner would run the deploy on arrival and assertion (1)
//     -- "no sample ever showed it deployed within PATCH_REACH of patch B" --
//     would go red, together with the task read taken right after the order,
//     which asserts no DeployIntoTask survives it;
//   - if `tickMobile` did NOT reset `idleTicks` while the miner has tasks, the
//     ticks banked during the drive to B would carry over and the kick would
//     fire within a few ticks of arrival: assertion (3), "every sample before
//     arrivalTick + SlaveMinerKickFrameDelay is undeployed", would go red.
//
// Retail reference: `SlaveManagerClass::ShouldWakeUpNow` 0x6B1020 gated on
// `CurrentMissionStartTime + [General]SlaveMinerKickFrameDelay < CurrentFrame`
// (the miner has to have been idle in Guard that long), `ProcessDeployAction`
// 0x6AFD60 case 1 for the drive, [General] SlaveMinerShortScan=8 /
// SlaveMinerLongScan=48 / SlaveMinerKickFrameDelay=150.
import {
    OrderType, LandType,
    caption, markAction, frameCast, revealCast, selectUnits, orFail,
} from '../lib/game.mjs';
import {
    ORE_DISTANCE, PATCH_REACH, FRAME_PADDINGS, ringDistance,
    SCENE_MAP, toYuriSkirmish, stageYuriScene, clearOre,
    readMiner, orderAtTile, readGeneralKeys,
} from '../lib/slaveMiner.mjs';

export const description =
    'A Slave Miner relocation cancelled mid-drive: it never deploys where it was heading, '
    + 'stands the full SlaveMinerKickFrameDelay where it was sent, and only then kicks itself '
    + 'at the patch it now has in short scan';

// The local player has to be Yuri, which is a saved preference the lobby reads
// before it exists, so the scenario walks the lobby itself.
export const boot = 'menu';

// The map and the start position are pinned (`SCENE_MAP`): the scene is
// surveyed outward from the MCV, so a different spawn is a different scene.
export const map = SCENE_MAP;

/**
 * The reporting period of the verdict samples: 250 ms is 15 ticks at the speed
 * every scenario runs at (6 -> 60 ticks/s), so "it was still undeployed at
 * tick T" is known to within 15 ticks, and the "not before" window the run
 * asserts on (150 ticks) is ten of those.
 */
const POLL_MS = 250;
const TICKS_PER_POLL = 15;
/** The catch loop runs faster: the miner has to be caught ON the road to B. */
const CHASE_MS = 100;
const CHASE_POLLS = 300;
/** Rings the miner must have covered toward B before the cancel is issued. */
const CHASE_RINGS = 2;
/** Budget for the drive to C plus the whole kick delay plus the drive to A. */
const WATCH_POLLS = 400;

/** Every `step`-th row plus the last one, so a long table stays readable. */
const everyNth = (rows, step) => rows
    .filter((row, index) => index % step === 0 || index === rows.length - 1);

/**
 * Every task in the miner's tree, by class name and target cell. The cancel is
 * asserted on this directly: a `DeployIntoTask` that survived the fresh Move
 * order is the defect, whatever the miner does later.
 */
const readMinerTasks = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const scene = window.__e2eScene;
    const miner = debug.localPlayer.getOwnedObjects(true).find((object) => object.isSpawned
        && !object.isDestroyed
        && (object.name === scene.minerName || object.name === scene.deployedName));
    if (!miner) return null;
    const found = [];
    const walk = (tasks) => {
        for (const task of tasks ?? []) {
            found.push({
                task: task.constructor?.name ?? '?',
                rx: task.targetTile?.rx ?? null,
                ry: task.targetTile?.ry ?? null,
            });
            walk(task.children);
        }
    };
    walk(miner.unitOrderTrait.getTasks());
    return { tick: debug.game.currentTick, tasks: found };
});

/**
 * Hold the miner still, or let it go again.
 *
 * The framing takes a few seconds of wall time and the miner spawns six cells
 * from patch A -- inside its own short scan -- so its own kick
 * (`SlaveMinerKickFrameDelay` = 150 ticks = 2.5 s) fires while the camera is
 * still being set up and it drives off before the scenario has ordered
 * anything. `tickMobile` resets `idleTicks` to zero on every tick a miner's
 * move is disabled, which is the one lever that holds the clock without
 * queueing it a task the run would then have to unpick. It is released one
 * call before the gather order, and everything the run measures happens after
 * that.
 */
const holdMiner = (page, id, disabled) => page.evaluate(([unitId, off]) => {
    const unit = window.__ra2debug.game.getObjectById(unitId);
    unit.moveTrait.setDisabled(off);
    return { id: unitId, disabled: unit.moveTrait.isDisabled() };
}, [id, disabled]);

/** The first cell of `cells` that is bare, walkable ground with no ore on it. */
const findOpenCell = (page, cells, clearLand) => page.evaluate(([wanted, land]) => {
    const game = window.__ra2debug.game;
    for (const cell of wanted) {
        const tile = game.map.tiles.getByMapCoords(cell.rx, cell.ry);
        if (!tile || !land.includes(tile.landType)) continue;
        const objects = game.map.tileOccupation.getGroundObjectsOnTile(tile)
            .filter((object) => !object.isSmudge());
        if (objects.length) continue;
        return { rx: tile.rx, ry: tile.ry };
    }
    return { error: `none of ${wanted.length} candidate cells is bare walkable ground` };
}, [cells, clearLand]);

export async function run({ page, config, expect, table, section, log }) {
    await toYuriSkirmish(page, log, { map: config.map ?? map });

    section('staging a Yuri base with two ore patches');
    const general = await readGeneralKeys(page);
    log(`  [General] SlaveMinerShortScan=${general.shortScan}`
        + ` SlaveMinerLongScan=${general.longScan}`
        + ` SlaveMinerScanCorrection=${general.scanCorrection}`
        + ` SlaveMinerKickFrameDelay=${general.kickFrameDelay}`
        + ` (${(general.kickFrameDelay / 60).toFixed(2)} s at 60 ticks/s)`);
    const { scene, staged, oreA, oreB } = await stageYuriScene(page, { expect, log });
    const minerId = staged.report.miner[0];
    log(`  the miner is held still while the scene is framed:`
        + ` ${JSON.stringify(await holdMiner(page, minerId, true))}`);
    const at = (along, across) => ({
        rx: scene.home.rx + scene.axis.x * along + scene.perp.x * across,
        ry: scene.home.ry + scene.axis.y * along + scene.perp.y * across,
    });

    // The cell the cancel sends it to: inside SlaveMinerShortScan of patch A
    // (so the miner has ore to wake up for once it gets there) and well
    // outside it of patch B (so the drive it was on is genuinely abandoned).
    // The candidates sit beside patch A rather than on it -- ore under the
    // miner would satisfy the wake gate for the wrong reason (`tickMobile`
    // wakes a miner STANDING on ore whatever its scan says).
    const clearLand = [LandType.Clear, LandType.Road, LandType.Rough];
    const cancelCell = orFail(await findOpenCell(page, [
        at(ORE_DISTANCE, 4), at(ORE_DISTANCE, -4), at(ORE_DISTANCE + 1, 4),
        at(ORE_DISTANCE + 1, -4), at(ORE_DISTANCE + 3, 0), at(ORE_DISTANCE + 4, 0),
        at(ORE_DISTANCE - 1, 4), at(ORE_DISTANCE - 1, -4), at(ORE_DISTANCE + 3, 2),
    ], clearLand), 'find the cell the cancel order sends the miner to');
    const toA = ringDistance(cancelCell, scene.centreA);
    const toB = ringDistance(cancelCell, scene.centreB);
    log(`  the cancel cell is ${cancelCell.rx},${cancelCell.ry}:`
        + ` ${toA} rings from patch A (short scan ${general.shortScan}),`
        + ` ${toB} rings from patch B`);
    section('the cell the cancel order aims at is the one the experiment needs');
    expect(toA <= general.shortScan,
        'it is inside SlaveMinerShortScan of patch A, so the miner has a reason to wake there',
        { rings: toA, shortScan: general.shortScan, patchA: scene.centreA });
    expect(toB >= 9,
        'and far enough from patch B that deploying there would be a plain defect',
        { rings: toB, patchB: scene.centreB });

    section('framing');
    const revealed = await revealCast(page, null, { extraTiles: [cancelCell] });
    log(`  revealed ${revealed.members.length} actors, shrouded [${revealed.shrouded.join(', ')}]`);
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding, extraTiles: [cancelCell] });
        framed.padding = padding;
        log(`  framed at padding ${padding}: ${JSON.stringify(framed)}`);
        if (framed.visible) break;
    }
    expect(revealed.clear, 'every actor and the cancel cell are out of the shroud', revealed);
    expect(framed.visible, 'and every one of them is on screen', framed);

    await markAction(page, {
        caption: 'Cancelling a Slave Miner relocation mid-drive\nordered at the far patch, then told to move elsewhere',
    });

    // ----------------------------------------- the relocation, then the cancel
    await caption(page, 'SPEC-SLAV-32: harvest order on the FAR patch\nit queues MoveTask + DeployIntoTask and drives');
    // The release `holdMiner`'s own doc-comment promises ("one call before the
    // gather order") and that was never written: committed as found on
    // 2026-09-20. Without it the miner's moveTrait stays disabled, GatherOrder.
    // isValid rejects the order outright (src/game/order/GatherOrder.ts:41-44),
    // and the miner stands on its spawn cell for all 300 polls -- so the
    // cancelled relocation this scenario exists to measure never happened, and
    // the red it reported was about nothing.
    log(`  the miner is released before the order: ${JSON.stringify(await holdMiner(page, minerId, false))}`);
    await selectUnits(page, [minerId]);
    const before = await readMiner(page);
    const startCell = { rx: before.rx, ry: before.ry };
    await orderAtTile(page, [minerId], OrderType.Gather, scene.cellsB[0]);

    let heading = null;
    let onTheRoad = null;
    const chase = [];
    for (let poll = 0; poll < CHASE_POLLS; poll++) {
        await page.waitForTimeout(CHASE_MS);
        const row = await readMiner(page);
        chase.push({ ...row, moved: ringDistance(row, startCell), toB: ringDistance(row, scene.centreB) });
        if (!heading && row.tasks > 0) {
            const queued = await readMinerTasks(page);
            const deploy = queued?.tasks.find((task) => /Deploy/.test(task.task));
            const move = queued?.tasks.find((task) => /Move/.test(task.task) && task.rx !== null);
            if (deploy || move) heading = { queued, deploy: deploy ?? null, move: move ?? null };
        }
        if (row.deployed) break;
        if (row.tasks > 0 && ringDistance(row, startCell) >= CHASE_RINGS) { onTheRoad = row; break; }
    }
    table('  the drive toward patch B, every 100 ms', everyNth(chase, 3),
        ['tick', 'miner', 'rx', 'ry', 'deployed', 'tasks', 'moved', 'toB']);
    section('the miner really was on its way to patch B when the cancel landed');
    expect(onTheRoad !== null,
        `it was caught mobile, with tasks, ${CHASE_RINGS} rings from where it started`,
        { start: startCell, caught: onTheRoad, polls: chase.length });
    expect(heading !== null && heading.move !== null,
        'and the order had given it a move target to abandon',
        { heading: heading?.queued ?? null });
    const target = heading.move;
    log(`  it was driving to ${target.rx},${target.ry}`
        + ` (${ringDistance(target, scene.centreB)} rings from patch B),`
        + ` task tree [${heading.queued.tasks.map((task) => task.task).join(' ')}]`);
    expect(ringDistance(target, scene.centreB) <= PATCH_REACH,
        'the cell it was driving to is the deploy cell beside patch B',
        { target, patchB: scene.centreB, reach: PATCH_REACH });

    await caption(page, 'AC-10: a plain Move order lands mid-drive\nthe queued deploy must be dropped, not carried over');
    await orderAtTile(page, [minerId], OrderType.Move, cancelCell);
    const cancelTick = onTheRoad.tick;
    const afterOrder = await readMinerTasks(page);
    section('the fresh Move order drops the deploy the gather order had queued (AC-10)');
    log(`  task tree right after the Move order (tick ${afterOrder?.tick}):`
        + ` ${JSON.stringify(afterOrder?.tasks)}`);
    expect(afterOrder !== null && !afterOrder.tasks.some((task) => /Deploy/.test(task.task)),
        'no DeployIntoTask survives it -- addOrder discarded the not-started task',
        { tasks: afterOrder?.tasks ?? null });

    // ------------------------------------- the drive, the wait, and the kick
    await caption(page, 'SPEC-SLAV-31: it drives to the ordered cell and STANDS\nthe kick delay starts over from arrival');
    const rows = [];
    let arrival = null;
    let swept = null;
    let firstDeployed = null;
    for (let poll = 0; poll < WATCH_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const row = await readMiner(page);
        rows.push({
            ...row,
            toC: ringDistance(row, cancelCell),
            toA: ringDistance(row, scene.centreA),
            toB: ringDistance(row, scene.centreB),
        });
        if (!arrival && !row.deployed && row.tasks === 0
            && ringDistance(row, cancelCell) <= 1) {
            arrival = rows[rows.length - 1];
            // Ore grows and spreads (`OreSpread`) and the long scan reaches 48
            // cells, so the kick's target is only about the two planted patches
            // if everything else is swept first -- an unordered relocation in
            // the economy run once deployed nine rings from the patch the scene
            // meant it to find.
            swept = await clearOre(page, {
                centre: cancelCell,
                radius: general.longScan,
                keep: [...oreA, ...oreB],
                tiberium: LandType.Tiberium,
            });
            await caption(page, 'It stands where it was sent, with ore in short scan\nnothing may happen for SlaveMinerKickFrameDelay = 150 ticks');
        }
        if (arrival && row.deployed) { firstDeployed = rows[rows.length - 1]; break; }
    }
    table('  the cancelled relocation, every second sample', everyNth(rows, 2),
        ['tick', 'miner', 'rx', 'ry', 'deployed', 'tasks', 'onOre', 'toC', 'toA', 'toB']);

    section('it never deploys where it was heading (SPEC-SLAV-31, AC-10)');
    const nearB = [...chase, ...rows].filter((row) => row.deployed
        && ringDistance(row, scene.centreB) <= PATCH_REACH);
    expect(nearB.length === 0,
        'no sample of the whole run ever showed it deployed within reach of patch B',
        { samples: chase.length + rows.length, offenders: nearB.slice(0, 3),
          patchB: scene.centreB, reach: PATCH_REACH });

    section('it drives to the ordered cell instead');
    expect(arrival !== null,
        'it arrived at the cancel cell and stopped there with nothing queued',
        { cancelCell, last: rows[rows.length - 1] ?? null, polls: rows.length });
    log(`  arrived at ${arrival.rx},${arrival.ry} on tick ${arrival.tick}`
        + ` (${arrival.toC} rings from the ordered cell, ${arrival.toA} from patch A);`
        + ` ${swept?.removed ?? 0} stray ore overlays swept within the long scan`);

    section('it owes a full SlaveMinerKickFrameDelay from arrival (SPEC-SLAV-31/33)');
    const delayWindow = rows.filter((row) => row.tick >= arrival.tick
        && row.tick < arrival.tick + general.kickFrameDelay);
    log(`  ${delayWindow.length} samples fall in ticks`
        + ` [${arrival.tick}, ${arrival.tick + general.kickFrameDelay});`
        + ` the poll period is ${POLL_MS} ms = ${TICKS_PER_POLL} ticks, so "not before"`
        + ` is asserted to within ${TICKS_PER_POLL} ticks`);
    expect(delayWindow.length >= 4,
        'the delay window really was sampled, not skipped over',
        { samples: delayWindow.length, from: arrival.tick,
          to: arrival.tick + general.kickFrameDelay, pollTicks: TICKS_PER_POLL });
    expect(delayWindow.every((row) => !row.deployed),
        'and it was still a vehicle in every one of them -- the banked ticks did not carry over',
        { deployedIn: delayWindow.filter((row) => row.deployed).map((row) => row.tick) });

    section('and then it kicks itself at the patch it now has in short scan (SPEC-SLAV-32)');
    expect(firstDeployed !== null,
        'it deployed on its own, with no further order',
        { last: rows[rows.length - 1] ?? null, polls: rows.length });
    const delta = firstDeployed.tick - arrival.tick;
    log(`  first deployed sample at tick ${firstDeployed.tick} at`
        + ` ${firstDeployed.rx},${firstDeployed.ry}: ${delta} ticks`
        + ` (${(delta / 60).toFixed(2)} s) after arrival, of which`
        + ` ${general.kickFrameDelay} are the kick delay and the rest is the drive`
        + ` and the build-up; the cancel order landed on tick ${cancelTick}`);
    expect(delta >= general.kickFrameDelay - TICKS_PER_POLL,
        'the gap is at least the kick delay, within one poll',
        { measured: delta, kickFrameDelay: general.kickFrameDelay, pollTicks: TICKS_PER_POLL });
    expect(ringDistance(firstDeployed, scene.centreA) <= PATCH_REACH,
        'it deployed beside patch A -- the patch that came into its short scan at the cancel cell',
        { at: { rx: firstDeployed.rx, ry: firstDeployed.ry }, patchA: scene.centreA,
          rings: ringDistance(firstDeployed, scene.centreA), reach: PATCH_REACH });
    expect(!firstDeployed.onOre, 'and beside it, never on an ore cell (SPEC-SLAV-15)',
        { onOre: firstDeployed.onOre });

    await caption(page, 'Done: it abandoned the far patch, stood its full delay\nand kicked itself at the near one');
    await page.waitForTimeout(2000);
}
