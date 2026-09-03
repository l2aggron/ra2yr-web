import { describe, expect, test } from 'bun:test';

const { snapViewportToDevicePixels, computeSceneViewport } = await import('@/engine/gfx/Renderer');
const { zoomOnDeviceGrid } = await import('@/engine/renderable/CameraZoom');

// Task yr-desktop-scroll-artifacts, round 2: coloured pixel dots in a line
// across the unexplored (fully shrouded) area.
//
// The shroud covers the ground with one diamond per tile, each ending exactly
// where its neighbours begin. Two things break that, and both were measured
// live against a fully covered map (every pixel inside the world viewport must
// be black, so any non-black pixel is terrain showing through):
//
//  1. The world-scene viewport is rendered into round(logical x ratio) device
//     pixels while its camera frustum describes the unrounded logical size, so
//     the world is scaled by up to half a pixel across the viewport. At
//     pixel ratios 1.2 / 1.3 / 1.35 / 1.65 and zoom 1 that produced a single
//     row holding 90-189 terrain-coloured pixels; snapping the viewport took
//     every one of them to 0.
//  2. A fractional `zoom x pixelRatio` puts neighbouring tiles at different
//     sub-pixel phases. At ratio 1.1 zoom 0.9 that left 88 pixels per frame and
//     at ratio 1.6 zoom 0.9 tens of thousands; quantising the zoom took both
//     to 0.
//
// The display scales Windows and macOS hand out, plus the products of a browser
// zoom level with one of them (1.5 x 1.1 = 1.65).
// 1.2000000476837158 is what Chromium reports for a 120% display scale: the
// ratio reaching the renderer is not exact, and zoom 1 must survive that.
const RATIOS = [1, 1.1, 1.2, 1.2000000476837158, 1.25, 1.3, 1.35, 1.4, 1.5, 1.6, 1.65, 1.75, 2, 2.5, 3];

describe('snapViewportToDevicePixels', () => {
    test('the snapped viewport is a whole number of device pixels at every ratio', () => {
        for (const ratio of RATIOS) {
            for (const width of [1184, 1182, 1024, 886, 800, 642]) {
                for (const height of [642, 606, 526, 480]) {
                    const snapped = snapViewportToDevicePixels(width, height, ratio);
                    expect(snapped.width * ratio).toBeCloseTo(Math.round(snapped.width * ratio), 9);
                    expect(snapped.height * ratio).toBeCloseTo(Math.round(snapped.height * ratio), 9);
                }
            }
        }
    });

    test('it moves the viewport by under one device pixel', () => {
        for (const ratio of RATIOS) {
            for (const width of [1184, 1182, 1024, 886, 800]) {
                const snapped = snapViewportToDevicePixels(width, 642, ratio);
                expect(Math.abs(snapped.width - width) * ratio).toBeLessThanOrEqual(0.5 + 1e-9);
                expect(Math.abs(snapped.height - 642) * ratio).toBeLessThanOrEqual(0.5 + 1e-9);
            }
        }
    });

    test('a viewport that was already device-integral is left alone', () => {
        // 1184 x 642 at 150% scaling: 1776 x 963, the configuration where the
        // stripe never reproduced.
        const snapped = snapViewportToDevicePixels(1184, 642, 1.5);
        expect(snapped.width).toBe(1184);
        expect(snapped.height).toBe(642);
    });

    test('the case that scaled the world by half a pixel', () => {
        // 642 logical rows at ratio 1.2 is 770.4 device rows; the renderer drew
        // 770 of them while the camera still described 642 logical, i.e. the
        // world compressed by 770/770.4 down the screen.
        expect(642 * 1.2).toBeCloseTo(770.4, 9);
        const snapped = snapViewportToDevicePixels(1184, 642, 1.2);
        expect(snapped.height * 1.2).toBeCloseTo(770, 9);
        expect(snapped.width * 1.2).toBeCloseTo(1421, 9);
    });

    test('a garbage ratio leaves the viewport untouched rather than producing NaN', () => {
        expect(snapViewportToDevicePixels(1184, 642, 0)).toEqual({ width: 1184, height: 642 });
        expect(snapViewportToDevicePixels(1184, 642, Number.NaN)).toEqual({ width: 1184, height: 642 });
    });
});

describe('computeSceneViewport', () => {
    test('the rect is whole device pixels and stays inside the backing store', () => {
        for (const ratio of RATIOS) {
            for (const height of [674, 606, 526]) {
                const canvasHeight = Math.floor(height * ratio);
                const snapped = snapViewportToDevicePixels(1184, height - 32, ratio);
                const rect = computeSceneViewport({ x: 0, y: 0, width: snapped.width, height: snapped.height }, ratio, canvasHeight);
                for (const value of [rect.x, rect.y, rect.width, rect.height]) {
                    expect(Number.isInteger(value)).toBe(true);
                }
                expect(rect.y).toBeGreaterThanOrEqual(0);
                expect(rect.y + rect.height).toBeLessThanOrEqual(canvasHeight);
            }
        }
    });

    test('the world viewport keeps the placement it had at an exact ratio', () => {
        // 1352 x 674 logical at 150%: a 1184 x 642 world view above a 32px bar,
        // in a 2028 x 1011 backing store.
        const rect = computeSceneViewport({ x: 0, y: 0, width: 1184, height: 642 }, 1.5, 1011);
        expect(rect).toEqual({ x: 0, y: 48, width: 1776, height: 963 });
    });

    test('a scene taller than the backing store is clipped, not pushed off it', () => {
        // The UI scene spans the full logical viewport, whose device height
        // (674 x 1.2 = 808.8) rounds above the floored backing store.
        const rect = computeSceneViewport({ x: 0, y: 0, width: 1352, height: 674 }, 1.2, 808);
        expect(rect.y).toBe(0);
        expect(rect.height).toBe(808);
    });
});

describe('zoomOnDeviceGrid', () => {
    test('zoom 1 is untouched at every display scale', () => {
        for (const ratio of RATIOS) {
            // Including with minZoom at 1, where an inexact ratio used to round
            // a hair below the bound and get pushed a whole grid step up.
            expect(zoomOnDeviceGrid(1, ratio, 1, 2)).toBe(1);
            expect(zoomOnDeviceGrid(1, ratio, 0.5, 2)).toBe(1);
        }
    });

    test('a tile lands on whole device pixels after quantising', () => {
        for (const ratio of RATIOS) {
            for (const zoom of [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.5, 1.9]) {
                const snapped = zoomOnDeviceGrid(zoom, ratio, 0.1, 2);
                // A tile is 60 logical pixels wide; its 30-pixel height then
                // lands on a whole or a half device pixel, and two isometric
                // rows of half pixels still add up to a whole one. The
                // tolerance is what an inexact reported ratio leaves behind
                // (1.2000000476837158 x 60 is 72.0000029), not slack in the
                // quantiser: a millionth of a pixel is not a seam.
                const tileWidth = snapped * ratio * 60;
                expect(Math.abs(tileWidth - Math.round(tileWidth))).toBeLessThan(1e-4);
            }
        }
    });

    test('the configurations that showed dots become device-integral', () => {
        // ratio 1.1 zoom 0.9: a tile was 59.4 device pixels wide.
        expect(0.9 * 1.1 * 60).toBeCloseTo(59.4, 9);
        expect(zoomOnDeviceGrid(0.9, 1.1, 0.1, 2) * 1.1 * 60).toBeCloseTo(59, 9);
        // ratio 1.6 zoom 0.9: 86.4 device pixels.
        expect(0.9 * 1.6 * 60).toBeCloseTo(86.4, 9);
        expect(zoomOnDeviceGrid(0.9, 1.6, 0.1, 2) * 1.6 * 60).toBeCloseTo(86, 9);
    });

    test('quantising never crosses the bound the zoom was clamped to', () => {
        // Below minZoom the camera shows past the map edge, so rounding down
        // out of range has to step back up.
        for (const ratio of RATIOS) {
            for (const min of [0.83, 0.9, 0.94, 0.97]) {
                const snapped = zoomOnDeviceGrid(min - 0.5, ratio, min, 2);
                expect(snapped).toBeGreaterThanOrEqual(min);
            }
            expect(zoomOnDeviceGrid(5, ratio, 0.1, 2)).toBeLessThanOrEqual(2);
        }
    });

    test('it moves the zoom by less than one grid step', () => {
        for (const ratio of RATIOS) {
            for (const zoom of [0.75, 0.9, 1.1, 1.3, 1.7]) {
                expect(Math.abs(zoomOnDeviceGrid(zoom, ratio, 0.1, 2) - zoom)).toBeLessThan(1 / (60 * ratio) + 1e-9);
            }
        }
    });

    test('a garbage ratio leaves the clamped zoom alone', () => {
        expect(zoomOnDeviceGrid(1.3, 0, 0.1, 2)).toBe(1.3);
        expect(zoomOnDeviceGrid(1.3, Number.NaN, 0.1, 2)).toBe(1.3);
        expect(zoomOnDeviceGrid(9, Number.NaN, 0.1, 2)).toBe(2);
    });
});
