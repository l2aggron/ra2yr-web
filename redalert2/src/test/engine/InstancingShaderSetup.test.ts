import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { InstancedMesh } from "../../engine/gfx/batch/InstancedMesh";

const SRC = {
    vertexShader: "#include <common>\nvoid main() {\n#include <beginnormal_vertex>\n#include <begin_vertex>\n}",
    fragmentShader: "#include <common>\nvoid main() {\n#include <alphatest_fragment>\n}",
};

function compile(material: THREE.Material) {
    const shader = { ...SRC } as any;
    material.onBeforeCompile(shader, {} as any);
    return shader as typeof SRC;
}

describe("instancing shader setup (no GPU)", () => {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const mesh = new InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 4, true);

    test("AC-31 only translucent voxels repeat the colour transform for depth", () => {
        const material = new THREE.MeshBasicMaterial({ transparent: true });
        const make = () => new InstancedMesh(geometry, material, 4, true);
        expect(make().children.length).toBe(0);
        material.userData.voxel = true;
        const colour = make();
        expect(colour.children.length).toBe(1);
        const depth = colour.children[0] as THREE.Mesh;
        expect(compile(depth.material as THREE.Material).vertexShader)
            .toBe(compile(colour.material as THREE.Material).vertexShader);
        material.transparent = false;
        expect(make().children.length).toBe(0);
    });

    test("color, depth and distance materials all inject the instance transform", () => {
        for (const m of [mesh.material as THREE.Material, mesh.customDepthMaterial!, mesh.customDistanceMaterial!]) {
            const s = compile(m);
            expect(s.vertexShader).toContain("attribute vec4 instanceMatrix3;");
            expect(s.vertexShader).toContain("transformed = (getInstanceTransform() * vec4(transformed, 1.0)).xyz;");
            expect(s.vertexShader).not.toContain("#include <common>\nvoid"); // include kept, declarations added after it
        }
        const depth = mesh.customDepthMaterial as THREE.MeshDepthMaterial;
        expect(depth.depthPacking).toBe(THREE.RGBADepthPacking);
        expect(mesh.customDepthMaterial).not.toBe(mesh.customDistanceMaterial);
    });

    test("the color pass multiplies alpha by instance opacity, palette materials do not", () => {
        expect(compile(mesh.material as THREE.Material).fragmentShader).toContain("diffuseColor.a *= vInstanceOpacity;");
        // A palette material is recognised by its `palette` uniform even when no texture is bound yet.
        const material = Object.assign(new THREE.MeshBasicMaterial(), { uniforms: { palette: { value: null } } });
        const pal = new InstancedMesh(geometry, material, 4, true);
        const fs = compile(pal.material as THREE.Material).fragmentShader;
        expect(fs).toContain("varying float vInstanceOpacity;");
        expect(fs).not.toContain("diffuseColor.a *=");
    });

    test("geometry carries four instanceMatrix vec4 attributes sized for maxInstances", () => {
        for (let i = 0; i < 4; i++) {
            const a = mesh.geometry.getAttribute("instanceMatrix" + i) as THREE.InstancedBufferAttribute;
            expect(a.itemSize).toBe(4);
            expect(a.count).toBe(4);
            expect(a.meshPerAttribute).toBe(1);
        }
    });

    test("instance matrices are stored in the batch's local space (transformed parent)", () => {
        const parent = new THREE.Group();
        parent.position.set(10, 0, 5);
        parent.scale.set(2, 2, 2);
        parent.add(mesh);
        parent.updateMatrixWorld(true);
        const world = new THREE.Matrix4().makeTranslation(3, 4, 5);
        mesh.updateFromMeshes([{
            matrixWorld: world, material: {}, getOpacity: () => 1,
            getExtraLight: () => new THREE.Vector3(), getPaletteIndex: () => 0,
        }]);
        const m = new THREE.Matrix4();
        const e = m.elements;
        for (let r = 0; r < 4; r++) {
            const a = mesh.geometry.getAttribute("instanceMatrix" + r) as THREE.InstancedBufferAttribute;
            e[4 * r] = a.getX(0); e[4 * r + 1] = a.getY(0); e[4 * r + 2] = a.getZ(0); e[4 * r + 3] = a.getW(0);
        }
        const rebuilt = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, m);
        for (let i = 0; i < 16; i++) expect(rebuilt.elements[i]).toBeCloseTo(world.elements[i], 5);
    });

    const source = (z: number, opacity = 1) => ({
        matrixWorld: new THREE.Matrix4().makeTranslation(0, 0, z), material: {}, getOpacity: () => opacity,
        getExtraLight: () => new THREE.Vector3(), getPaletteIndex: () => 0,
    });
    const camera = new THREE.PerspectiveCamera(); // looks down -z
    camera.updateMatrixWorld(true);

    const zs = (m: InstancedMesh, n: number) => {
        const a = m.geometry.getAttribute("instanceMatrix3") as THREE.InstancedBufferAttribute;
        return Array.from({ length: n }, (_, i) => a.getZ(i));
    };

    test("updateFromMeshes alone leaves a translucent batch farthest-first and marked for upload", () => {
        const material = new THREE.MeshBasicMaterial({ transparent: true });
        const batch = new InstancedMesh(geometry, material, 4, true);
        // Nearer to the camera (z=-1) comes first in traversal order, the farther ones after it.
        // No onBeforeRender call: three uploads instance attributes before it runs.
        batch.updateFromMeshes([source(-1, 0.25), source(-10, 0.75), source(-5, 0.5)], camera);
        expect(zs(batch, 3)).toEqual([-10, -5, -1]);
        const opacity = batch.geometry.getAttribute("instanceOpacity") as THREE.InstancedBufferAttribute;
        expect([0, 1, 2].map(i => opacity.getX(i))).toEqual([0.75, 0.5, 0.25]);
        const a = batch.geometry.getAttribute("instanceMatrix3") as THREE.InstancedBufferAttribute;
        expect(a.updateRanges).toEqual([{ start: 0, count: 3 * 4 }]);
        expect(a.version).toBeGreaterThan(0);
        expect((batch.geometry as THREE.InstancedBufferGeometry).instanceCount).toBe(3);
        expect((batch as any).onBeforeRender).toBe(THREE.Mesh.prototype.onBeforeRender);
    });

    test("an opaque batch keeps traversal order", () => {
        const batch = new InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 4, true);
        batch.updateFromMeshes([source(-1), source(-10)], camera);
        expect(zs(batch, 2)).toEqual([-1, -10]);
    });

    test("only the live instance range is uploaded each frame", () => {
        const batch = new InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 8, true);
        batch.updateFromMeshes([source(-1), source(-10), source(-5)]);
        for (let r = 0; r < 4; r++) {
            const a = batch.geometry.getAttribute("instanceMatrix" + r) as THREE.InstancedBufferAttribute;
            expect(a.updateRanges).toEqual([{ start: 0, count: 3 * 4 }]);
        }
        const o = batch.geometry.getAttribute("instanceOpacity") as THREE.InstancedBufferAttribute;
        expect(o.updateRanges).toEqual([{ start: 0, count: 3 }]);
        batch.updateFromMeshes([source(-1)]);
        const a = batch.geometry.getAttribute("instanceMatrix0") as THREE.InstancedBufferAttribute;
        expect(a.updateRanges).toEqual([{ start: 0, count: 4 }]);
    });
});
