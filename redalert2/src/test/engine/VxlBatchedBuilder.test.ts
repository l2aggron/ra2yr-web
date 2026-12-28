import { describe, expect, mock, test } from 'bun:test';
import * as THREE from 'three';

// TextureUtils builds an HTMLCanvasElement; bun test has no DOM and the palette
// texture is irrelevant to what is under test (matrices, material flags).
const texture = new THREE.Texture();
mock.module('@/engine/gfx/TextureUtils', () => ({
    TextureUtils: { textureFromPalettes: () => texture },
}));

const { VxlBatchedBuilder } = await import('@/engine/renderable/builder/VxlBatchedBuilder');
const { MeshInstancingBatch } = await import('@/engine/gfx/batch/MeshInstancingBatch');

test('AC-12 wave refs isolate shared voxels without changing opacity or render list', () => {
    const { builder, mesh } = build();
    const other = build();
    const opaque = mesh.material;
    builder.setWaveStencil(1, 2);
    expect(mesh.material).toMatchObject({ transparent: false, depthWrite: true, stencilRef: 1 });
    expect(other.mesh.material).toMatchObject({ stencilWrite: false, stencilRef: 0 });
    expect(mesh.opacity).toBe(1);
    builder.setOpacity(0.5);
    expect(mesh.opacity).toBe(0.5);
    expect(mesh.renderOrder).toBe(2);
    const batch = new MeshInstancingBatch(1);
    batch.create3DObject();
    batch.setMeshes([mesh]);
    const colour = batch.get3DObject()!.children[0] as THREE.Mesh;
    expect(colour.material).toMatchObject({ transparent: true, stencilWrite: true, stencilRef: 1 });
    expect((colour.children[0] as THREE.Mesh).material).toMatchObject({ stencilWrite: false });
    builder.setWaveStencil(0, 2);
    expect(mesh.material).toMatchObject({ transparent: true, stencilWrite: false });
    builder.setOpacity(1);
    expect(mesh.material).toBe(opaque);
});

test('AC-31 translucent voxel batches share geometry and clip both passes', () => {
    const { builder, mesh } = build();
    const batch = new MeshInstancingBatch(2);
    batch.create3DObject();
    const parent = new THREE.Object3D();
    parent.position.set(-5, 0, 7);
    parent.add(batch.get3DObject()!);
    batch.castShadow = true;
    batch.renderOrder = 3;
    builder.setOpacity(0.5);
    batch.setMeshes([mesh]);
    batch.clippingPlanes = [new THREE.Plane()];
    const colour = batch.get3DObject()!.children[0] as THREE.Mesh;
    expect(colour.children.length).toBe(1);
    const depth = colour.children[0] as THREE.Mesh;
    expect(depth.geometry).toBe(colour.geometry);
    expect(colour.matrixWorld.elements[12]).toBe(-5);
    expect(depth.matrixWorld.elements).toEqual(colour.matrixWorld.elements);
    expect(depth.castShadow).toBe(false);
    expect((depth.material as THREE.Material).clippingPlanes).toBe(batch.clippingPlanes);
    expect(depth.material).toMatchObject({ transparent: true, depthWrite: true, colorWrite: false });
    expect(colour.material).toMatchObject({ depthWrite: false, depthFunc: THREE.LessEqualDepth });
    batch.renderOrder = 4;
    expect(depth.renderOrder).toBeGreaterThan(3);
    expect(colour.renderOrder).toBeGreaterThan(depth.renderOrder);
    expect(colour.renderOrder).toBeLessThan(4);
    let disposed = false;
    (depth.material as THREE.Material).addEventListener('dispose', () => disposed = true);
    batch.setMeshes([]);
    expect(disposed).toBe(true);
});

const HVA_FRAME_MS = 125;
const palette = { hash: 1 } as any;

function build(opts: { hva?: boolean } = {}) {
    const matrices = [new THREE.Matrix4(), new THREE.Matrix4().makeTranslation(0, 0, 10)];
    const section = {
        name: 'prop',
        transfMatrix: new THREE.Matrix4(),
        scaleHvaMatrix: (m: THREE.Matrix4) => m.clone(),
    };
    const hva = opts.hva === false ? undefined
        : { sections: [{ getMatrix: (i: number) => matrices[i], matrices }] } as any;
    const builder = new VxlBatchedBuilder(
        { sections: [section] } as any, hva, [palette], palette,
        { get: () => new THREE.BoxGeometry(1, 1, 1) } as any, { rotation: { y: 0 } } as any, new THREE.Texture());
    const root = builder.build();
    root.updateMatrixWorld(true); // one forced pass at build
    return { builder, root, mesh: builder.getSection('prop') as any };
}

// What the instancing batch uploads for this section: one setMeshes pass.
// Returns the distance of the uploaded instance translation from the origin.
function uploadedOffset(root: THREE.Object3D, mesh: any): number {
    // As in production (WorldScene): no force, so only matrixWorldNeedsUpdate re-derives a world matrix.
    root.updateMatrixWorld(false);
    const batch = new MeshInstancingBatch(1);
    batch.create3DObject();
    batch.setMeshes([mesh]);
    const instanced = batch.get3DObject()!.children[0] as THREE.Mesh;
    const a = instanced.geometry.getAttribute('instanceMatrix3') as THREE.InstancedBufferAttribute;
    return Math.hypot(a.getX(0), a.getY(0), a.getZ(0));
}

describe('VxlBatchedBuilder.updateHvaAnimation', () => {
    test('two HVA frames give two different matrices on the instance the batch uploads', () => {
        const { builder, root, mesh } = build();
        const seen: number[] = [];
        for (const t of [0, HVA_FRAME_MS, 2 * HVA_FRAME_MS, 3 * HVA_FRAME_MS]) {
            builder.updateHvaAnimation(t);
            seen.push(uploadedOffset(root, mesh));
        }
        // Frame 1 moves the section away from frame 0 and frame 2 returns to it (no drift).
        expect(seen[1]).not.toBe(seen[0]);
        expect(seen[2]).toBeCloseTo(seen[0], 6);
        expect(seen[3]).toBeCloseTo(seen[1], 6);
    });

    test('an excluded (rotor-driven) section is left alone', () => {
        const { builder, mesh } = build();
        builder.updateHvaAnimation(HVA_FRAME_MS, new Set(['prop']));
        expect(mesh.matrix.elements[14]).toBe(0);
    });

    test('a single-frame or absent HVA is a no-op', () => {
        const { builder } = build({ hva: false });
        expect(() => builder.updateHvaAnimation(HVA_FRAME_MS)).not.toThrow();
    });
});

describe('VxlBatchedBuilder.applyHvaFrame (AC-4)', () => {
    test('a section takes the matrix of frame k mod N on the uploaded instance', () => {
        const { builder, root, mesh } = build();
        const seen: number[] = [];
        for (const k of [1, 2, 7, 0]) {
            builder.applyHvaFrame(k);
            seen.push(uploadedOffset(root, mesh));
        }
        expect(seen[0]).toBeCloseTo(seen[2], 6);
        expect(seen[1]).toBeCloseTo(seen[3], 6);
        expect(seen[0]).not.toBe(seen[1]);
    });
    test('an excluded section is left alone', () => {
        const { builder, mesh } = build();
        builder.applyHvaFrame(1, new Set(['prop']));
        expect(mesh.matrix.elements[14]).toBe(0);
    });
});

describe('VxlBatchedBuilder material transparency', () => {
    test('an opaque unit uses an opaque material, a translucent one a transparent material', () => {
        const { builder, mesh } = build();
        expect(mesh.material.transparent).toBe(false);
        builder.setOpacity(0.5);
        expect(mesh.material.transparent).toBe(true);
        builder.setOpacity(1);
        expect(mesh.material.transparent).toBe(false);
    });

    test('a translucent material does not write depth, an opaque one does', () => {
        const { builder, mesh } = build();
        expect(mesh.material.depthWrite).toBe(true);
        builder.setOpacity(0.5);
        expect(mesh.material.depthWrite).toBe(false);
        builder.setOpacity(1);
        expect(mesh.material.depthWrite).toBe(true);
    });

    test('fading one unit does not make another unit sharing the palette transparent', () => {
        const a = build();
        const b = build();
        a.builder.setOpacity(0.5);
        expect(a.mesh.material.transparent).toBe(true);
        expect(b.mesh.material.transparent).toBe(false);
    });

    test('a unit created already translucent starts with a transparent material', () => {
        const builder = new VxlBatchedBuilder(
            { sections: [{ name: 's', transfMatrix: new THREE.Matrix4(), scaleHvaMatrix: (m: any) => m }] } as any,
            undefined, [palette], palette,
            { get: () => new THREE.BoxGeometry(1, 1, 1) } as any, { rotation: { y: 0 } } as any, new THREE.Texture());
        builder.setOpacity(0.5);
        builder.build();
        expect((builder.getSection('s') as any).material.transparent).toBe(true);
    });
});
