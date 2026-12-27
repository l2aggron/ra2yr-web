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
export function worldProbe(options, picture) {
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
    const renderRect = (read = true, target = null) => {
        scene.updateMatrixWorld(false);
        worldScene.meshBatchManager?.updateMeshes();
        if (target) three.setRenderTarget(target);
        else {
            three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
            three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
            three.setScissorTest(true);
        }
        three.clear();
        three.render(scene, camera);
        if (target) three.setRenderTarget(null);
        else three.setScissorTest(false);
        if (read) return readRect();
    };
    const readRect = () => {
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

    // The 1 px border of the rect is excluded: the scissor edge is where a
    // fragment is half covered by construction, and it is not what the
    // criterion is about. So is the column (or row) the shift leaves with no
    // counterpart in the other frame.
    const border = 1;
    const mismatchFor = (shift, a, b) => {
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
    if (picture) return picture({ worldScene, scene, camera, three, gl, rect, ratio, zoom, renderRect, readRect, mismatchFor });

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
            const still = mismatchFor(0, a, b);
            const best = mismatchFor(expected, a, b);
            const other = mismatchFor(-expected, a, b);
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
}
