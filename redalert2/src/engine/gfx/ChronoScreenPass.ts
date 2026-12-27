import * as THREE from 'three';
import type { ScenePass, SceneRect } from './Renderer';

interface ChronoSource {
    isActive(): boolean;
    readonly phase: number;
    readonly strength: number;
    readonly whiteness: number;
    readonly snapshot: number;
}

/** Pixel indices from the top left, as in the retail scan at 0x53BBA0. */
export function chronoSource(x: number, y: number, width: number, height: number, strength: number) {
    const cx = width / 2, cy = height / 2;
    const dx = x - cx, dy = y - cy;
    const t = 5 * (1 - (dx * dx + dy * dy) / (cx * cx + cy * cy));
    const a = t * t * strength;
    const c = Math.cos(a), s = Math.sin(a);
    return {
        x: Math.max(0, Math.min(width - 1, Math.round(cx + c * dx + s * dy))),
        y: Math.max(0, Math.min(height - 1, Math.round(cy + c * dy - s * dx))),
    };
}

export class ChronoScreenPass implements ScenePass {
    private camera = new THREE.Camera();
    private scene = new THREE.Scene();
    private uniforms = {
        picture: { value: null as THREE.FramebufferTexture | null },
        origin: { value: new THREE.Vector2() },
        size: { value: new THREE.Vector2() },
        strength: { value: 0 },
        whiteness: { value: 0 },
    };
    private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        precision: 'highp',
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        blending: THREE.NoBlending,
        vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `
            uniform sampler2D picture;
            uniform vec2 origin, size;
            uniform float strength, whiteness;
            void main() {
                if (whiteness == 1.0) {
                    gl_FragColor = vec4(1.0);
                    return;
                }
                vec2 pixel = floor(gl_FragCoord.xy - origin);
                pixel.y = size.y - 1.0 - pixel.y;
                vec2 centre = size * 0.5;
                vec2 p = pixel - centre;
                float t = 5.0 * (1.0 - dot(p,p) / dot(centre,centre));
                float a = t * t * strength;
                float c = cos(a), s = sin(a);
                vec2 src = centre + vec2(c*p.x + s*p.y, c*p.y - s*p.x);
                src = clamp(floor(src + 0.5), vec2(0.0), size - 1.0);
                src.y = size.y - 1.0 - src.y;
                vec4 colour = texture2D(picture, (src + 0.5) / size);
                gl_FragColor = mix(colour, vec4(1.0), whiteness);
            }`,
    }));
    private snapshot?: number;

    constructor(private source: ChronoSource) {
        this.quad.frustumCulled = false;
        this.scene.add(this.quad);
    }

    render(gl: THREE.WebGLRenderer, rect: SceneRect, drawWorld: () => void): void {
        if (!this.source.isActive()) {
            this.reset();
            drawWorld();
            return;
        }
        const { picture, origin, size, strength, whiteness } = this.uniforms;
        const { x, y, width, height } = rect;
        origin.value.set(x, y);
        const flash = this.source.phase === 2;
        if (!flash && (this.snapshot !== this.source.snapshot || width !== size.value.x || height !== size.value.y)) {
            this.reset();
            // ceiling: retail copies the last drawn frame (0x53B460); this one also has the changes of the action's own tick.
            drawWorld();
            size.value.set(width, height);
            // FramebufferTexture defaults to nearest, clamp-to-edge, no mipmaps and no colour conversion.
            picture.value = new THREE.FramebufferTexture(width, height);
            gl.copyFramebufferToTexture(picture.value, origin.value);
            this.snapshot = this.source.snapshot;
        }
        strength.value = this.source.strength;
        whiteness.value = flash ? 1 : this.source.whiteness;
        gl.render(this.scene, this.camera);
    }

    reset(): void {
        this.uniforms.picture.value?.dispose();
        this.uniforms.picture.value = null;
        this.snapshot = undefined;
    }

    dispose(): void {
        this.reset();
        this.quad.geometry.dispose();
        this.quad.material.dispose();
    }
}
