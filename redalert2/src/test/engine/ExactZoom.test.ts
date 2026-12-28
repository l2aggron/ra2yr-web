import { expect, test } from 'bun:test';
import { areaWeights } from '../../../e2e/lib/areaWeights';

test('area filter averages a checker and preserves clean pixels', () => {
    const checker = [0, 255, 0, 255, 0, 255, 0, 255, 0];
    function shrink(size: number, scale: number) {
        const taps = areaWeights(3, size, scale);
        return Array.from({ length: size ** 2 }, (_, i) => {
            const x = 4 * (i % size);
            const y = 4 * Math.floor(i / size);
            let sum = 0;
            for (let dy = 0; dy < 3; dy++) {
                for (let dx = 0; dx < 3; dx++) {
                    const w = taps[x + dx + 1] * taps[y + dy + 1];
                    if (w) sum += w * checker[(taps[y] + dy) * 3 + taps[x] + dx];
                }
            }
            return Math.round(sum);
        });
    }
    expect(shrink(3, 1)).toEqual(checker);
    expect(shrink(2, 1.5)).toEqual([113, 113, 113, 113]);
    expect(shrink(1, 1.5)).toEqual([113]);
    expect(shrink(1, 2)).toEqual([128]);
});

import * as THREE from 'three';
import { Renderer } from '@/engine/gfx/Renderer';
import { CameraZoom } from '@/engine/renderable/CameraZoom';
import { BoxedVar } from '@/util/BoxedVar';
import { exactZoomFor, PixelScaleMode } from '@/gui/Viewport';
import { cleanZoom, ExactZoomPass, extent, phase, ZoomProjection } from '@/engine/gfx/ExactZoomPass';
import { copyFrame } from '@/engine/gfx/copyFrame';

test('only desktop Scaled requests exact zoom', () => {
    expect(exactZoomFor(false, PixelScaleMode.Native)).toBe(false);
    expect(exactZoomFor(true, PixelScaleMode.Scaled)).toBe(false);
    expect(exactZoomFor(false, PixelScaleMode.Scaled)).toBe(true);
});

test('mode switches preserve the request and steps respect bounds', () => {
    const renderer = new Renderer(1, 1);
    const zoom = new CameraZoom(new BoxedVar(false));
    const ratio = Renderer.activePixelRatio, exact = Renderer.exactZoom;
    try {
        renderer.setPixelRatio(1.25);
        zoom.reset();
        expect(zoom.getZoom()).toBe(19 / 18.75);
        expect(zoom.getRequestedZoom()).toBe(1);
        renderer.setPixelRatio(1.25, true);
        zoom.refresh();
        expect(zoom.getZoom()).toBe(1);
        let changes = 0;
        zoom.onChange.subscribe(() => changes++);
        zoom.refresh();
        for (let i = 1; i <= 12; i++) {
            zoom.applyStep(i <= 6 ? 0.1 : -0.1);
            expect(zoom.getZoom()).toBe((16 - Math.abs(i - 6)) / 10);
        }
        expect(changes).toBe(12);
        renderer.setPixelRatio(1.25);
        zoom.refresh();
        expect(zoom.getZoom()).toBe(19 / 18.75);
        zoom.applyStep(0.1);
        expect(zoom.getZoom()).toBe(21 / 18.75);
        renderer.setPixelRatio(1.25, true);
        zoom.setMinZoom(0.6111111111);
        zoom.setZoom(-1);
        expect(zoom.getZoom()).toBe(0.6111111111);
        zoom.setZoom(3);
        expect(zoom.getZoom()).toBe(2);
    } finally {
        renderer.setPixelRatio(ratio, exact);
    }
});

// The ratios Chromium reports for 120 % and 160 %: zoom 1 is on the grid and draws direct.
for (const r of [1.2, 1.2000000476837158, 1.6, 1.600000023841858, 2]) test('no filter at zoom 1, ratio ' + r, () => {
    expect(cleanZoom(1, r)).toBeLessThanOrEqual(1 + 1e-6);
    expect(cleanZoom(1.01, r)).toBeGreaterThan(1.01);
});

test('tile corners and pixel footprints agree on both axes', () => {
    const projection = new ZoomProjection();
    for (const r of [1, 1.2, 1.25, 1.5, 1.75, 2]) for (let z = 4; z <= 20; z++) {
        const zoom = z / 10, clean = cleanZoom(zoom, r), scale = clean / zoom;
        expect(clean * r * 15).toBeCloseTo(Math.ceil(z * r * 1.5 - 1e-8), 8);
        for (const n of [30, 31]) {
            const size = extent(n, scale);
            const half = n / (2 * r);
            const c = new THREE.OrthographicCamera(-half, half, half, -half);
            c.zoom = zoom;
            c.updateProjectionMatrix();
            const pan = (71 + n % 2 / 2) / (zoom * r);
            const offset = phase(pan, clean, r, n);
            projection.draw(c, clean, n, n, size, size, offset, offset, () => {
                for (const sign of [1, -1]) {
                    const axis = sign === 1 ? 0 : 1;
                    const e = c.projectionMatrix.elements;
                    const pixel = (world: number) => (1 + e[12 + axis] + sign * (world - pan) * e[5 * axis]) * size / 2;
                    expect(pixel(30)).toBeCloseTo(Math.round(pixel(30)), 7);
                    const taps = areaWeights(size, n, scale, sign * offset);
                    const next = phase(pan + 1 / (zoom * r), clean, r, n);
                    const moved = areaWeights(size, n, scale, sign * next);
                    for (let i = 1; i < n - 1; i++) {
                        const start = pixel(pan + sign * (i - n / 2) / (r * zoom));
                        let sum = 0;
                        for (let j = 0; j < size; j++) {
                            const overlap = Math.max(0, Math.min(start + scale, j + 1) - Math.max(start, j));
                            const tap = (a: Float32Array, k: number, x: number) => {
                                const d = x - a[k * 4];
                                return d < 0 || d > 2 ? 0 : a[k * 4 + d + 1];
                            };
                            const weight = tap(taps, i, j);
                            sum += weight;
                            if (Math.abs(weight - overlap / scale) > 1e-6) throw Error('footprint');
                            const shift = Math.round(scale + offset - next);
                            if (Math.abs(weight - tap(moved, i - sign, j - sign * shift)) > 1e-6) throw Error('pan');
                        }
                        expect(sum).toBeCloseTo(1, 6);
                    }
                }
            });
        }
    }
});

for (const fail of [false, true]) test('restore camera on draw, throw=' + fail, () => {
    const c = new THREE.OrthographicCamera();
    const before = c.clone();
    const draw = () => new ZoomProjection().draw(c, 1.1, 10, 10, 12, 12, .2, .3, () => {
        expect(c.zoom).toBe(1.1);
        if (fail) throw Error('draw');
    });
    if (fail) expect(draw).toThrow(/^draw$/);
    else draw();
    expect(c.zoom).toBe(1);
    expect(c.projectionMatrix).toEqual(before.projectionMatrix);
    expect(c.projectionMatrixInverse).toEqual(before.projectionMatrixInverse);
});

for (const samples of [null, 0, 4]) test('copy frame samples=' + samples, () => {
    const calls: unknown[] = [];
    const gl = {
        READ_FRAMEBUFFER: 5, READ_FRAMEBUFFER_BINDING: 6,
        DRAW_FRAMEBUFFER: 1, DRAW_FRAMEBUFFER_BINDING: 2, COLOR_BUFFER_BIT: 3, NEAREST: 4,
        getParameter: (key: number) => key === 6 ? 'reader' : 'old', createFramebuffer: () => 'new',
        bindFramebuffer: (key: number, f: string) => calls.push([key, f]),
        framebufferTexture2D: () => calls.push('attach'),
        blitFramebuffer: (...args: number[]) => calls.push(args),
        deleteFramebuffer: () => calls.push('delete'),
    };
    const renderer = {
        getRenderTarget: () => samples === null ? null : { samples },
        getContext: () => gl, properties: { get: () => ({ __webglTexture: {} }) },
        initTexture: () => calls.push('init'), copyFramebufferToTexture: () => calls.push('copy'),
    };
    copyFrame(renderer as any, new THREE.FramebufferTexture(7, 9), new THREE.Vector2());
    expect(calls).toEqual(samples ? [
        'init', [5, 'old'], [1, 'new'], 'attach', [0, 0, 7, 9, 0, 0, 7, 9, 3, 4],
        [1, 'old'], [5, 'reader'], 'delete',
    ] : ['copy']);
});

for (const [samples, expected] of [[4, 2], [0, 0]]) test('AC-22 canvas samples=' + samples, () => {
    const stencil = samples > 0;
    // The Magnetron's beam skips later hulls by stencil (SPEC-MAG-90), in this picture too.
    const targets: THREE.WebGLRenderTarget[] = [];
    const renderer = {
        capabilities: { maxTextureSize: 4096 }, outputColorSpace: THREE.SRGBColorSpace,
        getContext: () => ({ SAMPLES: 1, getParameter: () => samples, getContextAttributes: () => ({ stencil }) }),
        setRenderTarget: (target: THREE.WebGLRenderTarget | null) => { if (target) targets.push(target); },
        clear() {}, render() {}, setViewport() {},
    } as unknown as THREE.WebGLRenderer;
    const pass = new ExactZoomPass();
    pass.render(renderer, { x: 0, y: 0, width: 800, height: 600 }, new THREE.Scene(),
        new THREE.OrthographicCamera(), { x: 0, y: 0 }, 1.25);
    expect(targets.length).toBe(1);
    expect(targets[0].stencilBuffer).toBe(stencil);
    expect(targets[0].samples).toBe(expected);
    expect([targets[0].resolveDepthBuffer, targets[0].resolveStencilBuffer]).toEqual([false, false]);
    pass.dispose();
});
