// A relocation cancelled mid-drive: the miner must NOT deploy where it was
// heading, and it must owe a full kick delay from wherever it ends up
// (AC-10 and AC-10a live; the unit tests of the same ids drive the real
// `MoveOrder`).
//
// Why this exists: [[yr-slave-miner-retail]] review round 3 left the check
// "cancel a relocation mid-drive by ordering it elsewhere: it must not deploy
// where it was heading, and re-kicks from where it ends up" as a human item.
// Two mechanisms decide it and neither is visible in a screenshot --
// `MoveOrder.onAdd` retargeting the running drive and cutting the tasks queued
// behind it, and `SlaveMinerTrait.tickMobile` resetting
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
//   - if `MoveOrder.onAdd` KEPT the `DeployIntoTask` behind the retargeted
//     drive, the task read taken once the order has reached the simulation
//     would show it, and the miner would deploy at the cancel cell on arrival;
//   - if `tickMobile` did NOT reset `idleTicks` while the miner has tasks, the
//     ticks banked during the drive would carry over and the per-tick trace
//     would show the kick less than `SlaveMinerKickFrameDelay` after arrival.
//
// Retail reference: the player's mission event in `EventClass::ProcessEvent`
// queues the mission and, for a Foot with a slave manager and a mission other
// than Attack, calls `SlaveManagerClass::AllGuard` 0x6B0C80
// (gamemd.exe.asm:347650-347656): state Ready, LastScanFrame = now. Ready never
// deploys (`ProcessDeployAction` 0x6AFD60 case 0). The next wake is
// `ShouldWakeUpNow` 0x6B1020, polled from Guard behind
// `CurrentMissionStartTime + [General]SlaveMinerKickFrameDelay < CurrentFrame`.
// [General] SlaveMinerShortScan=8 / SlaveMinerLongScan=48 /
// SlaveMinerKickFrameDelay=150.
import {
    OrderType, LandType,
    caption, markAction, frameCast, revealCast, selectUnits, orFail,
} from '../lib/game.mjs';
import {
    ORE_DISTANCE, PATCH_REACH, FRAME_PADDINGS, ringDistance,
    SCENE_MAP, toYuriSkirmish, stageYuriScene, clearOre,
    readMiner, orderAtTile, readGeneralKeys, installTickHook, readTick, untilTick,
    findOpenCell,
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

/** The catch loop polls fast: the miner has to be caught ON the road to B. */
const CHASE_MS = 100;
/** Budgets in simulation ticks (speed 6 runs 60 of them a second). */
const CHASE_TICKS = 1800;
/** From the order being sent to the simulation applying it, a game turn or two. */
const APPLY_TICKS = 120;
const APPLY_POLL_MS = 16;
/** The drive to C, the whole kick delay, the drive to A and the deploy. */
const WATCH_TICKS = 3000;
/** Rings the miner must have covered toward B before the cancel is issued. */
const CHASE_RINGS = 2;
/** How far from the nominal kick delay the per-tick measurement may read. */
const KICK_SLACK = 1;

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
 * Record every change of the miner, per tick: its object, whether it has tasks,
 * and where it stands. The kick delay is a tick count, and a poll cannot see
 * the tick the queue emptied or filled.
 */
const traceMiner = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const scene = window.__e2eScene;
    const rows = [];
    let lastKey = null;
    window.__e2eMinerTrace = rows;
    window.__e2eTickHooks.push((tick) => {
        const miner = debug.localPlayer.getOwnedObjects(true).find((object) => object.isSpawned
            && !object.isDestroyed
            && (object.name === scene.minerName || object.name === scene.deployedName));
        if (!miner) return;
        const tasks = miner.unitOrderTrait.getTasks().length;
        const key = `${miner.id}|${tasks > 0}`;
        if (key === lastKey) return;
        lastKey = key;
        rows.push({
            tick, name: miner.name, deployed: !miner.isVehicle?.(), tasks,
            rx: miner.tile.rx, ry: miner.tile.ry,
        });
    });
});
const readMinerTrace = (page) => page.evaluate(() => window.__e2eMinerTrace);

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
    await installTickHook(page);
    await traceMiner(page);
    await caption(page, 'AC-1: harvest order on the FAR patch\nit queues MoveTask + DeployIntoTask and drives');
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
    await untilTick(page, CHASE_TICKS, {
        pollMs: CHASE_MS,
        each: async () => {
            const row = await readMiner(page);
            chase.push({ ...row, moved: ringDistance(row, startCell), toB: ringDistance(row, scene.centreB) });
            if (!heading && row.tasks > 0) {
                const queued = await readMinerTasks(page);
                const deploy = queued?.tasks.find((task) => /Deploy/.test(task.task));
                const move = queued?.tasks.find((task) => /Move/.test(task.task) && task.rx !== null);
                if (deploy || move) heading = { queued, deploy: deploy ?? null, move: move ?? null };
            }
            if (row.deployed) return true;
            if (row.tasks > 0 && ringDistance(row, startCell) >= CHASE_RINGS) { onTheRoad = row; return true; }
            return false;
        },
    });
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
    const orderedOnTick = await readTick(page);
    await orderAtTile(page, [minerId], OrderType.Move, cancelCell);
    // `orderAtTile` only queues the action for the next game turn: a read taken
    // here still holds the tree from before the order.
    let afterOrder = null;
    let lastTree = null;
    await untilTick(page, APPLY_TICKS, {
        pollMs: APPLY_POLL_MS,
        each: async () => {
            lastTree = await readMinerTasks(page);
            const applied = lastTree?.tasks.some((task) => task.task === 'MoveTask'
                && task.rx === cancelCell.rx && task.ry === cancelCell.ry);
            if (applied) afterOrder = lastTree;
            return applied;
        },
    });
    section('the fresh Move order drops the deploy the gather order had queued (AC-10)');
    log(`  order sent on tick ${orderedOnTick}; the drive aimed at the cancel cell on tick`
        + ` ${afterOrder?.tick ?? 'never'}: ${JSON.stringify((afterOrder ?? lastTree)?.tasks)}`);
    expect(afterOrder !== null,
        `the order reached the simulation within ${APPLY_TICKS} ticks: the drive now aims at the cancel cell`,
        { cancelCell, orderedOnTick, last: lastTree });
    expect(afterOrder !== null && !afterOrder.tasks.some((task) => /Deploy/.test(task.task)),
        'no DeployIntoTask survives it',
        { tasks: afterOrder?.tasks ?? null });

    // ------------------------------------- the drive, the wait, and the kick
    await caption(page, 'AC-10a: it drives to the ordered cell and STANDS\nthe kick delay starts over from arrival');
    const rows = [];
    let standing = false;
    let polledDeploy = null;
    const sweep = { centre: cancelCell, radius: general.longScan, keep: [...oreA, ...oreB], tiberium: LandType.Tiberium };
    let swept = 0;
    await untilTick(page, WATCH_TICKS, {
        each: async () => {
            // Ore grows and spreads (`OreSpread`) and the long scan reaches 48
            // cells, so the kick's target is only about the two planted patches
            // if everything else is swept before it can fire, on every poll
            // from the order on rather than once at arrival.
            swept += (await clearOre(page, sweep)).removed;
            const row = await readMiner(page);
            rows.push({
                ...row,
                toC: ringDistance(row, cancelCell),
                toA: ringDistance(row, scene.centreA),
                toB: ringDistance(row, scene.centreB),
            });
            if (!standing && !row.deployed && row.tasks === 0 && ringDistance(row, cancelCell) <= 1) {
                standing = true;
                await caption(page, 'AC-10a: it stands where it was sent, with ore in short scan\nnothing may happen for SlaveMinerKickFrameDelay = 150 ticks');
            }
            if (row.deployed) polledDeploy = row;
            return row.deployed;
        },
    });
    table('  the cancelled relocation, every second sample', everyNth(rows, 2),
        ['tick', 'miner', 'rx', 'ry', 'deployed', 'tasks', 'onOre', 'toC', 'toA', 'toB']);

    // The verdict comes from the per-tick trace, not from the polled rows.
    const trace = await readMinerTrace(page);
    table('  every change of the miner, per tick', trace,
        ['tick', 'name', 'deployed', 'tasks', 'rx', 'ry']);
    const fromOrder = trace.filter((row) => row.tick >= afterOrder?.tick);
    const arrival = fromOrder.find((row) => !row.deployed && row.tasks === 0) ?? null;
    const kick = arrival ? fromOrder.find((row) => row.tick > arrival.tick && row.tasks > 0) ?? null : null;
    const firstDeployed = trace.find((row) => row.deployed) ?? null;

    section('it never deploys where it was heading (AC-10)');
    const nearB = trace.filter((row) => row.deployed
        && ringDistance(row, scene.centreB) <= PATCH_REACH);
    expect(nearB.length === 0,
        'no tick of the whole run had it deployed within reach of patch B',
        { changes: trace.length, offenders: nearB.slice(0, 3), patchB: scene.centreB, reach: PATCH_REACH });

    section('it drives to the ordered cell instead (AC-10)');
    expect(arrival !== null && ringDistance(arrival, cancelCell) <= 1,
        'it arrived at the cancel cell and stopped there with nothing queued',
        { cancelCell, arrival, last: trace[trace.length - 1] ?? null });
    log(`  arrived at ${arrival?.rx},${arrival?.ry} on tick ${arrival?.tick};`
        + ` ${swept} stray ore overlays swept within the long scan`);

    section('it owes a full SlaveMinerKickFrameDelay from arrival (AC-10a)');
    expect(kick !== null, 'it kicked itself with no further order',
        { arrival, last: trace[trace.length - 1] ?? null, polls: rows.length });
    const idle = kick && arrival ? kick.tick - arrival.tick : null;
    log(`  stood from tick ${arrival?.tick} to the kick on tick ${kick?.tick}: ${idle} ticks`
        + ` (${idle === null ? '?' : (idle / 60).toFixed(2)} s at speed 6);`
        + ` SlaveMinerKickFrameDelay is ${general.kickFrameDelay}`);
    // The arrival tick is itself the first idle tick, so the 150th lands 149
    // ticks after it. One tick of slack each way is the hook's read order.
    expect(idle !== null && Math.abs(idle - general.kickFrameDelay) <= KICK_SLACK,
        `the wait was the kick delay to within ${KICK_SLACK} ticks`,
        { measured: idle, kickFrameDelay: general.kickFrameDelay, slack: KICK_SLACK });
    expect(!!firstDeployed && !!kick && firstDeployed.tick > kick.tick,
        'and it was still a vehicle until the kick',
        { firstDeployed, kick });

    section('and then it deploys at the patch it now has in short scan (AC-8)');
    expect(firstDeployed !== null,
        'it deployed on its own, with no further order',
        { last: trace[trace.length - 1] ?? null });
    expect(!!firstDeployed && ringDistance(firstDeployed, scene.centreA) <= PATCH_REACH,
        'it deployed beside patch A -- the patch that came into its short scan at the cancel cell',
        { at: firstDeployed, patchA: scene.centreA,
          rings: firstDeployed ? ringDistance(firstDeployed, scene.centreA) : null, reach: PATCH_REACH });
    expect(!!polledDeploy && !polledDeploy.onOre, 'and beside it, never on an ore cell',
        { onOre: polledDeploy?.onOre ?? null });

    await caption(page, 'Done (AC-10, AC-10a): it abandoned the far patch, stood its full delay\nand kicked itself at the near one');
    await page.waitForTimeout(2000);
}
