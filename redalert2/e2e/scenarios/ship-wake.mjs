// Ship wake: one Wake anim per 8 game ticks for a Destroyer, none for a
// surfaced Typhoon Attack Sub
// (yr-naval-ship-locomotor AC-6, AC-7; spec locomotors SPEC-LOCO-27).
//
// Retail ShipLocomotionClass::Process 0x69FC10 (decompile c:557590-557605)
// spawns one [AudioVisual] Wake anim (Rules+0x94, Wake=WAKE1) while the
// locomotor Is_Moving, on each game frame with CurrentFrame % 8 == 0, over a
// Water cell, unless the unit is on a bridge or its type has Underwater=yes
// (TechnoTypeClass+0xD69). So at speed 6 (60 ticks/s):
//
//   a DEST (Underwater=no) sailing 6 cells spawns 10 Wake anims per 80 moving
//   ticks; the window edges allow 9 to 11                              (AC-6);
//   a SUB (Underwater=yes) sailing 6 cells SURFACED spawns none, and no
//   trailer emitter either                                             (AC-7).
//
// Before 5.3c the port drew both with the Hover trailer emitter (a particle
// stream at the art SpawnDelay, wall-clock timed) and gated only on
// isSubmerged, so the surfaced SUB had a wake. The red run is that old gate.
//
// The scene: two parallel water lanes three rows apart, near the MCV, every
// cell free, floatable and bridgeless. The DEST sails its lane first while
// the SUB waits; then the SUB sails its lane. The SUB's submerge cooldown is
// pushed out so it stays surfaced (SubmergibleTrait would dive it after
// CloakDelay=.02 min, 18 ticks). Both lanes are revealed and framed before the
// action.
//
// Evidence, all in the page:
//   - game.update is wrapped; after every tick the recorder logs, per actor,
//     moveTrait.isMoving(), whether its tile is open water (zone Water and
//     landType Water), onBridge and isSubmerged, keyed by the completed tick
//     (game.currentTick - 1);
//   - renderableManager.createTransientAnim is wrapped: every anim named
//     rules.audioVisual.wake is logged with game.currentTick and the world
//     position it is placed at, attributed to the nearest actor;
//   - renderableManager.addEffect is wrapped: a trailer emitter (the old
//     Hover-style wake) is logged the same way, so the old gate shows up.
// "Moving ticks" are the ticks the plugin's own gate calls moving on open
// water. A wake for completed tick t is seen at the first render after it.
//
// The map: `bayopigs.map` unless E2E_MAP says otherwise.
import {
    ObjectType, LandType, OrderType, spawnCast, revealCast, frameCast,
    markAction, caption, orderUnitsAtTile,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Ship wake: a DEST spawns one Wake anim per 8 ticks (9-11 per 80 moving ticks), a surfaced SUB none';
export const map = 'bayopigs.map';

const TICKS_PER_SECOND = 60;
const LANE = 6;          // cells each actor sails
const LANE_GAP = 3;      // rows between the two lanes
const WAKE_WINDOW = 80;  // ticks the AC-6 rate is quoted over
const ZONE_WATER = 2;    // ZoneType.Water

const seconds = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;

/**
 * Two lanes of LANE+1 cells on rows ry and ry+LANE_GAP, every cell open water,
 * free, floatable for the DEST's SpeedType and with no bridge over it,
 * nearest the MCV.
 */
const findLanes = (page) => page.evaluate(([cells, gap, WATER, VEHICLE]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) return { error: 'local player owns no spawned unit to anchor on' };
    const floatType = game.rules.getObject('DEST', VEHICLE).speedType;
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const at = (rx, ry) => map.tiles.getByMapCoords(rx, ry);
    const ok = (tile) => !!tile && map.mapBounds.isWithinBounds(tile)
        && tile.landType === WATER
        && !map.tileOccupation.getObjectsOnTile(tile).length
        && !map.tileOccupation.getBridgeOnTile(tile)
        && map.terrain.getPassableSpeed(tile, floatType, false, false) > 0;
    const laneOk = (rx, ry) => {
        for (let d = 0; d <= cells; d++) if (!ok(at(rx + d, ry))) return false;
        return true;
    };
    const mapName = game.gameOpts?.mapName ?? '?';
    const waters = map.tiles.getAll()
        .filter((tile) => tile.landType === WATER && map.mapBounds.isWithinBounds(tile))
        .sort((a, b) => cheb(a, anchor.tile) - cheb(b, anchor.tile));
    if (!waters.length) return { error: 'the map has no water', map: mapName };
    for (const w of waters) {
        // The row between the lanes must be water too, so neither path cuts a corner over land.
        if (laneOk(w.rx, w.ry) && laneOk(w.rx, w.ry + gap) && laneOk(w.rx, w.ry + 1) && laneOk(w.rx, w.ry + 2)) {
            return {
                map: mapName,
                mcv: { rx: anchor.tile.rx, ry: anchor.tile.ry },
                dest: { from: { rx: w.rx, ry: w.ry }, to: { rx: w.rx + cells, ry: w.ry } },
                sub: { from: { rx: w.rx, ry: w.ry + gap }, to: { rx: w.rx + cells, ry: w.ry + gap } },
                fromMcv: cheb(w, anchor.tile),
            };
        }
    }
    return { error: `no two free bridgeless water lanes of ${cells + 1} cells ${gap} rows apart`, map: mapName };
}, [LANE, LANE_GAP, LandType.Water, ObjectType.Vehicle]);

/**
 * Wrap game.update, renderableManager.createTransientAnim and
 * renderableManager.addEffect. Page-side only: nothing in the engine is
 * changed for the probe.
 */
const installRecorder = (page) => page.evaluate(([ZONE_W, WATER]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const rm = debug.renderableManager;
    const wakeName = game.rules.audioVisual.wake;
    const rec = window.__wakeRec = { wakeName, ticks: [], wakes: [], trailers: [] };
    const actors = () => ['dest', 'sub'].map((key) => [key, window.__e2eCast?.[key]]).filter(([, u]) => u);
    const stateOf = (unit) => ({
        moving: !!unit.moveTrait.isMoving(),
        water: unit.zone === ZONE_W && unit.tile.landType === WATER,
        onBridge: !!unit.onBridge,
        submerged: !!unit.submergibleTrait?.isSubmerged(),
        rx: unit.tile.rx,
        ry: unit.tile.ry,
    });
    const nearest = (pos) => {
        let best = null;
        let bestD = Infinity;
        for (const [key, unit] of actors()) {
            const p = unit.position.worldPosition;
            const d = Math.hypot(p.x - pos.x, p.z - pos.z);
            if (d < bestD) { bestD = d; best = key; }
        }
        // A world tile is 256 units (Coords.LEPTONS_PER_TILE); the lanes are 3 tiles
        // apart, so anything farther than 2 tiles from both actors is someone else's.
        return { who: bestD <= 512 ? best : 'other', dist: Math.round(bestD) };
    };
    const update = game.update.bind(game);
    game.update = () => {
        update();
        const row = { tick: game.currentTick - 1 };
        for (const [key, unit] of actors()) row[key] = stateOf(unit);
        rec.ticks.push(row);
    };
    const createTransientAnim = rm.createTransientAnim.bind(rm);
    rm.createTransientAnim = (name, callback) => createTransientAnim(name, (anim) => {
        if (name === wakeName) {
            const setPosition = anim.setPosition.bind(anim);
            anim.setPosition = (p) => {
                rec.wakes.push({ seenAt: game.currentTick, ...nearest(p) });
                return setPosition(p);
            };
        }
        callback?.(anim);
    });
    const addEffect = rm.addEffect.bind(rm);
    rm.addEffect = (effect) => {
        if (effect?.constructor?.name === 'TrailerSmokeFx' || effect?.spawnDelayFrames !== undefined) {
            rec.trailers.push({ seenAt: game.currentTick, ...(effect.pos ? nearest(effect.pos) : { who: null }) });
        }
        return addEffect(effect);
    };
    return wakeName;
}, [ZONE_WATER, LandType.Water]);

const recorder = (page) => page.evaluate(() => {
    const rec = window.__wakeRec;
    return { ticks: rec.ticks.slice(), wakes: rec.wakes.slice(), trailers: rec.trailers.slice(), tick: window.__ra2debug.game.currentTick };
});

/** Wait until `who` has moved and then stood still for 30 ticks, or `maxMs` passes. */
async function sailed(page, who, startTick, maxMs) {
    const start = Date.now();
    for (;;) {
        const rec = await recorder(page);
        const mine = rec.ticks.filter((row) => row.tick >= startTick && row[who]);
        const firstMove = mine.findIndex((row) => row[who].moving);
        const tail = mine.slice(-30);
        if (firstMove >= 0 && tail.length === 30 && tail.every((row) => !row[who].moving)) return rec;
        if (Date.now() - start > maxMs) return rec;
        await page.waitForTimeout(200);
    }
}

/** The ticks of the phase on which `who` moved over open water, off any bridge. */
const movingTicks = (rows, who) => rows.filter((row) => row[who]?.moving && row[who].water && !row[who].onBridge);

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // ---------------------------------------------------------- the water
    section('the water');
    const lanes = await findLanes(page);
    log(`  lanes ${JSON.stringify(lanes)}`);
    expect(!lanes.error, `map "${lanes.map}" has two free bridgeless water lanes`, lanes);
    if (lanes.error) return;

    const cast = await spawnCast(page, {
        dest: ['DEST', ObjectType.Vehicle, 0, 0, 'local'],
        sub: ['SUB', ObjectType.Vehicle, lanes.sub.from.rx - lanes.dest.from.rx, lanes.sub.from.ry - lanes.dest.from.ry, 'local'],
    }, { anchor: lanes.dest.from });
    log(`  cast ${JSON.stringify(cast)}`);
    // Keep the SUB surfaced for the whole run.
    const surfaced = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        const sub = window.__e2eCast.sub;
        sub.submergibleTrait.emerge(sub, game);
        sub.submergibleTrait.setCooldown(1e9);
        return !sub.submergibleTrait.isSubmerged();
    });
    expect(cast.dest[2] === lanes.dest.from.rx && cast.dest[3] === lanes.dest.from.ry
        && cast.sub[2] === lanes.sub.from.rx && cast.sub[3] === lanes.sub.from.ry,
    'both actors stand on the start cells of their lanes', { cast, lanes });
    expect(surfaced, 'the SUB is surfaced before it sails', { surfaced });

    const extraTiles = [lanes.dest.from, lanes.dest.to, lanes.sub.from, lanes.sub.to];
    const revealed = await revealCast(page, null, { extraTiles });
    const framed = await frameCast(page, null, { extraTiles });
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'both actors and both lanes are out of the shroud', revealed);
    expect(framed.visible, 'both actors and both lanes are on screen', framed);

    const wakeName = await installRecorder(page);
    log(`  [AudioVisual] Wake = ${wakeName}`);
    await markAction(page, {
        caption: 'ship-wake: a Destroyer (Underwater=no) sails 6 cells --\none Wake anim every 8 game ticks while it moves (AC-6)',
    });

    // ------------------------------------------------------------- AC-6: DEST
    const destStart = (await recorder(page)).tick;
    await orderUnitsAtTile(page, [cast.dest[0]], OrderType.Move, lanes.dest.to);
    let rec = await sailed(page, 'dest', destStart, 20000);
    const destEnd = rec.tick;

    // ------------------------------------------------------------- AC-7: SUB
    await caption(page, 'ship-wake: a surfaced Typhoon Attack Sub (Underwater=yes) sails 6 cells --\nno wake at all (AC-7)');
    const subStart = rec.tick;
    await orderUnitsAtTile(page, [cast.sub[0]], OrderType.Move, lanes.sub.to);
    rec = await sailed(page, 'sub', subStart, 25000);
    const subEnd = rec.tick;

    const inPhase = (list, from, to) => list.filter((e) => e.seenAt >= from && e.seenAt <= to);
    const destRows = rec.ticks.filter((row) => row.tick >= destStart && row.tick < destEnd);
    const subRows = rec.ticks.filter((row) => row.tick >= subStart && row.tick < subEnd);
    const destMoving = movingTicks(destRows, 'dest');
    const subMoving = movingTicks(subRows, 'sub');
    const destWakes = inPhase(rec.wakes, destStart, destEnd).filter((w) => w.who === 'dest');
    const subWakes = inPhase(rec.wakes, subStart, subEnd).filter((w) => w.who === 'sub');
    const destTrailers = rec.trailers.filter((t) => t.who === 'dest');
    const subTrailers = rec.trailers.filter((t) => t.who === 'sub');

    const destRate = destMoving.length ? destWakes.length * WAKE_WINDOW / destMoving.length : null;
    const destSpan = destMoving.length ? destMoving[destMoving.length - 1].tick - destMoving[0].tick + 1 : 0;
    log(`  DEST: ${destMoving.length} moving ticks (${seconds(destMoving.length)}), ticks ${destMoving[0]?.tick}..${destMoving[destMoving.length - 1]?.tick} (span ${destSpan}),`
        + ` ${destWakes.length} Wake anims, ${destTrailers.length} trailer emitters`
        + ` -> ${destRate === null ? '-' : destRate.toFixed(2)} per ${WAKE_WINDOW} moving ticks (${seconds(WAKE_WINDOW)})`);
    log(`  SUB:  ${subMoving.length} moving ticks (${seconds(subMoving.length)}), ${subWakes.length} Wake anims, ${subTrailers.length} trailer emitters,`
        + ` submerged on ${subRows.filter((row) => row.sub?.submerged).length} of its ${subRows.length} phase ticks`);
    table('  Wake anims (seenAt = game.currentTick at the render that spawned it)',
        // owedTick: the latest tick t % 8 == 0 completed by that render, the tick the anim stands for.
        rec.wakes.map((w) => ({ seenAt: w.seenAt, owedTick: Math.floor((w.seenAt - 1) / 8) * 8, lag: (w.seenAt - 1) % 8, who: w.who, dist: w.dist })),
        ['seenAt', 'owedTick', 'lag', 'who', 'dist']);
    if (rec.trailers.length) table('  trailer emitters', rec.trailers, ['seenAt', 'who', 'dist']);

    section('AC-6 - the DEST spawns 9 to 11 Wake anims per 80 moving ticks');
    expect(destMoving.length >= WAKE_WINDOW,
        `the DEST moved over open water for at least ${WAKE_WINDOW} ticks (measured ${destMoving.length} ticks, ${seconds(destMoving.length)})`,
        { moving: destMoving.length, destStart, destEnd });
    expect(destRate !== null && destRate >= 9 && destRate <= 11,
        `9 to 11 Wake anims per ${WAKE_WINDOW} moving ticks (measured ${destWakes.length} in ${destMoving.length} ticks = ${destRate === null ? '-' : destRate.toFixed(2)})`,
        { wakes: destWakes.length, moving: destMoving.length, rate: destRate });
    expect(destTrailers.length === 0, 'no trailer emitter for the DEST', { trailers: destTrailers });

    section('AC-7 - the surfaced SUB spawns no wake');
    expect(subMoving.length >= 40,
        `the SUB moved over open water (measured ${subMoving.length} ticks, ${seconds(subMoving.length)})`,
        { moving: subMoving.length, subStart, subEnd });
    expect(subRows.length > 0 && subRows.every((row) => !row.sub?.submerged),
        'the SUB stayed surfaced on every tick of its phase', { submerged: subRows.filter((row) => row.sub?.submerged).length });
    expect(subWakes.length === 0, `no Wake anim for the SUB (measured ${subWakes.length})`, { wakes: subWakes });
    expect(subTrailers.length === 0, `no trailer emitter for the SUB (measured ${subTrailers.length})`, { trailers: subTrailers });

    await caption(page, `Done: DEST ${destWakes.length} Wake anims in ${destMoving.length} moving ticks (AC-6),\nsurfaced SUB ${subWakes.length} (AC-7)`);
    await page.waitForTimeout(1500);
}
