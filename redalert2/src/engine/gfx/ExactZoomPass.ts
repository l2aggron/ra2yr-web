import * as THREE from 'three';
import { Coords } from '../../game/Coords';
import { areaWeights } from './areaWeights';
import type { SceneRect } from './Renderer';

export function cleanZoom(zoom: number, ratio: number) {
    const grid = ratio * Coords.ISO_TILE_SIZE / 2;
    // Relative slack: Chromium reports 1.2000000476837158 for 120 %, and zoom 1 is on the grid there.
    return Math.ceil(zoom * grid * (1 - 1e-6)) / grid;
}

export function extent(size: number, scale: number) {
    return size + 2 * Math.ceil(size * (scale - 1) / 2 + 0.5);
}

export function phase(pan: number, clean: number, ratio: number, size: number) {
    const relative = pan * clean * ratio - (size % 2) / 2;
    return relative - Math.round(relative);
}

export class ZoomProjection {
    private readonly saved = new THREE.Matrix4();
    private readonly inverse = new THREE.Matrix4();

    draw(camera: THREE.OrthographicCamera, clean: number, width: number, height: number,
        sourceWidth: number, sourceHeight: number, x: number, y: number, draw: () => void) {
        const zoom = camera.zoom;
        const scale = clean / zoom;
        this.saved.copy(camera.projectionMatrix);
        this.inverse.copy(camera.projectionMatrixInverse);
        try {
            camera.zoom = clean;
            const e = camera.projectionMatrix.elements;
            e[0] *= scale * width / sourceWidth;
            e[5] *= scale * height / sourceHeight;
            e[12] += 2 * x / sourceWidth;
            e[13] -= 2 * y / sourceHeight;
            camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
            draw();
        } finally {
            camera.zoom = zoom;
            camera.projectionMatrix.copy(this.saved);
            camera.projectionMatrixInverse.copy(this.inverse);
        }
    }
}

class AxisLookup {
    value: THREE.DataTexture | null = null;
    private source = 0;
    private scale = 0;
    private offset = 0;
    private taps = new Float32Array(0);

    update(source: number, size: number, scale: number, offset: number) {
        if (this.taps.length !== size * 4) {
            this.value?.dispose();
            this.taps = new Float32Array(size * 4);
            this.value = new THREE.DataTexture(this.taps, size, 1, THREE.RGBAFormat, THREE.FloatType);
        } else if (source === this.source && scale === this.scale && offset === this.offset) {
            return;
        }
        areaWeights(source, size, scale, offset, this.taps);
        this.value!.needsUpdate = true;
        this.source = source;
        this.scale = scale;
        this.offset = offset;
    }
}

function filter(xs: AxisLookup, ys: AxisLookup) {
    return new THREE.ShaderMaterial({
        uniforms: { source: { value: null }, xs, ys, origin: { value: new THREE.Vector2() } },
        blending: THREE.NoBlending, depthTest: false, depthWrite: false, toneMapped: false,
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
    });
}

export class ExactZoomPass {
    private readonly projection = new ZoomProjection();
    private readonly xs = new AxisLookup();
    private readonly ys = new AxisLookup();
    private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), filter(this.xs, this.ys));
    private readonly screen = new THREE.Camera();
    private target?: THREE.WebGLRenderTarget;

    constructor() {
        this.quad.frustumCulled = false;
    }

    render(renderer: THREE.WebGLRenderer, rect: SceneRect, scene: THREE.Scene,
        camera: THREE.OrthographicCamera, pan: { x: number; y: number }, ratio: number) {
        const clean = cleanZoom(camera.zoom, ratio);
        const scale = clean / camera.zoom;
        const width = extent(rect.width, scale);
        const height = extent(rect.height, scale);
        if (scale <= 1 + 1e-6 || scale > 2 || Math.max(width, height) > renderer.capabilities.maxTextureSize) {
            renderer.render(scene, camera);
            return;
        }
        if (!this.target) {
            const gl = renderer.getContext();
            this.target = new THREE.WebGLRenderTarget(width, height, {
                samples: gl.getParameter(gl.SAMPLES), colorSpace: renderer.outputColorSpace as THREE.ColorSpace, internalFormat: 'RGBA8',
                // The Magnetron's beam skips later hulls by stencil (SPEC-MAG-90).
                stencilBuffer: gl.getContextAttributes()?.stencil,
                // The filter reads colour only, and a D3D backend resolves stencil slowly.
                resolveDepthBuffer: false, resolveStencilBuffer: false,
            });
            // ceiling: Three r183 reserves display-space output for the canvas and XR.
            // Use its display shader path with ordinary RGBA8 storage to match canvas blending.
            Object.assign(this.target, { isXRRenderTarget: true });
            this.quad.material.uniforms.source.value = this.target.texture;
        }
        this.target.setSize(width, height);
        const x = phase(pan.x, clean, ratio, rect.width);
        const y = phase(pan.y, clean, ratio, rect.height);
        this.xs.update(width, rect.width, scale, x);
        this.ys.update(height, rect.height, scale, -y);
        this.quad.material.uniforms.origin.value.set(rect.x, rect.y);
        try {
            renderer.setRenderTarget(this.target);
            renderer.clear();
            this.projection.draw(camera, clean, rect.width, rect.height, width, height, x, y,
                () => renderer.render(scene, camera));
        } finally {
            renderer.setRenderTarget(null);
            renderer.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        }
        renderer.render(this.quad, this.screen);
    }

    dispose() {
        this.target?.dispose();
        this.xs.value?.dispose();
        this.ys.value?.dispose();
        this.quad.geometry.dispose();
        this.quad.material.dispose();
    }
}
