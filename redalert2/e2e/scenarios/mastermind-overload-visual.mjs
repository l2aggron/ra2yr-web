// Grouped live scenario for the Mastermind overload visuals
// (task yr-mastermind-overload-anim): the sparks and the rock on every
// damaging overload tick, their end when the load drops back to three, and the
// burst on the lethal tick with nothing after it.
//
// Discharges: AC-8 (sparks + rock on every damaging tick, at the tier's
// cadence and amplitude), AC-3 (release ends the visual), AC-4 (a burst on the
// lethal tick, none once the controller is dead), AC-11 (this recording).
//
// Retail: CaptureManagerClass::HandleOverload (gamemd.exe 0x471A50) - a
// countdown of 30 frames from creation, then OverloadFrames[tier] between
// hits; [CombatDamage] OverloadCount=3,6,10,50 OverloadDamage=0,50,100,500
// OverloadFrames=30,60,60,60. Every damaging tick spawns five
// DefaultSparkSystem bursts and writes RockingSidewaysPerFrame = +-0.015
// (tier 1) / +-0.03 (higher). In the port: MindControllerTrait.onTick raises
// MindControlOverloadDamageEvent; MindControlOverloadSparkFxHandler spawns five
// `fx_spark` meshes off it; Vehicle.applyRockingSpeed starts the rock.
//
// Game speed: 6 (the harness default, 60 ticks/s), so a 60-frame cadence is
// one second of wall time. Knobs: E2E_POLL_MS (poll period, default 60 ms),
// E2E_VICTIMS (controlled units for the 100-damage tier, default 7),
// E2E_VICTIM_TYPES (comma list of enemy vehicle types to try, first that the
// rules know wins).
import {
    OrderType, ObjectType, sample, orFail, orderUnits, selectUnits,
    markAction, caption, revealCast, frameCast,
} from '../lib/game.mjs';

export const description =
    'Mastermind holding seven units: a five-spark burst and a rock on every 100-damage overload tick, '
    + 'nothing once it holds three, a burst on the tick that kills it and none after';

export const consoleFilter = /overload|Overload|spark|rock/;

const POLL_MS = Number(process.env.E2E_POLL_MS ?? 60);
const VICTIMS = Number(process.env.E2E_VICTIMS ?? 7);
// Unarmed vehicles, so nothing shoots the controller and pollutes its hp
// series; the first type the rules know is used.
const VICTIM_TYPES = (process.env.E2E_VICTIM_TYPES ?? 'TRUCKA,TRUCKB,HARV,HTNK').split(',');
// Tier the scene lands in with VICTIMS=7: OverloadDamage[2]=100 every
// OverloadFrames[2]=60 ticks, rock speed 0.03.
const EXPECTED_DAMAGE = 100;
const EXPECTED_FRAMES = 60;
const ROCK_SPEED = 0.03;
// One poll of slack on each side of a cadence measured from poll timestamps.
const TICKS_PER_SECOND = 60;
const POLL_TICKS = Math.ceil(POLL_MS / 1000 * TICKS_PER_SECOND);
const GAP_JITTER_TICKS = 15;
const SPARKS_PER_TICK = 5;
// A SparkFx lives (20 base ticks + 1 s) / 4 at speed 6 -- under a second. Bursts
// from the last damaging tick before a release are still on scene for that long.
const SPARK_LIFE_MS = 1000;
// Phase 1 watches this many hits before the release; the rest of the hp is
// spent on the lethal phase. [MIND] Strength=500 and the acquisition itself
// costs a hit or two, so three leaves enough for the death to be a real burn.
const PHASE1_DROPS = 3;
// [MIND] SelfHealing=yes puts a hit point back now and then between polls, so a
// hit measured across two polls can read one or two short of the damage.
const HEAL_SLACK = 2;
const PHASE2_MS = 4000;
const POST_DEATH_MS = 3000;
// Tolerances for the drawn/simulated peak tilt.
const PEAK_TOLERANCE = 0.03;

/**
 * Peak tilt Vehicle.tickRocking reaches from a start speed: the first frame
 * adds the speed and pushes it by the restoring 0.005 (the body is level, so
 * the else-branch runs), then every frame above level integrates and bleeds
 * 0.002 until the speed crosses zero. Mirrors TechnoClass::UpdateBodyTilt
 * (0x70B570); 0.03 -> 0.354 rad, the number the task doc cites.
 */
function expectedPeak(startSpeed) {
    let angle = 0;
    let speed = startSpeed;
    let peak = 0;
    for (let frame = 0; frame < 200; frame++) {
        const previous = angle;
        angle += speed;
        angle = Math.min(angle, Math.PI / 4);
        speed += previous > 0.00002 ? -(speed > 0 ? 0.002 : 0.005) : (speed < 0 ? 0.002 : 0.005);
        peak = Math.max(peak, angle);
        if (previous > 0.00002 && angle < 0.00002) break;
    }
    return peak;
}

// One poll: the controller's hp, tick, held count, rock state, and the uuid of
// every `fx_spark` mesh the world scene currently holds.
const probe = (mindId) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const world = game.getWorld();
    const mind = world.hasObjectId(mindId) ? game.getObjectById(mindId) : null;
    const sparkIds = [];
    const walk = (object) => {
        if (object.name === 'fx_spark') sparkIds.push(object.uuid);
        object.children?.forEach(walk);
    };
    const root = debug.worldScene?.scene ?? null;
    if (root) walk(root);
    const renderable = debug.renderableManager?.getRenderableById?.(mindId);
    const tiltObj = renderable?.rockingTiltObj;
    const renderedTilt = tiltObj ? 2 * Math.acos(Math.min(1, Math.abs(tiltObj.quaternion.w))) : 0;
    return {
        tick: game.currentTick,
        hp: mind?.healthTrait.getHitPoints() ?? null,
        alive: !!mind && !mind.isDestroyed,
        held: mind?.mindControllerTrait?.getTargets().length ?? 0,
        seq: mind?.rocking?.seq ?? null,
        angle: Math.abs(mind?.rocking?.angle ?? 0),
        renderedTilt,
        sparkIds,
    };
};

/** New spark uuids per poll, first-seen across the whole run. */
function attributeSparks(polls, seen) {
    return polls.map((row) => {
        let fresh = 0;
        for (const id of row.sparkIds) {
            if (seen.has(id)) continue;
            seen.add(id);
            fresh++;
        }
        return fresh;
    });
}

/** Indices of the polls on which hp went down (the first poll showing it). */
const dropIndices = (polls) => polls
    .map((row, index) => (index > 0 && row.hp !== null && polls[index - 1].hp !== null
        && row.hp < polls[index - 1].hp ? index : -1))
    .filter((index) => index >= 0);

/** Distinct rocking sequence numbers seen, in order. */
const rockSeqs = (polls) => [...new Set(polls.map((row) => row.seq).filter((seq) => seq !== null))];

export async function run({ page, expect, table, section, log, config }) {
    section('setup');
    const setup = orFail(await page.evaluate(([victimCount, victimTypes, type]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const me = debug.localPlayer;
        const enemy = game.playerList.getCombatants().find((player) =>
            player !== me && !player.isObserver && !game.alliances.areAllied(player, me));
        if (!enemy) return { error: 'no enemy combatant' };
        const anchor = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
        if (!anchor) return { error: 'local player owns no spawned vehicle' };
        // `hasObject` is the non-throwing lookup; a missing candidate is a normal step of the walk.
        const knownVictim = victimTypes.find((name) => game.rules.hasObject(name, type));
        const victimRules = knownVictim ? game.rules.getObject(knownVictim, type) : null;
        if (!victimRules) return { error: `none of ${victimTypes.join(',')} is in the rules` };
        const mindRules = game.rules.getObject('MIND', type);
        const free = (tile, rules) => !!tile
            && !game.map.tileOccupation.getObjectsOnTile(tile).length
            && game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0
            && !game.map.terrain.findObstacles({ tile, onBridge: undefined }, anchor).length;
        const at = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);
        const ringTiles = (cx, cy, ring) => {
            const tiles = [];
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) tiles.push(at(cx + dx, cy + dy));
                }
            }
            return tiles;
        };
        // The controller sits 5-9 tiles from the anchor on the first tile whose
        // rings 2 and 3 hold enough free ground for the victims.
        let mindTile = null;
        let victimTiles = [];
        for (let ring = 5; ring <= 9 && !mindTile; ring++) {
            for (const candidate of ringTiles(anchor.tile.rx, anchor.tile.ry, ring)) {
                if (!free(candidate, mindRules)) continue;
                const around = [...ringTiles(candidate.rx, candidate.ry, 2), ...ringTiles(candidate.rx, candidate.ry, 3)]
                    .filter((tile) => free(tile, victimRules));
                if (around.length >= victimCount) {
                    mindTile = candidate;
                    victimTiles = around.slice(0, victimCount);
                    break;
                }
            }
        }
        if (!mindTile) return { error: 'no room for the controller and its victims near the anchor' };
        const mind = game.createUnitForPlayer(mindRules, me);
        game.spawnObject(mind, mindTile);
        const victims = victimTiles.map((tile) => {
            const unit = game.createUnitForPlayer(victimRules, enemy);
            game.spawnObject(unit, tile);
            return unit;
        });
        window.__e2eCast = { game, mind, victims };
        const overload = game.rules.combatDamage.mindControlOverload;
        return {
            mindId: mind.id, mindHp: mind.healthTrait.getHitPoints(), mindStrength: mindRules.strength,
            weapon: mind.primaryWeapon?.rules?.name ?? null, weaponRange: mind.primaryWeapon?.range ?? null,
            mindTile: { rx: mindTile.rx, ry: mindTile.ry },
            victimIds: victims.map((unit) => unit.id), victimType: victimRules.name, enemy: enemy.name,
            overload: { count: overload.count, damage: overload.damage, frames: overload.frames },
        };
    }, [VICTIMS, VICTIM_TYPES, ObjectType.Vehicle]), 'setup');
    log(`  MIND#${setup.mindId} at ${setup.mindTile.rx},${setup.mindTile.ry}: ${setup.mindHp} hp`
        + ` (Strength=${setup.mindStrength}), weapon ${setup.weapon} range ${setup.weaponRange}`);
    log(`  ${setup.victimIds.length} x ${setup.victimType} for ${setup.enemy}: #${setup.victimIds.join(' #')}`);
    log(`  [CombatDamage] OverloadCount=${setup.overload.count} OverloadDamage=${setup.overload.damage}`
        + ` OverloadFrames=${setup.overload.frames}`);
    expect(setup.overload.damage[2] === EXPECTED_DAMAGE && setup.overload.frames[2] === EXPECTED_FRAMES,
        `the rules put ${VICTIMS} held units in the ${EXPECTED_DAMAGE}/${EXPECTED_FRAMES} tier`,
        setup.overload);

    const reveal = await revealCast(page);
    const framed = await frameCast(page);
    log(`  frame: zoom ${framed.zoom.got} (wanted ${framed.zoom.wanted}), visible=${framed.visible},`
        + ` clamped=${framed.clamped}, shrouded=[${reveal.shrouded.join(',')}]`);
    expect(reveal.clear, 'every actor is out of the shroud', { shrouded: reveal.shrouded });
    expect(framed.visible, 'every actor is on screen', framed);
    // Selected, so its health bar shows the damage ticks.
    await selectUnits(page, [setup.mindId]);
    await markAction(page, { caption: `Mastermind overload — taking ${VICTIMS} units — AC-8` });

    // Acquisition: the controller passive-acquires the enemies in range on its
    // own; a target it has not taken within a poll gets an explicit attack
    // order. Whatever is still free after the deadline is handed over through
    // the trait so the overload phases still run; the log says how many.
    section('acquisition');
    let forced = 0;
    let acquisition = null;
    for (let attempt = 0; attempt < 40; attempt++) {
        acquisition = await page.evaluate((mindId) => {
            const cast = window.__e2eCast;
            const held = cast.mind.mindControllerTrait.getTargets().length;
            const next = cast.victims.find((unit) => !unit.isDestroyed && !unit.mindControllableTrait.isActive());
            const busy = cast.mind.unitOrderTrait.hasTasks();
            return { held, next: next?.id ?? null, busy, tick: cast.game.currentTick };
        }, setup.mindId);
        if (acquisition.held >= VICTIMS || acquisition.next === null) break;
        if (!acquisition.busy) await orderUnits(page, [setup.mindId], OrderType.Attack, acquisition.next);
        await page.waitForTimeout(500);
    }
    if (acquisition.held < VICTIMS) {
        forced = await page.evaluate(() => {
            const cast = window.__e2eCast;
            let count = 0;
            for (const unit of cast.victims) {
                if (unit.isDestroyed || unit.mindControllableTrait.isActive()) continue;
                cast.mind.mindControllerTrait.control(unit, cast.game);
                count++;
            }
            return count;
        });
    }
    // The burn starts with the fourth capture, so the acquisition itself costs
    // hits out of a 500-hp budget that is only five of them. The hp is topped
    // up once the cast is held, so the phases below measure whole hits from a
    // known start; the hits already taken are reported.
    const topped = await page.evaluate(() => {
        const mind = window.__e2eCast.mind;
        const before = mind.healthTrait.getHitPoints();
        mind.healthTrait.setHitPoints(mind.healthTrait.maxHitPoints);
        return { held: mind.mindControllerTrait.getTargets().length, before, after: mind.healthTrait.getHitPoints() };
    });
    const held = topped.held;
    log(`  held ${held}/${VICTIMS} at tick ${acquisition.tick} (${forced} handed over through the trait);`
        + ` hp ${topped.before} -> topped up to ${topped.after}`);
    expect(held >= 4, 'the controller holds at least four units (the burn threshold)', { held });

    // ---- Phase 1: the burn -------------------------------------------------
    section(`phase 1: ${EXPECTED_DAMAGE} damage every ${EXPECTED_FRAMES} ticks, five sparks and a rock each (AC-8)`);
    await caption(page, `Mastermind overload — ${held} held: sparks + rock every ${EXPECTED_FRAMES} ticks — AC-8`);
    const seen = new Set();
    let drops = 0;
    let sinceDrop = 0;
    const phase1 = await sample(page, probe, {
        every: POLL_MS, times: Math.ceil(15000 / POLL_MS), arg: setup.mindId,
        until: (row, rows) => {
            if (rows.length > 1 && row.hp !== null && row.hp < rows.at(-2).hp) { drops++; sinceDrop = 0; }
            else sinceDrop++;
            // Enough hits, plus a rock's worth of polls after the last one so
            // its decay is in the series.
            return !row.alive || (drops >= PHASE1_DROPS && sinceDrop * POLL_MS > 700);
        },
    });
    const sparks1 = attributeSparks(phase1, seen);
    const drops1 = dropIndices(phase1);
    const hpSeries = [...new Set(phase1.map((row) => row.hp))];
    const dropTicks = drops1.map((index) => phase1[index].tick);
    const gaps = dropTicks.slice(1).map((tick, index) => tick - dropTicks[index]);
    const deltas = drops1.map((index) => phase1[index - 1].hp - phase1[index].hp);
    // Sparks attributed to a hit: first seen on the drop's poll or the next one.
    const sparksPerDrop = drops1.map((index) => sparks1[index] + (sparks1[index + 1] ?? 0));
    const seqs1 = rockSeqs(phase1);
    const peakSim = Math.max(0, ...phase1.map((row) => row.angle));
    const peakRendered = Math.max(0, ...phase1.map((row) => row.renderedTilt));
    const expected = expectedPeak(ROCK_SPEED);

    table(`  phase 1, polls around each hit (${POLL_MS} ms each)`,
        drops1.flatMap((index) => phase1.slice(Math.max(0, index - 1), index + 4)).map((row, i) => ({
            t: row.t, tick: row.tick, hp: row.hp, held: row.held, seq: row.seq,
            angle: +row.angle.toFixed(4), drawn: +row.renderedTilt.toFixed(4),
            newSparks: sparks1[phase1.indexOf(row)],
        })), ['t', 'tick', 'hp', 'held', 'seq', 'angle', 'drawn', 'newSparks']);
    log(`  polls=${phase1.length} ticks ${phase1[0].tick}..${phase1.at(-1).tick}`
        + ` (${((phase1.at(-1).tick - phase1[0].tick) / TICKS_PER_SECOND).toFixed(1)} s at speed ${config.gameSpeed})`);
    log(`  hp series: ${hpSeries.join(' -> ')}`);
    log(`  drop ticks: ${dropTicks.join(', ')}; gaps: ${gaps.join(', ')} (expected ${EXPECTED_FRAMES} +-${POLL_TICKS})`);
    log(`  hp deltas: ${deltas.join(', ')}; sparks per hit: ${sparksPerDrop.join(', ')};`
        + ` total new sparks: ${sparks1.reduce((a, b) => a + b, 0)}`);
    log(`  rock seq series: ${seqs1.join(', ')}; peak |angle| sim ${peakSim.toFixed(4)},`
        + ` drawn ${peakRendered.toFixed(4)}, expected ${expected.toFixed(4)}`);

    expect(drops1.length >= PHASE1_DROPS, `at least ${PHASE1_DROPS} overload hits were sampled`,
        { drops: drops1.length, hpSeries });
    expect(deltas.every((delta) => delta <= EXPECTED_DAMAGE && delta >= EXPECTED_DAMAGE - HEAL_SLACK),
        `every hit took ${EXPECTED_DAMAGE} hp (less SelfHealing between polls)`, { deltas, slack: HEAL_SLACK });
    // A gap is measured between the polls that first showed each drop, so a
    // poll the loaded machine delivered late shifts one gap and shifts the next
    // one back by as much: the mean is what the cadence holds to, each gap only
    // loosely (a quarter second).
    const meanGap = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
    expect(gaps.length > 0 && Math.abs(meanGap - EXPECTED_FRAMES) <= POLL_TICKS
        && gaps.every((gap) => Math.abs(gap - EXPECTED_FRAMES) <= GAP_JITTER_TICKS),
        `hits land every ${EXPECTED_FRAMES} ticks`,
        { gaps, meanGap: +meanGap.toFixed(1), meanTolerance: POLL_TICKS, gapTolerance: GAP_JITTER_TICKS });
    expect(sparksPerDrop.every((count) => count >= SPARKS_PER_TICK),
        `at least ${SPARKS_PER_TICK} fx_spark meshes appear with every hit`, { sparksPerDrop });
    const quiet = phase1.map((row, index) => ({ index, sparks: sparks1[index] }))
        .filter(({ index, sparks }) => sparks > 0 && !drops1.some((drop) => index >= drop && index <= drop + 1));
    expect(quiet.length === 0, 'no spark burst appears away from a hit', { quietPolls: quiet.length });
    expect(Math.abs(seqs1.length - drops1.length) <= 1, 'one rock per hit',
        { rocks: seqs1.length, drops: drops1.length, seqs: seqs1 });
    expect(Math.abs(peakSim - expected) < PEAK_TOLERANCE,
        `the sim tilt peaks near ${expected.toFixed(3)} rad for a ${ROCK_SPEED} rock`,
        { peakSim: +peakSim.toFixed(4), expected: +expected.toFixed(4), tolerance: PEAK_TOLERANCE });
    expect(Math.abs(peakRendered - peakSim) < PEAK_TOLERANCE, 'the drawn tilt tracks the sim tilt',
        { peakRendered: +peakRendered.toFixed(4), peakSim: +peakSim.toFixed(4) });
    expect(phase1.at(-1).alive, 'the controller is still alive after phase 1', { hp: phase1.at(-1).hp });

    // ---- Phase 2: release ends the visual ---------------------------------
    section('phase 2: three held units, no damage, no sparks, no rock (AC-3)');
    const releaseCount = held - 3;
    const release = await page.evaluate((count) => {
        const cast = window.__e2eCast;
        const doomed = cast.mind.mindControllerTrait.getTargets().slice(0, count);
        for (const unit of doomed) cast.game.destroyObject(unit, undefined, true);
        return { destroyed: doomed.length, held: cast.mind.mindControllerTrait.getTargets().length,
            tick: cast.game.currentTick, hp: cast.mind.healthTrait.getHitPoints() };
    }, releaseCount);
    await caption(page, `Mastermind overload — ${release.destroyed} victims destroyed, ${release.held} held: quiet — AC-3`);
    log(`  destroyed ${release.destroyed} at tick ${release.tick}; now held ${release.held}, hp ${release.hp}`);
    const phase2 = await sample(page, probe, { every: POLL_MS, times: Math.ceil(PHASE2_MS / POLL_MS), arg: setup.mindId });
    const sparks2 = attributeSparks(phase2, seen);
    // Bursts from the last hit before the release live under a second; only
    // what appears after that grace counts as new.
    const graceIndex = Math.ceil(SPARK_LIFE_MS / POLL_MS);
    const settled = phase2.slice(graceIndex);
    const lateSparks = sparks2.slice(graceIndex).reduce((a, b) => a + b, 0);
    const span2 = settled.at(-1).tick - settled[0].tick;
    log(`  ${phase2.length} polls, ticks ${phase2[0].tick}..${phase2.at(-1).tick}; after a ${SPARK_LIFE_MS} ms grace:`
        + ` ${settled.length} polls over ${span2} ticks, hp ${[...new Set(settled.map((row) => row.hp))].join('/')},`
        + ` new sparks ${lateSparks}, seq ${[...new Set(settled.map((row) => row.seq ?? 'none'))].join('/')}`);
    expect(release.held <= 3, 'three or fewer units remain held', { held: release.held });
    expect(settled.length >= 3 && span2 > EXPECTED_FRAMES, `the quiet window spans more than ${EXPECTED_FRAMES} ticks`,
        { polls: settled.length, ticks: span2 });
    expect(dropIndices(settled).length === 0 && settled.every((row) => row.hp >= release.hp),
        'the hp never drops (SelfHealing may raise it)', { hp: [...new Set(settled.map((row) => row.hp))] });
    expect(lateSparks === 0, 'no new fx_spark mesh appears', { newSparks: lateSparks });
    expect(new Set(settled.map((row) => row.seq)).size === 1 && settled.every((row) => row.seq === phase1.at(-1).seq),
        'no new rock starts', { seqs: [...new Set(settled.map((row) => row.seq))], lastPhase1Seq: phase1.at(-1).seq });

    // ---- Phase 3: the lethal tick ------------------------------------------
    section('phase 3: re-overloaded to death, a burst on the killing tick and none after (AC-4)');
    const reinforce = orFail(await page.evaluate(([count, victimTypes, type]) => {
        const cast = window.__e2eCast;
        const game = cast.game;
        const me = window.__ra2debug.localPlayer;
        const enemy = game.playerList.getCombatants().find((player) =>
            player !== me && !player.isObserver && !game.alliances.areAllied(player, me));
        const knownVictim = victimTypes.find((name) => game.rules.hasObject(name, type));
        const rules = knownVictim ? game.rules.getObject(knownVictim, type) : null;
        const mind = cast.mind;
        const spawned = [];
        for (let ring = 2; ring <= 4 && spawned.length < count; ring++) {
            for (let dx = -ring; dx <= ring && spawned.length < count; dx++) {
                for (let dy = -ring; dy <= ring && spawned.length < count; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const tile = game.map.tiles.getByMapCoords(mind.tile.rx + dx, mind.tile.ry + dy);
                    if (!tile || game.map.tileOccupation.getObjectsOnTile(tile).length
                        || game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) <= 0
                        || game.map.terrain.findObstacles({ tile, onBridge: undefined }, mind).length) continue;
                    const unit = game.createUnitForPlayer(rules, enemy);
                    game.spawnObject(unit, tile);
                    // Handed over directly: the acquisition was measured in
                    // phase 1, this phase measures the death.
                    mind.mindControllerTrait.control(unit, game);
                    spawned.push(unit);
                }
            }
        }
        if (spawned.length < count) return { error: `only ${spawned.length} of ${count} reinforcements fit` };
        cast.reinforcements = spawned;
        return { ids: spawned.map((unit) => unit.id), held: mind.mindControllerTrait.getTargets().length,
            hp: mind.healthTrait.getHitPoints(), tick: game.currentTick };
    }, [releaseCount, VICTIM_TYPES, ObjectType.Vehicle]), 'reinforcements');
    const reveal3 = await revealCast(page, ['mind', 'reinforcements']);
    const framed3 = await frameCast(page);
    log(`  ${reinforce.ids.length} reinforcements #${reinforce.ids.join(' #')} controlled at tick ${reinforce.tick};`
        + ` held ${reinforce.held}, hp ${reinforce.hp}; reframed zoom ${framed3.zoom.got} visible=${framed3.visible}`);
    expect(reveal3.clear && framed3.visible, 'the reinforcements are on screen and out of the shroud',
        { shrouded: reveal3.shrouded, visible: framed3.visible });
    await caption(page, `Mastermind overload — ${reinforce.held} held again, burning to death — AC-4`);
    await selectUnits(page, [setup.mindId]);
    let deadPolls = 0;
    const phase3 = await sample(page, probe, {
        every: POLL_MS, times: Math.ceil((reinforce.hp / EXPECTED_DAMAGE + 4) * 1000 / POLL_MS) + Math.ceil(POST_DEATH_MS / POLL_MS),
        arg: setup.mindId,
        until: (row) => (row.alive ? false : ++deadPolls * POLL_MS > POST_DEATH_MS),
    });
    const sparks3 = attributeSparks(phase3, seen);
    const deathIndex = phase3.findIndex((row) => !row.alive);
    const drops3 = dropIndices(phase3.filter((row) => row.alive));
    const deathWindow = deathIndex >= 0 ? sparks3.slice(Math.max(0, deathIndex - 1), deathIndex + 2) : [];
    const lethalSparks = deathWindow.reduce((a, b) => a + b, 0);
    const afterIndex = deathIndex >= 0 ? deathIndex + graceIndex : phase3.length;
    const after = phase3.slice(afterIndex);
    const lateSparks3 = sparks3.slice(afterIndex).reduce((a, b) => a + b, 0);
    table(`  phase 3, the last polls before and after the death`,
        (deathIndex >= 0 ? phase3.slice(Math.max(0, deathIndex - 3), deathIndex + 4) : phase3.slice(-6)).map((row) => ({
            t: row.t, tick: row.tick, hp: row.hp, alive: row.alive, held: row.held, seq: row.seq,
            newSparks: sparks3[phase3.indexOf(row)],
        })), ['t', 'tick', 'hp', 'alive', 'held', 'seq', 'newSparks']);
    log(`  polls=${phase3.length}, hp series ${[...new Set(phase3.map((row) => row.hp))].join(' -> ')},`
        + ` hits before death ${drops3.length}, death at poll ${deathIndex} tick ${phase3[deathIndex]?.tick ?? 'n/a'}`);
    log(`  sparks in the death window (${deathWindow.length} polls): ${lethalSparks};`
        + ` after a ${SPARK_LIFE_MS} ms grace: ${after.length} polls, ticks ${after[0]?.tick ?? 'n/a'}..${after.at(-1)?.tick ?? 'n/a'},`
        + ` new sparks ${lateSparks3}`);
    expect(deathIndex >= 0, 'the controller died of the overload within the window',
        { lastHp: phase3.at(-1).hp, polls: phase3.length });
    expect(lethalSparks >= SPARKS_PER_TICK, `the lethal tick spawned at least ${SPARKS_PER_TICK} fx_spark meshes`,
        { lethalSparks, deathWindow });
    expect(after.length >= 3, 'sampling continued well past the death', { polls: after.length });
    expect(lateSparks3 === 0, 'no new fx_spark mesh once the controller is dead', { newSparks: lateSparks3 });
    expect(after.every((row) => row.hp === null && row.held === 0), 'the dead controller holds nothing',
        { held: [...new Set(after.map((row) => row.held))] });
}
