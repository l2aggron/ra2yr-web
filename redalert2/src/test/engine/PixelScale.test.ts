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
