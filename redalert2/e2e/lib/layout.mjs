// What the pixel-scale scenarios need from the page rather than from the sim:
// the layout as it is currently painted, the two knobs that change it, and the
// two capabilities Chromium grants only to a trusted gesture.
//
// The gesture rule is the shared, non-obvious part. `requestPointerLock()` and
// `requestFullscreen()` called from a `page.evaluate` carry no user activation
// and reject (`WrongDocumentError` / `NotAllowedError`); the same call made from
// inside a handler for a real `page.mouse.click` succeeds. `withUserGesture`
// is that trick, and both capabilities below are built on it.

/** Everything a layout assertion needs, in one read. */
export const layoutState = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const root = document.getElementById('ra2web-root');
    const rootRect = root.getBoundingClientRect();
    const canvas = document.querySelector('#ra2web-root canvas');
    const canvasRect = canvas?.getBoundingClientRect();
    const worldScene = debug?.worldScene;
    return {
        ui: debug?.generalOptions?.graphics?.uiScale?.value ?? null,
        mode: debug?.generalOptions?.graphics?.pixelScale?.value ?? null,
        dpr: window.devicePixelRatio,
        inner: [window.innerWidth, window.innerHeight],
        screen: [screen.width, screen.height],
        fullscreenElement: !!document.fullscreenElement,
        rootStyle: [root.style.width, root.style.height, root.style.transform],
        // getBoundingClientRect already includes the transform, so this is the
        // box actually painted -- a negative top is what the flex centring on
        // <body> clips off the top of the screen.
        rootTop: rootRect.top,
        rootBottom: rootRect.bottom,
        logical: canvas ? [canvas.clientWidth, canvas.clientHeight] : null,
        backing: canvas ? [canvas.width, canvas.height] : null,
        // SPEC-PX-1: the backing store is the device size the canvas occupies.
        backingOverDevice: canvas && canvasRect
            ? [canvas.width / (canvasRect.width * window.devicePixelRatio),
                canvas.height / (canvasRect.height * window.devicePixelRatio)]
            : null,
        ratio: debug?.renderer?.constructor?.activePixelRatio ?? null,
        zoom: worldScene?.cameraZoom?.getZoom?.() ?? null,
        worldViewport: worldScene?.viewport
            ? [worldScene.viewport.width, worldScene.viewport.height]
            : null,
        locked: !!document.pointerLockElement,
    };
});

/** Set the in-app UI (HUD) scale and let the layout settle. */
export async function setUiScale(page, value) {
    await page.evaluate((v) => { window.__ra2debug.generalOptions.graphics.uiScale.value = v; }, value);
    await page.waitForTimeout(1000);
}

/** The player's HUD-size gesture: Ctrl held down over a real wheel notch. */
export async function ctrlWheel(page, deltaY) {
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, deltaY);
    await page.keyboard.up('Control');
    await page.waitForTimeout(900);
}

/**
 * Run `pageFn` in the page from inside a handler for a real click, so it runs
 * with user activation. `pageFn` is a function taking no argument; its source
 * crosses the bridge, so it may not close over anything on this side.
 */
export async function withUserGesture(page, pageFn, { at = { x: 500, y: 300 } } = {}) {
    await page.bringToFront();
    await page.evaluate((source) => {
        const action = new Function(`return (${source})();`);
        document.addEventListener('click', () => {
            const result = action();
            if (result?.catch) result.catch((error) => console.log('[withUserGesture] ' + error));
        }, { once: true });
    }, pageFn.toString());
    await page.mouse.click(at.x, at.y);
}

/**
 * Acquire pointer lock -- the mode the game actually runs in
 * (`GameScreen.onEnter` calls `pointer.lock()`). The browser drops the lock on
 * its own (a focus change is enough), so callers re-acquire rather than assume.
 */
export async function lockPointer(page, attempts = 3) {
    for (let i = 0; i < attempts; i++) {
        if (await page.evaluate(() => !!document.pointerLockElement)) return true;
        await withUserGesture(page, () =>
            document.querySelector('#ra2web-root canvas').requestPointerLock());
        await page.waitForTimeout(1500);
    }
    return page.evaluate(() => !!document.pointerLockElement);
}

/** Document fullscreen, the route the game's own Alt+F takes. */
export async function enterDocumentFullscreen(page) {
    await withUserGesture(page, () => document.documentElement.requestFullscreen(),
        { at: { x: 300, y: 300 } });
    await page.waitForTimeout(2500);
}

/**
 * Park the camera at the centre of its pan limits.
 *
 * Two reads of "the tile under this screen point" only compare if the camera
 * has not moved in between, and the camera moves on its own: a wheel notch
 * changes the zoom and therefore the pan limits, and the map edge scrolls when
 * the pointer nears it. Parking also guarantees the middle of the screen is
 * over the map -- at a small UI scale on a low display scale the visible world
 * is larger than the map, and an unparked camera samples nothing at all.
 */
export const parkCamera = (page) => page.evaluate(() => {
    const pan = window.__ra2debug.worldScene.cameraPan;
    const limits = pan.getPanLimits();
    pan.setPan({ x: limits.x + limits.width / 2, y: limits.y + limits.height / 2 });
    return pan.getPan();
});

const sessions = new WeakMap();

/**
 * Give the window a size in device pixels at the display scale it already has.
 * Playwright's `setViewportSize` resets devicePixelRatio to 1 on a page opened
 * with `viewport: null`, so an E2E_DSF run would measure a 100% display. The
 * session stays open: detaching it drops the override.
 */
export async function resizeDevice(page, width, height) {
    const dpr = await page.evaluate(() => devicePixelRatio);
    if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page));
    await sessions.get(page).send('Emulation.setDeviceMetricsOverride', {
        width: Math.round(width / dpr), height: Math.round(height / dpr), deviceScaleFactor: dpr, mobile: false,
    });
    await page.waitForTimeout(600);
    const now = await page.evaluate(() => devicePixelRatio);
    if (Math.abs(now - dpr) > 1e-6) throw new Error(`The resize changed the display scale from ${dpr} to ${now}`);
}
