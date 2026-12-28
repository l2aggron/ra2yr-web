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
    MAGNETIC_WAVE_Z_BIAS,
} from '@/engine/renderable/fx/MagneticWaveFx';
import { MagnetronWaveRegistry } from '@/engine/renderable/fx/MagnetronWave';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { GameSpeed } from '@/game/GameSpeed';
import { Coords } from '@/game/Coords';
import { WorldScene } from '@/engine/renderable/WorldScene';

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
        expect(fx.getEndpoints().near.x).toBeCloseTo(120, 6);
        expect(fx.getEndpoints().far.x).toBeCloseTo(1400, 6);
        expect(fx.getEndpoints().far.z).toBeCloseTo(60, 6);
        s.firer.attackTrait.currentTarget = undefined;
        frame = runFrames(fx, 1, frame);
        s.firer.position.worldPosition.set(500, 0, 0);
        s.victim.position.worldPosition.set(2000, 0, 0);
        runFrames(fx, 5, frame);
        // Once ending, UpdateWave stops recomputing the quad from the two coords.
        expect(fx.getEndpoints().near.x).toBeCloseTo(120, 6);
        expect(fx.getEndpoints().far.x).toBeCloseTo(1400, 6);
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

    test("AC-6: the shader itself computes retail's gain at every ripple level", () => {
        const fx = new MagneticWaveFx(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1000, 0, 0), { value: 1 });
        fx.create3DObject();
        const material = (fx.get3DObject()!.children[0] as THREE.Mesh).material as THREE.ShaderMaterial;
        const source = material.fragmentShader;
        const mExpression = /float m = ([^;]+);/.exec(source)?.[1];
        const gainExpression = /vec3 gain = vec3\(([^;]+)\);/.exec(source)?.[1];
        const passExpression = /gl_FragColor = vec4\(([^,]+),/.exec(source)?.[1];
        expect(mExpression).toBeDefined();
        expect(gainExpression).toBeDefined();
        expect(passExpression).toBeDefined();
        const evaluate = new Function('level', `const m = ${mExpression}; return [${gainExpression}];`);
        // The pass expression is evaluated per channel, so any rewrite of it is
        // judged by what the two blended draws produce, not by its spelling.
        const pass = new Function('gain', `const sqrt = Math.sqrt; return ${passExpression};`);
        const meshes = fx.get3DObject()!.children.length;
        for (let level = 0; level <= 9; level++) {
            const shaderGain = evaluate(level) as number[];
            const retailGain = magneticWaveGain(level);
            for (let channel = 0; channel < 3; channel++) {
                expect(shaderGain[channel]).toBeCloseTo(retailGain[channel], 6);
                // Each draw blends dst * (1 + s); the group's draws together must land on the gain.
                const s = pass(shaderGain[channel]) as number;
                expect((1 + s) ** meshes).toBeCloseTo(retailGain[channel], 6);
            }
        }
    });

    // 0x7602E0 looks every pixel up in distTable[row][col] = round(sqrt(row^2 +
    // col^2)), row and col counted in screen pixels from the wave's Location,
    // which SetLocation (0x7625CF) puts at the near end. A retail cell is a
    // 60 x 30 px diamond and a cell level is 15 px, so a ground offset of (X, Y)
    // leptons and a height H sit at ((X - Y) * 30/256, (X + Y) * 15/256 - H * 15/level)
    // screen pixels from it. The camera's zoom and the device pixel ratio scale
    // the canvas, not the retail pixel. The varying is built from modelViewMatrix,
    // which carries neither, so the asserted expression is the independence.
    test('AC-6: the ripple distance is in retail screen pixels from the near end', () => {
        const near = new THREE.Vector3(5000, 200, 7000);
        const fx = new MagneticWaveFx(near, new THREE.Vector3(6500, 200, 7000), { value: 1 });
        fx.create3DObject();
        const mesh = fx.get3DObject()!.children[0] as THREE.Mesh;
        const material = mesh.material as THREE.ShaderMaterial;
        const varying = /vScreenOffset = ([^;]+);/.exec(material.vertexShader)?.[1];
        expect(varying).toBe('(modelViewMatrix * vec4(position - uOrigin, 0.0)).xy');
        const distance = /float d = ([^;]+);/.exec(material.fragmentShader)?.[1];
        expect(distance).toBeDefined();
        const evaluate = new Function('vScreenOffset', 'uViewUnitsPerPixel', 'length', 'floor',
            `return ${distance};`);
        const length = (v: { x: number; y: number }) => Math.hypot(v.x, v.y);
        const levelHeight = Coords.tileHeightToWorld(1);
        const retailPixels = (x: number, y: number, h: number) =>
            Math.round(Math.hypot((x - y) * 30 / 256, (x + y) * 15 / 256 - h * 15 / levelHeight));
        // [ground x (retail X), ground z (retail Y), height]
        const offsets: [number, number, number][] = [
            [1000, 0, 0], [0, 1000, 0], [1000, 1000, 0], [1000, -1000, 0], [0, 0, 500], [1500, 0, 320], [-700, 300, 90],
        ];
        const camera = WorldScene.createCamera({ width: 1280, height: 720 });
        camera.position.set(3000, 9000, 4000);
        camera.updateMatrixWorld(true);
        mesh.updateMatrixWorld(true);
        mesh.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
        for (const [x, y, h] of offsets) {
            const offset = new THREE.Vector4(x, h, y, 0).applyMatrix4(mesh.modelViewMatrix);
            const d = evaluate({ x: offset.x, y: offset.y }, material.uniforms.uViewUnitsPerPixel.value,
                length, Math.floor) as number;
            expect({ offset: [x, y, h], d }).toEqual({ offset: [x, y, h], d: retailPixels(x, y, h) });
        }
    });
});

// WaveClass::DrawIt 0x7602E0 reads the Z buffer and never writes it: a pixel is
// scaled only where `ZBuffer > CurrentBaseZ - row - ZCoordToScreenY(+0xBC) - 2`,
// the depth of a horizontal plane at the height stored at +0xBC. UpdateWave
// 0x762AF0 stores the TARGET's coords there when the target is a UnitClass
// (0x762C7E, WhatAmI == 1) and the MUZZLE's for every other target (0x762CEB).
describe("the band is depth-tested as retail's horizontal plane", () => {
    const muzzle = new THREE.Vector3(0, 130, 0);
    const lifted = new THREE.Vector3(1000, 500, 0);

    function linkedWave(obj: any) {
        const firer: any = {
            isSpawned: true,
            isDestroyed: false,
            position: { worldPosition: muzzle.clone() },
            primaryWeapon: undefined,
        };
        const victim = { ...obj, isDestroyed: false, isSpawned: true, position: { worldPosition: lifted.clone() } };
        const target = fakeTarget(victim, { rx: 1, ry: 1 }, victim.position.worldPosition);
        firer.attackTrait = { currentTarget: target };
        const fx = new MagnetronWaveRegistry().acquire(firer, target, muzzle.clone(), { value: 1 })!;
        fx.create3DObject();
        const material = (fx.get3DObject()!.children[0] as THREE.Mesh).material as THREE.ShaderMaterial;
        return { fx, firer, victim, material };
    }

    const planeOf = (material: THREE.ShaderMaterial) => material.uniforms.uDepthHeight.value;

    test("AC-7: a vehicle target puts the plane at the target's height", () => {
        const { fx, material } = linkedWave({ isVehicle: () => true });
        runFrames(fx, 2);
        expect(planeOf(material)).toBeCloseTo(500 + MAGNETIC_WAVE_Z_BIAS, 6);
    });

    test('AC-8: a vehicle off the ground has the same two-row bias, with no airborne branch', () => {
        const { fx, material } = linkedWave({ isVehicle: () => true, zone: ZoneType.Air, tileElevation: 4 });
        runFrames(fx, 2);
        expect(planeOf(material)).toBeCloseTo(500 + MAGNETIC_WAVE_Z_BIAS, 6);
    });

    test('AC-7: a target that is no vehicle puts the plane at the muzzle', () => {
        const { fx, material } = linkedWave({ isVehicle: () => false });
        runFrames(fx, 2);
        expect(planeOf(material)).toBeCloseTo(130 + MAGNETIC_WAVE_Z_BIAS, 6);
    });

    test("AC-7: the plane follows the lifted target, biased by retail's two rows", () => {
        const { fx, victim, material } = linkedWave({ isVehicle: () => true });
        let frame = runFrames(fx, 2);
        expect(material.uniforms.uDepthHeight.value).toBeCloseTo(500 + MAGNETIC_WAVE_Z_BIAS, 6);
        victim.position.worldPosition.y = 320;
        frame = runFrames(fx, 1, frame);
        expect(material.uniforms.uDepthHeight.value).toBeCloseTo(320 + MAGNETIC_WAVE_Z_BIAS, 6);
    });

    test('AC-7: against a building the plane stays at the muzzle', () => {
        const { fx, material } = linkedWave({ isVehicle: () => false });
        runFrames(fx, 2);
        expect(material.uniforms.uDepthHeight.value).toBeCloseTo(130 + MAGNETIC_WAVE_Z_BIAS, 6);
    });

    test('AC-7: the plane freezes with the endpoints once the wave is ending', () => {
        const { fx, firer, victim, material } = linkedWave({ isVehicle: () => true });
        let frame = runFrames(fx, 2);
        firer.attackTrait.currentTarget = undefined;
        frame = runFrames(fx, 1, frame);
        victim.position.worldPosition.y = 40;
        runFrames(fx, 3, frame);
        expect(material.uniforms.uDepthHeight.value).toBeCloseTo(500 + MAGNETIC_WAVE_Z_BIAS, 6);
    });

    test('AC-7: the band reads depth, writes none, and replaces its own with the plane', () => {
        const { material } = linkedWave({ isVehicle: () => true });
        expect(material.depthTest).toBe(true);
        expect(material.depthWrite).toBe(false);
        expect(material.fragmentShader).toContain('gl_FragDepth = vPlaneDepth');
        // gl_FragDepth overrides the rasterised depth, so an offset would be dead config.
        expect(material.polygonOffset).toBe(false);
    });

    test('AC-2: a target that left the map ends the band', () => {
        const { fx, victim } = linkedWave({ isVehicle: () => true });
        const frame = runFrames(fx, 30);
        victim.isSpawned = false;
        runFrames(fx, 2 * MAGNETIC_WAVE_EXTEND_FRAMES, frame);
        expect(fx.isFinished()).toBe(true);
    });
});

// UpdateWave 0x762AF0 passes the two ends to the geometry 0x762070 in an order
// that depends on the target. A UnitClass target goes first (0x762C7E..0x762CBF),
// any other target second (0x762CD1..0x762D0E). The first argument is the end the
// far corners grow away from (0x762DBC), the end the retraction leaves
// (0x762EBB), the ripple's origin (+0xCC, 0x76260F) and the depth plane (+0xBC).
// The second argument takes the +50 lift (0x7624A4).
describe("the band's two ends are in retail's argument order", () => {
    const muzzle = new THREE.Vector3(0, 130, 0);
    const targetAt = new THREE.Vector3(1000, 200, 0);

    function wave(isVehicle: boolean) {
        const firer: any = {
            isSpawned: true,
            isDestroyed: false,
            position: { worldPosition: muzzle.clone() },
            primaryWeapon: undefined,
        };
        const victim = { isVehicle: () => isVehicle, isDestroyed: false, isSpawned: true };
        const target = fakeTarget(victim, { rx: 1, ry: 1 }, targetAt.clone());
        firer.attackTrait = { currentTarget: target };
        const fx = new MagnetronWaveRegistry().acquire(firer, target, muzzle.clone(), { value: 1 })!;
        fx.create3DObject();
        const mesh = fx.get3DObject()!.children[0] as THREE.Mesh;
        const position = mesh.geometry.getAttribute('position');
        const xs = () => [0, 1, 2, 3].map((i) => position.getX(i));
        const ys = () => [0, 1, 2, 3].map((i) => position.getY(i));
        return { fx, firer, material: mesh.material as THREE.ShaderMaterial, xs, ys };
    }

    test('AC-3: against a vehicle the band grows from the target toward the muzzle', () => {
        const { fx, xs } = wave(true);
        runFrames(fx, 5);
        expect(Math.min(...xs())).toBeCloseTo(750, 6);
        expect(Math.max(...xs())).toBeCloseTo(1000, 6);
    });

    test('AC-3: against any other target the band grows from the muzzle toward it', () => {
        const { fx, xs } = wave(false);
        runFrames(fx, 5);
        expect(Math.min(...xs())).toBeCloseTo(0, 6);
        expect(Math.max(...xs())).toBeCloseTo(250, 6);
    });

    test('AC-2: against a vehicle the retraction leaves the target end first', () => {
        const { fx, firer, xs } = wave(true);
        const frame = runFrames(fx, 40);
        firer.attackTrait.currentTarget = undefined;
        runFrames(fx, 10, frame);
        expect(Math.min(...xs())).toBeCloseTo(0, 6);
        expect(Math.max(...xs())).toBeCloseTo(500, 6);
    });

    test('AC-2: against any other target the retraction leaves the muzzle end first', () => {
        const { fx, firer, xs } = wave(false);
        const frame = runFrames(fx, 40);
        firer.attackTrait.currentTarget = undefined;
        runFrames(fx, 10, frame);
        expect(Math.min(...xs())).toBeCloseTo(500, 6);
        expect(Math.max(...xs())).toBeCloseTo(1000, 6);
    });

    test('AC-6: the +50 lift lands on the muzzle end against a vehicle', () => {
        const { fx, xs, ys } = wave(true);
        runFrames(fx, 40);
        xs().forEach((x, i) => expect(ys()[i]).toBeCloseTo(x < 500 ? 180 : 200, 6));
    });

    test('AC-6: the +50 lift lands on the target end against any other target', () => {
        const { fx, xs, ys } = wave(false);
        runFrames(fx, 40);
        xs().forEach((x, i) => expect(ys()[i]).toBeCloseTo(x < 500 ? 130 : 250, 6));
    });

    test('AC-6: the ripple starts at the target of a vehicle and at the muzzle otherwise', () => {
        const vehicle = wave(true);
        runFrames(vehicle.fx, 2);
        expect(vehicle.material.uniforms.uOrigin.value.distanceTo(targetAt)).toBeCloseTo(0, 6);
        const other = wave(false);
        runFrames(other.fx, 2);
        expect(other.material.uniforms.uOrigin.value.distanceTo(muzzle)).toBeCloseTo(0, 6);
    });
});
