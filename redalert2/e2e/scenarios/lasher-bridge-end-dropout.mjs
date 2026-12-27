// A Lasher (Yuri's LTNK) driving through the end cells of a high bridge must not
// drop textures: nothing -- hull, deck, ground -- may vanish for a frame
// (task yr-lasher-bridge-end-texture-dropout). The owner saw it in play and
// could not make it happen on demand, so this scenario is a CAPTURE: it records
// every rendered frame of repeated crossings and measures each one.
//
// Atomic scene, one staged map (Meat Grinder, its longest high span), speed 6,
// one LTNK spawned on bank A with nothing preset. It drives bank A -> bank B
// and back, ROUND_TRIPS times at zoom 1.0 and ROUND_TRIPS times at zoom 2.0,
// with the camera still during each leg. Where a whole leg does not fit on
// screen at a zoom, the leg is split at mid-span and each half is framed on the
// head it crosses.
//
// THE RECORDER. `__ra2debug.renderer.render` is wrapped, so every frame the
// game itself draws runs through it (`GameAnimationLoop.render`). Per frame it
// records: tick, tile, onBridge, drawHeight, the map's deck revision, the
// Lasher's draw bucket, whether every batched mesh of the Lasher and every deck
// shape mesh in view was actually DRAWN (an `onBeforeRender` hook on the
// instanced/merged batch mesh that carries it, chained over the existing
// handler, counting only the world camera's pass), and the hull's projected
// screen box. A wrapper on `game.update` records the tile on every tick, so the
// crossings are counted even across frames a readback stalls.
//
// THE OCCLUSION, PER FRAME. Within NEAR_HEAD_TILES of a head the recorder also
// measures how much of the Lasher's silhouette the frame hides, with the
// method of `e2e/lib/deckOcclusion.mjs`, but with the REAL frame as A: the crop
// is read straight after the game's own render of the world scene, before
// anything is re-rendered. A dropout that lives in the real draw path -- a
// batch built from stale state, a mesh skipped for a frame -- shows up there
// and would be invisible in a re-render that rebuilds the batches first.
//     A  the game's own frame                   (read during the real render)
//     B  deck sprites hidden                    (shadow receivers as in A)
//     Bh deck sprites and shadow receivers hidden
//     Ch deck sprites, receivers and the Lasher hidden
//     Dh deck sprites shown, receivers and the Lasher hidden (only on a frame
//        over OCCLUSION_MAX, for the diagnosis: the deck's cover there)
// mask = Bh vs Ch (the silhouette, with no shadow in it); occluded = mask pixels
// where A differs from B. A frame where the hull did not draw at all reads as
// occluded too, which is the point: any hull pixel missing from the real frame
// counts, whatever hid it. After the probe renders the world is restored and
// the game's render runs once more, so the recording shows a normal frame.
//
// Criteria (task doc `## Acceptance criteria (EARS)`):
//   AC-1  near a head and not under the span: at most OCCLUSION_MAX of the
//         Lasher's silhouette hidden, in every probed frame.
//   AC-2  control: an LTNK on the ground beneath the span is at least
//         OCCLUSION_MIN hidden.
//   AC-3  the bucket changes only together with the tile, onBridge or the deck
//         revision.
//   AC-4  every visible batched mesh of the Lasher is drawn through a batch of
//         its own renderOrder, every frame.
//   AC-5  every deck shape mesh whose screen box meets the viewport is a member
//         of a batch drawn that frame (all deck sprites share one batch key, so
//         "its key's batch was drawn" alone would pass a missing sprite).
//   AC-6  RED: E2E_BRIDGE_BUCKET_OVERRIDE=flag must fail AC-1 (the run log).
//   AC-7  staging guard: at least MIN_HEAD_TRANSITIONS on-lane, on-bridge tile
//         transitions across each head, in each direction, at zoom 1 and 2.
//
// Run:  E2E_GAME_SPEED=6 python scripts/e2e/e2e-run.py lasher-dropout --tree <wt> -- bun e2e/run.mjs lasher-bridge-end-dropout
// RED:  E2E_BRIDGE_BUCKET_OVERRIDE=flag E2E_KEEP_GOING=1 (same command)
// Short edit runs: E2E_LASHER_TRIPS=1 E2E_LASHER_ZOOMS=1 (AC-1's staging guard
// and AC-7 then fail by design: both demand zoom 1 and zoom 2).
import { toMenu, toSkirmish } from '../lib/browser.mjs';
import {
    ObjectType, OrderType, revealCast, frameCast, markAction, caption, orderUnitsAtTile,
} from '../lib/game.mjs';
import { deckOcclusionSource } from '../lib/deckOcclusion.mjs';
import { Coords } from '../../src/game/Coords.ts';

export const staging = { free: 'The depth control compares a Lasher beneath the water crossing with one driving on its deck.' };

export const description =
    'A Lasher driving through the end cells of a high bridge keeps every texture: per-frame occlusion, bucket and draw flags over 12 head crossings at zoom 1 and 2';

// The bucket knob is read once and cached before `run` starts, so it goes in
// with `addInitScript`, which means this scenario boots itself.
export const boot = 'none';
export const consoleFilter = /error|uncaught/i;

const MAP_FILE = 'grinder.map';
const MAP_KEY = '_r_lastMap';
const TANK = 'LTNK';
const TASK = 'yr-lasher-bridge-end-texture-dropout';

/** Per-channel difference that counts two renders as differing at a pixel; the
 *  value `bridge-end-cells.mjs` measures with. */
const DIFF_THRESHOLD = 8;
/** AC-1: the share of the silhouette a frame may hide. The value of
 *  `bridge-end-cells.mjs` AC-6 (measured there: at most 0.0332 over 73 drive
 *  samples, alpha residue at the sprite's edge; 0.2782 with the flag bucket). */
const OCCLUSION_MAX = 0.1;
/** AC-2: the share the deck must hide of a tank beneath it (measured 0.9833 for
 *  HTNK in `bridge-end-cells.mjs`). */
const OCCLUSION_MIN = 0.5;
/** A silhouette smaller than this is noise or off-camera, not evidence. */
const MIN_MASK_PX = 200;
/** Readback radius around the subject, in tiles (as in `bridge-end-cells.mjs`). */
const SUBJECT_RADIUS_TILES = 1.6;
/** AC-1's zone: this close to a head, along the span axis. */
const NEAR_HEAD_TILES = 4;
/** Seam candidates per end: the first cells past the head without an overlay. */
const SEAM_TILES = 2;
/** AC-7: crossings per head, per direction, per zoom. */
const MIN_HEAD_TRANSITIONS = 3;
/** Probed frames with a usable silhouette, per head per zoom, before AC-1 says
 *  anything (a run that probed nothing must not pass). */
const MIN_PROBED_PER_HEAD = 20;
/** AC-2: control frames with a usable silhouette. */
const MIN_UNDER_FRAMES = 5;
const STUCK_SECONDS = 8;
const LEG_SECONDS = 120;
const POLL_MS = 250;
const LEPTONS_PER_TILE = Coords.LEPTONS_PER_TILE;
/** A zoom "took" when the camera reports it within this much. */
const ZOOM_TOLERANCE = 0.03;

const ROUND_TRIPS = Number(process.env.E2E_LASHER_TRIPS || 3);
const ZOOMS = (process.env.E2E_LASHER_ZOOMS || '1,2').split(',').map(Number);
/** The zooms the AC-1 and AC-7 staging guards demand, whatever E2E_LASHER_ZOOMS
 *  drives: a short edit run on one zoom reports those guards red, not green. */
const REQUIRED_ZOOMS = [1, 2];
const VERDICT_ZOOMS = [...new Set([...REQUIRED_ZOOMS, ...ZOOMS])];
/** AC-7: a tick-record transition counts across a head only within this many
 *  cells of the lane across the span axis. */
const LANE_CROSS_SLACK = 1;

const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
const round = (value, digits = 4) => (value === null || value === undefined ? null : Number(value.toFixed(digits)));

/**
 * The longest high span near the MCV (the rule `bridge-end-cells.mjs` stages
 * with, so both scenarios stand on the same span), its lane, its seam
 * candidates and a free passable bank cell past each end. Spawns one LTNK on
 * bank A with nothing preset: the sim decides `onBridge`.
 */
const stage = (page) => page.evaluate(([unitName, vehicleType, seamReach]) => {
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
    const { axis, cross } = span;
    const mid = span.lane[Math.floor(span.lane.length / 2)];
    const deckPlane = mid.tile.z + (mid.bridge.tileElevation ?? 4);

    const rules = game.rules.getObject(unitName, vehicleType);
    const passable = (tile) => map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;
    const free = (tile) => !map.tileOccupation.getObjectsOnTile(tile).length;
    const step = (base, offset, direction) => map.tiles.getByMapCoords(
        axis === 'rx' ? base.rx + direction * offset : base.rx,
        axis === 'ry' ? base.ry + direction * offset : base.ry,
    );
    const ends = [
        { cell: span.lane[0], direction: -1 },
        { cell: span.lane[span.lane.length - 1], direction: +1 },
    ];
    const seamRun = (end) => {
        const run = [];
        for (let offset = 1; offset <= 14 && run.length < seamReach; offset++) {
            const tile = step(end.cell.tile, offset, end.direction);
            if (!tile) break;
            if (map.tileOccupation.getBridgeOnTile(tile)) continue;
            run.push(tile);
        }
        return run;
    };
    const seams = ends.map(seamRun);
    const bankFrom = (end) => {
        let offBridge = null;
        for (let offset = 1; offset <= 12; offset++) {
            const tile = step(end.cell.tile, offset, end.direction);
            if (!tile) break;
            if (!map.tileOccupation.getBridgeOnTile(tile)) { offBridge = offset; break; }
        }
        if (offBridge === null) return null;
        for (let extra = 2; extra <= 6; extra++) {
            const tile = step(end.cell.tile, offBridge + extra, end.direction);
            if (!tile || map.tileOccupation.getBridgeOnTile(tile)) continue;
            if (passable(tile) && free(tile)) return tile;
        }
        return null;
    };
    const bankA = bankFrom(ends[0]);
    const bankB = bankFrom(ends[1]);
    if (!bankA || !bankB) return { error: `no free passable bank cell off the ${bankA ? 'far' : 'near'} end of the span` };

    const unit = game.createUnitForPlayer(rules, me);
    try {
        game.spawnObject(unit, bankA);
    } catch (error) {
        return { error: `could not spawn the Lasher on bank A: ${error}` };
    }
    const laneValues = span.lane.map((cell) => cell.tile[axis]);
    const laneMin = Math.min(...laneValues);
    const laneMax = Math.max(...laneValues);
    const laneCross = mid.tile[cross];
    // Screen row is (rx + ry) - height: the end with the smaller row is drawn
    // up-screen. Recorded so a failing frame can be classified by the head's
    // direction on screen.
    const row = (cell) => cell.tile.rx + cell.tile.ry - (cell.tile.z + (cell.bridge.tileElevation ?? 0));
    const headScreen = row(ends[0].cell) < row(ends[1].cell) ? { A: 'up', B: 'down' } : { A: 'down', B: 'up' };
    const bridgeObjects = [...new Set(span.deck.map((cell) => cell.bridge))];
    window.__e2eCast = { game, lasher: unit };
    window.__e2eSpan = {
        axis, cross, laneMin, laneMax, laneCross, deckPlane, headScreen, bridgeObjects,
        deckKeys: span.deck.map((cell) => `${cell.tile.rx},${cell.tile.ry}`),
        seamKeys: seams.flat().map((tile) => `${tile.rx},${tile.ry}`),
    };
    const describe = (tile) => [tile.rx, tile.ry, tile.z];
    return {
        spans: spans.length, axis, laneMin, laneMax, laneCross, deckPlane, headScreen,
        lane: span.lane.map((cell) => [cell.tile.rx, cell.tile.ry]),
        deckCells: span.deck.length, bridgePieces: bridgeObjects.length,
        seamsA: seams[0].map(describe), seamsB: seams[1].map(describe),
        bankA: describe(bankA), bankB: describe(bankB),
        lasherId: unit.id, onBridge: !!unit.onBridge, elev: unit.tileElevation ?? 0,
        hp: unit.healthTrait.getHitPoints(),
    };
}, [TANK, ObjectType.Vehicle, SEAM_TILES]);

/**
 * Install the per-frame recorder (`window.__e2eRec`). Rows accumulate in
 * `rows` while `leg` is set (or `forceProbe`); `ticks` gets one row per tile or
 * onBridge change of the Lasher, per tick. `restore()` takes every wrapper and
 * hook off again.
 */
const installRecorder = (page) => page.evaluate((opts) => {
    const H = new Function(`return ${opts.helpersSource}`)();
    const debug = window.__ra2debug;
    const renderer = debug.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const game = debug.game;
    const span = window.__e2eSpan;
    const cast = window.__e2eCast;
    const batchManager = worldScene.meshBatchManager;
    // `meshBatchManager`, its `batches` map and `getBatchKey` are `private` in
    // TypeScript (`WorldScene.ts`, `MeshBatchManager.ts`) and read here at
    // runtime; a rename must fail loudly instead of recording nothing.
    if (!batchManager?.updateMeshes || !(batchManager.batches instanceof Map) || !batchManager.getBatchKey) {
        throw new Error('recorder: WorldScene.meshBatchManager has no updateMeshes/batches/getBatchKey');
    }
    if (window.__e2eRec) throw new Error('recorder: already installed');
    const deckKeys = new Set(span.deckKeys);
    const seamKeys = new Set(span.seamKeys);
    const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const rec = window.__e2eRec = {
        leg: null, subjectKey: 'lasher', forceProbe: false,
        rows: [], ticks: [], errors: [], frameId: 0, lastTickKey: null,
    };

    // ---- onBeforeRender hooks: "was this mesh drawn by the world camera this frame"
    const hooked = [];
    const hook = (mesh) => {
        if (mesh.__e2eHooked) return;
        const previous = mesh.onBeforeRender;
        mesh.onBeforeRender = function (glRenderer, drawnScene, drawCamera, ...rest) {
            if (drawCamera === camera) this.__e2eDrawn = rec.frameId;
            return previous.call(this, glRenderer, drawnScene, drawCamera, ...rest);
        };
        mesh.__e2eHooked = true;
        hooked.push({ mesh, previous });
    };
    // ---- batch membership: "which BatchedMeshes did this batch take in"
    // Neither MeshMergingBatch nor MeshInstancingBatch keeps the list it was
    // handed, and every deck shape mesh shares one batch key (same material,
    // vertex count and renderOrder), so "the batch of its key was drawn" says
    // nothing about one sprite. `setMeshes` is wrapped per batch instance to keep
    // the array it was handed (a fresh `splice` result each call, so the
    // reference is safe to hold). New batches are wrapped in the manager's
    // `add`, which `fillBatches` calls before the first `setMeshes`.
    const tracked = [];
    const trackBatch = (batch) => {
        if (typeof batch?.setMeshes !== 'function' || batch.__e2eTracked) return;
        const previous = batch.setMeshes;
        const own = hasOwn(batch, 'setMeshes');
        batch.setMeshes = function (meshes, ...rest) {
            this.__e2eMembers = meshes;
            return previous.call(this, meshes, ...rest);
        };
        batch.__e2eTracked = true;
        tracked.push({ batch, previous, own });
    };
    for (const list of batchManager.batches.values()) list.forEach(trackBatch);
    const realAdd = batchManager.add;
    const ownAdd = hasOwn(batchManager, 'add');
    batchManager.add = function (...objects) {
        objects.forEach(trackBatch);
        return realAdd.apply(this, objects);
    };

    // The meshes that actually reach GL for `mesh`: a BatchedMesh lives on
    // layer 1 and is never drawn itself; the batch for its key draws it.
    const drawMeshesOf = (mesh) => {
        if (!mesh.isBatchedMesh) return { batched: false, draws: [mesh], groups: [] };
        const batches = batchManager.batches.get(batchManager.getBatchKey(mesh)) ?? [];
        const draws = [];
        const groups = [];
        for (const batch of batches) {
            const own = [];
            for (const child of batch.get3DObject?.()?.children ?? []) if (child.isMesh) own.push(child);
            draws.push(...own);
            groups.push({ batch, draws: own });
        }
        return { batched: true, draws, groups, batches: batches.length };
    };
    const visibleChain = (object) => {
        for (let node = object; node; node = node.parent) if (!node.visible) return false;
        return true;
    };

    // ---- geometry helpers
    const ratio = () => renderer.pixelRatio ?? renderer.renderer.getPixelRatio();
    const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    /** Screen box (CSS px, top-left origin, world viewport) of the meshes' geometry boxes. */
    const screenBox = (meshes, projector, rect, pixelRatio) => {
        let box = null;
        const Vector3 = projector.Vector3;
        for (const mesh of meshes) {
            const geometry = mesh.geometry;
            if (!geometry) continue;
            if (!geometry.boundingBox) geometry.computeBoundingBox();
            const { min, max } = geometry.boundingBox;
            if (!Number.isFinite(min.x)) continue;
            for (const [cx, cy, cz] of corners) {
                const world = new Vector3(cx ? max.x : min.x, cy ? max.y : min.y, cz ? max.z : min.z)
                    .applyMatrix4(mesh.matrixWorld);
                const p = projector.project(world.x, world.y, world.z);
                const x = p.x / pixelRatio;
                const y = (rect.height - p.y) / pixelRatio;
                box = box === null ? { x0: x, x1: x, y0: y, y1: y }
                    : { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x), y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) };
            }
        }
        return box;
    };
    const roundBox = (box) => (box ? {
        x0: Math.round(box.x0), y0: Math.round(box.y0), x1: Math.round(box.x1), y1: Math.round(box.y1),
    } : null);

    // ---- classification
    const axisValue = (tile) => (span.axis === 'rx' ? tile.rx : tile.ry);
    const crossValue = (tile) => (span.axis === 'rx' ? tile.ry : tile.rx);
    const classify = (tile, onBridge) => {
        const key = `${tile.rx},${tile.ry}`;
        if (deckKeys.has(key)) return onBridge ? 'deck' : 'under';
        if (seamKeys.has(key)) return 'seam';
        return 'bank';
    };

    // ---- the shadow receivers, cached (scene.traverse per frame is the whole scene)
    let receivers = [];
    const refreshReceivers = () => {
        receivers = [];
        scene.traverse((object) => {
            if (object.name === 'map_surface_shadow' || object.name === 'bridge_deck_shadow') receivers.push(object);
        });
    };
    refreshReceivers();

    // Each deck renderable with a stable id for the per-sprite counts.
    const deckRoots = () => span.bridgeObjects
        .map((object) => ({
            id: object.tile ? `${object.tile.rx},${object.tile.ry}` : `#${object.id}`,
            renderable: debug.renderableManager?.getRenderableByGameObject(object),
        }))
        .filter((entry) => entry.renderable);

    const realRender = renderer.render;
    const ownRender = hasOwn(renderer, 'render');
    let renderedThisFrame = false;

    const frame = () => {
        const fid = ++rec.frameId;
        const subject = cast[rec.subjectKey];
        const renderable = subject?.isSpawned ? debug.renderableManager?.getRenderableByGameObject(subject) : null;
        const root = renderable?.get3DObject?.();
        if (!root || !subject.tile) {
            realRender.call(renderer);
            renderedThisFrame = true;
            rec.rows.push({ f: fid, tick: game.currentTick, leg: rec.leg?.id ?? null, who: rec.subjectKey, missing: true });
            return;
        }
        const three = renderer.renderer;
        const gl = three.getContext();
        const pixelRatio = ratio();
        const rect = H.sceneRect(worldScene.viewport, pixelRatio, three.domElement.height);
        const projector = H.makeProjector(camera, rect);
        const tile = subject.tile;
        const elev = subject.tileElevation ?? 0;
        const onBridge = !!subject.onBridge;
        const cls = classify(tile, onBridge);
        const value = axisValue(tile);
        const toA = Math.abs(value - span.laneMin);
        const toB = Math.abs(value - span.laneMax);
        const head = toA <= toB ? 'A' : 'B';
        const dist = Math.min(toA, toB);
        const near = dist <= opts.nearHeadTiles && Math.abs(crossValue(tile) - span.laneCross) <= opts.nearHeadTiles;

        // The Lasher's meshes as they stand after this frame's update.
        const subjectMeshes = [];
        root.traverseVisible((object) => { if (object.isMesh) subjectMeshes.push(object); });
        // The bucket of the first VISIBLE mesh: a hidden child (a turret
        // variant, a muzzle flash) may carry a stale renderOrder.
        const bucket = subjectMeshes[0]?.renderOrder ?? null;
        const lasherDraws = subjectMeshes.map((mesh) => ({ mesh, ...drawMeshesOf(mesh) }));
        for (const entry of lasherDraws) entry.draws.forEach(hook);

        // The deck shape meshes whose screen box meets the viewport.
        const decks = [];
        const viewW = rect.width / pixelRatio;
        const viewH = rect.height / pixelRatio;
        for (const { id, renderable: deckRenderable } of deckRoots()) {
            const shape = deckRenderable.mainRenderable?.getShapeMesh?.();
            if (!shape) continue;
            const box = screenBox([shape], projector, rect, pixelRatio);
            if (!box || box.x1 < 0 || box.y1 < 0 || box.x0 > viewW || box.y0 > viewH) continue;
            const entry = { id, shape, visible: visibleChain(shape), ...drawMeshesOf(shape) };
            entry.draws.forEach(hook);
            decks.push(entry);
        }

        // The crop to read during the real render, near a head only.
        const probing = rec.forceProbe || (near && cls !== 'under');
        const position = subject.position.worldPosition;
        const centre = projector.project(position.x, position.y, position.z);
        const read = probing
            ? H.cropAround(centre, opts.radiusTiles * projector.tilePx(opts.leptonsPerTile), rect) : null;
        let realA = null;
        const realThreeRender = three.render;
        const ownThree = hasOwn(three, 'render');
        if (read) {
            three.render = function (drawnScene, drawCamera) {
                const out = realThreeRender.call(this, drawnScene, drawCamera);
                if (drawnScene === scene && realA === null) realA = H.readCrop(gl, rect, read);
                return out;
            };
        }
        try {
            realRender.call(renderer);
        } finally {
            if (read) {
                if (ownThree) three.render = realThreeRender; else delete three.render;
            }
        }
        renderedThisFrame = true;

        // Draw flags of the real frame.
        const lasherBad = [];
        const plainBad = [];
        let batchedCount = 0;
        for (const entry of lasherDraws) {
            const drawn = entry.draws.filter((mesh) => mesh.__e2eDrawn === fid);
            if (!entry.batched) {
                if (entry.mesh.layers.test(camera.layers) && !drawn.length) {
                    plainBad.push({ name: entry.mesh.name || entry.mesh.type, order: entry.mesh.renderOrder });
                }
                continue;
            }
            batchedCount++;
            // The batch is looked up by a key that contains the mesh's
            // renderOrder, so "drawn" here already means "drawn through a batch
            // of its own renderOrder".
            if (!drawn.length) {
                lasherBad.push({ why: 'batch not drawn', order: entry.mesh.renderOrder,
                    batches: entry.batches, drawMeshes: entry.draws.length });
            }
        }
        // A deck sprite passes only when a batch that took it in (its member
        // list) was itself drawn this frame.
        const deckBad = [];
        for (const entry of decks) {
            if (!entry.visible) { deckBad.push({ id: entry.id, why: 'hidden', order: entry.shape.renderOrder }); continue; }
            if (!entry.batched) {
                if (!entry.draws.some((mesh) => mesh.__e2eDrawn === fid)) {
                    deckBad.push({ id: entry.id, why: 'not drawn', batched: false, order: entry.shape.renderOrder });
                }
                continue;
            }
            const drawnGroups = entry.groups.filter((group) => group.draws.some((mesh) => mesh.__e2eDrawn === fid));
            const memberOf = entry.groups.filter((group) => group.batch.__e2eMembers?.includes(entry.shape));
            if (!drawnGroups.some((group) => memberOf.includes(group))) {
                deckBad.push({ id: entry.id, why: drawnGroups.length ? 'not a member of a drawn batch' : 'not drawn',
                    batches: entry.batches, drawn: drawnGroups.length, memberOf: memberOf.length,
                    order: entry.shape.renderOrder });
            }
        }

        // The probe renders, then the world restored and drawn again.
        let probe = null;
        if (read && realA) {
            const started = performance.now();
            const deckSprites = [];
            for (const { renderable: deckRenderable } of deckRoots()) {
                for (const child of deckRenderable.get3DObject?.()?.children ?? []) {
                    if (child.name !== 'bridge_deck_shadow') deckSprites.push(child);
                }
            }
            if (receivers.some((mesh) => !mesh.parent)) refreshReceivers();
            const wasDeck = deckSprites.map((mesh) => mesh.visible);
            const wasReceiver = receivers.map((mesh) => mesh.visible);
            const wasSubject = root.visible;
            const render = () => H.renderCrop({
                three, gl, scene, camera, batchManager, batchCamera: camera, rect, ratio: pixelRatio, read, scissor: 'crop',
            });
            try {
                for (const mesh of deckSprites) mesh.visible = false;
                const withoutDeck = render();
                for (const mesh of receivers) mesh.visible = false;
                const withoutDeckBare = render();
                root.visible = false;
                const withoutSubjectBare = render();
                const counts = H.countSilhouette({
                    mask: [withoutDeckBare, withoutSubjectBare], occluded: [realA, withoutDeck],
                    w: read.w, h: read.h, threshold: opts.threshold,
                });
                const fraction = counts.maskPx ? counts.occludedPx / counts.maskPx : null;
                let coverFraction = null;
                if (rec.forceProbe || (fraction !== null && fraction > opts.occlusionMax)) {
                    deckSprites.forEach((mesh, index) => { mesh.visible = wasDeck[index]; });
                    const deckOnlyBare = render();
                    const cover = H.countSilhouette({
                        mask: [withoutDeckBare, withoutSubjectBare], occluded: [deckOnlyBare, withoutSubjectBare],
                        w: read.w, h: read.h, threshold: opts.threshold,
                    });
                    coverFraction = cover.maskPx ? cover.occludedPx / cover.maskPx : null;
                }
                probe = {
                    maskPx: counts.maskPx, occludedPx: counts.occludedPx,
                    fraction: fraction === null ? null : Number(fraction.toFixed(4)),
                    coverFraction: coverFraction === null ? null : Number(coverFraction.toFixed(4)),
                    deckChangedPx: counts.deckChangedPx, cropPx: read.w * read.h,
                };
            } finally {
                deckSprites.forEach((mesh, index) => { mesh.visible = wasDeck[index]; });
                receivers.forEach((mesh, index) => { mesh.visible = wasReceiver[index]; });
                root.visible = wasSubject;
                H.rebuildBatches(scene, batchManager, camera);
                three.setScissorTest(false);
                realRender.call(renderer);
            }
            probe.ms = Number((performance.now() - started).toFixed(1));
        }

        rec.rows.push({
            f: fid, tick: game.currentTick, leg: rec.leg?.id ?? null, zoom: rec.leg?.zoom ?? null,
            who: rec.subjectKey, rx: tile.rx, ry: tile.ry, z: tile.z, onBridge, elev,
            drawHeight: tile.z + elev,
            deckRev: renderable.deckNeighbourhood?.deckRevision?.() ?? null,
            bucket, cls, head, dist, near,
            meshes: subjectMeshes.length, batched: batchedCount, lasherBad, plainBad,
            decksInView: decks.length, deckIds: decks.map((entry) => entry.id), deckBad,
            box: roundBox(screenBox(subjectMeshes, projector, rect, pixelRatio)),
            probe,
        });
    };

    renderer.render = function () {
        if (!rec.leg && !rec.forceProbe) return realRender.call(this);
        renderedThisFrame = false;
        try {
            frame();
        } catch (error) {
            // Recorded and surfaced as a failed expectation by the scenario; the
            // frame itself is still drawn so the game keeps running.
            rec.errors.push(String(error?.stack ?? error).slice(0, 600));
            if (!renderedThisFrame) realRender.call(this);
        }
        return undefined;
    };

    // Ticks behind a readback stall still run through this wrapper.
    const realUpdate = game.update;
    const ownUpdate = hasOwn(game, 'update');
    const update = game.update.bind(game);
    game.update = (...args) => {
        const out = update(...args);
        const tank = cast.lasher;
        if (rec.leg && tank?.tile) {
            const key = `${tank.tile.rx},${tank.tile.ry},${!!tank.onBridge}`;
            if (key !== rec.lastTickKey) {
                rec.lastTickKey = key;
                rec.ticks.push({ tick: game.currentTick, rx: tank.tile.rx, ry: tank.tile.ry,
                    onBridge: !!tank.onBridge, leg: rec.leg.id });
            }
        }
        return out;
    };

    rec.restore = () => {
        if (ownRender) renderer.render = realRender; else delete renderer.render;
        if (ownUpdate) game.update = realUpdate; else delete game.update;
        for (const { mesh, previous } of hooked) {
            mesh.onBeforeRender = previous;
            delete mesh.__e2eHooked;
            delete mesh.__e2eDrawn;
        }
        if (ownAdd) batchManager.add = realAdd; else delete batchManager.add;
        for (const { batch, previous, own } of tracked) {
            if (own) batch.setMeshes = previous; else delete batch.setMeshes;
            delete batch.__e2eTracked;
            delete batch.__e2eMembers;
        }
        window.__e2eRec = undefined;
    };
    return { receivers: receivers.length, deckRenderables: deckRoots().length };
}, {
    helpersSource: deckOcclusionSource, threshold: DIFF_THRESHOLD, radiusTiles: SUBJECT_RADIUS_TILES,
    leptonsPerTile: LEPTONS_PER_TILE, nearHeadTiles: NEAR_HEAD_TILES, occlusionMax: OCCLUSION_MAX,
});

const drain = (page) => page.evaluate(() => {
    const rec = window.__e2eRec;
    return { rows: rec.rows.splice(0), ticks: rec.ticks.splice(0), errors: rec.errors.splice(0) };
});

const setLeg = (page, leg) => page.evaluate((value) => {
    const rec = window.__e2eRec;
    rec.leg = value;
    rec.lastTickKey = null;
}, leg);

/** Cheap sim state of the Lasher for the drive loop (no render). */
const lasherProbe = () => {
    const cast = window.__e2eCast;
    const tank = cast.lasher;
    return {
        tick: cast.game.currentTick, rx: tank.tile.rx, ry: tank.tile.ry, onBridge: !!tank.onBridge,
        hp: tank.healthTrait.getHitPoints(), tasks: tank.unitOrderTrait.getTasks().length,
    };
};

/** Spawn (or move) the AC-2 control tank onto a cell, disposing the previous one. */
const placeUnder = (page, tile) => page.evaluate(([unitName, vehicleType, at]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const target = game.map.tiles.getByMapCoords(at.rx, at.ry);
    if (!target) return { error: `no tile at ${at.rx},${at.ry}` };
    if (cast.under) {
        if (cast.under.isSpawned) game.unspawnObject(cast.under);
        cast.under.dispose();
        cast.under = null;
    }
    const unit = game.createUnitForPlayer(game.rules.getObject(unitName, vehicleType), debug.localPlayer);
    try {
        game.spawnObject(unit, target);
    } catch (error) {
        return { error: `could not place the control tank at ${at.rx},${at.ry}: ${error}` };
    }
    cast.under = unit;
    return { rx: target.rx, ry: target.ry, z: target.z, onBridge: !!unit.onBridge, elev: unit.tileElevation ?? 0 };
}, [TANK, ObjectType.Vehicle, tile]);

export async function run({ page, context, expect, table, section, log, config }) {
    const override = process.env.E2E_BRIDGE_BUCKET_OVERRIDE || null;
    if (override) {
        // Read once and cached by `bridgeRenderOrder.ts` (readBucketOverride)
        // the moment the first vehicle renderable updates, so it must be on
        // `window` before the app's own script runs.
        await context.addInitScript((value) => {
            (window.__ra2debug ??= {}).bridgeBucketOverride = value;
        }, override);
    }

    await toMenu(page, { shell: true });
    const previousMap = await page.evaluate((key) => localStorage.getItem(key), MAP_KEY);
    const speed = await toSkirmish(page, { frame: true, map: MAP_FILE });
    const ticksPerSecond = speed.ticksPerSecond;
    const secs = (ticks) => Number((ticks / ticksPerSecond).toFixed(2));
    log(`  skirmish at speed ${config.gameSpeed} (x${speed.speed} = ${ticksPerSecond} ticks/s)`
        + (override ? `; bucket override "${override}" installed before load` : ''));
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6, the speed network games use (60 ticks/s -> multiplier 4)', speed);
    const installed = await page.evaluate(() => window.__ra2debug.bridgeBucketOverride ?? null);
    expect(installed === override,
        override ? `the pre-fix, flag-keyed bucket override "${override}" is in force (RED run)`
            : 'no bucket override is in force: this is the shipped bucket',
        { installed, wanted: override });

    const rows = [];
    const ticks = [];
    const errors = [];
    const legs = [];
    let staged = null;
    let recorder = false;
    try {
        section('the span, its banks and the Lasher');
        staged = await stage(page);
        expect(!staged.error, 'the longest high span near the MCV, its banks and one LTNK on bank A are staged', staged);
        log(`  span: ${staged.lane.length} lane cells on ${staged.axis} ${staged.laneMin}..${staged.laneMax}`
            + ` (cross ${staged.laneCross}), ${staged.deckCells} deck cells, ${staged.bridgePieces} pieces,`
            + ` deck plane ${staged.deckPlane}; head A is ${staged.headScreen.A}-screen, head B ${staged.headScreen.B}-screen`);
        log(`  bank A ${JSON.stringify(staged.bankA)}, bank B ${JSON.stringify(staged.bankB)};`
            + ` seams A ${JSON.stringify(staged.seamsA)}, B ${JSON.stringify(staged.seamsB)}`);
        expect(staged.onBridge === false, 'the Lasher starts off the bridge with nothing preset', staged);
        const startHp = staged.hp;

        const installedRec = await installRecorder(page);
        recorder = true;
        log(`  recorder installed: ${installedRec.receivers} shadow receivers, ${installedRec.deckRenderables} deck renderables`);

        const bankA = { rx: staged.bankA[0], ry: staged.bankA[1] };
        const bankB = { rx: staged.bankB[0], ry: staged.bankB[1] };
        const laneTiles = staged.lane.map(([rx, ry]) => ({ rx, ry }));
        const midTile = laneTiles[Math.floor(laneTiles.length / 2)];
        const valueOf = (tile) => (staged.axis === 'rx' ? tile.rx : tile.ry);
        const seamTiles = (list) => list.map(([rx, ry]) => ({ rx, ry }));
        // The cells one head's crossing passes: its bank, its seam, and the lane
        // up to mid-span.
        const headTiles = (which) => {
            const lane = laneTiles.filter((tile) => (which === 'A'
                ? valueOf(tile) <= valueOf(midTile) : valueOf(tile) >= valueOf(midTile)));
            return [which === 'A' ? bankA : bankB, ...seamTiles(which === 'A' ? staged.seamsA : staged.seamsB), ...lane];
        };
        const allTiles = [bankA, bankB, ...laneTiles, ...seamTiles(staged.seamsA), ...seamTiles(staged.seamsB)];

        // Frame at exactly `zoom` (frameCast's ceiling), all of `tiles` and the
        // Lasher on screen and out of the shroud. `ok` false = does not fit.
        const frameAt = async (zoom, tiles) => {
            const revealed = await revealCast(page, ['lasher'], { extraTiles: tiles });
            const framed = await frameCast(page, ['lasher'], { padding: 0.9, extraTiles: tiles, maxZoom: zoom });
            const zoomTook = Math.abs(framed.zoom.got - zoom) <= ZOOM_TOLERANCE;
            return { revealed, framed, ok: framed.visible && zoomTook && framed.shrouded.length === 0 && revealed.clear };
        };

        // The leg plan: per zoom, ROUND_TRIPS x (A -> B, B -> A); a leg that does
        // not fit at that zoom is split at mid-span, each half framed on its head.
        const plan = [];
        for (const zoom of ZOOMS) {
            const whole = await frameAt(zoom, allTiles);
            const split = !whole.ok;
            log(`  zoom ${zoom}: the whole span ${split ? 'does NOT fit' : 'fits'} at this zoom`
                + ` (wanted ${whole.framed.zoom.wanted}, got ${whole.framed.zoom.got}, visible ${whole.framed.visible})`
                + (split ? ' -> each leg is split at mid-span and framed on the head it crosses' : ''));
            for (let trip = 1; trip <= ROUND_TRIPS; trip++) {
                for (const [from, to, fromName, toName] of [['A', 'B', 'bank A', 'bank B'], ['B', 'A', 'bank B', 'bank A']]) {
                    const toTile = to === 'A' ? bankA : bankB;
                    const name = `zoom ${zoom.toFixed(1)}, trip ${trip} of ${ROUND_TRIPS}: ${fromName} -> ${toName}`;
                    if (!split) {
                        plan.push({ zoom, trip, name, target: toTile, useBridge: undefined, tiles: allTiles, heads: [from, to] });
                    } else {
                        plan.push({ zoom, trip, name: `${name}, first half (head ${from})`, target: midTile,
                            useBridge: true, tiles: headTiles(from), heads: [from] });
                        plan.push({ zoom, trip, name: `${name}, second half (head ${to})`, target: toTile,
                            useBridge: undefined, tiles: headTiles(to), heads: [to] });
                    }
                }
            }
        }

        let marked = false;
        for (const [index, leg] of plan.entries()) {
            const id = index + 1;
            section(`leg ${id} of ${plan.length}: ${leg.name}`);
            const framing = await frameAt(leg.zoom, leg.tiles);
            expect(framing.revealed.clear, `leg ${id}: the Lasher and the cells of the leg are out of the shroud`, framing.revealed);
            expect(framing.ok,
                `leg ${id}: the Lasher and the cells of the leg are on screen at zoom ${leg.zoom}, camera still for the leg`,
                { zoom: framing.framed.zoom, visible: framing.framed.visible, shrouded: framing.framed.shrouded });
            const line = `${TASK} | AC-1 AC-3 AC-4 AC-5 AC-7\nleg ${id} of ${plan.length}, ${leg.name}:`
                + ` every frame near head ${leg.heads.join(' and ')} is measured`;
            if (!marked) {
                await markAction(page, { caption: line });
                marked = true;
            } else {
                await caption(page, line);
                await page.waitForTimeout(600);
            }
            await setLeg(page, { id, zoom: leg.zoom });
            await orderUnitsAtTile(page, [staged.lasherId], OrderType.Move, leg.target, { useBridge: leg.useBridge });
            const first = await page.evaluate(lasherProbe);
            let lastChange = first.tick;
            let lastKey = null;
            let arrived = null;
            for (;;) {
                await page.waitForTimeout(POLL_MS);
                const row = await page.evaluate(lasherProbe);
                const key = `${row.rx},${row.ry},${row.onBridge},${row.tasks}`;
                if (key !== lastKey) { lastKey = key; lastChange = row.tick; }
                // Checked every poll, printed only when they fail: a PASS line per
                // poll buries the leg summaries.
                if (row.hp <= 0) expect(false, `leg ${id}: the Lasher is alive`, { hp: row.hp, startHp });
                if (cheb(row, leg.target) <= 1 && row.tasks === 0) { arrived = row; break; }
                const still = row.tick - lastChange;
                const stuck = still >= STUCK_SECONDS * ticksPerSecond;
                const late = row.tick - first.tick >= LEG_SECONDS * ticksPerSecond;
                if (stuck || late) {
                    expect(false, `leg ${id}: the Lasher reaches ${leg.target.rx},${leg.target.ry}`
                        + ` (not stuck ${STUCK_SECONDS} s, within ${LEG_SECONDS} s)`,
                    { tile: `${row.rx},${row.ry}`, tasks: row.tasks, stillTicks: still, stillSeconds: secs(still),
                        legTicks: row.tick - first.tick });
                    throw new Error(`leg ${id} did not finish; the record after it would be about nothing`);
                }
            }
            expect(arrived.hp > 0, `leg ${id}: the Lasher arrived alive`,
                { tile: `${arrived.rx},${arrived.ry}`, hp: arrived.hp, startHp, ticks: arrived.tick - first.tick });
            await setLeg(page, null);
            const got = await drain(page);
            rows.push(...got.rows);
            ticks.push(...got.ticks);
            errors.push(...got.errors);
            const legTicks = arrived.tick - first.tick;
            const probed = got.rows.filter((row) => row.probe);
            const summary = {
                leg: id, zoom: leg.zoom, name: leg.name, ticks: legTicks, seconds: secs(legTicks),
                frames: got.rows.length,
                framesPerTick: round(got.rows.length / Math.max(1, legTicks), 3),
                probed: probed.length,
                worst: probed.length ? Math.max(...probed.map((row) => row.probe.fraction ?? 0)) : null,
                probeMsMax: probed.length ? Math.max(...probed.map((row) => row.probe.ms)) : null,
            };
            legs.push(summary);
            log(`  leg ${id}: ${legTicks} ticks (${secs(legTicks)} s), ${got.rows.length} frames`
                + ` (${summary.framesPerTick} per tick), ${probed.length} probed, worst ${summary.worst}`);
        }

        // ------------------------------------------------ AC-2: the control
        section('AC-2: an LTNK on the ground beneath the span stays behind the deck');
        await caption(page, `${TASK} | AC-2\ncontrol: an LTNK on the ground under the span must stay behind the deck`);
        const midIndex = Math.floor(laneTiles.length / 2);
        const candidates = laneTiles
            .map((tile, index) => ({ ...tile, away: Math.abs(index - midIndex) }))
            .sort((a, b) => a.away - b.away);
        const underRows = [];
        const candidateRows = [];
        for (const candidate of candidates) {
            const placed = await placeUnder(page, candidate);
            expect(!placed.error, 'AC-2: the control tank was placed', placed);
            const revealed = await revealCast(page, ['lasher', 'under'], { extraTiles: allTiles });
            const framed = await frameCast(page, ['lasher', 'under'], { padding: 0.9, extraTiles: allTiles });
            expect(revealed.clear && framed.visible && framed.shrouded.length === 0,
                'AC-2: the control tank, the Lasher and the span are on screen, out of the shroud',
                { visible: framed.visible, zoom: framed.zoom, shrouded: framed.shrouded });
            await page.evaluate(() => {
                const rec = window.__e2eRec;
                rec.subjectKey = 'under';
                rec.forceProbe = true;
            });
            await page.waitForTimeout(800);
            await page.evaluate(() => { window.__e2eRec.forceProbe = false; window.__e2eRec.subjectKey = 'lasher'; });
            const got = await drain(page);
            errors.push(...got.errors);
            // Only frames that classify the control as beneath the span count: a
            // cell where the spawn put it on the deck is skipped for the next.
            const usable = got.rows.filter((row) => row.who === 'under' && row.cls === 'under'
                && row.probe && row.probe.maskPx >= MIN_MASK_PX);
            candidateRows.push({ cell: `${placed.rx},${placed.ry},${placed.z}`, away: candidate.away,
                onBridge: placed.onBridge, classes: [...new Set(got.rows.map((row) => row.cls))].join(' '),
                frames: got.rows.length, usable: usable.length,
                maskPx: usable[0]?.probe.maskPx ?? Math.max(0, ...got.rows.map((row) => row.probe?.maskPx ?? 0)) });
            if (usable.length >= MIN_UNDER_FRAMES) { underRows.push(...usable); break; }
        }
        table('  AC-2: control cells under the deck, nearest mid-span first', candidateRows);
        expect(underRows.length >= MIN_UNDER_FRAMES,
            `AC-2: at least ${MIN_UNDER_FRAMES} control frames on a ground cell beneath the span draw a silhouette of ${MIN_MASK_PX} px or more`,
            { frames: underRows.length, candidates: candidateRows.length });
        const underWorst = underRows.length ? Math.min(...underRows.map((row) => row.probe.fraction)) : null;
        expect(underRows.length > 0 && underRows.every((row) => row.cls === 'under' && row.probe.fraction >= OCCLUSION_MIN),
            `AC-2: the deck hides at least ${OCCLUSION_MIN} of the control tank's silhouette in every frame`,
            { frames: underRows.length, least: underWorst, cover: underRows[0]?.probe.coverFraction ?? null,
                classes: [...new Set(underRows.map((row) => row.cls))] });
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            if (cast.under?.isSpawned) cast.game.unspawnObject(cast.under);
            cast.under?.dispose();
            cast.under = null;
        });

        // ------------------------------------------------ the verdicts
        section('verdicts over the per-frame record');
        await caption(page, `${TASK} | verdicts\nAC-1 AC-3 AC-4 AC-5 AC-7 over ${rows.length} recorded frames`);
        expect(errors.length === 0, 'the recorder threw in no frame', { errors: errors.slice(0, 3), count: errors.length });
        const lasherRows = rows.filter((row) => row.who === 'lasher' && !row.missing);
        expect(rows.every((row) => !row.missing), 'the Lasher had a 3D object in every recorded frame',
            { missing: rows.filter((row) => row.missing).length });

        table('  legs (frames per tick = rendered frames / game ticks of the leg)', legs);
        const totalTicks = legs.reduce((sum, leg) => sum + leg.ticks, 0);
        const probedRows = lasherRows.filter((row) => row.probe);
        // Ticks spent near a head, from the per-tick record: each tile row owns the
        // ticks until the next row of the same leg.
        let nearTicks = 0;
        for (let i = 0; i < ticks.length - 1; i++) {
            if (ticks[i + 1].leg !== ticks[i].leg) continue;
            const value = staged.axis === 'rx' ? ticks[i].rx : ticks[i].ry;
            const dist = Math.min(Math.abs(value - staged.laneMin), Math.abs(value - staged.laneMax));
            if (dist <= NEAR_HEAD_TILES) nearTicks += ticks[i + 1].tick - ticks[i].tick;
        }
        const fpt = round(lasherRows.length / Math.max(1, totalTicks), 3);
        const probedFpt = round(probedRows.length / Math.max(1, nearTicks), 3);
        log(`  ${lasherRows.length} frames over ${totalTicks} ticks (${secs(totalTicks)} s): ${fpt} frames per tick;`
            + ` near a head ${probedRows.length} probed frames over ${nearTicks} ticks: ${probedFpt} probed frames per tick`
            + (probedFpt < 1 ? ' -- BELOW one frame per tick: a dropout shorter than a frame interval can fall between frames' : ''));

        // AC-7's transitions, from the per-tick record. One counts only on the
        // lane (within LANE_CROSS_SLACK cells of it across the span axis, on both
        // sides of the step) and only when the lane-side row is on the bridge: a
        // whole-span leg leaves the route to the pathfinder, and a route under
        // the span or around the ravine also passes laneMin/laneMax.
        const legZoom = new Map(legs.map((leg) => [leg.leg, leg.zoom]));
        const axisOf = (row) => (staged.axis === 'rx' ? row.rx : row.ry);
        const crossOf = (row) => (staged.axis === 'rx' ? row.ry : row.rx);
        const onLane = (row) => Math.abs(crossOf(row) - staged.laneCross) <= LANE_CROSS_SLACK;
        const crossings = new Map();
        const crossedHeads = new Set();
        let offLaneSteps = 0;
        for (let i = 1; i < ticks.length; i++) {
            const a = ticks[i - 1];
            const b = ticks[i];
            if (a.leg !== b.leg) continue;
            const va = axisOf(a);
            const vb = axisOf(b);
            const zoom = legZoom.get(b.leg);
            const add = (head, direction, laneSide) => {
                if (!onLane(a) || !onLane(b) || !laneSide.onBridge) { offLaneSteps++; return; }
                const key = `zoom ${zoom} | head ${head} | ${direction}`;
                crossings.set(key, (crossings.get(key) ?? 0) + 1);
                crossedHeads.add(`${b.leg}|${head}`);
            };
            if (va >= staged.laneMin && vb < staged.laneMin) add('A', 'off the span', a);
            if (va < staged.laneMin && vb >= staged.laneMin) add('A', 'onto the span', b);
            if (va <= staged.laneMax && vb > staged.laneMax) add('B', 'off the span', a);
            if (va > staged.laneMax && vb <= staged.laneMax) add('B', 'onto the span', b);
        }

        // AC-1
        const neighbours = (row) => {
            const index = lasherRows.indexOf(row);
            return lasherRows.slice(Math.max(0, index - 2), index + 3).map((other) => ({
                f: other.f, tick: other.tick, tile: `${other.rx},${other.ry}`, cls: other.cls, onBridge: other.onBridge,
                drawHeight: other.drawHeight, bucket: other.bucket, deckRev: other.deckRev,
                fraction: other.probe?.fraction ?? null, maskPx: other.probe?.maskPx ?? null,
                cover: other.probe?.coverFraction ?? null, box: other.box,
            }));
        };
        const ac1Rows = probedRows.filter((row) => row.cls !== 'under' && row.probe.maskPx >= MIN_MASK_PX);
        const smallMask = probedRows.filter((row) => row.cls !== 'under' && row.probe.maskPx < MIN_MASK_PX);
        const ac1Bad = ac1Rows.filter((row) => row.probe.fraction > OCCLUSION_MAX);
        const byKey = (list, keyOf) => {
            const groups = new Map();
            for (const row of list) {
                const key = keyOf(row);
                const group = groups.get(key) ?? { key, frames: 0, over: 0, worst: 0, worstFrame: null };
                group.frames++;
                if (row.probe.fraction > OCCLUSION_MAX) group.over++;
                if (row.probe.fraction > group.worst) { group.worst = row.probe.fraction; group.worstFrame = row.f; }
                groups.set(key, group);
            }
            return [...groups.values()].sort((a, b) => String(a.key).localeCompare(String(b.key)));
        };
        table('  AC-1: worst occlusion per tile class', byKey(ac1Rows, (row) => row.cls));
        table('  AC-1: worst occlusion per zoom', byKey(ac1Rows, (row) => `zoom ${row.zoom}`));
        table('  AC-1: worst occlusion per head (screen side) and zoom', byKey(ac1Rows,
            (row) => `head ${row.head} (${staged.headScreen[row.head]}-screen), zoom ${row.zoom}`));
        if (ac1Bad.length) {
            table('  AC-1: frames over the limit, by bucket / tile class / head on screen / zoom',
                byKey(ac1Bad, (row) => `bucket ${row.bucket} | ${row.cls} | ${staged.headScreen[row.head]}-screen | zoom ${row.zoom}`));
            for (const row of ac1Bad.slice(0, 6)) {
                table(`  AC-1 failing frame ${row.f} (tick ${row.tick}, leg ${row.leg}) and its neighbours`, neighbours(row));
            }
        }
        log(`  AC-1: ${ac1Rows.length} probed frames with a usable silhouette, ${smallMask.length} below ${MIN_MASK_PX} px`);
        // The staging guard counts a frame only on the lane and only in a leg
        // that crossed that head over the bridge (AC-7's rule), so bank frames
        // of a route under the span or around the ravine do not fill it.
        for (const zoom of VERDICT_ZOOMS) {
            for (const head of ['A', 'B']) {
                const count = ac1Rows.filter((row) => row.zoom === zoom && row.head === head
                    && onLane(row) && crossedHeads.has(`${row.leg}|${head}`)).length;
                expect(count >= MIN_PROBED_PER_HEAD,
                    `AC-1 (staging): at least ${MIN_PROBED_PER_HEAD} measured frames on the lane near head ${head}`
                    + ` at zoom ${zoom}, in legs that crossed it over the bridge`,
                    { count, zoomsDriven: ZOOMS, zoomsRequired: REQUIRED_ZOOMS });
            }
        }
        const worstRow = ac1Rows.reduce((a, b) => (b.probe.fraction > (a?.probe.fraction ?? -1) ? b : a), null);
        expect(ac1Bad.length === 0,
            `AC-1: within ${NEAR_HEAD_TILES} tiles of a head the frame hides at most`
            + ` ${(OCCLUSION_MAX * 100).toFixed(0)}% of the Lasher's silhouette, in every probed frame`,
            { over: ac1Bad.length, of: ac1Rows.length, worst: worstRow?.probe.fraction ?? null,
                worstFrame: worstRow ? { f: worstRow.f, tick: worstRow.tick, tile: `${worstRow.rx},${worstRow.ry}`,
                    cls: worstRow.cls, bucket: worstRow.bucket, zoom: worstRow.zoom } : null,
                limit: OCCLUSION_MAX });

        // AC-3
        let bucketChanges = 0;
        const ac3Bad = [];
        for (let i = 1; i < lasherRows.length; i++) {
            const a = lasherRows[i - 1];
            const b = lasherRows[i];
            if (a.leg !== b.leg || a.bucket === b.bucket) continue;
            bucketChanges++;
            const explained = a.rx !== b.rx || a.ry !== b.ry || a.onBridge !== b.onBridge || a.deckRev !== b.deckRev;
            if (!explained) ac3Bad.push(b);
        }
        for (const row of ac3Bad.slice(0, 4)) table(`  AC-3 unexplained bucket change at frame ${row.f}`, neighbours(row));
        // A record with no bucket change at all says nothing about AC-3: the
        // crossings must have moved the Lasher between buckets.
        expect(bucketChanges > 0, 'AC-3 (staging): the Lasher\'s bucket changed at least once over the crossings',
            { bucketChanges });
        expect(ac3Bad.length === 0,
            'AC-3: the Lasher\'s bucket changes between two frames only with its tile, onBridge or the deck revision',
            { bucketChanges, unexplained: ac3Bad.length });

        // AC-4
        const ac4Bad = lasherRows.filter((row) => row.lasherBad.length);
        const batchedChecks = lasherRows.reduce((sum, row) => sum + row.batched, 0);
        const plainBad = lasherRows.filter((row) => row.plainBad.length);
        for (const row of ac4Bad.slice(0, 4)) log(`  AC-4 frame ${row.f}: ${JSON.stringify(row.lasherBad)}`);
        log(`  AC-4: ${batchedChecks} batched-mesh checks over ${lasherRows.length} frames;`
            + ` unbatched meshes not drawn in ${plainBad.length} frames`);
        expect(batchedChecks > 0, 'AC-4 (staging): the Lasher has batched voxel meshes to check', { batchedChecks });
        expect(ac4Bad.length === 0,
            'AC-4: every visible batched mesh of the Lasher is drawn by the batch of its own key (material, geometry, renderOrder), every frame',
            { frames: ac4Bad.length, first: ac4Bad[0] ? { f: ac4Bad[0].f, bad: ac4Bad[0].lasherBad } : null });

        // AC-5
        const ac5Bad = lasherRows.filter((row) => row.deckBad.length);
        const deckChecks = lasherRows.reduce((sum, row) => sum + row.decksInView, 0);
        for (const row of ac5Bad.slice(0, 4)) log(`  AC-5 frame ${row.f}: ${JSON.stringify(row.deckBad)}`);
        const perSprite = new Map();
        for (const row of lasherRows) {
            for (const id of row.deckIds) {
                const entry = perSprite.get(id) ?? { sprite: id, checks: 0, failures: 0 };
                entry.checks++;
                perSprite.set(id, entry);
            }
            for (const bad of row.deckBad) perSprite.get(bad.id).failures++;
        }
        table('  AC-5: checks per deck sprite (bridge piece tile)',
            [...perSprite.values()].sort((a, b) => a.sprite.localeCompare(b.sprite)));
        log(`  AC-5: ${deckChecks} deck-sprite checks over ${lasherRows.length} frames, ${perSprite.size} sprites`);
        expect(deckChecks > 0, 'AC-5 (staging): deck shape meshes were in view to check', { deckChecks });
        expect(ac5Bad.length === 0,
            'AC-5: every deck shape mesh whose screen box meets the viewport is a member of a batch drawn that frame, every frame',
            { frames: ac5Bad.length, first: ac5Bad[0] ? { f: ac5Bad[0].f, bad: ac5Bad[0].deckBad } : null });

        // AC-7 (transitions counted above, before AC-1's staging guard)
        const crossingRows = [];
        for (const zoom of VERDICT_ZOOMS) {
            for (const head of ['A', 'B']) {
                for (const direction of ['onto the span', 'off the span']) {
                    const key = `zoom ${zoom} | head ${head} | ${direction}`;
                    crossingRows.push({ zoom, head, screen: staged.headScreen[head], direction, transitions: crossings.get(key) ?? 0 });
                }
            }
        }
        table('  AC-7: on-lane, on-bridge tile transitions across each head (per-tick record)', crossingRows);
        log(`  AC-7: ${offLaneSteps} head-passing steps off the lane or off the bridge, not counted`);
        expect(crossingRows.every((row) => row.transitions >= MIN_HEAD_TRANSITIONS),
            `AC-7: at least ${MIN_HEAD_TRANSITIONS} on-lane tile transitions over the bridge across each head,`
            + ` in each direction, at zoom ${REQUIRED_ZOOMS.join(' and ')}`,
            { least: Math.min(...crossingRows.map((row) => row.transitions)), zoomsDriven: ZOOMS });

        await caption(page, `${TASK} | done\nAC-1 worst ${worstRow?.probe.fraction ?? '-'} over ${ac1Rows.length} frames;`
            + ` ${bucketChanges} bucket changes, ${ac4Bad.length + ac5Bad.length} frames with a mesh not drawn`);
        await page.waitForTimeout(2500);
    } finally {
        if (recorder) {
            await page.evaluate(() => window.__e2eRec?.restore())
                .catch((error) => log(`  (could not remove the recorder: ${error})`));
        }
        await page.evaluate(([key, previous]) => {
            if (previous === null) localStorage.removeItem(key); else localStorage.setItem(key, previous);
        }, [MAP_KEY, previousMap]).catch((error) => log(`  (could not restore ${MAP_KEY}: ${error})`));
        if (staged && !staged.error) {
            await page.evaluate(() => {
                const cast = window.__e2eCast;
                for (const key of ['lasher', 'under']) {
                    const unit = cast?.[key];
                    if (!unit) continue;
                    if (unit.isSpawned) cast.game.unspawnObject(unit);
                    unit.dispose();
                }
            }).catch((error) => log(`  (could not despawn the cast: ${error})`));
        }
    }
}
