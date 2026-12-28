// Which pixels the Magnetron's band scales (yr-magnetron-beam-continuity AC-7,
// AC-8; SPEC-MAG-86..90).
//
// Retail's wave draws in the Air layer and reads the Z buffer without writing it
// (0x7602E0): a pixel is scaled only where `ZBuffer > CurrentBaseZ - row -
// ZCoordToScreenY(Z) - 2`, the depth of a horizontal plane at the height Z stored
// at WaveClass+0xBC. UpdateWave 0x762AF0 stores the TARGET's Z when the target is
// a UnitClass, and the MUZZLE's Z for any other target.
//
// One scene, two stages:
//
//   AC-7  against a building the plane is at the muzzle, so an idle vehicle under
//         the band is scaled only below that height, and the building the band
//         ends on, whose covered pixels all stand above it, stays unscaled;
//         forcing the plane under and over each of them moves its scaled share
//         to 0 and to 1, which shows the plane is what decides;
//   AC-8  a lifted vehicle at its cruise height is the wave's own plane, and
//         retail draws it after the wave (Top layer): its pixels stay unscaled;
//   AC-7  an idle Ground vehicle standing under that band is below the plane and
//         is scaled.
//
// The cruise stage is static, and it reads the idle vehicle of the first stage.
// The victim's pull finds no destination, which is the game's own state when no
// cell beside the lifter is free (`findPullDestination`), so the victim climbs
// over its own cell and the band stands. The victim's cell puts the lifted victim
// below the muzzle on screen and the idle vehicle under the middle of the band:
// the camera sees the band's flat side, and the victim hangs clear of the idle
// vehicle.
//
// Why (measured 2026-11-24): the earlier stage dragged the victim toward the
// lifter and stopped it from a wall-clock poll, one 14-lepton drag step earlier
// or later per run. There the camera saw the band edge-on. Its endpoints in four
// runs give 0.1, 1.1, 2.1 and 7.1 device pixels of thickness on screen, and the
// idle vehicle's covered pixels were 1, 26, 42 and 142. The lifted victim also
// hung in front of the idle vehicle and hid over half of it.
//
// Pixels come from gl.readPixels in one page task (`bandPixels`), with the band
// shown, hidden and with its depth test off. Speed 6.
import {
    ObjectType, spawnCast, spawnOnTile, orFail, castSelect, markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { addToCast, attackAndSample, bandPixels, beamState, stopAndSample } from '../lib/magnetron.mjs';

export const description =
    'The band scales only what lies below retail\'s depth plane: the muzzle against a building, '
    + 'the victim against a vehicle, and a victim at cruise height stays unscaled';

const LIFTER = [0, 6];
const BYSTANDER = [2, 6];
/** Seven cells east and two south of the lifter: the header says what this cell does. */
const VICTIM = [7, 8];
const PLANT_FROM_LIFTER = [6, 0];
/** Ticks of the band before the read: the 20-frame extension and a margin. */
const SETTLE_TICKS = 40;
const APPROACH_MS = 25_000;
const RETRACT_TICKS = 40;
/** Covered pixels a subject needs before its share says anything. */
const MIN_COVERED = 24;
/** Scaled pixels a subject below the plane must show, so a share is never read off nothing. */
const MIN_SCALED = 24;
/** The share of pixels a forced plane must leave or take, allowing for edge pixels. */
const FORCED_SLACK = 0.05;
/** Ticks the victim may take to reach its cruise height. */
const CLIMB_TICKS = 170;
/** The two-row bias of retail's Z test is about 14 world units; this bounds it. */
const MAX_PLANE_BIAS = 20;
/** World height of the middle of an MCV's body above its ground point. */
const BODY_HEIGHT = 60;
/** Ground distance the muzzle may sit from the lifter's position: its FLH, inside one cell. */
const MUZZLE_REACH = 256;
/** Ground distance the far end may sit from the plant's position. */
const FAR_END_REACH = 64;
/** Ticks of the hold the victim's height is read on, one sample per tick. */
const HOLD_READ_TICKS = 10;
/** How far the held victim's height may move over those ticks. */
const HOLD_DRIFT = 1;
/** The share of its first-stage silhouette the idle MCV must still show at cruise height. */
const MIN_SILHOUETTE = 0.9;
/** How far from the screen centre a subject's position may be, in half-screens. */
const SCREEN_REACH = 0.9;

/**
 * Make the pull of cast member `key` find no destination, before the lift
 * starts. Reports the member's ground position and the height at which each
 * vehicle stands.
 */
const pinInPlace = (page, key) => page.evaluate((name) => {
    const cast = window.__e2eCast;
    const trait = cast[name].magnetizedTrait;
    if (typeof trait?.findPullDestination !== 'function') {
        return { error: `'${name}' has no magnetizedTrait.findPullDestination` };
    }
    trait.findPullDestination = () => undefined;
    const position = cast[name].position.worldPosition;
    return {
        at: [+position.x.toFixed(1), +position.z.toFixed(1)],
        levels: Object.fromEntries(['lifter', 'bystander', name].map(
            (member) => [member, +cast[member].position.worldPosition.y.toFixed(1)])),
    };
}, key);

/** World positions of the cast members `keys`, read in one page task. */
const castPositions = (page, keys) => page.evaluate((names) => Object.fromEntries(names.map((name) => {
    const p = window.__e2eCast[name].position.worldPosition;
    return [name, [+p.x.toFixed(1), +p.y.toFixed(1), +p.z.toFixed(1)]];
})), keys);

/**
 * Wait in-page until the victim stops climbing, then for a short settle.
 * Reports the height and the ground position before and after the settle, and
 * the victim's height and hold flag on every tick of the settle.
 */
const climbToCruise = (page, key, ticks, settle) => page.evaluate(async ([name, wanted, settleTicks]) => {
    const cast = window.__e2eCast;
    const victim = cast[name];
    const start = cast.game.currentTick;
    let last = victim.position.worldPosition.y;
    let flatSince = -1;
    while (cast.game.currentTick - start < wanted) {
        await new Promise((resolve) => setTimeout(resolve, 4));
        const y = victim.position.worldPosition.y;
        if (y > last) { last = y; flatSince = cast.game.currentTick; }
        if (flatSince >= 0 && cast.game.currentTick - flatSince >= 3) break;
    }
    const cruiseTick = cast.game.currentTick;
    const at = () => {
        const p = victim.position.worldPosition;
        return [+p.x.toFixed(1), +p.z.toFixed(1)];
    };
    const before = at();
    const byTick = [];
    // Read inside the game's own update: on a slow machine the loop runs several ticks between two page timers.
    const { game } = cast;
    const update = game.update;
    game.update = function (...args) {
        const result = update.apply(this, args);
        byTick.push({
            tick: game.currentTick, y: +victim.position.worldPosition.y.toFixed(2), held: !!victim.magnetizedTrait.isActive(),
        });
        return result;
    };
    try {
        while (game.currentTick - cruiseTick < settleTicks) {
            await new Promise((resolve) => setTimeout(resolve, 4));
        }
    } finally {
        game.update = update;
    }
    return {
        y: victim.position.worldPosition.y, ticks: cruiseTick - start,
        held: !!victim.magnetizedTrait.isActive(), before, after: at(), byTick,
    };
}, [key, ticks, settle]);

/**
 * Where the standing band is on screen, in device pixels, from the corners of
 * the quad it draws: its length, its thickness, and where the body of the idle
 * cast member `idleKey` lies against its centre line (`along` from the near
 * end, `off` across). `onScreen` says that the position of every member in
 * `keys` is within `reach` half-screens of the screen centre.
 */
const bandOnScreen = (page, idleKey, keys, bodyHeight, reach) => page.evaluate(([idle, names, body, limit]) => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const scene = debug.worldScene;
    const fx = scene.getChildren().find((child) => typeof child?.getEndpoints === 'function');
    const mesh = fx?.get3DObject?.()?.children?.[0];
    if (!mesh) return { error: 'no band in the scene' };
    const ratio = debug.renderer.pixelRatio ?? debug.renderer.renderer.getPixelRatio();
    const half = { x: scene.viewport.width * ratio / 2, y: scene.viewport.height * ratio / 2 };
    const toPixels = (point) => {
        const ndc = point.project(scene.camera);
        return { x: ndc.x * half.x, y: ndc.y * half.y };
    };
    // The quad's corners: both sides of the near end, then both sides of the far end.
    const corners = mesh.geometry.getAttribute('position');
    const origin = cast[idle].position.worldPosition;
    const [nearA, nearB, farA, farB] = [0, 1, 2, 3].map((index) => toPixels(origin.clone()
        .set(corners.getX(index), corners.getY(index), corners.getZ(index)).applyMatrix4(mesh.matrixWorld)));
    const near = { x: (nearA.x + nearB.x) / 2, y: (nearA.y + nearB.y) / 2 };
    const far = { x: (farA.x + farB.x) / 2, y: (farA.y + farB.y) / 2 };
    const length = Math.hypot(far.x - near.x, far.y - near.y);
    const axis = { x: (far.x - near.x) / length, y: (far.y - near.y) / length };
    const across = (point) => (point.x - near.x) * -axis.y + (point.y - near.y) * axis.x;
    const bodyAt = toPixels(origin.clone().setY(origin.y + body));
    return {
        length: Math.round(length),
        thickness: +Math.abs(across(nearA) - across(nearB)).toFixed(1),
        along: +(((bodyAt.x - near.x) * axis.x + (bodyAt.y - near.y) * axis.y) / length).toFixed(2),
        off: +across(bodyAt).toFixed(1),
        onScreen: names.every((name) => {
            const ndc = cast[name].position.worldPosition.clone().project(scene.camera);
            return Math.abs(ndc.x) < limit && Math.abs(ndc.y) < limit;
        }),
    };
}, [idleKey, keys, bodyHeight, reach]);

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // Both vehicles are unarmed MCVs, so nobody shoots and nobody turns.
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, ...LIFTER],
        bystander: ['AMCV', ObjectType.Vehicle, ...BYSTANDER],
        victim: ['AMCV', ObjectType.Vehicle, ...VICTIM],
    });
    log(`  cast ${JSON.stringify(cast)}`);
    const plantTile = { rx: cast.lifter[2] + PLANT_FROM_LIFTER[0], ry: cast.lifter[3] + PLANT_FROM_LIFTER[1] };
    const spawned = orFail(await spawnOnTile(page, 'GAPOWR', ObjectType.Building, plantTile, { house: 'enemy' }),
        'spawn GAPOWR');
    await addToCast(page, 'plant', spawned.id);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen', framed);
    expect(framed.shrouded.length === 0, 'and nobody is left in the black', framed);
    await castSelect(page, 'lifter');
    await markAction(page, {
        caption: 'magnetron-band-depth\nwhich pixels the band scales: retail\'s Z plane (AC-7, AC-8)',
    });

    // ------------------------------------------------------- against a building
    section('AC-7: against a building the plane is at the muzzle');
    await caption(page, 'magnetron-band-depth\nAC-7: band on a building -- the idle MCV under it is scaled'
        + ' only below the muzzle height (SPEC-MAG-87)');
    const { attack, rows } = await attackAndSample(page, 'lifter', 'plant', SETTLE_TICKS,
        { weapon: 'versus', waitMs: APPROACH_MS });
    expect(attack.isMagBeam && rows.length > 0, 'the Magnetron holds a band on the plant', { attack, rows: rows.length });
    log(`  band opened at tick ${rows[0]?.tick}, read at tick ${rows.at(-1)?.tick}`);
    const onBuilding = await beamState(page);
    const positions = await castPositions(page, ['lifter', 'plant']);
    const building = await bandPixels(page, ['bystander', 'plant']);
    expect(!building.error, 'the band can be read', building);
    // The plane is read off the band, and the muzzle it must sit on is placed
    // against the cast: on the lifter's cell and above its hull, with the far end
    // on the plant.
    const band = onBuilding.waves[0];
    const groundGap = (a, b) => Math.round(Math.hypot(a[0] - b[0], a[2] - b[2]));
    const muzzle = band ? {
        near: band.near, far: band.far, lifter: positions.lifter, plant: positions.plant,
        nearFromLifter: groundGap(band.near, positions.lifter), farFromPlant: groundGap(band.far, positions.plant),
        muzzleOverHull: +(band.near[1] - positions.lifter[1]).toFixed(1),
        planeBias: +(building.plane - band.near[1]).toFixed(1),
    } : { waves: onBuilding.waves };
    log(`  band on the plant: ${JSON.stringify(muzzle)}`);
    expect(onBuilding.waves.length === 1 && muzzle.nearFromLifter <= MUZZLE_REACH && muzzle.muzzleOverHull > 0
        && muzzle.farFromPlant <= FAR_END_REACH,
        'SPEC-MAG-91: against a building the near end is the muzzle, over the lifter, and the far end the plant',
        muzzle);
    expect(muzzle.planeBias > 0 && muzzle.planeBias < MAX_PLANE_BIAS,
        'AC-7: the plane is at the muzzle\'s height plus retail\'s two-row bias', muzzle);
    const under = building.subjects.bystander;
    const plant = building.subjects.plant;
    table('  under a band on a building', [{ who: 'bystander', plane: building.plane, ...under },
        { who: 'plant', plane: building.plane, ...plant }],
        ['who', 'plane', 'y', 'mask', 'covered', 'scaled', 'share', 'rows', 'full', 'wide', 'low', 'high']);
    log(`  terrain under the band: ${JSON.stringify(building.ground)}`);
    // The cast's anchor differs per run, and a tree or a cliff there stands above
    // the plane, so this asks for most of the ground rather than all of it.
    expect(building.ground.share >= 0.8, 'AC-7: the terrain under the band is scaled', building.ground);
    // The same three reads for the idle MCV and for the plant the band ends on:
    // the band covers them, and the forced planes show that the plane decides.
    for (const [who, subject] of [['the MCV', under], ['the plant', plant]]) {
        expect(subject.covered >= MIN_COVERED, `AC-7: the band covers at least ${MIN_COVERED} of ${who}'s pixels`,
            subject);
        expect(subject.low <= FORCED_SLACK, `AC-7: with the plane forced under ${who} none of it is scaled`, subject);
        expect(subject.high >= 1 - FORCED_SLACK, `AC-7: with the plane forced over ${who} all of it is scaled`,
            subject);
    }
    // At the muzzle plane the MCV straddles it: its lower part is scaled and its
    // upper part is not. The scaled count keeps that read from passing on nothing.
    expect(under.scaled >= MIN_SCALED,
        `AC-7: at the muzzle plane at least ${MIN_SCALED} pixels of the MCV below it are scaled`, under);
    expect(under.share < under.high - 0.1, 'AC-7: at the muzzle plane the upper part of the MCV stays unscaled', under);
    // The plane is horizontal at the muzzle's height, so the height of the band
    // over the plant decides nothing. This pins the port's present output
    // (measured 2026-11-24: 0 of 1611 scaled, all 1611 with the plane forced
    // over). Retail's verdict for a building is an estimate: the port gives a
    // building a flat stand-in depth mesh (zShapeFix.ts), and nobody compared
    // that mesh with retail's Z shape (SPEC-MAG-86, SPEC-MAG-88). The
    // forced-over read above keeps this from passing on pixels the band does
    // not reach.
    expect(plant.share <= FORCED_SLACK,
        "AC-7: at the muzzle plane the plant's pixels under the band stay unscaled (the port's output, not a retail reading)", plant);

    // The pixel read blocks the page, and the loop then catches up ticks faster
    // than the wall-clock retraction runs, so this waits on the band itself.
    await stopAndSample(page, 'lifter', RETRACT_TICKS);
    let quiet = await beamState(page);
    for (let i = 0; i < 30 && quiet.waves.length > 0; i++) {
        await page.waitForTimeout(100);
        quiet = await beamState(page);
    }
    expect(quiet.waves.length === 0, 'the band is gone before the lift', quiet.waves);

    // ------------------------------------------------------------- the lift
    section('AC-8: a victim at cruise height stays unscaled');
    await caption(page, 'magnetron-band-depth\nAC-8: the lifted MCV is drawn after the wave and stays unscaled;'
        + '\nAC-7: an idle MCV under the standing band is below the plane and is scaled (SPEC-MAG-88, SPEC-MAG-89)');
    const pinned = orFail(await pinInPlace(page, 'victim'), 'give the pull no destination');
    expect(pinned.levels.victim === pinned.levels.lifter && pinned.levels.bystander === pinned.levels.lifter,
        'the lifter, the idle MCV and the victim stand at one height', pinned);
    const lift = await attackAndSample(page, 'lifter', 'victim', 4, { waitMs: APPROACH_MS });
    expect(lift.attack.weapon === 'MagneticBeam' && lift.rows.length > 0, 'the Magnetron lifts the MCV', lift.attack);
    const cruise = await climbToCruise(page, 'victim', CLIMB_TICKS, HOLD_READ_TICKS);
    log(`  the victim climbed ${pinned.levels.victim} -> ${cruise.y} in ${cruise.ticks} ticks, over ${cruise.after}`);
    expect(cruise.y > pinned.levels.victim, 'the victim left the ground', cruise);
    expect(cruise.held, 'the victim is still held at cruise height', cruise);
    const heights = cruise.byTick.map((row) => row.y);
    log(`  the victim's height by tick: ${cruise.byTick.map((row) => `${row.tick}:${row.y}`).join(' ')}`);
    expect(cruise.byTick.length >= HOLD_READ_TICKS
        && cruise.byTick.every((row) => row.held)
        && Math.max(...heights) - Math.min(...heights) <= HOLD_DRIFT
        && Math.min(...heights) > pinned.levels.victim,
        `the victim hangs at its height: one read per tick over ${HOLD_READ_TICKS} ticks, held on each,`
        + ` moving no more than ${HOLD_DRIFT}`, { from: pinned.levels.victim, byTick: cruise.byTick });
    expect(cruise.before[0] === cruise.after[0] && cruise.before[1] === cruise.after[1],
        'the target stands still: its ground position does not change over 10 ticks', cruise);
    expect(cruise.after[0] === pinned.at[0] && cruise.after[1] === pinned.at[1],
        'the victim hangs over the cell it was lifted from: no pull moved it', { from: pinned.at, cruise });
    const bands = await beamState(page);
    expect(bands.waves.length === 1 && !bands.waves[0].ending, 'the band still stands at cruise height', bands.waves);
    log(`  band at cruise: near ${JSON.stringify(bands.waves[0]?.near)}, far ${JSON.stringify(bands.waves[0]?.far)}`);

    // The first framing read the cast on the ground; this one reads it with the victim in the air.
    const revealedHigh = await revealCast(page);
    expect(revealedHigh.clear, 'every actor is out of the shroud with the victim at cruise height', revealedHigh);
    const onScreen = orFail(await bandOnScreen(page, 'bystander', ['victim', 'bystander', 'lifter', 'plant'],
        BODY_HEIGHT,
        SCREEN_REACH), 'find the band on screen');
    log(`  band on screen: ${onScreen.length} px long, ${onScreen.thickness} px thick; the idle MCV's body is`
        + ` ${onScreen.off} px off its centre line, ${onScreen.along} of the way from the victim`);
    expect(onScreen.onScreen, 'the lifted victim, the idle MCV, the lifter and the plant are on screen', onScreen);

    const held = await bandPixels(page, ['victim', 'bystander']);
    expect(!held.error, 'the band can be read', held);
    table('  at cruise height', Object.entries(held.subjects).map(([who, row]) => ({ who, plane: held.plane, ...row })),
        ['who', 'plane', 'y', 'mask', 'covered', 'scaled', 'share', 'rows', 'full', 'wide', 'wideShare', 'low', 'high']);
    const victim = held.subjects.victim;
    const bystander = held.subjects.bystander;
    expect(bystander.mask >= MIN_SILHOUETTE * under.mask,
        'nothing hangs in front of the idle MCV: it shows the silhouette the first stage read',
        { atCruise: bystander.mask, firstStage: under.mask });
    const planeBias = held.plane - victim.y;
    expect(planeBias > 0 && planeBias < MAX_PLANE_BIAS,
        'AC-7: the plane is at the lifted target\'s height plus retail\'s two-row bias',
        { plane: held.plane, y: victim.y, planeBias });
    expect(victim.covered >= MIN_COVERED, `AC-8: the band reaches at least ${MIN_COVERED} of the victim's pixels`, victim);
    // Pre-registered: zero inside the one-pixel erosion, and the same at two.
    expect(victim.scaled === 0, 'AC-8: no interior pixel of the victim is scaled', victim);
    expect(victim.wideScaled === 0, 'AC-8: and the verdict does not depend on the erosion width', victim);
    expect(bystander.covered >= MIN_COVERED,
        `AC-7: the band reaches at least ${MIN_COVERED} of the idle MCV's pixels`, bystander);
    expect(bystander.share >= 0.9, 'AC-7: the idle MCV below the plane is scaled', bystander);
    expect(bystander.wideCovered >= MIN_COVERED && bystander.wideShare >= 0.9,
        'AC-7: and the verdict is the same two pixels inside the silhouette', bystander);

    await stopAndSample(page, 'lifter', RETRACT_TICKS);
    await caption(page, 'Done: the band scales what lies below retail\'s depth plane (AC-7, AC-8)');
}
