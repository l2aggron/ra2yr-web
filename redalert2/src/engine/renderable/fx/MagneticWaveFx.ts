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
 * pair is the far (target) end and the second pair the near (firer) end. Rows 0
 * to 2 therefore inset their band by 27-34 leptons at each end; row 3, the
 * Magnetron, does not - its band runs the whole way, with a constant half-width
 * of 50 leptons and no taper at all. Draw_Magnetic builds the quad in beam-local
 * space, interpolates the corner heights between the two endpoints, rotates it
 * about the vertical by the beam's ground angle and projects the corners into
 * MagPoints[4] (WaveEndSide1, WaveEndSide2, WaveStartSide2, WaveStartSide1). It
 * also lifts the firer end by 50 leptons, for wave types 0 and 3 only.
 *
 * Animation (WaveClass::UpdateWave @0x762AF0, run once a frame from
 * WaveClass::Update @0x760F50). MatrixScale1 grows 0 -> 1 by 0.05 a frame while
 * the wave is travelling, and the two far corners are lerped along the beam by
 * it: the band extends from the muzzle to the target over 20 frames. Once
 * ShouldEnd is set the near corners follow at the same rate, and the wave
 * destroys itself when they catch up. WaveEC starts at 100, drops one a frame in
 * Update, and for the Magnetron alone is reset to 64 on reaching 20 instead of
 * ending the wave - which is why the magnetic beam lives as long as the firer
 * keeps its target while a laser wave dies after 80 frames.
 *
 * Fill (WaveClass::Draw slot @0x75F9F0 case 3 -> 0x7602E0, per pixel 0x760190).
 * The quad is scanline-filled; each pixel is looked up in a 300x300 table of
 * round(sqrt(row^2 + col^2)) built at 0x75F020 - the radial distance in screen
 * pixels from the wave's start point - and that distance, offset by WaveEC, in
 * a 496-entry table of round(sin(i * 0.1) * 12 + 0.49). The absolute value of
 * that, clamped to 9, is a level 0..9 which picks a brightness multiplier from
 * 110 + 8 * level and a sampling offset of 0..2 pixels along the beam's facing.
 * The pixel written is the BACKGROUND pixel, displaced by that offset and
 * brightened by that multiplier: the wave has no colour and no palette of its
 * own, and MagnaBeamColor is never read (it is read at exactly one site in the
 * binary, the RadBeam eruption @0x6FD620). Reproduced here as an additive band
 * carrying the ripple, because a true background refraction needs a render
 * target this renderer does not keep; the tint stays MagnaBeamColor, which is
 * this engine's deliberate stand-in for a colour retail does not name.
 */

/** Half-width of the band in leptons - table row 3 at 0xB45CA0, both ends. */
export const MAGNETIC_WAVE_HALF_WIDTH = 50;

/**
 * WaveClass::ctor @0x75E950 returns without registering the wave when the
 * ground distance between the two coords is under 240 leptons, so a magnetic
 * beam shorter than that is drawn not at all.
 */
export const MAGNETIC_WAVE_MIN_LENGTH = 240;

/** Draw_Magnetic raises the firer end by 50 leptons for wave types 0 and 3. */
const MUZZLE_LIFT = 50;

/** UpdateWave advances MatrixScale1/2 by 0.05 a frame - 20 frames end to end. */
const PROGRESS_PER_FRAME = 0.05;

/** Frames the band needs to reach the target, retail's shot-shaped hold. */
export const MAGNETIC_WAVE_EXTEND_FRAMES = 1 / PROGRESS_PER_FRAME;

/** WaveEC out of the ctor, and the value it is reset to on reaching 20. */
const WAVE_EC_START = 100;
const WAVE_EC_RESET = 64;
const WAVE_EC_END = 20;

/**
 * Leptons per retail screen pixel, so the ripple keeps the wavelength it has in
 * the original (the sine table is indexed in screen pixels) whatever the zoom.
 */
const LEPTONS_PER_PIXEL = Coords.ISO_WORLD_SCALE;

const VERTEX_SHADER = `
varying vec3 vWorldPos;
void main() {
    vWorldPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * How much of the tint the brightest ring adds. Retail multiplies the terrain it
 * covers (up to ~3.8x in one channel); an additive band that reached 1.0 would
 * clip to flat white over dark ground and swallow the ripple, so the peak sits
 * below saturation and the ratio between ring and trough is what carries.
 */
const BAND_STRENGTH = 0.8;

// Mirrors Voxel_BlendColor @0x760190: level = |trunc(sin(d * 0.1) * 12 + 0.49)|
// clamped to 9, brightness = 110 + 8 * level. |trunc(s)| is floor(|s|), and the
// multiplier is normalised against its own peak (182) because retail scales the
// background where this scales an additive band.
const FRAGMENT_SHADER = `
uniform vec3 uColor;
uniform vec3 uOrigin;
uniform float uPhase;
uniform float uLeptonsPerPixel;
uniform float uStrength;
varying vec3 vWorldPos;
void main() {
    float d = length(vWorldPos - uOrigin) / uLeptonsPerPixel;
    float s = sin((uPhase + d) * 0.1) * 12.0 + 0.49;
    float level = min(floor(abs(s)), 9.0);
    float intensity = (110.0 + 8.0 * level) / 182.0;
    gl_FragColor = vec4(uColor, intensity * uStrength);
}
`;

export interface MagneticWaveCorners {
    startSide1: THREE.Vector3;
    startSide2: THREE.Vector3;
    endSide1: THREE.Vector3;
    endSide2: THREE.Vector3;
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
    private sourcePos: THREE.Vector3;
    private targetPos: THREE.Vector3;
    private color: THREE.Color;
    private gameSpeed: { value: number };
    private holdSeconds: number;
    private container?: Container;
    private mesh?: THREE.Mesh;
    private positions = new Float32Array(12);
    private firstUpdateMillis?: number;
    private ending = false;
    private endFrames?: number;
    private head = 0;
    private tail = 0;
    private waveEc = WAVE_EC_START;
    private finished = false;

    /**
     * `holdSeconds` of 0 makes the wave persistent, the way retail's magnetic
     * wave outlives its own WaveEC: it extends and then stays until whoever
     * created it calls `requestEnd`. Any other value is how long the band holds
     * before the near end starts catching up - a shot rather than a link.
     */
    constructor(sourcePos: THREE.Vector3, targetPos: THREE.Vector3, color: THREE.Color, gameSpeed: {
        value: number;
    }, holdSeconds: number) {
        this.sourcePos = sourcePos.clone();
        this.sourcePos.y += MUZZLE_LIFT;
        this.targetPos = targetPos.clone();
        this.color = color;
        this.gameSpeed = gameSpeed;
        this.holdSeconds = holdSeconds;
    }

    setContainer(container: Container): void {
        this.container = container;
    }

    get3DObject(): THREE.Mesh | undefined {
        return this.mesh;
    }

    create3DObject(): void {
        if (!this.mesh) {
            this.mesh = this.createObject();
            this.mesh.name = "fx_magwave";
        }
    }

    updateEndpoints(sourcePos: THREE.Vector3, targetPos: THREE.Vector3): void {
        this.sourcePos.set(sourcePos.x, sourcePos.y + MUZZLE_LIFT, sourcePos.z);
        this.targetPos.copy(targetPos);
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

    getProgress(): { head: number; tail: number } {
        return { head: this.head, tail: this.tail };
    }

    update(timeMillis: number): void {
        if (this.firstUpdateMillis === undefined) {
            this.firstUpdateMillis = timeMillis;
        }
        const elapsedSeconds = (timeMillis - this.firstUpdateMillis) / 1000;
        const frames = elapsedSeconds * GameSpeed.BASE_TICKS_PER_SECOND * this.gameSpeed.value;
        if (this.holdSeconds && elapsedSeconds >= this.holdSeconds) {
            this.requestEnd();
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
            this.finished = true;
            this.container?.remove(this);
            this.dispose();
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
        if (this.mesh) {
            this.mesh.geometry.dispose();
            (this.mesh.material as THREE.Material).dispose();
        }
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

    private createObject(): THREE.Mesh {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
        geometry.setIndex([0, 1, 2, 2, 1, 3]);
        const material = new THREE.ShaderMaterial({
            uniforms: {
                uColor: { value: this.color.clone() },
                uOrigin: { value: this.sourcePos.clone() },
                uPhase: { value: this.waveEc },
                uLeptonsPerPixel: { value: LEPTONS_PER_PIXEL },
                uStrength: { value: BAND_STRENGTH },
            },
            vertexShader: VERTEX_SHADER,
            fragmentShader: FRAGMENT_SHADER,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            blending: THREE.AdditiveBlending,
            // The band lies flat and its target end sits on the ground when the
            // victim is a building, so it needs pulling out of the terrain's
            // depth range rather than fighting it.
            polygonOffset: true,
            polygonOffsetFactor: -4,
            polygonOffsetUnits: -4,
        });
        this.writeCorners();
        return new THREE.Mesh(geometry, material);
    }

    private writeCorners(): void {
        const corners = magneticWaveCorners(this.sourcePos, this.targetPos, MAGNETIC_WAVE_HALF_WIDTH, this.tail, this.head);
        const points = [corners.startSide1, corners.startSide2, corners.endSide1, corners.endSide2];
        for (let i = 0; i < points.length; i++) {
            this.positions[3 * i] = points[i].x;
            this.positions[3 * i + 1] = points[i].y;
            this.positions[3 * i + 2] = points[i].z;
        }
        if (this.mesh) {
            (this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
            const uniforms = (this.mesh.material as THREE.ShaderMaterial).uniforms;
            uniforms.uOrigin.value.copy(this.sourcePos);
            uniforms.uPhase.value = this.waveEc;
        }
    }
}
