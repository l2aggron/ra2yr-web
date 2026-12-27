import { expect, test } from "bun:test";
import * as THREE from "three";
import { normals4 } from "@/data/vxl/normals";
import { InstancedMesh } from "@/engine/gfx/batch/InstancedMesh";
import { PalettePhongMaterial } from "@/engine/gfx/material/PalettePhongMaterial";
import { VxlGeometryMonotoneBuilder } from "@/engine/renderable/builder/vxlGeometry/VxlGeometryMonotoneBuilder";
import fixture from "../fixtures/voxel-shades.json";

test("AC-1 retail shades for every section rotation", async () => {
    const { voxelShade, voxelLight } = await import("@/engine/gfx/material/voxelShade");
    const view = new THREE.Matrix3().fromArray(fixture.view.flat()).transpose();
    for (const sample of fixture.cases) {
        const rotation = new THREE.Matrix4();
        if (sample.pitchDegrees !== undefined) rotation.makeRotationY(THREE.MathUtils.degToRad(sample.pitchDegrees));
        else rotation.makeRotationZ(THREE.MathUtils.degToRad(sample.degrees!));
        const transform = view.clone().multiply(new THREE.Matrix3().setFromMatrix4(rotation));
        const up = new THREE.Vector3(0, 0, 1).applyMatrix3(transform);
        expect(normals4.slice(0, 245).map(n => voxelShade(n.clone().applyMatrix3(transform), voxelLight, up)))
            .toEqual(sample.shades.slice(0, 245));
    }
    expect(voxelShade(new THREE.Vector3(), voxelLight, new THREE.Vector3(0, 0, 1))).toBe(16);
});

test("AC-4 VPL requires exactly 32 rows after the header and palette", async () => {
    const { VplFile } = await import("@/data/VplFile");
    const { TextureUtils } = await import("@/engine/gfx/TextureUtils");
    for (const size of [8975, 8977]) expect(() => new VplFile(new Uint8Array(size))).toThrow();
    const bytes = new Uint8Array(8976);
    bytes[784] = 42;
    bytes[8975] = 99;
    const texture = TextureUtils.textureFromVpl(new VplFile(bytes));
    expect(texture.image.data[0]).toBe(42);
    expect(texture.image.data[8191]).toBe(99);
    expect([texture.image.width, texture.image.height]).toEqual([256, 32]);
    expect(texture.format).toBe(THREE.RedFormat);
    expect(texture.minFilter).toBe(THREE.NearestFilter);
    expect(texture.magFilter).toBe(THREE.NearestFilter);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.unpackAlignment).toBe(1);
    expect(texture.colorSpace).toBe(THREE.NoColorSpace);
});

test("AC-5 reserved normals survive monotone meshing as zero", () => {
    for (const normalIndex of [253, 254, 255]) {
        const geometry = new VxlGeometryMonotoneBuilder().build({
            getAllVoxels: () => ({ voxelField: { get: () => ({ normalIndex, colorIndex: 1 }) } }),
            sizeX: 1, sizeY: 1, sizeZ: 1, minBounds: new THREE.Vector3(),
            scale: new THREE.Vector3(1, 1, 1), getNormals: () => normals4,
        });
        const normals = geometry.getAttribute("normal");
        expect(normals.count).toBeGreaterThan(0);
        expect(normals.array.every(value => value === 0)).toBe(true);
    }
});

test("AC-6 retail normal 241", () => expect(normals4[241].x).toBe(-0.328188));

test("material copies and batches share the shade texture", () => {
    const shadeTable = new THREE.Texture();
    const material = new PalettePhongMaterial({ shadeTable });
    const batch = new InstancedMesh(new THREE.BoxGeometry(), material, 1, true);
    for (const copy of [material.clone(), new PalettePhongMaterial().copy(material), batch.material as PalettePhongMaterial]) {
        expect(copy.uniforms.shadeTable.value).toBe(shadeTable);
    }
});

test("AC-2/3 compiled chunks transform normals before shading and resolve the table before palette", () => {
    const plain = new PalettePhongMaterial();
    const batch = new InstancedMesh(new THREE.BoxGeometry(), plain, 1, true);
    for (const material of [plain, batch.material as PalettePhongMaterial]) {
        const shader = { vertexShader: material.vertexShader, fragmentShader: material.fragmentShader };
        material.onBeforeCompile(shader as any, {} as THREE.WebGLRenderer);
        if (material !== plain) expect(shader.vertexShader).toMatch(/mat4 getInstanceTransform\(\)[\s\S]*objectNormal = instanceNormal[\s\S]*defaultnormal_vertex[\s\S]*mat3\(getInstanceTransform\(\)\) \* up/);
        expect(shader.vertexShader).toMatch(/defaultnormal_vertex[\s\S]*vVoxelShade = [\s\S]*floor\(/);
        expect(shader.fragmentShader).toMatch(/texture2D\(shadeTable,[\s\S]*texture2D\(palette,[\s\S]*vxlCellLight \* material.diffuseColor/);
        expect(shader.fragmentShader).not.toContain("directionalLights");
    }
});

test("AC-5/6 cached geometry with old normals cannot bypass the builders", async () => {
    const { VxlGeometryCache } = await import("@/engine/gfx/geometry/VxlGeometryCache");
    const cache = new VxlGeometryCache(null, "yr");
    expect(cache.getCacheFileName("cop.vxl", "body")).not.toBe("geocache_yr#cop_body");
});
