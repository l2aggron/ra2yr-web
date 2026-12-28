import * as THREE from 'three';
import { copyFrame } from '../../gfx/copyFrame';
import { Coords } from '@/game/Coords';
import { AMPLITUDE, BIAS, FALLOFF, FREQUENCY, PHASE, LIFETIME, innerRadius, outerRadius } from './ionBlastWave';

const scale = Coords.ISO_WORLD_SCALE * Coords.COS_ISO_CAMERA_BETA;
const side = 2 * (outerRadius(35) + 1) * scale;
// SPEC-SW-73. In view space a positive z offset changes depth alone.
const pull = 3 * scale / Math.tan(Coords.ISO_CAMERA_ALPHA);

export class IonBlastFx {
    private container?: { remove(fx: IonBlastFx): void };
    private readonly start: number;
    private readonly viewport = new THREE.Vector4();
    private readonly material = new THREE.ShaderMaterial({
        transparent: false, depthTest: true, depthWrite: false, toneMapped: false, blending: THREE.NoBlending,
        uniforms: {
            frame: { value: new THREE.FramebufferTexture(1, 1) },
            origin: { value: new THREE.Vector2() },
            pixel: { value: 1 }, inner: { value: 0 }, outer: { value: 0 },
        },
        vertexShader: `
            varying vec2 offset;
            void main() {
                offset = position.xz / ${scale};
                vec4 p = modelViewMatrix * vec4(position, 1.0);
                p.z += ${pull};
                gl_Position = projectionMatrix * p;
            }`,
        fragmentShader: `
            varying vec2 offset;
            uniform sampler2D frame;
            uniform vec2 origin;
            uniform float pixel, inner, outer;
            void main() {
                float r = length(offset);
                vec2 p = gl_FragCoord.xy - origin;
                if (r < inner || r > outer || p.y < 7.0 * pixel) discard;
                float wave = ${AMPLITUDE} * sin(${FREQUENCY} * (r - outer + ${PHASE.toFixed(1)})) + ${BIAS.toFixed(1)};
                float d = floor(wave / (r / ${FALLOFF.toFixed(1)} + 1.0) + 0.5);
                if (d < 1.0 || d >= 6.0) discard;
                p.y = max(0.5, p.y - 2.0 * d * pixel);
                gl_FragColor = texelFetch(frame, ivec2(p), 0);
            }`,
    });
    private readonly mesh = new THREE.Mesh(new THREE.PlaneGeometry(side, side).rotateX(-Math.PI / 2), this.material);

    constructor(private readonly game: { currentTick: number }, centre: THREE.Vector3, private readonly onDispose?: () => void) {
        // Game increments currentTick after dispatching the firing tick's events.
        this.start = game.currentTick;
        this.mesh.position.copy(centre);
        this.mesh.name = 'fx_ionblast';
        this.mesh.renderOrder = -0.25;
        this.mesh.onBeforeRender = (renderer, _scene, camera) => {
            const { x, y, z: width, w: height } = renderer.getCurrentViewport(this.viewport);
            const u = this.material.uniforms;
            const texture: THREE.FramebufferTexture = u.frame.value;
            if (texture.image.width !== width || texture.image.height !== height) {
                texture.dispose();
                // FramebufferTexture defaults to nearest filtering and NoColorSpace.
                u.frame.value = new THREE.FramebufferTexture(width, height);
            }
            u.pixel.value = (camera as THREE.OrthographicCamera).zoom * renderer.getPixelRatio();
            copyFrame(renderer, u.frame.value, u.origin.value.set(x, y));
        };
    }

    private enabled = true;
    get visible(): boolean { return this.mesh.visible; }
    set visible(value: boolean) {
        this.enabled = value;
        this.mesh.visible = value && this.n > 0 && this.n < 36;
    }

    get n(): number { return this.game.currentTick - this.start; }
    setContainer(container: { remove(fx: IonBlastFx): void }): void { this.container = container; }
    get3DObject() { return this.mesh; }
    // Only the visibility: the container adds the mesh after this call, so a wave that
    // expired before its first frame can be removed only by the update() that follows.
    create3DObject(): void { this.visible = this.enabled; }

    update(): void {
        const n = this.n;
        if (n > LIFETIME) {
            this.container?.remove(this);
            this.dispose();
            return;
        }
        this.visible = this.enabled;
        this.material.uniforms.inner.value = innerRadius(n);
        this.material.uniforms.outer.value = outerRadius(n);
    }

    dispose(): void {
        this.mesh.geometry.dispose();
        this.material.uniforms.frame.value.dispose();
        this.material.dispose();
        this.onDispose?.();
    }
}
