// The target of the Drive speed fraction, measured live -- task
// yr-drive-fraction-target (5.3zc, 5.5h merged in), AC-15, AC-16, AC-17.
// Grouped: one stage, three legs.
//
// Retail: at every cell step the Drive (gamemd.exe 0x4B3C8D-0x4B3E02) and
// Ship locomotors set the target of the speed fraction (locomotor +0x50) from
// the cell the unit enters next: the land percent of its SpeedType, capped at
// 1.0, times TrackedDownhill / WheeledDownhill where that cell's ground is
// lower ([General], stock 1.2), times 0.75 at or below ConditionYellow. The
// fraction step (0x4B0F20) walks the fraction to the target. The fraction's
// setter (0x4D3710) clamps it to 1.0, so a downhill target of 1.2 on 100 %
// land gives full speed, and the slope shows only on land below 100 %. The
// speed is trunc(trunc(maxSpeed) x fraction), with no land factor after it
// (0x4DB1A0).
// Inside SlowdownDistance the step ignores the target and floors the fraction
// at the float 0.3, so a unit stopping on ore still ends at 0.3 of its FULL
// speed. Stop_Moving (0x4AFE00) caps the target at the float 0.3.
//
// Stage: a straight line that steps down at least one level (three flat
// cells, the descent, flat cells below) into land below 100 % for Track, and
// a straight flat row of ten Clear
// cells near it. The row serves two legs: first on Clear ground, then with an
// ore overlay (TIB01) on every cell. The page records the unit's position,
// speed fraction and target after every sim tick, so the movement per tick is
// exact and does not depend on wall time.
//
// AC-17 -- a Grizzly (MTNK, Accelerates=no) drives row cells 0 -> 8 on Clear
//          ground and is given a Stop order mid-cell: from the next tick the
//          movement per tick is trunc(0.3f x trunc(maxSpeed)) until it stands.
// AC-15 -- an Apocalypse (APOC, Accelerates=yes, Track) drives row cells
//          0 -> 8 on ore: over the last 500 leptons the movement per tick
//          bottoms out at trunc(0.3f x trunc(maxSpeed)), not at 0.3 x the ore
//          speed.
// AC-16 -- a Grizzly drives down the line: on the cell steps into lower ground
//          the target is land x TrackedDownhill, the fraction is that target
//          clamped to 1.0, and the movement per tick is
//          trunc(fraction x trunc(maxSpeed)). The step into ore below decides:
//          0.7f x 1.2f moves faster than level ore.
import { OrderType, caption, frameCast, markAction, revealCast, LandType } from '../lib/game.mjs';
import { rampHeights } from '../../src/game/theater/rampHeights.ts';

export const description =
    'Drive speed target: an Apocalypse stopping on ore bottoms out at 0.3 of its full speed, '
    + 'a Grizzly speeds up by TrackedDownhill on lower ground and drops to 0.3 of full speed on a Stop order';
export const map = 'bayopigs.map';

const ROW_LENGTH = 10;
const ORE = { from: 0, to: 9 };
const ORE_LEG = { from: 0, to: 8 };
const STOP_LEG = { from: 0, to: 8 };
// The Stop order goes out once the Grizzly is this far from its spawn point:
// past the centre of row cell 1 (256), well before cell 2 (512), so mid-cell.
const STOP_AFTER_LEPTONS = 290;
const LINE_LENGTH = 9;
const LEG_TIMEOUT_TICKS = 1500;
// Retail floor of the fraction and Stop_Moving's cap: the float 0.3 (dbl_7E6240).
const FLOOR = Math.fround(0.3);
const SPEED_TRACK = 1;

/**
 * Find the downhill line, then a flat Clear row near it; install the in-page
 * api. The line: three flat cells on level h, one or two cells whose centre
 * ground falls, then flat cells on one lower level, every cell empty and
 * passable for Track. Neighbouring levels differ by at most 1 (the path
 * finder's limit), so the move follows the line. At least one cell step into
 * lower ground must enter land below 100 % for Track: on 100 % land the
 * clamped fraction hides the slope. Stock bayopigs.map has its land ramps in
 * ore valleys, so the step into ore gives 0.7f x TrackedDownhill.
 */
const installStage = (page) => page.evaluate(([rowLength, lineLength, ramps]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const LAND_CLEAR = 0;
    const TRACK = 1;
    const tileAt = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);
    const base = me.getOwnedObjects()[0];
    const centreGround = (tile) => {
        const h = ramps[tile.rampType];
        return tile.z + (h[0] + h[1] + h[2] + h[3]) / 4;
    };
    const empty = (tile) => !!tile && !game.map.tileOccupation.getObjectsOnTile(tile).length;
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const stats = { shape: 0, track: 0, empty: 0, slowDescent: 0, rows: 0, offTrack: {} };
    const passable = (tile) => !!tile && tile.onBridgeLandType === undefined
        && game.map.terrain.getPassableSpeed(tile, TRACK, false, false) > 0;
    const lineAt = (rx, ry, [dx, dy]) => {
        const cells = [];
        for (let k = 0; k < lineLength; k++) {
            const tile = tileAt(rx + k * dx, ry + k * dy);
            if (!tile) return null;
            cells.push(tile);
        }
        const h = cells[0].z;
        for (let k = 0; k < 3; k++) {
            if (cells[k].rampType !== 0 || cells[k].z !== h) return null;
        }
        let k = 3;
        while (k < lineLength && cells[k].rampType !== 0) {
            if (centreGround(cells[k]) >= centreGround(cells[k - 1])) return null;
            k++;
        }
        const descent = k - 3;
        if (descent < 1 || descent > 2 || lineLength - k < 3) return null;
        const low = cells[k].z;
        if (low >= h) return null;
        for (; k < lineLength; k++) {
            if (cells[k].rampType !== 0 || cells[k].z !== low) return null;
        }
        for (let j = 1; j < lineLength; j++) {
            if (Math.abs(cells[j].z - cells[j - 1].z) > 1) return null;
        }
        stats.shape++;
        const descentEnd = 3 + descent;
        const off = cells.find((tile) => !passable(tile));
        if (off) {
            const key = `land ${off.landType} ramp ${off.rampType} bridge ${off.onBridgeLandType} speed ${game.map.terrain.getPassableSpeed(off, TRACK, false, false)}`;
            stats.offTrack[key] = (stats.offTrack[key] ?? 0) + 1;
            return null;
        }
        stats.track++;
        // Ore overlays and other passable objects may stay; no techno may.
        if (!cells.every((tile) => !game.map.tileOccupation.getObjectsOnTile(tile).some((obj) => obj.isTechno?.()))) return null;
        stats.empty++;
        // The cell steps into lower ground enter cells 3 .. descentEnd.
        const intoLower = cells.slice(3, descentEnd + 1).map((tile) => game.map.terrain.getPassableSpeed(tile, TRACK, false, false));
        if (!intoLower.some((speed) => speed < 1)) return null;
        stats.slowDescent++;
        return {
            cells: cells.map((tile) => ({ rx: tile.rx, ry: tile.ry })), descent, h, low,
            lands: cells.map((tile) => game.map.terrain.getPassableSpeed(tile, TRACK, false, false)),
        };
    };
    const rowAt = (rx, ry, [dx, dy], avoid) => {
        const first = tileAt(rx, ry);
        if (!first) return null;
        const cells = [];
        for (let k = -1; k <= rowLength; k++) {
            const tile = tileAt(rx + k * dx, ry + k * dy);
            if (!tile || tile.landType !== LAND_CLEAR || tile.rampType !== 0 || tile.z !== first.z || !empty(tile)) return null;
            for (const side of [-1, 1]) {
                const next = tileAt(rx + k * dx + side * dy, ry + k * dy + side * dx);
                if (!empty(next)) return null;
                if (avoid.has(`${next.rx},${next.ry}`)) return null;
            }
            if (avoid.has(`${tile.rx},${tile.ry}`)) return null;
            if (k >= 0 && k < rowLength) cells.push({ rx: tile.rx, ry: tile.ry });
        }
        return { cells };
    };
    const ring = (cx, cy, radius, visit) => {
        for (let dy = -radius; dy <= radius; dy++) {
            for (let dx = -radius; dx <= radius; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                if (visit(cx + dx, cy + dy)) return true;
            }
        }
        return false;
    };
    let line = null;
    let row = null;
    let lineDir = null;
    let rowDir = null;
    const reach = Math.max(game.map.mapBounds?.getFullSize?.()?.width ?? 0, game.map.mapBounds?.getFullSize?.()?.height ?? 0, 120);
    for (let radius = 3; radius <= reach && !row; radius++) {
        ring(base.tile.rx, base.tile.ry, radius, (rx, ry) => {
            for (const dir of DIRS) {
                const found = lineAt(rx, ry, dir);
                if (!found) continue;
                const avoid = new Set();
                for (const cell of found.cells) {
                    for (let ax = -1; ax <= 1; ax++) {
                        for (let ay = -1; ay <= 1; ay++) avoid.add(`${cell.rx + ax},${cell.ry + ay}`);
                    }
                }
                for (let near = 1; near <= 16 && !row; near++) {
                    ring(rx, ry, near, (qx, qy) => {
                        for (const rdir of [[1, 0], [0, 1]]) {
                            const candidate = rowAt(qx, qy, rdir, avoid);
                            if (candidate) {
                                row = candidate;
                                rowDir = rdir;
                                return true;
                            }
                        }
                        return false;
                    });
                }
                if (row) {
                    line = found;
                    lineDir = dir;
                    return true;
                }
            }
            return false;
        });
    }
    if (!row) {
        return { error: `no downhill line of ${lineLength} cells with a flat Clear row of ${rowLength} cells within 12 of it, `
            + `within ${reach} of the start; lines by shape ${stats.shape}, of them passable for Track ${stats.track}, of them empty ${stats.empty}, `
            + `of them descending into land below 100 % ${stats.slowDescent}; first impassable cell: ${JSON.stringify(Object.entries(stats.offTrack).sort((p, q) => q[1] - p[1]).slice(0, 8))}` };
    }

    window.__dft = {
        game, me, line, row,
        tile: (cell) => tileAt(cell.rx, cell.ry),
        spawnOre(from, to) {
            const id = game.rules.getOverlayId('TIB01');
            for (let k = from; k <= to; k++) {
                const overlay = game.createObject(4 /* ObjectType.Overlay */, 'TIB01');
                overlay.overlayId = id;
                overlay.value = 0;
                game.spawnObject(overlay, tileAt(row.cells[k].rx, row.cells[k].ry));
            }
        },
        lands(from, to) {
            const out = [];
            for (let k = from; k <= to; k++) out.push(tileAt(row.cells[k].rx, row.cells[k].ry).landType);
            return out;
        },
        /** Technos other than `except` on the given cells or beside them. */
        intruders(cells, except) {
            const seen = [];
            for (const cell of cells) {
                for (let ax = -1; ax <= 1; ax++) {
                    for (let ay = -1; ay <= 1; ay++) {
                        const tile = tileAt(cell.rx + ax, cell.ry + ay);
                        if (!tile) continue;
                        for (const obj of game.map.tileOccupation.getObjectsOnTile(tile)) {
                            if (obj.isTechno?.() && obj !== except) seen.push(`${obj.name}#${obj.id}@${tile.rx},${tile.ry}`);
                        }
                    }
                }
            }
            return [...new Set(seen)];
        },
    };
    window.__e2eCast = { game };
    return {
        line, row, lineDir, rowDir,
        lineGround: line.cells.map((cell) => centreGround(tileAt(cell.rx, cell.ry))),
        start: { rx: base.tile.rx, ry: base.tile.ry },
    };
}, [ROW_LENGTH, LINE_LENGTH, rampHeights]);

/**
 * One leg: spawn `name` on `cells[from]`, order a Move to `cells[to]`, give a
 * Stop order once it is `stopAfter` leptons from its spawn point (if set), and record the unit's
 * map position, speed fraction and speed target after every sim tick until it
 * stands idle.
 */
const driveLeg = (page, name, track, from, to, stopAfter, timeoutTicks) => page.evaluate(
    async ([typeName, which, a, b, stopAfter, limit, moveOrder, stopOrder]) => {
        const api = window.__dft;
        const game = api.game;
        const cells = api[which].cells;
        const rules = game.rules.vehicleRules.get(typeName);
        if (!rules) return { error: 'no rules for ' + typeName };
        const unit = game.createUnitForPlayer(rules, api.me);
        game.spawnObject(unit, api.tile(cells[a]));
        window.__e2eCast = { game, actor: unit };
        const destination = api.tile(cells[b]);
        const here = () => {
            const position = unit.position.getMapPosition();
            const locomotor = unit.moveTrait.locomotor;
            return {
                tick: game.currentTick, x: position.x, y: position.y, rx: unit.tile.rx, ry: unit.tile.ry,
                fraction: locomotor?.speedFraction ?? null, target: locomotor?.speedTarget ?? null,
            };
        };
        const samples = [here()];
        const legCells = cells.slice(Math.min(a, b), Math.max(a, b) + 1);
        const intruders = new Set(api.intruders(legCells, unit));
        let idleTick = null;
        let stopTick = null;
        const t0 = game.currentTick;
        const realUpdate = game.update;
        game.update = function (...args) {
            const result = realUpdate.apply(this, args);
            if (idleTick === null) {
                samples.push(here());
                const idle = !(unit.unitOrderTrait?.getTasks?.().length);
                if (idle && game.currentTick - t0 > 2) idleTick = game.currentTick;
            }
            return result;
        };
        window.__ra2debug.actionsApi.orderUnits([unit.id], moveOrder, destination.rx, destination.ry);
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        while (idleTick === null && game.currentTick - t0 < limit) {
            const now = unit.position.getMapPosition();
            const gone = Math.hypot(now.x - samples[0].x, now.y - samples[0].y);
            if (stopAfter !== null && stopTick === null && gone >= stopAfter) {
                window.__ra2debug.actionsApi.orderUnits([unit.id], stopOrder);
                stopTick = game.currentTick;
            }
            await sleep(5);
            for (const seen of api.intruders(legCells, unit)) intruders.add(seen);
        }
        game.update = realUpdate;
        const out = {
            orderTick: t0, stopTick, idleTick, samples, intruders: [...intruders],
            maxSpeed: unit.moveTrait.maxSpeed,
            health: unit.healthTrait.getHitPoints() / unit.healthTrait.getMaxHitPoints(),
            land: game.map.terrain.getPassableSpeed(api.tile(cells[a]), unit.rules.speedType, false, false, undefined, true),
            rules: {
                accelerates: unit.rules.accelerates, speedType: unit.rules.speedType, speedByte: unit.rules.speedByte,
                deaccelerationFactor: unit.rules.deaccelerationFactor, slowdownDistance: unit.rules.slowdownDistance,
            },
            general: {
                trackedDownhill: game.rules.general.trackedDownhill, trackedUphill: game.rules.general.trackedUphill,
            },
        };
        try {
            game.unspawnObject(unit);
            unit.dispose();
        } catch (error) {
            console.log('[e2e] drive-fraction-target: despawn failed', error.message);
        }
        window.__e2eCast = { game };
        return out;
    },
    [name, track, from, to, stopAfter, timeoutTicks, OrderType.Move, OrderType.Stop]);

/**
 * Leptons a tick at speed fraction `fraction`, the way DriveLocomotor.tick()
 * rounds it: retail 0x4DB1A0 truncates maxSpeed, then the product.
 */
const leptonsPerTick = (fraction, maxSpeed) => {
    const speed = fraction * Math.floor(maxSpeed);
    return speed > 1 ? Math.floor(speed) : speed;
};

/** Reduce a leg's per-tick samples to steps. Pure: `leg` is what driveLeg returns. */
export function measureLeg(leg) {
    const { samples } = leg;
    const stop = samples[samples.length - 1];
    const distance = (p, q) => Math.sqrt((p.x - q.x) ** 2 + (p.y - q.y) ** 2);
    const steps = [];
    for (let i = 1; i < samples.length; i++) {
        steps.push({
            tick: samples[i].tick, moved: distance(samples[i], samples[i - 1]),
            d: Math.trunc(distance(samples[i - 1], stop)), fraction: samples[i].fraction, target: samples[i].target,
            rx: samples[i].rx, ry: samples[i].ry,
        });
    }
    const first = steps.findIndex((step) => step.moved > 0);
    const last = steps.length - 1 - [...steps].reverse().findIndex((step) => step.moved > 0);
    const moving = first === -1 ? [] : steps.slice(first, last + 1);
    return {
        moving,
        // The arrival step moves only what is left, so it is judged by nobody.
        judged: moving.slice(0, -1),
        totalTicks: leg.idleTick !== null ? leg.idleTick - leg.orderTick : null,
        travelled: +distance(samples[0], stop).toFixed(3),
        stopCell: { rx: stop.rx, ry: stop.ry },
    };
}

const round = (value) => (value === null || value === undefined ? value : +value.toFixed(3));

export async function run({ page, expect, table, section, log }) {
    // game.speed holds the tick multiplier (x4 at lobby speed 6), not the lobby value.
    const ticksPerSecond = await page.evaluate(() => window.__ra2debug.game.speed.value * 15);
    log(`  sim rate ${ticksPerSecond} ticks/s`);
    expect(ticksPerSecond === 60, 'the run is at game speed 6 (60 ticks/s)', { ticksPerSecond });
    const seconds = (ticks) => (ticks === null ? null : +(ticks / ticksPerSecond).toFixed(2));

    const stage = await installStage(page);
    if (stage.error) throw new Error(`drive-fraction-target: ${stage.error}`);
    const { line, row } = stage;
    log(`  line ${JSON.stringify(line.cells[0])} dir ${stage.lineDir}, descent ${line.descent} cell(s) from level ${line.h} to ${line.low}, `
        + `centre ground ${stage.lineGround.map(round).join(' ')}, Track percent ${line.lands.join(' ')}`);
    log(`  row ${JSON.stringify(row.cells[0])} dir ${stage.rowDir}; start ${stage.start.rx},${stage.start.ry}`);

    const tiles = [...line.cells, ...row.cells];
    const reveal = await revealCast(page, [], { extraTiles: tiles });
    let frame;
    for (const padding of [0.85, 0.7, 0.55, 0.45, 0.35]) {
        frame = await frameCast(page, [], { extraTiles: tiles, padding });
        if (frame.visible) break;
    }
    log(`  framed: zoom ${frame.zoom.got}, box ${JSON.stringify(frame.box)}, visible ${frame.visible}, shrouded ${reveal.shrouded.length}`);
    expect(reveal.clear, 'the line and the row are out of the shroud', { shrouded: reveal.shrouded });
    expect(frame.visible, 'the line and the row are in the viewport', frame);
    await markAction(page, { caption: 'drive-fraction-target: the speed target of a Drive unit\nspeed 6, ore row, stop order, one level down' });

    // --- AC-17: Grizzly stop order mid-cell (Clear row) ---
    section('AC-17 -- Grizzly (Accelerates=no) gets a Stop order mid-cell');
    const clearLands = await page.evaluate(([from, to]) => window.__dft.lands(from, to), [0, ROW_LENGTH - 1]);
    expect(clearLands.every((value) => value === LandType.Clear), 'AC-17: the row is Clear', { lands: clearLands });
    await caption(page, 'drive-fraction-target, AC-17: Grizzly gets a Stop order mid-cell\nmovement drops to 0.3 of full speed until it stands');
    const stopLeg = await driveLeg(page, 'MTNK', 'row', STOP_LEG.from, STOP_LEG.to, STOP_AFTER_LEPTONS, LEG_TIMEOUT_TICKS);
    if (stopLeg.error) throw new Error(`drive-fraction-target: ${stopLeg.error}`);
    const stop = measureLeg(stopLeg);
    const stopFloor = leptonsPerTick(FLOOR, stopLeg.maxSpeed);
    const stopCruise = leptonsPerTick(1, stopLeg.maxSpeed);
    // The first tick the target shows the cap: Stop_Moving has run.
    const capped = stop.moving.findIndex((step) => step.target === FLOOR);
    const beforeStop = capped === -1 ? stop.judged : stop.judged.slice(0, capped);
    const afterStop = capped === -1 ? [] : stop.moving.slice(capped);
    log(`  MTNK maxSpeed ${round(stopLeg.maxSpeed)}; Stop order at tick ${stopLeg.stopTick} (${stopLeg.stopTick - stopLeg.orderTick} after the Move), `
        + `cap seen at tick ${capped === -1 ? 'never' : stop.moving[capped].tick}; moved per tick: ${stop.moving.map((step) => round(step.moved)).join(' ')}`);

    // --- AC-15: Apocalypse stops on ore ---
    section('AC-15 -- Apocalypse (Accelerates=yes) stops on ore');
    await page.evaluate(([from, to]) => window.__dft.spawnOre(from, to), [ORE.from, ORE.to]);
    const lands = await page.evaluate(([from, to]) => window.__dft.lands(from, to), [0, ROW_LENGTH - 1]);
    expect(lands.every((value) => value === LandType.Tiberium), `AC-15: row cells ${ORE.from}..${ORE.to} are ore`, { lands });
    await caption(page, 'drive-fraction-target, AC-15: Apocalypse stops on ore\nlast 500 leptons bottom out at 0.3 of FULL speed');
    const oreLeg = await driveLeg(page, 'APOC', 'row', ORE_LEG.from, ORE_LEG.to, null, LEG_TIMEOUT_TICKS);
    if (oreLeg.error) throw new Error(`drive-fraction-target: ${oreLeg.error}`);
    const ore = measureLeg(oreLeg);
    const oreSlow = ore.judged.filter((step) => step.d < oreLeg.rules.slowdownDistance);
    const oreFar = ore.judged.filter((step) => step.d >= oreLeg.rules.slowdownDistance);
    const oreTarget = Math.fround(oreLeg.land);
    const oreCruiseModel = leptonsPerTick(oreTarget, oreLeg.maxSpeed);
    const oreFloor = leptonsPerTick(FLOOR, oreLeg.maxSpeed);
    const oreSlowMin = oreSlow.length ? Math.min(...oreSlow.map((step) => step.moved)) : null;
    const oreTail = oreSlow.slice(-5).map((step) => round(step.moved));
    log(`  APOC maxSpeed ${round(oreLeg.maxSpeed)}, ore land ${oreLeg.land}; moved per tick: ${ore.moving.map((step) => round(step.moved)).join(' ')}`);


    // --- AC-16: Grizzly down one level ---
    section('AC-16 -- Grizzly (Track) drives one level down');
    await caption(page, 'drive-fraction-target, AC-16: Grizzly drives one level down\ncell steps into lower ground take TrackedDownhill');
    const hillLeg = await driveLeg(page, 'MTNK', 'line', 0, LINE_LENGTH - 1, null, LEG_TIMEOUT_TICKS);
    if (hillLeg.error) throw new Error(`drive-fraction-target: ${hillLeg.error}`);
    const hill = measureLeg(hillLeg);
    const downhill = hillLeg.general.trackedDownhill;
    // The targets of the cell steps into lower ground: the land percent of
    // each descent cell and of the first low cell, times TrackedDownhill.
    const downhillTargets = new Set(line.lands.slice(3, 4 + line.descent).map((land) => Math.min(Math.fround(land), 1) * downhill));
    // SetSpeedPercentage (0x4D3710) clamps the fraction to 1.0: a target of
    // 1.2 on 100 % land gives full speed. Only the targets below 1.0 show the
    // slope in the movement.
    const slowDownhill = [...downhillTargets].filter((target) => target < 1);
    const downhillModel = slowDownhill.map((target) => leptonsPerTick(target, hillLeg.maxSpeed)).join('/');
    const flatModel = leptonsPerTick(1, hillLeg.maxSpeed);
    const onDownhill = hill.judged.filter((step) => slowDownhill.includes(step.fraction));
    const onFlat = hill.judged.filter((step) => step.fraction === 1);
    const fractionMax = Math.max(...hill.moving.map((step) => step.fraction ?? 0));
    log(`  MTNK maxSpeed ${round(hillLeg.maxSpeed)}, TrackedDownhill ${downhill}; moved per tick: ${hill.moving.map((step) => round(step.moved)).join(' ')}`);
    log(`  targets per tick: ${hill.moving.map((step) => round(step.target)).join(' ')}`);
    await caption(page, 'drive-fraction-target: done');

    table('  legs (one step = one sim tick)', [
        { leg: 'AC-15 APOC ore', maxSpeed: round(oreLeg.maxSpeed), cruise: round(Math.max(...ore.judged.map((s) => s.moved))),
            cruiseModel: oreCruiseModel, slowTicks: oreSlow.length, slowMin: round(oreSlowMin), floorModel: oreFloor,
            totalTicks: ore.totalTicks, totalSeconds: seconds(ore.totalTicks) },
        { leg: 'AC-17 MTNK stop', maxSpeed: round(stopLeg.maxSpeed), cruise: round(Math.max(...beforeStop.map((s) => s.moved))),
            cruiseModel: stopCruise, slowTicks: afterStop.length, slowMin: round(Math.min(...afterStop.map((s) => s.moved))),
            floorModel: stopFloor, totalTicks: stop.totalTicks, totalSeconds: seconds(stop.totalTicks) },
        { leg: 'AC-16 MTNK downhill', maxSpeed: round(hillLeg.maxSpeed), cruise: flatModel, cruiseModel: flatModel,
            slowTicks: onDownhill.length, slowMin: onDownhill.length ? round(Math.max(...onDownhill.map((s) => s.moved))) : null,
            floorModel: downhillModel, totalTicks: hill.totalTicks, totalSeconds: seconds(hill.totalTicks) },
    ], ['leg', 'maxSpeed', 'cruise', 'cruiseModel', 'slowTicks', 'slowMin', 'floorModel', 'totalTicks', 'totalSeconds']);

    section('expectations');
    for (const [ac, label, leg, measured, cells] of [
        ['AC-15', 'Apocalypse', oreLeg, ore, ORE_LEG.to - ORE_LEG.from],
        ['AC-16', 'Grizzly (downhill)', hillLeg, hill, LINE_LENGTH - 1],
    ]) {
        expect(leg.idleTick !== null, `${ac}: the ${label} went idle`, { ticks: measured.totalTicks });
        expect(Math.abs(measured.travelled - cells * 256) <= 1, `${ac}: the ${label} travelled ${cells * 256} leptons`,
            { travelled: measured.travelled });
        expect(measured.moving.filter((step) => step.moved === 0).length === 0, `${ac}: the ${label} never stood still on the way`, {});
        expect(leg.intruders.length === 0, `${ac}: nothing else stood on or beside the ${label}'s path`, { intruders: leg.intruders });
        expect(leg.health === 1, `${ac}: the ${label} is at full health`, { health: leg.health });
    }
    expect(stopLeg.idleTick !== null && stopLeg.intruders.length === 0 && stopLeg.health === 1,
        'AC-17: the Grizzly went idle, at full health, with nothing on or beside its path',
        { ticks: stop.totalTicks, intruders: stopLeg.intruders, health: stopLeg.health });

    // AC-15
    expect(oreLeg.rules.accelerates === true && oreLeg.rules.speedType === SPEED_TRACK && oreLeg.land === Math.fround(0.7),
        'AC-15: the live rules give APOC Accelerates=yes, SpeedType Track, and ore Track=70 %',
        { rules: oreLeg.rules, land: oreLeg.land });
    expect(oreFar.some((step) => step.target === oreTarget)
        && oreFar.filter((step) => Math.abs(step.moved - oreCruiseModel) < 1e-6).length >= 20,
    'AC-15: on ore the Apocalypse cruised at trunc(0.7f x trunc(maxSpeed)) for at least 20 ticks',
    { cruiseModel: oreCruiseModel, atCruise: oreFar.filter((step) => Math.abs(step.moved - oreCruiseModel) < 1e-6).length });
    expect(oreSlow.length >= 40, 'AC-15: the Apocalypse spent at least 40 ticks inside SlowdownDistance',
        { slowTicks: oreSlow.length, seconds: seconds(oreSlow.length) });
    expect(oreSlowMin !== null && Math.abs(oreSlowMin - oreFloor) < 1e-6,
        `AC-15: inside SlowdownDistance the movement per tick bottomed out at trunc(0.3f x trunc(maxSpeed)) = ${oreFloor}`,
        { slowMin: oreSlowMin, floorModel: oreFloor, oldModel: Math.floor(Math.floor(0.3 * oreLeg.maxSpeed) * oreLeg.land) });
    expect(oreTail.length === 5 && oreTail.every((moved) => Math.abs(moved - oreFloor) < 1e-6),
        'AC-15: the last five ticks before the stop moved trunc(0.3f x trunc(maxSpeed))', { tail: oreTail, floorModel: oreFloor });
    expect(Math.min(...oreSlow.map((step) => step.fraction)) === FLOOR,
        'AC-15: the lowest speed fraction inside SlowdownDistance is the float 0.3, below the ore target',
        { fractionMin: Math.min(...oreSlow.map((step) => step.fraction)), floor: FLOOR, oreTarget });

    // AC-17
    expect(stopLeg.rules.accelerates === false, 'AC-17: the live rules give MTNK Accelerates=no', stopLeg.rules);
    expect(capped !== -1 && stop.moving[capped].tick - stopLeg.stopTick <= 2,
        'AC-17: the target took the 0.3f cap within 2 ticks of the Stop order',
        { stopTick: stopLeg.stopTick, cappedTick: capped === -1 ? null : stop.moving[capped].tick });
    expect(beforeStop.length >= 5 && beforeStop.every((step) => Math.abs(step.moved - stopCruise) < 1e-6),
        `AC-17: before the Stop order the Grizzly moved trunc(maxSpeed) = ${stopCruise} a tick`,
        { before: beforeStop.map((step) => round(step.moved)) });
    expect(afterStop.length >= 3 && afterStop.slice(0, -1).every((step) => Math.abs(step.moved - stopFloor) < 1e-6)
        && afterStop[afterStop.length - 1].moved <= stopFloor + 1e-6,
    `AC-17: from the cap to the stand the Grizzly moved trunc(0.3f x trunc(maxSpeed)) = ${stopFloor} a tick`,
    { after: afterStop.map((step) => round(step.moved)), floorModel: stopFloor });
    // The arrival tick is left out: the idle unit has dropped its locomotor by then.
    expect(afterStop.length >= 3 && afterStop.slice(0, -1).every((step) => step.fraction === FLOOR && step.target === FLOOR),
        'AC-17: the fraction and the target stayed at the float 0.3 until the stand',
        { fractions: [...new Set(afterStop.slice(0, -1).map((step) => step.fraction))] });

    // AC-16
    expect(downhill === Math.fround(1.2), 'AC-16: the live rules carry stock TrackedDownhill=1.2 (as float32)', hillLeg.general);
    expect(hillLeg.rules.accelerates === false && hillLeg.rules.speedType === SPEED_TRACK,
        'AC-16: the live rules give MTNK Accelerates=no and SpeedType Track', hillLeg.rules);
    expect(hill.moving.some((step) => downhillTargets.has(step.target)),
        'AC-16: a cell step into lower ground set the target to land x TrackedDownhill',
        { targets: [...new Set(hill.moving.map((step) => step.target))] });
    expect(slowDownhill.length > 0,
        'AC-16: a cell step into lower ground enters land below 100 %, where the slope shows',
        { lands: line.lands, targets: [...downhillTargets] });
    expect(fractionMax <= 1,
        'AC-16: the speed fraction never exceeded 1.0 (SetSpeedPercentage clamps a downhill target of 1.2)',
        { fractionMax, targets: [...downhillTargets] });
    expect(onDownhill.length >= 5
        && onDownhill.every((step) => Math.abs(step.moved - leptonsPerTick(step.fraction, hillLeg.maxSpeed)) < 1e-6
            && step.moved > leptonsPerTick(step.fraction / downhill, hillLeg.maxSpeed)),
    `AC-16: on the cell step into lower ground below 100 % the Grizzly moved trunc(land x TrackedDownhill x trunc(maxSpeed)) = ${downhillModel} a tick, faster than on level ground of that land`,
    { ticks: onDownhill.length, moved: [...new Set(onDownhill.map((step) => round(step.moved)))], downhillModel,
        targets: [...downhillTargets] });
    const offFraction = hill.judged.filter((step) => Math.abs(step.moved - leptonsPerTick(step.fraction, hillLeg.maxSpeed)) > 1e-6);
    expect(offFraction.length === 0,
        'AC-16: every tick of the line moved trunc(fraction x trunc(maxSpeed)), with no land factor after the fraction',
        { off: offFraction.slice(0, 6).map((step) => ({ tick: step.tick, moved: round(step.moved), fraction: step.fraction })) });
    expect(onFlat.length === 0 || onFlat.every((step) => Math.abs(step.moved - flatModel) < 1e-6),
        `AC-16: at the fraction 1 (level ground, or a downhill target clamped to 1.0) the Grizzly moved trunc(maxSpeed) = ${flatModel} a tick`,
        { ticks: onFlat.length, moved: [...new Set(onFlat.map((step) => round(step.moved)))] });
    log(`  AC-15 APOC: ore cruise ${oreCruiseModel} leptons/tick, ${oreSlow.length} ticks (${seconds(oreSlow.length)} s) inside 500 leptons, `
        + `bottom ${oreSlowMin} leptons/tick, whole move ${ore.totalTicks} ticks (${seconds(ore.totalTicks)} s)`);
    log(`  AC-17 MTNK: ${stopCruise} -> ${stopFloor} leptons/tick, ${afterStop.length} ticks (${seconds(afterStop.length)} s) from the cap to the stand`);
    log(`  AC-16 MTNK: ${flatModel} at the fraction 1, ${downhillModel} on ${onDownhill.length} ticks (${seconds(onDownhill.length)} s) into lower ground below 100 %, `
        + `${leptonsPerTick(Math.min(...slowDownhill) / downhill, hillLeg.maxSpeed)} on level ground of that land; fraction max ${fractionMax}`);
}
