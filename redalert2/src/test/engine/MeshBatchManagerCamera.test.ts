import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { BatchedMesh, BatchMode } from "../../engine/gfx/batch/BatchedMesh";
import { MeshBatchManager } from "../../engine/gfx/batch/MeshBatchManager";
import { MeshInstancingBatch } from "../../engine/gfx/batch/MeshInstancingBatch";
import { RenderableContainer } from "../../engine/gfx/RenderableContainer";

// The translucent far-to-near sort needs the scene camera inside the batch;
// a dropped argument anywhere on the way would silently fall back to
// traversal order with every unit test still green.
describe("MeshBatchManager passes the scene camera down to the instancing batch", () => {
    test("updateMeshes(camera) reaches MeshInstancingBatch.setMeshes", () => {
        const source = new RenderableContainer(new THREE.Object3D());
        const material = new THREE.MeshBasicMaterial({ transparent: true });
        const geometry = new THREE.BoxGeometry(1, 1, 1);
        for (const z of [-1, -10]) {
            const mesh = new BatchedMesh(geometry, material, BatchMode.Instancing);
            mesh.position.set(0, 0, z);
            source.get3DObject()!.add(mesh);
        }
        source.get3DObject()!.updateMatrixWorld(true);
        const manager = new MeshBatchManager(source);
        manager.create3DObject();
        const camera = new THREE.PerspectiveCamera();
        camera.updateMatrixWorld(true);
        const spy = spyOn(MeshInstancingBatch.prototype, "setMeshes");
        try {
            manager.updateMeshes(camera);
            expect(spy).toHaveBeenCalled();
            for (const call of spy.mock.calls) {
                expect(call[1]).toBe(camera);
            }
        } finally {
            spy.mockRestore();
        }
    });
});

test("AC-9 a different hull ref invalidates the cached batch key", () => {
    const manager = new MeshBatchManager(new RenderableContainer(new THREE.Object3D()));
    const material = new THREE.MeshBasicMaterial({ stencilWrite: true, stencilRef: 1 });
    const mesh = new BatchedMesh(new THREE.BoxGeometry(), material, BatchMode.Instancing);
    const first = manager["getBatchKey"](mesh);
    material.stencilRef = 2;
    expect(manager["getBatchKey"](mesh)).not.toBe(first);
});
