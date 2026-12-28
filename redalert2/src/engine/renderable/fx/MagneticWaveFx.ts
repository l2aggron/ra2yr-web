import { waveDrawSlot } from './airDrawSlot';
import { Coords } from '@/game/Coords';
import { GameSpeed } from '@/game/GameSpeed';
import * as THREE from 'three';

/**
 * Retail's magnetic wave - WaveClass of WaveType::Magnetron, the thing every
 * IsMagBeam weapon draws between the firer and its target.
 *
 * Geometry (WaveClass::Draw_Magnetic @0x762070). The four corners come from a
 * hardcoded table at 0xB45CA0, stride 0x30 = four CoordStructs of floats,
 * indexed by wave type. Decoded, each row is (x, y, z) per corner - NOT a
 * (start, end) pair of half-widths:
 *
 *   0 Sonic     (-30,-100) (-30,+100) (+30,-100) (+30,+100)
 *   1 BigLaser  (-34, -44) (-34, +44) (+34, -44) (+34, +44)
 *   2 Laser     (-27, -34) (-27, +34) (+27, -34) (+27, +34)
 *   3 Magnetron (  0, -50) (  0, +50) (  0, -50) (  0, +50)
 *
 * The beam length is added to the x of the first two corners only, so the first
 * pair is the far end and the second pair the near end. Rows 0 to 2 therefore
 * inset their band by 27-34 leptons at each end; row 3, the Magnetron, does not -
 * its band runs the whole way, with a constant half-width of 50 leptons and no
 * taper at all. Draw_Magnetic builds the quad in beam-local space, interpolates
 * the corner heights between the two endpoints, rotates it about the vertical by
 * the beam's ground angle and projects the corners into MagPoints[4]
 * (WaveEndSide1, WaveEndSide2, WaveStartSide2, WaveStartSide1).
 *
 * Which end is which (UpdateWave @0x762AF0). The NEAR end is Draw_Magnetic's first
 * argument and the FAR end its second. A UnitClass target is passed first
 * (0x762C7E..0x762CBF) and any other target second (0x762CD1..0x762D0E), so against
 * a vehicle the near end is the target and the far end the muzzle; against
 * anything else it is the other way round. The far end alone is lifted by 50
 * leptons, for wave types 0 and 3 (0x7624A4).
 *
 * Animation (WaveClass::UpdateWave @0x762AF0, run once a frame from
 * WaveClass::Update @0x760F50). MatrixScale1 grows 0 -> 1 by 0.05 a frame while
 * the wave is travelling, and the two far corners are lerped along the beam by
 * it (0x762DBC): the band extends from the near end to the far end over 20
 * frames. Once ShouldEnd is set the near corners follow at the same rate
 * (0x762EBB), and the wave destroys itself when they catch up. WaveEC starts at 100, drops one a frame in
 * Update, and for the Magnetron alone is reset to 64 on reaching 20 instead of
 * ending the wave - which is why the magnetic beam lives as long as the firer
 * keeps its target while a laser wave dies after 80 frames.
 *
 * Lifetime is a LINK, not a shot (WaveClass::Update @0x760F50). While the wave
 * travels, every frame recomputes the quad from the firer's live muzzle
 * (GetFLH) to the target's live coords; the wave sets IsTraveling = 0 and
 * ShouldEnd = 1 the moment `!Target || !Owner || Owner->Target != this->Target`,
 * and from then on the geometry is frozen while the near pair catches up. That
 * is what a `MagneticWaveLink` models here: one band per firer that stands for
 * the whole attack and retracts only when the attack ends.
 *
 * Fill (WaveClass::Draw slot @0x75F9F0 case 3 -> 0x7602E0, per pixel 0x760190).
 * The quad is scanline-filled; each pixel is looked up in a 300x300 table of
 * round(sqrt(row^2 + col^2)) built at 0x75F020 - the radial distance in screen
 * pixels from the wave's Location, which Draw_Magnetic sets to the near end
 * (0x7625CF, SetLocation) - and that distance, offset by WaveEC, in
 * a 496-entry table of round(sin(i * 0.1) * 12 + 0.49). The absolute value of
 * that, clamped to 9, is a level 0..9 which picks a brightness multiplier
 * m = 110 + 8 * level (the table at 0x75F020 steps `for (m = 110; m < 214;
 * m += 8)`). The pixel written is the BACKGROUND pixel, brightened per channel
 * by red * (1 + m/512), green unchanged, blue * (1 + m/64), each clamped at
 * 255: the wave has no colour and no palette of its own, and MagnaBeamColor is
 * never read by it (its one reader in the binary is the RadBeam eruption
 * @0x6FD620). Reproduced here as a multiplicative blend against whatever is
 * already in the framebuffer, which is the same operation.
 *
 * Depth (0x7602E0). Each scanline reads the Z buffer and never writes it: a
 * pixel is scaled only where `ZBuffer > CurrentBaseZ - row - ZCoordToScreenY(Z)
 * - 2`, with Z the height stored at WaveClass+0xBC. That threshold is the depth
 * of a horizontal plane at Z, raised two screen rows, and it does not depend on
 * the height of the quad at that pixel. So the band scales what lies below the
 * plane and leaves what stands above it. Z is the height of the near end
 * (0x7625B2), without the far end's lift.
 */

/** Half-width of the band in leptons - table row 3 at 0xB45CA0, both ends. */
export const MAGNETIC_WAVE_HALF_WIDTH = 50;

/**
 * WaveClass::ctor @0x75E950 returns without registering the wave when the
 * ground distance between the two coords is under 240 leptons, so a magnetic
 * beam shorter than that is drawn not at all.
 */
export const MAGNETIC_WAVE_MIN_LENGTH = 240;

/** Draw_Magnetic raises its second argument by 50 leptons for wave types 0 and 3. */
const FAR_END_LIFT = 50;

/**
 * The `- 2` of the Z test at 0x7602E0, in world height: two screen rows, at the
 * 15 rows one cell level spans.
 */
export const MAGNETIC_WAVE_Z_BIAS = 2 * Coords.tileHeightToWorld(1) / (Coords.ISO_TILE_SIZE / 2);

/** UpdateWave advances MatrixScale1/2 by 0.05 a frame - 20 frames end to end. */
const PROGRESS_PER_FRAME = 0.05;

/** Frames the band needs to reach the target, and to retract once ending. */
export const MAGNETIC_WAVE_EXTEND_FRAMES = 1 / PROGRESS_PER_FRAME;

/** WaveEC out of the ctor, and the value it is reset to on reaching 20. */
const WAVE_EC_START = 100;
const WAVE_EC_RESET = 64;
const WAVE_EC_END = 20;

/**
 * View-space units per retail screen pixel. The ripple's distance is counted in
 * screen pixels (0x7602E0 indexes round(sqrt(row^2 + col^2)) from the near end's
 * screen point), and WorldScene.getCameraParams makes one zoom-1 viewport pixel
 * span this many view units. A rigid view matrix keeps the offset in these
 * units; the zoom and the device pixel ratio only act in the projection and the
 * canvas, so the rings keep retail's spacing in a zoomed or HiDPI view.
 */
const VIEW_UNITS_PER_PIXEL = Coords.COS_ISO_CAMERA_BETA * Coords.ISO_WORLD_SCALE;

/**
 * The band sits above the ground layers (MapTileLayer -2, MapSurface 5) and
 * below the overlay lines and the shroud, so everything it may scale is already
 * in the framebuffer and in the depth buffer when it draws.
 * SPEC-MAG-90 places later Air units and Top units after the band.
 * ceiling: projectiles and animations still rely on the depth plane alone.
 * Give their renderers Air and Top slots to cover those too.
 */

// The camera is orthographic, so the point of the plane under a vertex is an
// affine function of the vertex and its depth interpolates exactly; so does the
// vertex's screen offset from the near end.
const VERTEX_SHADER = `
uniform float uDepthHeight;
uniform vec3 uOrigin;
varying vec2 vScreenOffset;
varying float vPlaneDepth;
void main() {
    vScreenOffset = (modelViewMatrix * vec4(position - uOrigin, 0.0)).xy;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec3 forward = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
    vec3 onPlane = world.xyz + forward * ((uDepthHeight - world.y) / forward.y);
    vec4 planeClip = projectionMatrix * viewMatrix * vec4(onPlane, 1.0);
    vPlaneDepth = 0.5 * planeClip.z / planeClip.w + 0.5;
    gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// Mirrors Voxel_BlendColor @0x760190: level = |trunc(sin((WaveEC + d) * 0.1) * 12
// + 0.49)| clamped to 9, d = round(screen pixels from the near end) as in
// distTable, m = 110 + 8 * level, and the background is scaled per channel by
// magneticWaveGain(level). The mesh is drawn twice with dst * (1 + s), so each
// pass carries s = sqrt(gain) - 1 and the pair lands on dst * gain.
// Retail also samples the background pixel displaced 0-2 px along the beam's
// facing; that displacement is NOT modelled here - it needs a readback of the
// framebuffer this renderer does not keep, and it shifts the sampled pixel
// rather than its brightness.
const FRAGMENT_SHADER = `
uniform float uPhase;
uniform float uViewUnitsPerPixel;
varying vec2 vScreenOffset;
varying float vPlaneDepth;
void main() {
    float d = floor(length(vScreenOffset) / uViewUnitsPerPixel + 0.5);
    float s = sin((uPhase + d) * 0.1) * 12.0 + 0.49;
    float level = min(floor(abs(s)), 9.0);
    float m = 110.0 + 8.0 * level;
    vec3 gain = vec3(1.0 + m / 512.0, 1.0, 1.0 + m / 64.0);
    gl_FragColor = vec4(sqrt(gain) - 1.0, 1.0);
    gl_FragDepth = vPlaneDepth;
}
`;

/**
 * The per-channel factor retail multiplies the background by at ripple level
 * 0..9 - red * (1 + m/512), green untouched, blue * (1 + m/64), m = 110 + 8 *
 * level. The `(char)` cast on the blue term in the decompile is unresolved; this
 * ships the plain linear gain, clamped by the framebuffer itself.
 */
export function magneticWaveGain(level: number): [number, number, number] {
    const m = 110 + 8 * Math.min(Math.max(level, 0), 9);
    return [1 + m / 512, 1, 1 + m / 64];
}

export interface MagneticWaveCorners {
    startSide1: THREE.Vector3;
    startSide2: THREE.Vector3;
    endSide1: THREE.Vector3;
    endSide2: THREE.Vector3;
}

export interface MagneticWaveEndpoints {
    /** Draw_Magnetic's first argument: the band grows from it, and its height is the depth plane. */
    near: THREE.Vector3;
    /** Draw_Magnetic's second argument: the end that takes the 50-lepton lift. */
    far: THREE.Vector3;
}

/**
 * What keeps the band alive: the two live ends in retail's argument order, plus
 * the predicate WaveClass::Update tests every frame. A wave with no link stands
 * until someone calls `requestEnd` on it.
 */
export interface MagneticWaveLink {
    endpoints(): MagneticWaveEndpoints | undefined;
    alive(): boolean;
}

/**
 * The four corners Draw_Magnetic writes, for a band running from `start` to
 * `end` between the two progress fractions the animation holds. The width is
 * horizontal (retail rotates the quad about the vertical axis only) and each
 * pair sits at the height of the point it was lerped to.
 */
export function magneticWaveCorners(start: THREE.Vector3, end: THREE.Vector3, halfWidth: number, tail: number, head: number): MagneticWaveCorners {
    const axisX = end.x - start.x;
    const axisZ = end.z - start.z;
    const groundLength = Math.sqrt(axisX * axisX + axisZ * axisZ);
    // A band with no ground length has no side to offset to; retail cannot reach
    // this because the ctor refuses a wave under MAGNETIC_WAVE_MIN_LENGTH.
    const scale = groundLength > 0 ? halfWidth / groundLength : 0;
    const perp = new THREE.Vector3(-axisZ * scale, 0, axisX * scale);
    const tailPoint = start.clone().lerp(end, tail);
    const headPoint = start.clone().lerp(end, head);
    return {
        startSide1: tailPoint.clone().sub(perp),
        startSide2: tailPoint.clone().add(perp),
        endSide1: headPoint.clone().sub(perp),
        endSide2: headPoint.clone().add(perp),
    };
}

/** The ground distance retail measures before it agrees to create a wave. */
export function magneticWaveFits(start: THREE.Vector3, end: THREE.Vector3): boolean {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    return Math.sqrt(dx * dx + dz * dz) >= MAGNETIC_WAVE_MIN_LENGTH;
}

interface Container {
    remove(item: MagneticWaveFx): void;
}

export class MagneticWaveFx {
    private nearPos: THREE.Vector3;
    private farPos: THREE.Vector3;
    private gameSpeed: { value: number };
    private link?: MagneticWaveLink;
    private container?: Container;
    private group?: THREE.Group;
    private material?: THREE.ShaderMaterial;
    private positions = new Float32Array(12);
    private firstUpdateMillis?: number;
    private ending = false;
    private endFrames?: number;
    private head = 0;
    private tail = 0;
    private waveEc = WAVE_EC_START;
    private finished = false;
    private onDisposed?: () => void;

    /**
     * With a `link` the wave is retail's: it re-reads the two endpoints every
     * frame while travelling and ends itself the frame the link stops being
     * alive. Without one it stands until someone calls `requestEnd`.
     */
    constructor(nearPos: THREE.Vector3, farPos: THREE.Vector3, gameSpeed: {
        value: number;
    }, link?: MagneticWaveLink, private readonly bands: Iterable<MagneticWaveFx> = []) {
        this.nearPos = nearPos.clone();
        this.farPos = farPos.clone();
        this.farPos.y += FAR_END_LIFT;
        this.gameSpeed = gameSpeed;
        this.link = link;
    }

    setContainer(container: Container): void {
        this.container = container;
    }

    /** Called once the wave is gone, so its owner can drop its reference. */
    setOnDispose(callback: () => void): void {
        this.onDisposed = callback;
    }

    get3DObject(): THREE.Group | undefined {
        return this.group;
    }

    create3DObject(): void {
        if (!this.group) {
            this.group = this.createObject();
            this.group.name = "fx_magwave";
        }
    }

    /** Retail's ShouldEnd: the near end catches up and the wave then dies. */
    requestEnd(): void {
        this.ending = true;
    }

    isFinished(): boolean {
        return this.finished;
    }

    /** Retail's WaveEC, which doubles as the phase of the per-pixel ripple. */
    getPhase(): number {
        return this.waveEc;
    }

    get sortingOrigin(): Readonly<THREE.Vector3> {
        // Units can update before this effect. Use this frame's endpoint until
        // retraction freezes the geometry at its last drawn position.
        return !this.ending && this.link?.alive() ? this.link.endpoints()?.near ?? this.nearPos : this.nearPos;
    }

    getProgress(): { head: number; tail: number } {
        return { head: this.head, tail: this.tail };
    }

    /** The two coords the quad is currently built from; frozen once ending. */
    getEndpoints(): MagneticWaveEndpoints {
        return { near: this.nearPos.clone(), far: this.farPos.clone() };
    }

    update(timeMillis: number): void {
        if (this.firstUpdateMillis === undefined) {
            this.firstUpdateMillis = timeMillis;
        }
        const elapsedSeconds = (timeMillis - this.firstUpdateMillis) / 1000;
        const frames = elapsedSeconds * GameSpeed.BASE_TICKS_PER_SECOND * this.gameSpeed.value;
        if (!this.ending && this.link) {
            const endpoints = this.link.alive() ? this.link.endpoints() : undefined;
            if (endpoints) {
                this.nearPos.copy(endpoints.near);
                this.farPos.set(endpoints.far.x, endpoints.far.y + FAR_END_LIFT, endpoints.far.z);
            }
            else {
                this.requestEnd();
            }
        }
        if (this.ending) {
            if (this.endFrames === undefined) {
                this.endFrames = frames;
            }
            this.tail = Math.min(1, (frames - this.endFrames) * PROGRESS_PER_FRAME);
        }
        else {
            this.head = Math.min(1, frames * PROGRESS_PER_FRAME);
        }
        this.waveEc = this.countDownWaveEc(frames);
        if (this.ending && this.tail >= this.head) {
            this.removeAndDispose();
            return;
        }
        this.writeCorners();
    }

    removeAndDispose(): void {
        this.finished = true;
        this.container?.remove(this);
        this.dispose();
    }

    dispose(): void {
        if (this.group) {
            const mesh = this.group.children[0] as THREE.Mesh;
            mesh.geometry.dispose();
        }
        this.material?.dispose();
        this.onDisposed?.();
        this.onDisposed = undefined;
    }

    /**
     * WaveClass::Update drops WaveEC a frame from 100; UpdateWave resets it to
     * 64 whenever it reaches 20, so the magnetic wave cycles instead of expiring.
     */
    private countDownWaveEc(frames: number): number {
        const firstLeg = WAVE_EC_START - WAVE_EC_END;
        if (frames < firstLeg) {
            return WAVE_EC_START - frames;
        }
        const cycle = WAVE_EC_RESET - WAVE_EC_END;
        return WAVE_EC_RESET - ((frames - firstLeg) % cycle);
    }

    private createObject(): THREE.Group {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
        geometry.setIndex([0, 1, 2, 2, 1, 3]);
        const material = new THREE.ShaderMaterial({
            uniforms: {
                uOrigin: { value: this.nearPos.clone() },
                uPhase: { value: this.waveEc },
                uViewUnitsPerPixel: { value: VIEW_UNITS_PER_PIXEL },
                uDepthHeight: { value: this.nearPos.y + MAGNETIC_WAVE_Z_BIAS },
            },
            vertexShader: VERTEX_SHADER,
            fragmentShader: FRAGMENT_SHADER,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            // dst * s + dst * 1 = dst * (1 + s): retail scales the background it
            // covers rather than laying colour over it.
            blending: THREE.CustomBlending,
            blendEquation: THREE.AddEquation,
            blendSrc: THREE.DstColorFactor,
            blendDst: THREE.OneFactor,
        });
        this.material = material;
        this.writeCorners();
        const group = new THREE.Group();
        // Two draws of the same quad and material: (1 + s) applied twice is the
        // gain retail applies once, without a float render target to square in.
        const order = waveDrawSlot(this, this.bands);
        for (let i = 0; i < 2; i++) {
            const mesh = new THREE.Mesh(geometry, material);
            mesh.renderOrder = order;
            group.add(mesh);
        }
        // Three sorts groupOrder first. Keep it at zero so unit and wave meshes interleave.
        return group;
    }

    private writeCorners(): void {
        const corners = magneticWaveCorners(this.nearPos, this.farPos, MAGNETIC_WAVE_HALF_WIDTH, this.tail, this.head);
        const points = [corners.startSide1, corners.startSide2, corners.endSide1, corners.endSide2];
        for (let i = 0; i < points.length; i++) {
            this.positions[3 * i] = points[i].x;
            this.positions[3 * i + 1] = points[i].y;
            this.positions[3 * i + 2] = points[i].z;
        }
        if (this.group) {
            const order = waveDrawSlot(this, this.bands);
            for (const mesh of this.group.children) mesh.renderOrder = order;
            const geometry = (this.group.children[0] as THREE.Mesh).geometry;
            (geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
            const uniforms = this.material!.uniforms;
            uniforms.uOrigin.value.copy(this.nearPos);
            uniforms.uPhase.value = this.waveEc;
            uniforms.uDepthHeight.value = this.nearPos.y + MAGNETIC_WAVE_Z_BIAS;
        }
    }
}
