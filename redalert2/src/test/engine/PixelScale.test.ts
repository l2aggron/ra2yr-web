import { describe, expect, test } from 'bun:test';

const { computeCanvasSize, clampPixelRatio } = await import('@/engine/gfx/Renderer');

// Task yr-desktop-scroll-artifacts.
//
// three sizes the backing store as floor(css x ratio) and leaves the CSS box at
// the full logical size, so a fractional product left the canvas up to a device
// pixel short of the box the browser stretched it across: the whole frame got
// resampled by ~1.0006, one stripe of mis-sampled pixels per screen. Measured on
// a 125%-scaled display: the vertical axis was short in 9 of 9 window sizes
// (674 x 1.25 = 842.5 -> 842).

// Logical viewport sizes are always even (Application.normalizeViewportDimension)
// and the ratios are the display scales Windows and macOS actually hand out.
const LOGICAL = [1352, 1350, 1348, 1346, 1186, 988, 886, 846, 826, 800, 674, 606, 546, 526, 506];
const RATIOS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 0.7767, 1.1655];

describe('computeCanvasSize (AC-1)', () => {
    test('the CSS box maps onto the backing store exactly, at every size and ratio', () => {
        for (const ratio of RATIOS) {
            for (const w of LOGICAL) {
                for (const h of [674, 606, 526]) {
                    const size = computeCanvasSize(w, h, ratio);
                    // What the browser will stretch the backing store across.
                    expect(size.cssWidth * ratio).toBeCloseTo(size.deviceWidth, 6);
                    expect(size.cssHeight * ratio).toBeCloseTo(size.deviceHeight, 6);
                    expect(Number.isInteger(size.deviceWidth)).toBe(true);
                    expect(Number.isInteger(size.deviceHeight)).toBe(true);
                }
            }
        }
    });

    test('the box only ever shrinks, and by under one device pixel', () => {
        // Never wider than the logical viewport: a box that overflows the root
        // element makes the flex centring on <body> shift the whole root by a
        // fraction of a pixel, which is the same resample by another route
        // (measured: a 0.4px-wide overflow put the root at x = 0.2).
        for (const ratio of RATIOS) {
            for (const w of LOGICAL) {
                const size = computeCanvasSize(w, 600, ratio);
                expect(size.cssWidth).toBeLessThanOrEqual(w + 1e-9);
                expect((w - size.cssWidth) * ratio).toBeLessThan(1);
            }
        }
    });

    test('the case that used to resample', () => {
        // 674 logical rows at 125% scaling: three floored the backing store to
        // 842 and left the CSS box at 674px, i.e. 842.5 device rows -- the whole
        // frame stretched by 1.0006. Same 842 rows now, but the box is sized to
        // match them.
        expect(Math.floor(674 * 1.25)).toBe(842);
        const size = computeCanvasSize(674, 674, 1.25);
        expect(size.deviceHeight).toBe(842);
        expect(size.cssHeight).toBe(673.6);
        expect(size.cssHeight * 1.25).toBeCloseTo(842, 9);
    });

    test('a degenerate logical size still yields a drawable canvas', () => {
        const size = computeCanvasSize(0, 0, 1.5);
        expect(size.deviceWidth).toBe(1);
        expect(size.deviceHeight).toBe(1);
    });
});

describe('clampPixelRatio (AC-1)', () => {
    test('a downscaling layout keeps its sub-unit ratio instead of being floored to 1', () => {
        // A desktop window under the 800x600 floor: scale 0.7767 at dpr 1.
        expect(clampPixelRatio(0.7767)).toBeCloseTo(0.7767, 6);
    });

    test('the upper cap and the garbage guard still hold', () => {
        expect(clampPixelRatio(4)).toBe(3);
        expect(clampPixelRatio(1.5)).toBe(1.5);
        expect(clampPixelRatio(0)).toBe(1);
        expect(clampPixelRatio(Number.NaN)).toBe(1);
    });
});

// Task yr-native-pixels.
//
// Retail RA2 draws every SHP and voxel at exactly one device pixel per texel.
// The Scaled layout measures the logical viewport in CSS pixels, so on a 125% or
// 150% Windows display the ratio is 1.25/1.5 and nearest sampling stretches the
// sprites unevenly -- some texels one device pixel wide, their neighbours two.
// Native measures the logical viewport in DEVICE pixels and shrinks the root by
// 1/dpr, so the product is exactly 1 at any display scale.

const { computeDesktopLayout, mapZoomFactor, worldViewportSize, PixelScaleMode, normalizeViewportDimension, UI_SCALE_STEPS, DEFAULT_UI_SCALE, stepUiScale, normalizeUiScale } = await import('@/gui/Viewport');

// 1.2000000476837158 is what Chromium reports for a 120% display scale: the
// ratio reaching the layout is not exact, and Native must still land on 1.
const DPRS = [1, 1.25, 1.5, 1.75, 2, 2.5, 1.2000000476837158];
const WINDOWS = [
    { width: 1920, height: 1080 },
    { width: 1600, height: 900 },
    { width: 1366, height: 768 },
    { width: 1280, height: 800 },
    { width: 1201, height: 801 },
    { width: 1000, height: 700 },
    { width: 802, height: 602 },
];
const FLOOR = { width: 800, height: 600 };
const REQUESTED = { width: 1024, height: 768 };

describe('computeDesktopLayout — Native mode (AC-1)', () => {
    test('the pixel ratio is exactly 1 at every display scale', () => {
        for (const dpr of DPRS) {
            for (const available of WINDOWS) {
                const layout = computeDesktopLayout(available, dpr, PixelScaleMode.Native, REQUESTED, FLOOR);
                // Not "close to" 1: computeCanvasSize floors, so 0.9999999999999999
                // would cost a row of device pixels.
                expect(layout.pixelRatio).toBe(1);
                expect(layout.scale).toBe(1 / dpr);
            }
        }
    });

    test('the backing store equals the device size the canvas occupies', () => {
        for (const dpr of DPRS) {
            for (const available of WINDOWS) {
                const layout = computeDesktopLayout(available, dpr, PixelScaleMode.Native, REQUESTED, FLOOR);
                const size = computeCanvasSize(layout.width, layout.height, layout.pixelRatio);
                // The canvas CSS box lives inside a root the layout shrinks by
                // its scale, so the device pixels it covers are css x scale x dpr.
                expect(size.cssWidth * layout.scale * dpr).toBeCloseTo(size.deviceWidth, 9);
                expect(size.cssHeight * layout.scale * dpr).toBeCloseTo(size.deviceHeight, 9);
                expect(size.deviceWidth).toBe(layout.width);
                expect(size.deviceHeight).toBe(layout.height);
            }
        }
    });

    test('the logical viewport is the window in device pixels, even and never larger', () => {
        for (const dpr of DPRS) {
            for (const available of WINDOWS) {
                const layout = computeDesktopLayout(available, dpr, PixelScaleMode.Native, REQUESTED, FLOOR);
                expect(layout.width % 2).toBe(0);
                expect(layout.height % 2).toBe(0);
                expect(layout.width).toBeLessThanOrEqual(available.width * dpr);
                expect(layout.height).toBeLessThanOrEqual(available.height * dpr);
                // Only the even-floor may be given up.
                expect(available.width * dpr - layout.width).toBeLessThan(2);
                expect(available.height * dpr - layout.height).toBeLessThan(2);
                // And the shrunk root still fits the window.
                expect(layout.width * layout.scale).toBeLessThanOrEqual(available.width + 1e-9);
                expect(layout.height * layout.scale).toBeLessThanOrEqual(available.height + 1e-9);
            }
        }
    });

    test('the fixed resolution from Options does not apply to Native', () => {
        // Native means "the window, in device pixels". Honouring a 1024x768
        // request would render a pixel-exact island in the middle of the screen
        // instead of the retail-at-native-resolution view.
        const layout = computeDesktopLayout({ width: 1920, height: 1080 }, 1.5, PixelScaleMode.Native, REQUESTED, FLOOR);
        expect(layout.width).toBe(2880);
        expect(layout.height).toBe(1620);
    });

    test('at dpr 1 Native is the fit-window layout unchanged', () => {
        for (const available of WINDOWS) {
            const native = computeDesktopLayout(available, 1, PixelScaleMode.Native, REQUESTED, FLOOR);
            const fitWindow = computeDesktopLayout(available, 1, PixelScaleMode.Scaled, undefined, FLOOR);
            expect(native).toEqual(fitWindow);
            expect(native.scale).toBe(1);
            expect(native.pixelRatio).toBe(1);
        }
    });
});

describe('computeDesktopLayout — the 800x600 floor (AC-1)', () => {
    test('the floor is logical, so a small window at 200% still clears it', () => {
        // 500x350 CSS at dpr 2 is 1000x700 device pixels: above the floor, so
        // Native applies in full. The floor exists for the HUD, which is laid
        // out in logical pixels -- and in Native mode logical pixels ARE device
        // pixels, so the same 800x600 number is the right bound in both modes.
        const layout = computeDesktopLayout({ width: 500, height: 350 }, 2, PixelScaleMode.Native, undefined, FLOOR);
        expect(layout.width).toBe(1000);
        expect(layout.height).toBe(700);
        expect(layout.pixelRatio).toBe(1);
    });

    test('a window under the floor in device pixels keeps a sub-unit ratio', () => {
        // 380x280 CSS at dpr 2 is 760x560 device pixels -- under 800x600, so the
        // logical viewport is pinned to the floor and the root shrinks past
        // 1/dpr. The ratio then drops below 1 (SPEC-PX-3): the canvas renders at
        // the device size the element really occupies rather than being CSS
        // shrunk by the browser.
        const layout = computeDesktopLayout({ width: 380, height: 280 }, 2, PixelScaleMode.Native, undefined, FLOOR);
        expect(layout.width).toBe(800);
        expect(layout.height).toBe(600);
        expect(layout.scale).toBeCloseTo(280 / 600, 9);
        expect(layout.pixelRatio).toBeCloseTo((280 / 600) * 2, 9);
        expect(layout.pixelRatio).toBeLessThan(1);
        expect(clampPixelRatio(layout.pixelRatio)).toBe(layout.pixelRatio);
        // The root still fits the window on both axes.
        expect(layout.width * layout.scale).toBeLessThanOrEqual(380);
        expect(layout.height * layout.scale).toBeLessThanOrEqual(280);
    });

    test('a fullscreen desktop layout has no 800x600 floor to respect', () => {
        const layout = computeDesktopLayout({ width: 640, height: 480 }, 1.5, PixelScaleMode.Native, REQUESTED, { width: 2, height: 2 });
        expect(layout.width).toBe(960);
        expect(layout.height).toBe(720);
        expect(layout.pixelRatio).toBe(1);
    });
});

describe('computeDesktopLayout — Scaled mode is the old behaviour (AC-2)', () => {
    // What Application computed before the mode existed.
    const legacy = (available: { width: number; height: number; }, dpr: number, requested?: { width: number; height: number; }) => {
        const width = normalizeViewportDimension(requested ? Math.min(available.width, requested.width) : available.width, FLOOR.width);
        const height = normalizeViewportDimension(requested ? Math.min(available.height, requested.height) : available.height, FLOOR.height);
        const scale = Math.min(1, Math.min(available.width / width, available.height / height));
        return { width, height, scale, pixelRatio: scale * dpr };
    };

    test('every window and display scale matches the legacy formula', () => {
        for (const dpr of DPRS) {
            for (const available of WINDOWS) {
                for (const requested of [undefined, REQUESTED, { width: 1920, height: 1080 }]) {
                    const layout = computeDesktopLayout(available, dpr, PixelScaleMode.Scaled, requested, FLOOR);
                    const expected = legacy(available, dpr, requested);
                    expect(layout.width).toBe(expected.width);
                    expect(layout.height).toBe(expected.height);
                    expect(layout.scale).toBeCloseTo(expected.scale, 12);
                    expect(layout.pixelRatio).toBeCloseTo(expected.pixelRatio, 12);
                }
            }
        }
    });

    test('a filled window at 150% still renders 1.5 device pixels per texel', () => {
        const layout = computeDesktopLayout({ width: 1920, height: 1080 }, 1.5, PixelScaleMode.Scaled, undefined, FLOOR);
        expect(layout.width).toBe(1920);
        expect(layout.scale).toBe(1);
        expect(layout.pixelRatio).toBe(1.5);
    });

    test('a garbage device pixel ratio falls back to 1 rather than sizing to nothing', () => {
        const layout = computeDesktopLayout({ width: 1200, height: 800 }, Number.NaN, PixelScaleMode.Native, undefined, FLOOR);
        expect(layout.pixelRatio).toBe(1);
        expect(layout.width).toBe(1200);
    });
});

const { CanvasMetrics } = await import('@/gui/CanvasMetrics');

// A canvas of `logical` CSS pixels sitting inside a root the layout shrinks by
// `scale` -- Native pixel scale (2/3 at a 150% display), a sub-800x600 desktop
// window, or a touch layout.
const canvasMetrics = (logical: { width: number; height: number; }, scale: number, origin = { x: 12, y: 8 }) => {
    const rect = { left: origin.x, top: origin.y, width: logical.width * scale, height: logical.height * scale };
    const canvas = {
        getBoundingClientRect: () => rect,
        clientWidth: logical.width,
        clientHeight: logical.height,
        width: logical.width,
        height: logical.height,
    };
    const win = {
        scrollX: 0,
        scrollY: 0,
        addEventListener: () => { },
        removeEventListener: () => { },
    };
    const metrics = new CanvasMetrics(canvas as any, win as any);
    metrics.init();
    return { metrics, rect };
};

describe('CanvasMetrics — pointer mapping under a scaled root (AC-3)', () => {
    // Measured live at --force-device-scale-factor=1.5, Native mode: the canvas
    // is 2028x1010 logical pixels shown across 1352x673.33 CSS pixels, and a
    // pointer three quarters across it reports offsetX 1521 = 0.75 x 2028.
    const NATIVE_150 = { logical: { width: 2028, height: 1010 }, scale: 2 / 3 };

    test('a mouse position comes from the client rect and lands inside the viewport', () => {
        const { metrics, rect } = canvasMetrics(NATIVE_150.logical, NATIVE_150.scale);
        // Three quarters across the PAINTED box is three quarters across the
        // logical viewport, whatever the browser chooses to do with offsetX.
        const position = metrics.toCanvasPosition(rect.left + rect.width * 0.75, rect.top + rect.height * 0.5);
        expect(position.x).toBeCloseTo(1521, 6);
        expect(position.x).toBeLessThan(NATIVE_150.logical.width);
        expect(position.y).toBeCloseTo(505, 6);
    });

    test('a page coordinate is in the painted box and does need the scale', () => {
        const { metrics, rect } = canvasMetrics(NATIVE_150.logical, NATIVE_150.scale);
        const position = metrics.toCanvasPosition(rect.left + rect.width * 0.75, rect.top + rect.height * 0.5);
        expect(position.x).toBeCloseTo(NATIVE_150.logical.width * 0.75, 6);
        expect(position.y).toBeCloseTo(NATIVE_150.logical.height * 0.5, 6);
    });

    test('a page coordinate maps onto the logical viewport at every layout scale', () => {
        for (const scale of [1, 2 / 3, 0.8, 1 / 1.25, 0.5, 1.35]) {
            const logical = { width: 1600, height: 900 };
            const { metrics, rect } = canvasMetrics(logical, scale);
            for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
                const pagePoint = metrics.toCanvasPosition(rect.left + rect.width * fraction, rect.top + rect.height * fraction);
                expect(pagePoint.x).toBeCloseTo(logical.width * fraction, 6);
                expect(pagePoint.y).toBeCloseTo(logical.height * fraction, 6);
                // Inside the logical viewport, which is what the raycaster
                // normalises against.
                expect(pagePoint.x).toBeLessThanOrEqual(logical.width + 1e-9);
                expect(pagePoint.y).toBeLessThanOrEqual(logical.height + 1e-9);
            }
        }
    });

    test('a locked-pointer movement keeps the physical mouse speed (AC-6)', () => {
        // Regression: in lock mode the cursor position accumulates movementX/Y,
        // which are CSS pixels, while the position itself is in logical pixels.
        // Under Native at a 150% display the canvas is 1778 logical px shown
        // across 1185 CSS px, so the raw delta ran the cursor at 2/3 of the
        // mouse -- measured live, movementX 300 moved the cursor 300 logical px,
        // which is 200 px on screen instead of 300.
        const { metrics } = canvasMetrics({ width: 1778, height: 908 }, 2 / 3);
        const delta = metrics.toCanvasDelta(300, 150);
        expect(delta.x).toBeCloseTo(450, 6);
        expect(delta.y).toBeCloseTo(225, 6);
        // On screen that is exactly the distance the mouse travelled.
        expect(delta.x * (2 / 3)).toBeCloseTo(300, 6);
    });

    test('a delta and a position use the same scale, so the cursor tracks its own hit test', () => {
        for (const scale of [1, 2 / 3, 0.8, 0.5, 1.35]) {
            const logical = { width: 1600, height: 900 };
            const { metrics, rect } = canvasMetrics(logical, scale);
            const start = metrics.toCanvasPosition(rect.left, rect.top);
            const moved = metrics.toCanvasDelta(rect.width, rect.height);
            const end = metrics.toCanvasPosition(rect.left + rect.width, rect.top + rect.height);
            expect(start.x + moved.x).toBeCloseTo(end.x, 6);
            expect(start.y + moved.y).toBeCloseTo(end.y, 6);
        }
    });
});

// Task yr-zoom-regress. Ctrl+wheel is the knob the player sizes the HUD with.
// Under Native the browser's own page zoom cannot move the layout at all -- the
// logical viewport is the window in DEVICE pixels, and page zoom scales
// devicePixelRatio and the CSS window size by reciprocal factors (measured at a
// 150% display: zoom 1.25 took dpr 1.5 -> 1.875 and innerWidth 1186 -> 949, the
// product unchanged) -- so the app owns the gesture and scales the viewport.
describe('UI scale steps (AC-4)', () => {
    test('the steps are ordered, contain 1, and 1 is the default', () => {
        expect(UI_SCALE_STEPS).toContain(DEFAULT_UI_SCALE);
        expect(DEFAULT_UI_SCALE).toBe(1);
        for (let i = 1; i < UI_SCALE_STEPS.length; i++) {
            expect(UI_SCALE_STEPS[i]).toBeGreaterThan(UI_SCALE_STEPS[i - 1]);
        }
    });

    test('a wheel notch walks one step and saturates instead of wrapping', () => {
        expect(stepUiScale(1, 1)).toBe(1.1);
        expect(stepUiScale(1, -1)).toBe(0.9);
        expect(stepUiScale(1.25, 1)).toBe(1.5);
        const last = UI_SCALE_STEPS[UI_SCALE_STEPS.length - 1];
        expect(stepUiScale(last, 1)).toBe(last);
        expect(stepUiScale(UI_SCALE_STEPS[0], -1)).toBe(UI_SCALE_STEPS[0]);
        // Walking the whole list up and back down is the identity.
        let value = UI_SCALE_STEPS[0];
        for (let i = 0; i < UI_SCALE_STEPS.length; i++) value = stepUiScale(value, 1);
        expect(value).toBe(last);
        for (let i = 0; i < UI_SCALE_STEPS.length; i++) value = stepUiScale(value, -1);
        expect(value).toBe(UI_SCALE_STEPS[0]);
    });

    test('a stored value is snapped to a step, and garbage falls back to 1', () => {
        expect(normalizeUiScale(1.26)).toBe(1.25);
        expect(normalizeUiScale(0.98)).toBe(1);
        expect(normalizeUiScale(99)).toBe(UI_SCALE_STEPS[UI_SCALE_STEPS.length - 1]);
        for (const bad of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
            expect(normalizeUiScale(bad as number)).toBe(DEFAULT_UI_SCALE);
        }
    });
});

describe('computeDesktopLayout — the UI scale is the HUD knob (AC-5)', () => {
    test('the default scale is the identity: the ratio is still exactly 1', () => {
        for (const dpr of DPRS) {
            for (const available of WINDOWS) {
                const withDefault = computeDesktopLayout(available, dpr, PixelScaleMode.Native, REQUESTED, FLOOR, DEFAULT_UI_SCALE);
                const omitted = computeDesktopLayout(available, dpr, PixelScaleMode.Native, REQUESTED, FLOOR);
                expect(withDefault).toEqual(omitted);
                expect(withDefault.pixelRatio).toBe(1);
            }
        }
    });

    test('the scale becomes the pixel ratio and the root still fits the window', () => {
        for (const dpr of DPRS) {
            for (const available of WINDOWS) {
                for (const ui of UI_SCALE_STEPS) {
                    const layout = computeDesktopLayout(available, dpr, PixelScaleMode.Native, REQUESTED, FLOOR, ui);
                    // Below the floor the layout downscales further and the ratio
                    // drops with it (SPEC-PX-3/11); above it the ratio IS the scale.
                    const floored = layout.width === FLOOR.width || layout.height === FLOOR.height;
                    if (!floored) {
                        expect(layout.pixelRatio).toBe(ui);
                    }
                    else {
                        expect(layout.pixelRatio).toBeLessThanOrEqual(ui + 1e-9);
                    }
                    // The painted root never overflows the window -- an overflow
                    // is what the flex centring on <body> clips off the top.
                    expect(layout.width * layout.scale).toBeLessThanOrEqual(available.width + 1e-9);
                    expect(layout.height * layout.scale).toBeLessThanOrEqual(available.height + 1e-9);
                }
            }
        }
    });

    test('the backing store still equals the device size the canvas occupies (SPEC-PX-1)', () => {
        for (const dpr of DPRS) {
            for (const available of WINDOWS) {
                for (const ui of UI_SCALE_STEPS) {
                    const layout = computeDesktopLayout(available, dpr, PixelScaleMode.Native, REQUESTED, FLOOR, ui);
                    const size = computeCanvasSize(layout.width, layout.height, layout.pixelRatio);
                    expect(size.cssWidth * layout.pixelRatio).toBeCloseTo(size.deviceWidth, 6);
                    expect(size.cssHeight * layout.pixelRatio).toBeCloseTo(size.deviceHeight, 6);
                    // And the box, once the root's transform has shrunk it, is
                    // that same number of device pixels on screen.
                    expect(size.cssWidth * layout.scale * dpr).toBeCloseTo(size.deviceWidth, 6);
                    expect(size.cssHeight * layout.scale * dpr).toBeCloseTo(size.deviceHeight, 6);
                }
            }
        }
    });

    test('a larger scale trades battlefield for HUD, monotonically', () => {
        const available = { width: 1186, height: 606 };
        let previous = Number.POSITIVE_INFINITY;
        for (const ui of UI_SCALE_STEPS) {
            const layout = computeDesktopLayout(available, 1.5, PixelScaleMode.Native, REQUESTED, { width: 2, height: 2 }, ui);
            expect(layout.width).toBeLessThanOrEqual(previous);
            previous = layout.width;
        }
        // The measured case: a 1186x606 CSS window at a 150% display is 1778x908
        // device pixels, and at a 125% HUD scale that is 1422 logical px across.
        expect(computeDesktopLayout(available, 1.5, PixelScaleMode.Native, REQUESTED, { width: 2, height: 2 }, 1).width).toBe(1778);
        expect(computeDesktopLayout(available, 1.5, PixelScaleMode.Native, REQUESTED, { width: 2, height: 2 }, 1.25).width).toBe(1422);
    });

    test('Scaled ignores it: there the browser page zoom is still the knob', () => {
        for (const available of WINDOWS) {
            const plain = computeDesktopLayout(available, 1.5, PixelScaleMode.Scaled, REQUESTED, FLOOR);
            for (const ui of UI_SCALE_STEPS) {
                expect(computeDesktopLayout(available, 1.5, PixelScaleMode.Scaled, REQUESTED, FLOOR, ui)).toEqual(plain);
            }
        }
    });

    test('a garbage scale falls back to the identity rather than sizing to nothing', () => {
        const good = computeDesktopLayout({ width: 1200, height: 800 }, 1.5, PixelScaleMode.Native, undefined, FLOOR, 1);
        for (const bad of [Number.NaN, 0, -2]) {
            expect(computeDesktopLayout({ width: 1200, height: 800 }, 1.5, PixelScaleMode.Native, undefined, FLOOR, bad as number)).toEqual(good);
        }
    });
});

// Task yr-minor-render-remainder, SPEC-PX-23: the Options "Native (W x H)" label shows the
// logical layout the game renders, not the raw device size of the window.
describe('Native resolution label (AC-9, AC-10)', () => {
    const SCREEN = { width: 1186, height: 606 };
    // The label before SPEC-PX-23: the window in device pixels, no even rounding, no UI scale.
    const oldLabel = (screen: { width: number; height: number }, dpr: number) => ({
        width: Math.floor(screen.width * dpr),
        height: Math.floor(screen.height * dpr),
    });

    test('AC-9: the label size is the width and height computeDesktopLayout returns', async () => {
        const { nativeLabelSize } = await import('@/gui/screen/options/component/Resolution');
        const layout = computeDesktopLayout(SCREEN, 1.5, PixelScaleMode.Native, undefined, { width: 800, height: 600 }, 1);
        expect(nativeLabelSize(SCREEN, 1.5, 1)).toEqual({ width: layout.width, height: layout.height });
        expect(nativeLabelSize(SCREEN, 1.5, 1)).toEqual({ width: 1778, height: 908 });
        // The old formula read 1779 x 909 here: odd, so never a size the layout renders.
        expect(oldLabel(SCREEN, 1.5)).toEqual({ width: 1779, height: 909 });
    });

    test('AC-10: a UI scale other than 1 changes the label with the layout', async () => {
        const { nativeLabelSize } = await import('@/gui/screen/options/component/Resolution');
        expect(nativeLabelSize(SCREEN, 1.5, 1.25).width).toBe(1422);
        expect(nativeLabelSize(SCREEN, 1.5, 1.25).width).not.toBe(oldLabel(SCREEN, 1.5).width);
    });

    test('at scale 1 and an even device size the label equals the device size', async () => {
        const { nativeLabelSize } = await import('@/gui/screen/options/component/Resolution');
        expect(nativeLabelSize({ width: 1920, height: 1080 }, 1, 1)).toEqual({ width: 1920, height: 1080 });
    });
});

import { GraphicsOptions } from '@/gui/screen/options/GraphicsOptions';
import { CameraZoom } from '@/engine/renderable/CameraZoom';
import { Renderer } from '@/engine/gfx/Renderer';
import { BoxedVar } from '@/util/BoxedVar';
import { capture, apply } from '@/gui/save/uiState';

describe('ui-comfort-scale', () => {
    const screen = { width: 2560, height: 1440 };
    const layout = (g: GraphicsOptions, map = true, size = screen, dpr = 1) => {
        const sizes = g.sizes(false, map);
        return computeDesktopLayout(size, dpr, g.pixelScale.value, undefined, FLOOR, sizes.hudScale, sizes.fillMenu);
    };
    const camera = (g: GraphicsOptions) => {
        const view = layout(g);
        const z = new CameraZoom(new BoxedVar(false));
        z.setMinZoom(0.2, mapZoomFactor({ ...g.sizes(false, true), hudScale: view.hudScale }));
        return z;
    };
    test('AC-1 classic sizes', () => {
        const g = new GraphicsOptions();
        g.useClassicSizes();
        for (const map of [true, false]) {
            expect(layout(g, map)).toMatchObject({ ...screen, scale: 1, pixelRatio: 1 });
        }
        expect(camera(g).getZoom()).toBe(1);
    });
    test('AC-2 HUD leaves device texels alone, including Auto and capped scales', () => {
        const g = new GraphicsOptions();
        const old = Renderer.activePixelRatio;
        try {
            for (const hud of [1, 2, -1, 3]) {
                g.uiScale.value = hud;
                const ratio = Renderer.activePixelRatio = layout(g).pixelRatio;
                expect(camera(g).getZoom() * ratio).toBeCloseTo(1);
            }
        } finally { Renderer.activePixelRatio = old; }
    });
    test('AC-3 map size preserves sidebar pixels in either pixel mode', () => {
        const g = new GraphicsOptions();
        g.uiScale.value = 2;
        const renderer = new Renderer(1, 1);
        const old = Renderer.activePixelRatio, exact = Renderer.exactZoom;
        try {
            for (const mode of [PixelScaleMode.Native, PixelScaleMode.Scaled]) {
                g.pixelScale.value = mode;
                g.mapScale.value = 1;
                const before = layout(g);
                renderer.setPixelRatio(before.pixelRatio, mode === PixelScaleMode.Scaled);
                const zoom = camera(g).getZoom();
                g.mapScale.value = 2;
                expect(layout(g)).toEqual(before);
                expect(camera(g).getZoom()).toBeCloseTo(zoom * 2);
            }
        } finally { renderer.setPixelRatio(old, exact); }
    });
    test('AC-4 old HUD scale migrates to map', () => {
        const read = (data: string) => {
            const g = new GraphicsOptions().unserialize(data);
            return [g.mapScale.value, g.fillMenu.value];
        };
        const { Native, Scaled } = PixelScaleMode;
        expect(read(`1,1,,60,1,${Native},1.75`)).toEqual([1.75, true]);
        expect(read(`1,1,,60,1,${Native},1`)).toEqual([1, false]);
        expect(read(`1,1,,60,1,${Native},0.8`)).toEqual([0.8, false]);
        // Scaled never applied the old scale, so nothing on screen may move.
        expect(read(`1,1,,60,1,${Scaled},1.75`)).toEqual([1, false]);
    });
    test('AC-2 a zoomed map keeps its size at every HUD scale', () => {
        const before = Renderer.activePixelRatio;
        try {
            for (const zoom of [0.7, 0.9, 1.1, 1.3]) {
                const drawn = UI_SCALE_STEPS.map(hudScale => {
                    Renderer.activePixelRatio = hudScale;
                    const z = new CameraZoom(new BoxedVar(false));
                    z.setMinZoom(0.2, mapZoomFactor({ mapScale: 1, hudScale }));
                    z.setZoom(zoom);
                    return Math.round(z.getZoom() * hudScale * 1e6) / 1e6;
                });
                expect(new Set(drawn).size).toBe(1);
            }
        } finally {
            Renderer.activePixelRatio = before;
        }
    });
    test('AC-1 a wheel notch still steps from the drawn zoom', () => {
        const z = new CameraZoom(new BoxedVar(false));
        z.setMinZoom(0.2);
        const walk = [1, 1].map(() => { z.applyStep(0.1); return Math.round(z.getZoom() * 15); });
        expect(walk).toEqual([17, 19]);
    });
    test('AC-8 a whole menu scale stays whole on a 120% display', () => {
        const v = computeDesktopLayout({ width: 1600, height: 1000 }, 1.2000000476837158, PixelScaleMode.Native, undefined, FLOOR, 1, true);
        expect(v.pixelRatio).toBe(2);
    });
    test('AC-2 a map smaller than the window keeps its device size', () => {
        const world = (width: number, height: number, hudScale: number) => {
            const v = worldViewportSize({ width, height, hudScale, mapScale: 1 }, { width: 168, height: 32 }, { width: 1200, height: 900 });
            return [v.width * hudScale, v.height * hudScale];
        };
        expect(world(3840, 2160, 1)).toEqual([1200, 900]);
        expect(world(1920, 1080, 2)).toEqual([1200, 900]);
    });
    test('AC-5 Auto uses device height', () => {
        for (const ratio of [1.5, 2, 3]) {
            expect(computeDesktopLayout({ width: 1280, height: 720 }, ratio, PixelScaleMode.Native, undefined, FLOOR, -1).pixelRatio).toBe(ratio);
        }
    });
    test('AC-6 cap also applies in fullscreen', () => {
        for (const width of [720, 1000, 1920]) {
            const v = computeDesktopLayout({ width, height: 1080 }, 1, PixelScaleMode.Native, undefined, { width: 2, height: 2 }, 3);
            expect(v.hudScale).toBe(Math.max(1, Math.min(width / 800, 1.8)));
            expect(v.height).toBeGreaterThanOrEqual(600);
        }
    });
    test('AC-7 menu touches opposite edges with uniform CSS scale', () => {
        const g = new GraphicsOptions();
        g.fillMenu.value = true;
        g.pixelScale.value = PixelScaleMode.Scaled;
        for (const size of [screen, { width: 900, height: 1200 }]) {
            const view = layout(g, false, size, 1.25);
            expect(view.scale).toBeCloseTo(Math.min(size.width / 800, size.height / 600));
            expect(view.width * view.scale).toBeLessThanOrEqual(size.width);
            expect(view.height * view.scale).toBeLessThanOrEqual(size.height);
        }
    });
    test('AC-8 menu rounds backing ratio up even on 4K', () => {
        const g = new GraphicsOptions();
        g.fillMenu.value = true;
        const v = layout(g, false, { width: 1920, height: 1080 }, 2);
        const renderer = new Renderer(v.width, v.height);
        const old = Renderer.activePixelRatio;
        try {
            renderer.setPixelRatio(v.pixelRatio, false, v.fillMenu);
            expect(Renderer.activePixelRatio).toBe(4);
        } finally { renderer.setPixelRatio(old); }
    });
    test('AC-13 save carries player zoom across HUD changes', () => {
        const g = new GraphicsOptions();
        g.useClassicSizes();
        const original = camera(g);
        original.setZoom(1.2);
        const sidebar = { activeTabId: 0 } as any;
        const saved = capture({ elapsed: () => 0 }, () => ({ x: 0, y: 0 }), original, sidebar, { isInputLocked: () => false }, 6);
        g.uiScale.value = 2;
        const z = camera(g);
        apply(saved, { cameraZoom: z, cameraPan: { setPan() {} } }, sidebar, { setInputLocked() {} }, {}, {} as any);
        expect(z.getZoom()).toBeCloseTo(0.6);
        z.applyStep(0.1);
        expect(z.getRequestedZoom()).toBeCloseTo(1.3);
        z.reset();
        z.setMinZoom(0.2);
        expect(z.getZoom()).toBeCloseTo(0.5, 1);
        z.setMinZoom(1.0005, 1);
        expect(z.getZoom()).toBe(1);
    });
    const sizes = (g: GraphicsOptions) => [g.uiScale.value, g.mapScale.value, g.fillMenu.value];
    test('AC-17 new profiles retain default sizes on reload', () => {
        const g = new GraphicsOptions();
        expect(sizes(g)).toEqual([-1, 1, true]);
        expect(sizes(new GraphicsOptions().unserialize(g.serialize()))).toEqual([-1, 1, true]);
    });
    test('AC-18 missing or empty HUD fields restore classic sizes', () => {
        for (const data of ['1,1', '1,1,,60', '1,1,,60,1,0', '1,1,,60,1,0,']) {
            const g = new GraphicsOptions();
            g.uiScale.value = 2;
            expect(sizes(g.unserialize(data))).toEqual([1, 1, false]);
        }
    });
    test('AC-19 explicit sizes survive loading', () => {
        expect(sizes(new GraphicsOptions().unserialize('1,1,,60,1,0,1,1,0'))).toEqual([1, 1, false]);
        expect(sizes(new GraphicsOptions().unserialize('1,1,,60,1,0,2,1.5,1'))).toEqual([2, 1.5, true]);
    });
    test('AC-20 small windows fit the entire menu and keep the HUD at 100%', () => {
        const g = new GraphicsOptions();
        for (const [width, height] of [[640, 480], [800, 600], [1024, 600]]) {
            const menu = layout(g, false, { width, height });
            expect(menu.width).toBeGreaterThanOrEqual(800);
            expect(menu.height).toBeGreaterThanOrEqual(600);
            expect(menu.scale).toBeCloseTo(Math.min(width / 800, height / 600));
            expect(menu.width * menu.scale).toBeLessThanOrEqual(width);
            expect(menu.height * menu.scale).toBeLessThanOrEqual(height);
            expect(layout(g, true, { width, height }).hudScale).toBe(1);
        }
    });
    const custom = () => new GraphicsOptions().unserialize('1,1,,60,1,0,-1,1.5,1');
    test('AC-14 sizes survive reload and old readers default Auto to one', () => {
        const stored = custom().serialize();
        expect(normalizeUiScale(Number(stored.split(',')[6]))).toBe(1);
        const g = new GraphicsOptions().unserialize(stored);
        expect([g.uiScale.value, g.mapScale.value, g.fillMenu.value]).toEqual([-1, 1.5, true]);
    });
    test('AC-15 reset restores all sizes', () => {
        const g = custom();
        g.uiScale.value = 2;
        g.fillMenu.value = false;
        g.resetSizes();
        expect([g.uiScale.value, g.mapScale.value, g.fillMenu.value]).toEqual([-1, 1, true]);
    });
    test('AC-16 touch ignores all sizes', () => {
        for (const map of [true, false]) {
            expect(custom().sizes(true, map)).toEqual({ hudScale: 1, mapScale: 1, fillMenu: false });
        }
    });
});
