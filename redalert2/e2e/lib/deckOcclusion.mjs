// Pixel-diff helpers for measuring how much of a unit a high-bridge deck sprite
// paints over, shared by `scenarios/bridge-end-cells.mjs` (one readback per
// sample) and `scenarios/lasher-bridge-end-dropout.mjs` (one per rendered
// frame).
//
// THE METHOD. No golden image and no colour threshold: every number is a
// self-calibrating diff of renders of the SAME frame, taken in one page task so
// no tick can run between them. With the deck sprites and the subject toggled:
//     A  deck visible, subject visible
//     B  deck hidden,  subject visible
//     C  deck hidden,  subject hidden
//     D  deck visible, subject hidden
// `mask` = pixels where B differs from C (the subject's own silhouette, drawn
// unoccluded); `occluded` = mask pixels where A differs from B (the part of the
// silhouette the deck covered); `cover` = mask pixels where D differs from C
// (how much of that silhouette the deck paints when the subject is absent: the
// size of the test).
//
// WHY A SOURCE STRING. Everything here runs inside `page.evaluate`, which takes
// a function's source and no imports. `deckOcclusionHelpers` is therefore a
// self-contained function with no free variables; a scenario passes
// `deckOcclusionSource` into its evaluate and rebuilds it there with
// `new Function` (the route `lib/magnetron.mjs` and `lib/layout.mjs` take).
// Keep it free of closures over module scope, or the page gets a ReferenceError.

/** In-page. Returns the helper set; must not reference anything outside itself. */
export function deckOcclusionHelpers() {
    /**
     * The exact rect `Renderer.render` hands to GL for a scene (device px, GL
     * origin bottom-left): `computeSceneViewport` (`src/engine/gfx/Renderer.ts`)
     * reproduced line for line. Its rounding rule is pinned by
     * `src/test/engine/ShroudPixelGrid.test.ts`; a change there has to be
     * mirrored here or every projected point shifts.
     */
    const sceneRect = (viewport, ratio, canvasHeight) => {
        const top = Math.round(viewport.y * ratio);
        const rect = {
            x: Math.round(viewport.x * ratio),
            width: Math.max(1, Math.round(viewport.width * ratio)),
            height: Math.min(Math.max(1, Math.round(viewport.height * ratio)), Math.max(1, canvasHeight - top)),
        };
        rect.y = canvasHeight - top - rect.height;
        return rect;
    };

    /** World point -> device px inside `rect`, GL origin (bottom-left). */
    const makeProjector = (camera, rect) => {
        const Vector3 = camera.position.constructor;
        const project = (x, y, z) => {
            const v = new Vector3(x, y, z).project(camera);
            return { x: (v.x + 1) / 2 * rect.width, y: (v.y + 1) / 2 * rect.height };
        };
        const tilePx = (leptonsPerTile) => {
            const origin = project(0, 0, 0);
            const oneTile = project(leptonsPerTile, 0, 0);
            return Math.hypot(oneTile.x - origin.x, oneTile.y - origin.y);
        };
        return { project, tilePx, Vector3 };
    };

    /** The readback box around a projected centre, clipped to the rect; null when empty. */
    const cropAround = (centre, radiusPx, rect) => {
        const read = {
            x0: Math.max(0, Math.floor(centre.x - radiusPx)),
            y0: Math.max(0, Math.floor(centre.y - radiusPx)),
        };
        read.w = Math.min(rect.width, Math.ceil(centre.x + radiusPx)) - read.x0;
        read.h = Math.min(rect.height, Math.ceil(centre.y + radiusPx)) - read.y0;
        return read.w > 0 && read.h > 0 ? read : null;
    };

    /** Whether two RGBA buffers differ at byte offset `i` by at least `threshold` on some channel. */
    const differs = (a, b, i, threshold) => Math.max(
        Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= threshold;

    /**
     * Count the method's pixels over one crop. Each pair is `[x, y]` of
     * same-size RGBA buffers: `mask` (B, C), `occluded` (A, B), optional
     * `cover` (D, C) and `bucket0` (A forced to bucket 0, B). `onOccluded` and
     * `onCover` are called with the crop-local pixel of every counted pixel, for
     * a caller that splits the count by place.
     */
    const countSilhouette = ({ mask, occluded, cover = null, bucket0 = null, w, h, threshold,
        onOccluded = null, onCover = null }) => {
        let maskPx = 0;
        let maskPxLoose = 0;
        let occludedPx = 0;
        let coverPx = 0;
        let deckChangedPx = 0;
        let occludedBucket0Px = 0;
        let box = null;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = (y * w + x) * 4;
                // Pixels the deck toggle changes ANYWHERE in the crop, mask or not.
                if (differs(occluded[0], occluded[1], i, threshold)) deckChangedPx++;
                if (differs(mask[0], mask[1], i, 1)) maskPxLoose++;
                if (!differs(mask[0], mask[1], i, threshold)) continue;
                maskPx++;
                box = box === null
                    ? { x0: x, x1: x, y0: y, y1: y }
                    : { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x),
                        y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) };
                if (differs(occluded[0], occluded[1], i, threshold)) {
                    occludedPx++;
                    if (onOccluded) onOccluded(x, y);
                }
                if (bucket0 && differs(bucket0[0], bucket0[1], i, threshold)) occludedBucket0Px++;
                if (cover && differs(cover[0], cover[1], i, threshold)) {
                    coverPx++;
                    if (onCover) onCover(x, y);
                }
            }
        }
        return { maskPx, maskPxLoose, occludedPx, coverPx, deckChangedPx, occludedBucket0Px, box };
    };

    /**
     * Rebuild the sprite and voxel batches from the scene's current visibility.
     * `MeshBatchManager.collectMeshes` walks the scene with `traverseVisible`,
     * and `WorldScene.update` runs it once per frame -- not inside a direct
     * `renderer.render` -- so a `visible` flip reaches no batched mesh until
     * this runs (measured 2026-09-06: hiding all 17 deck sprites moved 0 px
     * without it). `batchCamera` is what `WorldScene.update` passes; a batch
     * uses it only to sort translucent instances (`InstancedMesh.updateFromMeshes`).
     */
    const rebuildBatches = (scene, batchManager, batchCamera) => {
        scene.updateMatrixWorld(false);
        batchManager.updateMeshes(batchCamera);
    };

    /**
     * Render `scene` and read back the `read` box. The clear is scissored --
     * the app runs with `autoClear = false` and clears the whole canvas once
     * per frame, so an unscoped `clear()` wipes the HUD's last frame and
     * flickers in the recording. `scissor: 'rect'` scopes clear and draw to the
     * scene's rect, `'crop'` to the read box only (cheaper, for per-frame use).
     */
    const renderCrop = ({ three, gl, scene, camera, batchManager, batchCamera, rect, ratio, read, scissor = 'rect' }) => {
        rebuildBatches(scene, batchManager, batchCamera);
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        if (scissor === 'crop') {
            three.setScissor((rect.x + read.x0) / ratio, (rect.y + read.y0) / ratio, read.w / ratio, read.h / ratio);
        } else {
            three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        }
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        three.setScissorTest(false);
        return readCrop(gl, rect, read);
    };

    /** Read the `read` box of `rect` out of the current draw buffer. */
    const readCrop = (gl, rect, read) => {
        const pixels = new Uint8Array(read.w * read.h * 4);
        gl.readPixels(rect.x + read.x0, rect.y + read.y0, read.w, read.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };

    return { sceneRect, makeProjector, cropAround, differs, countSilhouette, rebuildBatches, renderCrop, readCrop };
}

/** The helper set as an expression; in the page: `new Function(\`return ${deckOcclusionSource}\`)()`. */
export const deckOcclusionSource = `(${deckOcclusionHelpers.toString()})()`;
