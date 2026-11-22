// On-screen name tags for cast members, drawn into the recording.
//
// A caption line names what is being tested; it does not say WHICH body on
// screen is which, and by the time a second body appears the caption has often
// moved on. Measured on the 2026-09-07 review of `mutator-bridge-brute`: the
// owner saw two Brutes, one on the deck and one under it, and could not tell the
// lower one was the scenario's own control specimen. A tag rides each body for
// as long as it is on the map.
//
// Each tag is a DOM element over the canvas (Playwright's recordVideo captures
// the composited page, DOM included), moved every animation frame to the body's
// own renderable: the THREE.Object3D whose `userData.id` is the body's id,
// projected through the game camera into the world viewport, the same
// projection `mutator-bridge-brute`'s plane measurement uses. The text is the
// scenario's name for the body plus what the engine itself says about it right
// now: id, owner, and the layer it stands on (`deck` when `onBridge`, `ground`
// otherwise) with its tile elevation, so the tag can never claim a layer the
// simulation does not.

/**
 * Tag cast members. `labels` maps a `window.__e2eCast` key to its name on
 * screen ("Brute made by the Mutator"). Calling it again adds or renames tags;
 * a key whose member is gone (despawned, destroyed) hides its tag.
 */
export const labelBodies = (page, labels) => page.evaluate((spec) => {
    const state = window.__e2eBodyLabels ??= { tags: new Map(), frame: 0 };
    let layer = document.getElementById('e2e-body-labels');
    if (!layer) {
        layer = document.createElement('div');
        layer.id = 'e2e-body-labels';
        layer.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;';
        document.body.appendChild(layer);
    }
    for (const [key, name] of Object.entries(spec)) {
        let tag = state.tags.get(key);
        if (!tag) {
            const element = document.createElement('div');
            element.style.cssText = 'position:fixed;transform:translate(-50%,-100%);white-space:nowrap;'
                + 'font:bold 12px/1.25 monospace;color:#fff;background:rgba(0,0,0,0.72);'
                + 'border:1px solid #ffd84a;padding:1px 4px;border-radius:2px;display:none;';
            layer.appendChild(element);
            tag = { element };
            state.tags.set(key, tag);
        }
        tag.name = name;
    }
    if (state.frame) return [...state.tags.keys()];
    const update = () => {
        state.frame = requestAnimationFrame(update);
        const debug = window.__ra2debug;
        const cast = window.__e2eCast;
        const worldScene = debug?.worldScene;
        const canvas = document.querySelector('#ra2web-root canvas');
        if (!cast || !worldScene || !canvas) return;
        const camera = worldScene.camera;
        const viewport = worldScene.viewport;
        const rect = canvas.getBoundingClientRect();
        const Vector3 = camera.position.constructor;
        // One scene walk per frame for every tag together.
        const wanted = new Map();
        for (const [key, tag] of state.tags) {
            const body = cast[key];
            if (body && body.isSpawned && !body.isDestroyed) wanted.set(body.id, { key, tag, body });
            else tag.element.style.display = 'none';
        }
        const found = new Map();
        if (wanted.size) {
            worldScene.scene.traverse((object) => {
                const id = object.userData?.id;
                if (id !== undefined && wanted.has(id) && !found.has(id)) found.set(id, object);
            });
        }
        for (const [id, { tag, body }] of wanted) {
            const object3d = found.get(id);
            if (!object3d) {
                tag.element.style.display = 'none';
                continue;
            }
            const v = object3d.getWorldPosition(new Vector3()).project(camera);
            // The viewport is in canvas (device) pixels; the page is in CSS
            // pixels. Measured 2026-11-22 at a 150% display scale: without the
            // ratio every tag sat 1.5x too far from the canvas origin.
            const scale = canvas.width ? rect.width / canvas.width : 1;
            const x = rect.left + (viewport.x + (v.x + 1) / 2 * viewport.width) * scale;
            // Lift the tag above the sprite's feet so it does not cover the body.
            const y = rect.top + (viewport.y + (1 - v.y) / 2 * viewport.height) * scale - 34;
            const layerName = body.onBridge ? 'deck' : 'ground';
            const elevation = Number(body.tileElevation.toFixed(2));
            tag.element.textContent = `${tag.name}  #${body.id} ${body.owner?.name ?? ''} | ${layerName} +${elevation}`;
            tag.element.style.left = `${x.toFixed(1)}px`;
            tag.element.style.top = `${y.toFixed(1)}px`;
            tag.element.style.display = 'block';
        }
    };
    state.frame = requestAnimationFrame(update);
    return [...state.tags.keys()];
}, labels);

/** Remove every tag and stop the frame loop. */
export const labelsOff = (page) => page.evaluate(() => {
    const state = window.__e2eBodyLabels;
    if (state?.frame) cancelAnimationFrame(state.frame);
    document.getElementById('e2e-body-labels')?.remove();
    window.__e2eBodyLabels = undefined;
    return true;
});
