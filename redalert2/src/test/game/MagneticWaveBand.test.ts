import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import {
    MagneticWaveFx,
    MAGNETIC_WAVE_EXTEND_FRAMES,
    MAGNETIC_WAVE_HALF_WIDTH,
    MAGNETIC_WAVE_MIN_LENGTH,
    magneticWaveCorners,
    magneticWaveFits,
    magneticWaveGain,
} from '@/engine/renderable/fx/MagneticWaveFx';
import { MagnetronWaveRegistry } from '@/engine/renderable/fx/MagnetronWave';
import { GameSpeed } from '@/game/GameSpeed';

// Task yr-magnetron-beam-band: the user asked for the beam the original draws.
// Retail draws an IsMagBeam weapon's beam as a WaveClass of WaveType::Magnetron.
// WaveClass::Draw_Magnetic @0x762070 reads four corner points out of the table
// at 0xB45CA0 (stride 0x30, one row per wave type); row 3 is (0,-50) (0,+50)
// (0,-50) (0,+50) and the beam length is added to the x of the first pair only,
// so the Magnetron's band is a constant 50-lepton half-width strip running the
// whole way from the firer to the victim - no taper, no inset. UpdateWave
// @0x762AF0 lerps the far pair along the beam by MatrixScale1 (+0.05 a frame),
// and once ShouldEnd is set the near pair follows until it catches up and the
// wave dies. WaveEC, the phase of the per-pixel ripple, starts at 100 and drops
// one a frame; for the Magnetron alone it resets to 64 at 20 rather than ending.
//
// Task yr-magnetron-beam-continuity: TechnoClass::Fire @0x6FDD50 creates the
// wave only when the firer has none (`this->Wave == NULL`), and WaveClass::Update
// @0x760F50 ends it when the firer's target is no longer the wave's - so the
// band is one continuous link per firer for as long as the attack lasts, not a
// per-shot flash.

const MILLIS_PER_FRAME = 1000 / GameSpeed.BASE_TICKS_PER_SECOND;

function fakeScene() {
    const objects = new Set<any>();
    return {
        objects,
        add: (fx: any) => objects.add(fx),
        remove: (fx: any) => objects.delete(fx),
    };
}

function fakeRenderableManager(scene: ReturnType<typeof fakeScene>) {
    // Mirrors RenderableManager.addEffect: the container is what an effect takes
    // itself back out of, so scene.objects is the live band count.
    return { addEffect: (fx: any) => { fx.setContainer(scene); fx.create3DObject(); scene.add(fx); } };
}

/** Drives an fx from t=0 for `frames` game frames at speed 1. */
function runFrames(fx: MagneticWaveFx, frames: number, from = 0): number {
    const end = from + frames;
    for (let i = from; i <= end; i++) {
        fx.update(i * MILLIS_PER_FRAME);
    }
    return end;
}

describe('the magnetic wave is retail\'s band, not a hairline', () => {
    test('AC-1: the corners are the firer/victim pair offset 50 leptons across the beam', () => {
        // A beam that runs along +X, so the across-axis is Z.
        const start = new THREE.Vector3(0, 100, 0);
        const end = new THREE.Vector3(1024, 300, 0);
        const c = magneticWaveCorners(start, end, MAGNETIC_WAVE_HALF_WIDTH, 0, 1);
        expect(c.startSide1.x).toBeCloseTo(0, 6);
        expect(c.startSide2.x).toBeCloseTo(0, 6);
        expect(c.endSide1.x).toBeCloseTo(1024, 6);
        expect(c.endSide2.x).toBeCloseTo(1024, 6);
        // Half-width 50 to each side at BOTH ends: row 3 of 0xB45CA0 has no taper.
        expect(c.startSide1.z).toBeCloseTo(-50, 6);
        expect(c.startSide2.z).toBeCloseTo(50, 6);
        expect(c.endSide1.z).toBeCloseTo(-50, 6);
        expect(c.endSide2.z).toBeCloseTo(50, 6);
        // The width is horizontal, and each pair keeps the height of its own end.
        expect(c.startSide1.y).toBeCloseTo(100, 6);
        expect(c.startSide2.y).toBeCloseTo(100, 6);
        expect(c.endSide1.y).toBeCloseTo(300, 6);
        expect(c.endSide2.y).toBeCloseTo(300, 6);
    });

    test('AC-1: a diagonal beam offsets perpendicular to its own ground axis', () => {
        const start = new THREE.Vector3(0, 0, 0);
        const end = new THREE.Vector3(600, 0, 600);
        const c = magneticWaveCorners(start, end, MAGNETIC_WAVE_HALF_WIDTH, 0, 1);
        const across = c.startSide2.clone().sub(c.startSide1);
        expect(across.length()).toBeCloseTo(2 * MAGNETIC_WAVE_HALF_WIDTH, 6);
        expect(across.dot(end.clone().sub(start))).toBeCloseTo(0, 6);
        expect(across.y).toBeCloseTo(0, 6);
        // Both ends carry the same offset - the band is parallel-sided.
        expect(c.endSide2.clone().sub(c.endSide1).distanceTo(across)).toBeCloseTo(0, 6);
    });

    test('AC-1: head and tail fractions move the band along the beam', () => {
        const start = new THREE.Vector3(0, 0, 0);
        const end = new THREE.Vector3(1000, 0, 0);
        const c = magneticWaveCorners(start, end, MAGNETIC_WAVE_HALF_WIDTH, 0.25, 0.75);
        expect(c.startSide1.x).toBeCloseTo(250, 6);
        expect(c.endSide1.x).toBeCloseTo(750, 6);
    });

    test('AC-2: WaveClass::ctor refuses a wave under 240 leptons of ground distance', () => {
        const start = new THREE.Vector3(0, 0, 0);
        expect(magneticWaveFits(start, new THREE.Vector3(MAGNETIC_WAVE_MIN_LENGTH - 1, 0, 0))).toBe(false);
        expect(magneticWaveFits(start, new THREE.Vector3(MAGNETIC_WAVE_MIN_LENGTH, 0, 0))).toBe(true);
        // Height does not count: retail measures the 2D distance.
        expect(magneticWaveFits(start, new THREE.Vector3(0, 5000, 0))).toBe(false);
    });

    test('AC-3: the band extends over 20 frames and then stands at full length', () => {
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), { value: 1 });
        fx.create3DObject();
        runFrames(fx, 5);
        expect(fx.getProgress().head).toBeCloseTo(0.25, 6);
        expect(fx.getProgress().tail).toBe(0);
        runFrames(fx, MAGNETIC_WAVE_EXTEND_FRAMES);
        expect(fx.getProgress().head).toBe(1);
        expect(fx.isFinished()).toBe(false);
    });

    test('AC-4: the phase is WaveEC - one a frame from 100, resetting to 64 at 20', () => {
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), { value: 1 });
        fx.create3DObject();
        fx.update(0);
        expect(fx.getPhase()).toBe(100);
        runFrames(fx, 1);
        expect(fx.getPhase()).toBeCloseTo(99, 6);
        runFrames(fx, 30);
        expect(fx.getPhase()).toBeCloseTo(70, 6);
        // 80 frames in it would have hit 20; the Magnetron's wave resets to 64.
        runFrames(fx, 80);
        expect(fx.getPhase()).toBeCloseTo(64, 6);
        runFrames(fx, 90);
        expect(fx.getPhase()).toBeCloseTo(54, 6);
    });

    test('AC-5: a linkless wave holds until it is ended, then retracts and removes itself', () => {
        const scene = fakeScene();
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), { value: 1 });
        fakeRenderableManager(scene).addEffect(fx);
        let frame = runFrames(fx, 200);
        expect(scene.objects.size).toBe(1);
        expect(fx.getProgress().head).toBe(1);
        fx.requestEnd();
        frame = runFrames(fx, 10, frame);
        expect(fx.getProgress().tail).toBeCloseTo(0.5, 6);
        expect(scene.objects.size).toBe(1);
        runFrames(fx, MAGNETIC_WAVE_EXTEND_FRAMES, frame);
        expect(fx.isFinished()).toBe(true);
        expect(scene.objects.size).toBe(0);
    });
});

// --- yr-magnetron-beam-continuity ------------------------------------------

const MUZZLE = new THREE.Vector3(0, 0, 0);
const VICTIM = new THREE.Vector3(1000, 0, 0);

function fakeTarget(obj: any, tile: any, at: THREE.Vector3) {
    return { obj, tile, getWorldCoords: () => at };
}

function scenario() {
    const scene = fakeScene();
    const manager = fakeRenderableManager(scene);
    const registry = new MagnetronWaveRegistry();
    const tile = { rx: 5, ry: 5 };
    const victim: any = { isDestroyed: false, position: { worldPosition: VICTIM.clone() } };
    const target = fakeTarget(victim, tile, victim.position.worldPosition);
    const firer: any = {
        isSpawned: true,
        isDestroyed: false,
        position: { worldPosition: MUZZLE.clone() },
        primaryWeapon: undefined,
        attackTrait: { currentTarget: target },
    };
    const shoot = () => {
        const fx = registry.acquire(firer, firer.attackTrait.currentTarget ?? target, MUZZLE.clone(), { value: 1 });
        if (fx) {
            manager.addEffect(fx);
        }
        return fx;
    };
    return { scene, registry, firer, victim, target, tile, shoot };
}

describe('one band per firer, for as long as the attack lasts', () => {
    test('AC-1/AC-5: a second shot while the firer\'s wave lives creates no new wave', () => {
        const s = scenario();
        const first = s.shoot();
        expect(first).toBeDefined();
        expect(s.scene.objects.size).toBe(1);
        // Retail's gate is `Weapon->IsMagBeam && this->Wave == NULL`.
        expect(s.shoot()).toBeUndefined();
        expect(s.scene.objects.size).toBe(1);
        // Every tick of the first 40 holds exactly one band, re-firing throughout.
        for (let frame = 0; frame <= 40; frame++) {
            first!.update(frame * MILLIS_PER_FRAME);
            expect(s.shoot()).toBeUndefined();
            expect(s.scene.objects.size).toBe(1);
        }
    });

    test('AC-1: the wave outlives 40 frames while the firer keeps its target', () => {
        const s = scenario();
        const fx = s.shoot()!;
        runFrames(fx, 200);
        expect(fx.isFinished()).toBe(false);
        expect(s.scene.objects.size).toBe(1);
        expect(fx.getProgress().head).toBe(1);
        expect(fx.getProgress().tail).toBe(0);
    });

    test('AC-2: clearing the target retracts the band over 20 frames and removes it', () => {
        const s = scenario();
        const fx = s.shoot()!;
        const frame = runFrames(fx, 60);
        s.firer.attackTrait.currentTarget = undefined;
        const after = runFrames(fx, 10, frame);
        expect(fx.getProgress().tail).toBeCloseTo(0.5, 6);
        expect(fx.isFinished()).toBe(false);
        runFrames(fx, MAGNETIC_WAVE_EXTEND_FRAMES, after);
        expect(fx.isFinished()).toBe(true);
        expect(s.scene.objects.size).toBe(0);
    });

    test('AC-2: retargeting, a dead firer and a dead victim each end the band', () => {
        const breakers = [
            (s: ReturnType<typeof scenario>) => {
                s.firer.attackTrait.currentTarget = fakeTarget({ isDestroyed: false }, { rx: 9, ry: 9 }, VICTIM.clone());
            },
            (s: ReturnType<typeof scenario>) => { s.firer.isDestroyed = true; },
            (s: ReturnType<typeof scenario>) => { s.victim.isDestroyed = true; },
        ];
        for (const breakLink of breakers) {
            const s = scenario();
            const fx = s.shoot()!;
            const frame = runFrames(fx, 60);
            breakLink(s);
            runFrames(fx, 2 * MAGNETIC_WAVE_EXTEND_FRAMES, frame);
            expect(fx.isFinished()).toBe(true);
            expect(s.scene.objects.size).toBe(0);
        }
    });

    test('AC-2: a wave that has ended no longer blocks the next shot', () => {
        const s = scenario();
        const fx = s.shoot()!;
        const frame = runFrames(fx, 60);
        s.firer.attackTrait.currentTarget = undefined;
        runFrames(fx, 2 * MAGNETIC_WAVE_EXTEND_FRAMES, frame);
        expect(fx.isFinished()).toBe(true);
        s.firer.attackTrait.currentTarget = s.target;
        expect(s.shoot()).toBeDefined();
        expect(s.scene.objects.size).toBe(1);
    });

    test('AC-2: a still-retracting wave blocks the next shot (retail\'s Wave != NULL)', () => {
        const s = scenario();
        const fx = s.shoot()!;
        const frame = runFrames(fx, 60);
        s.firer.attackTrait.currentTarget = undefined;
        runFrames(fx, 4, frame);
        expect(fx.isFinished()).toBe(false);
        s.firer.attackTrait.currentTarget = s.target;
        expect(s.shoot()).toBeUndefined();
    });

    test('AC-2: the endpoints follow the muzzle and the victim, then freeze on ending', () => {
        const s = scenario();
        const fx = s.shoot()!;
        let frame = runFrames(fx, 30);
        s.firer.position.worldPosition.set(120, 0, 0);
        s.victim.position.worldPosition.set(1400, 0, 60);
        frame = runFrames(fx, 1, frame);
        expect(fx.getEndpoints().source.x).toBeCloseTo(120, 6);
        expect(fx.getEndpoints().target.x).toBeCloseTo(1400, 6);
        expect(fx.getEndpoints().target.z).toBeCloseTo(60, 6);
        s.firer.attackTrait.currentTarget = undefined;
        frame = runFrames(fx, 1, frame);
        s.firer.position.worldPosition.set(500, 0, 0);
        s.victim.position.worldPosition.set(2000, 0, 0);
        runFrames(fx, 5, frame);
        // Once ending, UpdateWave stops recomputing the quad from the two coords.
        expect(fx.getEndpoints().source.x).toBeCloseTo(120, 6);
        expect(fx.getEndpoints().target.x).toBeCloseTo(1400, 6);
    });

    test('AC-1: a shot under 240 leptons draws nothing at all', () => {
        const s = scenario();
        s.victim.position.worldPosition.set(100, 0, 0);
        expect(s.shoot()).toBeUndefined();
        expect(s.scene.objects.size).toBe(0);
    });
});

describe('the band is retail\'s background modulation', () => {
    test('AC-6: the per-level gain is (1 + m/512, 1, 1 + m/64), m = 110 + 8 * level', () => {
        expect(magneticWaveGain(0)[0]).toBeCloseTo(1.21484375, 6);
        expect(magneticWaveGain(0)[1]).toBe(1);
        expect(magneticWaveGain(0)[2]).toBeCloseTo(2.71875, 6);
        expect(magneticWaveGain(9)[0]).toBeCloseTo(1.35546875, 6);
        expect(magneticWaveGain(9)[1]).toBe(1);
        expect(magneticWaveGain(9)[2]).toBeCloseTo(3.84375, 6);
    });

    test('AC-6: the band multiplies the background - DstColor/One, drawn twice', () => {
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), { value: 1 });
        fx.create3DObject();
        const group = fx.get3DObject()!;
        expect(group.name).toBe('fx_magwave');
        // dst * (1 + s) per pass, twice, so the pair reaches dst * (1 + s)^2.
        expect(group.children).toHaveLength(2);
        const material = (group.children[0] as THREE.Mesh).material as THREE.ShaderMaterial;
        expect(material.blending).toBe(THREE.CustomBlending);
        expect(material.blendSrc).toBe(THREE.DstColorFactor);
        expect(material.blendDst).toBe(THREE.OneFactor);
        expect(material.depthWrite).toBe(false);
        // No MagnaBeamColor: the wave has no colour of its own in the binary.
        expect(material.uniforms.uColor).toBeUndefined();
    });
});
