// The Psychic Dominator's strike animation, from the activation to the pixels:
// does anything actually reach the screen when the weapon fires?
//
// The user's report is "there is no animation". Every hop of the chain resolves
// statically (SuperWeaponsTrait -> PsychicDominatorEffect.onStart ->
// TriggerAnimEvent -> TriggerActionFxHandler -> RenderableManager
// .createTransientAnim -> the octree container), and both SHPs exist in
// conqmd.mix, so the break -- if there is one -- is live. Two candidates:
//
//   A  the strike never happens: the activation produces no action, or the
//      effect never ticks, and no TriggerAnim event is ever dispatched;
//   B  a renderable is built carrying no image. `Anim.createMainObject`
//      (Anim.ts:216-225) catches `ImageFinder.MissingImageError`, warns once
//      and returns undefined; `isAnimFinished()` then compares `undefined ===
//      STOPPED` forever (Anim.ts:248-250), so `TransientAnim.update` never
//      removes it. That reads exactly as "no animation", silently.
//
// This scenario is the discriminator, so it refuses to let a name count stand
// in for a drawn sprite: candidate B still produces a named THREE.Object3D
// (`Anim.create3DObject:94-96`) with no child mesh. Every phase therefore
// measures three separate things -- the event, the renderable's `getShpFile()`,
// and the scene object's visibility through EVERY ancestor -- and asserts that
// the frame counter moves.
//
// Two phases over one scene:
//   1  the deterministic route -- `ActionsApi.activateSuperWeapon`, which
//      isolates the render chain from the input chain;
//   2  the player's route -- `CombatantUi.activateSpecialMode` plus a real
//      left click on the canvas, which is what the sidebar cameo does.
// Phase 2 recharges the weapon first: `SuperWeaponsTrait.activateSuperWeapon`
// silently does nothing unless the weapon is Ready, so skipping the recharge
// would make a "no event" reading the scenario's own artefact.
//
// Retail reference: PsyDom::Start / PsyDom::Update pace the effect by
// [General] DominatorFirstAnim (PDFXCLD, 60 frames) and DominatorSecondAnim
// (PDFXLOC, 21 frames), firing at DominatorFireAtPercentage=20 of the first.
// Both carry Rate=300 in artmd.ini -> 5 frames per base second, x4 at game
// speed 6 = 20 frames/s: the head runs ~3 s, the ring 63 ticks (~1 s). A once-a-second
// sample would miss the ring outright, so this polls every 150 ms.
//
// A scene-graph reading is NOT a reading of the screen: `useSpriteBatching` is
// hard-true (WorldView.ts:176), so an anim's mesh is a `BatchedMesh` with
// `layers.disable(0)` (BatchedMesh.ts:20-21) and is never rendered directly --
// only `MergedSpriteMesh.updateFromMeshes` puts it on the canvas. Every graph
// assertion can therefore hold while nothing is drawn, which is exactly how the
// first round of this task passed six criteria over an empty screen.
//
// So no animation criterion here rests on an event, a name or a slot alone.
// Each one that has a visible consequence also measures the drawing buffer --
// and, where the subject shares its box with the rest of the strike, it is
// isolated by construction rather than by a delta over time. Both of the
// delta-over-time readings this file carried first were measured passing with
// their own subject deleted (AC-3: 29192 px with the ring, 29431 px with the
// ring never created; AC-5: 51672 px with the head frozen on frame 0), which
// is the same defect in miniature as the round this task exists to fix:
//   AC-3  the ring taken out of the frame and put back, inside one
//         synchronous task, so the count is the ring's own pixels;
//   AC-5  the head's silhouette from that same isolation read, against the one
//         300 ms earlier -- a head parked on a frame reproduces it bit for bit.
//         (The frame COUNTER is a read of a private field on an unmangled dev
//         server and is kept only as corroboration.)
//   AC-7  the box against the pre-shot baseline;
//   AC-8  the shut dish detached from the scene graph and put back;
//   AC-9  the box while the dish rises;
//   AC-10 the open dish against the shut one, in both cases.
// AC-1 (a tick lag), AC-4 (geometry) and AC-6 (an absence) have no pixel form;
// the task doc states each as a deliberate exception.
//
// `page.screenshot` captures this canvas black on this machine (e2e/README.md),
// so the pixels come from `gl.readPixels` right after an explicit
// `renderer.render` in the same task -- the context is created with
// `preserveDrawingBuffer: false` (Renderer.ts:196), so a readback taken after
// the frame is composited returns nothing. Same route as bridge-deck-shadow.
//
// A third phase leaves the strike behind and measures the BUILDING (AC-8, AC-9):
// its ActiveAnim and its four-slot dish family, and the charge sequence that
// [YAPPET] ChargedAnimTime=1 starts 60 s before the weapon is ready. It runs
// after the strike because it re-frames the camera on a Dominator of the local
// player's own.
//
// A fourth (AC-10) takes the weapon away: a Dominator that holds none opens its
// dish and loops it, and it gets there two ways -- captured, and never granted
// one in a superweapons-off lobby. Both are staged here, and both are measured
// against the SHUT dish in pixels, not only in slots.
//
// Discharges AC-1..AC-5 and AC-7..AC-10 of kflow/tasks/ACTIVE/yr-dominator-animation-missing.
import {
    AnimationType, EventType, ObjectType,
    spawnOnTile, revealCast, frameCast, markAction, caption, sample,
} from '../lib/game.mjs';
import { hoverOnTile } from '../lib/cursor.mjs';
import { Coords } from '../../src/game/Coords.ts';
import { SuperWeaponType } from '../../src/game/type/SuperWeaponType.ts';
import { SuperWeaponStatus } from '../../src/game/SuperWeapon.ts';

export const description =
    'Psychic Dominator: the head (PDFXCLD) and the ring (PDFXLOC) reach the screen as visible, imaged, advancing renderables and each changes the drawn pixels over the struck cell, the YAPPET building runs its dish sequence as the charge timer crosses ChargedAnimTime, and a Dominator holding no super weapon -- captured, or in a superweapons-off lobby -- draws the open looping dish (AC-1..AC-5, AC-7..AC-10)';

/** The section the Dominator's rules live in ([PsychicDominatorSpecial] Type=PsychicDominator). */
const SPECIAL = 'PsychicDominatorSpecial';
/** A 1000-hp enemy building with no SuperWeapon and no DeathWeapon (see boris-airstrike). */
const TARGET_BUILDING = 'NAPSYA';
/** Something the capture sweep can take, so the strike has a visible consequence. */
const TARGET_VEHICLE = 'HTNK';

/** The ring is 21 frames ~ 1 s at speed 6; sample well inside it. */
const POLL_MS = 150;
/** ~8 s per phase: the head is ~3 s, the ring starts 20 % in and runs ~1 s. */
const POLLS = 54;
/** AC-5 compares samples this many polls apart, i.e. 300 ms. */
const FRAME_GAP = 2;
/** The show phase (AC-11): poll cadence, hold before the shot and after the end, poll cap. */
const SHOW_POLL_MS = 100;
const SHOW_LEAD_MS = 3000;
const SHOW_TAIL_MS = 2500;
const SHOW_MAX_POLLS = 120;
/** Retail frame counts of the two sprites (pdfxcld.shp, pdfxloc.shp) and the measured ticks they play for at speed 6. */
const HEAD_FRAMES = 60;
const RING_FRAMES = 21;
const HEAD_MIN_TICKS = 120;
const HEAD_MAX_TICKS = 260;
const HEAD_MIN_FRAME_TRAVEL = 30;
const RING_LAG_TICKS = [28, 44];
const RING_MIN_TICKS = 30;
const RING_MAX_TICKS = 100;
/** AC-1's window: one second at speed 6. */
const TICKS_PER_SECOND = 60;
/** AC-4's tolerance: half a tile in world units (Coords.LEPTONS_PER_TILE / 2). */
const HALF_TILE = Coords.LEPTONS_PER_TILE / 2;
/** AC-7: per-channel difference (0..255) that counts a pixel as changed. */
const PIXEL_DELTA = 24;
/** AC-7: half-size of the sampled square, in tiles along the iso diagonal.
 *  The head is a column of cloud drawn well above its cell, so the box is
 *  generous rather than cell-tight. */
const PIXEL_RADIUS_TILES = 3;
/** AC-7: how long after the shot the head is taken to be playing (it runs ~3 s). */
const HEAD_WINDOW_S = 3.5;
/** AC-7: samples of the untouched scene taken before the shot, to measure the
 *  ambient motion (idle building anims, shroud edges) the threshold must clear. */
const AMBIENT_POLLS = 8;
/** AC-7: the strike's peak must beat ambient motion by this factor ... */
const AMBIENT_FACTOR = 3;
/** ... and clear this fraction of the box that was actually sampled, so a
 *  scene that happens to be still (ambient 0) cannot make the ratio trivially
 *  satisfiable.
 *
 *  A FRACTION, not a count: `__e2eReadPixelBox` clamps the box to the viewport,
 *  so a struck cell near an edge is measured over a quarter of the box and
 *  every absolute floor is then four times too high -- `frameCast` puts the
 *  cell on screen, not three tiles clear of the edge.
 *
 *  All numbers measured 2026-09-05, speed 6, zoom 2, box 402x402 = 161604 px:
 *  ambient peaked at 6046 changed px (3.7 % of the box) over eight pre-shot
 *  samples, the head plateaued at 43k-70k (26.6-43 %). With the anim suppressed
 *  -- an early `break` in TriggerActionFxHandler's EventType.TriggerAnim case
 *  -- the strike window peaked at 5253 px (3.3 %), i.e. at ambient.
 *
 *  The threshold is `max(0.10, AMBIENT_FACTOR * ambientFraction)` and the
 *  ambient itself is capped at MAX_AMBIENT_FRACTION, so it lives in
 *  [10 %, 24 %]: always under the 26.6 % low end of the strike plateau, always
 *  over the 3.3 % a suppressed strike leaves. Both failure modes the review
 *  named are closed -- the old `5x` arm alone stood at 18.7 %, only 1.42x under
 *  that low end, and the old 20000-px arm was 12.4 % of a full box but 49 % of
 *  a quarter-sized one. */
const MIN_CHANGED_FRACTION = 0.10;
/** AC-7: above this the pre-shot scene is moving too much for the ratio to
 *  mean anything, and the run says so instead of quietly widening. Measured
 *  ambient is 3.7 %, and 3x this cap is still under the strike's low end. */
const MAX_AMBIENT_FRACTION = 0.08;
/** AC-7's reader validation: the baseline box must be mostly lit terrain, not
 *  the black `page.screenshot` returns. */
const MIN_LIT_FRACTION = 0.5;
/** AC-7/AC-9's other reader validation: the box must also be most of the box
 *  that was ASKED for. Every changed-pixel arm is a fraction of `pxTotal`, so
 *  the viewport clamp cannot make one red -- but it can make one meaningless:
 *  a box clamped to a 402x1 strip needs ~40 changed pixels to clear the 10 %
 *  arm, and `MIN_LIT_FRACTION` passes on a 1x1 box. Half of the unclamped
 *  (2 * half)^2 leaves room for a modest camera offset (both boxes measure
 *  402x402 = 161604 px unclamped at zoom 2, framed by `frameCast`) while a
 *  clamped read fails loud instead of passing weakly. */
const MIN_BOX_FRACTION = 0.5;

/** AC-5's pixel half: the lag, in polls, between the two reads that are
 *  differenced. FRAME_GAP polls of POLL_MS = 300 ms, the same pair the frame
 *  counter is read over, so both halves of AC-5 measure the same interval. */
const ROLL_LAG = FRAME_GAP;
/** AC-5: the head's silhouette must change by this fraction of the box between
 *  two frames 300 ms apart. */
const MIN_ROLL_FRACTION = 0.02;
/*  There is deliberately no "beat the ambient scene by 3x" arm here any more.
 *  It was measured worthless on 2026-09-05: with the head frozen on frame 0 the
 *  box still moved 51672 px over 300 ms and cleared a 16950 px threshold,
 *  because the ring, the warhead's detonation and the captured units are drawn
 *  in the same box. The silhouette mask replaced it -- see the reader's
 *  `spec.isolate`. */

/** AC-3: half-size of the ring's own box, in tiles. Tighter than AC-7's: the
 *  ring (PDFXLOC) is drawn on the cell, the head (PDFXCLD) is a column of
 *  cloud above it, so a small box around the cell is where the ring's share of
 *  the pixels is largest relative to the head's. */
const RING_RADIUS_TILES = 1.5;
/** AC-3: taking the ring out of the frame must change this fraction of its box. */
const MIN_RING_FRACTION = 0.02;
/** AC-3: how many polls from the ring's event the isolation read is taken over.
 *  The ring is 21 frames at ~20 fps = ~1 s, so four polls (600 ms) sit inside
 *  its life whatever frame it is on when the window opens.
 *
 *  Why an isolation read and not a delta over time -- measured 2026-09-05, and
 *  the reason this criterion was rebuilt: the box at the ring's tick moved
 *  29192 px against the frame before it WITH the ring drawn, and 29431 px with
 *  the ring never created at all (the head's own fire-at-20 % frames land on
 *  the same tick, and the head is drawn over the same cell). No threshold
 *  separates 29192 from 29431. There is also no ring-only window to read: the
 *  ring's 0.6-1.65 s lies wholly inside the head's ~3 s. Removing the sprite
 *  from the frame and putting it back inside one synchronous task is the only
 *  reading here that cannot be satisfied by the head. */
const RING_EARLY = 4;
/** AC-3: and unlike every other box here, the ring's must be very nearly the
 *  box that was ASKED for. Every other pixel arm is a fraction of `pxTotal`, so
 *  a viewport clamp makes it harder-but-honest; AC-3 compares two effects drawn
 *  in the same box, and a clamp takes from the ring (a compact sprite at the
 *  cell) far more than from the head (a column that fills the box), which turns
 *  a 2.6x ratio into 0.99x. Measured 2026-09-05, both in the same session. So a
 *  clamped ring box fails loudly instead of reporting a number that means
 *  nothing -- and it is a framing failure in its own right: the thing being
 *  asserted on is partly off camera. */
const MIN_RING_BOX_FRACTION = 0.95;

/** AC-8's pixel half: the shut dish is detached from the scene graph for one
 *  read and re-attached for the next; the difference is the pixels it draws.
 *  This many ms between the toggle and the read, so the batch manager
 *  (`MeshBatchManager.updateMeshes`, which collects with `traverseVisible`
 *  from the container) has rebuilt on a real frame before anything is read. */
const TOGGLE_SETTLE_MS = 250;
/** AC-8: the shut dish must draw at least this fraction of the building box.
 *  Measured 2026-09-05, box 402x402 = 161604 px over the Dominator: detaching
 *  SuperAnim changed 10212 px (6.3 %), while the same box moved 1052 px on its
 *  own over the same 500 ms and 1160 px once the dish was put back. The
 *  threshold is max(1 %, 3x the box's own motion) = 3156 px. */
const MIN_DISH_FRACTION = 0.01;

/** AC-10: polls per state (shut / open) in each of the two cases. */
const AC10_POLLS = 10;
/** AC-10: a power plant for the enemy, and how many the scene may build.
 *  A building with no power has EVERY animation of its SUPER family paused
 *  (`Building.update` -> `setPowered(false)` -> `Animation.pause`, Building.ts
 *  :695-704 and :1388-1400), which is retail's Powered= behaviour and not what
 *  AC-10 is about. Measured on this phase's first run: two YAPPETs (-200 each)
 *  put the AI into deficit and its open dish sat parked on frame 3 for the
 *  whole 6 s, while the local player's identical building looped -- so the
 *  scene pays the enemy's bill before it measures the loop. */
const POWER_PLANT = 'NAPOWR';
const MAX_POWER_PLANTS = 8;
/** ... with this much output to spare, which covers the captured Dominator's
 *  own -200 drain moving onto the enemy's ledger mid-phase. */
const POWER_MARGIN = 250;
/** AC-10: the open dish must differ from the shut one by this fraction of the
 *  building's box ...
 *
 *  Measured 2026-09-05 on case A, box 260x402 = 104520 px (clamped by the
 *  viewport, hence the fraction): with the dish shut the box moved 0-74 px on
 *  its own, and the open looping dish stood 28066-28624 px away from it
 *  (27.4 %). The threshold is max(2 %, 3x idle) = 2090 px. */
const MIN_OPEN_VS_SHUT_FRACTION = 0.02;
/** ... and beat the same building's own idle motion (its ActiveAnim blinking
 *  light) by this factor. */
const AC10_IDLE_FACTOR = 3;

/** AC-8/AC-9: the building that carries the weapon ([YAPPET] SuperWeapon=
 *  PsychicDominatorSpecial, artmd SuperAnim=YAPPET_E .. SuperAnimFour=YAPPET_H). */
const DOMINATOR_BUILDING = 'YAPPET';
/** AC-9: ticks per second of the super-weapon timer. `SuperWeapon.getTimerSeconds`
 *  divides `chargeTicks` by `GameSpeed.BASE_TICKS_PER_SECOND`, which is the base
 *  rate whatever the game speed -- the sim ticks 4x faster at speed 6, so the
 *  timer runs down four times per wall second. */
const TIMER_TICKS_PER_SECOND = 15;
/** AC-9: seconds on the timer while the dish must stay shut. [YAPPET]
 *  ChargedAnimTime=1, so the rise starts at 60 * 1 = 60 s. */
const CLOSED_TIMER_S = 240;
/** AC-9: seconds on the timer that put the building inside the charge window.
 *  Below 60, and far enough above 0 that the sampling window does not run the
 *  timer out and fire the ready event mid-phase. */
const CHARGING_TIMER_S = 55;
/** AC-9: how far outside DominatorWarhead's own CellSpread the demonstration
 *  strike lands. The blast is what resets the timer, and it must not be what
 *  removes the building being measured: at 6 tiles the first run killed the
 *  Dominator outright and the probe lost its object mid-phase. */
const STRIKE_MARGIN_TILES = 3;
/** AC-9: half-size of the box read over the building, in tiles. The dish rises
 *  well above the foundation, so this is generous rather than footprint-tight. */
const BUILDING_RADIUS_TILES = 3;
/** AC-9: polls per building phase, and how often. The dish anims are a
 *  second or two at speed 6. */
const BUILDING_POLLS = 24;
const BUILDING_POLL_MS = 150;
/** AC-10: polls of a weaponless building, 40 * 150 ms = 6 s. It has to outlast a
 *  whole SuperAnimThree pass (0.68 s) plus a SuperAnimFour (1.5 s) several times
 *  over, so a dish that opens once and shuts is caught instead of being missed
 *  by a window shorter than one pass. */
const WEAPONLESS_POLLS = 40;
/** AC-10: the dish has to be watched for at least this long AFTER it opens -- one
 *  [YAPPET_G] pass (0.68 s) plus a whole [YAPPET_H] (1.5 s), with room to spare.
 *  The first samples are the building's Buildup, so the open window is shorter
 *  than WEAPONLESS_POLLS * BUILDING_POLL_MS and is measured, not assumed. */
const WEAPONLESS_MIN_OPEN_S = 4;
/** AC-9: the rise must beat the idle scene's own motion by this factor. The
 *  idle building's only moving part is its ActiveAnim blinking light, ~30 px on
 *  a 282x204 sprite, so the ambient in this box is small and the dish is not. */
const BUILDING_AMBIENT_FACTOR = 3;
/** ... and clear this fraction of the box actually sampled -- a fraction for
 *  the same reason as MIN_CHANGED_FRACTION: the box is clamped to the viewport,
 *  so an absolute count silently becomes a much harder test near an edge.
 *
 *  Measured 2026-09-05, speed 6, zoom 2, box 402x402 = 161604 px over the
 *  Dominator's foundation: with the timer at 240 s the box moved by 820-1268 px
 *  (0.5-0.8 %, which is the ActiveAnim blinking light and nothing else), and the
 *  moment the timer went under 60 s the rise took it to 10356 px on the first
 *  sample (6.4 %) and 29917 px at its peak (18.5 %). 5 % sits 3.7x under the
 *  peak and 6x over the idle scene. */
const MIN_CHANGED_BUILDING_FRACTION = 0.05;
/** ... with the same cap on the idle scene: 3x this stays under the 5 % floor,
 *  so the ratio arm can never overtake it, and an idle box moving more than
 *  this is reported rather than absorbed. */
const MAX_BUILDING_IDLE_FRACTION = 0.016;

/** The centre of the map's playable area, in map coords. */
const mapCentre = (page) => page.evaluate(() => {
    const size = window.__ra2debug.game.map.mapBounds.getLocalSize();
    return { rx: size.x + size.width / 2, ry: size.y + size.height / 2 };
});

/**
 * Place a building on the free foundation among `offsets` that lies CLOSEST TO
 * THE MAP CENTRE.
 *
 * Not the first free one, which is what this did until 2026-09-05: the anchor
 * is the local player's start position and it is a different corner of a
 * different map on every run, so "the first that fits" put the strike two
 * tiles from the map edge often enough to matter. When it does, `frameCast`
 * cannot centre the camera (the pan clamps at the map edge, `clampOffset.x`
 * 388 px on the run that caught this), the effect is drawn half outside the
 * viewport, and every pixel box over it is clamped to a fraction of itself --
 * measured that run: AC-7's box 64.7 % of the size it asked for, AC-3's 79.2 %,
 * and the ring's own delta 7061 px against 29192 px for the same shot in the
 * middle of the map. A fraction-of-the-box threshold survives that; a
 * comparison between two effects does not, because the clamp does not take
 * from both equally. Preferring the inward foundation keeps the whole strike
 * on camera, which is what the recording is for as well.
 */
async function spawnBuildingNear(page, name, anchor, offsets, house = 'enemy') {
    const centre = await mapCentre(page);
    const inward = [...offsets].sort((a, b) =>
        Math.hypot(anchor.rx + a[0] - centre.rx, anchor.ry + a[1] - centre.ry)
        - Math.hypot(anchor.rx + b[0] - centre.rx, anchor.ry + b[1] - centre.ry));
    let last = null;
    for (const [dx, dy] of inward) {
        const result = await spawnOnTile(page, name, ObjectType.Building,
            { rx: anchor.rx + dx, ry: anchor.ry + dy }, { house });
        if (!result.error) return result;
        last = result.error;
    }
    throw new Error(`could not place ${name} near ${JSON.stringify(anchor)}: ${last}`);
}

/** The first of `candidates` the map actually has, for a cell picked by offset
 *  from a building whose own position the map chose. */
const firstExistingTile = (page, candidates) => page.evaluate((wanted) => {
    for (const candidate of wanted) {
        const tile = window.__ra2debug.game.map.tiles.getByMapCoords(candidate.rx, candidate.ry);
        if (tile) return { rx: candidate.rx, ry: candidate.ry, z: tile.z };
    }
    throw new Error(`none of ${JSON.stringify(wanted)} is on the map`);
}, candidates);

/** The map's own height for a cell: AC-4's expected world centre needs the z. */
const tileZ = (page, tile) => page.evaluate(([rx, ry]) => {
    const found = window.__ra2debug.game.map.tiles.getByMapCoords(rx, ry);
    if (!found) throw new Error(`no tile at ${rx},${ry}`);
    return found.z;
}, [tile.rx, tile.ry]);

const mcvTile = (page) => page.evaluate(() => {
    const unit = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    if (!unit) throw new Error('local player owns no spawned unit to anchor on');
    return { rx: unit.tile.rx, ry: unit.tile.ry };
});

/** Keep the spawned objects on the page under the keys reveal/frame address them by. */
const registerCast = (page, ids) => page.evaluate((wanted) => {
    const game = window.__ra2debug.game;
    const cast = { game };
    for (const [key, id] of Object.entries(wanted)) {
        const object = game.getObjectById(id);
        if (!object) throw new Error(`no game object with id ${id} for cast member '${key}'`);
        cast[key] = object;
    }
    window.__e2eCast = cast;
    return Object.keys(cast).filter((key) => key !== 'game');
}, ids);

/**
 * Leave the local player holding a Ready Psychic Dominator, whatever state the
 * previous phase left behind.
 *
 * The e2e lobby runs with the Superweapons option off, so a spawned building
 * grants nothing (SuperWeaponTrait.ts:30); this grants it the way a crate does
 * (CrateGeneratorTrait.ts:419). `createSuperWeapon`'s third argument is
 * `oneTimeOnly`, which both starts the weapon Ready and makes
 * `SuperWeaponsTrait.activateSuperWeapon:90` REMOVE it on firing -- and with no
 * building to re-grant it, phase 1 consumes it outright. So the second call
 * grants a fresh one rather than resetting a timer; the branch that resets is
 * kept for the case where the weapon did survive.
 *
 * Skipping this before phase 2 would be fatal to the reading, not merely
 * untidy: `activateSuperWeapon:88` drops a request for a weapon that is not
 * Ready in silence, and the resulting "no event" would be the scenario's own
 * artefact rather than evidence.
 */
const readyWeapon = (page, special, readyStatus) => page.evaluate(([name, ready]) => {
    const debug = window.__ra2debug;
    const trait = debug.localPlayer.superWeaponsTrait;
    let owned = trait.get(name);
    const granted = !owned;
    if (!owned) {
        owned = debug.game.createSuperWeapon(name, debug.localPlayer, true);
        trait.add(owned);
    } else {
        owned.chargeTicks = 0;
        owned.status = ready;
    }
    return {
        granted, name: owned.name, type: owned.rules.type,
        status: owned.status, chargeTicks: owned.chargeTicks, isReady: owned.status === ready,
    };
}, [special, readyStatus]);

/** What the rules say the two animations are called, before anything is fired. */
const readAnimNames = (page) => page.evaluate(() => {
    const general = window.__ra2debug.game.rules.general;
    return {
        first: general.dominatorFirstAnim,
        second: general.dominatorSecondAnim,
        fireAtPercentage: general.dominatorFireAtPercentage,
        captureRange: general.dominatorCaptureRange,
    };
});

/**
 * Subscribe to `TriggerAnim` before anything fires and keep every event on the
 * page. AC-1 is about an event that is dispatched once, several ticks after
 * the activation -- a poll would have to be lucky to see it, a spy cannot miss it.
 */
const installSpy = (page, triggerAnimType) => page.evaluate((type) => {
    const game = window.__ra2debug.game;
    if (window.__e2eDom) {
        window.__e2eDom.events.length = 0;
        return { reused: true, events: 0 };
    }
    const spy = { events: [], unsubscribers: [] };
    // `GameEventBus.subscribe` returns the unsubscriber; cleanup runs them.
    spy.unsubscribers.push(game.events.subscribe(type, (event) => {
        spy.events.push({ name: event.name, tick: game.currentTick, rx: event.tile?.rx, ry: event.tile?.ry });
    }));
    window.__e2eDom = spy;
    return { reused: false, events: 0 };
}, triggerAnimType);

const spyEvents = (page) => page.evaluate(() => window.__e2eDom.events);

const disposeSpy = (page) => page.evaluate(() => {
    const spy = window.__e2eDom;
    if (!spy) return 0;
    for (const off of spy.unsubscribers) {
        if (typeof off === 'function') off();
        else off?.dispose?.();
    }
    const seen = spy.events.length;
    delete window.__e2eDom;
    return seen;
});

/**
 * Install the drawing-buffer reader on the page as `window.__e2eReadPixelBox`.
 *
 * AC-3, AC-5, AC-7, AC-8, AC-9 and AC-10 all need it and a `page.evaluate`
 * function carries no closure, so the reader lives on the page rather than
 * being copied into six probes.
 *
 * Render the world scene NOW and read a device-pixel box around a world point
 * out of the drawing buffer, in this same task. `mode: 'store'` keeps the box on
 * the page as the baseline (under `spec.key`, so the strike's baseline and the
 * building's do not overwrite each other); every later call diffs against it and
 * only counts cross the bridge.
 *
 * The viewport arithmetic reproduces `Renderer.render`'s exactly (device pixels,
 * GL origin bottom-left), so the readback lines up with what the game draws and
 * with the camera the projection uses.
 */
const installPixelReader = (page) => page.evaluate(() => {
    window.__e2ePixels = {};
    window.__e2eRolling = {};
    window.__e2eReadPixelBox = (spec) => {
        const debug = window.__ra2debug;
        const three = debug.renderer.renderer;
        const worldScene = debug.worldScene;
        const camera = worldScene.camera;
        const gl = three.getContext();
        const Vector3 = camera.position.constructor;

        const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
        const canvasHeight = three.domElement.height;
        const vp = worldScene.viewport;
        const top = Math.round(vp.y * ratio);
        const view = {
            x: Math.round(vp.x * ratio),
            width: Math.max(1, Math.round(vp.width * ratio)),
            height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
        };
        view.y = canvasHeight - top - view.height;

        const project = (x, y, z) => {
            const v = new Vector3(x, y, z).project(camera);
            return { x: (v.x + 1) / 2 * view.width, y: (v.y + 1) / 2 * view.height };
        };
        const centre = project(spec.at[0], spec.at[1], spec.at[2]);
        const side = project(spec.at[0] + 256, spec.at[1], spec.at[2]);
        const tilePx = Math.hypot(side.x - centre.x, side.y - centre.y);
        const half = Math.max(2, Math.round(spec.radiusTiles * tilePx));
        const x0 = Math.max(0, Math.round(centre.x) - half);
        const y0 = Math.max(0, Math.round(centre.y) - half);
        const x1 = Math.min(view.width, Math.round(centre.x) + half);
        const y1 = Math.min(view.height, Math.round(centre.y) + half);
        const box = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };

        /** Render the world NOW and read the box out of the drawing buffer. */
        const grab = () => {
            three.clear();
            three.setViewport(view.x / ratio, view.y / ratio, view.width / ratio, view.height / ratio);
            three.render(worldScene.scene, camera);
            const read = new Uint8Array(box.width * box.height * 4);
            gl.readPixels(view.x + box.x, view.y + box.y, box.width, box.height, gl.RGBA, gl.UNSIGNED_BYTE, read);
            return read;
        };
        const pixels = grab();
        // Leave the canvas as the game draws it: this call cleared the whole
        // buffer, and the HUD lives in another scene, so a recording frame taken
        // in between would show a bare world.
        debug.renderer.render();

        // Reader validation, on every sample: an all-black box means the
        // readback is not seeing what the game draws, and a diff against it
        // would be meaningless in either direction.
        let lit = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] > 8 || pixels[i + 1] > 8 || pixels[i + 2] > 8) lit++;
        }
        const key = spec.key ?? 'strike';
        const sameBox = (a) => a.x === box.x && a.y === box.y
            && a.width === box.width && a.height === box.height;
        /** Changed pixels (per-channel delta >= threshold) between two reads. */
        const diff = (before, after = pixels) => {
            let changed = 0;
            let maxDelta = 0;
            for (let i = 0; i < after.length; i += 4) {
                let delta = 0;
                for (let c = 0; c < 3; c++) {
                    delta = Math.max(delta, Math.abs(after[i + c] - before[i + c]));
                }
                if (delta >= spec.threshold) changed++;
                if (delta > maxDelta) maxDelta = delta;
            }
            return { changed, maxDelta };
        };

        // `spec.isolate`: the pixels ONE named sprite draws, by construction
        // rather than by inference. Take every object of that name out of the
        // scene graph, rebuild the sprite batches, render and read; put them
        // back, rebuild, render and read again. Both reads happen inside this
        // one synchronous task, so the simulation cannot tick between them and
        // NOTHING else in the frame can differ -- the count is that sprite's
        // own contribution, not a delta over time that a neighbour's motion
        // could produce.
        //
        // This exists because the delta-over-time reading was measured wrong on
        // 2026-09-05: the box at the ring's tick moved 29192 px with the ring
        // drawn and 29431 px with the ring never created at all (the head's own
        // fire-at-20 % frames land on the same tick), so a criterion resting on
        // it would have passed with its subject deleted.
        const isolation = {};
        if (spec.isolate) {
            const batches = worldScene.meshBatchManager;
            if (!batches) {
                throw new Error('worldScene.meshBatchManager is unreachable, so an isolation read'
                    + ' cannot take the sprite out of the merged mesh');
            }
            const found = [];
            worldScene.scene.traverse((object) => {
                if (object.name === spec.isolate && object.parent) found.push([object, object.parent]);
            });
            const rebuild = () => {
                worldScene.scene.updateMatrixWorld(false);
                batches.updateMeshes();
            };
            for (const [object, parent] of found) parent.remove(object);
            rebuild();
            const without = grab();
            for (const [object, parent] of found) parent.add(object);
            rebuild();
            const restored = grab();
            debug.renderer.render();
            const drawn = diff(without, restored);
            isolation.pxIsolated = drawn.changed;
            isolation.pxIsolatedMax = drawn.maxDelta;
            // How many objects the read actually took out. Zero means it
            // measured nothing, which is a failure and not a still scene.
            isolation.pxIsolatedFrom = found.length;

            // The sprite's own SILHOUETTE: one bit per pixel, set where taking
            // the sprite out changed the frame. Everything else in the frame is
            // identical between the two renders and cancels exactly, so this
            // mask is the sprite and nothing but the sprite.
            //
            // Comparing the mask against the one `isolateLag` reads ago is what
            // makes "the animation ADVANCES" a pixel measurement: a sprite
            // parked on one frame reproduces its mask bit for bit, an advancing
            // one does not. Measured 2026-09-05, and the reason this exists: a
            // plain frame-to-frame delta of the box passed with the head frozen
            // on frame 0 (51672 px over 300 ms), because the ring, the
            // detonation and the captured units share that box.
            const mask = new Uint8Array(box.width * box.height);
            for (let i = 0, p = 0; i < restored.length; i += 4, p++) {
                let delta = 0;
                for (let c = 0; c < 3; c++) {
                    delta = Math.max(delta, Math.abs(restored[i + c] - without[i + c]));
                }
                mask[p] = delta >= spec.threshold ? 1 : 0;
            }
            if (spec.isolateLag) {
                const masks = (window.__e2eRolling[key + ':mask'] ??= []);
                if (masks.length === spec.isolateLag) {
                    const before = masks[0];
                    if (before.length !== mask.length) {
                        throw new Error(`the isolated mask '${key}' changed size,`
                            + ` ${before.length} -> ${mask.length}`);
                    }
                    let moved = 0;
                    for (let p = 0; p < mask.length; p++) if (mask[p] !== before[p]) moved++;
                    isolation.pxIsolatedMoved = moved;
                } else {
                    isolation.pxIsolatedMoved = null;
                }
                masks.push(mask);
                while (masks.length > spec.isolateLag) masks.shift();
            }
        }
        const out = {
            pxBox: `${box.width}x${box.height}@${box.x},${box.y}`,
            pxTotal: box.width * box.height,
            // What the box would have been with no viewport clamping. The four
            // clamps above (and the `Math.max(1, ...)` floors) can shrink a box
            // near an edge to a strip, which every fraction-of-pxTotal arm then
            // passes weakly instead of failing; the caller asserts on this.
            pxUnclamped: (2 * half) * (2 * half),
            pxLit: lit,
            pxTilePx: Number(tilePx.toFixed(1)),
        };
        // The rolling half, computed off THIS SAME readback whatever the mode:
        // `spec.rollLag` compares the box against the read taken `rollLag`
        // calls ago, i.e. a frame-to-frame delta of the drawn scene rather
        // than a delta against a fixed pre-event baseline. AC-5 needs exactly
        // that (two samples 300 ms apart = a lag of 2 at a 150 ms cadence),
        // and AC-3 needs it as the head's own motion in the ring's box.
        // One render, one readPixels, both numbers -- doubling the readback
        // would double a synchronous GPU stall on every sample.
        const roll = {};
        if (spec.rollLag) {
            const queue = (window.__e2eRolling[key] ??= []);
            if (queue.length === spec.rollLag) {
                if (!sameBox(queue[0].box)) {
                    throw new Error(`the rolling box '${key}' moved,`
                        + ` ${JSON.stringify(queue[0].box)} -> ${JSON.stringify(box)}`);
                }
                const rolled = diff(queue[0].pixels);
                roll.pxRolling = rolled.changed;
                roll.pxRollDelta = rolled.maxDelta;
            } else {
                // Not enough history yet: null, never 0 -- a caller that took
                // "no measurement" for "no change" would read a fresh queue as
                // a still scene.
                roll.pxRolling = null;
                roll.pxRollDelta = null;
            }
            queue.push({ box, pixels });
            while (queue.length > spec.rollLag) queue.shift();
        }
        if (spec.mode === 'store') {
            window.__e2ePixels[key] = { box, pixels };
            return { ...out, ...roll, ...isolation, pxChanged: null, pxMaxDelta: null, pxStored: true };
        }
        const base = window.__e2ePixels[key];
        if (!base) throw new Error(`no pixel baseline was stored for '${key}'`);
        if (!sameBox(base.box)) {
            throw new Error(`the sampled box '${key}' moved, ${JSON.stringify(base.box)} -> ${JSON.stringify(box)}`);
        }
        const against = diff(base.pixels);
        return { ...out, ...roll, ...isolation, pxChanged: against.changed, pxMaxDelta: against.maxDelta };
    };
    return true;
});

/**
 * Leave the local player holding a PERSISTENT Psychic Dominator on `seconds` of
 * timer, whatever the strike phases left behind.
 *
 * Not `readyWeapon`: that one grants `oneTimeOnly`, and
 * `SuperWeaponsTrait.activateSuperWeapon:90` REMOVES such a weapon on firing.
 * AC-9's second half is about what the dish does when the timer RESETS after a
 * shot (`resetTimer`, the else arm at :96), which only a persistent weapon
 * reaches -- and a building left holding no weapon at all is a different
 * behaviour (the ChargedAnimTime divergence), not this one.
 */
const chargeWeapon = (page, special, seconds, status, ticksPerSecond) =>
    page.evaluate(([name, wantSeconds, wantStatus, perSecond]) => {
        const debug = window.__ra2debug;
        const trait = debug.localPlayer.superWeaponsTrait;
        let owned = trait.get(name);
        if (owned?.oneTimeOnly) {
            trait.remove(name);
            owned = undefined;
        }
        if (!owned) {
            owned = debug.game.createSuperWeapon(name, debug.localPlayer);
            trait.add(owned);
        }
        owned.chargeTicks = Math.round(wantSeconds * perSecond);
        owned.status = wantStatus;
        return {
            name: owned.name, oneTimeOnly: owned.oneTimeOnly, status: owned.status,
            chargeTicks: owned.chargeTicks, seconds: Number(owned.getTimerSeconds().toFixed(1)),
            rechargeSeconds: Number((owned.rechargeTicks / perSecond).toFixed(1)),
        };
    }, [special, seconds, status, ticksPerSecond]);

/**
 * AC-10 case A: hand a building to the enemy, the way a capture does.
 *
 * `game.changeObjectOwner` is the call `CaptureBuildingTask.onEnd` makes (and
 * `PsychicDominatorEffect.captureUnits` for the units it takes), so this is
 * the capture path itself rather than a simulation of it. What it proves has
 * to be read off the NEW owner: `SuperWeaponTrait[NotifyOwnerChange.onChange]`
 * offers the weapon to them through `addSuperWeaponToPlayerIfNeeded`, which
 * this lobby's Superweapons=off declines, so `superWeaponTrait.getSuperWeapon`
 * returns undefined for the building afterwards -- the weaponless state. The
 * old owner keeps their own weapon here because they still own the AC-9
 * Dominator (`removeSuperWeaponFromPlayerIfNeeded` checks for another granting
 * building), which the reading states rather than assumes.
 */
const captureBuilding = (page, id) => page.evaluate((objectId) => {
    const debug = window.__ra2debug;
    const object = debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no game object #${objectId}`);
    // The first hostile combatant, resolved the way `spawnOnTile`'s
    // `house: 'enemy'` does (a page.evaluate callback carries no closure, so
    // the four lines are written out rather than imported).
    const enemy = debug.game.playerList.getCombatants().find((candidate) =>
        candidate !== debug.localPlayer && !candidate.isObserver
        && !debug.game.alliances.areAllied(candidate, debug.localPlayer));
    if (!enemy) throw new Error('no enemy house in this skirmish');
    const before = {
        owner: object.owner.name,
        buildingWeapon: !!object.superWeaponTrait?.getSuperWeapon(object),
    };
    debug.game.changeObjectOwner(object, enemy);
    return {
        before,
        owner: object.owner.name,
        // The reading that decides the case: what the NEW owner holds for this
        // building's SuperWeapon= entry.
        buildingWeapon: !!object.superWeaponTrait?.getSuperWeapon(object),
        oldOwnerKeptWeapon: !!debug.localPlayer.superWeaponsTrait?.get(object.rules.superWeapon),
    };
}, id);

/** The enemy house's power ledger, and whether it is in deficit. */
const readEnemyPower = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const enemy = debug.game.playerList.getCombatants().find((candidate) =>
        candidate !== debug.localPlayer && !candidate.isObserver
        && !debug.game.alliances.areAllied(candidate, debug.localPlayer));
    if (!enemy) throw new Error('no enemy house in this skirmish');
    const trait = enemy.powerTrait;
    if (!trait) throw new Error(`the enemy house ${enemy.name} has no powerTrait`);
    const state = trait.debugGetState();
    return { house: enemy.name, power: state.power, drain: state.drain,
        spare: state.power - state.drain, low: trait.isLowPower() };
});

/**
 * AC-10 case B's shut-dish reference: give the enemy the super weapon their
 * Dominator grants nowhere else, on a timer well above `60 x ChargedAnimTime`.
 *
 * That is the other edge of the same arm -- a weapon appearing under a building
 * already in the weaponless loop reads as leaving the charge window, so the
 * dish lowers (SuperAnimFour) and shuts (SuperAnim). It is what a recapture
 * does, and it is what makes "the pixels differ from the shut-dish state"
 * measurable on a building that is open from buildup onwards.
 */
const grantEnemyWeapon = (page, special, seconds, status, perSecond) =>
    page.evaluate(([name, wantSeconds, wantStatus, ticks]) => {
        const debug = window.__ra2debug;
        // The first hostile combatant, resolved the way `spawnOnTile`'s
    // `house: 'enemy'` does (a page.evaluate callback carries no closure, so
    // the four lines are written out rather than imported).
    const enemy = debug.game.playerList.getCombatants().find((candidate) =>
        candidate !== debug.localPlayer && !candidate.isObserver
        && !debug.game.alliances.areAllied(candidate, debug.localPlayer));
    if (!enemy) throw new Error('no enemy house in this skirmish');
        const trait = enemy.superWeaponsTrait;
        if (!trait) throw new Error(`the enemy house ${enemy.name} has no superWeaponsTrait`);
        let owned = trait.get(name);
        if (!owned) {
            owned = debug.game.createSuperWeapon(name, enemy);
            trait.add(owned);
        }
        owned.chargeTicks = Math.round(wantSeconds * ticks);
        owned.status = wantStatus;
        return { house: enemy.name, name: owned.name, status: owned.status,
            seconds: Number(owned.getTimerSeconds().toFixed(1)) };
    }, [special, seconds, status, perSecond]);

/**
 * One instant of the Dominator BUILDING: its animation slots, the timer that
 * drives them, and the drawing buffer over its foundation.
 *
 * A slot counts as visible only when every ancestor is (`Building.setAnimation`
 * hides a family by flipping the slot object's own `visible`, but an anim inside
 * a hidden building would read as visible without the walk).
 */
const buildingProbe = ([id, activeType, superType, pixelSpec]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const object = game.getObjectById(id);
    if (!object) return { error: `the Dominator building #${id} is gone` };
    const renderable = debug.renderableManager.getRenderableByGameObject(object);
    if (!renderable) return { error: `no renderable for building #${id}` };
    const drawn = (object3d) => {
        for (let node = object3d; node; node = node.parent) {
            if (node.visible === false) return false;
        }
        return true;
    };
    const slots = (type) => (renderable.animObjects.get(type) ?? []).map((slot) => {
        const animation = renderable.animations.get(slot);
        return {
            visible: drawn(slot.get3DObject()),
            state: animation?.getState?.(),
            frame: animation?.getCurrentFrame?.(),
        };
    });
    const active = slots(activeType);
    const dish = slots(superType);
    const weapon = object.superWeaponTrait?.getSuperWeapon(object);
    const pixels = pixelSpec ? window.__e2eReadPixelBox(pixelSpec) : {};
    return {
        ...pixels,
        tick: game.currentTick,
        animType: renderable.currentAnimType,
        health: object.healthTrait.health,
        activeSlots: active.length,
        activeVisible: active.filter((slot) => slot.visible).length,
        superSlots: dish.length,
        // The slot indices that are drawable right now: SuperAnim is 0,
        // SuperAnimTwo 1, SuperAnimThree 2, SuperAnimFour 3.
        dishVisible: dish.map((slot, index) => (slot.visible ? index : -1)).filter((index) => index >= 0),
        dishFrames: dish.map((slot) => slot.frame),
        hasWeapon: !!weapon,
        timerSeconds: weapon ? Number(weapon.getTimerSeconds().toFixed(1)) : null,
    };
};

/**
 * Take one animation slot's 3D object out of the scene graph, or put it back.
 *
 * This is how "the pixels this slot draws" becomes a measurable quantity:
 * `MeshBatchManager.collectMeshes` walks the renderable container with
 * `traverseVisible` every rendered frame, so a detached slot leaves the merged
 * sprite mesh on the next frame and the box over the building loses exactly
 * that slot's pixels.
 *
 * Detaching rather than flipping `visible`: `Building.update`'s per-frame anim
 * loop writes `visible` back for any slot whose animation is DELAYED
 * (Building.ts:630-634), and a slot silently restored between the toggle and
 * the read would make the measurement report zero -- a false RED, or worse, a
 * threshold tuned against a number that means nothing. Nothing writes
 * `parent`, so the detach holds until this function undoes it.
 */
const setSlotAttached = (page, id, animType, index, attached) =>
    page.evaluate(([objectId, type, slot, want]) => {
        const debug = window.__ra2debug;
        const object = debug.game.getObjectById(objectId);
        if (!object) throw new Error(`no game object #${objectId}`);
        const renderable = debug.renderableManager.getRenderableByGameObject(object);
        if (!renderable) throw new Error(`no renderable for #${objectId}`);
        const anim = (renderable.animObjects.get(type) ?? [])[slot];
        if (!anim) throw new Error(`#${objectId} has no anim slot ${slot} of type ${type}`);
        const object3d = anim.get3DObject();
        const parents = (window.__e2eDetached ??= new Map());
        if (want) {
            const parent = parents.get(object3d);
            if (parent) {
                parent.add(object3d);
                parents.delete(object3d);
            }
            return { attached: !!object3d.parent, restored: !!parent };
        }
        if (!object3d.parent) return { attached: false, restored: false };
        parents.set(object3d, object3d.parent);
        object3d.parent.remove(object3d);
        return { attached: !!object3d.parent, restored: false };
    }, [id, animType, index, attached]);

const BUILDING_COLUMNS = ['t', 'tick', 'timerSeconds', 'animType', 'activeSlots', 'activeVisible',
    'superSlots', 'dishVisible', 'dishFrames', 'pxChanged', 'pxMaxDelta'];

/** The slot indices seen drawable anywhere in a series. */
const dishSlotsSeen = (rows) =>
    [...new Set(rows.flatMap((row) => row.dishVisible))].sort((a, b) => a - b);

/**
 * One instant of the whole render chain, read three ways on purpose.
 *
 * `renderables` is the container's own list (`RenderableManager
 * .getRenderableContainer().getChildren()`), where `getShpFile()` is undefined
 * exactly in candidate B and `animationRunner` is undefined with it -- so an
 * imageless anim shows as `withImage: 0, frames: [null]` rather than as an
 * absence. `scene` is the traversal `disc-drain` uses for `anim_DISKRAY`:
 * ancestor visibility, because an object whose parent is invisible is named in
 * the graph and drawn nowhere.
 */
const strikeProbe = ([firstName, secondName, pixelSpec, ringSpec]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const container = debug.renderableManager.getRenderableContainer();
    const children = container.getChildren();

    const readRenderables = (name) => {
        const anims = children.filter((child) => child.name === name);
        return {
            count: anims.length,
            withImage: anims.filter((anim) => anim.getShpFile?.() !== undefined && anim.getShpFile?.() !== null).length,
            // A read of `Anim`'s PRIVATE `animationRunner` (Anim.ts:67): it only
            // works because the dev server serves unmangled TS. Under a mangling
            // build this goes undefined and AC-5 reads null frames -- that is a
            // build change, not a regression in the anim.
            frames: anims.map((anim) => anim.animationRunner?.getCurrentFrame?.() ?? null),
        };
    };

    const readScene = (objectName) => {
        let total = 0;
        let visible = 0;
        let meshes = 0;
        let position = null;
        debug.worldScene.scene.traverse((object) => {
            if (object.name !== objectName) return;
            total++;
            // An object is only drawn when every ancestor is visible too.
            let shown = true;
            for (let node = object; node; node = node.parent) {
                if (node.visible === false) { shown = false; break; }
            }
            if (shown) visible++;
            // Candidate B's object has no descendant geometry at all.
            let meshCount = 0;
            object.traverse((child) => { if (child.isMesh || child.isSprite) meshCount++; });
            meshes = Math.max(meshes, meshCount);
            if (!position) position = [object.position.x, object.position.y, object.position.z];
        });
        return { total, visible, meshes, position };
    };

    const readPixelBox = (spec) => window.__e2eReadPixelBox(spec);

    const first = readRenderables(firstName);
    const second = readRenderables(secondName);
    const firstScene = readScene(`anim_${firstName}`);
    const secondScene = readScene(`anim_${secondName}`);
    // AC-5 rides on the strike box: isolate the head and keep its silhouette,
    // so the criterion reads the head's own advance and not the strike's.
    const pixels = pixelSpec
        ? readPixelBox(first.count > 0
            ? { ...pixelSpec, isolate: `anim_${firstName}`, isolateLag: pixelSpec.rollLag }
            : pixelSpec)
        : {};
    // AC-3's own box, read on the same schedule and reported under `rg*`.
    // While the head is in the scene and the ring is NOT, this call stores --
    // so the baseline ends up being the last head-only frame before the ring
    // appears -- and diffs against it from the sample the ring arrives on.
    // `rollLag: 1` on the same box gives the head's own frame-to-frame motion,
    // which is the control the ring's delta has to beat: there is no ring-only
    // window to read (the head runs ~3 s and the ring's 0.6-1.65 s sits inside
    // it), so the ring is measured as what changes ON TOP of a head that was
    // already there.
    let ring = {};
    if (ringSpec) {
        // The window is the ring's EVENT, not the ring's renderable. Keying it
        // on `second.count > 0` would make the measurement conditional on the
        // very thing it is trying to prove: with the ring suppressed there is
        // no ring sample, so there is no reading, and the criterion cannot be
        // watched to fail on its pixel arm. The event is AC-3's own precondition
        // (asserted separately, and it fires whether or not anything is drawn),
        // so from the tick it is dispatched the box is diffed rather than
        // re-stored -- a suppressed ring then reads as "the head alone", which
        // is exactly the number the threshold has to reject.
        const ringFired = (window.__e2eDom?.events ?? []).some((seen) => seen.name === secondName);
        const headOnly = first.count > 0 && !ringFired;
        const haveBase = window.__e2ePixels[ringSpec.key] !== undefined;
        const read = readPixelBox({
            ...ringSpec,
            mode: headOnly || !haveBase ? 'store' : 'diff',
            // Only once the ring has fired: the isolation read costs two extra
            // renders and two readbacks, and before the event there is nothing
            // of that name to take out.
            isolate: ringFired ? `anim_${secondName}` : undefined,
        });
        ring = Object.fromEntries(Object.entries(read).map(([name, value]) => ['rg' + name.slice(2), value]));
    }
    return {
        ...pixels,
        ...ring,
        tick: game.currentTick,
        events: window.__e2eDom?.events.length ?? 0,
        headCount: first.count, headImaged: first.withImage, headFrame: first.frames[0] ?? null,
        headTotal: firstScene.total, headVisible: firstScene.visible, headMeshes: firstScene.meshes,
        headPos: firstScene.position,
        ringCount: second.count, ringImaged: second.withImage, ringFrame: second.frames[0] ?? null,
        ringTotal: secondScene.total, ringVisible: secondScene.visible, ringMeshes: secondScene.meshes,
    };
};

const COLUMNS = ['t', 'tick', 'events', 'headCount', 'headImaged', 'headFrame', 'headVisible',
    'headMeshes', 'ringCount', 'ringImaged', 'ringFrame', 'ringVisible', 'ringMeshes'];

/** Distance from a scene object to the world centre of the tile it was fired at. */
const centreDelta = (position, tile) => {
    const want = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z ?? 0);
    return Math.hypot(position[0] - want.x, position[1] - want.y, position[2] - want.z);
};

/** Reveal a bare tile (no cast member sits on it) and report whether it took. */
const revealTile = (page, tile) => revealCast(page, [], { extraTiles: [{ rx: tile.rx, ry: tile.ry }] });

/** The first sample at which the named animation was in the scene AND drawable. */
const firstVisible = (rows, key) => rows.find((row) => row[key] > 0) ?? null;

export async function run({ page, config, expect, table, section, log }) {
    const multiplier = await page.evaluate(() => window.__ra2debug.game.speed.value);
    log(`  game speed ${config.gameSpeed} (E2E_GAME_SPEED; x${multiplier} = ${multiplier * 15} ticks/s);`
        + ` polling every ${POLL_MS} ms, ${POLLS} times per phase`);

    const anims = await readAnimNames(page);
    log(`  [General] DominatorFirstAnim=${anims.first} DominatorSecondAnim=${anims.second}`
        + ` DominatorFireAtPercentage=${anims.fireAtPercentage} DominatorCaptureRange=${anims.captureRange}`);
    expect(!!anims.first && !!anims.second,
        'the rules name both Dominator animations (PsyDom::Start bails out without them)', anims);

    section('cast: an enemy Psychic Amplifier and an enemy Rhino a short way from the MCV');
    const anchor = await mcvTile(page);
    const building = await spawnBuildingNear(page, TARGET_BUILDING, anchor,
        [[7, -3], [8, -3], [-8, -3], [7, 4], [-8, 4], [8, 0], [-9, 0]]);
    const targetTile = {
        rx: building.tile.rx, ry: building.tile.ry,
        z: await tileZ(page, building.tile),
    };
    // Diagonally off the building's origin: 1.41 cells, which the capture sweep
    // keeps at DominatorCaptureRange=1 (the centre is within range + 0.5), so the
    // strike has a visible consequence next to the animation it plays. Its cell
    // is also phase 2's target, so the two phases strike different tiles and the
    // table shows the cell comes from the click rather than from a constant.
    const vehicle = await spawnOnTile(page, TARGET_VEHICLE, ObjectType.Vehicle,
        { rx: targetTile.rx - 1, ry: targetTile.ry + 1 }, { house: 'enemy' });
    if (vehicle.error) throw new Error(`could not place ${TARGET_VEHICLE}: ${vehicle.error}`);
    log(`  building ${JSON.stringify(building)}  vehicle ${JSON.stringify(vehicle)}`);
    const keys = await registerCast(page, { building: building.id, vehicle: vehicle.id });
    log(`  cast keys ${keys.join(', ')}`);

    const revealed = await revealCast(page, null, { extraTiles: [targetTile] });
    expect(revealed.clear, 'the target building, the vehicle and the struck tile are out of the shroud', revealed);
    const framed = await frameCast(page, null, { extraTiles: [targetTile] });
    expect(framed.visible, 'every actor and the struck tile are on screen', framed);
    await markAction(page, {
        caption: `dominator-strike\nthe scene: an enemy Psychic Amplifier and a Rhino at ${targetTile.rx},${targetTile.ry}`
            + `\nnext: AC-7 samples the drawing buffer over that cell`,
    });

    // AC-7's box: the struck cell's world centre, projected at sample time.
    const strikeWorld = Coords.tile3dToWorld(targetTile.rx + 0.5, targetTile.ry + 0.5, targetTile.z);
    const pixelSpec = {
        at: [strikeWorld.x, strikeWorld.y, strikeWorld.z],
        radiusTiles: PIXEL_RADIUS_TILES, threshold: PIXEL_DELTA, mode: 'diff',
        // AC-5 rides on the same readback: `pxRolling` is this box against the
        // read taken ROLL_LAG polls (300 ms) earlier.
        rollLag: ROLL_LAG,
    };
    // AC-3's box: the same cell, tighter, on its own baseline key. The probe
    // decides store-vs-diff per sample (last head-only frame vs the ring window).
    const ringSpec = {
        at: [strikeWorld.x, strikeWorld.y, strikeWorld.z],
        radiusTiles: RING_RADIUS_TILES, threshold: PIXEL_DELTA, key: 'ring', rollLag: 1,
    };

    const summary = [];
    const startedAt = Date.now();
    const startTick = await page.evaluate(() => window.__ra2debug.game.currentTick);

    /** Fire once, sample the whole chain, and reduce the series to the facts the ACs need. */
    const measure = async (label, fire, tile, pixel = null, ring = null) => {
        await installSpy(page, EventType.TriggerAnim);
        const armed = await readyWeapon(page, SPECIAL, SuperWeaponStatus.Ready);
        expect(armed.isReady, `${label}: the Dominator is Ready before firing`, armed);
        const firedAtTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        await fire();
        const rows = await sample(page, strikeProbe,
            { every: POLL_MS, times: POLLS, arg: [anims.first, anims.second, pixel, ring] });
        const events = await spyEvents(page);
        await disposeSpy(page);

        const headEvent = events.find((event) => event.name === anims.first) ?? null;
        const ringEvent = events.find((event) => event.name === anims.second) ?? null;
        const headSeen = firstVisible(rows, 'headVisible');
        const ringSeen = firstVisible(rows, 'ringVisible');
        const withHead = rows.filter((row) => row.headCount > 0);
        // AC-5: two samples FRAME_GAP polls (300 ms) apart, both holding the head.
        const frameMoves = rows
            .map((row, index) => ({ row, next: rows[index + FRAME_GAP] }))
            .filter(({ row, next }) => next && row.headFrame !== null && next.headFrame !== null)
            .map(({ row, next }) => ({ from: row.headFrame, to: next.headFrame, at: row.t }));
        const advanced = frameMoves.filter((move) => move.from !== move.to);
        const delta = headSeen?.headPos ? centreDelta(headSeen.headPos, tile) : null;

        summary.push({
            phase: label, firedAtTick,
            headEventTick: headEvent?.tick ?? null,
            headEventLagTicks: headEvent ? headEvent.tick - firedAtTick : null,
            ringEventTick: ringEvent?.tick ?? null,
            headVisibleAt: headSeen?.t ?? null, headMaxVisible: Math.max(0, ...rows.map((row) => row.headVisible)),
            headImaged: Math.max(0, ...rows.map((row) => row.headImaged)),
            headMeshes: Math.max(0, ...rows.map((row) => row.headMeshes)),
            ringVisibleAt: ringSeen?.t ?? null, ringMaxVisible: Math.max(0, ...rows.map((row) => row.ringVisible)),
            ringImaged: Math.max(0, ...rows.map((row) => row.ringImaged)),
            centreDelta: delta === null ? null : Number(delta.toFixed(1)),
            frameAdvances: advanced.length, framePairs: frameMoves.length,
            headSamples: withHead.length,
        });
        return { rows, events, headEvent, ringEvent, headSeen, ringSeen, frameMoves, advanced, delta, firedAtTick, tile };
    };

    await installPixelReader(page);
    section('AC-7 baseline: the drawing buffer over the struck cell, before the shot');
    await caption(page, 'dominator-strike\nAC-7 baseline: reading the drawing buffer'
        + `\nover cell ${targetTile.rx},${targetTile.ry} (gl.readPixels)`);
    const baseline = await page.evaluate(strikeProbe,
        [anims.first, anims.second, { ...pixelSpec, mode: 'store' }, ringSpec]);
    const litFraction = baseline.pxLit / baseline.pxTotal;
    const boxFraction = baseline.pxTotal / baseline.pxUnclamped;
    log(`  box ${baseline.pxBox} (${baseline.pxTotal} px of ${baseline.pxUnclamped} unclamped,`
        + ` ${(100 * boxFraction).toFixed(1)} %; ${baseline.pxTilePx} device px per tile);`
        + ` lit ${baseline.pxLit} (${(100 * litFraction).toFixed(1)} %)`);
    // The other half of the reader validation: a box clamped away by the
    // viewport still passes every fraction arm, on far fewer pixels than the
    // numbers those arms were measured on.
    expect(boxFraction >= MIN_BOX_FRACTION,
        `AC-7 reader: the box is not clamped away by the viewport (>= ${100 * MIN_BOX_FRACTION} % of the requested box)`,
        { box: baseline.pxBox, total: baseline.pxTotal, unclamped: baseline.pxUnclamped,
            fraction: Number(boxFraction.toFixed(3)) });
    // The reader is validated on the scene we KNOW is drawn -- terrain, the
    // building, the Rhino -- before anything is asserted from it. An all-black
    // box is the `page.screenshot` failure mode, and it would make AC-7 either
    // vacuously red or vacuously green.
    expect(litFraction >= MIN_LIT_FRACTION,
        `AC-7 reader: the baseline box is lit terrain, not black (>= ${100 * MIN_LIT_FRACTION} % non-black)`,
        { box: baseline.pxBox, total: baseline.pxTotal, lit: baseline.pxLit, fraction: Number(litFraction.toFixed(3)) });

    // Ambient motion in the same box with nothing fired: idle building anims,
    // the Rhino, shroud edges. AC-7's threshold has to clear this, not zero.
    const ambientRows = await sample(page, strikeProbe,
        { every: POLL_MS, times: AMBIENT_POLLS, arg: [anims.first, anims.second, pixelSpec, ringSpec] });
    const ambientPeak = Math.max(...ambientRows.map((row) => row.pxChanged));
    // How much the untouched scene moves between two reads 300 ms apart.
    // Reported next to AC-5, never asserted on: it was AC-5's control until
    // 2026-09-05, when a head frozen on frame 0 was measured clearing 3x it.
    const ambientRollPeak = Math.max(0,
        ...ambientRows.map((row) => row.pxRolling).filter((value) => value !== null));
    table('  AC-7: the untouched scene against its own baseline', ambientRows,
        ['t', 'tick', 'pxChanged', 'pxMaxDelta', 'pxRolling', 'rgRolling', 'headCount']);
    // AC-3's box gets the same two reader validations AC-7's box gets: a box
    // clamped to a strip, or a black one, would make the ring's numbers
    // meaningless rather than red.
    const ringBase = ambientRows.at(-1);
    const ringLitFraction = ringBase.rgLit / ringBase.rgTotal;
    const ringBoxFraction = ringBase.rgTotal / ringBase.rgUnclamped;
    log(`  AC-3 box ${ringBase.rgBox} (${ringBase.rgTotal} px of ${ringBase.rgUnclamped} unclamped,`
        + ` ${(100 * ringBoxFraction).toFixed(1)} %); lit ${ringBase.rgLit}`
        + ` (${(100 * ringLitFraction).toFixed(1)} %)`);
    expect(ringBoxFraction >= MIN_RING_BOX_FRACTION,
        `AC-3 reader: the ring's box is whole, not clamped by the viewport`
        + ` (>= ${100 * MIN_RING_BOX_FRACTION} % of the requested box). Short of that the strike is`
        + ' partly off camera and the ring cannot be told from the head by pixel count',
        { box: ringBase.rgBox, total: ringBase.rgTotal, unclamped: ringBase.rgUnclamped,
            fraction: Number(ringBoxFraction.toFixed(3)) });
    expect(ringLitFraction >= MIN_LIT_FRACTION,
        `AC-3 reader: the ring's box is lit terrain, not black (>= ${100 * MIN_LIT_FRACTION} % non-black)`,
        { box: ringBase.rgBox, total: ringBase.rgTotal, lit: ringBase.rgLit });

    section(`phase 1 (AC-1..AC-5, AC-7): fired through ActionsApi at ${targetTile.rx},${targetTile.ry}`);
    await caption(page, `dominator-strike\nphase 1: fired through ActionsApi at ${targetTile.rx},${targetTile.ry}`
        + `\nAC-1 the ${anims.first} TriggerAnim event`);
    const one = await measure('ActionsApi', () => page.evaluate(([type, rx, ry]) => {
        window.__ra2debug.actionsApi.activateSuperWeapon(type, { rx, ry });
        return true;
    }, [SuperWeaponType.PsychicDominator, targetTile.rx, targetTile.ry]), targetTile, pixelSpec, ringSpec);
    table('  phase 1: the chain, sampled every 150 ms', one.rows.slice(0, 40),
        [...COLUMNS, 'pxChanged', 'pxMaxDelta', 'pxRolling', 'rgChanged', 'rgRolling']);

    expect(one.headEvent !== null && one.headEvent.tick - one.firedAtTick <= TICKS_PER_SECOND,
        `AC-1: a TriggerAnim carrying ${anims.first} within one second of the activation`,
        { firedAtTick: one.firedAtTick, event: one.headEvent, events: one.events });
    expect(one.headEvent.rx === targetTile.rx && one.headEvent.ry === targetTile.ry,
        'AC-1: the event names the tile the Dominator was fired at',
        { event: one.headEvent, target: targetTile });

    await caption(page, `dominator-strike\nphase 1 · AC-2 the head (${anims.first}) is a visible renderable`);
    expect(one.headSeen !== null,
        `AC-2: anim_${anims.first} is in the world scene, visible through every ancestor`,
        { total: one.rows.map((row) => row.headTotal).join(''), visible: one.rows.map((row) => row.headVisible).join('') });
    expect(one.rows.some((row) => row.headImaged > 0),
        `AC-2: the ${anims.first} renderable carries an SHP (getShpFile() is defined -- candidate B would leave it undefined)`,
        { imaged: one.rows.map((row) => row.headImaged).join(''), counts: one.rows.map((row) => row.headCount).join('') });
    expect(one.rows.some((row) => row.headMeshes > 0),
        `AC-2: and it holds drawable geometry, not just a named Object3D`,
        { meshes: one.rows.map((row) => row.headMeshes).join('') });

    await caption(page, `dominator-strike\nphase 1 · AC-3 the ring (${anims.second}) fires and is visible`);
    expect(one.ringEvent !== null, `AC-3: the strike dispatched the ${anims.second} event`, { events: one.events });
    expect(one.ringSeen !== null,
        `AC-3: anim_${anims.second} is in the world scene, visible through every ancestor`,
        { total: one.rows.map((row) => row.ringTotal).join(''), visible: one.rows.map((row) => row.ringVisible).join('') });
    expect(one.rows.some((row) => row.ringImaged > 0),
        `AC-3: the ${anims.second} renderable carries an SHP`,
        { imaged: one.rows.map((row) => row.ringImaged).join('') });

    await caption(page, `dominator-strike\nphase 1 · AC-3 the ring's OWN pixels: its box against`
        + '\nthe last head-only frame (gl.readPixels)');
    // AC-3's pixel half. There is NO ring-only window to read, and saying so is
    // part of the criterion: [PDFXCLD] runs ~3 s from the shot, [PDFXLOC]
    // starts at DominatorFireAtPercentage=20 of it and runs ~1 s, so every
    // frame the ring is drawn on has the head drawn on it too. The ring is
    // therefore measured as what it adds ON TOP of a head that was already
    // there -- the box is baselined on the last head-only sample (the probe
    // re-stores while `headCount > 0 && ringCount === 0`, so the baseline is
    // one poll old when the ring arrives) and diffed over the ring's first
    // RING_EARLY polls.
    //
    // The control is the head's own frame-to-frame motion in that same box
    // (`rgRolling`, lag 1 = 150 ms), over head-only samples that had a head in
    // the previous sample too -- the sample the head ARRIVES on is a whole
    // sprite appearing and is not head motion.
    const ringIndex = one.rows.findIndex((row) => row.rgChanged != null);
    const ringRows = ringIndex < 0 ? [] : one.rows.slice(ringIndex, ringIndex + RING_EARLY);
    const isolatedPeak = Math.max(0, ...ringRows.map((row) => row.rgIsolated ?? 0));
    const isolatedFrom = Math.max(0, ...ringRows.map((row) => row.rgIsolatedFrom ?? 0));
    // The control: the head's own 150 ms motion in that same box over the
    // samples BEFORE the ring fired, excluding the sample the head arrives on
    // (a whole sprite appearing is not head motion).
    const headMotion = one.rows
        .filter((row, index) => row.headCount > 0 && row.rgChanged == null
            && index > 0 && one.rows[index - 1].headCount > 0 && row.rgRolling != null)
        .map((row) => row.rgRolling);
    const ringPeak = Math.max(0, ...ringRows.map((row) => row.rgChanged));
    const ringTotal = ringRows[0]?.rgTotal ?? ringBase.rgTotal;
    const headMotionPeak = Math.max(0, ...headMotion);
    const ringFloor = Math.round(ringTotal * MIN_RING_FRACTION);
    log(`  AC-3: over the ${ringRows.length} polls from the ${anims.second} event, taking`
        + ` anim_${anims.second} out of the frame and putting it back changes`
        + ` ${JSON.stringify(ringRows.map((row) => row.rgIsolated ?? null))} px of ${ringTotal}`
        + ` (peak ${(100 * isolatedPeak / ringTotal).toFixed(1)} %, ${isolatedFrom} object(s) taken out);`
        + ` threshold ${ringFloor} px.`
        + ` For contrast, the same box against the frame before the event moved`
        + ` ${ringPeak} px and the head alone moves up to ${headMotionPeak} px per poll --`
        + ' which is why the criterion does not rest on those two numbers');
    expect(ringRows.length > 0,
        'AC-3: the ring event fired inside the sampled window, so its box was read while it played',
        { ringIndex, ringCounts: one.rows.map((row) => row.ringCount).join('') });
    expect(isolatedFrom > 0,
        `AC-3: the isolation read had an anim_${anims.second} to take out of the frame`
        + ' (nothing taken out means nothing was measured, which is a failure, not a still scene)',
        { isolatedFrom, series: ringRows.map((row) => row.rgIsolatedFrom ?? null) });
    expect(isolatedPeak >= ringFloor,
        `AC-3: the ring DRAWS -- removing anim_${anims.second} from the frame and putting it back,`
        + ` inside one synchronous task so nothing else can differ, changes >= ${ringFloor} px`
        + ` (${(100 * MIN_RING_FRACTION).toFixed(0)} % of its ${ringBase.rgBox} box)`,
        { box: ringBase.rgBox, total: ringTotal,
            isolatedSeries: ringRows.map((row) => row.rgIsolated ?? null),
            isolatedPeak, isolatedFrom, required: ringFloor,
            maxDelta: Math.max(0, ...ringRows.map((row) => row.rgIsolatedMax ?? 0)),
            forContrast: { vsFrameBeforeTheEvent: ringPeak, headAloneMotionPeak: headMotionPeak } });

    await caption(page, 'dominator-strike\nphase 1 · AC-4 the head sits on the struck tile');
    expect(one.delta !== null && one.delta <= HALF_TILE,
        `AC-4: anim_${anims.first} is within half a tile (${HALF_TILE}) of the struck cell's world centre`,
        { position: one.headSeen?.headPos, tile: targetTile, delta: one.delta, tolerance: HALF_TILE });

    await caption(page, `dominator-strike\nphase 1 · AC-5 the ${anims.first} animation advances:`
        + '\nthe DRAWN pixels differ between two frames 300 ms apart');
    // AC-5's primary evidence is the pixels, not the counter. The counter is a
    // read of `Anim`'s PRIVATE `animationRunner` (see `strikeProbe`), which
    // only exists because the dev server serves unmangled TS -- and a counter
    // that increments proves the runner is running, not that anything on the
    // screen changed. `pxRolling` is the same box AC-7 uses, differenced
    // against the read taken ROLL_LAG polls (300 ms) earlier: a head that is
    // drawn but frozen leaves the ambient number and nothing more.
    const rollWindow = one.rows.filter((row, index) =>
        row.pxIsolatedMoved != null && index >= ROLL_LAG
        && row.headCount > 0 && one.rows[index - ROLL_LAG].headCount > 0);
    const movedPeak = Math.max(0, ...rollWindow.map((row) => row.pxIsolatedMoved));
    const isolatedPeakHead = Math.max(0, ...one.rows.map((row) => row.pxIsolated ?? 0));
    const rollTotal = rollWindow[0]?.pxTotal ?? baseline.pxTotal;
    const rollFloor = Math.round(rollTotal * MIN_ROLL_FRACTION);
    // Kept for the record, NOT asserted on: the same box's plain frame-to-frame
    // delta. It is the reading this criterion used to carry, and it is worth
    // printing next to the honest one -- with the head frozen on frame 0 it
    // still stood at 51672 px, because the ring, the detonation and the
    // captured units are drawn in the same box.
    const rollPeak = Math.max(0, ...one.rows
        .filter((row, index) => row.pxRolling != null && index >= ROLL_LAG
            && row.headCount > 0 && one.rows[index - ROLL_LAG].headCount > 0)
        .map((row) => row.pxRolling));
    log(`  AC-5: the head's own silhouette (the box with anim_${anims.first} taken out against`
        + ` the box with it in, ${isolatedPeakHead} px at its largest) differs from the one`
        + ` ${ROLL_LAG} polls (300 ms) earlier by up to ${movedPeak} px of ${rollTotal}`
        + ` (${(100 * movedPeak / rollTotal).toFixed(1)} %); threshold ${rollFloor} px.`
        + ` For contrast the whole box moves ${rollPeak} px over the same 300 ms, which is`
        + ' the strike, not the head');
    expect(rollWindow.length > 0,
        'AC-5: there are sample pairs 300 ms apart with the head drawn on both',
        { headCounts: one.rows.map((row) => row.headCount).join(''), lag: ROLL_LAG });
    expect(isolatedPeakHead > 0,
        `AC-5: the isolation read has an anim_${anims.first} to take out of the frame`,
        { isolatedPeak: isolatedPeakHead,
            from: one.rows.map((row) => row.pxIsolatedFrom ?? 0).join('') });
    expect(movedPeak >= rollFloor,
        `AC-5: the head's DRAWN silhouette differs between two frames 300 ms apart by`
        + ` >= ${rollFloor} px (${(100 * MIN_ROLL_FRACTION).toFixed(0)} % of the box). The mask is`
        + ' the frame with the head against the frame without it, taken inside one synchronous'
        + ' task, so a head parked on one frame reproduces it bit for bit',
        { box: baseline.pxBox, total: rollTotal, movedPeak,
            movedSeries: rollWindow.map((row) => row.pxIsolatedMoved),
            isolatedPeak: isolatedPeakHead, required: rollFloor,
            forContrast: { wholeBoxOver300ms: rollPeak, untouchedScene: ambientRollPeak } });
    expect(one.advanced.length > 0,
        'AC-5 corroboration: the head renderable\'s current frame differs between two samples 300 ms apart',
        { pairs: one.frameMoves.length, advanced: one.advanced.length, moves: one.frameMoves.slice(0, 12) });

    await caption(page, 'dominator-strike\nphase 1 · AC-7 the canvas over the struck cell changes'
        + '\nwhile the head plays (gl.readPixels vs the pre-shot baseline)');
    const headWindow = one.rows.filter((row) => row.t <= HEAD_WINDOW_S);
    const strikePeak = Math.max(0, ...headWindow.map((row) => row.pxChanged));
    const strikeTotal = headWindow[0]?.pxTotal ?? baseline.pxTotal;
    // Everything is a fraction of the box that was really read: the box is
    // clamped to the viewport, so its size is a property of where the strike
    // landed, not a constant.
    const ambientFraction = ambientPeak / strikeTotal;
    expect(ambientFraction <= MAX_AMBIENT_FRACTION,
        `AC-7: the pre-shot scene is quiet enough for the ratio to mean anything`
        + ` (ambient ${(ambientFraction * 100).toFixed(1)} % of the box, cap`
        + ` ${(MAX_AMBIENT_FRACTION * 100).toFixed(1)} %)`,
        { ambientPeak, box: baseline.pxBox, total: strikeTotal,
            ambientSeries: ambientRows.map((row) => row.pxChanged) });
    const floor = Math.round(strikeTotal
        * Math.max(MIN_CHANGED_FRACTION, ambientFraction * AMBIENT_FACTOR));
    log(`  AC-7: ambient peak ${ambientPeak} px (${(ambientFraction * 100).toFixed(1)} %),`
        + ` strike peak ${strikePeak} px of ${strikeTotal} (${(strikePeak / strikeTotal * 100).toFixed(1)} %);`
        + ` threshold ${floor} px = ${(Math.max(MIN_CHANGED_FRACTION, ambientFraction * AMBIENT_FACTOR) * 100).toFixed(1)} %`
        + ` = max(${(MIN_CHANGED_FRACTION * 100).toFixed(0)} %, ${AMBIENT_FACTOR}x ambient) of the box`);
    expect(strikePeak >= floor,
        `AC-7: the drawing buffer over cell ${targetTile.rx},${targetTile.ry} differs from its pre-shot`
        + ` baseline by >= ${floor} px while the head plays (ambient peak ${ambientPeak} px)`,
        {
            box: baseline.pxBox, total: strikeTotal, threshold: PIXEL_DELTA,
            ambientPeak, ambientSeries: ambientRows.map((row) => row.pxChanged),
            strikePeak, strikeSeries: headWindow.map((row) => row.pxChanged),
            maxDelta: Math.max(0, ...headWindow.map((row) => row.pxMaxDelta)),
            required: floor,
        });

    section('phase 2 (AC-1..AC-3): fired through the armed cursor, the way the sidebar cameo does');
    await caption(page, 'dominator-strike\nphase 2: armed cursor + a real canvas click\nAC-1 · AC-2 · AC-3');
    // Make it Ready first (see readyWeapon): a request for a weapon that is not
    // Ready is dropped in silence, and the "no event" would then be ours.
    const recharged = await readyWeapon(page, SPECIAL, SuperWeaponStatus.Ready);
    log(`  the Dominator was ${recharged.granted ? 're-granted (phase 1 consumed the one-time weapon)' : 'recharged'}`);
    expect(recharged.isReady,
        'the Dominator is Ready again before the cursor route fires', recharged);
    const armedMode = await page.evaluate((special) => {
        const debug = window.__ra2debug;
        const rules = debug.game.rules.getSuperWeapon(special);
        debug.gameScreen.playerUi.activateSpecialMode(rules);
        const mode = debug.worldInteraction.getMode();
        return { armed: mode?.superWeaponType === rules.type, type: rules.type };
    }, SPECIAL);
    expect(armedMode.armed, 'the Psychic Dominator special mode is armed', armedMode);

    // Aim at the Rhino's cell: a cast member, so it is framed and lit, and the
    // strike happens where a watcher is already looking.
    const aimedAt = { rx: vehicle.tile.rx, ry: vehicle.tile.ry };
    const hover = await hoverOnTile(page, aimedAt);
    // The cursor is on a canvas point, so its cell is on screen whatever it is;
    // the shroud is the part that has to be checked, and the strike is asserted
    // against the cell the cursor really holds.
    const clickTile = { ...hover.tile, z: hover.tile.z ?? await tileZ(page, hover.tile) };
    log(`  cursor at ${JSON.stringify(hover.point)} hovers ${JSON.stringify(hover.tile)}`
        + ` (aimed at the Rhino cell ${JSON.stringify(aimedAt)}: ${hover.onTarget ? 'landed' : 'off by a cell'})`);
    const clickRevealed = await revealTile(page, clickTile);
    expect(clickRevealed.clear, 'the cell under the cursor is out of the shroud', clickRevealed);

    const two = await measure('armed cursor', async () => {
        await page.mouse.click(hover.point.x, hover.point.y);
    }, clickTile);
    table('  phase 2: the chain, sampled every 150 ms', two.rows.slice(0, 40), COLUMNS);

    expect(two.headEvent !== null && two.headEvent.tick - two.firedAtTick <= TICKS_PER_SECOND,
        `AC-1: the cursor route dispatches ${anims.first} within one second of the click`,
        { firedAtTick: two.firedAtTick, event: two.headEvent, events: two.events });
    expect(two.headEvent.rx === clickTile.rx && two.headEvent.ry === clickTile.ry,
        'AC-1: the cursor route strikes the tile that was clicked',
        { event: two.headEvent, clicked: clickTile });
    expect(two.headSeen !== null && two.rows.some((row) => row.headImaged > 0),
        `AC-2: the cursor route puts a visible, imaged anim_${anims.first} in the scene`,
        { visible: two.rows.map((row) => row.headVisible).join(''), imaged: two.rows.map((row) => row.headImaged).join('') });
    expect(two.ringSeen !== null && two.rows.some((row) => row.ringImaged > 0),
        `AC-3: and a visible, imaged anim_${anims.second}`,
        { visible: two.rows.map((row) => row.ringVisible).join(''), imaged: two.rows.map((row) => row.ringImaged).join('') });
    expect(two.delta !== null && two.delta <= HALF_TILE,
        'AC-4: the cursor route centres the head on the clicked cell',
        { position: two.headSeen?.headPos, tile: clickTile, delta: two.delta });

    section('the anims are transient: both are gone once they have played out');
    const after = await sample(page, strikeProbe, {
        every: POLL_MS, times: 40, arg: [anims.first, anims.second, null],
        until: (row) => row.headCount === 0 && row.ringCount === 0,
    });
    const last = after.at(-1);
    // Candidate B's failure mode also shows here: an imageless anim never
    // finishes, so it would sit in the container for the rest of the match.
    expect(last.headCount === 0 && last.ringCount === 0,
        'both transient anims removed themselves when they finished (TransientAnim.update:16)',
        { after: after.length, headCount: last.headCount, ringCount: last.ringCount, tick: last.tick });

    // ------------------------------------------------------------- AC-8, AC-9
    //
    // The strike is only half the report. The other half is the BUILDING: on an
    // idle Dominator the sole moving part is the ActiveAnim blinking light
    // (~30 non-zero px on a 282x204 sprite), and the dish only moves in the last
    // 60 s before the weapon is ready ([YAPPET] ChargedAnimTime=1, read at
    // Building.ts:617-627 -> setAnimation(SUPER_CHARGE_START)). Nothing in the
    // repo exercised that sequence before this phase.
    //
    // The four SUPER slots are artmd's [YAPPET] SuperAnim=YAPPET_E (the closed
    // dish, LoopEnd=1 -- one static frame by design), SuperAnimTwo=YAPPET_F (it
    // rises), SuperAnimThree=YAPPET_G (the ready loop), SuperAnimFour=YAPPET_H
    // (it lowers again); Building.ts:84-92 maps them onto SUPER_CHARGE_START /
    // LOOP / END.
    section("the building (AC-8, AC-9): the Dominator's own four-slot dish sequence");
    const charged = await chargeWeapon(page, SPECIAL, CLOSED_TIMER_S,
        SuperWeaponStatus.Charging, TIMER_TICKS_PER_SECOND);
    log(`  a persistent ${charged.name} on ${charged.seconds} s of ${charged.rechargeSeconds} s`);
    expect(!charged.oneTimeOnly,
        'AC-9 runs on a weapon that survives firing (a oneTimeOnly one is removed instead of reset)', charged);

    const dominator = await spawnBuildingNear(page, DOMINATOR_BUILDING, anchor,
        [[-9, -4], [9, -4], [-9, 4], [9, 4], [-10, 0], [10, 0], [0, -9], [0, 9]], 'local');
    log(`  ${DOMINATOR_BUILDING} ${JSON.stringify(dominator)}`);
    await registerCast(page, { dominator: dominator.id });
    // Far enough that the shot cannot take its own emitter with it: the damage
    // is DominatorDamage over DominatorWarhead's CellSpread (PsychicDominator
    // Effect.fire -> Warhead.detonate).
    const blast = await page.evaluate(() => {
        const rules = window.__ra2debug.game.rules;
        const warhead = rules.getWarhead(rules.general.dominatorWarhead);
        return { warhead: rules.general.dominatorWarhead, cellSpread: warhead.cellSpread,
            damage: rules.general.dominatorDamage };
    });
    const strikeOffset = Math.ceil(blast.cellSpread) + STRIKE_MARGIN_TILES;
    log(`  ${blast.warhead} CellSpread=${blast.cellSpread}, DominatorDamage=${blast.damage}:`
        + ` the demonstration shot lands ${strikeOffset} tiles away`);
    const strikeCell = await firstExistingTile(page, [
        { rx: dominator.tile.rx + strikeOffset, ry: dominator.tile.ry },
        { rx: dominator.tile.rx - strikeOffset, ry: dominator.tile.ry },
        { rx: dominator.tile.rx, ry: dominator.tile.ry + strikeOffset },
        { rx: dominator.tile.rx, ry: dominator.tile.ry - strikeOffset },
    ]);

    const revealedBuilding = await revealCast(page, null, { extraTiles: [strikeCell] });
    expect(revealedBuilding.clear,
        'the Dominator building and the cell it will strike are out of the shroud', revealedBuilding);
    const framedBuilding = await frameCast(page, null, { extraTiles: [strikeCell] });
    expect(framedBuilding.visible,
        'the Dominator building and the struck cell are on screen', framedBuilding);
    await markAction(page, {
        caption: `dominator-strike\nAC-8: the ${DOMINATOR_BUILDING} building, its ActiveAnim and its dish`
            + '\nnext: AC-9 drives the charge timer under 60 s',
    });

    const buildingArg = (pixel) => [dominator.id, AnimationType.ACTIVE, AnimationType.SUPER, pixel];
    /** Sample the building, and throw the page-side error rather than asserting
     *  against a table of undefined columns. */
    const buildingRows = async (pixel, options) => {
        const rows = await sample(page, buildingProbe, { arg: buildingArg(pixel), ...options });
        const broken = rows.find((row) => row.error);
        if (broken) throw new Error(broken.error);
        return rows;
    };

    const settled = await buildingRows(null, { every: BUILDING_POLL_MS, times: 8 });
    table('  the building settling after its buildup', settled, BUILDING_COLUMNS);
    const idle = settled.at(-1);
    expect(idle.activeSlots > 0,
        'AC-8: the building holds its ActiveAnim slots ([YAPPET] ActiveAnim=YAPPET_A)', idle);
    expect(idle.superSlots > 0,
        'AC-8: and its SuperAnim family (SuperAnim..SuperAnimFour = 4 slots)', idle);
    expect(idle.dishVisible.includes(0),
        'AC-8: with the closed dish (SuperAnim, slot 0) drawable through every ancestor', idle);

    // AC-9's box: the Dominator's own foundation, read out of the drawing buffer
    // the same way AC-7 reads the struck cell.
    const buildingWorld = Coords.tile3dToWorld(
        dominator.tile.rx + 0.5, dominator.tile.ry + 0.5, await tileZ(page, dominator.tile));
    const buildingSpec = {
        at: [buildingWorld.x, buildingWorld.y, buildingWorld.z],
        radiusTiles: BUILDING_RADIUS_TILES, threshold: PIXEL_DELTA, key: 'building', mode: 'diff',
    };
    const buildingBase = await page.evaluate(buildingProbe,
        buildingArg({ ...buildingSpec, mode: 'store' }));
    const buildingLit = buildingBase.pxLit / buildingBase.pxTotal;
    const buildingBoxFraction = buildingBase.pxTotal / buildingBase.pxUnclamped;
    log(`  box ${buildingBase.pxBox} (${buildingBase.pxTotal} px of ${buildingBase.pxUnclamped} unclamped,`
        + ` ${(100 * buildingBoxFraction).toFixed(1)} %; ${buildingBase.pxTilePx} device px per tile);`
        + ` lit ${buildingBase.pxLit} (${(100 * buildingLit).toFixed(1)} %)`);
    expect(buildingLit >= MIN_LIT_FRACTION,
        `AC-9 reader: the box over the building is lit, not black (>= ${100 * MIN_LIT_FRACTION} % non-black)`,
        { box: buildingBase.pxBox, total: buildingBase.pxTotal, lit: buildingBase.pxLit });
    expect(buildingBoxFraction >= MIN_BOX_FRACTION,
        `AC-9 reader: the box over the building is not clamped away by the viewport (>= ${100 * MIN_BOX_FRACTION} % of the requested box)`,
        { box: buildingBase.pxBox, total: buildingBase.pxTotal, unclamped: buildingBase.pxUnclamped,
            fraction: Number(buildingBoxFraction.toFixed(3)) });

    await caption(page, `dominator-strike\nAC-9: the timer is at ${charged.seconds} s, above ChargedAnimTime`
        + '\nthe dish stays shut (SuperAnim) -- measuring the idle scene');
    const closedRows = await buildingRows(buildingSpec, { every: BUILDING_POLL_MS, times: AMBIENT_POLLS });
    table('  AC-9: the dish above the charge window, against its own baseline', closedRows, BUILDING_COLUMNS);
    const closedPeak = Math.max(...closedRows.map((row) => row.pxChanged));
    expect(closedRows.every((row) => row.dishVisible.includes(0) && !row.dishVisible.includes(1)),
        'AC-9: above 60 * ChargedAnimTime seconds the closed dish is drawn and the rising one is not',
        { series: closedRows.map((row) => row.dishVisible.join('+')), timer: closedRows.map((row) => row.timerSeconds) });

    // AC-8's pixel half, taken while the building is quiet and the dish is shut.
    // The slot assertions above are scene-graph readings, and this whole task
    // exists because a scene-graph reading stayed green over an empty screen:
    // `useSpriteBatching` is hard-true, so the inspected mesh is excluded from
    // direct rendering and only the merged mesh draws. The only way to know the
    // shut dish reaches the canvas is to take it out and watch the box change.
    //
    // Three reads against ONE baseline, at the same wall interval, so the
    // control and the measurement are comparable: the box with the dish (the
    // scene's own motion over the interval), the box without it (the dish's
    // pixels plus that motion), and the box with it back (the restoration).
    await caption(page, 'dominator-strike\nAC-8: the shut dish\'s OWN pixels -- SuperAnim is'
        + '\ndetached from the scene graph and put back (gl.readPixels)');
    const dishSpec = { ...buildingSpec, key: 'dish' };
    await page.evaluate(buildingProbe, buildingArg({ ...dishSpec, mode: 'store' }));
    await page.waitForTimeout(2 * TOGGLE_SETTLE_MS);
    const dishStill = await page.evaluate(buildingProbe, buildingArg(dishSpec));
    const detached = await setSlotAttached(page, dominator.id, AnimationType.SUPER, 0, false);
    expect(!detached.attached,
        'AC-8: the SuperAnim slot is out of the scene graph for the reference read', detached);
    await page.waitForTimeout(2 * TOGGLE_SETTLE_MS);
    const dishGone = await page.evaluate(buildingProbe, buildingArg(dishSpec));
    const reattached = await setSlotAttached(page, dominator.id, AnimationType.SUPER, 0, true);
    expect(reattached.attached && reattached.restored,
        'AC-8: and it is back in the scene graph afterwards', reattached);
    await page.waitForTimeout(2 * TOGGLE_SETTLE_MS);
    const dishBack = await page.evaluate(buildingProbe, buildingArg(dishSpec));
    const dishFloor = Math.max(Math.round(dishGone.pxTotal * MIN_DISH_FRACTION),
        Math.round(BUILDING_AMBIENT_FACTOR * dishStill.pxChanged));
    log(`  AC-8: over ${2 * TOGGLE_SETTLE_MS} ms the box moves ${dishStill.pxChanged} px with the dish`
        + ` attached; detaching SuperAnim changes ${dishGone.pxChanged} px of ${dishGone.pxTotal}`
        + ` (${(100 * dishGone.pxChanged / dishGone.pxTotal).toFixed(1)} %), and re-attaching it`
        + ` returns to ${dishBack.pxChanged} px; threshold ${dishFloor} px`);
    expect(dishGone.pxChanged >= dishFloor,
        `AC-8: the shut dish draws pixels -- detaching SuperAnim changes >= ${dishFloor} px of the`
        + ` building's box (${(100 * MIN_DISH_FRACTION).toFixed(0)} % of it, and`
        + ` ${BUILDING_AMBIENT_FACTOR}x the ${dishStill.pxChanged} px the same box moves on its own`
        + ` over the same interval)`,
        { box: dishGone.pxBox, total: dishGone.pxTotal, still: dishStill.pxChanged,
            detached: dishGone.pxChanged, reattached: dishBack.pxChanged,
            maxDelta: dishGone.pxMaxDelta, required: dishFloor });
    expect(dishBack.pxChanged <= dishFloor,
        'AC-8: and re-attaching it brings the box back to the state it was baselined in'
        + ' (the measurement is the dish, not a scene that drifted away)',
        { still: dishStill.pxChanged, detached: dishGone.pxChanged, reattached: dishBack.pxChanged,
            bound: dishFloor });
    expect(dishBack.dishVisible.includes(0),
        'AC-8: and the shut dish is drawable through every ancestor again', dishBack);

    await caption(page, 'dominator-strike\nAC-9: the timer drops under 60 s (ChargedAnimTime=1)'
        + '\nthe dish must rise: SuperAnim -> SuperAnimTwo');
    const armed = await chargeWeapon(page, SPECIAL, CHARGING_TIMER_S,
        SuperWeaponStatus.Charging, TIMER_TICKS_PER_SECOND);
    log(`  the timer now reads ${armed.seconds} s (<= 60 * ChargedAnimTime)`);
    const risingRows = await buildingRows(buildingSpec, { every: BUILDING_POLL_MS, times: BUILDING_POLLS });
    table('  AC-9: inside the charge window', risingRows, BUILDING_COLUMNS);
    const risePeak = Math.max(...risingRows.map((row) => row.pxChanged));
    const riseTotal = risingRows[0]?.pxTotal ?? buildingBase.pxTotal;
    // Fractions of the box actually read, not counts: it is clamped to the
    // viewport, so a building near an edge is measured over a smaller box.
    const idleFraction = closedPeak / riseTotal;
    expect(idleFraction <= MAX_BUILDING_IDLE_FRACTION,
        `AC-9: the idle building's box is quiet enough for the ratio to mean anything`
        + ` (idle ${(idleFraction * 100).toFixed(1)} % of the box, cap`
        + ` ${(MAX_BUILDING_IDLE_FRACTION * 100).toFixed(1)} %)`,
        { closedPeak, box: buildingBase.pxBox, total: riseTotal,
            idleSeries: closedRows.map((row) => row.pxChanged) });
    const riseFloor = Math.round(riseTotal
        * Math.max(MIN_CHANGED_BUILDING_FRACTION, idleFraction * BUILDING_AMBIENT_FACTOR));
    log(`  AC-9: idle peak ${closedPeak} px (${(idleFraction * 100).toFixed(1)} %),`
        + ` dish peak ${risePeak} px of ${riseTotal} (${(risePeak / riseTotal * 100).toFixed(1)} %);`
        + ` threshold ${riseFloor} px = max(${(MIN_CHANGED_BUILDING_FRACTION * 100).toFixed(0)} %,`
        + ` ${BUILDING_AMBIENT_FACTOR}x idle) of the box`);
    expect(risingRows.some((row) => row.dishVisible.includes(1)),
        'AC-9: the visible dish slot moves 0 -> 1 once the timer is inside the charge window',
        { series: risingRows.map((row) => row.dishVisible.join('+')),
            animTypes: [...new Set(risingRows.map((row) => row.animType))] });
    expect(risePeak >= riseFloor,
        `AC-9: and the drawing buffer over the building changes by >= ${riseFloor} px while the dish rises`
        + ` (idle peak ${closedPeak} px)`,
        { box: buildingBase.pxBox, idlePeak: closedPeak, idleSeries: closedRows.map((row) => row.pxChanged),
            risePeak, riseSeries: risingRows.map((row) => row.pxChanged), required: riseFloor });

    await caption(page, 'dominator-strike\nAC-9: the shot resets the timer'
        + '\nthe dish must lower (SuperAnimFour) and shut again (SuperAnim)');
    const ready = await chargeWeapon(page, SPECIAL, 0, SuperWeaponStatus.Ready, TIMER_TICKS_PER_SECOND);
    expect(ready.status === SuperWeaponStatus.Ready,
        'the Dominator is Ready before the demonstration shot', ready);
    await page.evaluate(([type, rx, ry]) => {
        window.__ra2debug.actionsApi.activateSuperWeapon(type, { rx, ry });
        return true;
    }, [SuperWeaponType.PsychicDominator, strikeCell.rx, strikeCell.ry]);
    const afterRows = await buildingRows(buildingSpec, {
        every: BUILDING_POLL_MS, times: 60,
        // A row carrying `error` instead of the columns (the building gone) has
        // no dish to read; `buildingRows` throws it as soon as sampling stops,
        // so the stop condition only has to not crash on it.
        until: (row, rows) => rows.some((seen) => seen.dishVisible?.includes(3))
            && row.dishVisible?.includes(0) && !row.dishVisible.includes(1),
    });
    table('  AC-9: after the shot', afterRows, BUILDING_COLUMNS);
    const afterLast = afterRows.at(-1);
    expect(afterLast.health > 0,
        'the demonstration shot did not destroy the building it is measured on', afterLast);
    expect(afterLast.hasWeapon,
        'the shot reset the timer rather than removing the weapon (SuperWeaponsTrait:96)', afterLast);
    expect(dishSlotsSeen(afterRows).includes(3),
        'AC-9: the lowering dish (SuperAnimFour, slot 3) plays after the shot',
        { series: afterRows.map((row) => row.dishVisible.join('+')) });
    expect(afterLast.dishVisible.includes(0) && !afterLast.dishVisible.includes(1),
        'AC-9: and the building comes back to the closed dish (slot 0)',
        { last: afterLast, series: afterRows.map((row) => row.dishVisible.join('+')) });

    // --------------------------------------------------------------- AC-10
    //
    // A superweapon building holding NO super weapon, which is where the user's
    // report actually lands. Two ways in, and both are covered here because
    // they reach the arm from opposite sides:
    //
    //   A  CAPTURED -- the building changes hands while it stands, and its new
    //      owner has no weapon for it (`game.changeObjectOwner`, the call
    //      `CaptureBuildingTask` makes);
    //   B  SUPERWEAPONS OFF -- it never had one, because
    //      `SuperWeaponTrait.addSuperWeaponToPlayerIfNeeded` grants nothing in
    //      this lobby. Every Dominator on an e2e map is in this state.
    //
    // ModEnc, ChargedAnimTime: "this timer does not actually check whether the
    // super weapon exists ... if there is no super weapon from the start, the
    // building will directly enter the SuperAnimThree phase immediately after
    // finishing buildup." SuperAnimThree is slot 2, the open dish looping;
    // holding SuperAnim (slot 0) instead is a dish that never moves again.
    //
    // Both cases assert the slots AND the pixels, and the pixel half is a
    // difference between the open state and the SHUT state of the SAME building
    // in the SAME box -- case A from shut to open (the capture), case B from
    // open to shut (a weapon handed to the enemy, which is the arm's other
    // edge). A scene-graph reading alone would not do: `useSpriteBatching` is
    // hard-true, the inspected mesh is excluded from direct rendering, and only
    // the merged mesh draws.
    section('AC-10: a superweapon building holding no super weapon opens its dish (captured, and superweapons-off)');
    await page.evaluate(() => { window.__ra2debug.game.gameOpts.superWeapons = false; });
    const weaponless = await spawnBuildingNear(page, DOMINATOR_BUILDING, dominator.tile,
        [[4, 4], [-4, 4], [4, -4], [-4, -4], [5, 0], [-5, 0]], 'enemy');
    log(`  case B: ${DOMINATOR_BUILDING} for ${weaponless.house} ${JSON.stringify(weaponless.tile)}`);
    // Anchored on the OTHER Dominator and kept 7 tiles off it: the pixel box is
    // 3 tiles either way, and with the two of them 4 tiles apart case B's open
    // dish looped inside case A's box -- 9292 px of "idle" motion (5.7 %) where
    // a clean box moves 144 px, which tripled case A's threshold for no reason.
    const captured = await spawnBuildingNear(page, DOMINATOR_BUILDING, weaponless.tile,
        [[7, -7], [-7, 7], [9, 0], [0, 9], [-9, 0], [0, -9], [7, 7], [-7, -7]], 'local');
    log(`  case A: ${DOMINATOR_BUILDING} for ${captured.house} ${JSON.stringify(captured.tile)}`
        + ' (it will change hands)');
    // The dish LOOP only runs while the building has power (see POWER_PLANT):
    // an unpowered one has its whole SUPER family paused, which is a property
    // of the scene, not of the arm under test. Pay the enemy's bill first.
    let power = await readEnemyPower(page);
    const plants = [];
    for (let i = 0; i < MAX_POWER_PLANTS && power.spare < POWER_MARGIN; i++) {
        const plant = await spawnBuildingNear(page, POWER_PLANT, dominator.tile,
            [[-8, -8], [8, -8], [-8, 8], [8, 8], [-10, 0], [0, -10], [10, 0], [0, 10],
                [-12, -6], [12, 6], [-6, -12], [6, 12]], 'enemy');
        plants.push(`${plant.tile.rx},${plant.tile.ry}`);
        power = await readEnemyPower(page);
    }
    log(`  ${power.house} power ${power.power} against ${power.drain} drain`
        + ` (${power.spare} spare, low: ${power.low}) after ${plants.length}`
        + ` ${POWER_PLANT} at ${plants.join(' ') || '-'}`);
    expect(power.spare >= POWER_MARGIN && !power.low,
        `AC-10: the enemy has ${POWER_MARGIN} power to spare, so neither Dominator's dish`
        + ' is paused for want of it (an unpowered building pauses its whole SUPER family)',
        power);

    await registerCast(page, { weaponless: weaponless.id, captured: captured.id });
    // Framed ONCE, before either baseline is stored: every pixel box below is
    // projected with this camera, and the reader refuses a box that moved.
    const revealedPair = await revealCast(page);
    expect(revealedPair.clear, 'AC-10: both Dominators are out of the shroud', revealedPair);
    const framedPair = await frameCast(page);
    expect(framedPair.visible, 'AC-10: both Dominators are on screen', framedPair);
    await markAction(page, {
        caption: 'dominator-strike\nAC-10: two Dominators that hold no super weapon'
            + '\ncase A is about to be captured; case B never had one',
    });

    /** The slot-level half of AC-10, identical for both cases. */
    const assertDishOpens = (label, rows) => {
        const last = rows.at(-1);
        expect(!last.hasWeapon, `${label}: the building holds no super weapon`, last);
        // The first samples of a freshly built building are its Buildup
        // (animType BUILDUP, no dish drawable at all): the arm waits for IDLE
        // by design, so the window that has to be unbroken starts where the
        // dish first opens.
        const openedAt = rows.findIndex((row) => row.dishVisible.includes(2));
        expect(openedAt >= 0,
            `${label}: it plays SuperAnimThree (slot 2, the open looping dish) instead of holding the shut SuperAnim`,
            { series: rows.map((row) => row.dishVisible.join('+')),
                animTypes: [...new Set(rows.map((row) => row.animType))] });
        const openWindow = rows.slice(openedAt);
        const openSeconds = openWindow.length * BUILDING_POLL_MS / 1000;
        expect(openSeconds >= WEAPONLESS_MIN_OPEN_S,
            `${label}: the dish is watched for at least ${WEAPONLESS_MIN_OPEN_S} s after it opens`
            + ' (one SuperAnimThree pass plus a SuperAnimFour), not just long enough to see it open',
            { openedAt, samples: openWindow.length, seconds: openSeconds });
        const shutRows = openWindow.filter((row) =>
            !row.dishVisible.includes(2) || row.dishVisible.includes(0));
        expect(shutRows.length === 0,
            `${label}: and it STAYS open -- slot 2 on every one of the ${openWindow.length} samples over`
            + ` ${openSeconds.toFixed(1)} s after it opened, with the shut SuperAnim (slot 0) never back.`
            + ' The phase is persistent, so an open->shut churn one pass in is a failure',
            { series: openWindow.map((row) => row.dishVisible.join('+')),
                shutSamples: shutRows.length,
                animTypes: [...new Set(openWindow.map((row) => row.animType))] });
        expect(last.dishVisible.includes(2) && !last.dishVisible.includes(0),
            `${label}: and it is still open on the last sample`, { last: last.dishVisible.join('+') });
        expect(openWindow.some((row) => row.dishFrames[2] !== openWindow[0].dishFrames[2]),
            `${label}: and the loop is running, not parked on a frame`,
            { frames: openWindow.map((row) => row.dishFrames[2]) });
        return { openedAt, openWindow, openSeconds };
    };

    /** The pixel half, identical for both cases: the open dish's box against
     *  the same box in the shut state, with the building's own idle motion
     *  (its ActiveAnim blinking light, measured in the shut state) as the
     *  control the difference has to beat. */
    const assertDishPixels = (label, changedRows, idleRows) => {
        const changedPeak = Math.max(0, ...changedRows.map((row) => row.pxChanged));
        const idlePeak = Math.max(0, ...idleRows.map((row) => row.pxChanged));
        const total = changedRows[0].pxTotal;
        const floor = Math.max(Math.round(total * MIN_OPEN_VS_SHUT_FRACTION),
            Math.round(AC10_IDLE_FACTOR * idlePeak));
        log(`  ${label}: the box moves ${idlePeak} px on its own`
            + ` (${(100 * idlePeak / total).toFixed(1)} %); open against shut,`
            + ` ${changedPeak} px of ${total} (${(100 * changedPeak / total).toFixed(1)} %);`
            + ` threshold ${floor} px`);
        expect(changedRows[0].pxTotal / changedRows[0].pxUnclamped >= MIN_BOX_FRACTION,
            `${label}: the box is not clamped away by the viewport (>= ${100 * MIN_BOX_FRACTION} % of the requested box)`,
            { box: changedRows[0].pxBox, total, unclamped: changedRows[0].pxUnclamped });
        expect(changedRows[0].pxLit / total >= MIN_LIT_FRACTION,
            `${label}: and it is lit terrain, not black (>= ${100 * MIN_LIT_FRACTION} % non-black)`,
            { box: changedRows[0].pxBox, lit: changedRows[0].pxLit, total });
        expect(changedPeak >= floor,
            `${label}: the pixels the open dish draws differ from the shut-dish state by >= ${floor} px`
            + ` (${(100 * MIN_OPEN_VS_SHUT_FRACTION).toFixed(0)} % of the box, and ${AC10_IDLE_FACTOR}x`
            + ` the ${idlePeak} px this building's box moves on its own)`,
            { box: changedRows[0].pxBox, total, idlePeak,
                idleSeries: idleRows.map((row) => row.pxChanged),
                changedPeak, changedSeries: changedRows.map((row) => row.pxChanged),
                maxDelta: Math.max(0, ...changedRows.map((row) => row.pxMaxDelta)), required: floor });
        return { changedPeak, idlePeak, floor, total };
    };

    // --- case A: captured -------------------------------------------------
    await caption(page, 'dominator-strike\nAC-10 case A: a Dominator of the local player\'s own,'
        + '\nits dish SHUT while its owner holds the weapon');
    const capturedWorld = Coords.tile3dToWorld(
        captured.tile.rx + 0.5, captured.tile.ry + 0.5, await tileZ(page, captured.tile));
    const capturedSpec = {
        at: [capturedWorld.x, capturedWorld.y, capturedWorld.z],
        radiusTiles: BUILDING_RADIUS_TILES, threshold: PIXEL_DELTA, key: 'captured', mode: 'diff',
    };
    const capturedArg = (pixel) => [captured.id, AnimationType.ACTIVE, AnimationType.SUPER, pixel];
    const capturedRows = async (pixel, options) => {
        const rows = await sample(page, buildingProbe, { arg: capturedArg(pixel), ...options });
        const broken = rows.find((row) => row.error);
        if (broken) throw new Error(broken.error);
        return rows;
    };
    // Wait out its Buildup: until the dish is drawable at all.
    const settling = await capturedRows(null, {
        every: BUILDING_POLL_MS, times: BUILDING_POLLS,
        until: (row) => row.dishVisible.length > 0,
    });
    const beforeCapture = settling.at(-1);
    expect(beforeCapture.hasWeapon,
        'AC-10 case A: before the capture the building\'s owner DOES hold the Dominator'
        + ' (the shut-dish reference the open state is measured against)', beforeCapture);
    expect(beforeCapture.dishVisible.includes(0) && !beforeCapture.dishVisible.includes(2),
        'AC-10 case A: so its dish is shut (SuperAnim, slot 0) and not the open loop', beforeCapture);
    await page.evaluate(buildingProbe, capturedArg({ ...capturedSpec, mode: 'store' }));
    const capturedIdle = await capturedRows(capturedSpec, { every: BUILDING_POLL_MS, times: AC10_POLLS });
    table('  AC-10 case A: shut, against its own baseline', capturedIdle, BUILDING_COLUMNS);

    await caption(page, 'dominator-strike\nAC-10 case A: it changes hands (game.changeObjectOwner).'
        + '\nIts new owner has no super weapon -- the dish must OPEN');
    const capture = await captureBuilding(page, captured.id);
    log(`  case A: ${capture.before.owner} -> ${capture.owner};`
        + ` the building's own getSuperWeapon() ${capture.before.buildingWeapon ? 'held one' : 'held nothing'}`
        + ` before and ${capture.buildingWeapon ? 'holds one' : 'holds nothing'} after;`
        + ` the old owner ${capture.oldOwnerKeptWeapon ? 'kept' : 'lost'} theirs`);
    expect(capture.before.buildingWeapon && !capture.buildingWeapon,
        'AC-10 case A: the capture leaves the building with no super weapon'
        + ' (SuperWeaponTrait.onChange offers it to the new owner, Superweapons=off declines)', capture);
    const capturedOpen = await capturedRows(capturedSpec,
        { every: BUILDING_POLL_MS, times: WEAPONLESS_POLLS });
    table('  AC-10 case A: after the capture', capturedOpen, BUILDING_COLUMNS);
    const caseA = assertDishOpens('AC-10 case A (captured)', capturedOpen);
    assertDishPixels('AC-10 case A (captured)', capturedOpen.slice(caseA.openedAt), capturedIdle);

    // --- case B: the superweapons-off lobby -------------------------------
    await caption(page, 'dominator-strike\nAC-10 case B: an enemy Dominator in a superweapons-off'
        + '\nlobby -- it never had a weapon, so its dish is open from buildup');
    const weaponlessWorld = Coords.tile3dToWorld(
        weaponless.tile.rx + 0.5, weaponless.tile.ry + 0.5, await tileZ(page, weaponless.tile));
    const weaponlessSpec = {
        at: [weaponlessWorld.x, weaponlessWorld.y, weaponlessWorld.z],
        radiusTiles: BUILDING_RADIUS_TILES, threshold: PIXEL_DELTA, key: 'weaponless', mode: 'diff',
    };
    const weaponlessArg = (pixel) => [weaponless.id, AnimationType.ACTIVE, AnimationType.SUPER, pixel];
    const weaponlessRowsOf = async (pixel, options) => {
        const rows = await sample(page, buildingProbe, { arg: weaponlessArg(pixel), ...options });
        const broken = rows.find((row) => row.error);
        if (broken) throw new Error(broken.error);
        return rows;
    };
    const weaponlessRows = await weaponlessRowsOf(null,
        { every: BUILDING_POLL_MS, times: WEAPONLESS_POLLS });
    table('  AC-10 case B: the weaponless Dominator', weaponlessRows, BUILDING_COLUMNS);
    assertDishOpens('AC-10 case B (superweapons off)', weaponlessRows);

    // Its pixel half runs the other way round: this building is open from
    // buildup, so the shut-dish state has to be PRODUCED. Handing its owner the
    // super weapon is the arm's other edge -- the weapon reads as leaving the
    // charge window, so the dish lowers (SuperAnimFour) and shuts (SuperAnim) --
    // and it is what a recapture does.
    await caption(page, 'dominator-strike\nAC-10 case B: its owner is handed the super weapon,'
        + '\nso the dish must lower and SHUT -- the pixels are the difference');
    await page.evaluate(buildingProbe, weaponlessArg({ ...weaponlessSpec, mode: 'store' }));
    const granted = await grantEnemyWeapon(page, SPECIAL, CLOSED_TIMER_S,
        SuperWeaponStatus.Charging, TIMER_TICKS_PER_SECOND);
    log(`  case B: ${granted.house} now holds ${granted.name} on ${granted.seconds} s`);
    const weaponlessShut = await weaponlessRowsOf(weaponlessSpec, {
        every: BUILDING_POLL_MS, times: WEAPONLESS_POLLS,
        until: (row) => row.dishVisible.includes(0) && !row.dishVisible.includes(2),
    });
    table('  AC-10 case B: after the weapon arrives', weaponlessShut, BUILDING_COLUMNS);
    const shutLast = weaponlessShut.at(-1);
    expect(shutLast.hasWeapon,
        'AC-10 case B: the building now holds a super weapon (the shut-dish reference state)', shutLast);
    expect(shutLast.dishVisible.includes(0) && !shutLast.dishVisible.includes(2),
        'AC-10 case B: and its dish is shut again (SuperAnim, slot 0), which is the state'
        + ' the open one is measured against',
        { series: weaponlessShut.map((row) => row.dishVisible.join('+')) });
    // The control, taken in the state the comparison ends in: with the dish
    // shut and static, the box's only moving part is the ActiveAnim light.
    await page.evaluate(buildingProbe,
        weaponlessArg({ ...weaponlessSpec, key: 'weaponlessIdle', mode: 'store' }));
    const weaponlessIdle = await weaponlessRowsOf({ ...weaponlessSpec, key: 'weaponlessIdle' },
        { every: BUILDING_POLL_MS, times: AC10_POLLS });
    table('  AC-10 case B: shut, against its own baseline', weaponlessIdle, BUILDING_COLUMNS);
    // `weaponlessShut` is the open state fading into the shut one, differenced
    // against the OPEN baseline: its peak is the open-vs-shut difference.
    assertDishPixels('AC-10 case B (superweapons off)', weaponlessShut, weaponlessIdle);

    // ------------------------------------------------------- the show (AC-11)
    //
    // The recording the owner could not judge (2026-09-07) was the whole run with
    // the strike buried inside it, and the cut opened after the strike. The cut
    // starts at the LAST `markAction`, so this is the last phase and the only one
    // the clip contains: one strike on an otherwise quiet, framed scene, a caption
    // redrawn every poll that names the animation phase in play, its frame and its
    // tick offset, and a held first and last second. It reads engine state only
    // (no isolation reads that pull the sprites out of the frame), so what the
    // camera records is what a player sees. The same series is asserted: the
    // phases' presence and timing are decided here, the human look is only
    // "does it read like retail".
    section('the show (AC-11): one strike, captioned per animation phase');
    const showTile = { rx: targetTile.rx, ry: targetTile.ry, z: targetTile.z };
    const showRevealed = await revealCast(page, [], { extraTiles: [showTile] });
    expect(showRevealed.clear, 'the show: the struck tile is out of the shroud', showRevealed);
    const showFramed = await frameCast(page, [], { extraTiles: [showTile, { rx: showTile.rx - 2, ry: showTile.ry + 2 }, { rx: showTile.rx + 2, ry: showTile.ry - 2 }] });
    expect(showFramed.visible, 'the show: the struck tile is on screen', showFramed);
    const showReady = await readyWeapon(page, SPECIAL, SuperWeaponStatus.Ready);
    expect(showReady.isReady, 'the show: the Dominator is Ready before the shot', showReady);
    await markAction(page, {
        lead: SHOW_LEAD_MS,
        caption: `dominator-strike · AC-11 the strike, as a player sees it\ncharged Psychic Dominator, target cell ${showTile.rx},${showTile.ry}`
            + `\nnext: head ${anims.first} descends, then ring ${anims.second} lands`,
    });
    await installSpy(page, EventType.TriggerAnim);
    const showFireTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    await page.evaluate(([type, rx, ry]) => {
        window.__ra2debug.actionsApi.activateSuperWeapon(type, { rx, ry });
        return true;
    }, [SuperWeaponType.PsychicDominator, showTile.rx, showTile.ry]);
    const showRows = [];
    let showSeenHead = false;
    for (let index = 0; index < SHOW_MAX_POLLS; index++) {
        const row = await page.evaluate(strikeProbe, [anims.first, anims.second, null, null]);
        showRows.push({ ...row, offset: row.tick - showFireTick });
        const headNow = row.headVisible > 0;
        showSeenHead ||= headNow;
        const phase = row.ringVisible > 0
            ? `PHASE 2 · AC-3 ring ${anims.second} lands, frame ${row.ringFrame}/${RING_FRAMES}`
                + (headNow ? ` (head still on, frame ${row.headFrame}/${HEAD_FRAMES})` : '')
            : headNow
                ? `PHASE 1 · AC-2 head ${anims.first} descends, frame ${row.headFrame}/${HEAD_FRAMES} (AC-5 advancing)`
                : showSeenHead ? 'PHASE 3 · both animations finished and removed' : 'fired, waiting for the head';
        await caption(page, `dominator-strike · AC-11 +${((row.tick - showFireTick) / TICKS_PER_SECOND).toFixed(2)} s`
            + ` (tick +${row.tick - showFireTick})\n${phase}`
            + `\nAC-4 on cell ${showTile.rx},${showTile.ry} · speed ${config.gameSpeed}`);
        if (showSeenHead && row.headCount === 0 && row.ringCount === 0) break;
        await page.waitForTimeout(SHOW_POLL_MS);
    }
    const showEvents = await spyEvents(page);
    await disposeSpy(page);
    await page.waitForTimeout(SHOW_TAIL_MS);

    const showHead = showEvents.find((event) => event.name === anims.first);
    const showRing = showEvents.find((event) => event.name === anims.second);
    const headRows = showRows.filter((row) => row.headVisible > 0);
    const ringRows2 = showRows.filter((row) => row.ringVisible > 0);
    const lastRow = showRows.at(-1);
    log(`  show: head event +${showHead ? showHead.tick - showFireTick : '-'} ticks, ring event`
        + ` +${showRing ? showRing.tick - showFireTick : '-'} ticks; head drawn on ${headRows.length} polls`
        + ` (+${headRows[0]?.offset}..+${headRows.at(-1)?.offset} ticks), ring on ${ringRows2.length} polls`
        + ` (+${ringRows2[0]?.offset}..+${ringRows2.at(-1)?.offset} ticks)`);
    table('  the show, one row per poll', showRows,
        ['offset', 'tick', 'headCount', 'headFrame', 'headVisible', 'headMeshes', 'ringCount', 'ringFrame', 'ringVisible', 'ringMeshes']);
    expect(showHead && showHead.tick - showFireTick <= TICKS_PER_SECOND / 4,
        'AC-1: the head event is dispatched within 15 ticks of the shot', { showHead, showFireTick });
    expect(headRows.length > 0 && headRows[0].offset <= TICKS_PER_SECOND / 2,
        'AC-2: the head is drawn (visible through every ancestor, imaged, geometry) within half a second of the shot',
        { first: headRows[0] ?? null });
    expect(headRows.every((row) => row.headImaged > 0 && row.headMeshes > 0),
        'AC-2: and on every poll it plays it holds an SHP and drawable geometry',
        { series: headRows.map((row) => [row.headImaged, row.headMeshes]) });
    const headSpan = (headRows.at(-1)?.offset ?? 0) - (headRows[0]?.offset ?? 0);
    expect(headSpan >= HEAD_MIN_TICKS && headSpan <= HEAD_MAX_TICKS,
        `AC-2: the head plays for ${HEAD_MIN_TICKS}..${HEAD_MAX_TICKS} ticks (60 frames of Rate=300 at speed 6, ~180 ticks)`,
        { headSpan });
    const headFrames = headRows.map((row) => row.headFrame).filter((frame) => frame !== null);
    expect(headFrames.length > 4 && headFrames.every((frame, i) => i === 0 || frame >= headFrames[i - 1])
        && headFrames.at(-1) - headFrames[0] >= HEAD_MIN_FRAME_TRAVEL,
    `AC-5: the head's frame counter only moves forward and travels >= ${HEAD_MIN_FRAME_TRAVEL} frames`, { headFrames });
    expect(showRing && showRing.tick - showHead.tick >= RING_LAG_TICKS[0] && showRing.tick - showHead.tick <= RING_LAG_TICKS[1],
        `AC-3: the ring fires ${RING_LAG_TICKS[0]}..${RING_LAG_TICKS[1]} ticks after the head (DominatorFireAtPercentage=${anims.fireAtPercentage}, measured 35)`,
        { head: showHead?.tick, ring: showRing?.tick });
    expect(ringRows2.length > 0 && ringRows2.every((row) => row.ringImaged > 0 && row.ringMeshes > 0),
        'AC-3: the ring is drawn, imaged and holds geometry on every poll it plays', { ringRows: ringRows2.length });
    expect(ringRows2.length > 0 && ringRows2[0].headVisible > 0 && ringRows2[0].offset > headRows[0].offset,
        'AC-3: the ring lands while the head is still on screen, after it started', { ring: ringRows2[0]?.offset, head: headRows[0]?.offset });
    const ringSpan = (ringRows2.at(-1)?.offset ?? 0) - (ringRows2[0]?.offset ?? 0);
    expect(ringSpan >= RING_MIN_TICKS && ringSpan <= RING_MAX_TICKS,
        `AC-3: the ring plays for ${RING_MIN_TICKS}..${RING_MAX_TICKS} ticks (21 frames, ~63 ticks)`, { ringSpan });
    expect(lastRow.headCount === 0 && lastRow.ringCount === 0,
        'both animations are removed when finished (AC-6 behaviour, live)', { lastRow });
    await caption(page, 'dominator-strike · AC-11 done: head and ring both played and were removed'
        + '\nretail also draws an IonBlastClass screen shockwave; ours does not (SPEC-SW-21,'
        + '\nstub yr-dominator-ion-blast-shockwave)');
    await page.waitForTimeout(SHOW_TAIL_MS);

    const endTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    const seconds = (Date.now() - startedAt) / 1000;
    section('summary');
    table(`  speed ${config.gameSpeed}: ${endTick - startTick} ticks over ${seconds.toFixed(1)} s`
        + ` (${((endTick - startTick) / seconds).toFixed(0)} ticks/s)`, summary);
    await caption(page, 'dominator-strike · done');
}
