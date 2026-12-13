// root-device-grid — the root element sits on whole device pixels at a
// fractional display scale (task yr-root-device-grid; pixel-scale known gap
// "The root element itself sits at a fractional device offset at dpr 1.25").
//
//   AC-1  root left edge x devicePixelRatio is whole, within 1e-3
//   AC-2  root top edge x devicePixelRatio is whole, within 1e-3
//   AC-3  canvas left and top edges x devicePixelRatio are whole, within 1e-3
//   AC-4  the applied translate moves the root by at most half a device pixel
//         per axis (printed; the unit test RootDeviceGrid.test.ts pins it)
//   AC-6  the root stays inside the window at every window size
//
// `<body>` flex-centres `#ra2web-root`, and at a 125% display the layout
// viewport Chrome reports is fractional: measured at a 1200x800 window the root
// sat at x = 0.2 CSS px, a quarter of a device pixel, so the whole root layer was
// composited off the device grid. Application.applyRootLayout now measures the
// painted edge and adds a translate onto the nearest device pixel.
//
// The display scale is a launch flag (--force-device-scale-factor) and so is the
// window size, hence `boot: 'self'`: one browser per window size, each measured
// in both pixel-scale modes (Native and Scaled). The windowed layout path needs
// the plain URL (`?shell=1` forces the fullscreen branch), so each browser seeds
// through the shell and then reloads the plain page.
//
// No game runs, so there is no game speed and nothing to frame or caption: the
// evidence is the table of device offsets this prints. Run it with
// `E2E_VIDEO=0`; the launches also pass `record: false`.
import { toMenu, closeContext } from '../lib/browser.mjs';
import { expectClose } from '../lib/report.mjs';

export const description =
    'At a 125% display the root and the canvas sit on whole device pixels in Native and Scaled, inside the window';

export const boot = 'self';

const PROFILE = 'root-device-grid';
// The runner dedupes the OPFS of the profiles a `boot: 'self'` scenario declares.
export const profiles = [PROFILE];

const DSF = 1.25;
// Inside the secondary screen's working area (1280x719 here): placeWindow in
// e2e/lib/browser.mjs shrinks a larger window to it, and two sizes past it
// measured as one viewport. Three sizes of mixed parity instead.
const WINDOWS = ['1200,700', '1101,651', '1000,600'];
// Values of PixelScaleMode in src/gui/Viewport.ts.
const MODES = [{ name: 'Native', value: 0 }, { name: 'Scaled', value: 1 }];
const GRID_TOLERANCE = 1e-3;
// DEVICE_GRID_EPSILON in src/gui/Viewport.ts.
const SHIFT_TOLERANCE = 1e-4;
const MODE_SETTLE_MS = 1500;
// Chromium holds the profile lock until its process is gone; the next launch
// waits for that (see browser-zoom-invariance).
const CLOSE_SETTLE_MS = 2500;

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The painted root and canvas, and the translate the app applied. */
const measure = (page) => page.evaluate(() => {
    const root = document.getElementById('ra2web-root');
    const rootRect = root.getBoundingClientRect();
    const canvas = document.querySelector('#ra2web-root canvas');
    const canvasRect = canvas?.getBoundingClientRect() ?? null;
    const translate = /translate\(([-+\d.e]+)px, ([-+\d.e]+)px\)/.exec(root.style.transform);
    return {
        mode: window.__ra2debug?.generalOptions?.graphics?.pixelScale?.value ?? null,
        dpr: window.devicePixelRatio,
        inner: [window.innerWidth, window.innerHeight],
        root: [rootRect.left, rootRect.top, rootRect.right, rootRect.bottom],
        canvas: canvasRect ? [canvasRect.left, canvasRect.top] : null,
        transform: root.style.transform,
        shift: translate ? [Number(translate[1]), Number(translate[2])] : [0, 0],
    };
});

const round4 = (value) => Math.round(value * 1e4) / 1e4;
const fracDevice = (cssPx, dpr) => round4(cssPx * dpr - Math.round(cssPx * dpr));

async function measureWindow(launch, log, windowSize) {
    const { context, page } = await launch({ profile: PROFILE, window: windowSize, dsf: DSF, record: false });
    const samples = [];
    try {
        const menu = await toMenu(page, { shell: false });
        log(`  ${windowSize}: menu ${menu.slice(0, 60)}`);
        for (const mode of MODES) {
            await page.evaluate((value) => {
                window.__ra2debug.generalOptions.graphics.pixelScale.value = value;
            }, mode.value);
            await page.waitForTimeout(MODE_SETTLE_MS);
            samples.push({ window: windowSize, modeName: mode.name, ...(await measure(page)) });
        }
        // Leave the profile on the default mode, so a re-run starts where this one did.
        await page.evaluate(() => { window.__ra2debug.generalOptions.graphics.pixelScale.value = 0; });
    } finally {
        await closeContext(context, { log });
        await settle(CLOSE_SETTLE_MS);
    }
    return samples;
}

export async function run({ launch, expect, table, section, log }) {
    const samples = [];
    for (const windowSize of WINDOWS) {
        samples.push(...(await measureWindow(launch, log, windowSize)));
    }

    table('  device offsets per window x mode (frac = distance from a whole device pixel)', samples.map((s) => ({
        window: s.window,
        mode: `${s.modeName}(${s.mode})`,
        dpr: s.dpr,
        inner: s.inner,
        rootCss: s.root.map(round4),
        rootFrac: [fracDevice(s.root[0], s.dpr), fracDevice(s.root[1], s.dpr)],
        canvasFrac: s.canvas ? [fracDevice(s.canvas[0], s.dpr), fracDevice(s.canvas[1], s.dpr)] : null,
        shiftDev: s.shift.map((v) => round4(v * s.dpr)),
        transform: s.transform,
    })));

    for (const s of samples) {
        const tag = `${s.window} ${s.modeName}`;
        section(tag);
        expect(s.mode === MODES.find((m) => m.name === s.modeName).value,
            `${tag}: the pixel-scale mode took effect`, { mode: s.mode });
        expectClose(s.dpr, DSF, 1e-6, `${tag}: devicePixelRatio is the forced ${DSF}`);
        const [left, top, right, bottom] = s.root;
        expectClose(left * s.dpr, Math.round(left * s.dpr), GRID_TOLERANCE,
            `${tag}: AC-1 root left x dpr is a whole device pixel`);
        expectClose(top * s.dpr, Math.round(top * s.dpr), GRID_TOLERANCE,
            `${tag}: AC-2 root top x dpr is a whole device pixel`);
        expect(s.canvas !== null, `${tag}: AC-3 the menu has a canvas to measure`);
        if (s.canvas) {
            expectClose(s.canvas[0] * s.dpr, Math.round(s.canvas[0] * s.dpr), GRID_TOLERANCE,
                `${tag}: AC-3 canvas left x dpr is a whole device pixel`);
            expectClose(s.canvas[1] * s.dpr, Math.round(s.canvas[1] * s.dpr), GRID_TOLERANCE,
                `${tag}: AC-3 canvas top x dpr is a whole device pixel`);
        }
        // Half a device pixel is the common case, not a corner: the root is an
        // even number of device pixels, so an odd viewport leaves exactly 0.5 on
        // each side, and that tie goes toward the top-left. "Exactly" carries the
        // float noise of the measured rect (81.20000457 CSS px reads as 101.5000057
        // device px), which is the 1e-4 device px epsilon of deviceGridShift.
        expect(Math.abs(s.shift[0] * s.dpr) <= 0.5 + SHIFT_TOLERANCE
            && Math.abs(s.shift[1] * s.dpr) <= 0.5 + SHIFT_TOLERANCE,
            `${tag}: AC-4 the translate moves the root by at most half a device pixel per axis`,
            { shiftDevice: s.shift.map((v) => v * s.dpr) });
        expect(left >= -GRID_TOLERANCE && top >= -GRID_TOLERANCE,
            `${tag}: AC-6 the root's left and top edges are inside the window`, { left, top });
        expect(right <= s.inner[0] + GRID_TOLERANCE && bottom <= s.inner[1] + GRID_TOLERANCE,
            `${tag}: AC-6 the root's right and bottom edges are inside the window`,
            { right, bottom, inner: s.inner });
    }
}
