import * as THREE from 'three';
import { areaWeights } from './zoom-area.mjs';
import { worldProbe } from './world-probe.mjs';

// Keep the source centre on the clean grid. The filter accounts for any
// fractional part of a one-output-pixel pan. Equal parity preserves the
// centre's phase when the orthographic frustum grows to cover the overscan.
function filtered({ three, gl, rect, camera, renderRect, ratio }, clean, wanted, phaseX, phaseY) {
    const scale = clean / wanted;
    const extent = n => n + 2 * Math.ceil(n * (scale - 1) / 2 + (scale === 1 ? 0 : 0.5));
    const width = extent(rect.width);
    const height = extent(rect.height);
    const target = new THREE.WebGLRenderTarget(width, height, {
        samples: gl.getParameter(gl.SAMPLES), colorSpace: three.outputColorSpace,
        internalFormat: 'RGBA8',
    });
    // ceiling: Three r183 reserves display-space output for the canvas and XR.
    // Use its display shader path with ordinary RGBA8 storage to match canvas blending.
    target.isXRRenderTarget = true;
    const lookup = (source, size, phase) => {
        const texture = new THREE.DataTexture(areaWeights(source, size, scale, phase),
            size, 1, THREE.RGBAFormat, THREE.FloatType);
        texture.needsUpdate = true;
        return texture;
    };
    const x = lookup(width, rect.width, phaseX);
    const y = lookup(height, rect.height, phaseY);
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: { source: { value: target.texture }, xs: { value: x }, ys: { value: y },
            origin: { value: new THREE.Vector2(rect.x, rect.y) } },
        depthTest: false, depthWrite: false,
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
        fragmentShader: `
            uniform sampler2D source, xs, ys;
            uniform vec2 origin;
            void main() {
                ivec2 p = ivec2(gl_FragCoord.xy - origin);
                vec4 x = texelFetch(xs, ivec2(p.x, 0), 0);
                vec4 y = texelFetch(ys, ivec2(p.y, 0), 0);
                vec4 sum = vec4(0.);
                for (int j = 0; j < 3; j++) {
                    for (int i = 0; i < 3; i++) {
                        float w = x[i+1] * y[j+1];
                        if (w > 0.) sum += w * texelFetch(source, ivec2(x.x, y.x) + ivec2(i,j), 0);
                    }
                }
                gl_FragColor = sum;
            }`,
    }));
    quad.frustumCulled = false;
    const screen = new THREE.Camera();
    camera.projectionMatrix.elements[0] *= rect.width / width;
    camera.projectionMatrix.elements[5] *= rect.height / height;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    return {
        draw() {
            renderRect(false, target);
            three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
            three.render(quad, screen);
        },
        dispose() {
            target.dispose();
            x.dispose();
            y.dispose();
            quad.geometry.dispose();
            quad.material.dispose();
        },
    };
}

function png(bytes, rect, { x, y, width, height }) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    const image = ctx.createImageData(width, height);
    for (let row = 0; row < height; row++) {
        const start = ((y + height - 1 - row) * rect.width + x) * 4;
        image.data.set(bytes.subarray(start, start + width * 4), row * width * 4);
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL().split(',')[1];
}

function check(a, b, tolerance) {
    for (let i = 0; i < a.length; i++) {
        if (Math.abs(a[i] - b[i]) > tolerance) {
            throw new Error(`Byte ${i}: ${a[i]} vs ${b[i]}, tolerance ${tolerance}`);
        }
    }
}

export function capture({ op, step = 0, wanted = 1, crop }) {
    return worldProbe({ axis: 'x', quantTolerance: 1 }, ctx => {
        const { three, worldScene: world, rect, ratio, zoom, renderRect, mismatchFor, gl } = ctx;
        const start = world.cameraPan.getPan();
        const base = world.getSnappedPan();
        const hidden = [];
        const previous = {};
        const result = { A: zoom, B: wanted, steps: [] };
        const full = { ...rect, x: 0, y: 0 };
        const grid = ratio * 15;
        const clean = op === 'identity' ? zoom : Math.ceil(wanted * grid - 1e-9) / grid;
        if (op === 'identity') result.B = wanted = zoom;
        const residue = op === 'scan' || op === 'crop';
        if (residue) {
            // The scan walks 15 device pixels right. At the map's right edge the pan limit stops it: start 16 pixels left.
            const last = base.x + 15 / (zoom * ratio);
            world.cameraPan.setPan({ x: last, y: base.y });
            if (world.cameraPan.getPan().x < last) base.x -= 16 / (zoom * ratio);
            ctx.scene.traverse(object => {
                if (object.visible && ['map_surface_shadow', 'bridge_deck_shadow'].includes(object.name)) {
                    object.visible = false;
                    hidden.push(object);
                }
            });
        }
        function draw(way, n) {
            const a = way === 'A';
            const z = a ? zoom : clean;
            const pan = { x: base.x + n / ((a ? zoom : wanted) * ratio), y: base.y };
            // GL y grows upward. Compensate for the clean camera's snap in
            // both axes so the two views have the same world-space centre.
            // An odd size snaps to half a pixel (WorldScene.snapPanToDevicePixels).
            const phase = (value, size) => {
                const device = value * z * ratio;
                const centre = (size % 2) / 2;
                return clean === wanted ? 0 : device - centre - Math.round(device - centre);
            };
            if (a) {
                world.cameraPan.setPan({ ...pan });
                const actual = world.getSnappedPan();
                if (Math.abs(actual.x - pan.x) > 1e-6 || Math.abs(actual.y - pan.y) > 1e-6) {
                    throw new Error(`Pan clamped: ${JSON.stringify({ n, pan, actual })}`);
                }
            }
            world.updateCamera(pan, z);
            const filter = a ? null : filtered(ctx, clean, wanted, phase(pan.x, rect.width), -phase(pan.y, rect.height));
            const render = a ? () => renderRect(false) : filter.draw;
            try {
                if (op === 'cost') {
                    render();
                    gl.finish();
                    const since = performance.now();
                    for (let i = 0; i < 120; i++) {
                        render();
                        gl.finish();
                    }
                    return (performance.now() - since) / 120;
                }
                if (a) {
                    const bytes = renderRect();
                    check(bytes, renderRect(), 0);
                    return bytes;
                }
                render();
                return ctx.readRect();
            } finally {
                filter?.dispose();
            }
        }
        try {
            if (op === 'cost') return { frames: 120, zoomA: zoom, zoomB: wanted,
                meanMs: { A: draw('A', 0), B: draw('B', 0) } };
            if (op === 'covered') {
                const bytes = draw('B', 0);
                let nonBlack = 0;
                for (let i = 0; i < bytes.length; i += 4) {
                    if (bytes[i] || bytes[i+1] || bytes[i+2]) nonBlack++;
                }
                return { nonBlack };
            }
            if (op === 'scan') {
                let worst = -1;
                for (let n = 0; n < 16; n++) {
                    const row = { step: n };
                    for (const way of ['A', 'B']) {
                        const bytes = draw(way, n);
                        if (n) {
                            const before = previous[way];
                            const { mismatched, maxDelta, columns } = mismatchFor(-1, before, bytes);
                            const column = columns[0];
                            row[way] = { mismatched, maxDelta, column };
                            if (way === 'A' && column && column.count > worst) {
                                worst = column.count;
                                const x = column.column;
                                let y = 1;
                                for (; y < rect.height - 1; y++) {
                                    const i = (y * rect.width + x) * 4;
                                    if ([0, 1, 2].some(c => Math.abs(bytes[i+c] - before[i+c+4]) > 1)) break;
                                }
                                result.crop = { x: Math.max(0, Math.min(x - 200, rect.width - 400)),
                                    y: Math.max(0, Math.min(y - 130, rect.height - 260)), width: 400, height: 260 };
                            }
                        }
                        previous[way] = bytes;
                    }
                    if (n) result.steps.push(row);
                }
                result.residue = !!result.crop;
                result.crop ??= { x: Math.max(0, (rect.width - 400) >> 1), y: Math.max(0, (rect.height - 260) >> 1), width: 400, height: 260 };
                return result;
            }
            const a = draw('A', step);
            const b = draw('B', step);
            if (op === 'identity') {
                if (!a.some((v, i) => i % 4 !== 3 && v)) throw new Error('Empty world');
                // Multisampled edges and blends may round differently in the off-screen target.
                // Measured on the laptop 2026-12-27: 818 of 4700040 bytes, worst 16.
                let over = 0, worst = 0;
                a.forEach((v, i) => {
                    const delta = Math.abs(v - b[i]);
                    if (delta > 1) over++;
                    worst = Math.max(worst, delta);
                });
                if (over > a.length / 2000 || worst > 32) throw new Error(`Identity: ${over} of ${a.length} bytes differ by more than 1, worst ${worst}`);
                return { over, worst, bytes: a.length };
            }
            return { A: zoom, B: wanted, png: { A: png(a, rect, crop ?? full), B: png(b, rect, crop ?? full) } };
        } finally {
            three.setRenderTarget(null);
            world.cameraPan.setPan(start);
            world.updateCamera(start, zoom);
            for (const object of hidden) object.visible = true;
            const error = gl.getError();
            if (error || gl.isContextLost()) throw new Error(`WebGL failure ${error}`);
        }
    });
}
