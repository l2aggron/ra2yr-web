// Land speed on ore, measured live -- task yr-terrain-speed-clamp, AC-9 and
// AC-10. Atomic: one corridor, one fixed view, two units, two legs each.
//
// Retail: RulesClass::LoadSpeedTypes (gamemd.exe 0x674000) reads every
// [<Land>] <SpeedType>= percent, capped at 1.0. Only the Drive (0x4B2630) and
// Ship (0x6A1C80) locomotors scale speed by it. Walk (0x75AEC0) calls
// SetSpeedPercentage(1.0) and never reads the table, so infantry crosses ore
// at full speed although stock [Tiberium] says Foot=90%.
//
// Stage: a straight, flat, empty row of Clear cells near the start. Cells
// 0..7 get an ore overlay (TIB01), cells 10..17 stay Clear. Each unit drives
// two legs: cell 0 -> 7 on ore, then cell 10 -> 17 on clear ground. A leg is
// timed in sim ticks from the moment the unit enters cell 1 to the moment it
// enters cell 7 (or 11 -> 17): six cell boundaries at cruise, with the turn
// and the start/stop ramps outside the window. Every tile change is recorded
// with its land type; a leg that touches another land type, or leaves the
// row, fails the run instead of producing a number.
//
// AC-9  -- a GI (E1, Walk): the two legs differ by at most 5%.
// AC-10 -- a Grizzly (MTNK, Drive, SpeedType Track): the ore leg takes
//          1.3-1.6 x the clear leg (stock [Tiberium] Track=70%).
import { OrderType, caption, frameCast, markAction, revealCast, LandType } from '../lib/game.mjs';

export const description =
    'Land speed on ore: a GI walks ore as fast as clear ground (Walk ignores [Tiberium] Foot=90%), '
    + 'a Grizzly is slowed by [Tiberium] Track=70%';

const ORE = { from: 0, to: 7 };
const CLEAR = { from: 10, to: 17 };
const ROW_LENGTH = CLEAR.to + 1;
const LEG_CELLS = 6;
const LEG_TIMEOUT_TICKS = 900;
const GI_TOLERANCE = 0.05;
const GRIZZLY_RATIO = { min: 1.3, max: 1.6 };

const UNITS = [
    { key: 'gi', name: 'E1', ac: 'AC-9', what: 'GI (Walk)' },
    { key: 'grizzly', name: 'MTNK', ac: 'AC-10', what: 'Grizzly (Drive, Track)' },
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
        // below free of objects, so nobody brushes the actors.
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

    window.__tso = {
        game, me, row,
        tile: (k) => tileAt(row.rx + k, row.ry),
        spawnOre(from, to) {
            const id = game.rules.getOverlayId('TIB01');
            for (let k = from; k <= to; k++) {
                const overlay = game.createObject(4 /* ObjectType.Overlay */, 'TIB01');
                overlay.overlayId = id;
                overlay.value = 0;
                game.spawnObject(overlay, window.__tso.tile(k));
            }
        },
        lands(from, to) {
            const out = [];
            for (let k = from; k <= to; k++) out.push(window.__tso.tile(k).landType);
            return out;
        },
        /** Objects other than overlays and `except` standing on the row or beside it. */
        intruders(except) {
            const seen = [];
            for (let k = -1; k <= length; k++) {
                for (const dy of [-1, 0, 1]) {
                    const tile = tileAt(row.rx + k, row.ry + dy);
                    for (const obj of game.map.tileOccupation.getObjectsOnTile(tile)) {
                        if (!obj.isOverlay?.() && obj !== except) seen.push(`${obj.name}#${obj.id}@${tile.rx},${tile.ry}`);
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
 * One leg: spawn `name` on cell `from`, order a Move to cell `to`, record every
 * tile change with its tick and land type until it stands on `to` and idles.
 */
const driveLeg = (page, name, from, to, timeoutTicks) => page.evaluate(async ([typeName, a, b, limit, moveOrder]) => {
    const api = window.__tso;
    const game = api.game;
    const rules = game.rules.vehicleRules.get(typeName) ?? game.rules.infantryRules.get(typeName);
    if (!rules) return { error: 'no rules for ' + typeName };
    const unit = game.createUnitForPlayer(rules, api.me);
    game.spawnObject(unit, api.tile(a));
    window.__e2eCast = { game, actor: unit };
    const changes = [{ tick: game.currentTick, rx: unit.tile.rx, ry: unit.tile.ry, land: unit.tile.landType }];
    const moveTrait = unit.moveTrait;
    const original = moveTrait.handleTileChange.bind(moveTrait);
    moveTrait.handleTileChange = (...args) => {
        const result = original(...args);
        changes.push({ tick: game.currentTick, rx: unit.tile.rx, ry: unit.tile.ry, land: unit.tile.landType });
        return result;
    };
    const intrudersAtStart = api.intruders(unit);
    const destination = api.tile(b);
    const t0 = game.currentTick;
    window.__ra2debug.actionsApi.orderUnits([unit.id], moveOrder, destination.rx, destination.ry);
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let arrivedTick = null;
    const intrudersMidLeg = new Set();
    while (game.currentTick - t0 < limit) {
        await sleep(30);
        // A unit that crosses or blocks the row mid-leg would skew the timing.
        for (const seen of api.intruders(unit)) intrudersMidLeg.add(seen);
        const idle = !(unit.unitOrderTrait?.getTasks?.().length);
        if (unit.tile === destination && idle) {
            arrivedTick = game.currentTick;
            break;
        }
    }
    const intrudersAtEnd = api.intruders(unit);
    const out = {
        orderTick: t0, arrivedTick, changes, intrudersAtStart, intrudersAtEnd, intrudersMidLeg: [...intrudersMidLeg],
        baseSpeed: unit.moveTrait.baseSpeed, speedType: unit.rules.speedType,
        landsAfter: api.lands(a, b),
    };
    moveTrait.handleTileChange = original;
    try {
        game.unspawnObject(unit);
        unit.dispose();
    } catch (error) {
        console.log('[e2e] terrain-speed-ore: despawn failed', error.message);
    }
    window.__e2eCast = { game };
    return out;
}, [name, from, to, timeoutTicks, OrderType.Move]);

/** Reduce a leg's tile-change log to the timed window and the validity facts. */
function measureLeg(leg, row, from, to, land) {
    const offsets = leg.changes.map((change) => ({ ...change, k: change.rx - row.rx }));
    const offRow = offsets.filter((change) => change.ry !== row.ry || change.k < from || change.k > to);
    const wrongLand = offsets.filter((change) => change.land !== land);
    const wrongLandAfter = leg.landsAfter.filter((value) => value !== land).length;
    const enter = (k) => offsets.find((change) => change.k === k && change.ry === row.ry)?.tick ?? null;
    const t1 = enter(from + 1);
    const t7 = enter(from + 1 + LEG_CELLS);
    const cellsSeen = [...new Set(offsets.map((change) => change.k))].sort((x, y) => x - y);
    return {
        ticks: t1 !== null && t7 !== null ? t7 - t1 : null,
        totalTicks: leg.arrivedTick !== null ? leg.arrivedTick - leg.orderTick : null,
        cellsSeen, offRow, wrongLand, wrongLandAfter,
        intruders: [...leg.intrudersAtStart, ...leg.intrudersMidLeg, ...leg.intrudersAtEnd],
        baseSpeed: leg.baseSpeed,
    };
}

export async function run({ page, expect, table, section, log }) {
    // game.speed holds the tick multiplier (x4 at lobby speed 6), not the lobby value.
    const ticksPerSecond = await page.evaluate(() => window.__ra2debug.game.speed.value * 15);
    log(`  sim rate ${ticksPerSecond} ticks/s`);
    expect(ticksPerSecond === 60, 'the run is at game speed 6 (60 ticks/s)', { ticksPerSecond });
    const seconds = (ticks) => (ticks === null ? null : +(ticks / ticksPerSecond).toFixed(2));

    const stage = await installStage(page);
    if (stage.error) throw new Error(`terrain-speed-ore: ${stage.error}`);
    const { row } = stage;
    log(`  row at ${row.rx},${row.ry} (cells 0..${ROW_LENGTH - 1}, z ${stage.z}); start ${stage.start.rx},${stage.start.ry}`);

    await page.evaluate(([from, to]) => window.__tso.spawnOre(from, to), [ORE.from, ORE.to]);
    const lands = await page.evaluate(([n]) => window.__tso.lands(0, n - 1), [ROW_LENGTH]);
    log(`  land types along the row: ${lands.join(' ')}`);
    expect(lands.slice(ORE.from, ORE.to + 1).every((value) => value === LandType.Tiberium),
        `cells ${ORE.from}..${ORE.to} are ore (LandType.Tiberium ${LandType.Tiberium})`, { lands });
    expect(lands.slice(CLEAR.from, CLEAR.to + 1).every((value) => value === LandType.Clear),
        `cells ${CLEAR.from}..${CLEAR.to} are clear ground (LandType.Clear ${LandType.Clear})`, { lands });
    const stock = await page.evaluate(() => {
        const rules = window.__ra2debug.game.rules;
        const ini = rules.ini.getSection('Tiberium');
        const land = rules.getLandRules(9 /* LandType.Tiberium */);
        // SpeedType.Foot = 0, SpeedType.Track = 1
        return { foot: ini?.getString('Foot'), track: ini?.getString('Track'), footModifier: land.getSpeedModifier(0), trackModifier: land.getSpeedModifier(1) };
    });
    log(`  live rules [Tiberium] Foot=${stock.foot} Track=${stock.track}; getSpeedModifier Foot ${stock.footModifier}, Track ${stock.trackModifier}`);
    expect(stock.track === '70%', 'the live rules carry stock [Tiberium] Track=70%', stock);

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
    await markAction(page, { caption: 'terrain-speed-ore: land speed on ore vs clear ground\nspeed 6, cells 0-7 ore, cells 10-17 clear' });

    const rows = [];
    for (const unit of UNITS) {
        section(`${unit.ac} -- ${unit.what}`);
        const legs = {};
        for (const [label, span, land] of [['ore', ORE, LandType.Tiberium], ['clear', CLEAR, LandType.Clear]]) {
            await caption(page, `terrain-speed-ore, ${unit.ac}: ${unit.what} on ${label}, cells ${span.from}-${span.to}\ntimed over ${LEG_CELLS} cells in sim ticks`);
            const leg = await driveLeg(page, unit.name, span.from, span.to, LEG_TIMEOUT_TICKS);
            if (leg.error) throw new Error(`terrain-speed-ore: ${leg.error}`);
            const measured = measureLeg(leg, row, span.from, span.to, land);
            legs[label] = measured;
            rows.push({
                unit: unit.key, leg: label, ticks: measured.ticks, seconds: seconds(measured.ticks),
                totalTicks: measured.totalTicks, baseSpeed: +measured.baseSpeed.toFixed(3),
                cells: measured.cellsSeen.join(','), wrongLand: measured.wrongLand.length + measured.wrongLandAfter,
                offRow: measured.offRow.length, intruders: measured.intruders.length,
            });
        }
        unit.legs = legs;
    }
    table('  legs (ticks from entering the 2nd cell to entering the 8th)', rows,
        ['unit', 'leg', 'ticks', 'seconds', 'totalTicks', 'baseSpeed', 'cells', 'wrongLand', 'offRow', 'intruders']);
    await caption(page, 'terrain-speed-ore: done');

    section('expectations');
    for (const unit of UNITS) {
        for (const [label, measured] of Object.entries(unit.legs)) {
            expect(measured.ticks !== null, `${unit.ac}: ${unit.key} ${label} leg crossed all ${LEG_CELLS} timed cells`,
                { cellsSeen: measured.cellsSeen, totalTicks: measured.totalTicks });
            expect(measured.wrongLand.length === 0 && measured.wrongLandAfter === 0,
                `${unit.ac}: ${unit.key} ${label} leg stayed on its land type the whole way`,
                { wrongLand: measured.wrongLand, wrongLandAfter: measured.wrongLandAfter });
            expect(measured.offRow.length === 0, `${unit.ac}: ${unit.key} ${label} leg stayed on the row`, { offRow: measured.offRow });
            expect(measured.intruders.length === 0, `${unit.ac}: nothing else stood on the row during the ${unit.key} ${label} leg`,
                { intruders: measured.intruders });
        }
    }
    const gi = UNITS[0].legs;
    const giDiff = gi.ore.ticks !== null && gi.clear.ticks ? Math.abs(gi.ore.ticks - gi.clear.ticks) / gi.clear.ticks : null;
    log(`  GI: ore ${gi.ore.ticks} ticks (${seconds(gi.ore.ticks)} s), clear ${gi.clear.ticks} ticks (${seconds(gi.clear.ticks)} s), `
        + `difference ${giDiff === null ? 'n/a' : (giDiff * 100).toFixed(1) + '%'} (limit ${GI_TOLERANCE * 100}%)`);
    expect(giDiff !== null && giDiff <= GI_TOLERANCE,
        `AC-9: the GI's ore and clear legs differ by at most ${GI_TOLERANCE * 100}%`,
        { ore: gi.ore.ticks, clear: gi.clear.ticks, difference: giDiff });
    const grizzly = UNITS[1].legs;
    const ratio = grizzly.ore.ticks !== null && grizzly.clear.ticks ? grizzly.ore.ticks / grizzly.clear.ticks : null;
    log(`  Grizzly: ore ${grizzly.ore.ticks} ticks (${seconds(grizzly.ore.ticks)} s), clear ${grizzly.clear.ticks} ticks `
        + `(${seconds(grizzly.clear.ticks)} s), ratio ${ratio === null ? 'n/a' : ratio.toFixed(3)} (window ${GRIZZLY_RATIO.min}-${GRIZZLY_RATIO.max})`);
    expect(ratio !== null && ratio >= GRIZZLY_RATIO.min && ratio <= GRIZZLY_RATIO.max,
        `AC-10: the Grizzly's ore leg takes ${GRIZZLY_RATIO.min}-${GRIZZLY_RATIO.max} x the clear leg`,
        { ore: grizzly.ore.ticks, clear: grizzly.clear.ticks, ratio });
}
