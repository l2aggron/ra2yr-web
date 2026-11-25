// The cell just past a high-bridge head -- the SEAM cell -- is ordinary ground
// standing at the deck plane. It carries no bridge overlay, so `onBridge` is
// false there while the unit is plainly level with the deck. Bridge overlays
// draw with `depthTest`/`depthWrite` off (Overlay.ts:287-297), so the render
// bucket a unit is put in decides on its own whether the deck sprite paints
// over it: keying that bucket on the `onBridge` flag alone put a seam-cell unit
// BEHIND the deck, and the sprite popped in and out as the unit drove across
// the head (task yr-bridge-end-cells).
//
// The bucket is now decided by HEIGHT
// (`src/engine/renderable/entity/unit/bridgeRenderOrder.ts`): a ground unit is
// in front of a nearby deck only once its own draw height has reached that
// deck's plane. That distinction is what separates AC-4 from AC-5 below, and
// AC-5 is the assertion that fails loudly if the rule ever degrades into "a
// bridge is nearby".
//
// Grouped scene, one staged map (Meat Grinder, for its high bridges), speed 6:
//   AC-4  a tank standing on a seam cell keeps its silhouette: the deck sprite
//         does not paint over it.
//   AC-5  a tank standing on the ground UNDER the deck stays behind it. The
//         same measurement, the opposite verdict.
//   AC-6  a tank driving deck -> head -> seam shows no pop: every sample across
//         the crossing measures the same (near-zero) occlusion.
//   plus  a deck PIXEL still orders onto the deck. `3ef398b` gates the deck
//         hover pick on `dDeck <= dGround`; a raycast that misses the overlay
//         on a genuine deck pixel produces a hover structurally identical to a
//         seam hover, and the gate could then decline the deck and order the
//         riverbed under the span. Driven with the real pointer, not the api,
//         because only the running game can say which way it goes.
//
// HOW THE OCCLUSION IS MEASURED. No golden image and no absolute colour
// threshold: every number is a self-calibrating diff of the SAME frame. Four
// renders inside one `page.evaluate` (so a moving tank cannot advance a tick
// between them), with every shadow receiver hidden throughout so a shadow can
// never enter the mask:
//     A  the deck sprites visible, the subject visible
//     B  the deck sprites hidden,  the subject visible
//     C  the deck sprites hidden,  the subject hidden
//     D  the deck sprites visible, the subject hidden
// `mask` = the pixels where B differs from C -- that IS the subject's own
// silhouette, drawn unoccluded. `occluded` = the pixels of `mask` where A
// differs from B -- the part of the silhouette the deck sprite covered. The
// assertion is the fraction, which needs no knowledge of what colour anything
// is: occluded gives a fraction near 1, correct gives near 0.
//
// `cover` = the pixels of `mask` where D differs from C: how much of that
// silhouette the deck paints when the subject is not standing there, i.e. the
// SIZE of the test. It is asserted alongside, because a cell the deck never
// covered would report "nothing was occluded" and mean nothing by it -- measured
// 2026-09-06, the seam cell at the up-screen end of a span has zero cover and
// passed AC-4 with the pre-fix bucket restored. The subject is therefore staged
// on the seam cell with the most cover, and AC-6 counts a sample as discharging
// only where the cover is real.
//
// `page.screenshot` captures this canvas black (`e2e/lib/browser.mjs:6`;
// `Renderer.ts:196` sets `preserveDrawingBuffer: false`), so every pixel here
// comes from `gl.readPixels` in the same task as the render it belongs to.
//
// Run:  E2E_PORT=<port> E2E_VIDEO=1 bun run e2e bridge-end-cells
// Direction act (task yr-lifting-deck-direction, AC-8a): a tank on each census
// direction hit -- a cell where the neighbourhood scan admits one deck and
// rejects another -- and the share of its silhouette that the REJECTED deck
// cells would paint over in bucket 0. The cover is split by the deck cell each
// pixel shows (see `occlusion`'s `partition`). E2E_BRIDGE_ACTS=direction runs
// the staging and this act only.
// Repair act (task yr-bridge-bucket-memo-stale-on-repair): a tank parked on the
// covered seam cell while the span is broken must be in front of the span once
// it is repaired. RED: E2E_BRIDGE_DECK_REVISION_OVERRIDE=frozen (the stale memo).
// RED:  E2E_BRIDGE_BUCKET_OVERRIDE=flag bun run e2e bridge-end-cells
//       restores the pre-fix, flag-keyed bucket. The knob is read once and
//       cached (`bridgeRenderOrder.ts:66-77`), so it is installed with
//       `context.addInitScript` BEFORE the app loads -- which is why this
//       scenario boots itself (`boot = 'none'`) instead of letting the runner
//       boot it. Measured 2026-09-06 on Meat Grinder, green: seam 0.0080 (with
//       0.243 of deck standing over it), under-deck 0.9833, 73 drive samples at
//       most 0.0332. Under the knob AC-4 fails first and hardest -- 0.2782 on
//       the same tank on the same cell -- and the drive, when it is reached,
//       fails on its first covered seam sample at 0.3108. AC-5 is UNCHANGED by
//       the knob: it is the control for over-broadness, not a detector of this
//       revert.
import { toMenu, toSkirmish } from '../lib/browser.mjs';
import {
    ObjectType, OrderType, revealCast, frameCast, markAction, caption, castSelect,
    selectUnits, orderUnitsAtTile,
} from '../lib/game.mjs';
import { Coords } from '../../src/game/Coords.ts';

export const description =
    'A tank on the cell just past a high-bridge head keeps its silhouette, a tank under the deck stays behind it, and driving across the head does not pop';

// This scenario installs an init script before the app loads, so it walks the
// boot itself rather than receiving a booted page.
export const boot = 'none';
export const consoleFilter = /error|uncaught/i;

const MAP_FILE = 'grinder.map';
const MAP_KEY = '_r_lastMap';
const TANK = 'HTNK';

/** Per-channel difference that counts two renders as differing at a pixel.
 *  Both the silhouette mask and the occlusion count use it, so it cancels: a
 *  pixel too subtle to enter the mask cannot enter the numerator either. */
const DIFF_THRESHOLD = 8;
/** AC-4 / AC-6: the fraction of the subject's silhouette the deck may cover.
 *  Measured 2026-09-06: 0.0080 standing on the covered seam cell, at most
 *  0.0332 over 73 drive samples. The residue is alpha -- a sprite's edge pixels
 *  are blended with whatever is behind them, so hiding the deck changes the
 *  outline even when the tank is entirely in front of it. With the pre-fix
 *  bucket restored the same seam cell measures 0.2782 standing and 0.3108
 *  driving, so 0.10 sits between an 8x margin below and a 2.8x margin above.
 *  The ceiling on the RED side is the deck's own cover of that cell (0.243):
 *  the deck can only hide the part of the tank it stands over. */
const OCCLUSION_MAX = 0.1;
/** AC-5: the fraction the deck MUST cover for a tank on the ground beneath it,
 *  where the deck stands over nearly the whole silhouette. Measured 2026-09-06:
 *  0.9833. A bucket keyed on "a bridge is nearby" instead of on height collapses
 *  this to ~0, which is the failure this guards. */
const OCCLUSION_MIN = 0.5;
/** A silhouette smaller than this is not evidence of anything: the subject is
 *  off-camera, culled, or the mask is measuring noise. A staging failure. */
const MIN_MASK_PX = 200;
/** The fraction of the subject's silhouette the deck must paint over when the
 *  subject is absent, before "the deck did not cover it" says anything at all.
 *  Measured 2026-09-06: 0.243 on the covering seam cell and exactly 0.000 on
 *  the three other seam cells of the same span, which is why this is asserted
 *  and not assumed. */
const MIN_COVER = 0.15;
/** Screen radius, in tiles along the iso diagonal, of the box read back around
 *  the subject. A tank sprite is about one tile; 1.6 leaves room for the hull
 *  at any facing without dragging in the next deck cell's own pixels. */
const SUBJECT_RADIUS_TILES = 1.6;
/** How many steps beyond a span end still count as the seam -- the same number
 *  `e2e/scenarios/bridge-deck-shadow.mjs` uses (SEAM_TILES), and what
 *  DECK_NEIGHBOURHOOD_RADIUS was sized against. */
const SEAM_TILES = 2;
/** AC-6: samples that must have landed ON a seam cell. A run that never
 *  sampled the seam proves nothing about the transition and must go red as a
 *  staging failure rather than green. */
const MIN_SEAM_SAMPLES = 4;
/** AC-6: and of those, how many must have had the deck genuinely standing over
 *  the tank (see MIN_COVER) -- the samples that can tell a fixed bucket from a
 *  broken one. Only one of a span's two seam cells is covered at all, the
 *  covered strip is a fraction of that cell, and a tank crosses it in about nine
 *  ticks, so four crossings yield 2 to 6 of these (measured 2026-09-06 over
 *  three runs, the slowest of them clearing exactly 2: tile 78,84 at cover
 *  fractions 0.0082 and 0.0067). The floor is what that slowest run cleared,
 *  not what the luckier one reached; AC-4 is where the covered seam case is
 *  pinned hard. The other aggregate floors do not stand in for this one: seam
 *  classification is positional and three of the four seam cells measure 0.000
 *  cover, so MIN_SEAM_SAMPLES can be cleared with every seam sample
 *  uncovered. */
const MIN_COVERED_SEAM_SAMPLES = 2;
/** AC-6: covered samples on the deck, so the "across the transition" claim has
 *  two sides (measured: 51 to 53). */
const MIN_DECK_SAMPLES = 2;
/** Sample the drive only this close (along the span axis) to a head. */
const NEAR_HEAD_TILES = 4;
const PROBE_MS = 120;
/** Standing still this long, short of the target, is a stuck drive. */
const STUCK_SECONDS = 8;
const LEG_SECONDS = 120;
/** The repair act: the readback waits at least this many ticks after the
 *  repair, so the new deck renderables and the unit's per-frame update have run. */
const MIN_TICKS_AFTER_REPAIR = 15;
const FRAME_PADDINGS = [0.85, 0.7, 0.55, 0.45, 0.35];
/** The direction act (task yr-lifting-deck-direction): the ground cells of this
 *  map where `hasLiftingDeckNearby` admits one deck and rejects another at the
 *  same height, as `scripts/bridge-deck-census.ts` lists them for grinder.map
 *  (2026-11-25: 8 of the 626 hits on 70 maps). The act rescans the running map
 *  and asserts it finds exactly these, so the live numbers and the census talk
 *  about the same cells. */
const CENSUS_DIRECTION_HITS = [
    '78,66', '79,66', '118,66', '119,66', '78,110', '79,110', '118,110', '119,110',
];
/** AC-8a: the largest fraction of the tank's silhouette the REJECTED deck cells
 *  may cover on a hit cell before the direction case stops being a ceiling and
 *  becomes a rule change (task plan step 3). Not tuned to a measurement. */
const DIRECTION_FRONT_COVER_MAX = 0.15;
/** At least this many hit cells must yield a silhouette: the four of one span
 *  pair plus one of the other. */
const MIN_DIRECTION_CELLS = 5;
/** `E2E_BRIDGE_ACTS=direction` runs the staging and the direction act only, for
 *  a quick re-measure while the act is edited. The full run is the default. */
const ACTS_FILTER = process.env.E2E_BRIDGE_ACTS || null;

const LEPTONS_PER_TILE = Coords.LEPTONS_PER_TILE;

const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

/**
 * Stage the whole scene from the engine's own bridge index (the route
 * `bridge-deck-shadow.mjs` takes): high-bridge head tiles -> the specs they
 * belong to -> every tile of each high span. The longest high span near the
 * MCV wins.
 *
 * Places two tanks with nothing preset, so the sim decides `onBridge` itself:
 *   `seam`  on the ground cell just past a head that stands at the deck plane
 *   `under` on a span cell whose GROUND is drivable, i.e. beneath the deck
 * and records the banks the AC-6 drive runs between.
 */
const stage = (page, tankName, seamTiles) => page.evaluate(([unitName, vehicleType, seamReach]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const map = game.map;
    const chebyshev = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const mcv = me.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned && o.isVehicle?.());
    if (!mcv) return { error: 'the local player owns no spawned vehicle to anchor on' };
    const highBridgeAt = (tile) => {
        const bridge = tile && map.tileOccupation.getBridgeOnTile(tile);
        return bridge?.isHighBridge?.() ? bridge : null;
    };

    const heads = map.bridges.findMapHighBridgeHeadTiles();
    if (!heads.size) return { error: 'this map has no high-bridge head tiles' };
    const specs = map.bridges.findBridgeSpecsForHeadTiles(heads).filter((spec) => spec.isHigh);
    if (!specs.length) return { error: 'no high bridge spec on this map' };

    const spans = [];
    for (const spec of specs) {
        const axis = spec.start.rx !== spec.end.rx ? 'rx' : 'ry';
        const cross = axis === 'rx' ? 'ry' : 'rx';
        const deck = [];
        for (const tile of map.bridges.findAllBridgeTiles(spec)) {
            const bridge = highBridgeAt(tile);
            if (bridge && tile.onBridgeLandType !== undefined) deck.push({ tile, bridge });
        }
        if (!deck.length) continue;
        // One drivable lane: the median cross coordinate at each step along the
        // axis, so the route is a line and not the 3-wide deck.
        const byAxis = new Map();
        for (const cell of deck) {
            const key = cell.tile[axis];
            if (!byAxis.has(key)) byAxis.set(key, []);
            byAxis.get(key).push(cell);
        }
        const lane = [...byAxis.entries()].sort((a, b) => a[0] - b[0]).map(([, cells]) => {
            cells.sort((a, b) => a.tile[cross] - b.tile[cross]);
            return cells[Math.floor(cells.length / 2)];
        });
        spans.push({ spec, axis, cross, deck, lane });
    }
    if (!spans.length) return { error: 'no high span carried a drivable deck tile' };
    const reachable = spans.filter((span) =>
        chebyshev(span.lane[Math.floor(span.lane.length / 2)].tile, mcv.tile) <= 25);
    const pool = reachable.length ? reachable : spans;
    pool.sort((a, b) => b.lane.length - a.lane.length);
    const span = pool[0];
    const axis = span.axis;
    const mid = span.lane[Math.floor(span.lane.length / 2)];
    const deckElev = mid.bridge.tileElevation ?? 4;
    const deckPlane = mid.tile.z + deckElev;

    const rules = game.rules.getObject(unitName, vehicleType);
    // `false, false`: not infantry, not on a bridge -- the GROUND's own speed.
    const passable = (tile) => map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;
    const free = (tile) => !map.tileOccupation.getObjectsOnTile(tile).length;
    const step = (base, offset, direction) => map.tiles.getByMapCoords(
        axis === 'rx' ? base.rx + direction * offset : base.rx,
        axis === 'ry' ? base.ry + direction * offset : base.ry,
    );

    // The seam cells at one end: stepping OUTWARD along the axis from the last
    // lane cell, the first tiles carrying no bridge overlay. `seamReach` of them
    // per end are candidates; the ones standing at the deck plane are the seam.
    const seamRunFrom = (endCell, direction) => {
        const base = endCell.tile;
        const run = [];
        for (let offset = 1; offset <= 14 && run.length < seamReach; offset++) {
            const tile = step(base, offset, direction);
            if (!tile) break;
            if (map.tileOccupation.getBridgeOnTile(tile)) continue;
            run.push(tile);
        }
        return run;
    };
    const ends = [
        { cell: span.lane[0], direction: -1 },
        { cell: span.lane[span.lane.length - 1], direction: +1 },
    ];
    const seamCells = ends.map((end) => seamRunFrom(end.cell, end.direction)).flat();
    const atPlane = seamCells.filter((tile) => tile.z === deckPlane);
    if (!atPlane.length) {
        return { error: 'no cell just past either head of the span stands at the deck plane'
            + ` (deck plane ${deckPlane}; seam candidates`
            + ` ${JSON.stringify(seamCells.map((t) => [t.rx, t.ry, t.z]))})` };
    }
    const seamTile = atPlane.find((tile) => passable(tile) && free(tile)) ?? atPlane[0];

    // Banks: past the seam, a free passable cell the AC-6 drive starts and ends
    // on (`bridge-deck-shadow.mjs` stages its crossing the same way).
    const bankFrom = (endCell, direction) => {
        const base = endCell.tile;
        let offBridge = null;
        for (let offset = 1; offset <= 12; offset++) {
            const tile = step(base, offset, direction);
            if (!tile) break;
            if (!map.tileOccupation.getBridgeOnTile(tile)) { offBridge = offset; break; }
        }
        if (offBridge === null) return null;
        for (let extra = 2; extra <= 6; extra++) {
            const tile = step(base, offBridge + extra, direction);
            if (!tile || map.tileOccupation.getBridgeOnTile(tile)) continue;
            if (!passable(tile) || !free(tile)) continue;
            if (tile.rx === seamTile.rx && tile.ry === seamTile.ry) continue;
            return tile;
        }
        return null;
    };
    const bankA = bankFrom(ends[0].cell, -1);
    const bankB = bankFrom(ends[1].cell, +1);
    if (!bankA || !bankB) {
        return { error: `no free passable bank cell off the ${bankA ? 'far' : 'near'} end of the span` };
    }

    // AC-5's subject: a span cell whose own GROUND a tank can stand on, so the
    // deck is genuinely above it. Nearest the middle of the span wins, because
    // the deck's cover is widest there.
    const laneMidTile = span.lane[Math.floor(span.lane.length / 2)].tile;
    const underCandidates = span.deck
        .filter((cell) => passable(cell.tile) && free(cell.tile))
        .sort((a, b) => Math.abs(a.tile[axis] - laneMidTile[axis]) - Math.abs(b.tile[axis] - laneMidTile[axis]));
    // A high bridge usually crosses water, so on most maps NO cell of the span
    // has drivable ground under its deck. AC-5 is a rendering criterion and the
    // subject never moves, so the fallback places it on the riverbed anyway --
    // `spawnObject` does not consult passability, and nothing in the sim sinks a
    // vehicle for standing on water (the only `sink` in `src/game` is
    // `MagnetizedTrait`). A tank that did vanish would take the silhouette mask
    // with it and fail AC-5's MIN_MASK_PX clause loudly rather than quietly.
    const underForced = !underCandidates.length;
    const underCell = underForced
        ? span.deck.find((cell) => cell.tile === laneMidTile) ?? span.lane[Math.floor(span.lane.length / 2)]
        : underCandidates[0];

    const spawn = (tile) => {
        const unit = game.createUnitForPlayer(rules, me);
        game.spawnObject(unit, tile);
        return unit;
    };
    const seamTank = spawn(seamTile);
    let underTank;
    try {
        underTank = spawn(underCell.tile);
    } catch (error) {
        return { error: `could not place a tank on the ground under the deck at`
            + ` ${underCell.tile.rx},${underCell.tile.ry}: ${error}` };
    }

    // Every bridge overlay OBJECT of this span, for the readback to hide. Kept
    // as game objects rather than meshes: a renderable can be rebuilt, the game
    // object cannot.
    const bridgeObjects = [...new Set(span.deck.map((cell) => cell.bridge))];

    window.__e2eCast = { game, seam: seamTank, under: underTank };
    window.__e2eSpan = {
        bridgeObjects, axis,
        specKey: `${span.spec.start.id}:${span.spec.end.id}`,
        deckMid: mid.tile, deckElev, deckPlane,
        bankA, bankB,
        deckTiles: span.deck.map((cell) => cell.tile),
        seamTiles: seamCells,
    };
    const describe = (tile) => [tile.rx, tile.ry, tile.z];
    return {
        spans: spans.length, axis, laneCells: span.lane.length, deckCells: span.deck.length,
        deckElev, deckPlane,
        deckMid: describe(mid.tile),
        isHighBridge: mid.bridge.isHighBridge(),
        seam: describe(seamTile),
        seamHasBridge: !!map.tileOccupation.getBridgeOnTile(seamTile),
        seamAtDeckPlane: seamTile.z === deckPlane,
        seamCandidates: seamCells.map(describe),
        seamAtPlane: atPlane.map(describe),
        under: describe(underCell.tile), underForced,
        underDeckElev: underCell.bridge.tileElevation,
        bankA: describe(bankA), bankB: describe(bankB),
        lane: span.lane.map((cell) => [cell.tile.rx, cell.tile.ry]),
        bridgePieces: bridgeObjects.length,
        seamId: seamTank.id, underId: underTank.id,
        seamOnBridge: !!seamTank.onBridge, seamElev: seamTank.tileElevation ?? 0,
        underOnBridge: !!underTank.onBridge, underElev: underTank.tileElevation ?? 0,
    };
}, [tankName, ObjectType.Vehicle, seamTiles]);

/**
 * The occlusion of one cast member by this span's deck sprites, as a fraction
 * of its own silhouette. Four renders and one crop, all inside this task.
 *
 * Everything the readback touches is restored in a `finally`, including on a
 * throw: a run that dies mid-measurement must not leave the recording showing
 * a world with the bridge or a tank switched off.
 */
const occlusion = (page, options) => page.evaluate(({
    who, radiusTiles, threshold, leptonsPerTile, deckTiles = null, partition = null, forceBucket0 = false,
}) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;
    const span = window.__e2eSpan;
    const subject = window.__e2eCast[who];
    if (!subject) throw new Error(`occlusion: no cast member '${who}'`);

    // The exact rect `Renderer.render` hands to GL for this scene (device px,
    // GL origin bottom-left). This is `computeSceneViewport`
    // (`src/engine/gfx/Renderer.ts:89-107`) reproduced line for line -- the
    // duplication is forced by the `page.evaluate` boundary, which takes a
    // source string with no imports. Its rounding rule is pinned by
    // `src/test/engine/ShroudPixelGrid.test.ts:87`; a change there has to be
    // mirrored here or every projected point shifts.
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const canvasHeight = three.domElement.height;
    const vp = worldScene.viewport;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;

    const project = (x, y, z) => {
        const v = new Vector3(x, y, z).project(camera);
        return { x: (v.x + 1) / 2 * rect.width, y: (v.y + 1) / 2 * rect.height };
    };
    const origin = project(0, 0, 0);
    const oneTile = project(leptonsPerTile, 0, 0);
    const tilePx = Math.hypot(oneTile.x - origin.x, oneTile.y - origin.y);

    const position = subject.position.worldPosition;
    const centre = project(position.x, position.y, position.z);
    const radiusPx = radiusTiles * tilePx;
    const read = {
        x0: Math.max(0, Math.floor(centre.x - radiusPx)),
        y0: Math.max(0, Math.floor(centre.y - radiusPx)),
    };
    read.w = Math.min(rect.width, Math.ceil(centre.x + radiusPx)) - read.x0;
    read.h = Math.min(rect.height, Math.ceil(centre.y + radiusPx)) - read.y0;
    if (!(read.w > 0 && read.h > 0)) {
        return { error: 'the subject projects outside the world viewport',
            centre: { x: Math.round(centre.x), y: Math.round(centre.y) }, rect, tilePx };
    }

    // The deck SPRITES of this span, and nothing else: `bridge_deck_shadow` (the
    // deck's own shadow receiver, Overlay.ts:328-348) is a sibling of the sprite
    // container under the same overlay object, and hiding it with the sprite
    // would put shadow pixels into the diff.
    // `deckTiles` (the direction act) replaces the span with the high-bridge
    // objects lying on the named cells, so a neighbourhood that straddles a
    // span's head row is toggled as one set.
    const deckObjects = deckTiles
        ? [...new Set(deckTiles
            .map(([rx, ry]) => debug.game.map.tiles.getByMapCoords(rx, ry))
            .map((tile) => tile && debug.game.map.tileOccupation.getBridgeOnTile(tile))
            .filter(Boolean))]
        : span.bridgeObjects;
    const deckSprites = [];
    for (const object of deckObjects) {
        const renderable = debug.renderableManager?.getRenderableByGameObject(object);
        const root = renderable?.get3DObject?.();
        if (!root) continue;
        for (const child of root.children) {
            if (child.name === 'bridge_deck_shadow') continue;
            deckSprites.push(child);
        }
    }
    if (!deckSprites.length) throw new Error('occlusion: found no deck sprite object for the span');

    // Every shadow receiver off for all three renders: a shadow that moves with
    // the subject would otherwise land in the silhouette mask and be counted as
    // part of the subject.
    const receivers = [];
    scene.traverse((object) => {
        if (object.name === 'map_surface_shadow' || object.name === 'bridge_deck_shadow') receivers.push(object);
    });

    const subjectObject = debug.renderableManager?.getRenderableByGameObject(subject)?.get3DObject?.();
    if (!subjectObject) throw new Error(`occlusion: cast member '${who}' has no 3D object`);

    const wasReceiverVisible = receivers.map((mesh) => mesh.visible);
    const wasDeckVisible = deckSprites.map((mesh) => mesh.visible);
    const wasSubjectVisible = subjectObject.visible;
    // The subject's draw bucket as it stands, read off its first mesh (the
    // renderable writes one order onto every mesh, Vehicle.updateBridgeRenderOrder).
    const subjectOrders = [];
    subjectObject.traverse((child) => {
        if (child.isMesh) subjectOrders.push({ object: child, order: child.renderOrder });
    });
    const bucketNow = subjectOrders.length ? subjectOrders[0].order : null;

    // Sprites are BATCHED: `MeshBatchManager.collectMeshes` walks the scene with
    // `traverseVisible` and merges what it finds, and `WorldScene.update` runs
    // it once per frame (`WorldScene.ts:382`) -- not inside a direct
    // `renderer.render`. So flipping `visible` on a sprite changes nothing until
    // the batch is rebuilt: measured 2026-09-06, hiding all 17 deck sprites
    // moved exactly 0 pixels until this call was added. `meshBatchManager` is
    // `private` in TypeScript (`WorldScene.ts:100`) and reached here at runtime;
    // a rename must fail the run loudly rather than silently return a scenario
    // that toggles nothing and passes.
    const batchManager = worldScene.meshBatchManager;
    if (!batchManager?.updateMeshes) {
        throw new Error('occlusion: WorldScene has no meshBatchManager.updateMeshes;'
            + ' a visibility toggle would not reach the batched sprites and every'
            + ' number this scenario prints would be about nothing');
    }
    const rebuildBatches = () => {
        scene.updateMatrixWorld(false);
        batchManager.updateMeshes();
    };

    const render = () => {
        rebuildBatches();
        // Scissor the clear to this scene's own rect: the app runs with
        // `autoClear = false` (`Renderer.ts:205-206`) and clears the whole canvas
        // once per frame before drawing every scene in turn, so an unscoped
        // `clear()` here wipes the HUD's last frame -- three times a sample,
        // which reads as a flicker in the recording.
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(read.w * read.h * 4);
        gl.readPixels(rect.x + read.x0, rect.y + read.y0, read.w, read.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };

    let frames;
    try {
        for (const mesh of receivers) mesh.visible = false;
        for (const mesh of deckSprites) mesh.visible = true;
        subjectObject.visible = true;
        const withDeck = render();
        subjectObject.visible = false;
        // The deck WITHOUT the subject: what the deck sprite paints over the
        // ground the subject stands on. Without it, "nothing was occluded" is
        // indistinguishable from "the deck was never over this cell in the first
        // place" -- measured 2026-09-06, the seam cell at the up-screen end of a
        // span is not covered by the deck at all and passed AC-4 even with the
        // pre-fix bucket restored.
        const deckOnly = render();
        for (const mesh of deckSprites) mesh.visible = false;
        const withoutSubject = render();
        subjectObject.visible = true;
        const withoutDeck = render();
        frames = { withDeck, withoutDeck, withoutSubject, deckOnly };
        if (forceBucket0) {
            // The same frame with the subject moved to bucket 0 (behind every
            // deck sprite): what the decks WOULD paint over it there. Each mesh
            // keeps its offset inside the bucket, only the bucket drops to 0.
            for (const mesh of deckSprites) mesh.visible = true;
            for (const entry of subjectOrders) entry.object.renderOrder = entry.order - bucketNow;
            frames.withDeckBucket0 = render();
        }
    } finally {
        receivers.forEach((mesh, index) => { mesh.visible = wasReceiverVisible[index]; });
        deckSprites.forEach((mesh, index) => { mesh.visible = wasDeckVisible[index]; });
        subjectObject.visible = wasSubjectVisible;
        for (const entry of subjectOrders) entry.object.renderOrder = entry.order;
        rebuildBatches();
        three.setScissorTest(false);
        debug.renderer.render();
    }

    const differs = (a, b, i) => Math.max(
        Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= threshold;
    let maskPx = 0;
    let maskPxLoose = 0;
    let occludedPx = 0;
    // How much of the subject's own silhouette the deck sprite paints when the
    // subject is not there: the size of the test. A cell where this is ~0 cannot
    // discharge anything, whatever its occlusion comes out as.
    let coverPx = 0;
    // Pixels the deck toggle changes ANYWHERE in the crop, mask or not -- the
    // coarser version of the same guard, kept for the diagnosis.
    let deckChangedPx = 0;
    let occludedBucket0Px = 0;
    const occludedByCell = new Map();
    // The direction act splits the cover by the deck CELL each covering pixel
    // shows: the pixel's ray is cut with the deck plane, and the cell under that
    // point is the one whose deck surface the pixel paints. A bridge piece is
    // one overlay object three cells wide (Overlay.getFoundation), so toggling
    // objects cannot separate a deck cell drawn in front of the subject from its
    // neighbour drawn behind it -- the cell has to be read off the pixel.
    const coverByCell = new Map();
    const cutAt = (screenX, screenY, worldY) => {
        const nx = screenX / rect.width * 2 - 1;
        const ny = screenY / rect.height * 2 - 1;
        const near = new Vector3(nx, ny, -1).unproject(camera);
        const far = new Vector3(nx, ny, 1).unproject(camera);
        const t = (worldY - near.y) / (far.y - near.y);
        return {
            rx: Math.floor((near.x + t * (far.x - near.x)) / leptonsPerTile),
            ry: Math.floor((near.z + t * (far.z - near.z)) / leptonsPerTile),
        };
    };
    const planeY = partition ? partition.planeHeight * partition.heightUnit : 0;
    let box = null;
    for (let y = 0; y < read.h; y++) {
        for (let x = 0; x < read.w; x++) {
            const i = (y * read.w + x) * 4;
            if (differs(frames.withDeck, frames.withoutDeck, i)) deckChangedPx++;
            if (Math.max(
                Math.abs(frames.withoutDeck[i] - frames.withoutSubject[i]),
                Math.abs(frames.withoutDeck[i + 1] - frames.withoutSubject[i + 1]),
                Math.abs(frames.withoutDeck[i + 2] - frames.withoutSubject[i + 2])) > 0) maskPxLoose++;
            if (!differs(frames.withoutDeck, frames.withoutSubject, i)) continue;
            maskPx++;
            box = box === null
                ? { x0: x, x1: x, y0: y, y1: y }
                : { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x),
                    y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) };
            if (differs(frames.withDeck, frames.withoutDeck, i)) {
                occludedPx++;
                if (partition) {
                    const cell = cutAt(read.x0 + x + 0.5, read.y0 + y + 0.5, planeY);
                    const key = `${cell.rx},${cell.ry}`;
                    occludedByCell.set(key, (occludedByCell.get(key) ?? 0) + 1);
                }
            }
            if (frames.withDeckBucket0 && differs(frames.withDeckBucket0, frames.withoutDeck, i)) occludedBucket0Px++;
            if (differs(frames.deckOnly, frames.withoutSubject, i)) {
                coverPx++;
                if (partition) {
                    const cell = cutAt(read.x0 + x + 0.5, read.y0 + y + 0.5, planeY);
                    const key = `${cell.rx},${cell.ry}`;
                    coverByCell.set(key, (coverByCell.get(key) ?? 0) + 1);
                }
            }
        }
    }
    let split = null;
    if (partition) {
        // Which side of the subject each deck cell is drawn on: in front exactly
        // while dx + dy > deck - drawHeight (the admission bound of
        // hasLiftingDeckNearby, bridgeRenderOrder.ts).
        const map = debug.game.map;
        const unitHeight = subject.tile.z + (subject.tileElevation ?? 0);
        const listed = (list, key) => list.some(([rx, ry]) => `${rx},${ry}` === key);
        split = { frontPx: 0, behindPx: 0, frontAnyPx: 0, behindAnyPx: 0, noDeckPx: 0, cells: {} };
        for (const [key, px] of coverByCell) {
            const [rx, ry] = key.split(',').map(Number);
            const tile = map.tiles.getByMapCoords(rx, ry);
            const bridge = tile && map.tileOccupation.getBridgeOnTile(tile);
            const deck = bridge ? tile.z + (bridge.tileElevation ?? 0) : null;
            const side = deck === null ? 'noDeck'
                : (rx - subject.tile.rx) + (ry - subject.tile.ry) > deck - unitHeight ? 'front' : 'behind';
            split.cells[key] = { px, side, deck };
            if (listed(partition.front, key)) split.frontPx += px;
            if (listed(partition.behind, key)) split.behindPx += px;
            if (side === 'front') split.frontAnyPx += px;
            else if (side === 'behind') split.behindAnyPx += px;
            else split.noDeckPx += px;
        }
        // AC-8b's numerator: the part of the listed front cells' cover that the
        // current render actually paints over the subject.
        split.occludedFrontPx = 0;
        for (const [key, px] of occludedByCell) {
            if (listed(partition.front, key)) split.occludedFrontPx += px;
        }
        // The inverse projection checked on a point whose cell is known: the
        // subject's own centre, cut at its own height, must land on its tile.
        const centreCell = cutAt(centre.x, centre.y, position.y);
        split.selfCheck = centreCell.rx === subject.tile.rx && centreCell.ry === subject.tile.ry;
        split.centreCell = [centreCell.rx, centreCell.ry];
        split.deckObjects = deckObjects.length;
    }

    const game = debug.game;
    const bridge = game.map.tileOccupation.getBridgeOnTile(subject.tile);
    const shroud = game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
    return {
        tick: game.currentTick,
        who, maskPx, maskPxLoose, occludedPx, coverPx, deckChangedPx,
        cropPx: read.w * read.h,
        fraction: maskPx ? Number((occludedPx / maskPx).toFixed(4)) : null,
        coverFraction: maskPx ? Number((coverPx / maskPx).toFixed(4)) : null,
        tilePx: Number(tilePx.toFixed(1)),
        read, threshold, deckSprites: deckSprites.length, receivers: receivers.length,
        silhouetteBox: box,
        rx: subject.tile.rx, ry: subject.tile.ry, tileZ: subject.tile.z,
        onBridge: !!subject.onBridge, elev: subject.tileElevation ?? 0,
        drawHeight: subject.tile.z + (subject.tileElevation ?? 0),
        bridgeHere: !!bridge, bridgeElev: bridge?.tileElevation ?? null,
        shrouded: shroud.isShrouded(subject.tile, subject.tileElevation ?? 0),
        hp: subject.healthTrait.getHitPoints(),
        bucket: bucketNow,
        occludedBucket0Px: frames.withDeckBucket0 ? occludedBucket0Px : null,
        split,
    };
}, options);

/**
 * Move a staged subject to another cell, disposing the one that was there.
 *
 * Which cell can carry the evidence is a property of the MAP, not of the
 * renderer: the ground under a high span is a ravine floor, and the ravine wall
 * nearer the camera hides a unit standing deep in it -- legitimately, and in
 * both passes, which leaves the silhouette mask too small to mean anything
 * (measured 2026-09-06 at mid-span: 69 px of a tank). The scenario therefore
 * walks the span's cells and keeps the one nearest mid-span whose subject is
 * actually drawn. Choosing WHERE to stand is staging; the fraction measured
 * there is untouched by the choice.
 */
const placeTank = (page, key, tankName, tile) => page.evaluate(([who, unitName, vehicleType, at]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const target = game.map.tiles.getByMapCoords(at.rx, at.ry);
    if (!target) return { error: `no tile at ${at.rx},${at.ry}` };
    if (cast[who]) {
        if (cast[who].isSpawned) game.unspawnObject(cast[who]);
        cast[who].dispose();
    }
    const rules = game.rules.getObject(unitName, vehicleType);
    const unit = game.createUnitForPlayer(rules, debug.localPlayer);
    try {
        game.spawnObject(unit, target);
    } catch (error) {
        return { error: `could not place the '${who}' tank at ${at.rx},${at.ry}: ${error}` };
    }
    cast[who] = unit;
    const bridge = game.map.tileOccupation.getBridgeOnTile(target);
    return {
        rx: target.rx, ry: target.ry, z: target.z,
        onBridge: !!unit.onBridge, elev: unit.tileElevation ?? 0,
        deckPlane: target.z + (bridge?.tileElevation ?? 0),
    };
}, [key, tankName, ObjectType.Vehicle, tile]);

/**
 * The direction hits of the running map, by the census rule: a ground cell
 * (draw height = tile z) with a deck at or below that height within
 * DECK_NEIGHBOURHOOD_RADIUS (1) that the admission bound accepts
 * (dx + dy <= deck - h) and another one it rejects. Per hit: both deck lists
 * and whether one overlay object carries an admitted and a rejected cell.
 */
const directionHits = (page) => page.evaluate(() => {
    const map = window.__ra2debug.game.map;
    const hits = [];
    for (const tile of map.tiles.getAll()) {
        const h = tile.z;
        const admitting = [];
        const rejecting = [];
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const neighbour = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
                const bridge = neighbour && map.tileOccupation.getBridgeOnTile(neighbour);
                if (!bridge) continue;
                const deck = neighbour.z + (bridge.tileElevation ?? 0);
                if (deck > h) continue;
                const ref = { rx: neighbour.rx, ry: neighbour.ry, dx, dy, deck, object: bridge };
                (dx + dy <= deck - h ? admitting : rejecting).push(ref);
            }
        }
        if (!admitting.length || !rejecting.length) continue;
        const shared = admitting.some((a) => rejecting.some((r) => r.object === a.object));
        const strip = (refs) => refs.map(({ rx, ry, dx, dy, deck }) => ({ rx, ry, dx, dy, deck }));
        hits.push({
            rx: tile.rx, ry: tile.ry, z: tile.z,
            underDeck: !!map.tileOccupation.getBridgeOnTile(tile),
            admitting: strip(admitting), rejecting: strip(rejecting),
            pieces: new Set([...admitting, ...rejecting].map((ref) => ref.object)).size,
            shared,
        });
    }
    return hits;
});

/** Cheap per-poll sim state of the driving tank (no render). */
const moverProbe = () => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const tank = cast.mover;
    const game = cast.game;
    const bridge = game.map.tileOccupation.getBridgeOnTile(tank.tile);
    return {
        tick: game.currentTick,
        rx: tank.tile.rx, ry: tank.tile.ry, tileZ: tank.tile.z,
        onBridge: !!tank.onBridge, elev: tank.tileElevation ?? 0,
        bridgeElev: bridge?.tileElevation ?? null,
        hp: tank.healthTrait.getHitPoints(),
        tasks: tank.unitOrderTrait.getTasks().length,
        // `MoveTrait.moveState` is `private` in TypeScript (`MoveTrait.ts:103`)
        // and read here at runtime for the stuck-drive diagnosis only; a rename
        // turns this column null without failing anything, so the symbol is
        // named for the grep.
        moveState: tank.moveTrait?.moveState ?? null,
    };
};

/** Put the real pointer on the DRAWN centre of the mid-span deck tile: the
 *  ground cell's screen point offset up by the deck's own `tileElevation`,
 *  which is where the deck sprite is painted and where a player aims when they
 *  mean the deck. */
const hoverDeckPixel = async (page) => {
    const point = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const span = window.__e2eSpan;
        const screen = debug.mapTileIntersectHelper.getTileCenterScreenPoint(span.deckMid, span.deckElev);
        const canvas = document.querySelector('#ra2web-root canvas');
        const rect = canvas.getBoundingClientRect();
        const scale = canvas.clientWidth / rect.width;
        const position = debug.gameScreen.pointer.getPosition();
        position.x = screen.x;
        position.y = screen.y;
        const clientX = rect.left + screen.x / scale;
        const clientY = rect.top + screen.y / scale;
        window.__e2ePoint = { clientX, clientY };
        canvas.dispatchEvent(new MouseEvent('mousemove',
            { bubbles: true, clientX, clientY, pageX: clientX, pageY: clientY }));
        return { x: Math.round(screen.x), y: Math.round(screen.y) };
    });
    await page.waitForTimeout(500);
    return point;
};

/** What the hover resolved to, and the two distances the deck gate compares. */
const readHover = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const map = debug.game.map;
    const helper = debug.mapTileIntersectHelper;
    const hover = debug.worldInteraction.getCurrentHover?.();
    const pointer = { ...debug.gameScreen.pointer.getPosition() };
    const distance = (tile, elevation) => {
        if (!tile) return null;
        const point = helper.getTileCenterScreenPoint(tile, elevation ?? 0);
        return Number(Math.hypot(pointer.x - point.x, pointer.y - point.y).toFixed(1));
    };
    const coords = (tile) => (tile ? [tile.rx, tile.ry, tile.z] : null);
    const deck = hover?.bridgeTile ? map.tileOccupation.getBridgeOnTile(hover.bridgeTile) : null;
    return {
        pointer: [Math.round(pointer.x), Math.round(pointer.y)],
        tile: coords(hover?.tile), groundTile: coords(hover?.groundTile), bridgeTile: coords(hover?.bridgeTile),
        object: hover?.gameObject?.name ?? null,
        dGround: distance(hover?.groundTile, 0),
        dDeck: deck ? distance(hover.bridgeTile, deck.tileElevation ?? 0) : null,
    };
});

/**
 * The move target the UI would build from the current hover, without issuing
 * anything: `DefaultActionHandler.createTargetForAction` is what decides
 * between the deck and the ground under it, so a failure of the deck pick names
 * the mechanism instead of leaving a tank in a surprising place.
 *
 * `createTargetForAction` and `defaultActions` are `private` in TypeScript
 * (`DefaultActionHandler.ts:133`) and reached here at runtime; a rename shows up
 * as a thrown error on this line, which is the loud outcome.
 */
const readMoveTarget = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const handler = debug.worldInteraction.defaultActionHandler;
    const hover = debug.worldInteraction.getCurrentHover?.();
    const tank = window.__e2eCast.mover;
    const moveOrder = handler.defaultActions.find((action) => action.constructor?.name === 'MoveOrder');
    const target = handler.createTargetForAction(hover, tank, moveOrder);
    moveOrder.set(tank, target);
    return {
        targetTile: target.tile ? [target.tile.rx, target.tile.ry, target.tile.z] : null,
        bridgeMode: target.getBridgeMode(),
        hasBridge: !!target.getBridgeFor(tank),
        isValid: moveOrder.isValid(),
        isAllowed: moveOrder.isAllowed(),
        hoverObjectIsBridge: !!hover?.gameObject?.isBridge?.(),
        hoverTileIsBridgeTile: hover?.tile === hover?.bridgeTile,
    };
});

/** Click where the pointer already is, with whichever button orders a move. */
const clickHere = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const canvas = document.querySelector('#ra2web-root canvas');
    const { clientX, clientY } = window.__e2ePoint;
    const button = debug.worldInteraction.rightClickMove?.value ? 2 : 0;
    const options = { bubbles: true, button, clientX, clientY, pageX: clientX, pageY: clientY };
    canvas.dispatchEvent(new MouseEvent('mousedown', options));
    canvas.dispatchEvent(new MouseEvent('mouseup', options));
    return { button, rightClickMove: !!debug.worldInteraction.rightClickMove?.value };
});

export async function run({ page, context, expect, table, section, log, config }) {
    const override = process.env.E2E_BRIDGE_BUCKET_OVERRIDE || null;
    if (override) {
        // The knob is read once and cached (`bridgeRenderOrder.ts:66-77`), and
        // the first read happens the moment the first vehicle renderable
        // updates -- long before a scenario's `run` starts. It therefore has to
        // be on `window` before the app's own script does anything, which is
        // what `addInitScript` is and why this scenario boots itself.
        await context.addInitScript((value) => {
            (window.__ra2debug ??= {}).bridgeBucketOverride = value;
        }, override);
    }

    // The repair act's RED knob: `DeckRevision.attach` reads it when the map
    // renderable is built, i.e. at map load, so it is installed the same way.
    const revisionOverride = process.env.E2E_BRIDGE_DECK_REVISION_OVERRIDE || null;
    if (revisionOverride) {
        await context.addInitScript((value) => {
            (window.__ra2debug ??= {}).bridgeDeckRevisionOverride = value;
        }, revisionOverride);
    }

    const menu = await toMenu(page, { shell: true });
    log(`  menu: ${menu.slice(0, 100)}`);
    const previousMap = await page.evaluate((key) => localStorage.getItem(key), MAP_KEY);
    const speed = await toSkirmish(page, { frame: true, map: MAP_FILE });
    const ticksPerSecond = speed.ticksPerSecond;
    log(`  skirmish running at speed ${config.gameSpeed} (lobby ${speed.lobbySpeed},`
        + ` x${speed.speed} = ${ticksPerSecond} ticks/s)`
        + (override ? `; bridge bucket override "${override}" installed before load` : ''));
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6, the speed network games use (60 ticks/s -> multiplier 4)', speed);
    const installed = await page.evaluate(() => window.__ra2debug.bridgeBucketOverride ?? null);
    expect(installed === override,
        override
            ? `the pre-fix, flag-keyed bucket override "${override}" is in force`
            : 'no bucket override is in force: this is the shipped bucket',
        { installed, wanted: override });

    const revisionInstalled = await page.evaluate(() => window.__ra2debug.bridgeDeckRevisionOverride ?? null);
    expect(revisionInstalled === revisionOverride,
        revisionOverride
            ? `the frozen-deck-revision override "${revisionOverride}" is in force (RED run)`
            : 'no deck-revision override is in force: this is the shipped memo key',
        { installed: revisionInstalled, wanted: revisionOverride });

    const phases = [];
    const phase = async (name) => {
        const tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        phases.push({ phase: name, tick, seconds: Number((tick / ticksPerSecond).toFixed(2)) });
    };
    // ------------------------------------------ the direction act (task
    // yr-lifting-deck-direction, AC-8a; AC-8b's numbers are logged for branch b)
    // On a hit cell `hasLiftingDeckNearby` returns on the admitted deck and puts
    // the tank in bucket 2, in front of every deck sprite -- including the deck
    // cells it rejected because they are drawn in front of the tank. How much of
    // the tank those rejected cells would paint over in bucket 0 (`cover_front`)
    // decides whether that is a documented ceiling or a rule change.
    const directionAct = async () => {
        section('direction act: a deck behind lifts the tank over a deck in front');
        await caption(page, 'yr-lifting-deck-direction | AC-8a\nclearing the earlier cast, scanning the map for direction hits');
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            for (const key of ['seam', 'under', 'mover']) {
                const unit = cast[key];
                if (!unit || cast[`${key}Gone`]) continue;
                if (unit.isSpawned) cast.game.unspawnObject(unit);
                unit.dispose();
                cast[key] = null;
                cast[`${key}Gone`] = true;
            }
        });
        const hits = await directionHits(page);
        const found = hits.map((hit) => `${hit.rx},${hit.ry}`);
        log(`  direction hits on the running map: ${found.join(' ')}`);
        expect(found.length === CENSUS_DIRECTION_HITS.length
                && CENSUS_DIRECTION_HITS.every((cell) => found.includes(cell)),
            'direction act: the running map has exactly the census\'s direction hits',
            { found, census: CENSUS_DIRECTION_HITS });
        const heightUnit = Coords.tileHeightToWorld(1);
        const rows = [];
        const measured = [];
        for (const [index, hit] of hits.entries()) {
            const cell = `${hit.rx},${hit.ry}`;
            const neighbourhood = [];
            for (let dx = -1; dx <= 1; dx++) {
                for (let dy = -1; dy <= 1; dy++) neighbourhood.push({ rx: hit.rx + dx, ry: hit.ry + dy });
            }
            // Every deck within two cells is toggled, so a row further down-screen
            // that also reaches the tank shows up in the cover rather than hiding
            // in the "deck hidden" frames.
            const near = [];
            for (let dx = -2; dx <= 2; dx++) {
                for (let dy = -2; dy <= 2; dy++) near.push([hit.rx + dx, hit.ry + dy]);
            }
            const placed = await placeTank(page, 'dir', TANK, { rx: hit.rx, ry: hit.ry });
            if (placed.error) { rows.push({ cell, error: placed.error }); continue; }
            await page.evaluate(() => { window.__e2eCast.dirGone = false; });
            const revealed = await revealCast(page, ['dir'], { extraTiles: neighbourhood });
            expect(revealed.clear, `direction act ${cell}: the tank and its neighbourhood are out of the shroud`, revealed);
            let framed = null;
            for (const padding of FRAME_PADDINGS) {
                framed = await frameCast(page, ['dir'], { padding, extraTiles: neighbourhood });
                if (framed.visible) break;
            }
            expect(framed.visible && framed.shrouded.length === 0,
                `direction act ${cell}: the tank and its 3x3 neighbourhood are on screen, out of the shroud`, framed);
            await caption(page, `yr-lifting-deck-direction | AC-8a\nhit ${index + 1} of ${hits.length}, cell ${cell}:`
                + ' how much of the tank do the decks in front cover?');
            await page.waitForTimeout(600);
            const planeHeight = hit.rejecting[0].deck;
            const shot = await occlusion(page, {
                who: 'dir', radiusTiles: SUBJECT_RADIUS_TILES, threshold: DIFF_THRESHOLD,
                leptonsPerTile: LEPTONS_PER_TILE, deckTiles: near, forceBucket0: true,
                partition: {
                    planeHeight, heightUnit,
                    front: hit.rejecting.map((ref) => [ref.rx, ref.ry]),
                    behind: hit.admitting.map((ref) => [ref.rx, ref.ry]),
                },
            });
            expect(!shot.error, `direction act ${cell}: the tank was read back`, shot);
            if (shot.error) { rows.push({ cell, error: shot.error }); continue; }
            // occludedBucket0 is read as evidence only with the tank in bucket 2.
            // There a cover of 0 already implies that forcing bucket 0 changes
            // 0 px, so the forced frame follows from the cover; it is not a
            // second, independent proof.
            expect(shot.bucket === 2,
                `direction act ${cell}: the tank is in bucket 2 (lifted by the admitted deck)`,
                { bucket: shot.bucket });
            expect(shot.split.selfCheck,
                `direction act ${cell}: the pixel-to-deck-cell cut lands the tank's own centre on its own tile`,
                { centreCell: shot.split.centreCell, tile: [shot.rx, shot.ry] });
            expect(shot.shrouded === false, `direction act ${cell}: the tank is out of the shroud`, shot);
            const fraction = (px) => (shot.maskPx ? Number((px / shot.maskPx).toFixed(4)) : null);
            const row = {
                cell, tick: shot.tick, seconds: Number((shot.tick / ticksPerSecond).toFixed(2)),
                bucket: shot.bucket, maskPx: shot.maskPx,
                cover: shot.coverFraction,
                coverFront: fraction(shot.split.frontPx),
                coverBehind: fraction(shot.split.behindPx),
                coverFrontAny: fraction(shot.split.frontAnyPx),
                coverNoDeck: fraction(shot.split.noDeckPx),
                occludedNow: shot.fraction,
                occludedBucket0: fraction(shot.occludedBucket0Px),
                frontPainted: shot.split.frontPx
                    ? Number((shot.split.occludedFrontPx / shot.split.frontPx).toFixed(4)) : null,
                rejected: hit.rejecting.map((ref) => `${ref.dx},${ref.dy}`).join(' '),
                admitted: hit.admitting.map((ref) => `${ref.dx},${ref.dy}`).join(' '),
                pieces: hit.pieces, shared: hit.shared, plane: planeHeight,
                drawHeight: shot.drawHeight, onBridge: shot.onBridge,
            };
            rows.push(row);
            log(`  direction ${cell}: cover by deck cell ${JSON.stringify(shot.split.cells)}`);
            if (shot.maskPx >= MIN_MASK_PX) measured.push(row);
            await page.waitForTimeout(1200);
        }
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            const unit = cast.dir;
            if (unit?.isSpawned) cast.game.unspawnObject(unit);
            unit?.dispose();
            cast.dir = null;
            cast.dirGone = true;
        });
        table('  direction act: one row per census hit cell (fractions of the tank silhouette)', rows,
            ['cell', 'tick', 'seconds', 'bucket', 'maskPx', 'cover', 'coverFront', 'coverBehind',
                'coverFrontAny', 'coverNoDeck', 'occludedNow', 'occludedBucket0', 'frontPainted',
                'rejected', 'admitted', 'pieces', 'shared', 'error']);
        await phase('direction act');
        expect(measured.length >= MIN_DIRECTION_CELLS,
            `direction act: at least ${MIN_DIRECTION_CELLS} hit cells draw the tank at ${MIN_MASK_PX} px or more`,
            { measured: measured.length, of: hits.length, rows });
        const worst = measured.reduce((a, b) => (b.coverFront > (a?.coverFront ?? -1) ? b : a), null);
        await caption(page, 'yr-lifting-deck-direction | AC-8a\n'
            + `largest cover by the decks in front: ${worst?.coverFront} at ${worst?.cell} (limit ${DIRECTION_FRONT_COVER_MAX})`);
        for (const row of measured) {
            // The bucket-independent total first: the plane cut that splits the
            // cover by deck cell can attribute a rail drawn above the deck plane
            // to a cell up-screen, so coverFront alone may under-count. The
            // per-cell split stays as the diagnosis.
            expect(row.cover !== null && row.cover < DIRECTION_FRONT_COVER_MAX,
                `AC-8a ${row.cell}: all decks within two cells cover less than`
                + ` ${(DIRECTION_FRONT_COVER_MAX * 100).toFixed(0)}% of the tank's silhouette`,
                { ...row, limit: DIRECTION_FRONT_COVER_MAX });
            expect(row.coverFront < DIRECTION_FRONT_COVER_MAX,
                `AC-8a ${row.cell}: the rejected deck cells cover less than`
                + ` ${(DIRECTION_FRONT_COVER_MAX * 100).toFixed(0)}% of the tank's silhouette`,
                { ...row, limit: DIRECTION_FRONT_COVER_MAX });
        }
        await page.waitForTimeout(2000);
    };

    const samples = [];
    let staged = null;
    try {
        section('the span, the seam cell and the cell under the deck');
        staged = await stage(page, TANK, SEAM_TILES);
        expect(!staged.error, 'the high-bridge span, its seam cell and a cell under its deck are staged', staged);
        log(`  span: ${staged.laneCells} lane cells on the ${staged.axis} axis`
            + ` (${staged.deckCells} deck tiles, ${staged.bridgePieces} bridge pieces,`
            + ` ${staged.spans} high spans on the map)`);
        log(`  deck mid ${JSON.stringify(staged.deckMid)} at elevation ${staged.deckElev}`
            + ` -> deck plane ${staged.deckPlane}; seam ${JSON.stringify(staged.seam)};`
            + ` under-deck ${JSON.stringify(staged.under)}`
            + `${staged.underForced ? ' (on the riverbed: no cell of this span has drivable ground'
                + ' under its deck, so the AC-5 subject is placed rather than driven)' : ''};`
            + ` banks ${JSON.stringify(staged.bankA)}`
            + ` / ${JSON.stringify(staged.bankB)}`);
        log(`  seam candidates ${JSON.stringify(staged.seamCandidates)},`
            + ` of them at the deck plane ${JSON.stringify(staged.seamAtPlane)}`);
        expect(staged.isHighBridge === true, 'the span reports isHighBridge()', staged);
        // The seam cell is what the task says it is, stated as numbers rather
        // than assumed: ordinary ground, no overlay, standing at the deck plane.
        expect(staged.seamHasBridge === false,
            'the seam cell carries no bridge overlay (it is ordinary ground)', staged);
        expect(staged.seamAtDeckPlane === true,
            'the seam cell stands at the deck plane', { seam: staged.seam, deckPlane: staged.deckPlane });
        expect(staged.seamOnBridge === false,
            'the tank on the seam cell has onBridge false -- the flag alone cannot place it', staged);
        expect(staged.underOnBridge === false && staged.underElev === 0,
            'the tank under the deck has onBridge false at elevation 0', staged);

        const routeTiles = [
            { rx: staged.bankA[0], ry: staged.bankA[1] },
            ...staged.lane.map(([rx, ry]) => ({ rx, ry })),
            { rx: staged.bankB[0], ry: staged.bankB[1] },
            { rx: staged.seam[0], ry: staged.seam[1] },
            { rx: staged.under[0], ry: staged.under[1] },
        ];
        const revealed = await revealCast(page, ['seam', 'under'], { extraTiles: routeTiles });
        expect(revealed.clear, 'every actor and every cell the run touches is out of the shroud', revealed);
        let framed = null;
        for (const padding of FRAME_PADDINGS) {
            framed = await frameCast(page, ['seam', 'under'], { padding, extraTiles: routeTiles });
            framed.padding = padding;
            log(`  framed at padding ${padding}: zoom ${JSON.stringify(framed.zoom)}, visible ${framed.visible}`);
            if (framed.visible) break;
        }
        expect(framed.visible && framed.shrouded.length === 0,
            'the span, both banks and both tanks are on screen at once, out of the shroud', framed);
        await castSelect(page, ['seam', 'under']);
        await markAction(page, {
            caption: 'yr-bridge-end-cells | AC-4 + AC-5\nseam-cell tank in front of the deck, under-deck tank behind it',
        });
        await phase('framed');
        // Selection markers are their own scene objects and the deck sprite
        // covers them like anything else, so a selected unit puts marker pixels
        // into the silhouette mask and dilutes the fraction. They are for the
        // framing shot, not for the measurement.
        await selectUnits(page, []);
        expect(ACTS_FILTER === null || ACTS_FILTER === 'direction',
            'E2E_BRIDGE_ACTS is unset or "direction"', { E2E_BRIDGE_ACTS: ACTS_FILTER });
        if (ACTS_FILTER === 'direction') {
            log('  E2E_BRIDGE_ACTS=direction: only the direction act runs after the staging');
            await directionAct();
            return;
        }

        section('AC-4: the seam-cell tank keeps its silhouette');
        await caption(page, 'yr-bridge-end-cells | AC-4\nseam cell: the deck sprite must not paint over the tank');
        // WHICH seam cell is not a free choice: a span has a seam at each end and
        // the deck sprite, drawn up-screen of its own cell, reaches only one of
        // them. Measured 2026-09-06 on this span: 0.43 cover at ry 128 against
        // 0.00 at ry 110, and the uncovered one passed AC-4 with the pre-fix
        // bucket restored -- an assertion that cannot fail. Every candidate's
        // numbers are printed, and the most covered one carries the criterion.
        const seamRows = [];
        let seamShot = null;
        for (const [rx, ry] of staged.seamAtPlane) {
            const placed = await placeTank(page, 'seam', TANK, { rx, ry });
            expect(!placed.error, 'AC-4: the seam tank was placed', placed);
            await page.waitForTimeout(250);
            const shot = await occlusion(page, {
                who: 'seam', radiusTiles: SUBJECT_RADIUS_TILES, threshold: DIFF_THRESHOLD,
                leptonsPerTile: LEPTONS_PER_TILE,
            });
            expect(!shot.error, 'AC-4: the seam tank was read back', shot);
            seamRows.push({
                cell: `${shot.rx},${shot.ry},${shot.tileZ}`, drawHeight: shot.drawHeight,
                deckPlane: staged.deckPlane, onBridge: shot.onBridge,
                maskPx: shot.maskPx, coverPx: shot.coverPx, coverFraction: shot.coverFraction,
                occludedPx: shot.occludedPx, fraction: shot.fraction,
            });
            if (shot.maskPx >= MIN_MASK_PX
                && (seamShot === null || shot.coverFraction > seamShot.coverFraction)) seamShot = shot;
        }
        table('  AC-4: the seam cells of this span, and how much deck stands over each', seamRows);
        expect(seamShot !== null,
            `AC-4: some seam cell draws the tank at ${MIN_MASK_PX} px or more`, { tried: seamRows.length });
        // Put the tank back on the cell the criterion is about, so the recording
        // shows the scene the assertion below is talking about.
        await placeTank(page, 'seam', TANK, { rx: seamShot.rx, ry: seamShot.ry });
        await page.waitForTimeout(400);
        log(`  seam readback ${JSON.stringify(seamShot)}`);
        await phase('AC-4 readback');
        expect(seamShot.shrouded === false, 'AC-4: the seam tank is out of the shroud', seamShot);
        expect(seamShot.maskPx >= MIN_MASK_PX,
            `AC-4: the seam tank draws a silhouette of at least ${MIN_MASK_PX} px`
            + ' (a smaller one is a staging failure, not evidence)', seamShot);
        // Without this, "nothing was occluded" could equally mean "no deck was
        // ever over this cell", which is not what AC-4 claims and cannot fail.
        expect(seamShot.coverFraction >= MIN_COVER,
            `AC-4: the deck really does stand over this seam cell -- it paints at least`
            + ` ${(MIN_COVER * 100).toFixed(0)}% of the tank's silhouette when the tank is not there`,
            { coverFraction: seamShot.coverFraction, coverPx: seamShot.coverPx, maskPx: seamShot.maskPx,
                floor: MIN_COVER, cell: [seamShot.rx, seamShot.ry] });
        expect(seamShot.fraction <= OCCLUSION_MAX,
            'AC-4: the seam-cell tank keeps its silhouette -- the deck sprite covers at most'
            + ` ${(OCCLUSION_MAX * 100).toFixed(0)}% of it`,
            { fraction: seamShot.fraction, occludedPx: seamShot.occludedPx, maskPx: seamShot.maskPx,
                limit: OCCLUSION_MAX });
        await page.waitForTimeout(2000);

        section('AC-5: the under-deck tank stays behind the deck');
        await caption(page, 'yr-bridge-end-cells | AC-5\nunder the deck: the deck sprite must still cover the tank');
        // Walk the span from mid-span outwards and keep the first cell whose
        // subject is actually drawn (see `placeUnder`). Every candidate's
        // numbers are printed, so the choice is visible rather than implied.
        const laneMidIndex = Math.floor(staged.lane.length / 2);
        const byDistance = staged.lane
            .map(([rx, ry], index) => ({ rx, ry, away: Math.abs(index - laneMidIndex) }))
            .sort((a, b) => a.away - b.away);
        const underRows = [];
        let underShot = null;
        for (const candidate of byDistance) {
            const placed = await placeTank(page, 'under', TANK, { rx: candidate.rx, ry: candidate.ry });
            expect(!placed.error, 'AC-5: the under-deck tank was placed', placed);
            await page.waitForTimeout(250);
            const shot = await occlusion(page, {
                who: 'under', radiusTiles: SUBJECT_RADIUS_TILES, threshold: DIFF_THRESHOLD,
                leptonsPerTile: LEPTONS_PER_TILE,
            });
            expect(!shot.error, 'AC-5: the under-deck tank was read back', shot);
            underRows.push({
                cell: `${shot.rx},${shot.ry},${shot.tileZ}`, awayFromMid: candidate.away,
                drawHeight: shot.drawHeight, deckPlane: placed.deckPlane,
                maskPx: shot.maskPx, coverFraction: shot.coverFraction,
                occludedPx: shot.occludedPx, fraction: shot.fraction,
                drawn: shot.maskPx >= MIN_MASK_PX,
            });
            if (shot.maskPx >= MIN_MASK_PX) { underShot = shot; break; }
        }
        table('  AC-5: candidate cells under the deck, nearest mid-span first', underRows);
        await phase('AC-5 readback');
        expect(underShot !== null,
            `AC-5: some cell under the deck draws the subject at ${MIN_MASK_PX} px or more`
            + ' (a subject the ravine wall hides is a staging failure, not evidence)',
            { tried: underRows.length, best: Math.max(...underRows.map((row) => row.maskPx)) });
        log(`  under-deck readback ${JSON.stringify(underShot)}`);
        expect(underShot.drawHeight < staged.deckPlane,
            'AC-5: the under-deck tank stands BELOW the deck plane', underShot);
        // The guard on over-broadness. A bucket keyed on "a bridge is nearby"
        // rather than on height puts this tank in front of the deck and collapses
        // this fraction to ~0. If it ever does, the fix is over-broad and this
        // threshold must NOT be loosened to make the run pass.
        expect(underShot.fraction >= OCCLUSION_MIN,
            'AC-5: the deck still paints over a tank on the ground beneath it -- at least'
            + ` ${(OCCLUSION_MIN * 100).toFixed(0)}% of its silhouette`,
            { fraction: underShot.fraction, occludedPx: underShot.occludedPx, maskPx: underShot.maskPx,
                floor: OCCLUSION_MIN });
        table('  AC-4 vs AC-5: the same measurement, opposite verdicts', [
            { subject: 'on the seam cell', tile: `${seamShot.rx},${seamShot.ry}`, drawHeight: seamShot.drawHeight,
                deckPlane: staged.deckPlane, onBridge: seamShot.onBridge,
                maskPx: seamShot.maskPx, occludedPx: seamShot.occludedPx, fraction: seamShot.fraction,
                wanted: `<= ${OCCLUSION_MAX}` },
            { subject: 'under the deck', tile: `${underShot.rx},${underShot.ry}`, drawHeight: underShot.drawHeight,
                deckPlane: staged.deckPlane, onBridge: underShot.onBridge,
                maskPx: underShot.maskPx, occludedPx: underShot.occludedPx, fraction: underShot.fraction,
                wanted: `>= ${OCCLUSION_MIN}` },
        ]);
        await page.waitForTimeout(2000);

        // ----------------------------------------------------- AC-6: the drive
        section('AC-6: driving deck -> head -> seam without a pop');
        // Both static tanks stand ON the route (the seam tank literally blocks
        // the head), so they go before the crossing starts.
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            for (const key of ['seam', 'under']) {
                const unit = cast[key];
                if (unit?.isSpawned) cast.game.unspawnObject(unit);
                unit?.dispose();
                cast[`${key}Gone`] = true;
            }
        });
        const mover = await page.evaluate(([unitName, vehicleType]) => {
            const debug = window.__ra2debug;
            const game = debug.game;
            const rules = game.rules.getObject(unitName, vehicleType);
            const unit = game.createUnitForPlayer(rules, debug.localPlayer);
            try {
                game.spawnObject(unit, window.__e2eSpan.bankA);
            } catch (error) {
                return { error: `could not spawn the mover on bank A: ${error}` };
            }
            window.__e2eCast.mover = unit;
            return {
                id: unit.id, tile: [unit.tile.rx, unit.tile.ry, unit.tile.z],
                onBridge: !!unit.onBridge, elev: unit.tileElevation ?? 0,
                hp: unit.healthTrait.getHitPoints(),
            };
        }, [TANK, ObjectType.Vehicle]);
        expect(!mover.error, 'AC-6: a fresh tank stands on bank A with nothing preset', mover);
        expect(mover.onBridge === false,
            'AC-6: the driving tank starts off the bridge -- the sim, not the scenario, flips onBridge', mover);
        const startHp = mover.hp;

        const seamKeys = new Set(staged.seamCandidates.map(([rx, ry]) => `${rx},${ry}`));
        const deckKeys = new Set(await page.evaluate(() =>
            window.__e2eSpan.deckTiles.map((tile) => `${tile.rx},${tile.ry}`)));
        const laneAxisValues = staged.lane.map(([rx, ry]) => (staged.axis === 'rx' ? rx : ry));
        const laneMin = Math.min(...laneAxisValues);
        const laneMax = Math.max(...laneAxisValues);
        // Purely POSITIONAL, never "how it got here": a readback slower than one
        // cell of travel would otherwise manufacture a transition mid-span and
        // skip exactly the samples the crossing is here for.
        const classify = (row) => {
            const key = `${row.rx},${row.ry}`;
            if (seamKeys.has(key)) return 'seam';
            if (deckKeys.has(key) && row.onBridge) return 'deck';
            return 'other';
        };
        const nearHead = (row) => {
            const value = staged.axis === 'rx' ? row.rx : row.ry;
            return Math.min(Math.abs(value - laneMin), Math.abs(value - laneMax)) <= NEAR_HEAD_TILES;
        };

        // Two round trips, not one. Only ONE of a span's two seam cells has deck
        // standing over it (the sprite is drawn up-screen of its own cell), and a
        // tank crosses that cell in about nine ticks -- roughly one readback. Two
        // crossings therefore yield two covered seam samples, and the criterion
        // wants four; four crossings yield four. The extra legs cost ~10 s.
        const bankATile = { rx: staged.bankA[0], ry: staged.bankA[1] };
        const bankBTile = { rx: staged.bankB[0], ry: staged.bankB[1] };
        const legs = [1, 2, 3, 4].map((crossing) => ({
            crossing,
            name: `crossing ${crossing} of 4: ${crossing % 2 ? 'bank A -> bank B' : 'back to bank A'}`,
            target: crossing % 2 ? bankBTile : bankATile,
        }));
        let sampleIndex = 0;
        const captionsShown = new Set();

        for (const leg of legs) {
            await caption(page, `yr-bridge-end-cells | AC-6\n${leg.name}: the occlusion must not change at the head`);
            await orderUnitsAtTile(page, [mover.id], OrderType.Move, leg.target);
            const first = await page.evaluate(moverProbe);
            const startTick = first.tick;
            let lastChange = first.tick;
            let lastKey = null;
            let arrivedRow = null;
            for (;;) {
                await page.waitForTimeout(PROBE_MS);
                const row = await page.evaluate(moverProbe);
                const key = `${row.rx},${row.ry},${row.onBridge},${row.tasks}`;
                if (key !== lastKey) { lastKey = key; lastChange = row.tick; }
                // Alive, not unharmed: a destroyed tank has no silhouette and
                // every number after it would be about nothing, while a few
                // points of damage from a passing AI change no pixel this
                // scenario counts (it took 50 on the 2026-09-06 run).
                expect(row.hp > 0, 'AC-6: the tank is alive for the whole crossing',
                    { hp: row.hp, startHp, tile: `${row.rx},${row.ry}` });
                if (cheb(row, leg.target) <= 1 && row.tasks === 0) { arrivedRow = row; break; }
                expect(row.tick - lastChange < STUCK_SECONDS * ticksPerSecond,
                    `AC-6: the tank is not stuck on "${leg.name}"`,
                    { tile: `${row.rx},${row.ry}`, target: leg.target, onBridge: row.onBridge,
                        moveState: row.moveState, tasks: row.tasks,
                        stillSeconds: Number(((row.tick - lastChange) / ticksPerSecond).toFixed(1)) });
                expect(row.tick - startTick < LEG_SECONDS * ticksPerSecond,
                    `AC-6: the tank finished "${leg.name}" within ${LEG_SECONDS} s`,
                    { tile: `${row.rx},${row.ry}`, target: leg.target, tasks: row.tasks });

                const kind = classify(row);
                if (kind === 'other' || !nearHead(row)) continue;
                const shot = await occlusion(page, {
                    who: 'mover', radiusTiles: SUBJECT_RADIUS_TILES, threshold: DIFF_THRESHOLD,
                    leptonsPerTile: LEPTONS_PER_TILE,
                });
                expect(!shot.error, `AC-6 sample ${sampleIndex}: the tank was read back`, shot);
                const record = {
                    i: sampleIndex, crossing: leg.crossing, tick: shot.tick,
                    tile: `${shot.rx},${shot.ry}`, cls: kind,
                    onBridge: shot.onBridge, elev: shot.elev, drawHeight: shot.drawHeight,
                    maskPx: shot.maskPx, coverPx: shot.coverPx, coverFraction: shot.coverFraction,
                    occludedPx: shot.occludedPx, fraction: shot.fraction,
                    covered: shot.coverFraction >= MIN_COVER,
                    shrouded: shot.shrouded,
                };
                samples.push(record);
                expect(shot.shrouded === false,
                    `AC-6 sample ${sampleIndex}: the tank is out of the shroud`, record);
                expect(shot.maskPx >= MIN_MASK_PX,
                    `AC-6 sample ${sampleIndex}: the tank draws a silhouette of at least ${MIN_MASK_PX} px`
                    + ' (a smaller one is a staging failure, not evidence)', record);
                // The criterion itself, asserted on the spot so a RED run fails
                // on the FIRST bad sample rather than in a summary at the end.
                expect(shot.fraction <= OCCLUSION_MAX,
                    `AC-6 sample ${sampleIndex} (${kind}): the occlusion did not change across the transition`
                    + ` -- at most ${(OCCLUSION_MAX * 100).toFixed(0)}% of the silhouette covered`,
                    { ...record, limit: OCCLUSION_MAX });
                sampleIndex++;
                if (!captionsShown.has(kind)) {
                    captionsShown.add(kind);
                    await caption(page, kind === 'seam'
                        ? 'yr-bridge-end-cells | AC-6\non the seam cell: onBridge is false, the tank stays in front'
                        : 'yr-bridge-end-cells | AC-6\non the deck: the tank is in front of its own bridge');
                }
            }
            log(`  leg "${leg.name}" done in`
                + ` ${((arrivedRow.tick - startTick) / ticksPerSecond).toFixed(1)} s`
                + ` (${arrivedRow.tick - startTick} ticks at ${ticksPerSecond}/s),`
                + ` ${samples.length} samples so far`);
            await phase(`leg: ${leg.name}`);
        }

        const seamSamples = samples.filter((row) => row.cls === 'seam');
        const coveredSeamSamples = seamSamples.filter((row) => row.covered);
        const deckSamples = samples.filter((row) => row.cls === 'deck' && row.covered);
        table('  AC-6: every sample across the crossings', samples,
            ['i', 'crossing', 'tick', 'tile', 'cls', 'onBridge', 'drawHeight', 'maskPx',
                'coverFraction', 'covered', 'occludedPx', 'fraction']);
        log(`  ${samples.length} samples: ${seamSamples.length} on a seam cell`
            + ` (${coveredSeamSamples.length} of them with the deck standing over the tank),`
            + ` ${deckSamples.length} covered on the deck;`
            + ` worst fraction ${Math.max(...samples.map((row) => row.fraction))}`);
        expect(seamSamples.length >= MIN_SEAM_SAMPLES,
            `AC-6: at least ${MIN_SEAM_SAMPLES} samples landed ON a seam cell`
            + ' (a crossing that never sampled the seam is a staging failure, not a pass)',
            { seam: seamSamples.length, of: samples.length, seamCells: staged.seamCandidates });
        // And at least one of them where the deck genuinely stands over the tank:
        // on the far side of a span the deck sprite does not reach the seam cell
        // at all, and a sample there cannot tell a fixed bucket from a broken one.
        expect(coveredSeamSamples.length >= MIN_COVERED_SEAM_SAMPLES,
            `AC-6: at least ${MIN_COVERED_SEAM_SAMPLES} of the seam samples had the deck over the tank`,
            { covered: coveredSeamSamples.length, seam: seamSamples.length, minCover: MIN_COVER,
                worstCover: Math.max(...seamSamples.map((row) => row.coverFraction)) });
        expect(deckSamples.length >= MIN_DECK_SAMPLES,
            `AC-6: at least ${MIN_DECK_SAMPLES} covered samples landed on the deck, so the transition`
            + ' has two sides', { covered: deckSamples.length, of: samples.length });
        await phase('drive done');

        // ------------------------------- the deck pixel the raycast can miss
        // Zone A could not close this with a unit test: when the entity raycast
        // misses the bridge overlay on a genuine deck pixel the hover is
        // `tile === groundTile` (the riverbed cell) with `bridgeTile` the deck --
        // structurally identical to a seam hover, which the `dDeck <= dGround`
        // gate of `3ef398b` exists to decline. Only the running game says which
        // way it goes, so the pointer is driven for real.
        section('a deck pixel still orders onto the deck');
        await caption(page, 'yr-bridge-end-cells | deck pick\nclicking a mid-span deck pixel must order onto the deck');
        await selectUnits(page, [mover.id]);
        const pointer = await hoverDeckPixel(page);
        const hover = await readHover(page);
        log(`  pointer at ${JSON.stringify(pointer)} -> hover ${JSON.stringify(hover)}`);
        const wouldOrder = await readMoveTarget(page);
        log(`  the move target the UI builds from that hover: ${JSON.stringify(wouldOrder)}`);
        const clicked = await clickHere(page);
        log(`  clicked ${JSON.stringify(clicked)}`);
        let arrival = null;
        for (let i = 0; i < 60; i++) {
            await page.waitForTimeout(1000);
            arrival = await page.evaluate(moverProbe);
            if (arrival.tasks === 0) break;
        }
        log(`  after the click ${JSON.stringify(arrival)} (aimed at the deck cell ${JSON.stringify(staged.deckMid)})`);
        const onSpanDeck = deckKeys.has(`${arrival.rx},${arrival.ry}`);
        table('  where the click sent the tank', [{
            aimedAt: staged.deckMid.join(','), hoverTile: hover.tile?.join(',') ?? 'none',
            hoverGround: hover.groundTile?.join(',') ?? 'none',
            hoverBridge: hover.bridgeTile?.join(',') ?? 'none',
            dGround: hover.dGround, dDeck: hover.dDeck,
            target: wouldOrder.targetTile?.join(',') ?? 'none', bridgeMode: wouldOrder.bridgeMode,
            objIsBridge: wouldOrder.hoverObjectIsBridge, tileIsDeck: wouldOrder.hoverTileIsBridgeTile,
            ended: `${arrival.rx},${arrival.ry},${arrival.tileZ}`, onBridge: arrival.onBridge,
            elev: arrival.elev, onSpanDeck,
        }]);
        expect(arrival.onBridge === true && onSpanDeck,
            'a deck pixel still orders onto the deck: the tank ends up ON the span, not under it',
            { ended: [arrival.rx, arrival.ry, arrival.tileZ], onBridge: arrival.onBridge, elev: arrival.elev,
                onSpanDeck, hover, wouldOrder, aimedAt: staged.deckMid });
        await phase('deck pick');

        // Before the repair act, which destroys and rebuilds the span: the
        // direction hits stand beside the up-screen heads of the map's spans as
        // the map ships them.
        await directionAct();

        // ------------------------------------------- the repair act (task
        // yr-bridge-bucket-memo-stale-on-repair, its AC-5)
        // A tank parked on the covered seam cell while the span is BROKEN is
        // put in bucket 0 (no deck near it). Repairing the span must put it back
        // in front of the restored deck. The unit never moves, so only the map's
        // deck revision can tell its memo that the bucket is stale: with the
        // revision frozen the tank keeps bucket 0 and the restored deck paints
        // over it (RED).
        section('repair act: a parked tank beside a repaired span');
        await caption(page, 'yr-bridge-bucket-memo-stale-on-repair | AC-5\nbreaking the span, then parking a tank on the seam cell');
        const broken = await page.evaluate(() => {
            const debug = window.__ra2debug;
            const game = debug.game;
            const cast = window.__e2eCast;
            const span = window.__e2eSpan;
            // The mover may stand on the deck (the deck-pick step ended there):
            // take it off before the span goes, or the span takes it.
            const mover = cast.mover;
            if (mover?.isSpawned) game.unspawnObject(mover);
            mover?.dispose();
            cast.moverGone = true;
            // One destroy only takes its domino neighbours (3 of 51 deck tiles on
            // this span, measured), so every piece goes: the span is broken.
            const pieces = span.bridgeObjects.filter((object) => !object.isDestroyed);
            if (!pieces.length) return { error: 'no standing deck piece to destroy' };
            for (const piece of pieces) {
                if (!piece.isDestroyed) game.destroyObject(piece, undefined, true);
            }
            return { destroyedAtTick: game.currentTick, pieces: pieces.length };
        });
        expect(!broken.error, 'repair act: a deck piece of the span was destroyed through the sim', broken);
        let gone = null;
        for (let i = 0; i < 100; i++) {
            await page.waitForTimeout(200);
            gone = await page.evaluate(() => {
                const game = window.__ra2debug.game;
                const left = window.__e2eSpan.deckTiles
                    .filter((tile) => game.map.tileOccupation.getBridgeOnTile(tile)).length;
                return { left, tick: game.currentTick };
            });
            if (gone.left === 0) break;
        }
        expect(gone.left === 0, 'repair act: the destroyed span left no deck on the map', gone);

        // Park the tank NOW: its renderable decides its bucket with no deck near.
        await page.evaluate(() => { const cast = window.__e2eCast; cast.seam = null; cast.seamGone = false; });
        const parked = await placeTank(page, 'seam', TANK, { rx: seamShot.rx, ry: seamShot.ry });
        expect(!parked.error, 'repair act: the tank was parked on the seam cell', parked);
        const routeTilesAct = [...routeTiles, { rx: seamShot.rx, ry: seamShot.ry }];
        const revealedAct = await revealCast(page, ['seam'], { extraTiles: routeTilesAct });
        expect(revealedAct.clear, 'repair act: the seam cell and the span are out of the shroud', revealedAct);
        let framedAct = null;
        for (const padding of FRAME_PADDINGS) {
            framedAct = await frameCast(page, ['seam'], { padding, extraTiles: routeTilesAct });
            framedAct.padding = padding;
            if (framedAct.visible) break;
        }
        expect(framedAct.visible && framedAct.shrouded.length === 0,
            'repair act: the seam tank and the whole span are on screen at once, out of the shroud', framedAct);
        // A caption, not a second markAction: markAction resets the recording's
        // start, and the grouped clip must keep the acts before this one.
        await caption(page, 'yr-bridge-bucket-memo-stale-on-repair | AC-5\nspan broken, tank parked on the seam cell; now repairing the span');
        await page.waitForTimeout(2700);
        const renderOrderOf = () => page.evaluate(() => {
            const debug = window.__ra2debug;
            const object = debug.renderableManager?.getRenderableByGameObject(window.__e2eCast.seam)?.get3DObject?.();
            let order = null;
            object?.traverse((child) => { if (child.isMesh && order === null) order = child.renderOrder; });
            return order;
        });
        const orderBroken = await renderOrderOf();
        // Staging precondition: with the span broken the parked tank sits behind
        // deck height (bucket 0). Were it already in bucket 2, the readback below
        // would pass with the revision frozen too and prove nothing.
        expect(orderBroken === 0,
            'repair act: with the span broken, the parked tank is in draw bucket 0', { orderBroken });
        const repaired = await page.evaluate(() => {
            const debug = window.__ra2debug;
            const game = debug.game;
            const span = window.__e2eSpan;
            const huts = game.world.getAllObjects().filter((object) => object.isBuilding?.() && object.cabHutTrait);
            const hut = huts.find((object) => {
                const bounds = object.cabHutTrait.findClosestBridgeBounds();
                return bounds && `${bounds.start.id}:${bounds.end.id}` === span.specKey;
            });
            if (!hut) return { error: `no bridge repair hut belongs to the span ${span.specKey}`, huts: huts.length };
            if (!hut.cabHutTrait.canRepairBridge()) return { error: 'the hut says the span cannot be repaired' };
            hut.cabHutTrait.repairBridge(game, debug.localPlayer);
            const standing = span.deckTiles.filter((tile) => game.map.tileOccupation.getBridgeOnTile(tile));
            // The repaired deck is NEW objects: point the readback at them.
            span.bridgeObjects = [...new Set(standing.map((tile) => game.map.tileOccupation.getBridgeOnTile(tile)))];
            return { repairedAtTick: game.currentTick, standing: standing.length, of: span.deckTiles.length,
                hut: [hut.tile.rx, hut.tile.ry] };
        });
        expect(!repaired.error, 'repair act: the span was repaired through the sim (the repair hut)', repaired);
        expect(repaired.standing > 0, 'repair act: the repair put deck pieces back on the map', repaired);
        let afterTicks = null;
        for (let i = 0; i < 50; i++) {
            await page.waitForTimeout(100);
            afterTicks = await page.evaluate((from) => window.__ra2debug.game.currentTick - from, repaired.repairedAtTick);
            if (afterTicks >= MIN_TICKS_AFTER_REPAIR) break;
        }
        expect(afterTicks >= MIN_TICKS_AFTER_REPAIR,
            `repair act: at least ${MIN_TICKS_AFTER_REPAIR} ticks passed after the repair before the readback`, { afterTicks });
        await page.waitForTimeout(500);
        await caption(page, 'yr-bridge-bucket-memo-stale-on-repair | AC-5\nspan repaired: the restored deck must not paint over the parked tank');
        const repairShot = await occlusion(page, {
            who: 'seam', radiusTiles: SUBJECT_RADIUS_TILES, threshold: DIFF_THRESHOLD,
            leptonsPerTile: LEPTONS_PER_TILE,
        });
        expect(!repairShot.error, 'repair act: the tank was read back after the repair', repairShot);
        const orderRepaired = await renderOrderOf();
        const ticksAfterRepair = repairShot.tick - repaired.repairedAtTick;
        log(`  repair act: tank render order ${orderBroken} while broken -> ${orderRepaired} after the repair;`
            + ` readback ${JSON.stringify(repairShot)}`);
        table('  repair act: the parked tank across the repair', [{
            cell: `${repairShot.rx},${repairShot.ry}`, repairedAtTick: repaired.repairedAtTick,
            readbackTick: repairShot.tick, ticksAfterRepair, orderBroken, orderRepaired,
            deckPiecesBack: repaired.standing, maskPx: repairShot.maskPx,
            coverFraction: repairShot.coverFraction, occludedPx: repairShot.occludedPx,
            fraction: repairShot.fraction, limit: OCCLUSION_MAX,
        }]);
        await phase('repair act readback');
        expect(repairShot.shrouded === false, 'repair act: the tank is out of the shroud', repairShot);
        expect(repairShot.maskPx >= MIN_MASK_PX,
            `repair act: the tank draws a silhouette of at least ${MIN_MASK_PX} px`, repairShot);
        expect(repairShot.coverFraction >= MIN_COVER,
            'repair act: the restored deck really does stand over this cell -- it paints at least'
            + ` ${(MIN_COVER * 100).toFixed(0)}% of the tank's silhouette when the tank is not there`,
            { coverFraction: repairShot.coverFraction, floor: MIN_COVER });
        expect(ticksAfterRepair >= MIN_TICKS_AFTER_REPAIR,
            `repair act (AC-5): the readback is at least ${MIN_TICKS_AFTER_REPAIR} ticks after the repair`,
            { ticksAfterRepair });
        expect(repairShot.fraction <= OCCLUSION_MAX,
            'repair act (AC-5): the restored deck does not paint over the parked tank -- at most'
            + ` ${(OCCLUSION_MAX * 100).toFixed(0)}% of its silhouette covered`,
            { fraction: repairShot.fraction, limit: OCCLUSION_MAX, ticksAfterRepair, orderBroken, orderRepaired });
        await page.waitForTimeout(2000);

        await caption(page, 'yr-bridge-end-cells | done\n'
            + `seam ${seamShot.fraction} covered, under-deck ${underShot.fraction}, ${samples.length} drive samples`);
        await page.waitForTimeout(2500);
    } finally {
        if (samples.length) {
            table('  samples up to the end of the run', samples,
                ['i', 'crossing', 'tick', 'tile', 'cls', 'onBridge', 'maskPx', 'occludedPx', 'fraction']);
        }
        table(`  phases (speed ${config.gameSpeed} = ${ticksPerSecond} ticks/s)`, phases,
            ['phase', 'tick', 'seconds']);
        await page.evaluate(([key, previous]) => {
            if (previous === null) localStorage.removeItem(key); else localStorage.setItem(key, previous);
        }, [MAP_KEY, previousMap]).catch((error) => log(`  (could not restore ${MAP_KEY}: ${error})`));
        if (staged && !staged.error) {
            await page.evaluate(() => {
                const cast = window.__e2eCast;
                if (!cast) return;
                for (const key of ['seam', 'under', 'mover', 'dir']) {
                    if (cast[`${key}Gone`]) continue;
                    const unit = cast[key];
                    if (!unit) continue;
                    if (unit.isSpawned) cast.game.unspawnObject(unit);
                    unit.dispose();
                }
            }).catch((error) => log(`  (could not despawn the cast: ${error})`));
        }
    }
}
