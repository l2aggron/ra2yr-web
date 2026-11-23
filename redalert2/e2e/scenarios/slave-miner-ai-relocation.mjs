// An AI-owned Slave Miner goes to ore the human's miner will not walk to, and
// deploys there once (AC-8, AC-8a).
//
// Two idle mobile miners stand side by side, one human and one AI, with the
// only ore on the map inside `SlaveMinerLongScan` of both and outside
// `SlaveMinerShortScan` of both. Retail wakes them differently:
// `SlaveManagerClass::ShouldWakeUpNow` 0x6B1020 answers yes at once for a house
// that is not human (gamemd.exe.c:571157-571158) and asks a human's miner for
// ore inside the short scan (c:571163-571168). So after
// `[General]SlaveMinerKickFrameDelay` the AI's miner drives off and the
// human's stands.
//
// "No thrash" is the second half: once deployed beside ore, the short scan keeps
// finding it, so the miner has no reason to pack up again
// (`ProcessDeployAction` 0x6AFD60 case 5). The run counts every deploy and
// undeploy of the AI's miner, per tick, through six kick periods after it lands.
//
// Staging: both miners are spawned, because what the kick reads is the owner,
// the idle time and the ore, and none of those depends on how the unit got
// there. They are held with `moveTrait.setDisabled` while the camera is framed
// (`tickMobile` keeps the idle count at zero for a disabled move) and released
// in one call, so both clocks start on the same tick.
import {
    ObjectType, LandType,
    caption, markAction, frameCast, revealCast, orFail,
} from '../lib/game.mjs';
import {
    ORE_DISTANCE, PATCH_REACH, FRAME_PADDINGS, ringDistance,
    SCENE_MAP, toYuriSkirmish, stageYuriScene, clearOre, plantOre, findOpenCell,
    readGeneralKeys, installTickHook, readTick, untilTick,
} from '../lib/slaveMiner.mjs';

export const description =
    'An idle AI Slave Miner drives to ore outside its short scan and deploys exactly once, '
    + 'while the human miner beside it stands';

// The local player has to be Yuri, a saved preference the lobby reads before
// it exists, so the scenario walks the lobby itself.
export const boot = 'menu';
export const map = SCENE_MAP;

/** Budgets in simulation ticks (speed 6 runs 60 of them a second). */
const DEPLOY_TICKS = 3000;
/** Six kick periods: a miner that repacks would do so inside this window. */
const KICK_PERIODS_WATCHED = 6;
/** How far from the nominal kick delay the per-tick measurement may read. */
const KICK_SLACK = 1;
/** How long the shroud may take to show the revealed patch. */
const REVEAL_TICKS = 120;

/** A live hostile AI house with assets: an empty house is removed within a second. */
const spawnAiMiner = (page, cell, vehicleType) => page.evaluate(([rx, ry, type]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const houses = game.playerList.getCombatants()
        .filter((player) => player !== debug.localPlayer && player.isAi && !player.defeated
            && !game.alliances.areAllied(player, debug.localPlayer))
        .map((player) => ({ player, assets: player.getOwnedObjects(true).length }))
        .sort((a, b) => b.assets - a.assets);
    if (!houses.length || !houses[0].assets) return { error: 'no hostile AI house with assets' };
    const house = houses[0].player;
    const unit = game.createUnitForPlayer(game.rules.getObject('SMIN', type), house);
    try {
        game.spawnObject(unit, game.map.tiles.getByMapCoords(rx, ry));
    } catch (error) {
        house.removeOwnedObject(unit);
        unit.dispose();
        return { error: `could not spawn the AI miner: ${error}` };
    }
    window.__e2eCast.aiMiner = unit;
    return { id: unit.id, house: house.name, isAi: house.isAi };
}, [cell.rx, cell.ry, vehicleType]);

/**
 * Show the patch to the AI house. `ConstructionWorker.isTileBuildable` refuses a
 * cell shrouded for the placing house, so an AI that never explored the patch
 * parks at the edge of its own sight: measured 2026-11-23, 8 rings from the
 * patch centre at Sight=4. Retail's search takes no house at all
 * (`FindPlacementCells2` 0x6B0300 -> `NearByLocation` 0x56DC20). That divergence
 * is a separate question from the kick and the thrash this run measures, so the
 * staging removes it and the task doc records it.
 */
const revealPatchToAi = (page, aiId, centre, radius) => page.evaluate(([id, rx, ry, reach]) => {
    const game = window.__ra2debug.game;
    const shroud = game.mapShroudTrait.getPlayerShroud(game.getObjectById(id).owner);
    shroud.revealAround(game.map.tiles.getByMapCoords(rx, ry), reach);
}, [aiId, centre.rx, centre.ry, radius]);

/** `revealAround` only invalidates: the shroud answers after its next update. */
const aiSeesPatch = (page, aiId, centre) => page.evaluate(([id, rx, ry]) => {
    const game = window.__ra2debug.game;
    const shroud = game.mapShroudTrait.getPlayerShroud(game.getObjectById(id).owner);
    return !shroud.isShrouded(game.map.tiles.getByMapCoords(rx, ry));
}, [aiId, centre.rx, centre.ry]);

/** Hold or release both miners in one call, so their idle clocks start together. */
const holdMiners = (page, ids, disabled) => page.evaluate(([unitIds, off]) => {
    const game = window.__ra2debug.game;
    for (const id of unitIds) game.getObjectById(id).moveTrait.setDisabled(off);
    return game.currentTick;
}, [ids, disabled]);

/**
 * Nobody shoots: the miners are armed (`[SMIN] Primary=20mmRapid`) and stand
 * beside an enemy, and an attack task would reset the idle time under test.
 */
const disarm = (page, ids) => page.evaluate((unitIds) => {
    const debug = window.__ra2debug;
    const units = [...debug.localPlayer.getOwnedObjects(true),
        ...unitIds.map((id) => debug.game.getObjectById(id))];
    let disarmed = 0;
    for (const unit of units) {
        if (!unit.attackTrait?.setDisabled) continue;
        unit.attackTrait.setDisabled(true);
        disarmed++;
    }
    return disarmed;
}, ids);

/**
 * Follow each miner through its morphs (`replacedBy`) and record, per tick,
 * every change of its object or of whether it has tasks. The building a miner
 * becomes is a new object with its own weapon, so it is disarmed here: a
 * running attack task closes the deployed miner's relocation check
 * (`tickDeployed` returns while `hasTasks()`), and "it never packed up" would
 * then hold whatever the check decides.
 */
const traceMiners = (page, sides) => page.evaluate((wanted) => {
    const game = window.__ra2debug.game;
    const trace = {};
    window.__e2eTrace = trace;
    const current = {};
    for (const [side, id] of Object.entries(wanted)) {
        trace[side] = [];
        current[side] = { object: game.getObjectById(id), key: null };
    }
    window.__e2eTickHooks.push((tick) => {
        for (const [side, state] of Object.entries(current)) {
            while (state.object.replacedBy) state.object = state.object.replacedBy;
            const unit = state.object;
            if (!unit.isSpawned || unit.isDestroyed) continue;
            if (unit.attackTrait) {
                unit.attackTrait.setDisabled(true);
                // A shot picked up on the tick the build-up ended would sit in
                // the queue for good once its weapon is disabled.
                for (const task of unit.unitOrderTrait.getTasks()) {
                    if (task.constructor?.name === 'AttackTask' && !task.isCancelling()) task.cancel();
                }
            }
            const queue = unit.unitOrderTrait.getTasks();
            const tasks = queue.length;
            const key = `${unit.id}|${tasks > 0}`;
            if (key === state.key) continue;
            state.key = key;
            trace[side].push({
                tick, side, name: unit.name, deployed: !unit.isVehicle?.(), tasks,
                queue: queue.map((task) => task.constructor?.name ?? '?').join(' ') || '-',
                rx: unit.tile.rx, ry: unit.tile.ry,
                onOre: unit.tile.landType === window.__e2eScene.tiberium,
            });
        }
    });
}, sides);

const readTrace = (page) => page.evaluate(() => window.__e2eTrace);

/** The number of vehicle-to-building and building-to-vehicle changes in a trace. */
const countMorphs = (rows) => {
    let deploys = 0;
    let undeploys = 0;
    for (let i = 1; i < rows.length; i++) {
        if (!rows[i - 1].deployed && rows[i].deployed) deploys++;
        if (rows[i - 1].deployed && !rows[i].deployed) undeploys++;
    }
    return { deploys, undeploys };
};

export async function run({ page, config, expect, table, section, log }) {
    await toYuriSkirmish(page, log, { map: config.map ?? map });

    section('staging a human and an AI miner with ore only in their long scan');
    const general = await readGeneralKeys(page);
    log(`  [General] SlaveMinerShortScan=${general.shortScan}`
        + ` SlaveMinerLongScan=${general.longScan}`
        + ` SlaveMinerKickFrameDelay=${general.kickFrameDelay}`);
    const { scene, staged, oreB } = await stageYuriScene(page, {
        expect, log, minerAt: [ORE_DISTANCE, 3],
    });
    const humanId = staged.report.miner[0];
    await holdMiners(page, [humanId], true);

    // Patch A goes: the only ore left is patch B, across the base from both.
    const sweep = {
        centre: scene.home,
        radius: general.longScan + ORE_DISTANCE,
        keep: oreB,
        tiberium: LandType.Tiberium,
    };
    const removed = await clearOre(page, sweep);
    log(`  ${removed.removed} ore overlays removed; patch B keeps ${oreB.length} cells`);

    const at = (along, across) => ({
        rx: scene.home.rx + scene.axis.x * along + scene.perp.x * across,
        ry: scene.home.ry + scene.axis.y * along + scene.perp.y * across,
    });
    const aiCell = orFail(await findOpenCell(page, [
        at(ORE_DISTANCE, 1), at(ORE_DISTANCE, -1), at(ORE_DISTANCE + 1, 1),
        at(ORE_DISTANCE + 1, -1), at(ORE_DISTANCE, -2), at(ORE_DISTANCE + 1, 0),
    ], [LandType.Clear, LandType.Road, LandType.Rough]), 'find a cell for the AI miner');
    const aiMiner = orFail(await spawnAiMiner(page, aiCell, ObjectType.Vehicle), 'spawn the AI miner');
    await holdMiners(page, [aiMiner.id], true);
    const disarmed = await disarm(page, [aiMiner.id]);
    log(`  human miner #${humanId}; AI miner #${aiMiner.id} (${aiMiner.house}) at`
        + ` ${aiCell.rx},${aiCell.ry}; ${disarmed} units disarmed`);

    const humanCell = { rx: staged.report.miner[2], ry: staged.report.miner[3] };
    const nearestOre = (cell) => Math.min(...oreB.map((ore) => ringDistance(cell, ore)));
    section('the staging asks the question it means to ask');
    expect(aiMiner.isAi, 'the second miner belongs to an AI house', aiMiner);
    await revealPatchToAi(page, aiMiner.id, scene.centreB, general.shortScan);
    const explored = await untilTick(page, REVEAL_TICKS, {
        each: () => aiSeesPatch(page, aiMiner.id, scene.centreB),
    });
    expect(explored.stopped, 'and that house has explored the patch',
        { patchB: scene.centreB, ticks: explored.ticks });
    for (const [who, cell] of [['human', humanCell], ['AI', aiCell]]) {
        const rings = nearestOre(cell);
        expect(rings > general.shortScan && rings <= general.longScan,
            `the ${who} miner has the ore outside its short scan and inside its long scan`,
            { rings, shortScan: general.shortScan, longScan: general.longScan });
    }

    section('framing');
    const patchCells = oreB.map((ore) => ({ rx: ore.rx, ry: ore.ry }));
    const revealed = await revealCast(page, null, { extraTiles: patchCells });
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding, extraTiles: patchCells });
        framed.padding = padding;
        log(`  framed at padding ${padding}: ${JSON.stringify(framed)}`);
        if (framed.visible) break;
    }
    expect(revealed.clear, 'both miners and the patch are out of the shroud', revealed);
    expect(framed.visible, 'and all of them are on screen', framed);

    await markAction(page, {
        caption: 'AC-8: two idle Slave Miners, human and AI\nthe only ore is outside their short scan',
    });

    await installTickHook(page);
    await traceMiners(page, { ai: aiMiner.id, human: humanId });
    const releasedOn = await holdMiners(page, [humanId, aiMiner.id], false);
    log(`  both miners released on tick ${releasedOn}`);
    await caption(page, 'AC-8: both wait out SlaveMinerKickFrameDelay = 150 ticks\nthen the AI miner goes and the human miner stays');

    const keepPatch = () => plantOre(page, oreB, ObjectType.Overlay);
    const aiDeployed = async () => (await readTrace(page)).ai.some((row) => row.deployed);
    const toDeploy = await untilTick(page, DEPLOY_TICKS, {
        each: async () => {
            await clearOre(page, sweep);
            await keepPatch();
            return aiDeployed();
        },
    });
    log(`  the AI miner ${toDeploy.stopped ? 'deployed' : 'had not deployed'}`
        + ` ${toDeploy.ticks} ticks after the release`);

    await caption(page, 'AC-8a: the AI miner works its patch\nit must not pack up and deploy again');
    const noThrashTicks = KICK_PERIODS_WATCHED * general.kickFrameDelay;
    await untilTick(page, noThrashTicks, {
        each: async () => {
            await clearOre(page, sweep);
            await keepPatch();
            return false;
        },
    });
    const endTick = await readTick(page);
    const trace = await readTrace(page);
    table('  every change of the AI miner, per tick', trace.ai,
        ['tick', 'name', 'deployed', 'tasks', 'queue', 'rx', 'ry', 'onOre']);
    table('  every change of the human miner, per tick', trace.human,
        ['tick', 'name', 'deployed', 'tasks', 'queue', 'rx', 'ry']);

    section('the AI miner gets up after the kick delay (AC-8)');
    const aiKick = trace.ai.find((row) => row.tick > releasedOn && row.tasks > 0) ?? null;
    const waited = aiKick ? aiKick.tick - releasedOn : null;
    log(`  released on tick ${releasedOn}, first task on tick ${aiKick?.tick}: ${waited} ticks`
        + ` (${waited === null ? '?' : (waited / 60).toFixed(2)} s at speed 6)`);
    expect(aiKick !== null, 'it queued a task with no order given', { rows: trace.ai.length });
    expect(waited !== null && Math.abs(waited - general.kickFrameDelay) <= KICK_SLACK,
        `after SlaveMinerKickFrameDelay, to within ${KICK_SLACK} ticks`,
        { measured: waited, kickFrameDelay: general.kickFrameDelay, slack: KICK_SLACK });

    section('it deploys beside the patch (AC-8)');
    const aiLanded = trace.ai.find((row) => row.deployed) ?? null;
    expect(aiLanded !== null, `it deployed within ${DEPLOY_TICKS} ticks`, { last: trace.ai.at(-1) });
    expect(!!aiLanded && ringDistance(aiLanded, scene.centreB) <= PATCH_REACH,
        'beside patch B',
        { at: aiLanded, patchB: scene.centreB,
          rings: aiLanded ? ringDistance(aiLanded, scene.centreB) : null, reach: PATCH_REACH });
    expect(!!aiLanded && !aiLanded.onOre, 'and never on an ore cell', { onOre: aiLanded?.onOre ?? null });

    section('it deploys once and stays (AC-8a)');
    const morphs = countMorphs(trace.ai);
    const watchedAfter = aiLanded ? endTick - aiLanded.tick : 0;
    log(`  ${morphs.deploys} deploy and ${morphs.undeploys} undeploy transitions;`
        + ` ${watchedAfter} ticks watched after the landing`);
    expect(watchedAfter >= noThrashTicks,
        `the deployed miner was watched for ${KICK_PERIODS_WATCHED} kick periods`,
        { watchedAfter, wanted: noThrashTicks });
    const lastAi = trace.ai[trace.ai.length - 1];
    expect(!!lastAi?.deployed && lastAi.tasks === 0,
        'it ended the watch with no task, so its relocation check was open',
        { last: lastAi });
    expect(morphs.deploys === 1, 'exactly one deploy transition', morphs);
    expect(morphs.undeploys === 0, 'and no undeploy', morphs);

    section('the human miner beside it stands (AC-8)');
    const humanWatched = endTick - releasedOn;
    log(`  the human miner was watched for ${humanWatched} ticks`
        + ` (${(humanWatched / general.kickFrameDelay).toFixed(1)} kick periods)`);
    expect(humanWatched >= 3 * general.kickFrameDelay,
        'it was watched through at least three kick periods',
        { humanWatched, kickFrameDelay: general.kickFrameDelay });
    expect(trace.human.every((row) => row.tasks === 0),
        'and never queued a task', { rows: trace.human });
    expect(trace.human.every((row) => !row.deployed),
        'and never deployed', { rows: trace.human });

    await caption(page, 'Done (AC-8, AC-8a): the AI miner found the far ore and deployed once\nthe human miner stayed parked');
    await page.waitForTimeout(2000);
}
