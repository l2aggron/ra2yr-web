// Reproduces the live evidence of the disc-drain task (AC-1..AC-4): what a
// power plant's animation slots do while a Floating Disc drains the house.
//
// Retail: HouseClass::UpdatePower 0x508C30 raises IsBeingDrained;
// BuildingClass::IsPoweredActive 0x4555D0 then reports a PoweredSpecial=yes
// building as unpowered and UpdatePowerAnims 0x4549B0 clears every slot whose
// art declares <Prop>PoweredSpecial, playing the LowPower family instead.
// Stock art keys the ActiveAnim of GAPOWR, NAPOWR and NANRCT but not YAPOWR, and only
// NANRCT declares LowPower -- so the plants must not all behave alike.
//
// The second phase discriminates the drain from an ordinary brownout: a plant
// carries ActiveAnimPowered=false, so retail's brownout arm never stops it
// (SPEC-DRAIN-24) while the drain arm does (SPEC-DRAIN-21). Low power alone
// must therefore leave the plant turning.
import {
    AnimationType, AnimationState, ObjectType, PowerLevel,
    sample, spawnForEnemy, spawnOnTile, orFail, despawnOwned, frameOn,
    caption, markAction, revealCast, frameCast, actionMark, muteBots,
} from '../lib/game.mjs';

export const description =
    'Drained power plants: GAPOWR/NAPOWR active anim frozen, NANRCT swaps to LowPower, YAPOWR unchanged, '
    + 'and low power alone stops nothing';

export const consoleFilter = /drain|Drain/;

const PHASE_SAMPLES = 5;
const PHASE_MS = 400;
const SETTLE_MS = 3000;
const REACT_MS = 1200;

// A land building with a -100 drain (rulesmd.ini [GATECH]): the step is small
// enough to land the house's drain inside the window one power plant covers.
const CONSUMER = 'GATECH';
const MAX_CONSUMERS = 24;

const stateName = (value) =>
    Object.keys(AnimationState).find((key) => AnimationState[key] === value) ?? String(value);

const levelName = (value) =>
    Object.keys(PowerLevel).find((key) => PowerLevel[key] === value) ?? String(value);

// One sample of the plant renderable's animation slots plus the sim state
// that is supposed to drive them.
const probe = ([plantId, enemyName, activeType, lowPowerType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const enemy = game.playerList.getCombatants().find((player) => player.name === enemyName);
    const plant = enemy?.getOwnedObjectById(plantId);
    if (!plant) return { error: `plant #${plantId} is gone from ${enemyName}` };
    const renderable = debug.renderableManager.getRenderableByGameObject(plant);
    if (!renderable) return { error: `no renderable for plant #${plantId}` };
    const slots = (type) => (renderable.animObjects.get(type) ?? []).map((object) => {
        const animation = renderable.animations.get(object);
        return {
            visible: object.get3DObject().visible,
            state: animation?.getState?.(),
            frame: animation?.getCurrentFrame?.(),
        };
    });
    const active = slots(activeType);
    const lowPower = slots(lowPowerType);
    const houseState = enemy.powerTrait?.debugGetState?.() ?? {};
    return {
        tick: game.currentTick,
        drained: !!plant.drainableTrait?.isDrained(),
        houseDrained: !!enemy.powerTrait?.isDrained?.(),
        powerLevel: enemy.powerTrait?.level,
        houseOutput: houseState.power,
        houseDrain: houseState.drain,
        poweredSpecial: !!plant.rules.poweredSpecial,
        activeSlots: active.length,
        activeVisible: active.filter((slot) => slot.visible).length,
        activeStates: [...new Set(active.map((slot) => slot.state))],
        activeFrames: active.map((slot) => slot.frame),
        lowPowerSlots: lowPower.length,
        lowPowerVisible: lowPower.filter((slot) => slot.visible).length,
    };
};

const phase = async (page, plantId, enemyName) => {
    const rows = await sample(page, probe, {
        every: PHASE_MS,
        times: PHASE_SAMPLES,
        arg: [plantId, enemyName, AnimationType.ACTIVE, AnimationType.LOW_POWER],
    });
    const broken = rows.find((row) => row.error);
    if (broken) throw new Error(broken.error);
    for (const row of rows) {
        row.states = row.activeStates.map(stateName).join('/');
        row.power = levelName(row.powerLevel);
    }
    return rows;
};

const framesMoved = (rows) => {
    const first = JSON.stringify(rows[0].activeFrames);
    return rows.some((row) => JSON.stringify(row.activeFrames) !== first);
};
const allVisible = (rows) =>
    rows.every((row) => row.activeSlots > 0 && row.activeVisible === row.activeSlots);
const noneVisible = (rows) => rows.every((row) => row.activeVisible === 0);
const anyPaused = (rows) => rows.some((row) => row.activeStates.includes(AnimationState.PAUSED));
const allPaused = (rows) =>
    rows.every((row) => row.activeStates.length === 1 && row.activeStates[0] === AnimationState.PAUSED);

const COLUMNS = ['t', 'tick', 'drained', 'houseDrained', 'power', 'houseOutput', 'houseDrain',
    'activeSlots', 'activeVisible', 'states', 'activeFrames', 'lowPowerSlots', 'lowPowerVisible'];

/**
 * Put an own Floating Disc on the plant's foundation tile and start the link
 * through the sim's own entry point, so the cell and target checks really run.
 * Returns the disc's id.
 */
async function attachDisc(page, plant) {
    const disc = orFail(await spawnOnTile(page, 'DISK', ObjectType.Vehicle, plant.tile, { radius: 4 }), 'spawn DISK');
    const started = await page.evaluate(([plantId, discId, enemyName]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const enemy = game.playerList.getCombatants().find((player) => player.name === enemyName);
        const target = enemy.getOwnedObjectById(plantId);
        const drainer = debug.localPlayer.getOwnedObjectById(discId);
        if (!drainer?.drainTrait) return { error: 'the disc has no drainTrait' };
        drainer.drainTrait.startDrain(target, drainer.primaryWeapon ?? undefined, game);
        return { drained: !!target.drainableTrait?.isDrained() };
    }, [plant.id, disc.id, plant.enemy]);
    orFail(started, 'start the drain');
    await page.waitForTimeout(REACT_MS);
    return disc.id;
}

/** Release the link and take the disc off the map so it cannot re-acquire. */
async function releaseDisc(page, discId) {
    await page.evaluate((id) => {
        const debug = window.__ra2debug;
        debug.localPlayer.getOwnedObjectById(id).drainTrait.release(debug.game);
    }, discId);
    await despawnOwned(page, [discId]);
    await page.waitForTimeout(REACT_MS);
}

/**
 * Put the watched plant on the cast, take the shroud off it, frame it and
 * open the recording on it. `revealCast.clear` and `frameCast.visible` are the
 * standing checks that the plant being asserted on is on screen.
 */
let recordingMarked = false;
// frameOn also sets the recording's start; once the first plant has marked it,
// a later pan must not move it, or the clip drops the earlier phases.
async function reframe(page, tile) {
    const markedAt = actionMark.at;
    await frameOn(page, tile);
    if (recordingMarked) actionMark.at = markedAt;
}
async function stage(page, expect, plantIds, enemyName, line) {
    await page.evaluate(([ids, name]) => {
        const game = window.__ra2debug.game;
        const enemy = game.playerList.getCombatants().find((player) => player.name === name);
        window.__e2eCast = { game };
        ids.forEach((id, index) => { window.__e2eCast[`plant${index}`] = enemy.getOwnedObjectById(id); });
    }, [[plantIds].flat(), enemyName]);
    const revealed = await revealCast(page);
    expect(revealed.clear, 'the watched plant is out of the shroud', revealed);
    const framed = await frameCast(page);
    expect(framed.visible, 'the watched plant is on screen', framed);
    // The recording starts at the LAST mark, so mark once, before the first
    // plant; later stages only re-caption.
    if (recordingMarked) {
        await caption(page, line);
    } else {
        recordingMarked = true;
        await markAction(page, { caption: line });
    }
}

const houseState = (page, enemyName) => page.evaluate((name) => {
    const game = window.__ra2debug.game;
    const enemy = game.playerList.getCombatants().find((player) => player.name === name);
    return { ...enemy.powerTrait.debugGetState(), level: enemy.powerTrait.level };
}, enemyName);

async function runPlant(plantName, { page, expect, table, section, log }) {
    section(`${plantName}`);
    const plant = orFail(await spawnForEnemy(page, plantName, ObjectType.Building), `spawn ${plantName}`);
    log(`  enemy ${plant.enemy}: ${plant.name}#${plant.id} at ${plant.tile.rx},${plant.tile.ry}`);
    await reframe(page, plant.tile);
    await stage(page, expect, plant.id, plant.enemy,
        `drained-reactor-anim · game speed 6\n${plantName} · AC-1..AC-4 · no drain yet`);
    await page.waitForTimeout(SETTLE_MS);

    const before = await phase(page, plant.id, plant.enemy);
    table(`  ${plantName} before the drain`, before, COLUMNS);

    // The disc goes down only now: a disc parked on the plant beforehand can
    // acquire the drain on its own and spoil the "before" reading.
    const discId = await attachDisc(page, plant);
    await caption(page, `${plantName} · AC-1..AC-4 · drained: the house's PoweredSpecial slots`);

    const during = await phase(page, plant.id, plant.enemy);
    table(`  ${plantName} while drained`, during, COLUMNS);

    await releaseDisc(page, discId);
    await caption(page, `${plantName} · AC-2 · the link is gone`);

    const after = await phase(page, plant.id, plant.enemy);
    table(`  ${plantName} after the release`, after, COLUMNS);

    section(`${plantName} expectations`);
    expect(before.every((row) => !row.drained), `${plantName}: not drained before`,
        { drained: before.map((row) => row.drained) });
    expect(during.every((row) => row.drained && row.houseDrained),
        `${plantName}: the drain link really ran`,
        { drained: during.map((row) => row.drained), house: during.map((row) => row.houseDrained) });
    expect(after.every((row) => !row.drained), `${plantName}: released after`,
        { drained: after.map((row) => row.drained) });
    expect(before[0].activeSlots > 0, `${plantName}: has an ACTIVE anim slot`,
        { slots: before[0].activeSlots });

    if (plantName === 'YAPOWR') {
        // Retail quirk: the rules key without the art key -- the drain takes
        // the power but never touches the animation.
        // An empty Bio Reactor draws ONE of its two ACTIVE looks (the passenger
        // count picks it, SPEC-BIOR), so "unchanged" is exactly one visible slot.
        for (const [label, rows] of [['before', before], ['while drained', during], ['after', after]]) {
            expect(rows.every((row) => row.activeVisible === 1), `${plantName}: one ACTIVE look visible ${label}`,
                { visible: rows.map((row) => row.activeVisible), slots: rows[0].activeSlots });
            expect(!anyPaused(rows), `${plantName}: ACTIVE never paused ${label}`,
                { states: rows.map((row) => row.states) });
            expect(framesMoved(rows), `${plantName}: ACTIVE frames advancing ${label}`,
                { frames: rows.map((row) => row.activeFrames) });
        }
        return;
    }

    expect(allVisible(before), `${plantName}: ACTIVE visible before`,
        { visible: before.map((row) => row.activeVisible), slots: before[0].activeSlots });
    expect(!anyPaused(before), `${plantName}: ACTIVE running before`,
        { states: before.map((row) => row.states) });
    expect(framesMoved(before), `${plantName}: ACTIVE frames advancing before`,
        { frames: before.map((row) => row.activeFrames) });

    expect(noneVisible(during), `${plantName}: ACTIVE hidden while drained`,
        { visible: during.map((row) => row.activeVisible) });
    expect(allPaused(during), `${plantName}: ACTIVE paused while drained`,
        { states: during.map((row) => row.states) });
    expect(!framesMoved(during), `${plantName}: ACTIVE frames frozen while drained`,
        { frames: during.map((row) => row.activeFrames) });

    expect(allVisible(after), `${plantName}: ACTIVE visible again after the release`,
        { visible: after.map((row) => row.activeVisible) });
    expect(!anyPaused(after), `${plantName}: ACTIVE running again after the release`,
        { states: after.map((row) => row.states) });
    expect(framesMoved(after), `${plantName}: ACTIVE frames advancing after the release`,
        { frames: after.map((row) => row.activeFrames) });

    if (plantName !== 'NANRCT') return;

    // Only the Soviet reactor's art declares LowPower, and it must show in
    // place of the stopped ActiveAnim -- and only then.
    expect(during[0].lowPowerSlots > 0, `${plantName}: has a LOW_POWER anim slot`,
        { slots: during[0].lowPowerSlots });
    expect(before.every((row) => row.lowPowerVisible === 0), `${plantName}: LOW_POWER hidden before`,
        { visible: before.map((row) => row.lowPowerVisible) });
    expect(during.every((row) => row.lowPowerVisible === row.lowPowerSlots),
        `${plantName}: LOW_POWER visible while drained`,
        { visible: during.map((row) => row.lowPowerVisible), slots: during[0].lowPowerSlots });
    expect(after.every((row) => row.lowPowerVisible === 0), `${plantName}: LOW_POWER hidden again after`,
        { visible: after.map((row) => row.lowPowerVisible) });
}

/**
 * The discriminating case: low power on its own must NOT stop a plant, only a
 * drain link must. Two GAPOWR go up for the enemy house and consumers are
 * added until the house is one plant away from a brownout; one plant is then
 * destroyed, and the survivor is watched through Normal -> Low -> drained ->
 * released. Low and drained both report `powerLevel: Low`, so the table shows
 * the two apart on the animation alone.
 */
async function runBrownoutVsDrain({ page, expect, table, section, log }) {
    section('brownout vs drain (GAPOWR)');
    const doomed = orFail(await spawnForEnemy(page, 'GAPOWR', ObjectType.Building, { maxRing: 20 }), 'spawn the first GAPOWR');
    const survivor = orFail(await spawnForEnemy(page, 'GAPOWR', ObjectType.Building, { maxRing: 20 }), 'spawn the second GAPOWR');
    log(`  enemy ${survivor.enemy}: GAPOWR#${doomed.id} (to be destroyed) and GAPOWR#${survivor.id} (watched)`);
    await reframe(page, survivor.tile);
    await stage(page, expect, [doomed.id, survivor.id], survivor.enemy,
        'drained-reactor-anim · game speed 6\nGAPOWR pair · AC-6 · both plants standing');
    await page.waitForTimeout(SETTLE_MS);

    const plantOutput = await page.evaluate(([id, name]) => {
        const game = window.__ra2debug.game;
        const enemy = game.playerList.getCombatants().find((player) => player.name === name);
        return enemy.getOwnedObjectById(id).rules.power;
    }, [doomed.id, doomed.enemy]);

    // The AI base carries thousands of output against almost no drain, and the
    // plants of the phases above are still standing. Take every other producer
    // down first, so the house's output is exactly these two plants and a
    // handful of consumers can put it one plant from a brownout.
    const removed = await page.evaluate(([name, keepA, keepB]) => {
        const game = window.__ra2debug.game;
        const enemy = game.playerList.getCombatants().find((player) => player.name === name);
        const producers = enemy.getOwnedObjects(true)
            .filter((object) => object.isBuilding?.() && object.rules.power > 0
                && object.id !== keepA && object.id !== keepB);
        for (const producer of producers) game.destroyObject(producer, undefined, true);
        return producers.length;
    }, [survivor.enemy, doomed.id, survivor.id]);
    await page.waitForTimeout(REACT_MS);
    log(`  ${removed} other power producer(s) of ${survivor.enemy} removed`);

    // A plant's output is proportional to its hit points (GetPowerOutput
    // @0x44E7B0 scales by the health ratio). A fresh plant stands at full hit
    // points (SPEC-BIOR-40), but these two may have taken hits since they were
    // placed (the local base is 3-20 cells away), and the check below compares
    // the house tally with the nominal Power, which agree only at full health. healToFull is
    // synchronous: the tally follows in the same call (SPEC-BIOR-41). The tally
    // is read inside that call, because a hit landing between the heal and a
    // later read would lower it again.
    const full = await page.evaluate(([name, ids]) => {
        const game = window.__ra2debug.game;
        const enemy = game.playerList.getCombatants().find((player) => player.name === name);
        for (const id of ids) {
            const plant = enemy.getOwnedObjectById(id);
            plant.healthTrait.healToFull(plant, game);
        }
        return { ...enemy.powerTrait.debugGetState(), level: enemy.powerTrait.level };
    }, [survivor.enemy, [doomed.id, survivor.id]]);
    expect(full.power >= 2 * plantOutput, 'both plants are at full output before the consumers are sized', full);

    // Raise the house's drain until losing one plant tips it into low power,
    // while it is still comfortably powered right now.
    let consumers = 0;
    let state = await houseState(page, survivor.enemy);
    while (state.drain <= state.power - plantOutput) {
        if (consumers >= MAX_CONSUMERS) {
            throw new Error(`${MAX_CONSUMERS} ${CONSUMER} were not enough to bring `
                + `${survivor.enemy} within one plant of a brownout (${JSON.stringify(state)})`);
        }
        orFail(await spawnForEnemy(page, CONSUMER, ObjectType.Building, { maxRing: 20 }),
            `spawn consumer ${CONSUMER}`);
        consumers++;
        state = await houseState(page, survivor.enemy);
    }
    log(`  ${consumers} x ${CONSUMER} added: output ${state.power}, drain ${state.drain}, `
        + `one ${plantOutput}-power plant from a brownout`);

    const powered = await phase(page, survivor.id, survivor.enemy);
    table('  survivor while the house is powered', powered, COLUMNS);

    await page.evaluate(([id, name]) => {
        const game = window.__ra2debug.game;
        const enemy = game.playerList.getCombatants().find((player) => player.name === name);
        game.destroyObject(enemy.getOwnedObjectById(id), undefined, true);
    }, [doomed.id, doomed.enemy]);
    await page.waitForTimeout(REACT_MS);

    const brownout = await phase(page, survivor.id, survivor.enemy);
    table('  survivor while the house is on LOW POWER, no drain', brownout, COLUMNS);

    const discId = await attachDisc(page, survivor);
    const drained = await phase(page, survivor.id, survivor.enemy);
    table('  survivor while drained (still low power)', drained, COLUMNS);

    await releaseDisc(page, discId);
    const released = await phase(page, survivor.id, survivor.enemy);
    table('  survivor after the release (still low power)', released, COLUMNS);

    section('brownout vs drain expectations');
    expect(powered.every((row) => row.powerLevel === PowerLevel.Normal && !row.houseDrained),
        'the house starts powered and undrained',
        { level: powered.map((row) => row.power), output: powered[0].houseOutput, drain: powered[0].houseDrain });
    expect(allVisible(powered) && !anyPaused(powered) && framesMoved(powered),
        'the survivor animates while the house is powered',
        { visible: powered.map((row) => row.activeVisible), frames: powered.map((row) => row.activeFrames) });

    expect(brownout.every((row) => row.powerLevel === PowerLevel.Low),
        'destroying the other plant put the house on low power',
        { level: brownout.map((row) => row.power), output: brownout[0].houseOutput, drain: brownout[0].houseDrain });
    expect(brownout.every((row) => !row.houseDrained && !row.drained),
        'the brownout carries no drain link',
        { houseDrained: brownout.map((row) => row.houseDrained) });
    expect(allVisible(brownout), 'the survivor stays visible on low power alone',
        { visible: brownout.map((row) => row.activeVisible), slots: brownout[0].activeSlots });
    expect(!anyPaused(brownout), 'the survivor keeps running on low power alone',
        { states: brownout.map((row) => row.states) });
    expect(framesMoved(brownout), 'the survivor keeps advancing frames on low power alone',
        { frames: brownout.map((row) => row.activeFrames) });

    expect(drained.every((row) => row.drained && row.houseDrained), 'the drain link then ran on the survivor',
        { drained: drained.map((row) => row.drained) });
    expect(noneVisible(drained), 'the drain hides the survivor the brownout left alone',
        { visible: drained.map((row) => row.activeVisible) });
    expect(allPaused(drained), 'the drain pauses the survivor the brownout left alone',
        { states: drained.map((row) => row.states) });
    expect(!framesMoved(drained), 'frames frozen while drained',
        { frames: drained.map((row) => row.activeFrames) });

    expect(released.every((row) => !row.drained && row.powerLevel === PowerLevel.Low),
        'the release leaves the house on low power without a drain link',
        { drained: released.map((row) => row.drained), level: released.map((row) => row.power) });
    expect(allVisible(released) && !anyPaused(released) && framesMoved(released),
        'the survivor animates again once released, low power notwithstanding',
        { visible: released.map((row) => row.activeVisible), frames: released.map((row) => row.activeFrames) });
}

export async function run(ctx) {
    // 2026-12-27: the bot built a new plant during the drain, so the release found the house back at normal power.
    ctx.expect(await muteBots(ctx.page) > 0, 'the bots are silent, so nobody rebuilds a plant', {});
    for (const plantName of ['GAPOWR', 'NAPOWR', 'NANRCT', 'YAPOWR']) {
        await runPlant(plantName, ctx);
    }
    await runBrownoutVsDrain(ctx);
}
