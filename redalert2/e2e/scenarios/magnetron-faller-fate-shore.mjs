// A Magnetron drop's fate follows the landing cell's terrain
// (yr-magnetron-faller-fate AC-1, AC-2, AC-5).
//
// Retail: a locomotor-dropped unit that comes down where its own SpeedType
// cannot stand is destroyed -- a Grizzly released over water sinks, a ship set
// down on land breaks -- and the kill is the Magnetron's (the landing is owned
// by TechnoClass::BeingManipulatedBy). Two arms on one shoreline:
//
//   arm 1  a hostile Grizzly is pulled across a water cell and the Magnetron is
//          Stopped while the tank hangs over it: the tank falls into the water
//          and dies (AC-1), and the Magnetron -- primed to 80 % of its threshold
//          -- is promoted by the kill (AC-5);
//   arm 2  a hostile Destroyer on the water is pulled all the way in: the pull
//          ends on a free land cell beside the Magnetron, and the ship is
//          destroyed on touchdown (AC-2).
//
// The map: `bayopigs.map` (Bay of Pigs) unless E2E_MAP says otherwise -- the
// run on 2026-09-05 booted the profile's remembered `xmp29u2.map`, which has no
// water at all. The shoreline itself is found in-page: two free, Track-passable
// land cells L1 (the Magnetron) and L2 (the tank) on one axis, Chebyshev
// distance d in [max(MinimumRange, 4), Range - 1] of the MagneticBeam (read
// from the rules), at least TWO CONSECUTIVE water cells strictly between them
// on that axis, every cell between them free, and L1's ring of neighbours dry
// (so the pull destination -- a Hover-passable ring-1 cell -- is land).
// Smallest d wins, nearest the MCV first. No such geometry fails the run with
// the map and the nearest water distance in the line, never a silent skip.
//
// Why two water cells: the pull does not follow the axis. `findPullDestination`
// picks a free Hover-passable cell in a ring around the lifter, so the straight
// line from the tank to it can run diagonally past a single water cell (Bay of
// Pigs, MCV 88,177: the tank crossed 81,168 beside the water at 80,169 and never
// read Water). Two cells side by side on the axis put a full cell of water
// under any line into the lifter's neighbourhood. And the crossing is watched
// from inside the page at ~15 ms, with the Stop issued in the same call, so a
// crossing that lasts a handful of ticks cannot fall between two bridge polls.
//
// Speed: the harness runs the game at speed 6 (E2E_GAME_SPEED); the table
// carries sim ticks next to wall seconds.
import {
    ObjectType, LandType, spawnCast, castAttack, castSelect, castRebind,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'A tank dropped over water and a ship dropped on land both die on touchdown; the drowned enemy tank promotes the Magnetron';
/** Bay of Pigs: a shoreline within reach of every start. E2E_MAP overrides. */
export const map = 'bayopigs.map';

const POLL_MS = 100;
/** Give up on a ship pull that never ends (arm 2 polls over the bridge). */
const HOLD_POLLS = 300;
/** Give up waiting for the touchdown. */
const FALL_POLLS = 60;
/** The beam's own MinimumRange or this, whichever is larger, is the shortest pull tried. */
const MIN_SPAN = 4;
/** How long the in-page watch waits for the tank to hang over water. */
const CROSSING_MS = 30_000;
/** Samples kept from the crossing watch, for the table and the failure line. */
const KEEP_SAMPLES = 10;

/**
 * Find the shoreline the scenario needs, in the page: returns the Magnetron's
 * land cell `l1`, the tank's land cell `l2` (same axis, `span` apart, water
 * between), the water cells `between` them, a water cell `d` for the Destroyer
 * inside the beam's range from `l1`, and the beam limits it was measured
 * against -- or `{ error, map, nearestWater }` when the map has no such place.
 */
const findShore = (page, minSpan) => page.evaluate(([shortest, WATER, VEHICLE]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const terrain = map.terrain;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) return { error: 'local player owns no spawned unit to anchor on' };
    const beam = game.rules.getObject('TELE', VEHICLE);
    const weapon = game.rules.getWeapon(beam.primary);
    const minRange = weapon.minimumRange;
    const maxRange = weapon.range;
    const trackType = game.rules.getObject('MTNK', VEHICLE).speedType;
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const at = (rx, ry) => map.tiles.getByMapCoords(rx, ry);
    const free = (tile) => !!tile && map.mapBounds.isWithinBounds(tile)
        && !map.tileOccupation.getObjectsOnTile(tile).length;
    const land = (tile) => free(tile) && tile.landType !== WATER
        && terrain.getPassableSpeed(tile, trackType, false, false) > 0;
    const water = (tile) => free(tile) && tile.landType === WATER;
    const dryRing = (tile) => {
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const cell = at(tile.rx + dx, tile.ry + dy);
                if (!cell || cell.landType === WATER) return false;
            }
        }
        return true;
    };
    const waters = map.tiles.getAll()
        .filter((tile) => tile.landType === WATER && map.mapBounds.isWithinBounds(tile))
        .sort((a, b) => cheb(a, anchor.tile) - cheb(b, anchor.tile));
    const mapName = game.gameOpts?.mapName ?? '?';
    if (!waters.length) return { error: 'the map has no water', map: mapName, nearestWater: null };
    const lo = Math.max(minRange, shortest);
    const hi = maxRange - 1;
    if (lo > hi) {
        return { error: `the beam's [${minRange}, ${maxRange}] leaves no span in [${lo}, ${hi}]`, map: mapName };
    }
    // Smallest span first, so the tank crosses the least land on its way to
    // the water; within a span, the water nearest the MCV first.
    for (let span = lo; span <= hi; span++) {
        for (const w of waters) {
            for (const [ax, ay] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
                // l1 sits `back` cells before w on the axis, l2 `span - back` after it,
                // so w is strictly between them.
                for (let back = 1; back < span; back++) {
                    const l1 = at(w.rx - ax * back, w.ry - ay * back);
                    const l2 = at(w.rx + ax * (span - back), w.ry + ay * (span - back));
                    if (!land(l1) || !land(l2) || !dryRing(l1)) continue;
                    // Every cell between the two must be free, so the straight
                    // pull is over nothing that is asserted on: water or bare land.
                    // And at least two of the water cells must be adjacent on the
                    // axis (see the header for why one is not enough).
                    const between = [];
                    let clear = true;
                    let run = 0;
                    let longestRun = 0;
                    for (let step = 1; step < span; step++) {
                        const cell = at(l1.rx + ax * step, l1.ry + ay * step);
                        if (!free(cell)) { clear = false; break; }
                        if (cell.landType === WATER) {
                            between.push({ rx: cell.rx, ry: cell.ry });
                            run++;
                            longestRun = Math.max(longestRun, run);
                        } else {
                            run = 0;
                        }
                    }
                    if (!clear || longestRun < 2) continue;
                    // The Destroyer's cell: water inside the beam's range from l1, nearest first.
                    const d = waters
                        .filter((tile) => water(tile) && cheb(tile, l1) >= minRange && cheb(tile, l1) <= maxRange)
                        .sort((a, b) => cheb(a, l1) - cheb(b, l1))[0];
                    if (!d) continue;
                    return {
                        map: mapName,
                        mcv: { rx: anchor.tile.rx, ry: anchor.tile.ry },
                        l1: { rx: l1.rx, ry: l1.ry },
                        l2: { rx: l2.rx, ry: l2.ry },
                        span,
                        between,
                        d: { rx: d.rx, ry: d.ry },
                        axis: [ax, ay],
                        beam: { name: weapon.name, minRange, maxRange },
                        distanceFromMcv: cheb(w, anchor.tile),
                    };
                }
            }
        }
    }
    return {
        error: `no two free Track-passable land cells on one axis, ${lo}..${hi} apart, with two consecutive water cells between and a dry ring around the near one`,
        map: mapName,
        nearestWater: cheb(waters[0], anchor.tile),
        beam: { minRange, maxRange },
    };
}, [minSpan, LandType.Water, ObjectType.Vehicle]);

/** Put the Magnetron at `share` of its promotion threshold; report xp and level. */
const primeLifter = (page, share) => page.evaluate((part) => {
    const { lifter } = window.__e2eCast;
    lifter.veteranTrait.setRelativeXP(part);
    return { xp: lifter.veteranTrait.xp, vet: lifter.veteranLevel, thresh: lifter.veteranTrait.promotionThresh };
}, share);

/** Technos on a tile, by id and name -- what the water cell holds after the drowning. */
const technosOn = (page, tile) => page.evaluate(([rx, ry]) => {
    const map = window.__ra2debug.game.map;
    const cell = map.tiles.getByMapCoords(rx, ry);
    return map.tileOccupation.getObjectsOnTile(cell)
        .filter((object) => object.isTechno?.())
        .map((object) => [object.id, object.name]);
}, [tile.rx, tile.ry]);

/**
 * Watch the pull from inside the page and Stop the Magnetron on the FIRST
 * sample that has the tank held over a water cell at elevation > 2 -- both the
 * watch and the Stop run in one evaluate, so no bridge round-trip sits between
 * seeing the crossing and ending it. Samples every ~15 ms (about one tick at
 * speed 6); returns the sample that fired, the last few before it, how many
 * were taken, and the cells the tank was seen over. `stopped` is null when
 * `maxMs` ran out.
 */
const pullUntilOverWater = (page, maxMs, keep) => page.evaluate(async ([budget, tail, WATER]) => {
    const { lifter, victim, game } = window.__e2eCast;
    const read = () => ({
        t: game.currentTick,
        held: !!victim.magnetizedTrait?.isActive(),
        elev: +victim.position.tileElevation.toFixed(3),
        land: victim.tile.landType,
        vic: [victim.tile.rx, victim.tile.ry],
        lift: [lifter.tile.rx, lifter.tile.ry],
        hp: victim.isDestroyed ? 0 : victim.healthTrait.getHitPoints(),
        dead: !victim.isSpawned || !!victim.isDestroyed,
        target: lifter.attackTrait?.currentTarget?.obj?.id ?? null,
    });
    const recent = [];
    const cells = new Set();
    let taken = 0;
    const started = performance.now();
    while (performance.now() - started < budget) {
        const state = read();
        taken++;
        cells.add(state.vic.join(','));
        recent.push(state);
        if (recent.length > tail) recent.shift();
        if (state.dead) break;
        if (state.held && state.land === WATER && state.elev > 2) {
            lifter.unitOrderTrait.cancelAllTasks();
            return { stopped: state, recent, taken, cells: [...cells] };
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
    }
    return { stopped: null, recent, taken, cells: [...cells] };
}, [maxMs, keep, LandType.Water]);

/** Wait for the hold to end, on the ground or in a destruction. */
async function waitForTouchdown(page) {
    for (let poll = 0; poll < FALL_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (!state.held && (state.elev === 0 || state.dead)) return state;
    }
    return null;
}

const ticksLine = (from, to, polls) =>
    `${to.t - from.t} ticks (~${((polls * POLL_MS) / 1000).toFixed(1)} s of wall clock)`;

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // ------------------------------------------------------------ the shore
    section('the shoreline');
    const shore = await findShore(page, MIN_SPAN);
    log(`  shore ${JSON.stringify(shore)}`);
    if (config.map || map) {
        // The runner already refused a lobby on another map; this is the sim's own word.
        const wanted = config.map ?? map;
        expect((shore.map ?? '').toLowerCase() === wanted.toLowerCase(),
            `the game runs the requested map ${wanted}`, { requested: wanted, loaded: shore.map });
    }
    expect(!shore.error,
        `map "${shore.map}" has a shoreline the scenario can stage on (land, water, land on one axis inside the beam's reach)`,
        shore.error ? { error: shore.error, map: shore.map, nearestWater: shore.nearestWater, beam: shore.beam } : shore);
    const [ax, ay] = shore.axis;

    // ------------------------------------------------- arm 1: tank over water
    // The cast is anchored on the Magnetron's own cell l1: the tank `span`
    // along the axis (on the far side of the water), the Destroyer parked on
    // its water cell for arm 2, so it is in the frame from the start.
    // The enemy pieces are frozen in the same call that spawns them: an
    // unfrozen Grizzly 4 tiles from a Magnetron fires within a tick or two, and
    // the Magnetron's retaliation (which CanPassiveAquire=no does not gate)
    // lifted the tank before the scenario had ordered anything (run of
    // 2026-09-05, MCV 88,177: held at the first read, dropped, lifted again).
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 0],
        victim: ['MTNK', ObjectType.Vehicle, ax * shore.span, ay * shore.span, 'enemy'],
        ship: ['DEST', ObjectType.Vehicle, shore.d.rx - shore.l1.rx, shore.d.ry - shore.l1.ry, 'enemy'],
    }, { anchor: shore.l1, freeze: ['victim', 'ship'] });
    log(`  cast ${JSON.stringify(cast)}`);
    log(`  geometry: lifter at ${shore.l1.rx},${shore.l1.ry}, tank ${shore.span} cells along [${ax},${ay}] at ${shore.l2.rx},${shore.l2.ry},`
        + ` water between at ${shore.between.map((c) => `${c.rx},${c.ry}`).join(' ')}, ship at ${shore.d.rx},${shore.d.ry}`);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);
    await markAction(page, {
        caption: 'Magnetron faller fate: the shoreline\nAC-1 AC-2 AC-5: a tank over water, a ship on land',
    });
    await castSelect(page, ['victim', 'ship', 'lifter']);

    section('arm 1 - a Grizzly stopped over water (AC-1, AC-5)');
    await caption(page, 'Arm 1: enemy Grizzly dragged across water (AC-1, AC-5)\nStopped over the water cell, it falls in and drowns');
    const primed = await primeLifter(page, 0.8);
    log(`  Magnetron primed at 80 % of its threshold: ${JSON.stringify(primed)}`);
    expect(primed.vet === 0 && primed.xp > 0, 'the Magnetron starts unpromoted, one kill short', primed);
    // Read BEFORE the attack: nothing may have lifted the tank yet, and the
    // Magnetron may hold no target of its own.
    const start = await magnetronState(page);
    expect(start.land !== LandType.Water && !start.dead, 'the tank starts alive on land', start);
    expect(!start.held && start.target === null && start.tasks === 0,
        'nothing has lifted the tank and the Magnetron holds no target before the order',
        { held: start.held, target: start.target, tasks: start.tasks, vic: start.vic, lift: start.lift });

    const weapon = await castAttack(page, 'lifter', 'victim');
    expect(weapon === shore.beam.name, 'the Magnetron opens with its magnetic beam', { weapon, beam: shore.beam });
    const crossing = await pullUntilOverWater(page, CROSSING_MS, KEEP_SAMPLES);
    const overWater = crossing.stopped;
    table(`  the pull, the last ${crossing.recent.length} of ${crossing.taken} in-page samples (~15 ms apart)`, crossing.recent,
        ['t', 'held', 'elev', 'land', 'vic', 'lift', 'hp', 'dead', 'target']);
    expect(!!overWater, 'the Magnetron was Stopped while the tank hung over a water cell',
        overWater ?? { cellsSeen: crossing.cells, samples: crossing.taken, lastSamples: crossing.recent });
    log(`  stopped over ${overWater.vic} (land ${overWater.land}) at elevation ${overWater.elev}, hp ${overWater.hp};`
        + ` the pull took ${overWater.t - start.t} ticks (~${((overWater.t - start.t) / 60).toFixed(1)} s at 60 ticks/s), lifter at ${overWater.lift}`);
    const dropCell = { rx: overWater.vic[0], ry: overWater.vic[1] };

    const drowned = await waitForTouchdown(page);
    expect(!!drowned, 'the fall ends', drowned);
    await page.waitForTimeout(600);
    const afterDrown = await magnetronState(page);
    const onWater = await technosOn(page, dropCell);
    log(`  after the fall: ${JSON.stringify({ dead: afterDrown.dead, hp: afterDrown.hp, land: afterDrown.land, at: afterDrown.vic, onWater })}`);
    // The cell that decided the fate is pinned too, not only the fate: the
    // post-landing read must still say Water under the wreck.
    expect(afterDrown.dead && afterDrown.hp === 0 && afterDrown.land === LandType.Water,
        'AC-1: the Grizzly set down on water is destroyed (Track cannot stand on Water)',
        { dead: afterDrown.dead, hp: afterDrown.hp, land: afterDrown.land, water: LandType.Water, at: afterDrown.vic });
    expect(onWater.length === 0, 'the water cell holds no techno afterwards', { cell: dropCell, onWater });
    expect(afterDrown.vet === 1 && primed.vet === 0,
        'AC-5: drowning the enemy tank promotes the Magnetron (level 0 -> 1)',
        { before: { xp: primed.xp, vet: primed.vet }, after: { xp: afterDrown.xp, vet: afterDrown.vet } });

    // ----------------------------------------------- arm 2: a ship on land
    section('arm 2 - a Destroyer dragged ashore (AC-2)');
    await caption(page, 'Arm 2: enemy Destroyer pulled onto land (AC-2)\nthe pull ends on a land cell beside the Magnetron; the ship dies');
    // The probe reads `victim`; from here on that is the ship.
    await castRebind(page, 'victim', 'ship');
    await castSelect(page, ['victim', 'lifter']);
    const shipStart = await magnetronState(page);
    expect(shipStart.land === LandType.Water && !shipStart.dead, 'the Destroyer starts afloat', shipStart);
    const shipWeapon = await castAttack(page, 'lifter', 'victim');
    expect(shipWeapon === shore.beam.name, 'the Magnetron fires the beam at the ship', { weapon: shipWeapon });

    const shipFlight = [];
    let lifted = false;
    let landedShip = null;
    for (let poll = 0; poll < HOLD_POLLS && !landedShip; poll++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        shipFlight.push(state);
        if (state.held) lifted = true;
        if (lifted && !state.held && (state.elev === 0 || state.dead)) landedShip = state;
    }
    table('  the ship\'s pull, every 5th sample', shipFlight.filter((_, i) => i % 5 === 0).map((s) => ({
        t: s.t, held: s.held, elev: s.elev, land: s.land, vic: s.vic, hp: s.hp, dead: s.dead,
    })), ['t', 'held', 'elev', 'land', 'vic', 'hp', 'dead']);
    expect(lifted, 'the beam lifts the Destroyer', shipFlight.at(-1));
    expect(!!landedShip, 'the pull ends in a touchdown', shipFlight.at(-1));
    log(`  the ship came down at ${landedShip.vic} (land ${landedShip.land}) after ${ticksLine(shipStart, landedShip, shipFlight.length)}`);
    await page.waitForTimeout(600);
    const afterShip = await magnetronState(page);
    expect(afterShip.land !== LandType.Water, 'the drop cell is land, not water',
        { at: afterShip.vic, land: afterShip.land, lifter: afterShip.lift });
    expect(afterShip.dead && afterShip.hp === 0,
        'AC-2: the Destroyer set down on land is destroyed',
        { dead: afterShip.dead, hp: afterShip.hp, land: afterShip.land, at: afterShip.vic });

    await caption(page, 'Done: the tank drowned and promoted the Magnetron,\nthe ship broke on the shore');
}
