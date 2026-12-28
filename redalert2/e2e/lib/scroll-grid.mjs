import { panTo } from './game.mjs';
import { setUiScale } from './layout.mjs';
import { worldProbe } from './world-probe.mjs';

export const probe = (page, arg) => page.evaluate(worldProbe, arg);

/** Where every cast member lands inside the world rect, and whether it is in it. */
export const castInRect = (page) => page.evaluate(() => {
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
export const coverMap = async (page) => {
    await page.evaluate(() => {
        const debug = window.__ra2debug;
        debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer).reset();
    });
    await page.waitForTimeout(600);
};

/** Put the shroud back where the game had it: revealed around own objects. */
export const restoreShroud = async (page) => {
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
 * going through `setZoom`, which lets Native run off the device
 * grid -- that is what makes this scenario able to go red on demand.
 */
export const setZoom = (page, wanted, force) => page.evaluate(([value, forced]) => {
    const cameraZoom = window.__ra2debug.worldScene.cameraZoom;
    if (forced === null || window.__ra2debug.generalOptions.graphics.pixelScale.value === 1) {
        cameraZoom.setZoom(value);
    } else {
        cameraZoom.zoom = forced;
    }
    return cameraZoom.getZoom();
}, [wanted, force ?? null]);

/** The centre of the canvas, in page coordinates, for a real wheel gesture. */
export const canvasCentre = (page) => page.evaluate(() => {
    const box = document.querySelector('#ra2web-root canvas').getBoundingClientRect();
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
});

export async function configureGrid(page, mode, ui, centreTile, force = null) {
    await page.evaluate((value) => {
        window.__ra2debug.generalOptions.graphics.pixelScale.value = value;
    }, mode);
    await page.waitForTimeout(800);
    await setUiScale(page, ui);
    // The zoom is re-snapped onto the new ratio's grid (CameraZoom.refresh),
    // and the camera is put back on the cast: a ratio change resizes the
    // world viewport and re-clamps the pan.
    const zoomAtOne = await setZoom(page, 1, force);
    await panTo(page, centreTile);
    await page.waitForTimeout(500);
    return zoomAtOne;
}
