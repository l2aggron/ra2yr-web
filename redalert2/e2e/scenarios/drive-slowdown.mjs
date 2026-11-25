// The Drive locomotor slows down before its destination, measured live --
// task yr-drive-slowdown-distance, AC-10 (and AC-8 as the control). Atomic:
// one row, one fixed view, two units, one leg each.
//
// Retail: the Drive (gamemd.exe 0x4B0F20) and Ship (0x6A05F0) locomotors step
// the speed fraction (Foot+0x578) once per frame for an Accelerates=yes type.
// Closer than SlowdownDistance (500 leptons) to the destination the fraction
// falls by N x DeaccelerationFactor per frame, floored at the float 0.3; N is
// TechnoClass::GetMaxSpeed (0x70EFE0), the byte made from `Speed`. An
// Accelerates=no type keeps full speed up to the stop.
//
// Stage: a straight, flat, empty row of nine Clear cells near the start. Each
// unit is spawned on cell 0 and ordered to cell 8: eight cells, 2048 leptons.
// The page records the unit's map position after every sim tick, so the
// movement per tick is exact and does not depend on wall time.
//
// AC-10 -- an Apocalypse (APOC, Drive, Speed=4, no Accelerates key, so yes):
//          over the last 500 leptons the movement per tick follows the retail
//          step and ends at 0.3 x cruise, within 1 lepton.
// AC-8  -- a Grizzly (MTNK, Drive, Accelerates=false): the movement per tick
//          stays at cruise up to the stop.
//
// The task doc names the Grizzly for AC-10. Stock rulesmd.ini:6641 gives it
// Accelerates=false, so retail does not slow it; it is the control here.
import { OrderType, caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description =
    'Drive slowdown: an Apocalypse (Accelerates=yes) falls to 0.3 of cruise inside 500 leptons of its destination, '
    + 'a Grizzly (Accelerates=no) keeps cruise speed up to the stop';

const ROW_LENGTH = 9;
const FROM = 0;
const TO = 8;
const LEG_TIMEOUT_TICKS = 1200;
const TOLERANCE_LEPTONS = 1;
// Retail floor of the fraction: the float 0.3 (dbl_7E6240).
const FLOOR = Math.fround(0.3);

const UNITS = [
    { key: 'apocalypse', name: 'APOC', ac: 'AC-10', what: 'Apocalypse (Accelerates=yes)', accelerates: true,
        line: 'slows inside 500 leptons of the destination, down to 0.3 of cruise' },
    { key: 'grizzly', name: 'MTNK', ac: 'AC-8', what: 'Grizzly (Accelerates=no)', accelerates: false,
        line: 'keeps cruise speed up to the stop' },
];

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

    window.__dsd = {
        game, me, row,
        tile: (k) => tileAt(row.rx + k, row.ry),
        /** Objects other than `except` standing on the row or beside it. */
        intruders(except) {
            const seen = [];
            for (let k = -1; k <= length; k++) {
                for (const dy of [-1, 0, 1]) {
                    const tile = tileAt(row.rx + k, row.ry + dy);
                    for (const obj of game.map.tileOccupation.getObjectsOnTile(tile)) {
                        if (obj !== except) seen.push(`${obj.name}#${obj.id}@${tile.rx},${tile.ry}`);
                    }
                }
            }
            return seen;
        },
    };
    window.__e2eCast = { game };
    return { row, z: tileAt(row.rx, row.ry).z, start: { rx: base.tile.rx, ry: base.tile.ry } };
}, [ROW_LENGTH]);

/**
 * One leg: spawn `name` on cell `from`, order a Move to cell `to`, and record
 * the unit's map position and speed fraction after every sim tick until it
 * stands idle on `to`.
 */
const driveLeg = (page, name, from, to, timeoutTicks) => page.evaluate(async ([typeName, a, b, limit, moveOrder]) => {
    const api = window.__dsd;
    const game = api.game;
    const rules = game.rules.vehicleRules.get(typeName);
    if (!rules) return { error: 'no rules for ' + typeName };
    const unit = game.createUnitForPlayer(rules, api.me);
    game.spawnObject(unit, api.tile(a));
    window.__e2eCast = { game, actor: unit };
    const destination = api.tile(b);
    const here = () => {
        const position = unit.position.getMapPosition();
        return {
            tick: game.currentTick, x: position.x, y: position.y, rx: unit.tile.rx, ry: unit.tile.ry,
            fraction: unit.moveTrait.locomotor?.speedFraction ?? null,
        };
    };
    const samples = [here()];
    const intruders = new Set(api.intruders(unit));
    let arrivedTick = null;
    const realUpdate = game.update;
    game.update = function (...args) {
        const result = realUpdate.apply(this, args);
        if (arrivedTick === null) {
            samples.push(here());
            const idle = !(unit.unitOrderTrait?.getTasks?.().length);
            if (unit.tile === destination && idle) arrivedTick = game.currentTick;
        }
        return result;
    };
    const land = game.map.terrain.getPassableSpeed(api.tile(a), unit.rules.speedType, false, false, undefined, true);
    const t0 = game.currentTick;
    window.__ra2debug.actionsApi.orderUnits([unit.id], moveOrder, destination.rx, destination.ry);
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    while (arrivedTick === null && game.currentTick - t0 < limit) {
        await sleep(30);
        // A unit that crosses or blocks the row mid-leg would skew the numbers.
        for (const seen of api.intruders(unit)) intruders.add(seen);
    }
    game.update = realUpdate;
    const out = {
        orderTick: t0, arrivedTick, samples, intruders: [...intruders], land,
        baseSpeed: unit.moveTrait.baseSpeed,
        rules: {
            accelerates: unit.rules.accelerates, speedByte: unit.rules.speedByte,
            deaccelerationFactor: unit.rules.deaccelerationFactor, slowdownDistance: unit.rules.slowdownDistance,
            accelerationFactor: unit.rules.accelerationFactor,
        },
    };
    try {
        game.unspawnObject(unit);
        unit.dispose();
    } catch (error) {
        console.log('[e2e] drive-slowdown: despawn failed', error.message);
    }
    window.__e2eCast = { game };
    return out;
}, [name, from, to, timeoutTicks, OrderType.Move]);

/**
 * Leptons a tick at speed fraction `fraction`, the way DriveLocomotor.tick()
 * rounds it: retail 0x4DB1A0 truncates the max speed, then the product.
 */
function leptonsPerTick(fraction, baseSpeed, land) {
    let speed = fraction * Math.floor(baseSpeed);
    if (speed > 1) speed = Math.floor(speed);
    speed *= land;
    if (speed > 1) speed = Math.floor(speed);
    return speed;
}

/**
 * Reduce a leg's per-tick positions to the facts the expectations read. Pure:
 * `leg` is what driveLeg returns. A step is one sim tick: `moved` leptons, and
 * `d`, the rounded distance to the stop before the step.
 */
export function measureLeg(leg) {
    const { samples, rules, baseSpeed, land } = leg;
    const stop = samples[samples.length - 1];
    const distance = (p, q) => Math.sqrt((p.x - q.x) ** 2 + (p.y - q.y) ** 2);
    const all = [];
    for (let i = 1; i < samples.length; i++) {
        all.push({
            tick: samples[i].tick, moved: distance(samples[i], samples[i - 1]),
            d: Math.trunc(distance(samples[i - 1], stop)), fraction: samples[i].fraction, y: samples[i].y,
        });
    }
    const first = all.findIndex((step) => step.moved > 0);
    const last = all.length - 1 - [...all].reverse().findIndex((step) => step.moved > 0);
    const moving = first === -1 ? [] : all.slice(first, last + 1);
    // The arrival step moves only what is left, so it is judged by nobody.
    const judged = moving.slice(0, -1);
    const far = judged.filter((step) => step.d >= rules.slowdownDistance);
    const slow = judged.filter((step) => step.d < rules.slowdownDistance);
    const cruiseModel = leptonsPerTick(1, baseSpeed, land);
    const floorModel = leptonsPerTick(FLOOR, baseSpeed, land);
    // The retail step from a fraction of 1, one entry per slow step.
    let fraction = 1;
    const model = slow.map(() => {
        fraction = rules.accelerates
            ? Math.max(fraction - rules.speedByte * rules.deaccelerationFactor, FLOOR)
            : 1;
        return leptonsPerTick(fraction, baseSpeed, land);
    });
    const offModel = slow
        .map((step, index) => ({ tick: step.tick, d: step.d, moved: +step.moved.toFixed(3), model: model[index] }))
        .filter((entry) => Math.abs(entry.moved - entry.model) > TOLERANCE_LEPTONS);
    const cruise = moving.length ? Math.max(...moving.map((step) => step.moved)) : null;
    const firstFloor = slow.findIndex((step) => Math.abs(step.moved - floorModel) < 1e-6);
    const modelFirstFloor = model.findIndex((value) => value === floorModel);
    return {
        moving, far, slow, model, offModel, cruise, cruiseModel, floorModel, firstFloor, modelFirstFloor,
        stops: moving.filter((step) => step.moved === 0).length,
        lastFar: far.length ? far[far.length - 1].moved : null,
        cruiseTicks: far.filter((step) => Math.abs(step.moved - cruiseModel) <= TOLERANCE_LEPTONS).length,
        slowMin: slow.length ? Math.min(...slow.map((step) => step.moved)) : null,
        tail: slow.slice(-5).map((step) => +step.moved.toFixed(3)),
        rising: far.filter((step, index) => index > 0 && step.moved < far[index - 1].moved - 1e-6).length,
        falling: slow.filter((step, index) => index > 0 && step.moved > slow[index - 1].moved + 1e-6).length,
        fractionMin: slow.length ? Math.min(...slow.map((step) => step.fraction ?? NaN)) : null,
        offRow: moving.filter((step) => Math.abs(step.y - stop.y) > 1e-6).length,
        totalTicks: leg.arrivedTick !== null ? leg.arrivedTick - leg.orderTick : null,
        travelled: +distance(samples[0], stop).toFixed(3),
    };
}

export async function run({ page, expect, table, section, log }) {
    // game.speed holds the tick multiplier (x4 at lobby speed 6), not the lobby value.
    const ticksPerSecond = await page.evaluate(() => window.__ra2debug.game.speed.value * 15);
    log(`  sim rate ${ticksPerSecond} ticks/s`);
    expect(ticksPerSecond === 60, 'the run is at game speed 6 (60 ticks/s)', { ticksPerSecond });
    const seconds = (ticks) => (ticks === null ? null : +(ticks / ticksPerSecond).toFixed(2));

    const stage = await installStage(page);
    if (stage.error) throw new Error(`drive-slowdown: ${stage.error}`);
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
    await markAction(page, { caption: 'drive-slowdown: a Drive unit slows down before its destination\nspeed 6, a straight move of 8 cells' });

    const rows = [];
    for (const unit of UNITS) {
        section(`${unit.ac} -- ${unit.what}`);
        await caption(page, `drive-slowdown, ${unit.ac}: ${unit.what} drives ${TO - FROM} cells\n${unit.line}`);
        const leg = await driveLeg(page, unit.name, FROM, TO, LEG_TIMEOUT_TICKS);
        if (leg.error) throw new Error(`drive-slowdown: ${leg.error}`);
        unit.leg = leg;
        const measured = measureLeg(leg);
        unit.measured = measured;
        log(`  live rules [${unit.name}]: ${JSON.stringify(leg.rules)}; baseSpeed ${leg.baseSpeed.toFixed(3)}, land modifier ${leg.land}`);
        log(`  moved per tick over the last ${leg.rules.slowdownDistance} leptons (${measured.slow.length} ticks, ${seconds(measured.slow.length)} s): `
            + measured.slow.map((step) => +step.moved.toFixed(2)).join(' '));
        log(`  retail step, same ticks: ${measured.model.join(' ')}`);
        rows.push({
            unit: unit.key, accelerates: leg.rules.accelerates, N: leg.rules.speedByte,
            cruise: measured.cruise === null ? null : +measured.cruise.toFixed(2), cruiseTicks: measured.cruiseTicks,
            slowTicks: measured.slow.length, slowSeconds: seconds(measured.slow.length),
            slowMin: measured.slowMin === null ? null : +measured.slowMin.toFixed(2), floorModel: measured.floorModel,
            ticksToFloor: measured.firstFloor, modelTicksToFloor: measured.modelFirstFloor,
            totalTicks: measured.totalTicks, totalSeconds: seconds(measured.totalTicks), leptons: measured.travelled,
        });
    }
    table('  legs (one step = one sim tick; slow = closer than SlowdownDistance to the stop)', rows,
        ['unit', 'accelerates', 'N', 'cruise', 'cruiseTicks', 'slowTicks', 'slowSeconds', 'slowMin', 'floorModel',
            'ticksToFloor', 'modelTicksToFloor', 'totalTicks', 'totalSeconds', 'leptons']);
    await caption(page, 'drive-slowdown: done');

    section('expectations');
    for (const unit of UNITS) {
        const { leg, measured, ac, key } = unit;
        expect(leg.arrivedTick !== null, `${ac}: the ${key} reached cell ${TO} and went idle`,
            { ticks: measured.totalTicks, samples: leg.samples.length });
        expect(leg.rules.accelerates === unit.accelerates,
            `${ac}: the live rules give ${unit.name} Accelerates=${unit.accelerates ? 'yes' : 'no'}`, leg.rules);
        expect(Math.abs(measured.travelled - (TO - FROM) * 256) <= 1, `${ac}: the ${key} travelled ${(TO - FROM) * 256} leptons`,
            { travelled: measured.travelled });
        expect(measured.offRow === 0 && measured.stops === 0, `${ac}: the ${key} drove straight along the row without a stop`,
            { offRow: measured.offRow, stops: measured.stops });
        expect(leg.intruders.length === 0, `${ac}: nothing else stood on the row during the ${key} leg`, { intruders: leg.intruders });
        expect(measured.cruise !== null && Math.abs(measured.cruise - measured.cruiseModel) <= TOLERANCE_LEPTONS && measured.cruiseTicks >= 20,
            `${ac}: the ${key} cruised at floor(baseSpeed x land) for at least 20 ticks before the last ${leg.rules.slowdownDistance} leptons`,
            { cruise: measured.cruise, cruiseModel: measured.cruiseModel, cruiseTicks: measured.cruiseTicks });
        expect(measured.lastFar !== null && Math.abs(measured.lastFar - measured.cruiseModel) <= TOLERANCE_LEPTONS,
            `${ac}: the ${key} still moved at cruise on its last tick outside SlowdownDistance`,
            { lastFar: measured.lastFar, cruiseModel: measured.cruiseModel });
    }

    const apocalypse = UNITS[0];
    const a = apocalypse.measured;
    const aRules = apocalypse.leg.rules;
    expect(aRules.speedByte === 10 && aRules.deaccelerationFactor === 0.002 && aRules.slowdownDistance === 500,
        'AC-10: the live rules give APOC N=10 (Speed=4), DeaccelerationFactor 0.002, SlowdownDistance 500', aRules);
    expect(a.slow.length >= 40, 'AC-10: the Apocalypse spent at least 40 ticks inside SlowdownDistance',
        { slowTicks: a.slow.length, seconds: seconds(a.slow.length) });
    expect(a.offModel.length === 0,
        `AC-10: every tick inside SlowdownDistance moved what the retail step gives, within ${TOLERANCE_LEPTONS} lepton`,
        { off: a.offModel.slice(0, 8), offCount: a.offModel.length, slowTicks: a.slow.length });
    expect(a.falling === 0, 'AC-10: inside SlowdownDistance no tick moved more than the tick before it', { rises: a.falling });
    expect(a.slowMin !== null && Math.abs(a.slowMin - 0.3 * a.cruise) <= TOLERANCE_LEPTONS,
        `AC-10: the movement per tick fell to 0.3 x cruise, within ${TOLERANCE_LEPTONS} lepton`,
        { slowMin: a.slowMin, cruise: a.cruise, target: 0.3 * a.cruise, tail: a.tail });
    expect(a.tail.length === 5 && a.tail.every((moved) => Math.abs(moved - 0.3 * a.cruise) <= TOLERANCE_LEPTONS),
        'AC-10: the last five ticks before the stop moved 0.3 x cruise', { tail: a.tail, target: 0.3 * a.cruise });
    expect(a.firstFloor !== -1 && Math.abs(a.firstFloor - a.modelFirstFloor) <= 1,
        'AC-10: the fall reached the floor on the tick the retail step gives, within 1 tick',
        { ticksToFloor: a.firstFloor, modelTicksToFloor: a.modelFirstFloor, seconds: seconds(a.firstFloor) });
    expect(a.fractionMin === FLOOR, 'AC-10: the lowest speed fraction inside SlowdownDistance is the float 0.3',
        { fractionMin: a.fractionMin, floor: FLOOR });
    expect(a.rising === 0, 'AC-10: outside SlowdownDistance no tick moved less than the tick before it', { drops: a.rising });

    const grizzly = UNITS[1];
    const g = grizzly.measured;
    expect(g.slow.length >= 10, 'AC-8: the Grizzly spent at least 10 ticks inside SlowdownDistance', { slowTicks: g.slow.length });
    expect(g.slow.every((step) => Math.abs(step.moved - g.cruiseModel) <= TOLERANCE_LEPTONS)
        && g.far.every((step) => Math.abs(step.moved - g.cruiseModel) <= TOLERANCE_LEPTONS),
        `AC-8: the Grizzly moved at cruise on every tick up to the stop, within ${TOLERANCE_LEPTONS} lepton`,
        { cruiseModel: g.cruiseModel, slowMin: g.slowMin, tail: g.tail });
    log(`  Apocalypse: cruise ${a.cruise} leptons/tick, ${a.slow.length} ticks (${seconds(a.slow.length)} s) inside SlowdownDistance, `
        + `floor ${a.slowMin} leptons/tick reached after ${a.firstFloor} ticks (${seconds(a.firstFloor)} s), whole move ${a.totalTicks} ticks (${seconds(a.totalTicks)} s)`);
    log(`  Grizzly: cruise ${g.cruise} leptons/tick, ${g.slow.length} ticks (${seconds(g.slow.length)} s) inside SlowdownDistance, `
        + `slowest ${g.slowMin} leptons/tick, whole move ${g.totalTicks} ticks (${seconds(g.totalTicks)} s)`);
}
