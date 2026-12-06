// Leaving fullscreen puts the layout back, with nothing clipped off the top
// (SPEC-PX-19).
//
// `<body>` flex-centres the root and hides its overflow, and the root's LAYOUT
// box is the logical viewport (the CSS transform does not affect layout). So a
// root that keeps a fullscreen-sized logical box in a restored window is centred
// on a box larger than the window and loses a strip off the top and the bottom.
// In Native that cannot come from the layout arithmetic -- the painted height is
// `evenfloor(available x dpr) / dpr <= available` by construction -- so it can
// only come from a relayout that never ran.
//
// Both fullscreen kinds are exercised, because they reach the code by different
// routes: document fullscreen (the game's own Alt+F, `requestFullscreen`, seen
// via `fullscreenchange`) and F11-style browser fullscreen (no
// `document.fullscreenElement` at all, detected only by
// `Application.isNativeFullScreen()` comparing the window against the screen).
//
// The window must be SMALLER than the screen (E2E_WINDOW) or
// `Application.isNativeFullScreen()` is already true and the windowed layout
// path is never exercised.
//
// env: E2E_MAXIMIZE=1 starts maximised instead of at E2E_WINDOW;
//      E2E_SETTLE_MS is how long a relayout is given after a fullscreen change.
import { toSkirmish } from '../lib/browser.mjs';
import { layoutState, enterDocumentFullscreen } from '../lib/layout.mjs';
import { expectEqual } from '../lib/report.mjs';

export const description =
    'A fullscreen round trip, document and F11, restores the windowed viewport with nothing clipped off the top';

// `?shell=1` makes `isNativeShell()` true, and `FullScreen.isFullScreen()` then
// returns true UNCONDITIONALLY, so the windowed branch is never taken and a
// fullscreen round trip would prove nothing.
export const shell = false;
// The window state is set before the skirmish starts, so the baseline layout is
// the one this run will compare against -- hence 'menu' and an explicit start.
export const boot = 'menu';
export const consoleFilter = /updateViewportSize|onFullScreenChange/;

const MAXIMIZE = process.env.E2E_MAXIMIZE === '1';
const SETTLE_MS = Number(process.env.E2E_SETTLE_MS ?? 3500);

const row = (tag, state) => ({
    stage: tag,
    inner: state.inner,
    fsEl: state.fullscreenElement,
    painted: [+state.rootTop.toFixed(2), +state.rootBottom.toFixed(2)],
    logical: state.logical,
    world: state.worldViewport,
    ratio: state.ratio,
});

function assertNoClip(expect, tag, state) {
    expect(state.rootTop >= -1, `${tag}: nothing is clipped off the top of the screen`,
        { paintedTop: +state.rootTop.toFixed(2) });
    expect(state.rootBottom - state.inner[1] <= 1, `${tag}: nothing is clipped off the bottom`,
        { paintedBottom: +state.rootBottom.toFixed(2), innerHeight: state.inner[1] });
}

export async function run({ page, context, config, expect, table, section, log }) {
    const cdp = await context.newCDPSession(page);
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    if (MAXIMIZE) {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
        await page.waitForTimeout(2500);
    }
    const speed = await toSkirmish(page);
    log(`  skirmish running at speed ${speed.lobbySpeed === null ? '?' : config.gameSpeed}`
        + ` (x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);

    const rows = [];
    const windowed = await layoutState(page);
    rows.push(row('windowed baseline', windowed));

    section('the windowed baseline');
    expect(windowed.fullscreenElement === false,
        'the shell flag is not in play, so the windowed branch is live');
    assertNoClip(expect, 'windowed baseline', windowed);

    // --- document fullscreen (the game's own Alt+F path) --------------------
    for (const round of [1, 2]) {
        await enterDocumentFullscreen(page);
        const full = await layoutState(page);
        rows.push(row(`document fullscreen r${round}`, full));
        section(`document fullscreen r${round}`);
        expect(full.fullscreenElement === true,
            `document fullscreen r${round}: the browser really entered it`);
        assertNoClip(expect, `document fullscreen r${round}`, full);

        await page.evaluate(() => document.exitFullscreen());
        await page.waitForTimeout(SETTLE_MS);
        const back = await layoutState(page);
        rows.push(row(`after document exit r${round}`, back));
        section(`after document exit r${round}`);
        expect(back.fullscreenElement === false,
            `after document exit r${round}: fullscreen is released`);
        assertNoClip(expect, `after document exit r${round}`, back);
        expectEqual(back.logical, windowed.logical,
            `after document exit r${round}: the logical viewport is back to the windowed one`);
        expectEqual(back.worldViewport, windowed.worldViewport,
            `after document exit r${round}: the world viewport is back to the windowed one`);
        expectEqual(back.ratio, windowed.ratio,
            `after document exit r${round}: the pixel ratio is back`);
    }

    // --- F11-style browser fullscreen --------------------------------------
    // Capture the `fullScreen` flag of every `updateViewportSize` the F11
    // switch triggers (src/Application.ts logs it), so the stage can assert
    // the game took the fullscreen layout and not just that the window grew.
    const f11Layouts = [];
    const onConsole = (message) => {
        if (!message.text().includes('[Application] updateViewportSize')) return;
        const payload = message.args()[1];
        if (payload) f11Layouts.push(payload.jsonValue().catch((error) => ({ error: String(error) })));
    };
    page.on('console', onConsole);
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
    await page.waitForTimeout(2500);
    page.off('console', onConsole);
    const f11Logged = await Promise.all(f11Layouts);
    const f11 = await layoutState(page);
    rows.push(row('F11 fullscreen', f11));
    section('F11 fullscreen');
    // Same 2 px as SCREEN_COVER_TOLERANCE_PX in src/util/fullScreen.ts
    // (SPEC-PX-24): at a fractional devicePixelRatio the screen reports 801
    // while the F11 window is 800, and a strict >= never held.
    expect(f11.inner[0] + 2 >= f11.screen[0] && f11.inner[1] + 2 >= f11.screen[1],
        'F11 fullscreen: the window really covers the screen',
        { inner: f11.inner, screen: f11.screen });
    expect(f11.fullscreenElement === false,
        'F11 fullscreen: no document.fullscreenElement, so isNativeFullScreen() is the only signal');
    const lastF11Layout = f11Logged.at(-1);
    expect(lastF11Layout?.fullScreen === true,
        'F11 fullscreen (AC-5): the game switched to the fullscreen layout (isNativeFullScreen() held)',
        { updateViewportSizeCalls: f11Logged.length, last: lastF11Layout ?? null });
    assertNoClip(expect, 'F11 fullscreen', f11);

    // Chromium refuses fullscreen -> maximized in one step ("restore it to
    // normal state first"), so leave fullscreen the way a user does and only
    // then go back to the window state this run started in.
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    await page.waitForTimeout(1500);
    if (MAXIMIZE) {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
    }
    await page.waitForTimeout(SETTLE_MS);
    const afterF11 = await layoutState(page);
    rows.push(row('after F11 exit', afterF11));
    table('  layout per stage', rows, ['stage', 'inner', 'fsEl', 'painted', 'logical', 'world', 'ratio']);

    section('after F11 exit');
    assertNoClip(expect, 'after F11 exit', afterF11);
    expectEqual(afterF11.logical, windowed.logical,
        'after F11 exit: the logical viewport is back to the windowed one');
    expectEqual(afterF11.worldViewport, windowed.worldViewport,
        'after F11 exit: the world viewport is back to the windowed one');
    expectEqual(afterF11.ratio, windowed.ratio, 'after F11 exit: the pixel ratio is back');
}
