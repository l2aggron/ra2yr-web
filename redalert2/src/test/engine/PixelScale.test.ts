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

const { computeDesktopLayout, PixelScaleMode, normalizeViewportDimension } = await import('@/gui/Viewport');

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

    test('a mouse offset is already logical and must pass through untouched', () => {
        const { metrics } = canvasMetrics(NATIVE_150.logical, NATIVE_150.scale);
        expect(metrics.toCanvasOffset(1521, 505)).toEqual({ x: 1521, y: 505 });
        // The old behaviour multiplied by the layout scale and landed 2281 px
        // across a 2028-wide viewport, so every click missed.
        expect(metrics.toCanvasOffset(1521, 505).x).toBeLessThan(NATIVE_150.logical.width);
    });

    test('a page coordinate is in the painted box and does need the scale', () => {
        const { metrics, rect } = canvasMetrics(NATIVE_150.logical, NATIVE_150.scale);
        const position = metrics.toCanvasPosition(rect.left + rect.width * 0.75, rect.top + rect.height * 0.5);
        expect(position.x).toBeCloseTo(NATIVE_150.logical.width * 0.75, 6);
        expect(position.y).toBeCloseTo(NATIVE_150.logical.height * 0.5, 6);
    });

    test('both paths agree on the same point, at every layout scale', () => {
        for (const scale of [1, 2 / 3, 0.8, 1 / 1.25, 0.5, 1.35]) {
            const logical = { width: 1600, height: 900 };
            const { metrics, rect } = canvasMetrics(logical, scale);
            for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
                const offsetPoint = metrics.toCanvasOffset(logical.width * fraction, logical.height * fraction);
                const pagePoint = metrics.toCanvasPosition(rect.left + rect.width * fraction, rect.top + rect.height * fraction);
                expect(pagePoint.x).toBeCloseTo(offsetPoint.x, 6);
                expect(pagePoint.y).toBeCloseTo(offsetPoint.y, 6);
                // And the result is inside the logical viewport, which is what
                // the raycaster normalises against.
                expect(offsetPoint.x).toBeLessThanOrEqual(logical.width);
                expect(offsetPoint.y).toBeLessThanOrEqual(logical.height);
            }
        }
    });
});
