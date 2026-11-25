// The hover locomotor's height spring and speed step, measured live -- task
// yr-hover-spring-and-ramp, AC-19, AC-20 and AC-21. Grouped: one row, one fixed
// view, one stock SAPC, three phases.
//
// Retail: Hover Process (gamemd.exe 0x514310) runs the speed step 0x515ED0
// first on every frame of a move and the height spring 0x513D20 last on every
// frame. The speed step turns a movement heading to the waypoint at 2 x ROT and
// sets the target fraction T: 0 while that heading is more than 45 degrees off
// the bearing, 0.5 less than 256 leptons (3D) from the Destination, else 1.0.
// The speed fraction V rises by 1 / (HoverAcceleration x 900) a frame and falls
// by 1 / (HoverBrake x 900); the frame moves trunc(trunc(speed) x V) leptons.
// The spring keeps the unit near 90 leptons up and bobs it over 35 frames (odd
// id) or 39 (even id).
//
// Stage: a straight, flat, empty row of nine Clear cells near the start. The
// SAPC (Speed=6, ROT=5, Locomotor=Hover) is spawned on cell 1. The page records
// its map position, height, V, T and body facing after every sim tick, so the
// numbers do not depend on wall time.
//
// AC-21 -- at rest: the height stays inside the range the unit test pins for
//          the unit's id parity, for 200 ticks.
// AC-19 -- a straight move of 6 cells: every tick of the ramp moves what the
//          retail step gives for the live HoverAcceleration (trunc(15 x k / 18)
//          for the float32 .02), the brake inside the last 256 leptons does the
//          same for HoverBrake down to trunc(15 x 0.5) = 7, and the unit stops
//          dead.
// AC-20 -- ordered one cell behind itself: 9 ticks of no movement and no body
//          turn while the heading comes round, then the move.
import { OrderType, caption, frameCast, markAction, revealCast } from '../lib/game.mjs';
import { hoverSpeedStep } from '../../src/game/gameobject/locomotor/HoverLocomotor.ts';

export const description =
    'Hover spring and ramp: a stock SAPC bobs inside the retail height range at rest, ramps to 15 leptons a tick, '
    + 'runs the last 256 leptons at half speed and stops dead, and stands 9 ticks before a move behind itself';

const ROW_LENGTH = 9;
const FROM = 1;
const TO = 7;
const BACK = 6;
const SETTLE_TICKS = 300;
const HOLD_TICKS = 200;
const TAIL_TICKS = 30;
const LEG_TIMEOUT_TICKS = 1200;
const TOLERANCE_LEPTONS = 1e-6;
const CRUISE = 15;
const HALF = 7;
// Retail's ramp, trunc(15 x V) with the float32 HoverAcceleration=.02 (HoverLocomotorRetail.test.ts, AC-4).
const RETAIL_RAMP = [0, 1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 10, 11, 12, 13, 14, 15];
// The settled height by id parity (HoverSpringRetail.test.ts).
const HEIGHT_RANGE = { odd: [80, 103], even: [78, 101] };
// The heading turns a half turn at 2 x ROT=5: inside 45 degrees after 9 frames.
const GATE_TICKS = 9;

/** Find a straight, flat, empty row of Clear cells near the local start; install the in-page api. */
const installStage = (page) => page.evaluate(([length]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const LAND_CLEAR = 0;
    const tileAt = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);
    const base = me.getOwnedObjects()[0];
    const fits = (rx, ry) => {
        const first = tileAt(rx, ry);
        if (!first) return false;
        // One spare cell before and after the row, and the rows above and
        // below free of objects, so nobody brushes the actor.
        for (let k = -1; k <= length; k++) {
            const tile = tileAt(rx + k, ry);
            if (!tile || tile.landType !== LAND_CLEAR || tile.rampType !== 0 || tile.z !== first.z) return false;
            if (game.map.tileOccupation.getObjectsOnTile(tile).length) return false;
            for (const dy of [-1, 1]) {
                const side = tileAt(rx + k, ry + dy);
                if (!side || game.map.tileOccupation.getObjectsOnTile(side).length) return false;
            }
        }
        return true;
    };
    let row = null;
    for (let radius = 3; radius <= 30 && !row; radius++) {
        for (let dy = -radius; dy <= radius && !row; dy++) {
            for (let dx = -radius; dx <= radius && !row; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                if (fits(base.tile.rx + dx, base.tile.ry + dy)) row = { rx: base.tile.rx + dx, ry: base.tile.ry + dy };
            }
        }
    }
    if (!row) return { error: `no flat Clear row of ${length + 2} empty cells within 30 of the start` };

    window.__hsr = {
        game, me, row, unit: null, floorY: 0,
        tile: (k) => tileAt(row.rx + k, row.ry),
        /** Objects other than the actor standing on the row or beside it. */
        intruders() {
            const seen = [];
            for (let k = -1; k <= length; k++) {
                for (const dy of [-1, 0, 1]) {
                    const tile = tileAt(row.rx + k, row.ry + dy);
                    for (const obj of game.map.tileOccupation.getObjectsOnTile(tile)) {
                        if (obj !== window.__hsr.unit) seen.push(`${obj.name}#${obj.id}@${tile.rx},${tile.ry}`);
                    }
                }
            }
            return seen;
        },
    };
    window.__e2eCast = { game };
    return { row, z: tileAt(row.rx, row.ry).z, start: { rx: base.tile.rx, ry: base.tile.ry } };
}, [ROW_LENGTH]);

/** Spawn the SAPC on cell `from` and read the rules the expectations rest on. */
const spawnActor = (page, from) => page.evaluate(([cell]) => {
    const api = window.__hsr;
    const game = api.game;
    const rules = game.rules.vehicleRules.get('SAPC');
    if (!rules) return { error: 'no rules for SAPC' };
    const unit = game.createUnitForPlayer(rules, api.me);
    game.spawnObject(unit, api.tile(cell));
    api.unit = unit;
    // The spawn puts the unit on the floor; its world Y there is the zero of the height.
    api.floorY = unit.position.worldPosition.y;
    window.__e2eCast = { game, actor: unit };
    const hover = game.rules.general.hover;
    return {
        id: unit.id, baseSpeed: unit.moveTrait.baseSpeed, rot: unit.rules.rot, locomotor: unit.rules.locomotor,
        heightAtSpawn: Math.round(unit.position.worldPosition.y - api.floorY),
        hover: { height: hover.height, bob: hover.bob, dampen: hover.dampen, acceleration: hover.acceleration, brake: hover.brake, boost: hover.boost },
        gravity: game.rules.audioVisual.gravity,
    };
}, [from]);

/**
 * Record the actor after every sim tick. With `to` set: order a Move to that
 * cell and record until the unit stands idle on it, plus `tail` ticks. Without:
 * record `ticks` ticks.
 */
const record = (page, { to = null, ticks = 0, tail = 0, limit = LEG_TIMEOUT_TICKS }) => page.evaluate(async ([cell, count, extra, max, moveOrder]) => {
    const api = window.__hsr;
    const game = api.game;
    const unit = api.unit;
    const here = () => {
        const position = unit.position.getMapPosition();
        const locomotor = unit.moveTrait.locomotor;
        return {
            tick: game.currentTick, x: position.x, y: position.y,
            h: Math.round(unit.position.worldPosition.y - api.floorY),
            v: locomotor?.speedFraction ?? null,
            t: locomotor?.targetFraction ?? null,
            stepped: !!locomotor?.heading,
            facing: unit.direction,
        };
    };
    const samples = [here()];
    const intruders = new Set(api.intruders());
    const destination = cell === null ? null : api.tile(cell);
    const t0 = game.currentTick;
    let arrivedTick = null;
    let finished = false;
    const realUpdate = game.update;
    game.update = function (...args) {
        const result = realUpdate.apply(this, args);
        if (!finished) {
            samples.push(here());
            if (destination) {
                const idle = !(unit.unitOrderTrait?.getTasks?.().length);
                if (arrivedTick === null && unit.tile === destination && idle) arrivedTick = game.currentTick;
                if (arrivedTick !== null && game.currentTick - arrivedTick >= extra) finished = true;
            }
            else if (game.currentTick - t0 >= count) finished = true;
        }
        return result;
    };
    if (destination) window.__ra2debug.actionsApi.orderUnits([unit.id], moveOrder, destination.rx, destination.ry);
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    while (!finished && game.currentTick - t0 < max) {
        await sleep(30);
        // A unit that crosses or blocks the row would skew the numbers.
        for (const seen of api.intruders()) intruders.add(seen);
    }
    game.update = realUpdate;
    return { orderTick: t0, arrivedTick, samples, intruders: [...intruders], timedOut: !finished };
}, [to, ticks, tail, limit, OrderType.Move]);

/**
 * Reduce a recording to steps. Pure: `recording` is what record() returns. A
 * step is one sim tick: `moved` leptons, `d` the flat distance to the last
 * recorded position before the step, and the state read after the step.
 */
export function measure(recording) {
    const { samples } = recording;
    const stop = samples[samples.length - 1];
    const distance = (p, q) => Math.sqrt((p.x - q.x) ** 2 + (p.y - q.y) ** 2);
    const steps = [];
    for (let i = 1; i < samples.length; i++) {
        steps.push({
            tick: samples[i].tick, moved: distance(samples[i], samples[i - 1]), d: distance(samples[i - 1], stop),
            hBefore: samples[i - 1].h, h: samples[i].h, v: samples[i].v, t: samples[i].t,
            stepped: samples[i].stepped, facing: samples[i].facing, y: samples[i].y,
        });
    }
    const movedAt = steps.map((step) => step.moved > TOLERANCE_LEPTONS);
    const first = movedAt.indexOf(true);
    const last = movedAt.lastIndexOf(true);
    return {
        steps, stop, first, last,
        travelled: distance(samples[0], stop),
        heights: samples.map((sample) => sample.h),
        offRow: steps.filter((step) => Math.abs(step.y - stop.y) > TOLERANCE_LEPTONS).length,
    };
}

/**
 * Leptons per tick while V walks from `from` to `desired` by the retail step
 * (hoverSpeedStep, 0x515ED0) with the live rules, until V stops changing.
 */
export function speedModel(from, desired, hover, limit = 200) {
    const out = [];
    let v = from;
    for (let k = 0; k < limit; k++) {
        const next = hoverSpeedStep(v, desired, hover.acceleration, hover.brake);
        if (next === v) break;
        v = next;
        out.push(Math.trunc(CRUISE * v));
    }
    return out;
}

const near = (value, target) => Math.abs(value - target) <= TOLERANCE_LEPTONS;
const round = (value) => +value.toFixed(3);

export async function run({ page, expect, table, section, log }) {
    // game.speed holds the tick multiplier (x4 at lobby speed 6), not the lobby value.
    const ticksPerSecond = await page.evaluate(() => window.__ra2debug.game.speed.value * 15);
    log(`  sim rate ${ticksPerSecond} ticks/s`);
    expect(ticksPerSecond === 60, 'the run is at game speed 6 (60 ticks/s)', { ticksPerSecond });
    const seconds = (ticks) => (ticks === null ? null : +(ticks / ticksPerSecond).toFixed(2));

    const stage = await installStage(page);
    if (stage.error) throw new Error(`hover-spring-ramp: ${stage.error}`);
    const { row } = stage;
    log(`  row at ${row.rx},${row.ry} (cells 0..${ROW_LENGTH - 1}, z ${stage.z}); start ${stage.start.rx},${stage.start.ry}`);

    const tiles = [];
    for (let k = -1; k <= ROW_LENGTH; k++) tiles.push({ rx: row.rx + k, ry: row.ry });
    const reveal = await revealCast(page, [], { extraTiles: tiles });
    const frameTiles = [...tiles, { rx: row.rx, ry: row.ry - 2 }, { rx: row.rx + ROW_LENGTH, ry: row.ry + 2 }];
    let frame;
    for (const padding of [0.85, 0.7, 0.55, 0.45]) {
        frame = await frameCast(page, [], { extraTiles: frameTiles, padding });
        if (frame.visible) break;
    }
    log(`  framed: zoom ${frame.zoom.got}, box ${JSON.stringify(frame.box)}, visible ${frame.visible}, shrouded ${reveal.shrouded.length}`);
    expect(reveal.clear, 'the whole row is out of the shroud', { shrouded: reveal.shrouded });
    expect(frame.visible, 'the whole row is in the viewport', frame);
    await markAction(page, { caption: 'hover-spring-ramp: a hover unit rides a height spring and ramps its speed\nstock SAPC, game speed 6' });

    const actor = await spawnActor(page, FROM);
    if (actor.error) throw new Error(`hover-spring-ramp: ${actor.error}`);
    const parity = actor.id % 2 ? 'odd' : 'even';
    const [low, high] = HEIGHT_RANGE[parity];
    log(`  SAPC #${actor.id} (${parity} id): baseSpeed ${actor.baseSpeed}, rot ${actor.rot} deg/tick, hover ${JSON.stringify(actor.hover)}, gravity ${actor.gravity}`);
    expect(Math.trunc(actor.baseSpeed) === CRUISE && actor.rot === 7.03125,
        'the live rules give SAPC a speed of 15 leptons a tick (Speed=6) and ROT=5', { baseSpeed: actor.baseSpeed, rot: actor.rot });
    expect(actor.hover.height === 120 && actor.gravity === 6 && actor.hover.boost === 1.5,
        'the live rules give HoverHeight=120, Gravity=6, HoverBoost=150%', { hover: actor.hover, gravity: actor.gravity });
    expect(actor.heightAtSpawn === 0, 'the SAPC is spawned on the floor: nothing sets its height to HoverHeight', { heightAtSpawn: actor.heightAtSpawn });

    // ---- AC-21: at rest ----
    section('AC-21 -- the height at rest');
    await caption(page, 'hover-spring-ramp, AC-21: a SAPC at rest rides the height spring\nit lifts off the floor, then bobs inside the retail range');
    const lift = measure(await record(page, { ticks: SETTLE_TICKS }));
    log(`  lift-off, height per tick over the first 40 ticks: ${lift.heights.slice(0, 41).join(' ')}`);
    await caption(page, `hover-spring-ramp, AC-21: the settled height stays inside ${low}..${high} leptons\n${HOLD_TICKS} ticks, ${parity} unit id`);
    const hold = measure(await record(page, { ticks: HOLD_TICKS }));
    const holdMin = Math.min(...hold.heights);
    const holdMax = Math.max(...hold.heights);
    log(`  settled height per tick, ${hold.heights.length - 1} ticks (${seconds(hold.heights.length - 1)} s): ${hold.heights.join(' ')}`);

    // ---- AC-19: a straight move ----
    section('AC-19 -- a straight move of 6 cells');
    await caption(page, `hover-spring-ramp, AC-19: the SAPC moves ${TO - FROM} cells\nspeed ramps over 18 ticks, halves inside the last 256 leptons, then a dead stop`);
    const legRecording = await record(page, { to: TO, tail: TAIL_TICKS });
    const leg = measure(legRecording);
    const legSteps = leg.steps;
    // The ramp starts with the first speed step that leaves V above 0.
    const rampStart = legSteps.findIndex((step) => step.v !== null && step.v > 0);
    const rampModel = speedModel(0, 1, actor.hover);
    const ramp = rampStart === -1 ? [] : legSteps.slice(rampStart, rampStart + rampModel.length).map((step) => round(step.moved));
    const retailKeys = actor.hover.acceleration === Math.fround(0.02) && actor.hover.brake === Math.fround(0.03);
    const moving = leg.first === -1 ? [] : legSteps.slice(leg.first, leg.last + 1);
    // The arrival step moves only what is left, so it is judged by nobody.
    const judged = moving.slice(0, -1);
    const cruiseTicks = judged.filter((step) => near(step.moved, CRUISE)).length;
    const firstCruise = judged.findIndex((step) => near(step.moved, CRUISE));
    const brakeIndex = judged.findIndex((step, index) => firstCruise !== -1 && index > firstCruise && step.moved < CRUISE - TOLERANCE_LEPTONS);
    const brake = brakeIndex === -1 ? null : judged[brakeIndex];
    const beforeBrake = brakeIndex <= 0 ? null : judged[brakeIndex - 1];
    const nearSteps = brakeIndex === -1 ? [] : judged.slice(brakeIndex);
    const tail = nearSteps.slice(-5).map((step) => round(step.moved));
    // The brake from cruise toward D = 0.5, then the half speed up to the stop.
    const brakeModel = speedModel(1, 0.5, actor.hover);
    const nearModel = nearSteps.map((_, index) => (index < brakeModel.length ? brakeModel[index] : HALF));
    const afterStop = legSteps.slice(leg.last + 1);
    log(`  moved per tick from the first speed step (${moving.length} moving ticks, ${seconds(moving.length)} s): `
        + (rampStart === -1 ? '' : legSteps.slice(rampStart, leg.last + 1).map((step) => round(step.moved)).join(' ')));
    log(`  retail step for the live rules, the ramp: ${rampModel.join(' ')}`);
    if (!retailKeys) {
        log(`  note: the live rules hold HoverAcceleration=${actor.hover.acceleration} and HoverBrake=${actor.hover.brake} as doubles; `
            + `retail holds float32 values, whose ramp is ${RETAIL_RAMP.join(' ')}`);
    }
    log(`  inside the near zone (${nearSteps.length} ticks, ${seconds(nearSteps.length)} s): ${nearSteps.map((step) => round(step.moved)).join(' ')}`);
    log(`  retail step for the live rules, the near zone: ${nearModel.join(' ')}`);
    if (brake) {
        log(`  first brake tick: ${round(brake.d)} flat leptons out, height ${brake.hBefore}, 3D ${round(Math.hypot(brake.d, brake.hBefore))}; `
            + `the tick before: ${round(beforeBrake.d)} flat, height ${beforeBrake.hBefore}, 3D ${round(Math.hypot(beforeBrake.d, beforeBrake.hBefore))}`);
    }

    // ---- AC-20: one cell behind ----
    section('AC-20 -- ordered one cell behind itself');
    await caption(page, 'hover-spring-ramp, AC-20: the SAPC is ordered one cell behind itself\nit stands while its heading turns at 2 x ROT, then moves as the body turns');
    const backRecording = await record(page, { to: BACK, tail: TAIL_TICKS });
    const back = measure(backRecording);
    const backSteps = back.steps;
    const facingAtOrder = backRecording.samples[0].facing;
    const gate = backSteps.filter((step) => step.stepped && step.t === 0);
    const gateStill = gate.filter((step) => step.moved <= TOLERANCE_LEPTONS && step.facing === facingAtOrder).length;
    const firstStepped = backSteps.findIndex((step) => step.stepped);
    const zeroRun = firstStepped === -1 ? 0 : backSteps.slice(firstStepped).findIndex((step) => step.moved > TOLERANCE_LEPTONS);
    const facingAtStop = backRecording.samples[backRecording.samples.length - 1].facing;
    log(`  moved per tick from the first speed step: ${firstStepped === -1 ? '' : backSteps.slice(firstStepped, back.last + 1).map((step) => round(step.moved)).join(' ')}`);
    log(`  body facing per tick from the first speed step: ${firstStepped === -1 ? '' : backSteps.slice(firstStepped, back.last + 1).map((step) => round(step.facing)).join(' ')}`);
    await caption(page, 'hover-spring-ramp: done');

    table('  phases (one step = one sim tick)', [
        { phase: 'AC-21 rest', ticks: hold.heights.length - 1, seconds: seconds(hold.heights.length - 1), heightMin: holdMin, heightMax: holdMax, leptons: round(hold.travelled) },
        { phase: 'AC-19 move', ticks: legRecording.arrivedTick === null ? null : legRecording.arrivedTick - legRecording.orderTick,
            seconds: legRecording.arrivedTick === null ? null : seconds(legRecording.arrivedTick - legRecording.orderTick),
            cruiseTicks, nearTicks: nearSteps.length, brakeAt: brake ? round(brake.d) : null, leptons: round(leg.travelled) },
        { phase: 'AC-20 back', ticks: backRecording.arrivedTick === null ? null : backRecording.arrivedTick - backRecording.orderTick,
            seconds: backRecording.arrivedTick === null ? null : seconds(backRecording.arrivedTick - backRecording.orderTick),
            gateTicks: gate.length, zeroTicks: zeroRun, leptons: round(back.travelled) },
    ], ['phase', 'ticks', 'seconds', 'heightMin', 'heightMax', 'cruiseTicks', 'nearTicks', 'brakeAt', 'gateTicks', 'zeroTicks', 'leptons']);

    section('expectations');
    const lifted = lift.heights[lift.heights.length - 1];
    expect(actor.heightAtSpawn === 0 && lifted >= low && lifted <= high,
        `AC-21: the spring lifted the SAPC from the floor into ${low}..${high} leptons within ${SETTLE_TICKS} ticks`,
        { atSpawn: actor.heightAtSpawn, firstSample: lift.heights[0], last: lifted });
    expect(holdMin >= low && holdMax <= high,
        `AC-21: over ${HOLD_TICKS} ticks at rest the height stayed inside ${low}..${high} leptons`, { holdMin, holdMax, parity });
    expect(holdMin === low && holdMax === high,
        `AC-21: the bob reached both ends of the range, ${low} and ${high}`, { holdMin, holdMax });
    expect(hold.travelled <= TOLERANCE_LEPTONS, 'AC-21: the SAPC did not move while it bobbed', { travelled: hold.travelled });

    expect(legRecording.arrivedTick !== null && !legRecording.timedOut, `AC-19: the SAPC reached cell ${TO} and went idle`,
        { ticks: legRecording.arrivedTick === null ? null : legRecording.arrivedTick - legRecording.orderTick });
    expect(Math.abs(leg.travelled - (TO - FROM) * 256) <= 1 && leg.offRow === 0, `AC-19: the SAPC travelled ${(TO - FROM) * 256} leptons along the row`,
        { travelled: leg.travelled, offRow: leg.offRow });
    expect(legRecording.intruders.length === 0, 'AC-19: nothing else stood on the row during the move', { intruders: legRecording.intruders });
    expect(rampModel.length >= 18 && ramp.length === rampModel.length && ramp.every((moved, index) => near(moved, rampModel[index])),
        `AC-19: every one of the ${rampModel.length} ticks of the ramp moved trunc(15 x V) leptons, V by the retail acceleration step for the live rules`,
        { ramp, model: rampModel, retailKeys });
    expect(nearSteps.length > brakeModel.length && nearSteps.every((step, index) => near(step.moved, nearModel[index])),
        'AC-19: every tick inside the near zone moved what the retail brake step gives, then half of cruise',
        { near: nearSteps.map((step) => round(step.moved)), model: nearModel });
    expect(cruiseTicks >= 20 && Math.max(...moving.map((step) => step.moved)) <= CRUISE + TOLERANCE_LEPTONS,
        `AC-19: the SAPC cruised at ${CRUISE} leptons a tick for at least 20 ticks and never moved more`, { cruiseTicks });
    expect(brake !== null && Math.hypot(brake.d, brake.hBefore) < 256 + 4 && Math.hypot(beforeBrake.d, beforeBrake.hBefore) >= 256 - 4,
        'AC-19: the brake began where the 3D distance to the destination fell below 256 leptons (within the bob of one tick)',
        brake ? { flat: round(brake.d), height: brake.hBefore, flatBefore: round(beforeBrake.d), heightBefore: beforeBrake.hBefore } : {});
    expect(brake !== null && brake.d < 256 - 5,
        'AC-19: that is closer than 256 flat leptons: the hover height counts in the distance', brake ? { flat: round(brake.d) } : {});
    expect(nearSteps.length >= 20 && nearSteps.every((step) => step.moved >= HALF - TOLERANCE_LEPTONS),
        `AC-19: inside the near zone no tick moved less than ${HALF} leptons, half of cruise`,
        { nearTicks: nearSteps.length, min: nearSteps.length ? Math.min(...nearSteps.map((step) => step.moved)) : null });
    expect(tail.length === 5 && tail.every((moved) => near(moved, HALF)),
        `AC-19: the last five ticks before the stop moved ${HALF} leptons, trunc(15 x 0.5)`, { tail });
    expect(nearSteps.length > 0 && nearSteps[nearSteps.length - 1].t === 0.5,
        'AC-19: the target fraction T read 0.5 on the last tick before the stop', { t: nearSteps.length ? nearSteps[nearSteps.length - 1].t : null });
    expect(afterStop.length >= TAIL_TICKS && afterStop.every((step) => step.moved <= TOLERANCE_LEPTONS),
        `AC-19: the SAPC stopped dead: no movement in the ${TAIL_TICKS} ticks after the arrival`, { ticksAfter: afterStop.length });

    expect(backRecording.arrivedTick !== null && !backRecording.timedOut, `AC-20: the SAPC reached cell ${BACK} and went idle`,
        { ticks: backRecording.arrivedTick === null ? null : backRecording.arrivedTick - backRecording.orderTick });
    expect(Math.abs(back.travelled - 256) <= 1, 'AC-20: the SAPC travelled 256 leptons', { travelled: back.travelled });
    expect(backRecording.intruders.length === 0, 'AC-20: nothing else stood on the row during the move', { intruders: backRecording.intruders });
    expect(gate.length === GATE_TICKS,
        `AC-20: the gate stayed closed (T = 0) for ${GATE_TICKS} ticks, a half turn of the heading at 2 x ROT`, { gateTicks: gate.length });
    expect(gateStill === gate.length && gate.length > 0,
        'AC-20: on every one of those ticks the SAPC moved 0 leptons and its body did not turn', { gateTicks: gate.length, still: gateStill, facingAtOrder });
    expect(zeroRun === GATE_TICKS + 1,
        `AC-20: the first movement came ${GATE_TICKS + 1} ticks after the first speed step (the gate, then V = 1/18)`, { zeroTicks: zeroRun });
    expect((((facingAtStop - facingAtOrder) % 360) + 360) % 360 === 180,
        'AC-20: the body ended a half turn from where it started', { facingAtOrder, facingAtStop });
    log(`  rest: height ${holdMin}..${holdMax} leptons over ${HOLD_TICKS} ticks (${seconds(HOLD_TICKS)} s)`);
    log(`  move: ${cruiseTicks} cruise ticks at ${CRUISE}, brake from ${brake ? round(brake.d) : '?'} flat leptons, ${nearSteps.length} near ticks (${seconds(nearSteps.length)} s), tail ${tail.join(' ')}`);
    log(`  back: gate closed ${gate.length} ticks (${seconds(gate.length)} s), first movement after ${zeroRun} ticks, body ${facingAtOrder} -> ${facingAtStop} degrees`);
}
