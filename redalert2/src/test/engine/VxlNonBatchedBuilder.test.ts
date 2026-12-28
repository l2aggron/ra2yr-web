import { describe, expect, mock, test } from 'bun:test';
import * as THREE from 'three';

// TextureUtils.textureFromPalette builds an HTMLCanvasElement; bun test has no
// DOM and the palette texture is irrelevant to the matrix maths under test.
mock.module('@/engine/gfx/TextureUtils', () => ({
    TextureUtils: { textureFromPalette: () => new THREE.Texture() },
}));

const { VxlNonBatchedBuilder } = await import('@/engine/renderable/builder/VxlNonBatchedBuilder');
const { Vehicle } = await import('@/engine/renderable/entity/Vehicle');

import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { Vector2 } from '@/game/math/Vector2';

import { MagnetronWaveRegistry } from '@/engine/renderable/fx/MagnetronWave';
import { LocomotorType } from '@/game/type/LocomotorType';

test('AC-4/5 both voxel passes follow the wave and restore the latest bucket on disposal', () => {
    const { builder, mesh } = buildTurret();
    const registry = new MagnetronWaveRegistry();
    const body = {
        position: { worldPosition: new THREE.Vector3(700, 10, 300) },
        rules: { locomotor: LocomotorType.Missile, jumpjetHeight: 0 },
        tile: { rx: 2, ry: 1, z: 0 },
    };
    const update = () => registry.updateBodyOrder(body, undefined, [builder], undefined, 2);
    mesh.renderOrder = 1;
    update();
    expect(mesh.renderOrder).toBe(1);
    const fx = registry.acquire({}, {
        obj: { isVehicle: () => true }, getWorldCoords: () => new THREE.Vector3(400, 0, 599),
    }, new THREE.Vector3(), { value: 1 })!;
    update();
    expect(mesh.children[0].renderOrder).toBe(6.5 - 0.125);
    expect(mesh.renderOrder).toBe(6.5 - 0.0625);
    expect(mesh.children[0].visible).toBe(true);
    fx.dispose();
    update();
    expect(mesh.renderOrder).toBe(2);
    expect(mesh.children[0].visible).toBe(false);
    expect((mesh.material as THREE.Material).transparent).toBe(false);
});

test('AC-4/5/6 wave ordering and fading independently select the transparent voxel passes', () => {
    const { builder, mesh } = buildTurret();
    const other = buildTurret();
    const opaque = mesh.material;
    builder.setForceTransparent(true);
    expect(mesh.material).toMatchObject({ transparent: true, depthWrite: false });
    expect((other.mesh.material as THREE.Material).transparent).toBe(false);
    expect((mesh.material as THREE.Material).opacity).toBe(1);
    builder.setOpacity(0.5);
    builder.setForceTransparent(false);
    expect((mesh.material as THREE.Material).opacity).toBe(0.5);
    expect((mesh.material as THREE.Material).transparent).toBe(true);
    builder.setForceTransparent(true);
    builder.setOpacity(1);
    expect((mesh.material as THREE.Material).transparent).toBe(true);
    builder.setForceTransparent(false);
    expect(mesh.material).toBe(opaque);
    expect(mesh.material).toMatchObject({ transparent: false, depthWrite: true });
});

test('AC-33 SHP vehicles face clockwise from screen up', () => {
    const frames: number[] = [];
    const vehicle = {
        objectArt: { facings: 8, startWalkFrame: 0, walkFrames: 1 },
        shpAnimRunner: { animation: { getCurrentFrame: () => 0 } },
        shpRenderable: { setFrame: (frame: number) => frames.push(frame) },
    };
    for (const [x, y] of [[-1,-1], [0,-1], [1,-1], [1,0], [1,1], [0,1], [-1,1], [-1,0]]) {
        Vehicle.prototype.updateShapeFrame.call(vehicle as any, FacingUtil.fromMapCoords(new Vector2(x, y)), true, false);
    }
    expect(frames).toEqual([0,1,2,3,4,5,6,7]);
});

import { CanvasSpriteBuilder } from '@/engine/renderable/builder/CanvasSpriteBuilder';
import { ShpBuilder } from '@/engine/renderable/builder/ShpBuilder';

for (const Builder of [CanvasSpriteBuilder, ShpBuilder]) {
    test('AC-30 live transparent switch in ' + Builder.name, () => {
        const material = new THREE.MeshBasicMaterial();
        const builder = Object.assign(Object.create(Builder.prototype), { mesh: { material }, opacity: 0.5 });
        builder.updateTransparency();
        builder.updateTransparency();
        expect(material.version).toBe(1);
    });
}

// Task yr-hva-animation-drift: VxlBuilder.build() sets matrixAutoUpdate=false on
// every section mesh, so Object3D.applyMatrix4 premultiplies the HVA frame onto
// the previous tick's matrix instead of replacing it (M_n = H_n * M_{n-1}).
// The Gatling tank's turret walked away from the hull 8 times a second.

const HVA_FRAME_MS = 125;

function buildTurret(opacity = 1) {
    // Frame 0 identity, frame 1 translates 10 along Z.
    const matrices = [new THREE.Matrix4(), new THREE.Matrix4().makeTranslation(0, 0, 10)];
    const section = {
        name: 'turret',
        transfMatrix: new THREE.Matrix4(),
        // Mirrors Section.scaleHvaMatrix with hvaMultiplier = scale = 1.
        scaleHvaMatrix: (matrix: THREE.Matrix4) => matrix.clone(),
    };
    const builder = new VxlNonBatchedBuilder(
        { sections: [section] } as any,
        { hash: 1 } as any,
        { sections: [{ getMatrix: (index: number) => matrices[index], matrices }] } as any,
        { get: () => new THREE.BufferGeometry() } as any,
        { rotation: { y: 0 } } as any,
        new THREE.Texture(),
    );
    builder.setOpacity(opacity);
    builder.build();
    return { builder, mesh: builder.getSection('turret')! };
}

test('AC-30 recompiles only on crossing the opaque boundary', () => {
    const { builder, mesh } = buildTurret();
    const material = mesh.material as THREE.Material;
    const version = material.version;
    builder.setOpacity(0.6);
    expect(material.version).toBe(version + 1);
    builder.setOpacity(0.5);
    expect(material.version).toBe(version + 1);
    builder.setOpacity(1);
    expect(material.version).toBe(version + 2);
    expect(mesh.children.every(child => !child.visible)).toBe(true);
});

test('AC-30/31 initial opacity and depth pass survive build', () => {
    const { mesh } = buildTurret(0.5);
    expect(mesh.material).toMatchObject({ opacity: 0.5, transparent: true, depthWrite: false });
    expect((mesh.children[0] as THREE.Mesh).material).toMatchObject({ colorWrite: false, depthWrite: true });
});

describe('VxlNonBatchedBuilder.updateHvaAnimation (AC-1)', () => {
    test('a two-frame HVA alternates between its frames instead of accumulating', () => {
        const { builder, mesh } = buildTurret();
        const seen: number[] = [];
        for (const timeMs of [0, HVA_FRAME_MS, 2 * HVA_FRAME_MS, 3 * HVA_FRAME_MS]) {
            builder.updateHvaAnimation(timeMs);
            seen.push(mesh.matrix.elements[14]);
        }
        // Unpatched this walks [0, 10, 10, 20].
        expect(seen).toEqual([0, 10, 0, 10]);
    });

    test('the section stays bounded over many frames', () => {
        const { builder, mesh } = buildTurret();
        for (let frame = 0; frame < 200; frame++) {
            builder.updateHvaAnimation(frame * HVA_FRAME_MS);
        }
        expect(mesh.matrix.elements[14]).toBe(10);
        // position/quaternion/scale must agree with the matrix the renderer uses.
        expect(mesh.position.z).toBe(10);
        expect(mesh.scale.x).toBe(1);
    });

    test('an excluded (rotor-driven) section is left alone', () => {
        const { builder, mesh } = buildTurret();
        builder.updateHvaAnimation(HVA_FRAME_MS, new Set(['turret']));
        expect(mesh.matrix.elements[14]).toBe(0);
    });
});

describe('VxlNonBatchedBuilder.applyHvaFrame (AC-4)', () => {
    test('a section takes the matrix of frame k mod N, with no wall clock involved', () => {
        const { builder, mesh } = buildTurret();
        const seen: number[] = [];
        for (const k of [1, 2, 7, 0, 600]) {
            builder.applyHvaFrame(k);
            seen.push(mesh.matrix.elements[14]);
        }
        expect(seen).toEqual([10, 0, 10, 0, 0]);
    });
    test('an excluded section is left alone', () => {
        const { builder, mesh } = buildTurret();
        builder.applyHvaFrame(1, new Set(['turret']));
        expect(mesh.matrix.elements[14]).toBe(0);
    });
});

describe('Vehicle.updateVxlRotation tilt tracking (AC-2)', () => {
    function tiltStub() {
        const tilt = { yaw: 0, pitch: 0 };
        const applied: Array<{ x: number; y: number }> = [];
        const tiltObj = { rotation: { x: 0, y: 0 }, updateMatrix() { applied.push({ x: this.rotation.x, y: this.rotation.y }); } };
        return {
            tilt,
            applied,
            stub: {
                gameObject: { tilterTrait: { tilt }, turretTrait: undefined },
                tiltObj,
                dirWrapObj: { rotation: { x: 0, y: 0 }, updateMatrix() { } },
                turret: undefined,
                vxlBuilders: [],
                objectArt: { rotors: undefined },
                rotorSpeeds: [],
            },
        };
    }

    test('a tilt mutated in place is re-applied', () => {
        const { tilt, applied, stub } = tiltStub();
        Vehicle.prototype.updateVxlRotation.call(stub, 0, false);
        expect(applied.length).toBe(1);
        // TilterTrait mutates its own tilt object; storing it by reference made
        // the change-comparison compare the object with itself.
        tilt.pitch = 12;
        Vehicle.prototype.updateVxlRotation.call(stub, 0, false);
        expect(applied.length).toBe(2);
        expect(applied[1].x).toBeCloseTo(THREE.MathUtils.degToRad(12), 10);
    });

    test('an unchanged tilt is not re-applied', () => {
        const { applied, stub } = tiltStub();
        Vehicle.prototype.updateVxlRotation.call(stub, 0, false);
        Vehicle.prototype.updateVxlRotation.call(stub, 0, false);
        expect(applied.length).toBe(1);
    });
});
