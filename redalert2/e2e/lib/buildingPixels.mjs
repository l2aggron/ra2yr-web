// Pixel reads of a building's render layers, for the scenarios that must decide
// "is this layer actually visible" or "does this frame match that sprite"
// with a number (`page.screenshot` captures the WebGL canvas black on this
// machine; the same readPixels route as building-selection-box.mjs is used).
//
// Everything runs in ONE page task: the scene is drawn several times with
// layers toggled, no tick runs in between, so the only difference between two
// renders is the toggle.

/**
 * In-page. `layers` selects what to measure; each entry is `body`, `turret`,
 * `slot:<animType>:<index>`, or `buildup-match`: the BUILDUP slot forced to its
 * last frame is drawn alone and compared with the finished building (body, turret and every
 * anim layer) drawn without it
 * (`own` = the buildup's pixels, `body` = the finished building's, `mismatch` = pixels that
 * differ between the two renders; same anchor, palette and no shadow frame in
 * colour means mismatch near 0). Returns, per measured layer, `contribution` (pixels that change when
 * the layer is hidden from the full scene) and `own` (pixels the layer paints
 * alone over the bare ground), plus the share `contribution / own`.
 *
 * A layer whose depth puts it behind the body shows `contribution` near 0 while
 * `own` is large: the body clips it.
 */
export const layerPixelProbe = ([buildingId, layers, dump]) => {
    const debug = window.__ra2debug;
    const building = debug.game.getObjectById(buildingId);
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const worldScene = debug.worldScene;
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const vp = worldScene.viewport;
    const canvasHeight = three.domElement.height;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;

    const named = new Map();
    named.set('body', renderable.mainObj?.get3DObject());
    if (renderable.turret) named.set('turret', renderable.turret);
    for (const [type, objects] of renderable.animObjects.entries()) {
        objects.forEach((object, index) => named.set(`slot:${type}:${index}`, object.get3DObject()));
    }
    const buildupObjects = renderable.animObjects.get(5) ?? [];
    if (buildupObjects[0]) named.set('buildup', buildupObjects[0].get3DObject());
    // Everything else that stands in the scene (other buildings, infantry) is hidden while the renders
    // are taken, so a neighbour in front of the building cannot hide the layer being measured.
    const root = renderable.get3DObject();
    const neighbours = (root.parent?.children ?? []).filter((child) => child !== root && child.visible);
    const saved = new Map([...named].map(([key, object]) => [key, object?.visible]));
    // The buildup is forced to its last colour frame; remember the frame to restore it.
    const buildupAnimation = buildupObjects[0] ? renderable.animations.get(buildupObjects[0]) : null;
    const buildupFrame = buildupAnimation?.getCurrentFrame?.();

    const draw = (visible) => {
        for (const [key, object] of named) if (object) object.visible = visible.has(key);
        worldScene.meshBatchManager?.updateMeshes(worldScene.camera);
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(worldScene.scene, worldScene.camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const differ = (a, b) => {
        let count = 0;
        for (let i = 0; i < a.length; i += 4) {
            if (Math.abs(a[i] - b[i]) > 6 || Math.abs(a[i + 1] - b[i + 1]) > 6 || Math.abs(a[i + 2] - b[i + 2]) > 6) count++;
        }
        return count;
    };
    const differAny = (a, b) => {
        let count = 0;
        for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) count++;
        return count;
    };
    const result = {};
    for (const neighbour of neighbours) neighbour.visible = false;
    try {
        // The finished building as the scene draws it: the layers that are visible now.
        const allKeys = new Set([...named.keys()].filter((key) => key !== 'buildup' && saved.get(key)));
        // The first draw after a toggle can still show the previous batch state; discard one.
        draw(allKeys);
        const bare = draw(new Set());
        const fullPixels = draw(allKeys);
        if (dump) {
            const canvas = document.createElement('canvas');
            canvas.width = rect.width; canvas.height = rect.height;
            const flip = document.createElement('canvas');
            flip.width = rect.width; flip.height = rect.height;
            flip.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(fullPixels), rect.width, rect.height), 0, 0);
            const ctx2 = canvas.getContext('2d');
            ctx2.translate(0, rect.height); ctx2.scale(1, -1); ctx2.drawImage(flip, 0, 0);
            result.scenePng = canvas.toDataURL('image/png');
            const flip2 = document.createElement('canvas'); flip2.width = rect.width; flip2.height = rect.height;
            flip2.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(bare), rect.width, rect.height), 0, 0);
            const canvas2 = document.createElement('canvas'); canvas2.width = rect.width; canvas2.height = rect.height;
            const c3 = canvas2.getContext('2d'); c3.translate(0, rect.height); c3.scale(1, -1); c3.drawImage(flip2, 0, 0);
            result.barePng = canvas2.toDataURL('image/png');
        }
        result.scene = { rect: `${rect.x},${rect.y},${rect.width}x${rect.height}`, full: differAny(fullPixels, bare), keys: [...allKeys] };
        for (const key of layers) {
            if (key === 'buildup-match') {
                if (!buildupAnimation) { result[key] = { error: 'no BUILDUP slot' }; continue; }
                named.get('buildup').visible = true;
                renderable.animObjects.get(5)[0].setFrame(buildupAnimation.props.end);
                const buildup = draw(new Set(['buildup']));
                const body = draw(allKeys);
                const buildupOwn = differ(buildup, bare);
                const bodyOwn = differ(body, bare);
                const mismatch = differ(buildup, body);
                // Silhouette: pixels one render paints over the ground and the other leaves bare.
                let silhouette = 0;
                let opaque = 0;
                let absDiff = 0;
                const box = (pixels) => {
                    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
                    for (let i = 0; i < pixels.length; i += 4) {
                        if (Math.abs(pixels[i] - bare[i]) > 6 || Math.abs(pixels[i + 1] - bare[i + 1]) > 6 || Math.abs(pixels[i + 2] - bare[i + 2]) > 6) {
                            const px = (i / 4) % rect.width, py = Math.floor(i / 4 / rect.width);
                            if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
                        }
                    }
                    return [x0, y0, x1, y1];
                };
                const sum = { b: [0, 0, 0], d: [0, 0, 0], n: 0 };
                for (let i = 0; i < bare.length; i += 4) {
                    if (Math.abs(buildup[i] - body[i]) > 6 || Math.abs(buildup[i + 1] - body[i + 1]) > 6 || Math.abs(buildup[i + 2] - body[i + 2]) > 6) {
                        sum.n++;
                        for (let c = 0; c < 3; c++) { sum.b[c] += buildup[i + c]; sum.d[c] += body[i + c]; }
                    }
                }
                if (dump) {
                    const toPng = (rgba) => {
                        const canvas = document.createElement('canvas');
                        canvas.width = rect.width; canvas.height = rect.height;
                        const image = new ImageData(new Uint8ClampedArray(rgba), rect.width, rect.height);
                        // readPixels rows run bottom-up; flip into a second canvas.
                        const flip = document.createElement('canvas');
                        flip.width = rect.width; flip.height = rect.height;
                        flip.getContext('2d').putImageData(image, 0, 0);
                        const ctx2 = canvas.getContext('2d');
                        ctx2.translate(0, rect.height); ctx2.scale(1, -1); ctx2.drawImage(flip, 0, 0);
                        return canvas.toDataURL('image/png');
                    };
                    const mask = new Uint8Array(buildup.length);
                    for (let i = 0; i < buildup.length; i += 4) {
                        const dl = Math.abs(buildup[i] - body[i]) + Math.abs(buildup[i + 1] - body[i + 1]) + Math.abs(buildup[i + 2] - body[i + 2]);
                        mask[i] = Math.min(255, dl * 4); mask[i + 1] = 0; mask[i + 2] = 0; mask[i + 3] = 255;
                    }
                    result.images = { buildup: toPng(buildup), finished: toPng(body), mask: toPng(mask) };
                }
                for (let i = 0; i < bare.length; i += 4) {
                    const inBuildup = Math.abs(buildup[i] - bare[i]) > 6 || Math.abs(buildup[i + 1] - bare[i + 1]) > 6 || Math.abs(buildup[i + 2] - bare[i + 2]) > 6;
                    const inBody = Math.abs(body[i] - bare[i]) > 6 || Math.abs(body[i + 1] - bare[i + 1]) > 6 || Math.abs(body[i + 2] - bare[i + 2]) > 6;
                    if (inBuildup !== inBody) silhouette++;
                    if (inBuildup || inBody) {
                        opaque++;
                        absDiff += (Math.abs(buildup[i] - body[i]) + Math.abs(buildup[i + 1] - body[i + 1]) + Math.abs(buildup[i + 2] - body[i + 2])) / 3;
                    }
                }
                result[key] = {
                    own: buildupOwn, body: bodyOwn, mismatch, silhouette, silhouetteShare: Number((silhouette / Math.max(opaque, 1)).toFixed(4)), meanAbsDiff: Number((absDiff / Math.max(opaque, 1)).toFixed(2)), meanBuildup: sum.b.map((v) => Math.round(v / sum.n)), meanBody: sum.d.map((v) => Math.round(v / sum.n)), buildupBox: box(buildup), bodyBox: box(body), lastFrame: buildupAnimation.props.end,
                };
                continue;
            }
            if (!named.get(key)) { result[key] = { error: `no layer ${key}` }; continue; }
            const others = new Set(allKeys);
            others.delete(key);
            const withKey = new Set(allKeys);
            withKey.add(key);
            const alone = draw(new Set([key]));
            const without = draw(others);
            const full = draw(withKey);
            const own = differ(alone, bare);
            const contribution = differ(full, without);
            result[key] = { own, ownAny: differAny(alone, bare), contribution, share: own ? Number((contribution / own).toFixed(3)) : null, visible: !!saved.get(key) };
        }
    } finally {
        for (const neighbour of neighbours) neighbour.visible = true;
        for (const [key, object] of named) if (object) object.visible = saved.get(key);
        if (buildupObjects[0] && buildupFrame !== undefined) buildupObjects[0].setFrame(buildupFrame);
        worldScene.meshBatchManager?.updateMeshes(worldScene.camera);
        three.setScissorTest(false);
        debug.renderer.render();
    }
    return { rect: `${rect.width}x${rect.height}`, buildupFrame, layers: result };
};

/**
 * In-page. Which other buildings and vehicles paint inside the subject's screen
 * rect. The subject is drawn alone to get its rect; then each of them within
 * `reach` tiles is drawn alone, and its pixels inside that rect are counted. Everything
 * runs in one page task, so no tick moves the scene between the renders.
 */
export const overlapProbe = ([buildingId, reach = 16]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const manager = debug.renderableManager;
    const building = game.getObjectById(buildingId);
    const root = manager.getRenderableByGameObject(building).get3DObject();
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const worldScene = debug.worldScene;
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const vp = worldScene.viewport;
    const canvasHeight = three.domElement.height;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;
    const siblings = root.parent.children;
    const saved = siblings.map((child) => child.visible);
    const others = game.getWorld().getAllObjects()
        .filter((object) => (object.isBuilding?.() || object.isVehicle?.()) && object !== building && !object.isDestroyed && object.isSpawned
            && Math.max(Math.abs(object.tile.rx - building.tile.rx), Math.abs(object.tile.ry - building.tile.ry)) <= reach)
        .map((object) => ({ id: object.id, name: object.name, root: manager.getRenderableByGameObject(object)?.get3DObject() }))
        .filter((other) => other.root);
    const draw = (shown) => {
        for (const child of siblings) child.visible = child === shown;
        worldScene.meshBatchManager?.updateMeshes(worldScene.camera);
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(worldScene.scene, worldScene.camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const painted = (a, bare, i) => Math.abs(a[i] - bare[i]) > 6 || Math.abs(a[i + 1] - bare[i + 1]) > 6 || Math.abs(a[i + 2] - bare[i + 2]) > 6;
    try {
        // The first draw after a toggle can still show the previous batch state; discard one.
        draw(null);
        const bare = draw(null);
        draw(root);
        const subject = draw(root);
        let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, subjectPixels = 0;
        for (let i = 0; i < subject.length; i += 4) {
            if (!painted(subject, bare, i)) continue;
            subjectPixels++;
            const px = (i / 4) % rect.width;
            const py = Math.floor(i / 4 / rect.width);
            x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
        }
        const overlaps = [];
        for (const other of others) {
            draw(other.root);
            const pixels = draw(other.root);
            let inside = 0;
            for (let py = y0; py <= y1; py++) {
                for (let px = x0; px <= x1; px++) {
                    if (painted(pixels, bare, (py * rect.width + px) * 4)) inside++;
                }
            }
            if (inside > 0) overlaps.push({ id: other.id, name: other.name, pixels: inside });
        }
        return { rect: [x0, y0, x1, y1], subjectPixels, checked: others.length, overlaps };
    } finally {
        siblings.forEach((child, index) => { child.visible = saved[index]; });
        worldScene.meshBatchManager?.updateMeshes(worldScene.camera);
        three.setScissorTest(false);
        debug.renderer.render();
    }
};

/**
 * In-page. How many pixels one object paints of its own: its root is drawn
 * visible and hidden in one page task (no tick runs in between), and the pixels
 * that differ are counted. `meshBatchManager.updateMeshes` runs after each toggle
 * because an instanced batch ignores `visible = false` otherwise.
 *
 * The page serialises a probe on its own, so it cannot share `layerPixelProbe`'s
 * `draw` and `differ` through a module-level helper; the few lines are repeated
 * here, as `overlapProbe` repeats them.
 */
export const objectPixelProbe = (objectId) => {
    const debug = window.__ra2debug;
    const object = debug.game.getObjectById(objectId);
    const renderable = object ? debug.renderableManager.getRenderableByGameObject(object) : null;
    const root = renderable?.get3DObject();
    if (!root) return { error: `no renderable for object ${objectId}` };
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const worldScene = debug.worldScene;
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const vp = worldScene.viewport;
    const canvasHeight = three.domElement.height;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;
    const saved = root.visible;
    const draw = (visible) => {
        root.visible = visible;
        worldScene.meshBatchManager?.updateMeshes(worldScene.camera);
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(worldScene.scene, worldScene.camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const differ = (a, b) => {
        let count = 0;
        for (let i = 0; i < a.length; i += 4) {
            if (Math.abs(a[i] - b[i]) > 6 || Math.abs(a[i + 1] - b[i + 1]) > 6 || Math.abs(a[i + 2] - b[i + 2]) > 6) count++;
        }
        return count;
    };
    try {
        // The first draw after a toggle can still show the previous batch state; discard one.
        draw(true);
        const bare = draw(false);
        const full = draw(true);
        return { pixels: differ(full, bare), rect: `${rect.width}x${rect.height}` };
    } finally {
        root.visible = saved;
        worldScene.meshBatchManager?.updateMeshes(worldScene.camera);
        three.setScissorTest(false);
        debug.renderer.render();
    }
};
