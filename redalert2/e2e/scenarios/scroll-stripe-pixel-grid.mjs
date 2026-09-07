// The committed evidence for yr-desktop-scroll-artifacts: the pixel probes that
// found (rounds 2 and 3) and then cleared the "coloured dots in a line while
// scrolling" defect, as a re-runnable scenario instead of a session scratchpad.
//
// Every number here comes from `three.render(scene, camera)` + `gl.readPixels`
// over the world scene's own GL rect, inside ONE `page.evaluate`:
// `page.screenshot` captures the WebGL canvas black on this machine, and two
// renders in one evaluate cannot have a sim tick between them, so a difference
// between them is the camera and nothing else.
//
// Phases, per pixel-ratio configuration, each captioned on frame:
//   AC-1  the canvas backing store IS the device size it is displayed across,
//         the renderer's ratio is the one three carries, and the world rect is
//         a whole number of device pixels inside that backing store;
//   AC-2  the live scene holds no THREE.AxesHelper (the unit test
//         `WorldSceneDebugGeometry.test.ts` is the static half);
//   AC-3b one device pixel of pan is a RIGID translation of the frame, over
//         explored ground with the shroud boundary inside the rect. The
//         criterion, as the task doc states it: no row of the difference image
//         holds more than 8 mismatched pixels and the total stays under 0.1 % of
//         the rect, shadow-receiver hidden for the readback; floors: 1-LSB
//         quantisation (delta 1), float32 quad-edge ties <= 3 per row; defect
//         signature 74. This is the round-3 instrument: a zoom off the ground
//         lattice re-rasterises whole rows instead of moving them;
//   AC-3a a fully covered map reads 0 non-black pixels, at zoom 1 and one wheel
//         notch in. This is the round-2 instrument: the shroud diamonds only
//         cover the ground because each one ends exactly where its neighbour
//         begins;
//   wheel n notches in and back out returns the zoom to exactly where it was.
//
// Configurations are reached in-run, because the runner gives one display scale
// per process and Native mode has `activePixelRatio` exactly 1 at ANY display
// scale (SPEC-PX-9): Native at UI scale 1 (ratio 1), Native at UI scale 1.25
// (ratio = the UI scale, SPEC-PX-16) and Scaled (ratio = devicePixelRatio). The
// display scale still decides Scaled's ratio and the layout AC-1 measures, so
// the scenario is run twice:
//
//   Run 1: E2E_PORT=<port> bun run e2e scroll-stripe-pixel-grid
//   Run 2: E2E_DSF=1.25 E2E_PORT=<port> bun run e2e scroll-stripe-pixel-grid
//
// RED knob, for confirming the instrument still sees the defect:
//
//   E2E_PX_FORCE_ZOOM=1.0 E2E_DSF=1.25 bun run e2e scroll-stripe-pixel-grid
//
// writes `cameraZoom.zoom` directly, bypassing `zoomOnDeviceGrid`, so the ground
// lattice sits off the device grid exactly as it did before round 3. Measured
// 2026-09-07: at ratio 1 (still on the grid) AC-3b stays at 0 and 1 pixel, and
// at ratio 1.25 with the same forced zoom it goes red at 671 pixels over 22
// rows, 74 of them in one row, against a floor of 3 -- the row-of-dots signature
// the task exists for.
//
// A forced-zoom run does NOT stop at the first red phase: it catches each
// failure, keeps the numbers it printed and carries on, so one RED run
// demonstrates AC-3a and AC-3b at every configuration and ends with a summary
// naming each phase that failed. A normal run stops at the first failure, as
// every other scenario does.
//
// `E2E_PX_HIDE=<names>` overrides which scene objects are hidden for the pixel
// readback (default `map_surface_shadow,bridge_deck_shadow`); it is a
// diagnostic, unset in a normal run.
import { Coords } from '../../src/game/Coords.ts';
import { ObjectType, spawnCast, revealCast, frameCast, markAction, caption, panTo, castSelect } from '../lib/game.mjs';
import { layoutState, setUiScale } from '../lib/layout.mjs';

export const description =
    'Pixel-grid evidence: backing store == device size, no debug geometry, a covered map reads '
    + '0 non-black pixels, and one device pixel of pan is a rigid translation';

// The scenario owns the camera and the zoom: every phase asserts at zoom 1 or
// at a wheel notch it took itself.
export const frame = false;
// It asks about the canvas against the window, and `?shell=1` makes
// `FullScreen.isFullScreen()` answer true unconditionally.
export const shell = false;

const LEPTONS_PER_TILE = Coords.LEPTONS_PER_TILE;
const WORLD_Y_PER_LEVEL = Coords.tileHeightToWorld(1);
// How far past the world rect a tile still has to be unexplored for AC-3a: a
// tile's own quad is 60 logical px wide and 30 tall, so a tile centre two tiles
// outside the rect can still paint inside it.
const COVER_MARGIN_TILES = 2;
// The backing store may be off the displayed device size by float noise only.
const BACKING_BOUND = 1e-4;
// Wheel notches taken in and back out when checking the zoom returns.
const WHEEL_NOTCHES = 3;
// Hidden for the AC-3b renders, and for those only.
//
// These two are the scene's SHADOW RECEIVERS: a plane whose fragments each test
// the directional light's shadow map. That test is not translation-invariant --
// a fragment one device pixel over lands elsewhere inside the shadow map's own
// texel, and the comparison against the stored depth flips near the penumbra
// and near the bias. It is a property of shadow mapping, not of the ground
// lattice this task is about. Measured 2026-09-07 at ratio 1, zoom 1: with the
// receivers drawn, 545 pixels disagreed with the one-pixel translation, every
// worst row within 60 px of a unit; with them hidden, 0. The receivers are
// restored inside the same evaluate, so a failed run cannot leave the world
// without its shadows -- which is why `bridge-end-cells` hides the same two
// objects for its own readback.
// An unset knob takes the default; an empty one means "hide nothing", which is
// how a run asks what the receivers actually contribute.
const HIDE_FOR_PIXELS = process.env.E2E_PX_HIDE === undefined
    ? ['map_surface_shadow', 'bridge_deck_shadow']
    : process.env.E2E_PX_HIDE.split(',').map((name) => name.trim()).filter(Boolean);
// A channel one step off is the same colour quantised the other way, not the
// frame drawing something else: at ratio 1, zoom 1, a one-device-pixel pan left
// 105 such pixels, EVERY one of them off by exactly 1 and none by more, spread
// three to a row over 72 rows. The stripe this task is about swaps a pixel for a
// different tile's content -- deltas in the tens and hundreds -- so it cannot
// hide under this.
const QUANT_TOLERANCE = 1;
// What a rigid translation is allowed to leave behind, measured rather than
// assumed, and shaped like the defect rather than like a round number.
//
// The floor is the quad edge. A ground tile is a 60x30 quad, so at zoom 1.0133 x
// ratio 1.25 its edges fall on device columns exactly 76 px apart, and a camera
// one device pixel over is one device pixel over only up to the float32 the
// matrix is uploaded in -- about a thousandth of a pixel at these world
// magnitudes, which is enough to flip a fragment that sits exactly on such an
// edge. Measured 2026-09-07 at a 125 % display scale: 444 pixels disagreed, on
// EIGHT columns, at 500, 576, 652, 728, 1032, 1108, 1184 and 1260 -- every gap a
// multiple of 76 -- and never more than 3 in any one row.
//
// The defect has the opposite shape. A lattice off the device grid re-rasterises
// whole ROWS of ground: round 3 measured 307 pixels over 6 rows and 610 over 11,
// which is ~51 and ~55 pixels in a single row. So the criterion is the worst
// row, at a bound six times above the floor and six times below the defect, plus
// a ceiling on the total in case something breaks globally.
const RIGID_ROW_FLOOR = 8;
// One pixel in a thousand of the rect; the measured floor is four in ten
// thousand. Not the discriminator -- the row bound is -- but a blow-up that
// stayed under 8 per row would still be caught.
const RIGID_TOTAL_FRACTION = 0.001;
// Two renders of the same camera, back to back: the renderer is deterministic
// here (measured 0 on every run but one, which had a single pixel off by 1).
const NOISE_FLOOR = 2;
/**
 * The zoom written straight into `cameraZoom.zoom`, bypassing the device-grid
 * snap: the RED knob, unset in every green run.
 *
 * Validated rather than taken as read -- a NaN or a zero would be written into
 * the camera and every number the run printed would be about a camera nobody
 * asked for -- but validated inside `run`, not at module load: the runner
 * imports every scenario to build `--list`, so a throw out here would take down
 * a listing that has nothing to do with this knob.
 */
function parseForceZoom() {
    const raw = process.env.E2E_PX_FORCE_ZOOM;
    if (raw === undefined || raw === '') return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`E2E_PX_FORCE_ZOOM must be a finite zoom above 0, got '${raw}'`);
    }
    return value;
}

const round = (value, digits = 4) =>
    (value === null || value === undefined ? null : Number(value.toFixed(digits)));

/**
 * Everything the world scene is drawn with, read through one bridge call --
 * plus the pixel work, because the GL rect arithmetic has to be written once.
 *
 * `op` picks what comes back:
 *   `state`   the layout numbers AC-1 and AC-2 judge;
 *   `ground`  which tiles project inside the rect and whether they are
 *             explored -- the setup assertion both AC-3 phases need;
 *   `pixels`  one render, and the non-black pixels in it;
 *   `shift`   two renders a single device pixel of pan apart, and the pixels
 *             where the second is not the first translated by that pixel.
 */
const probe = (page, arg) => page.evaluate((options) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;
    const canvas = three.domElement;
    // No fallback to three's own ratio: AC-1 asks whether the renderer's ratio
    // is the one three draws with, and a fallback would have it compare three
    // to itself and pass whatever happened.
    if (typeof debug.renderer.pixelRatio !== 'number') {
        throw new Error('probe: Renderer has no numeric pixelRatio field; the AC-1 comparison'
            + ' would be three against itself');
    }
    const ratio = debug.renderer.pixelRatio;

    // `computeSceneViewport` (`src/engine/gfx/Renderer.ts:89-107`) reproduced
    // line for line: the `page.evaluate` boundary takes a source string with no
    // imports, so the duplication is forced. A change to the rounding rule there
    // has to be mirrored here or every pixel this scenario reads is off by one.
    const vp = worldScene.viewport;
    const canvasHeight = canvas.height;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;

    const zoom = worldScene.cameraZoom.getZoom();

    /**
     * Render the world scene into its own rect and hand back the RGBA bytes.
     *
     * The clear is scissored: the app runs with `autoClear = false` and clears
     * the whole canvas once a frame before drawing every scene in turn, so an
     * unscoped `clear()` here wipes the HUD's last frame and the recording
     * flickers.
     */
    const renderRect = () => {
        scene.updateMatrixWorld(false);
        worldScene.meshBatchManager?.updateMeshes();
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };

    /** Where a world point lands inside the rect, in rect-local device pixels. */
    const project = (x, y, z) => {
        const v = new Vector3(x, y, z).project(camera);
        return { x: (v.x + 1) / 2 * rect.width, y: (v.y + 1) / 2 * rect.height };
    };

    if (options.op === 'state') {
        const box = canvas.getBoundingClientRect();
        let axes = 0;
        const types = new Set();
        scene.traverse((object) => {
            types.add(object.type);
            if (object.type === 'AxesHelper') axes++;
        });
        return {
            ratio,
            threeRatio: three.getPixelRatio(),
            devicePixelRatio: window.devicePixelRatio,
            uiScale: debug.generalOptions.graphics.uiScale.value,
            pixelScaleMode: debug.generalOptions.graphics.pixelScale.value,
            backing: { width: canvas.width, height: canvas.height },
            displayed: {
                width: box.width * window.devicePixelRatio,
                height: box.height * window.devicePixelRatio,
            },
            backingOverDevice: {
                x: canvas.width / (box.width * window.devicePixelRatio),
                y: canvas.height / (box.height * window.devicePixelRatio),
            },
            rect,
            rectInsideBacking: rect.x >= 0 && rect.y >= 0
                && rect.x + rect.width <= canvas.width && rect.y + rect.height <= canvas.height,
            zoom,
            axes,
            sceneObjectTypes: types.size,
            tick: debug.game.currentTick,
        };
    }

    if (options.op === 'ground') {
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        // A tile centre this far outside the rect can still paint into it.
        const margin = options.marginTiles * 60 * zoom * ratio;
        let inside = 0;
        let explored = 0;
        const exploredSample = [];
        const shroudedSample = [];
        for (const tile of debug.game.map.tiles.getAll()) {
            const at = project(
                (tile.rx + 0.5) * options.leptonsPerTile,
                tile.z * options.worldYPerLevel,
                (tile.ry + 0.5) * options.leptonsPerTile,
            );
            if (at.x < -margin || at.y < -margin
                || at.x > rect.width + margin || at.y > rect.height + margin) continue;
            inside++;
            if (shroud.isShrouded(tile, 0)) {
                if (shroudedSample.length < 5) shroudedSample.push([tile.rx, tile.ry]);
            } else {
                explored++;
                if (exploredSample.length < 5) exploredSample.push([tile.rx, tile.ry]);
            }
        }
        return {
            inside, explored, shrouded: inside - explored, exploredSample, shroudedSample,
            rect, zoom, ratio, tick: debug.game.currentTick,
        };
    }

    if (options.op === 'pixels') {
        const pixels = renderRect();
        let nonBlack = 0;
        let maxChannel = 0;
        const perRow = new Array(rect.height).fill(0);
        for (let y = 0; y < rect.height; y++) {
            for (let x = 0; x < rect.width; x++) {
                const i = (y * rect.width + x) * 4;
                const v = Math.max(pixels[i], pixels[i + 1], pixels[i + 2]);
                if (v > options.threshold) {
                    nonBlack++;
                    perRow[y]++;
                    if (v > maxChannel) maxChannel = v;
                }
            }
        }
        const worst = perRow
            .map((count, row) => ({ row, count }))
            .filter((entry) => entry.count > 0)
            .sort((a, b) => b.count - a.count)
            .slice(0, 8);
        return {
            nonBlack, maxChannel, rows: worst, rowsWithAny: perRow.filter((count) => count > 0).length,
            rect, zoom, ratio, tick: debug.game.currentTick,
        };
    }

    if (options.op === 'shift') {
        const hidden = [];
        if (options.hide) {
            scene.traverse((object) => {
                if (options.hide.includes(object.name) && object.visible) {
                    hidden.push(object);
                    object.visible = false;
                }
            });
        }
        const cameraPan = worldScene.cameraPan;
        const perDevicePx = 1 / (zoom * ratio);
        const start = cameraPan.getPan();
        // Everything from here on runs inside a try: an early return or a throw
        // must not leave the world without its shadow receivers or the camera on
        // a pan the scenario invented. Measured 2026-09-07: the `!moved` return
        // below skipped the restore and the recording lost its shadows.
        try {
            // Start ON the device grid, or the snap swallows the step: the pan the
            // camera is drawn with is `round(pan x zoom x ratio)`, so a step of one
            // device pixel from a fractional pan can land back on the same frame.
            const grid = (value) => Math.round(value * zoom * ratio) / (zoom * ratio);
            const base = { x: grid(start.x), y: grid(start.y) };
            cameraPan.setPan(base);
            worldScene.updateCamera(cameraPan.getPan(), zoom);
            const before = worldScene.getSnappedPan();
            const a = renderRect();
            // The noise floor: the SAME camera rendered twice. Anything above zero
            // here is the renderer disagreeing with itself, and the shift counts
            // below cannot be read as camera behaviour until it is zero.
            const again = renderRect();
            let noise = 0;
            let noiseMaxDelta = 0;
            for (let i = 0; i < a.length; i += 4) {
                const delta = Math.max(
                    Math.abs(a[i] - again[i]),
                    Math.abs(a[i + 1] - again[i + 1]),
                    Math.abs(a[i + 2] - again[i + 2]),
                );
                if (delta > 0) {
                    noise++;
                    if (delta > noiseMaxDelta) noiseMaxDelta = delta;
                }
            }

            // The map edge clamps the pan, so the direction that actually moves is
            // whichever one the limits allow; both are a rigid translation.
            let moved = null;
            for (const sign of [1, -1]) {
                const next = options.axis === 'x'
                    ? { x: base.x + sign * perDevicePx, y: base.y }
                    : { x: base.x, y: base.y + sign * perDevicePx };
                cameraPan.setPan(next);
                worldScene.updateCamera(cameraPan.getPan(), zoom);
                const after = worldScene.getSnappedPan();
                const deviceDelta = {
                    x: (after.x - before.x) * zoom * ratio,
                    y: (after.y - before.y) * zoom * ratio,
                };
                const along = options.axis === 'x' ? deviceDelta.x : deviceDelta.y;
                const across = options.axis === 'x' ? deviceDelta.y : deviceDelta.x;
                if (Math.abs(Math.abs(along) - 1) < 1e-6 && Math.abs(across) < 1e-6) {
                    moved = { sign, deviceDelta };
                    break;
                }
            }
            if (!moved) {
                return {
                    error: 'the pan limits would not let the camera move one device pixel on this axis',
                    axis: options.axis, base, perDevicePx, zoom, ratio,
                };
            }
            const b = renderRect();

            // The 1 px border of the rect is excluded: the scissor edge is where a
            // fragment is half covered by construction, and it is not what the
            // criterion is about. So is the column (or row) the shift leaves with no
            // counterpart in the other frame.
            const border = 1;
            const mismatchFor = (shift) => {
                let count = 0;
                let maxDelta = 0;
                let big = 0;
                const samples = [];
                const perRow = new Array(rect.height).fill(0);
                const perColumn = new Array(rect.width).fill(0);
                const dx = options.axis === 'x' ? shift : 0;
                const dy = options.axis === 'y' ? shift : 0;
                const x0 = border + Math.max(0, dx);
                const x1 = rect.width - border + Math.min(0, dx);
                const y0 = border + Math.max(0, dy);
                const y1 = rect.height - border + Math.min(0, dy);
                for (let y = y0; y < y1; y++) {
                    for (let x = x0; x < x1; x++) {
                        const bi = (y * rect.width + x) * 4;
                        const ai = ((y - dy) * rect.width + (x - dx)) * 4;
                        const delta = Math.max(
                            Math.abs(a[ai] - b[bi]),
                            Math.abs(a[ai + 1] - b[bi + 1]),
                            Math.abs(a[ai + 2] - b[bi + 2]),
                        );
                        if (delta > 0) {
                            count++;
                            if (delta > maxDelta) maxDelta = delta;
                            // Only a difference bigger than one least-significant
                            // bit is content: see QUANT_TOLERANCE.
                            if (delta > options.quantTolerance) {
                                big++;
                                perRow[y]++;
                                perColumn[x]++;
                                if (samples.length < 6) {
                                    samples.push({ x, y, delta,
                                        a: [a[ai], a[ai + 1], a[ai + 2]], b: [b[bi], b[bi + 1], b[bi + 2]] });
                                }
                            }
                        }
                    }
                }
                const rows = perRow
                    .map((n, row) => ({ row, count: n }))
                    .filter((entry) => entry.count > 0)
                    .sort((first, second) => second.count - first.count)
                    .slice(0, 8);
                const columns = perColumn
                    .map((n, column) => ({ column, count: n }))
                    .filter((entry) => entry.count > 0)
                    .sort((first, second) => second.count - first.count)
                    .slice(0, 8);
                return { shift, count, mismatched: big, rows, rowsWithAny: perRow.filter((n) => n > 0).length,
                    columns, columnsWithAny: perColumn.filter((n) => n > 0).length, maxDelta, samples };
            };

            // WHICH way the frame must have moved is not a choice between two
            // measurements -- taking the smaller count would let a frame that did
            // not move at all pass as one that moved the other way. It follows from
            // the pan: a larger pan.x walks the camera right, so the world walks one
            // device pixel LEFT, i.e. -1 along GL x; a larger pan.y walks the camera
            // down the screen, so the world walks UP, which is +1 along GL y because
            // readPixels rows run bottom-up. The other direction's count is kept as
            // `otherDirection` -- it is the sanity number, hundreds of thousands of
            // pixels, that says the frame really moved.
            const expected = options.axis === 'x'
                ? -Math.round(moved.deviceDelta.x)
                : Math.round(moved.deviceDelta.y);
            const still = mismatchFor(0);
            const best = mismatchFor(expected);
            const other = mismatchFor(-expected);
            return {
                axis: options.axis, zoom, ratio, rect, hidden: hidden.length,
                perDevicePx, sign: moved.sign, deviceDelta: moved.deviceDelta,
                direction: expected, otherDirection: other.mismatched,
                unshifted: still.count,
                noise, noiseMaxDelta,
                best,
                tick: debug.game.currentTick,
            };
        } finally {
            cameraPan.setPan(start);
            worldScene.updateCamera(cameraPan.getPan(), zoom);
            for (const object of hidden) object.visible = true;
        }
    }

    throw new Error(`probe: unknown op '${options.op}'`);
}, arg);

/** Where every cast member lands inside the world rect, and whether it is in it. */
const castInRect = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const worldScene = debug.worldScene;
    const camera = worldScene.camera;
    const Vector3 = camera.position.constructor;
    if (typeof debug.renderer.pixelRatio !== 'number') {
        throw new Error('castInRect: Renderer has no numeric pixelRatio field');
    }
    const ratio = debug.renderer.pixelRatio;
    const vp = worldScene.viewport;
    const width = Math.max(1, Math.round(vp.width * ratio));
    const height = Math.max(1, Math.round(vp.height * ratio));
    const rows = [];
    for (const [key, member] of Object.entries(window.__e2eCast)) {
        if (key === 'game') continue;
        for (const unit of Array.isArray(member) ? member : [member]) {
            const position = unit.position.worldPosition;
            const v = new Vector3(position.x, position.y, position.z).project(camera);
            const at = { x: (v.x + 1) / 2 * width, y: (v.y + 1) / 2 * height };
            rows.push({
                key, x: Math.round(at.x), y: Math.round(at.y),
                inside: at.x >= 0 && at.y >= 0 && at.x <= width && at.y <= height,
            });
        }
    }
    return rows;
});

/**
 * Cover the whole map for the local player, and let the shroud layer redraw.
 *
 * `MapShroud.reset` dispatches a `cover` change, which the layer honours by
 * rebuilding every tile on its next update (`MapShroudLayer.ts:72,172-183`), so
 * this needs a frame or two before the pixels mean anything.
 */
const coverMap = async (page) => {
    await page.evaluate(() => {
        const debug = window.__ra2debug;
        debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer).reset();
    });
    await page.waitForTimeout(600);
};

/** Put the shroud back where the game had it: revealed around own objects. */
const restoreShroud = async (page) => {
    await page.evaluate(() => {
        const debug = window.__ra2debug;
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        debug.game.mapShroudTrait.revealObjects(shroud, debug.localPlayer, debug.game);
        shroud.update();
    });
    await page.waitForTimeout(600);
};

/**
 * Set the camera zoom. `E2E_PX_FORCE_ZOOM` writes the private field instead of
 * going through `setZoom`, which is the ONLY way to get a zoom off the device
 * grid -- that is what makes this scenario able to go red on demand.
 */
const setZoom = (page, wanted, force) => page.evaluate(([value, forced]) => {
    const cameraZoom = window.__ra2debug.worldScene.cameraZoom;
    if (forced === null) {
        cameraZoom.setZoom(value);
    } else {
        cameraZoom.zoom = forced;
    }
    return cameraZoom.getZoom();
}, [wanted, force ?? null]);

/** The centre of the canvas, in page coordinates, for a real wheel gesture. */
const canvasCentre = (page) => page.evaluate(() => {
    const box = document.querySelector('#ra2web-root canvas').getBoundingClientRect();
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
});

export async function run({ page, config, expect: expectOne, table, section, log }) {
    const FORCE_ZOOM = parseForceZoom();
    // A forced-zoom run is a demonstration, not a gate: stopping at the first
    // red phase would leave the other criterion and the other configurations
    // unmeasured, which is exactly what happened the first time this knob was
    // used. So in that mode every phase is checked, its numbers are printed by
    // `expect` as usual, and the run ends on one summary error naming the
    // phases that failed. Outside that mode this IS `expect`.
    const failures = [];
    const expect = FORCE_ZOOM === null ? expectOne : (ok, label, detail) => {
        try {
            expectOne(ok, label, detail);
        } catch (error) {
            failures.push({ label, detail: error.detail ?? detail });
        }
    };

    const layout = await layoutState(page);
    log(`  display: dpr ${layout.dpr} (E2E_DSF ${config.dsf ?? 'OS setting'}),`
        + ` canvas ${layout.logical} logical / ${layout.backing} device,`
        + ` world viewport ${layout.worldViewport}, game speed ${config.gameSpeed}`);
    if (FORCE_ZOOM !== null) {
        log(`  E2E_PX_FORCE_ZOOM=${FORCE_ZOOM}: the zoom is written past zoomOnDeviceGrid.`
            + ' This is the RED run -- AC-3a and AC-3b are EXPECTED to fail.');
    }

    // --- the scene ---------------------------------------------------------
    // Three tanks in a tight cluster, frozen: AC-3b needs explored ground with
    // a shroud boundary in the same rect, and nothing in the scene may move
    // between the two renders it compares.
    const cast = await spawnCast(page, {
        anchorTank: ['MTNK', ObjectType.Vehicle, 0, 4],
        leftTank: ['MTNK', ObjectType.Vehicle, -2, 5],
        rightTank: ['MTNK', ObjectType.Vehicle, 2, 5],
    }, { freeze: ['anchorTank', 'leftTank', 'rightTank'] });
    log(`  cast ${JSON.stringify(cast)}`);
    await castSelect(page, ['anchorTank', 'leftTank', 'rightTank']);

    const reveal = await revealCast(page);
    section('the scene the recording shows');
    expect(reveal.clear === true, 'every participant is out of the shroud', { shrouded: reveal.shrouded });
    const framed = await frameCast(page, null, { padding: 0.6 });
    expect(framed.visible === true, 'every participant is on screen', framed);
    const centreTile = {
        rx: (framed.box.minRx + framed.box.maxRx + 1) / 2 - 0.5,
        ry: (framed.box.minRy + framed.box.maxRy + 1) / 2 - 0.5,
    };
    await markAction(page, {
        caption: 'scroll-stripe-pixel-grid: the pixel grid while the map scrolls\n'
            + 'setup: three frozen Grizzlies at the shroud boundary (AC-1/2/3a/3b)',
    });

    const centre = await canvasCentre(page);
    // The pointer sits in the middle of the canvas for the whole run: near an
    // edge the game scrolls the map on its own, and a camera that moves between
    // two renders makes every number below meaningless.
    await page.mouse.move(centre.x, centre.y);

    const configs = [
        { label: 'Native, UI scale 1', ui: 1, mode: 0 },
        { label: 'Native, UI scale 1.25', ui: 1.25, mode: 0 },
        { label: 'Scaled (ratio = devicePixelRatio)', ui: 1, mode: 1 },
    ];

    const layoutRows = [];
    const coverRows = [];
    const shiftRows = [];
    const zoomRows = [];

    for (const { label, ui, mode } of configs) {
        section(`configuration: ${label}`);
        await page.evaluate((value) => {
            window.__ra2debug.generalOptions.graphics.pixelScale.value = value;
        }, mode);
        await page.waitForTimeout(800);
        await setUiScale(page, ui);
        // The zoom is re-snapped onto the new ratio's grid (CameraZoom.refresh),
        // and the camera is put back on the cast: a ratio change resizes the
        // world viewport and re-clamps the pan.
        const zoomAtOne = await setZoom(page, 1, FORCE_ZOOM);
        await panTo(page, centreTile);
        await page.waitForTimeout(500);

        // --- AC-1 ----------------------------------------------------------
        await caption(page, `AC-1: the backing store IS the displayed device size\n${label}`);
        const state = await probe(page, { op: 'state' });
        log(`  ratio ${round(state.ratio, 6)} (three ${round(state.threeRatio, 6)}, dpr ${state.devicePixelRatio}),`
            + ` ui ${state.uiScale}, mode ${state.pixelScaleMode},`
            + ` zoom ${round(state.zoom, 6)} (tick ${state.tick})`);
        layoutRows.push({
            config: label,
            ratio: round(state.ratio, 6), three: round(state.threeRatio, 6), dpr: state.devicePixelRatio,
            backing: `${state.backing.width}x${state.backing.height}`,
            displayed: `${round(state.displayed.width, 2)}x${round(state.displayed.height, 2)}`,
            backingOverDeviceX: round(state.backingOverDevice.x, 6),
            backingOverDeviceY: round(state.backingOverDevice.y, 6),
            worldRect: `${state.rect.width}x${state.rect.height} @ ${state.rect.x},${state.rect.y}`,
            zoom: round(state.zoom, 6),
        });
        expect(Math.abs(state.backingOverDevice.x - 1) <= BACKING_BOUND
            && Math.abs(state.backingOverDevice.y - 1) <= BACKING_BOUND,
        `${label}: AC-1 the canvas backing store equals the device size it is displayed across`,
        { x: round(state.backingOverDevice.x, 6), y: round(state.backingOverDevice.y, 6),
            backing: state.backing, displayed: state.displayed });
        expect(state.ratio === state.threeRatio,
            `${label}: AC-1 the renderer's ratio is the one three draws with`,
            { renderer: state.ratio, three: state.threeRatio });
        expect(Number.isInteger(state.rect.x) && Number.isInteger(state.rect.y)
            && Number.isInteger(state.rect.width) && Number.isInteger(state.rect.height),
        `${label}: AC-1 the world rect is a whole number of device pixels`, state.rect);
        expect(state.rectInsideBacking === true,
            `${label}: AC-1 the world rect lies inside the backing store`,
            { rect: state.rect, backing: state.backing });

        // --- AC-2 ----------------------------------------------------------
        await caption(page, `AC-2: no debug geometry in the world scene\n${label}: live scene traverse`);
        expect(state.axes === 0, `${label}: AC-2 the live world scene holds no AxesHelper`,
            { axesHelpers: state.axes, objectTypes: state.sceneObjectTypes });

        // --- AC-3b: one device pixel of pan is a rigid translation ----------
        await caption(page, 'AC-3b: one device pixel of pan must MOVE the frame, not redraw it\n'
            + `${label}: no row over ${RIGID_ROW_FLOOR} mismatched px, total under`
            + ` ${RIGID_TOTAL_FRACTION * 100}% of the rect`
            + ` (floors: 1-LSB, quad-edge ties <= 3/row; defect 74)`);
        // Nothing is selected while the pixels are read: the selection box is a
        // MeshLine drawn in SCREEN space (its width comes from the viewport
        // resolution, not from the world), so its anti-aliased edge is the one
        // thing in the scene that legitimately re-rasterises under a
        // sub-viewport camera move. Measured 2026-09-07 with the cast selected:
        // 688 pixels disagreed, every worst row within 60 px of a tank.
        await page.evaluate(() => { window.__ra2debug.unitSelection.deselectAll(); });
        const onScreen = await castInRect(page);
        expect(onScreen.every((row) => row.inside),
            `${label}: AC-3b every cast member is inside the world rect at zoom ${round(zoomAtOne, 4)}`,
            { outside: onScreen.filter((row) => !row.inside).map((row) => row.key), rows: onScreen });
        const ground = await probe(page, {
            op: 'ground', marginTiles: 0,
            leptonsPerTile: LEPTONS_PER_TILE, worldYPerLevel: WORLD_Y_PER_LEVEL,
        });
        log(`  ground in the rect: ${ground.inside} tiles, ${ground.explored} explored,`
            + ` ${ground.shrouded} unexplored (tick ${ground.tick})`);
        expect(ground.explored > 0 && ground.shrouded > 0,
            `${label}: AC-3b the shroud boundary is inside the rect (explored AND unexplored tiles project into it)`,
            { explored: ground.explored, unexplored: ground.shrouded,
                exploredSample: ground.exploredSample, shroudedSample: ground.shroudedSample });

        for (const axis of ['x', 'y']) {
            const shift = await probe(page, { op: 'shift', axis, hide: HIDE_FOR_PIXELS,
                quantTolerance: QUANT_TOLERANCE });
            if (shift.error) {
                // In forced-zoom mode `expect` collects instead of throwing, so
                // this has to stop the phase itself: everything below reads
                // `shift.best`, which a failed step never produced.
                expect(false, `${label}: AC-3b the camera can step one device pixel along ${axis}`, shift);
                continue;
            }
            shiftRows.push({
                config: label, axis, zoom: round(shift.zoom, 6), ratio: round(shift.ratio, 6),
                panPerDevicePx: round(shift.perDevicePx, 6), sign: shift.sign,
                changedUnshifted: shift.unshifted, noise: shift.noise, noiseMaxDelta: shift.noiseMaxDelta,
                maxDelta: shift.best.maxDelta,
                direction: shift.direction, differing: shift.best.count, mismatch: shift.best.mismatched,
                rows: shift.best.rowsWithAny,
                worstRow: shift.best.rows.length ? shift.best.rows[0].count : 0, hidden: shift.hidden,
                otherDirection: shift.otherDirection,
            });
            if (shift.best.rows.length) {
                table(`  ${label} ${axis}: GL rows (bottom-up) where the shifted frame disagrees`,
                    shift.best.rows, ['row', 'count']);
            }
            expect(shift.noise <= NOISE_FLOOR,
                `${label}: AC-3b the renderer agrees with itself -- two renders of the SAME camera match`,
                { differingPixels: shift.noise, maxChannelDelta: shift.noiseMaxDelta, floor: NOISE_FLOOR });
            expect(Math.abs(shift.direction) === 1
                && shift.best.mismatched < shift.otherDirection,
            `${label}: AC-3b the camera moved exactly one device pixel along ${axis},`
                + ' and the frame moved the way the pan says',
            { direction: shift.direction, mismatchThatWay: shift.best.mismatched,
                mismatchTheOtherWay: shift.otherDirection,
                deviceDelta: shift.deviceDelta, sign: shift.sign });
            expect(shift.unshifted > 0,
                `${label}: AC-3b the ${axis} step really changed the frame`,
                { changedPixels: shift.unshifted, otherDirection: shift.otherDirection,
                    deviceDelta: shift.deviceDelta });
            const worstRow = shift.best.rows.length ? shift.best.rows[0].count : 0;
            const totalCeiling = Math.round(shift.rect.width * shift.rect.height * RIGID_TOTAL_FRACTION);
            expect(shift.best.mismatched <= totalCeiling && worstRow <= RIGID_ROW_FLOOR,
                `${label}: AC-3b one device pixel of ${axis} pan is a rigid translation of the frame`,
                { mismatch: shift.best.mismatched, ceiling: totalCeiling,
                    worstRow, rowFloor: RIGID_ROW_FLOOR,
                    differingAtAll: shift.best.count, otherDirection: shift.otherDirection,
                    direction: shift.direction, rowsAffected: shift.best.rowsWithAny,
                    maxChannelDelta: shift.best.maxDelta, samples: shift.best.samples,
                    columnsAffected: shift.best.columnsWithAny, worstColumns: shift.best.columns,
                    worstRows: shift.best.rows, zoom: round(shift.zoom, 6), ratio: round(shift.ratio, 6) });
        }

        // --- AC-3a: a covered map is black ---------------------------------
        await caption(page, 'AC-3a: the black IS the subject\n'
            + `${label}: fully covered ground must read 0 non-black pixels`);
        const lit = await probe(page, {
            op: 'ground', marginTiles: COVER_MARGIN_TILES,
            leptonsPerTile: LEPTONS_PER_TILE, worldYPerLevel: WORLD_Y_PER_LEVEL,
        });
        // Prefer a view that is already only unexplored ground; the camera is on
        // the cast, so in practice this covers the map.
        if (lit.explored > 0) await coverMap(page);
        for (const [phase, notches] of [['zoom 1', 0], ['one wheel notch in', 1]]) {
            for (let i = 0; i < notches; i++) {
                await page.mouse.wheel(0, -120);
                await page.waitForTimeout(400);
            }
            if (notches && FORCE_ZOOM !== null) {
                // The wheel goes through setZoom, which would put the forced
                // zoom back on the grid and hide the defect this run is showing.
                await setZoom(page, 1, FORCE_ZOOM * 1.1);
                await page.waitForTimeout(300);
            }
            const covered = await probe(page, {
                op: 'ground', marginTiles: COVER_MARGIN_TILES,
                leptonsPerTile: LEPTONS_PER_TILE, worldYPerLevel: WORLD_Y_PER_LEVEL,
            });
            // Without this the phase passes on an empty rect: no tile in reach
            // means no explored tile either, and a black frame proves nothing
            // about ground that is not there.
            expect(covered.inside > 0,
                `${label} (${phase}): AC-3a the rect actually covers ground`,
                { tilesInReach: covered.inside, rect: covered.rect, zoom: round(covered.zoom, 6) });
            expect(covered.explored === 0,
                `${label} (${phase}): AC-3a nothing was uncovered -- every tile the rect can reach is Unexplored`,
                { tilesInReach: covered.inside, explored: covered.explored, sample: covered.exploredSample });
            const pixels = await probe(page, { op: 'pixels', threshold: 0 });
            coverRows.push({
                config: label, phase, zoom: round(pixels.zoom, 6), ratio: round(pixels.ratio, 6),
                rect: `${pixels.rect.width}x${pixels.rect.height}`,
                tilesInReach: covered.inside,
                nonBlack: pixels.nonBlack, rows: pixels.rowsWithAny, maxChannel: pixels.maxChannel,
                tick: pixels.tick,
            });
            if (pixels.rows.length) {
                table(`  ${label} (${phase}): GL rows (bottom-up) holding non-black pixels`,
                    pixels.rows, ['row', 'count']);
            }
            expect(pixels.nonBlack === 0,
                `${label} (${phase}): AC-3a a fully covered rect reads 0 non-black pixels`,
                { nonBlack: pixels.nonBlack, rowsAffected: pixels.rowsWithAny, maxChannel: pixels.maxChannel,
                    worstRows: pixels.rows, zoom: round(pixels.zoom, 6), ratio: round(pixels.ratio, 6) });
        }
        // Back out of the notch taken above, then put the shroud back.
        await page.mouse.wheel(0, 120);
        await page.waitForTimeout(400);
        await restoreShroud(page);
        await setZoom(page, 1, FORCE_ZOOM);
        await panTo(page, centreTile);
        await page.waitForTimeout(400);

        // --- the wheel returns to where it started -------------------------
        if (FORCE_ZOOM === null) {
            await caption(page, `The wheel returns: ${WHEEL_NOTCHES} notches in, ${WHEEL_NOTCHES} out\n${label}`);
            const zoomStart = (await probe(page, { op: 'state' })).zoom;
            for (let i = 0; i < WHEEL_NOTCHES; i++) {
                await page.mouse.wheel(0, -120);
                await page.waitForTimeout(300);
            }
            const zoomIn = (await probe(page, { op: 'state' })).zoom;
            for (let i = 0; i < WHEEL_NOTCHES; i++) {
                await page.mouse.wheel(0, 120);
                await page.waitForTimeout(300);
            }
            const zoomBack = (await probe(page, { op: 'state' })).zoom;
            zoomRows.push({
                config: label, start: round(zoomStart, 6), atNotches: round(zoomIn, 6),
                back: round(zoomBack, 6), notches: WHEEL_NOTCHES,
            });
            expect(zoomIn !== zoomStart, `${label}: the wheel really changed the zoom`,
                { from: zoomStart, to: zoomIn });
            expect(zoomBack === zoomStart,
                `${label}: ${WHEEL_NOTCHES} wheel notches in and out return the zoom to exactly where it was`,
                { start: zoomStart, in: zoomIn, back: zoomBack });
            await setZoom(page, 1, FORCE_ZOOM);
            await panTo(page, centreTile);
        }
    }

    section('what the pixels said');
    table('  AC-1: the canvas against the box it is displayed in', layoutRows,
        ['config', 'ratio', 'three', 'dpr', 'backing', 'displayed',
            'backingOverDeviceX', 'backingOverDeviceY', 'worldRect', 'zoom']);
    table('  AC-3a: non-black pixels over a fully covered map (rows are GL rows, bottom-up)', coverRows,
        ['config', 'phase', 'zoom', 'ratio', 'rect', 'tilesInReach', 'nonBlack', 'rows', 'maxChannel', 'tick']);
    table('  AC-3b: pixels where a one-device-pixel pan is not a translation'
        + ' (rows/columns are GL, bottom-up)', shiftRows,
    ['config', 'axis', 'zoom', 'ratio', 'panPerDevicePx', 'sign', 'changedUnshifted',
        'direction', 'differing', 'mismatch', 'worstRow', 'rows', 'maxDelta', 'noise', 'hidden',
        'otherDirection']);
    table('  the wheel returns to the zoom it started from', zoomRows,
        ['config', 'start', 'atNotches', 'back', 'notches']);

    // Leave the profile on the defaults, so the next run starts where this did.
    await page.evaluate(() => { window.__ra2debug.generalOptions.graphics.pixelScale.value = 0; });
    await setUiScale(page, 1);

    if (failures.length) {
        section(`the forced zoom ${FORCE_ZOOM} failed ${failures.length} phase(s)`);
        for (const failure of failures) log(`  RED  ${failure.label}  (${failure.detail})`);
        throw new Error(`E2E_PX_FORCE_ZOOM=${FORCE_ZOOM}: ${failures.length} phase(s) red -- `
            + failures.map((failure) => failure.label).join(' | '));
    }
}
