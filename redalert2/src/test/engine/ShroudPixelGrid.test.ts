import { describe, expect, test } from 'bun:test';

const { snapViewportToDevicePixels, computeSceneViewport } = await import('@/engine/gfx/Renderer');
const { zoomOnDeviceGrid } = await import('@/engine/renderable/CameraZoom');
const { Coords } = await import('@/game/Coords');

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
// Round 3 (see "the ground lattice" below): the quantiser used the tile's 60
// logical pixels of width, which is four times coarser than the lattice the
// quads are actually placed on, so it certified configurations that were still
// off the grid -- and, now that the viewport snap had made the scale exact, put
// them on exact quarter and half pixels, which is the worst case for a
// rasteriser's fill rule. At a 125% display scale that turned a clean frame
// into 294 leaking pixels.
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

// The isometric lattice every ground quad is placed on. One tile step moves a
// quad 30 logical pixels across and ISO_TILE_SIZE / 2 = 15 down; one elevation
// level moves it 15 up. 15 is therefore the finest placement quantum, and the
// one that has to be a whole number of device pixels.
const LATTICE_STEP = 15;

describe('zoomOnDeviceGrid', () => {
    test('the isometric lattice step is whole device pixels after quantising', () => {
        for (const ratio of RATIOS) {
            for (const zoom of [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.5, 1.9]) {
                const snapped = zoomOnDeviceGrid(zoom, ratio, 0.1, 2);
                // The tolerance is what an inexact reported ratio leaves behind
                // (1.2000000476837158 x 15 is 18.0000007), not slack in the
                // quantiser: a millionth of a pixel is not a seam.
                const step = snapped * ratio * LATTICE_STEP;
                expect(Math.abs(step - Math.round(step))).toBeLessThan(1e-4);
            }
        }
    });

    test('round 2 quantised on the tile width, which is four times too coarse', () => {
        // 125% display scaling, zoom 1: 60 x 1.25 = 75 whole device pixels, so
        // the tile-width grid declared it clean, while the lattice step it is
        // actually drawn on was 18.75 -- neighbouring quads a quarter of a pixel
        // apart. Measured live at that scale: 294 leaking pixels in three rows
        // on a fully covered map, and 307 pixels on 6 rows re-rasterising under
        // a one-device-pixel pan. Both are 0 on the 19-pixel step below.
        expect(1 * 1.25 * 60).toBe(75);
        expect(1 * 1.25 * LATTICE_STEP).toBe(18.75);
        expect(zoomOnDeviceGrid(1, 1.25, 1, 2) * 1.25 * LATTICE_STEP).toBeCloseTo(19, 9);
        // 150%: the leak stayed 0 but the terrain re-rasterised (610 pixels on
        // 11 rows), because 22.5 is half a pixel off the grid.
        expect(1 * 1.5 * 60).toBe(90);
        expect(1 * 1.5 * LATTICE_STEP).toBe(22.5);
        expect(zoomOnDeviceGrid(1, 1.5, 1, 2) * 1.5 * LATTICE_STEP).toBeCloseTo(23, 9);
    });

    test('zoom 1 is untouched wherever the lattice already fits the ratio', () => {
        // Every ratio that is a multiple of 1/15 -- 100%, 120%, 140%, 200%, and
        // 120% as Chromium actually reports it.
        for (const ratio of [1, 1.2, 1.2000000476837158, 1.4, 1.6, 2, 3]) {
            expect(zoomOnDeviceGrid(1, ratio, 1, 2)).toBe(1);
            // Including with minZoom at 1, where an inexact ratio used to round
            // a hair below the bound and get pushed a whole grid step up.
            expect(zoomOnDeviceGrid(1, ratio, 0.5, 2)).toBe(1);
        }
    });

    test('where it cannot, zoom 1 moves by under one grid step', () => {
        for (const ratio of RATIOS) {
            const snapped = zoomOnDeviceGrid(1, ratio, 0.5, 2);
            expect(Math.abs(snapped - 1)).toBeLessThan(1 / (LATTICE_STEP * ratio) + 1e-9);
            // Never below the bound: minZoom 1 is what a map exactly the size of
            // the viewport hands in, and dropping under it shows past the map
            // edge.
            expect(zoomOnDeviceGrid(1, ratio, 1, 2)).toBeGreaterThanOrEqual(1);
        }
    });

    test('the configurations that showed dots become device-integral', () => {
        // ratio 1.1 zoom 0.9: the lattice step was 14.85 device pixels.
        expect(0.9 * 1.1 * LATTICE_STEP).toBeCloseTo(14.85, 9);
        expect(zoomOnDeviceGrid(0.9, 1.1, 0.1, 2) * 1.1 * LATTICE_STEP).toBeCloseTo(15, 9);
        // ratio 1.6 zoom 0.9: 21.6 device pixels.
        expect(0.9 * 1.6 * LATTICE_STEP).toBeCloseTo(21.6, 9);
        expect(zoomOnDeviceGrid(0.9, 1.6, 0.1, 2) * 1.6 * LATTICE_STEP).toBeCloseTo(22, 9);
    });

    test('quantising is idempotent, so re-snapping on a ratio change cannot ratchet', () => {
        // CameraZoom.refresh re-snaps the current zoom whenever the viewport --
        // and with it the pixel ratio -- changes. Feeding an already-snapped
        // value back in has to be a fixed point, or every resize would drift.
        for (const ratio of RATIOS) {
            for (const zoom of [0.7, 0.9, 1, 1.15, 1.6]) {
                const once = zoomOnDeviceGrid(zoom, ratio, 0.1, 2);
                expect(zoomOnDeviceGrid(once, ratio, 0.1, 2)).toBe(once);
            }
        }
    });

    test('a zoom snapped at one ratio comes back to itself at the ratio it started from', () => {
        // Moving the window between a 125% and a 120% display and back.
        const at125 = zoomOnDeviceGrid(1, 1.25, 0.1, 2);
        const at120 = zoomOnDeviceGrid(at125, 1.2, 0.1, 2);
        expect(at120).toBe(1);
        expect(zoomOnDeviceGrid(at120, 1.25, 0.1, 2)).toBe(at125);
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
                expect(Math.abs(zoomOnDeviceGrid(zoom, ratio, 0.1, 2) - zoom)).toBeLessThan(1 / (LATTICE_STEP * ratio) + 1e-9);
            }
        }
    });

    test('a garbage ratio leaves the clamped zoom alone', () => {
        expect(zoomOnDeviceGrid(1.3, 0, 0.1, 2)).toBe(1.3);
        expect(zoomOnDeviceGrid(1.3, Number.NaN, 0.1, 2)).toBe(1.3);
        expect(zoomOnDeviceGrid(9, Number.NaN, 0.1, 2)).toBe(2);
    });
});

// The lattice is what the ground layer is drawn on, so the placement rule has to
// hold for the geometry as it is actually built, not just for the number 15.
// Every quad in the terrain layer (MapTileLayer), the shroud cover and the
// shroud edge frames (MapShroudLayer) is positioned by Coords.tile3dToWorld, and
// the orthographic camera turns a world offset into logical pixels by one linear
// factor, so a tile step is 30 logical pixels across and 15 down the screen and
// an elevation level is 15 up. When those are whole device pixels, every quad in
// the layer shares one sub-pixel phase and no shared edge falls between fragment
// centres.
describe('the ground lattice', () => {
    // Logical screen pixels moved by a world offset, derived the way
    // WorldScene's camera derives it: the offset projected onto the camera's
    // right and up axes (rotation order YXZ, y = +beta, x = -alpha), divided by
    // the world-unit size of a logical pixel.
    const worldPerLogicalPx = Coords.COS_ISO_CAMERA_BETA * Coords.ISO_WORLD_SCALE;
    const beta = Coords.ISO_CAMERA_BETA;
    const alpha = Coords.ISO_CAMERA_ALPHA;
    const right = [Math.cos(beta), 0, -Math.sin(beta)];
    const up = [-Math.sin(beta) * Math.sin(alpha), Math.cos(alpha), -Math.cos(beta) * Math.sin(alpha)];
    const screenStep = (v: { x: number; y: number; z: number }) => ({
        x: (v.x * right[0] + v.y * right[1] + v.z * right[2]) / worldPerLogicalPx,
        // Screen y grows downwards, the camera's up axis upwards.
        y: -(v.x * up[0] + v.y * up[1] + v.z * up[2]) / worldPerLogicalPx,
    });

    test('a tile step is 30 logical pixels across and 15 down, and an elevation level 15 up', () => {
        const stepRx = screenStep(Coords.tile3dToWorld(1, 0, 0));
        expect(stepRx.x).toBeCloseTo(30, 6);
        expect(stepRx.y).toBeCloseTo(15, 6);
        const stepRy = screenStep(Coords.tile3dToWorld(0, 1, 0));
        expect(stepRy.x).toBeCloseTo(-30, 6);
        expect(stepRy.y).toBeCloseTo(15, 6);
        const stepZ = screenStep(Coords.tile3dToWorld(0, 0, 1));
        expect(stepZ.x).toBeCloseTo(0, 6);
        expect(stepZ.y).toBeCloseTo(-15, 6);
        // The constant the quantiser divides by is that 15, not a magic number.
        expect(Coords.ISO_TILE_SIZE / 2).toBe(LATTICE_STEP);
    });

    test('after quantising, every lattice step is a whole number of device pixels', () => {
        const steps = [
            screenStep(Coords.tile3dToWorld(1, 0, 0)),
            screenStep(Coords.tile3dToWorld(0, 1, 0)),
            screenStep(Coords.tile3dToWorld(0, 0, 1)),
        ];
        for (const ratio of RATIOS) {
            for (const zoom of [0.7, 0.9, 1, 1.1, 1.4, 1.9]) {
                const scale = zoomOnDeviceGrid(zoom, ratio, 0.1, 2) * ratio;
                for (const step of steps) {
                    for (const axis of [step.x * scale, step.y * scale]) {
                        expect(Math.abs(axis - Math.round(axis))).toBeLessThan(1e-4);
                    }
                }
            }
        }
    });

    test('the tile-width grid round 2 used does not give that', () => {
        // The refutation, kept as a test so the coarser grid cannot come back:
        // at 125% and 150% the tile width is whole device pixels while the
        // lattice step the quads are placed on is a quarter and a half pixel off
        // it. Those are the two scales the terrain stripes were measured at.
        const zoomOnTileWidth = (ratio: number) => Math.round(60 * ratio) / (60 * ratio);
        const stepZ = screenStep(Coords.tile3dToWorld(0, 0, 1));
        for (const ratio of [1.25, 1.5]) {
            const coarse = zoomOnTileWidth(ratio) * ratio * stepZ.y;
            expect(Math.abs(coarse - Math.round(coarse))).toBeGreaterThan(0.2);
            const fine = zoomOnDeviceGrid(1, ratio, 0.1, 2) * ratio * stepZ.y;
            expect(Math.abs(fine - Math.round(fine))).toBeLessThan(1e-4);
        }
    });
});

// Task yr-desktop-scroll-artifacts, round 2026-12-27. A world rect of 1478x795 device pixels at a
// 125% display scale left 4851 half-bright pixels in 42 rows on a covered map: the camera looks at
// the centre of the rect, which for an odd size is the middle of a pixel, so a pan on whole pixels
// put every tile edge on a pixel centre.
describe('snapPanToDevicePixels', () => {
    test('the tile lattice lands on whole device pixels for even and odd viewports', async () => {
        const { snapPanToDevicePixels } = await import('@/engine/renderable/WorldScene');
        const { Renderer } = await import('@/engine/gfx/Renderer');
        const before = Renderer.activePixelRatio;
        try {
            for (const [ratio, zoom] of [[1, 1], [1.25, 19 / 18.75], [1.5, 23 / 22.5]]) {
                Renderer.activePixelRatio = ratio;
                for (const [width, height] of [[1478, 795], [1477, 796], [1477, 795], [1478, 796]]) {
                    for (const pan of [{ x: 137.37, y: -55.19 }, { x: 0, y: 0 }, { x: 500.5, y: 1200.25 }]) {
                        const drawn = snapPanToDevicePixels(pan, zoom, { width: width / ratio, height: height / ratio });
                        // Device pixel of the lattice point 0: half the viewport minus the pan.
                        for (const at of [width / 2 - drawn.x * zoom * ratio, height / 2 + drawn.y * zoom * ratio]) {
                            expect(Math.abs(at - Math.round(at))).toBeLessThan(1e-6);
                        }
                        expect(Math.abs(drawn.x - pan.x) * zoom * ratio).toBeLessThanOrEqual(0.5 + 1e-6);
                        expect(Math.abs(drawn.y - pan.y) * zoom * ratio).toBeLessThanOrEqual(0.5 + 1e-6);
                    }
                }
            }
        } finally {
            Renderer.activePixelRatio = before;
        }
    });

    test('a resize from an even to an odd height moves the camera, with pan and zoom unchanged', async () => {
        const { WorldScene } = await import('@/engine/renderable/WorldScene');
        const { ShadowQuality } = await import('@/engine/renderable/entity/unit/ShadowQuality');
        const { BoxedVar } = await import('@/util/BoxedVar');
        const { Renderer } = await import('@/engine/gfx/Renderer');
        const before = Renderer.activePixelRatio;
        try {
            Renderer.activePixelRatio = 1;
            const scene = WorldScene.factory({ x: 0, y: 0, width: 1184, height: 642 },
                new BoxedVar(false), new BoxedVar(ShadowQuality.Off));
            scene.create3DObject();
            scene.update(0);
            const even = scene.camera.position.clone();
            scene.updateViewport({ x: 0, y: 0, width: 1184, height: 641 });
            scene.update(0);
            const odd = scene.camera.position.clone();
            // Half a device pixel along the camera's up axis, in world units.
            const pixel = (scene.camera.top - scene.camera.bottom) / 641;
            expect(odd.distanceTo(even)).toBeCloseTo(pixel / 2, 4);
        } finally {
            Renderer.activePixelRatio = before;
        }
    });
});
