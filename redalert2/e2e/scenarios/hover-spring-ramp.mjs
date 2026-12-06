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
// AC-20 -- ordered one cell behind itself: the gate stays closed while the
//          heading comes round and the body does not turn, then the move.
//          5.4zc AC-20 as revised in 5.4zj: retail's speed step 0x515ED0 turns
//          the body (FacingClass::Update 0x4C9220 on +0x388) toward the live
//          bearing to the waypoint every frame, so the body swings near the
//          waypoint too. Every tick is replayed through FacingUtil.tick, and the
//          half-turn limit is read on the last tick 64 or more leptons out.
//
// Task yr-hover-heading-motion (yr-port 5.4zj) on the same scene. Retail moves
// the unit trunc(step) leptons along the movement heading (locomotor +0x30),
// not straight at the waypoint, and the locomotor lives as long as the unit, so
// V and the heading carry over to the next order. The page also records V and
// the heading off unit.moveTrait.hoverMotion, and every tick of both moves is
// replayed through hoverHeadingStep.
// 5.4zj AC-12 -- the 6-cell move stops 0..7 leptons past the centre of cell 7:
//          the arrival frame still moves its whole step of 7.
// 5.4zj AC-13 -- ordered one cell behind itself, the SAPC moves on along its old
//          course on the first tick: it stopped with V = 0.5.
// 5.4zj AC-14 -- while the 45-degree gate is closed, each tick drifts
//          trunc(15 x V) along the heading, V falling by 1 / (HoverBrake x 900).
import { OrderType, caption, frameCast, markAction, revealCast } from '../lib/game.mjs';
import { HoverHeading, hoverFacing, hoverGateOpen, hoverHeadingStep, hoverSpeedStep } from '../../src/game/gameobject/locomotor/HoverLocomotor.ts';
import { FacingUtil } from '../../src/game/gameobject/unit/FacingUtil.ts';
import { Vector2 } from '../../src/game/math/Vector2.ts';
import { X87Chop } from '../../src/game/math/X87Chop.ts';

export const description =
    'Hover spring and ramp: a stock SAPC bobs inside the retail height range at rest, ramps to 15 leptons a tick, '
    + 'runs the last 256 leptons at half speed and stops 0..7 leptons past the centre; ordered behind itself it drifts on '
    + 'along its old course while V brakes behind the closed gate (5.4zj AC-12..14)';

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
// The heading turns a half turn at 2 x ROT=5: inside 45 degrees after 9 frames
// (HoverLocomotorRetail.test.ts) when nothing moves the bearing meanwhile.
const GATE_TICKS = 9;
// 5.4zj: a new hover's heading starts at north (0). Its quarter turn to the east
// bearing 16383 runs trunc(16383 / 2560) = 6 frames of 2730 facings, and the gap
// 2730 x (6 - elapsed) is above 0x2000 for elapsed 0, 1 and 2.
const NORTH_GATE_TICKS = 3;
// 5.4zj AC-12: the arrival frame moves its whole step of trunc(15 x 0.5) = 7.
const OVERSHOOT_MAX = 7;
const LEPTONS_PER_CELL = 256;
// 5.4zj AC-13 input: the frames the stopped SAPC stands before the back order.
const STAND_TICKS = 60;
// The facing rate of the heading, min(2 x ROT, 127) x 256 for ROT=5 (HoverLocomotor.hoverMotionOf).
const HEADING_RATE = 2560;
// 5.4zc AC-20 (revised in 5.4zj): the half-turn limit is read on the last tick the
// unit is still this far from the waypoint centre; nearer in, the live bearing swings.
const HALF_TURN_RANGE = 64;
const HALF_TURN_LIMIT = 20;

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
        // 5.4zj: V and the movement heading outlive the locomotor (HoverMotion); T is
        // the locomotor's own (TypeScript-private, present at runtime).
        const motion = unit.moveTrait.hoverMotion;
        const stepTick = motion?.stepTick ?? null;
        return {
            tick: game.currentTick, x: position.x, y: position.y,
            h: Math.round(unit.position.worldPosition.y - api.floorY),
            v: motion ? motion.speedFraction : null,
            t: locomotor?.targetFraction ?? null,
            stepTick,
            // The heading the last Process frame moved along: Current read at that frame.
            heading: stepTick === null ? null : motion.heading.current(stepTick),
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
 * step is one sim tick: `moved` leptons, `d` the flat distance from the position
 * before the step to `centre` (the destination's cell centre; the stop point
 * when none is given), and the state read after the step.
 *
 * 5.4zj: `stepped` says a Process frame ran in the tick (HoverMotion.stepTick
 * moved on), `step` is the leptons that frame asked for, trunc(trunc(speed) x V),
 * and `expected` is where hoverHeadingStep puts the unit from the position before
 * the step along the recorded heading; a tick without a frame expects no move.
 */
export function measure(recording, centre = null) {
    const { samples } = recording;
    const stop = samples[samples.length - 1];
    const to = centre ?? stop;
    const distance = (p, q) => Math.sqrt((p.x - q.x) ** 2 + (p.y - q.y) ** 2);
    const steps = [];
    for (let i = 1; i < samples.length; i++) {
        const before = samples[i - 1];
        const after = samples[i];
        const stepped = after.stepTick !== null && after.stepTick !== before.stepTick;
        const step = stepped ? Math.trunc(X87Chop.mul(CRUISE, after.v)) : 0;
        const expected = step > 0 ? hoverHeadingStep(before.x, before.y, after.heading, step) : { x: before.x, y: before.y };
        steps.push({
            tick: after.tick, moved: distance(after, before), d: distance(before, to),
            hBefore: before.h, h: after.h, vBefore: before.v, v: after.v, t: after.t,
            stepped, stepTick: after.stepTick, step, heading: after.heading, facing: after.facing,
            x: after.x, y: after.y, dx: after.x - before.x, dy: after.y - before.y, xBefore: before.x, yBefore: before.y,
            replayed: after.x === expected.x && after.y === expected.y, expected,
        });
    }
    const movedAt = steps.map((step) => step.moved > TOLERANCE_LEPTONS);
    const first = movedAt.indexOf(true);
    const last = movedAt.lastIndexOf(true);
    return {
        steps, stop, first, last,
        travelled: distance(samples[0], stop),
        heights: samples.map((sample) => sample.h),
        replayMisses: steps.filter((step) => !step.replayed),
    };
}

/**
 * 5.4zj: the movement heading and the gate of a move with one waypoint, replayed
 * from the recorded positions. Each Process frame sets the bearing from the
 * position before it to `waypoint` (hoverFacing) and reads Current; `start` is
 * the heading the move starts from, its last turn finished. Returns, per step,
 * the model heading and whether the gate was closed.
 */
export function headingModel(steps, start, waypoint, firstTick) {
    const heading = new HoverHeading(HEADING_RATE, start, firstTick);
    return steps.map((step) => {
        if (!step.stepped) return null;
        const bearing = hoverFacing(waypoint.x - step.xBefore, waypoint.y - step.yBefore);
        heading.setDesired(bearing, step.stepTick);
        const current = heading.current(step.stepTick);
        return { bearing, heading: current, closed: !hoverGateOpen(true, current, bearing) };
    });
}

/**
 * 5.4zc AC-20 (revised in 5.4zj): the body facing of a move with one waypoint,
 * replayed per tick. HoverLocomotor.stepSpeed sets the body's desired facing to
 * FacingUtil.fromMapCoords(waypoint - position before the step) on each frame
 * whose T is above 0 (the gate open; a one-cell move has no path step to add),
 * holds it otherwise (undefined until the gate first opens), and turns the body
 * one FacingUtil.tick at the type's ROT toward it. `model` is headingModel's
 * output for the same steps; `startFacing` the body facing before the first
 * step. Ticks from `from` to `to` (step indexes) are checked; a tick without a
 * Process frame expects no turn. Returns, per checked step, the expected facing.
 */
export function bodyModel(steps, model, waypoint, startFacing, rot, from, to) {
    const out = [];
    let desired;
    for (let i = from; i >= 0 && i <= to; i++) {
        const step = steps[i];
        const previous = i === 0 ? startFacing : steps[i - 1].facing;
        let expected = previous;
        if (step.stepped) {
            if (!model[i].closed) {
                const ahead = new Vector2(waypoint.x - step.xBefore, waypoint.y - step.yBefore);
                if (ahead.x || ahead.y) desired = FacingUtil.fromMapCoords(ahead);
            }
            if (desired !== undefined) expected = FacingUtil.tick(previous, desired, rot).facing;
        }
        out.push({ index: i, tick: step.tick, previous, desired, expected, facing: step.facing, hit: step.facing === expected });
    }
    return out;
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
    section('AC-19 / 5.4zj AC-12 -- a straight move of 6 cells');
    await caption(page, `hover-spring-ramp, AC-19 / 5.4zj AC-12: the SAPC moves ${TO - FROM} cells east, its heading starting at north
`
        + 'speed ramps over 18 ticks, halves inside the last 256 leptons, the last step of 7 carries it past the centre');
    const centreOf = (cell) => ({ x: (row.rx + cell) * LEPTONS_PER_CELL + LEPTONS_PER_CELL / 2, y: row.ry * LEPTONS_PER_CELL + LEPTONS_PER_CELL / 2 });
    const toCentre = centreOf(TO);
    const legRecording = await record(page, { to: TO, tail: TAIL_TICKS });
    const leg = measure(legRecording, toCentre);
    const legSteps = leg.steps;
    const legStart = legRecording.samples[0];
    // The ramp starts with the first speed step that leaves V above 0.
    const rampStart = legSteps.findIndex((step) => step.v !== null && step.v > 0);
    const rampModel = speedModel(0, 1, actor.hover);
    // 5.4zj: judged by the step a frame asks for, trunc(15 x V); the replay below checks
    // where that step put the unit along the heading.
    const ramp = rampStart === -1 ? [] : legSteps.slice(rampStart, rampStart + rampModel.length).map((step) => step.step);
    const retailKeys = actor.hover.acceleration === Math.fround(0.02) && actor.hover.brake === Math.fround(0.03);
    const firstStep = legSteps.findIndex((step) => step.step > 0);
    const lastStep = legSteps.map((step) => step.step > 0).lastIndexOf(true);
    const moving = firstStep === -1 ? [] : legSteps.slice(firstStep, lastStep + 1);
    const arrival = moving.length ? moving[moving.length - 1] : null;
    // The arrival frame is judged on its own (5.4zj AC-12); T reads null after it, the locomotor gone.
    const judged = moving.slice(0, -1);
    const cruiseTicks = judged.filter((step) => step.step === CRUISE).length;
    const firstCruise = judged.findIndex((step) => step.step === CRUISE);
    const brakeIndex = judged.findIndex((step, index) => firstCruise !== -1 && index > firstCruise && step.step < CRUISE);
    const brake = brakeIndex === -1 ? null : judged[brakeIndex];
    const beforeBrake = brakeIndex <= 0 ? null : judged[brakeIndex - 1];
    const nearSteps = brakeIndex === -1 ? [] : judged.slice(brakeIndex);
    const tail = nearSteps.slice(-5).map((step) => step.step);
    // The brake from cruise toward D = 0.5, then the half speed up to the stop.
    const brakeModel = speedModel(1, 0.5, actor.hover);
    const nearModel = nearSteps.map((_, index) => (index < brakeModel.length ? brakeModel[index] : HALF));
    const afterStop = legSteps.slice(lastStep + 1);
    // 5.4zj north start: the first frames of the move, before V leaves 0.
    const firstStepped = legSteps.findIndex((step) => step.stepped);
    const northGate = firstStepped === -1 ? [] : legSteps.slice(firstStepped, rampStart === -1 ? firstStepped : rampStart).filter((step) => step.t === 0);
    const firstHeading = firstStepped === -1 ? null : legSteps[firstStepped].heading;
    const eastBearing = hoverFacing(1, 0);
    // 5.4zj AC-12: the stop point against the centre of cell TO, along the row and across it.
    const overshoot = leg.stop.x - toCentre.x;
    const acrossRow = leg.stop.y - toCentre.y;
    const legOffRowMax = Math.max(...legRecording.samples.map((sample) => Math.abs(sample.y - toCentre.y)));
    log(`  heading at the first speed step ${firstHeading} (north 0, east ${eastBearing}); gate closed ${northGate.length} ticks before V left 0`);
    log(`  step per tick from the first speed step (${moving.length} moving ticks, ${seconds(moving.length)} s): `
        + (rampStart === -1 ? '' : legSteps.slice(rampStart, lastStep + 1).map((step) => step.step).join(' ')));
    log(`  moved per tick (flat leptons): ${rampStart === -1 ? '' : legSteps.slice(rampStart, lastStep + 1).map((step) => round(step.moved)).join(' ')}`);
    log(`  retail step for the live rules, the ramp: ${rampModel.join(' ')}`);
    log(`  inside the near zone (${nearSteps.length} ticks, ${seconds(nearSteps.length)} s): ${nearSteps.map((step) => step.step).join(' ')}`);
    log(`  retail step for the live rules, the near zone: ${nearModel.join(' ')}`);
    log(`  5.4zj AC-12: stop at ${leg.stop.x},${leg.stop.y}, the centre of cell ${TO} at ${toCentre.x},${toCentre.y}: `
        + `${overshoot} leptons past it along the row, ${acrossRow} across; arrival step ${arrival ? arrival.step : null} `
        + `(${arrival ? `${arrival.dx},${arrival.dy}` : '-'}); farthest off the row centre ${legOffRowMax}; replay misses ${leg.replayMisses.length}`);
    if (brake) {
        log(`  first brake tick: ${round(brake.d)} flat leptons out, height ${brake.hBefore}, 3D ${round(Math.hypot(brake.d, brake.hBefore))}; `
            + `the tick before: ${round(beforeBrake.d)} flat, height ${beforeBrake.hBefore}, 3D ${round(Math.hypot(beforeBrake.d, beforeBrake.hBefore))}`);
    }

    // ---- 5.4zj AC-13 input: the stopped SAPC stands ----
    await caption(page, `hover-spring-ramp, 5.4zj AC-12: the SAPC stopped ${overshoot} leptons past the centre of cell ${TO}\n`
        + `it stands ${STAND_TICKS} ticks and keeps the V it arrived with`);
    const stand = measure(await record(page, { ticks: STAND_TICKS }));
    const standV = stand.steps.map((step) => step.v);

    // ---- AC-20 / 5.4zj AC-13, AC-14: one cell behind ----
    section('AC-20 / 5.4zj AC-13, AC-14 -- ordered one cell behind itself');
    await caption(page, 'hover-spring-ramp, AC-20 / 5.4zj AC-13 / 5.4zj AC-14: the SAPC is ordered one cell behind itself\n'
        + 'it drifts on along its old course while V brakes behind the closed gate, then comes back\n'
        + 'AC-20: the body turns each tick to the live bearing (retail 0x515ED0), a half turn until 64 leptons out');
    const backCentre = centreOf(BACK);
    const backRecording = await record(page, { to: BACK, tail: TAIL_TICKS });
    const back = measure(backRecording, backCentre);
    const backSteps = back.steps;
    const backStart = backRecording.samples[0];
    const facingAtOrder = backStart.facing;
    const oldHeading = backStart.heading;
    const v0 = backStart.v;
    const gate = backSteps.filter((step) => step.stepped && step.t === 0);
    const backFirstStepped = backSteps.findIndex((step) => step.stepped);
    const firstMoving = backSteps.findIndex((step) => step.dx !== 0 || step.dy !== 0);
    const firstMove = firstMoving === -1 ? null : backSteps[firstMoving];
    const backModel = headingModel(backSteps, oldHeading, backCentre, backFirstStepped === -1 ? 0 : backSteps[backFirstStepped].stepTick);
    const modelMisses = backSteps.filter((step, index) => step.stepped && backModel[index].heading !== step.heading).length;
    const modelGate = backModel.filter((model) => model && model.closed).length;
    // 5.4zj AC-13: the old course as a unit vector, angle = (heading - 0x3FFF) x -2pi/65534.
    const courseAngle = (oldHeading - 0x3fff) * (-2 * Math.PI / 65534);
    const course = { x: Math.cos(courseAngle), y: -Math.sin(courseAngle) };
    const alongCourse = firstMove ? (firstMove.dx * course.x + firstMove.dy * course.y) / Math.hypot(firstMove.dx, firstMove.dy) : null;
    // 5.4zj AC-14: V and the drift from the V the order found, braking toward D = 0.
    const brakeRate = 1 / (actor.hover.brake * 900);
    const driftV = [];
    for (let k = 0, v = v0; k < gate.length; k++) driftV.push(v = hoverSpeedStep(v, 0, actor.hover.acceleration, actor.hover.brake));
    const driftModel = driftV.map((v) => Math.trunc(X87Chop.mul(CRUISE, v)));
    const drift = gate.map((step) => step.step);
    const brakeDeltas = gate.map((step) => step.vBefore - step.v);
    const backMoving = backSteps.map((step) => step.step > 0);
    const backArrival = backMoving.lastIndexOf(true) === -1 ? null : backSteps[backMoving.lastIndexOf(true)];
    const backOvershoot = backCentre.x - back.stop.x;
    const facingAtStop = backRecording.samples[backRecording.samples.length - 1].facing;
    const halfTurnOffOf = (facing) => Math.abs(((((facing - facingAtOrder) % 360) + 360) % 360) - 180);
    // 5.4zc AC-20 (revised in 5.4zj): the body replay over every tick of the move back,
    // from the first Process frame to the last one.
    const backLastStepped = backSteps.map((step) => step.stepped).lastIndexOf(true);
    const bodyReplay = bodyModel(backSteps, backModel, backCentre, facingAtOrder, actor.rot, backFirstStepped, backLastStepped);
    const bodyMisses = bodyReplay.filter((entry) => !entry.hit);
    const outOf = (step) => Math.hypot(step.x - backCentre.x, step.y - backCentre.y);
    const farIndex = backSteps.slice(0, backLastStepped + 1).map((step) => outOf(step) >= HALF_TURN_RANGE).lastIndexOf(true);
    const farStep = farIndex === -1 ? null : backSteps[farIndex];
    const halfTurnOff = farStep ? halfTurnOffOf(farStep.facing) : null;
    log(`  5.4zj AC-13 input: V at rest over ${STAND_TICKS} ticks ${Math.min(...standV)}..${Math.max(...standV)}, moved ${round(stand.travelled)}; `
        + `at the order V ${v0}, heading ${oldHeading}, body ${facingAtOrder} degrees`);
    log(`  first moving tick ${firstMoving} (first speed step ${backFirstStepped}): ${firstMove ? `step ${firstMove.step}, (${firstMove.dx}, ${firstMove.dy}), cos to the old course ${round(alongCourse)}` : '-'}`);
    log(`  gate closed ${gate.length} ticks (${seconds(gate.length)} s); model ${modelGate}, ${GATE_TICKS} with a fixed bearing; heading model misses ${modelMisses}`);
    log(`  drift per gate tick (step): ${drift.join(' ')}; model trunc(15 x V): ${driftModel.join(' ')}`);
    log(`  drift per gate tick (flat leptons): ${gate.map((step) => round(step.moved)).join(' ')}; V: ${gate.map((step) => +step.v.toFixed(6)).join(' ')}`);
    log(`  V fall per gate tick: ${brakeDeltas.map((delta) => +delta.toFixed(9)).join(' ')}; 1 / (HoverBrake x 900) = ${+brakeRate.toFixed(9)}`);
    log(`  step per tick from the first speed step: ${backFirstStepped === -1 ? '' : backSteps.slice(backFirstStepped, back.last + 1).map((step) => step.step).join(' ')}`);
    log(`  body facing per tick from the first speed step: ${backFirstStepped === -1 ? '' : backSteps.slice(backFirstStepped, back.last + 1).map((step) => round(step.facing)).join(' ')}`);
    log(`  5.4zc AC-20: body replay over ${bodyReplay.length} ticks, ${bodyMisses.length} misses; last tick ${HALF_TURN_RANGE}+ leptons out: `
        + (farStep ? `step ${farIndex}, ${round(outOf(farStep))} leptons, body ${round(farStep.facing)} degrees, ${round(halfTurnOff)} off a half turn` : '-')
        + `; body at the stop ${round(facingAtStop)}, ${round(halfTurnOffOf(facingAtStop))} off`);
    log(`  stop at ${back.stop.x},${back.stop.y}, ${backOvershoot} leptons past the centre of cell ${BACK} westward, arrival step ${backArrival ? backArrival.step : null}; replay misses ${back.replayMisses.length}`);
    await caption(page, 'hover-spring-ramp: done');

    table('  phases (one step = one sim tick)', [
        { phase: 'AC-21 rest', ticks: hold.heights.length - 1, seconds: seconds(hold.heights.length - 1), heightMin: holdMin, heightMax: holdMax, leptons: round(hold.travelled) },
        { phase: 'AC-19 move', ticks: legRecording.arrivedTick === null ? null : legRecording.arrivedTick - legRecording.orderTick,
            seconds: legRecording.arrivedTick === null ? null : seconds(legRecording.arrivedTick - legRecording.orderTick),
            cruiseTicks, nearTicks: nearSteps.length, brakeAt: brake ? round(brake.d) : null, overshoot, leptons: round(leg.travelled) },
        { phase: 'AC-20 back', ticks: backRecording.arrivedTick === null ? null : backRecording.arrivedTick - backRecording.orderTick,
            seconds: backRecording.arrivedTick === null ? null : seconds(backRecording.arrivedTick - backRecording.orderTick),
            gateTicks: gate.length, drift: drift.join(' '), overshoot: backOvershoot, leptons: round(back.travelled) },
    ], ['phase', 'ticks', 'seconds', 'heightMin', 'heightMax', 'cruiseTicks', 'nearTicks', 'brakeAt', 'gateTicks', 'drift', 'overshoot', 'leptons']);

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
    expect(legStart.x === centreOf(FROM).x && legStart.y === centreOf(FROM).y, `AC-19 input: the move starts on the centre of cell ${FROM}`,
        { start: { x: legStart.x, y: legStart.y }, centre: centreOf(FROM) });
    expect(legStart.heading === null && firstHeading !== null && firstHeading > 0 && firstHeading < eastBearing - 0x2000,
        `AC-19 (5.4zj north start): the SAPC had no hover state before its first move, and its first frame read a heading more than 45 degrees north of the east bearing ${eastBearing}`,
        { before: legStart.heading, firstHeading, eastBearing });
    expect(northGate.length === NORTH_GATE_TICKS,
        `AC-19 (5.4zj north start): the gate stayed closed for the first ${NORTH_GATE_TICKS} frames, a heading turning from north at 2 x ROT`, { gateTicks: northGate.length });
    expect(leg.replayMisses.length === 0,
        '5.4zj AC-12 replay: every tick of the move put the SAPC where hoverHeadingStep puts it, trunc(15 x V) along the recorded heading',
        { misses: leg.replayMisses.slice(0, 5).map(({ tick, step, heading, x, y, expected }) => ({ tick, step, heading, x, y, expected })) });
    expect(legRecording.intruders.length === 0, 'AC-19: nothing else stood on the row during the move', { intruders: legRecording.intruders });
    expect(rampModel.length >= 18 && ramp.length === rampModel.length && ramp.every((moved, index) => moved === rampModel[index]),
        `AC-19: every one of the ${rampModel.length} ticks of the ramp stepped trunc(15 x V) leptons, V by the retail acceleration step for the live rules`,
        { ramp, model: rampModel, retailKeys });
    expect(ramp.length === RETAIL_RAMP.length && ramp.every((moved, index) => moved === RETAIL_RAMP[index]),
        `AC-19: the live ramp is retail's ${RETAIL_RAMP.length}-tick ramp for the stock keys`, { ramp, retail: RETAIL_RAMP, retailKeys });
    expect(nearSteps.length > brakeModel.length && nearSteps.every((step, index) => step.step === nearModel[index]),
        'AC-19: every tick inside the near zone stepped what the retail brake step gives, then half of cruise',
        { near: nearSteps.map((step) => step.step), model: nearModel });
    expect(cruiseTicks >= 20 && Math.max(...moving.map((step) => step.step)) <= CRUISE && Math.max(...moving.map((step) => step.moved)) <= CRUISE + TOLERANCE_LEPTONS,
        `AC-19: the SAPC cruised at ${CRUISE} leptons a tick for at least 20 ticks and never moved more`, { cruiseTicks });
    expect(brake !== null && Math.hypot(brake.d, brake.hBefore) < 256 + 4 && Math.hypot(beforeBrake.d, beforeBrake.hBefore) >= 256 - 4,
        'AC-19: the brake began where the 3D distance to the destination fell below 256 leptons (within the bob of one tick)',
        brake ? { flat: round(brake.d), height: brake.hBefore, flatBefore: round(beforeBrake.d), heightBefore: beforeBrake.hBefore } : {});
    expect(brake !== null && brake.d < 256 - 5,
        'AC-19: that is closer than 256 flat leptons: the hover height counts in the distance', brake ? { flat: round(brake.d) } : {});
    expect(nearSteps.length >= 20 && nearSteps.every((step) => step.step >= HALF),
        `AC-19: inside the near zone no tick stepped less than ${HALF} leptons, half of cruise`,
        { nearTicks: nearSteps.length, min: nearSteps.length ? Math.min(...nearSteps.map((step) => step.step)) : null });
    expect(tail.length === 5 && tail.every((moved) => moved === HALF),
        `AC-19: the last five ticks before the arrival stepped ${HALF} leptons, trunc(15 x 0.5)`, { tail });
    expect(nearSteps.length > 0 && nearSteps[nearSteps.length - 1].t === 0.5,
        'AC-19: the target fraction T read 0.5 on the last tick before the stop', { t: nearSteps.length ? nearSteps[nearSteps.length - 1].t : null });
    expect(afterStop.length >= TAIL_TICKS && afterStop.every((step) => step.moved <= TOLERANCE_LEPTONS),
        `AC-19: the SAPC stopped dead: no movement in the ${TAIL_TICKS} ticks after the arrival`, { ticksAfter: afterStop.length });
    expect(arrival !== null && arrival.step === HALF && arrival.replayed && arrival.dx > 0,
        `5.4zj AC-12: the arrival frame moved its whole step of ${HALF} leptons east along the heading`,
        arrival ? { step: arrival.step, dx: arrival.dx, dy: arrival.dy, d: round(arrival.d) } : {});
    expect(Number.isInteger(overshoot) && overshoot >= 0 && overshoot <= OVERSHOOT_MAX,
        `5.4zj AC-12: the stop point lies 0..${OVERSHOOT_MAX} leptons past the centre of cell ${TO} along the row`,
        { overshoot, acrossRow, stop: { x: leg.stop.x, y: leg.stop.y }, centre: toCentre });

    expect(backRecording.arrivedTick !== null && !backRecording.timedOut, `AC-20: the SAPC reached cell ${BACK} and went idle`,
        { ticks: backRecording.arrivedTick === null ? null : backRecording.arrivedTick - backRecording.orderTick });
    expect(backArrival !== null && backOvershoot >= 0 && backOvershoot <= backArrival.step,
        `AC-20: the SAPC stopped 0..step leptons past the centre of cell ${BACK}, coming from the east`,
        { overshoot: backOvershoot, arrivalStep: backArrival ? backArrival.step : null, stop: { x: back.stop.x, y: back.stop.y }, centre: backCentre });
    expect(backRecording.intruders.length === 0, 'AC-20: nothing else stood on the row during the move', { intruders: backRecording.intruders });
    expect(modelMisses === 0 && gate.length === modelGate && gate.length >= GATE_TICKS - 1,
        `AC-20: the gate stayed closed (T = 0) for the ${modelGate} frames a half turn of the heading at 2 x ROT takes from the bearings the unit passed`,
        { gateTicks: gate.length, model: modelGate, modelMisses, fixedBearing: GATE_TICKS });
    expect(gate.length > 0 && gate.every((step) => step.facing === facingAtOrder),
        'AC-20: on every one of those ticks the body did not turn', { gateTicks: gate.length, facingAtOrder, facings: gate.map((step) => step.facing) });
    expect(bodyReplay.length > 0 && bodyMisses.length === 0,
        '5.4zc AC-20 (retail turns the body to the live bearing, 0x515ED0): on every tick of the move back the body facing is '
        + 'FacingUtil.tick(the facing before, the bearing from the position before the step to the centre of the waypoint, ROT)',
        { ticks: bodyReplay.length, misses: bodyMisses.length,
            first: bodyMisses.slice(0, 5).map(({ tick, previous, desired, expected, facing }) => ({ tick, previous, desired, expected, facing })) });
    expect(farStep !== null && halfTurnOff < HALF_TURN_LIMIT,
        `5.4zc AC-20 (retail turns the body to the live bearing, 0x515ED0, so the limit is read before the last ${HALF_TURN_RANGE} leptons): `
        + `on the last tick ${HALF_TURN_RANGE} or more leptons from the centre of cell ${BACK} the body was within ${HALF_TURN_LIMIT} degrees of a half turn from where it started`,
        { facingAtOrder, farTick: farStep ? farStep.tick : null, outOf: farStep ? round(outOf(farStep)) : null,
            facing: farStep ? farStep.facing : null, halfTurnOff, facingAtStop });

    expect(stand.travelled <= TOLERANCE_LEPTONS && v0 > 0 && standV.every((v) => v === v0),
        `5.4zj AC-13 input: the stopped SAPC stood ${STAND_TICKS} ticks without a move and kept V = ${v0}`, { travelled: stand.travelled, v0, standV: [Math.min(...standV), Math.max(...standV)] });
    expect(firstMove !== null && firstMoving === backFirstStepped && firstMove.step === driftModel[0] && firstMove.replayed,
        `5.4zj AC-13: the SAPC moved on its first speed step after the order, ${driftModel[0]} leptons, trunc(15 x V) with V braked once from ${v0}`,
        firstMove ? { firstMoving, firstStepped: backFirstStepped, step: firstMove.step, model: driftModel[0] } : {});
    expect(firstMove !== null && firstMove.dx > 0 && alongCourse > Math.SQRT1_2,
        `5.4zj AC-13: that first displacement ran along the old course (heading ${oldHeading}), away from cell ${BACK}`,
        firstMove ? { dx: firstMove.dx, dy: firstMove.dy, cosToCourse: round(alongCourse), oldHeading } : {});
    expect(gate.length > 0 && drift.length === driftModel.length && drift.every((step, index) => step === driftModel[index]) && drift[0] > 0,
        `5.4zj AC-14: behind the closed gate each tick drifted trunc(15 x V): ${driftModel.join(' ')} leptons`, { drift, model: driftModel });
    expect(gate.length > 0 && gate.every((step, index) => step.v === driftV[index] && (step.v === 0 || Math.abs(step.vBefore - step.v - brakeRate) < 1e-9)),
        `5.4zj AC-14: V fell by 1 / (HoverBrake x 900) = ${+brakeRate.toFixed(6)} a tick from ${v0}`, { v: gate.map((step) => step.v), deltas: brakeDeltas });
    expect(gate.length > 0 && gate.every((step) => step.replayed && Math.abs(step.moved - step.step) < Math.SQRT2),
        '5.4zj AC-14: each drift tick landed where hoverHeadingStep puts it along the turning heading, within one lepton per axis of its step',
        { moved: gate.map((step) => round(step.moved)), step: drift });
    expect(back.replayMisses.length === 0,
        '5.4zj AC-14 replay: every tick of the move back put the SAPC where hoverHeadingStep puts it',
        { misses: back.replayMisses.slice(0, 5).map(({ tick, step, heading, x, y, expected }) => ({ tick, step, heading, x, y, expected })) });
    log(`  rest: height ${holdMin}..${holdMax} leptons over ${HOLD_TICKS} ticks (${seconds(HOLD_TICKS)} s)`);
    log(`  move: ${cruiseTicks} cruise ticks at ${CRUISE}, brake from ${brake ? round(brake.d) : '?'} flat leptons, ${nearSteps.length} near ticks (${seconds(nearSteps.length)} s), tail ${tail.join(' ')}`);
    log(`  back: gate closed ${gate.length} ticks (${seconds(gate.length)} s), drift ${drift.join(' ')}, first move on tick ${firstMoving}, body ${facingAtOrder} -> ${facingAtStop} degrees`);
    log(`  5.4zj AC-12: stop ${overshoot} leptons past the centre of cell ${TO} (${acrossRow} across the row)`);
}
