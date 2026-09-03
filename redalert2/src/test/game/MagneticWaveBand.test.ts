import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import {
    MagneticWaveFx,
    MAGNETIC_WAVE_EXTEND_FRAMES,
    MAGNETIC_WAVE_HALF_WIDTH,
    MAGNETIC_WAVE_MIN_LENGTH,
    magneticWaveCorners,
    magneticWaveFits,
} from '@/engine/renderable/fx/MagneticWaveFx';
import { MagnetBeamPlugin } from '@/engine/renderable/entity/plugin/MagnetBeamPlugin';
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
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), new THREE.Color(1, 1, 1), { value: 1 }, 0);
        fx.create3DObject();
        runFrames(fx, 5);
        expect(fx.getProgress().head).toBeCloseTo(0.25, 6);
        expect(fx.getProgress().tail).toBe(0);
        runFrames(fx, MAGNETIC_WAVE_EXTEND_FRAMES);
        expect(fx.getProgress().head).toBe(1);
        expect(fx.isFinished()).toBe(false);
    });

    test('AC-4: the phase is WaveEC - one a frame from 100, resetting to 64 at 20', () => {
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), new THREE.Color(1, 1, 1), { value: 1 }, 0);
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

    test('AC-5: a persistent wave holds until it is ended, then retracts and removes itself', () => {
        const scene = fakeScene();
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), new THREE.Color(1, 1, 1), { value: 1 }, 0);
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

    test('AC-5: a shot-shaped wave holds for its own duration and then goes', () => {
        const scene = fakeScene();
        const holdSeconds = MAGNETIC_WAVE_EXTEND_FRAMES / GameSpeed.BASE_TICKS_PER_SECOND;
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), new THREE.Color(1, 1, 1), { value: 1 }, holdSeconds);
        fakeRenderableManager(scene).addEffect(fx);
        const frame = runFrames(fx, MAGNETIC_WAVE_EXTEND_FRAMES - 1);
        expect(fx.getProgress().head).toBeCloseTo(0.95, 6);
        expect(scene.objects.size).toBe(1);
        runFrames(fx, 2 * MAGNETIC_WAVE_EXTEND_FRAMES, frame);
        expect(fx.isFinished()).toBe(true);
        expect(scene.objects.size).toBe(0);
    });
});

describe('the hold beam draws the band', () => {
    function scenario(lifterAt: THREE.Vector3, victimAt: THREE.Vector3) {
        const scene = fakeScene();
        const lifter: any = {
            isDestroyed: false,
            position: { worldPosition: lifterAt },
            primaryWeapon: undefined,
        };
        let held: any = lifter;
        const victim: any = {
            isDestroyed: false,
            position: { worldPosition: victimAt },
            magnetizedTrait: { getLifter: () => held },
        };
        const plugin = new MagnetBeamPlugin(victim, [255, 200, 255], { value: 1 });
        plugin.onCreate(fakeRenderableManager(scene));
        return { plugin, scene, letGo: () => { held = undefined; } };
    }

    test('AC-6: a held victim gets one band, named fx_magwave', () => {
        const s = scenario(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0));
        s.plugin.update();
        s.plugin.update();
        expect(s.scene.objects.size).toBe(1);
        const fx: MagneticWaveFx = [...s.scene.objects][0];
        expect(fx.get3DObject()!.name).toBe('fx_magwave');
    });

    test('AC-6: a victim closer than 240 leptons draws nothing at all', () => {
        const s = scenario(new THREE.Vector3(0, 0, 0), new THREE.Vector3(100, 0, 0));
        s.plugin.update();
        expect(s.scene.objects.size).toBe(0);
    });

    test('AC-6: letting go retracts the band instead of blinking it out', () => {
        const s = scenario(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0));
        s.plugin.update();
        const fx: MagneticWaveFx = [...s.scene.objects][0];
        const frame = runFrames(fx, 200);
        s.letGo();
        s.plugin.update();
        expect(s.scene.objects.size).toBe(1);
        expect(fx.isFinished()).toBe(false);
        runFrames(fx, MAGNETIC_WAVE_EXTEND_FRAMES, frame);
        expect(fx.isFinished()).toBe(true);
        expect(s.scene.objects.size).toBe(0);
    });
});
