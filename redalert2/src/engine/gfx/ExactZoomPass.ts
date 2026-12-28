import * as THREE from 'three';
import { Coords } from '../../game/Coords';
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

function filter() {
    return new THREE.ShaderMaterial({
        precision: 'highp',
        uniforms: {
            source: { value: null }, origin: { value: new THREE.Vector2() },
            lo: { value: new THREE.Vector2() }, scale: { value: 1 },
        },
        blending: THREE.NoBlending, depthTest: false, depthWrite: false, toneMapped: false,
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
        fragmentShader: `
            uniform sampler2D source;
            uniform vec2 origin, lo;
            uniform float scale;
            void main() {
                vec2 p = floor(gl_FragCoord.xy - origin);
                vec2 l = lo + p * scale, o = floor(l);
                vec2 w0 = 1. - (l - o), r = scale - w0;
                vec2 w1 = min(r, vec2(1.)), w2 = max(r - 1., 0.);
                vec2 a = w0 + w1, k = 1. / vec2(textureSize(source, 0));
                vec2 q = (o + .5 + w1 / a) * k, e = (o + 2.5) * k;
                vec4 s = a.x * a.y * textureLod(source, q, 0.);
                if (w2.x > 1e-3) {
                    s += w2.x * a.y * textureLod(source, vec2(e.x, q.y), 0.);
                    if (w2.y > 1e-3) s += w2.x * w2.y * textureLod(source, e, 0.);
                }
                if (w2.y > 1e-3) s += a.x * w2.y * textureLod(source, vec2(q.x, e.y), 0.);
                gl_FragColor = s / (scale * scale);
            }`,
    });
}

export class ExactZoomPass {
    private readonly projection = new ZoomProjection();
    private readonly quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), filter());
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
                // Resolve costs a third of the pass. Two samples change only the edges of models and lines.
                samples: Math.min(2, gl.getParameter(gl.SAMPLES)),
                colorSpace: renderer.outputColorSpace as THREE.ColorSpace, internalFormat: 'RGBA8',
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
        const { origin, lo, scale: factor } = this.quad.material.uniforms;
        origin.value.set(rect.x, rect.y);
        lo.value.set((width - rect.width * scale) / 2 + x, (height - rect.height * scale) / 2 - y);
        factor.value = scale;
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
        this.quad.geometry.dispose();
        this.quad.material.dispose();
    }
}
