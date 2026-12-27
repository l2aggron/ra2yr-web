import { addVoxelDepthPass } from '../voxelDepth';
import * as THREE from 'three';
import { installInstancingShader, isPaletteMaterial } from './instancingShader';
export class InstancedMesh extends THREE.Mesh {
    public readonly depthPass?: THREE.Mesh;
    public maxInstances: number;
    public uniformScale: boolean;
    public useInstanceColor: boolean;
    private instanceMatrixAttributes: THREE.InstancedBufferAttribute[];
    private inverseWorldMatrix = new THREE.Matrix4();
    private localInstanceMatrix = new THREE.Matrix4();
    private cameraForward = new THREE.Vector3();
    constructor(geometry: THREE.BufferGeometry, material: THREE.Material, maxInstances: number, uniformScale: boolean, useInstanceColor: boolean = false) {
        const instancedGeometry = new THREE.InstancedBufferGeometry();
        (instancedGeometry as any).copy(geometry);
        super(instancedGeometry);
        this.maxInstances = maxInstances;
        this.uniformScale = uniformScale;
        this.useInstanceColor = useInstanceColor;
        this.initAttributes(this.geometry as THREE.InstancedBufferGeometry);
        this.material = this.decorateMaterial(material.clone(), isPaletteMaterial(material));
        this.frustumCulled = false;
        if (material.transparent && material.userData.voxel) {
            this.material.depthWrite = false;
            this.material.depthFunc = THREE.LessEqualDepth;
            const depth = this.decorateMaterial(material.clone(), isPaletteMaterial(material));
            this.depthPass = addVoxelDepthPass(this, depth);
        }
        this.customDepthMaterial = this.decorateMaterial(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
        this.customDistanceMaterial = this.decorateMaterial(new THREE.MeshDistanceMaterial());
    }
    private initAttributes(geometry: THREE.InstancedBufferGeometry): void {
        const attributes: Array<{
            name: string;
            data: Float32Array | Uint8Array;
            itemSize: number;
            normalized: boolean;
        }> = [];
        for (let i = 0; i < 4; i++) {
            attributes.push({
                name: "instanceMatrix" + i,
                data: new Float32Array(4 * this.maxInstances),
                itemSize: 4,
                normalized: true,
            });
        }
        if (this.useInstanceColor) {
            attributes.push({
                name: "instanceColor",
                data: new Uint8Array(3 * this.maxInstances),
                itemSize: 3,
                normalized: true,
            });
        }
        attributes.push({
            name: "instanceOpacity",
            data: new Float32Array(this.maxInstances).fill(1),
            itemSize: 1,
            normalized: true,
        });
        for (const { name, data, itemSize, normalized } of attributes) {
            const attribute = new THREE.InstancedBufferAttribute(data, itemSize, normalized, 1);
            attribute.setUsage(THREE.DynamicDrawUsage);
            geometry.setAttribute(name, attribute);
        }
        this.instanceMatrixAttributes = new Array(4)
            .fill(0)
            .map((_, i) => geometry.getAttribute("instanceMatrix" + i) as THREE.InstancedBufferAttribute);
    }
    private decorateMaterial(material: THREE.Material, palette = false): THREE.Material {
        const mat = material as any;
        if (!mat.defines) {
            mat.defines = {};
        }
        mat.defines.INSTANCE_TRANSFORM = "";
        if (this.uniformScale) {
            mat.defines.INSTANCE_UNIFORM = "";
        }
        else {
            delete mat.defines.INSTANCE_UNIFORM;
        }
        if (this.useInstanceColor) {
            mat.defines.INSTANCE_COLOR = "";
        }
        else {
            delete mat.defines.INSTANCE_COLOR;
        }
        mat.defines.INSTANCE_OPACITY = "";
        installInstancingShader(material, palette);
        return material;
    }
    public setRenderCount(count: number): void {
        if (count > this.maxInstances) {
            throw new RangeError("Exceeded maximum number of instances");
        }
        (this.geometry as THREE.InstancedBufferGeometry).instanceCount = count;
    }
    public setMatrixAt(index: number, matrix: THREE.Matrix4): void {
        for (let row = 0; row < 4; row++) {
            let offset = 4 * row;
            this.instanceMatrixAttributes[row].setXYZW(index, matrix.elements[offset++], matrix.elements[offset++], matrix.elements[offset++], matrix.elements[offset]);
        }
    }
    // Three 0.183 uploads instance attributes during the scene walk, before
    // onBeforeRender runs, so the translucent order must be written here, from the
    // camera that draws this batch (the caller has already updated it and the scene).
    public updateFromMeshes(meshes: any[], camera?: THREE.Camera): void {
        if (meshes.length === 0)
            return;
        if (camera && !this.depthPass && (this.material as THREE.Material).transparent) {
            // Translucent instances share one draw call, so draw order alone keeps a
            // farther unit visible behind a nearer one; three sorts objects, not instances.
            // ceiling: O(n log n) per transparent batch per frame, only while a translucent unit exists.
            camera.getWorldDirection(this.cameraForward);
            const forward = this.cameraForward;
            const depths = new Map<any, number>();
            for (const mesh of meshes) {
                const e = mesh.matrixWorld.elements;
                depths.set(mesh, e[12] * forward.x + e[13] * forward.y + e[14] * forward.z);
            }
            meshes = [...meshes].sort((m1, m2) => depths.get(m2)! - depths.get(m1)!);
        }
        this.writeInstances(meshes);
    }
    private writeInstances(meshes: any[]): void {
        const hasPalette = isPaletteMaterial(meshes[0].material);
        const attributes = (this.geometry as THREE.InstancedBufferGeometry).attributes;
        const opacityAttr = attributes.instanceOpacity as THREE.InstancedBufferAttribute;
        const paletteOffsetAttr = attributes.instancePaletteOffset as THREE.InstancedBufferAttribute;
        const extraLightAttr = attributes.instanceExtraLight as THREE.InstancedBufferAttribute;
        // Source matrices are in world space; the batch can have a transformed parent.
        // The depth pass is a child: the scene updated its matrices before this batch existed.
        this.updateWorldMatrix(true, true);
        this.inverseWorldMatrix.copy(this.matrixWorld).invert();
        for (let i = 0, len = meshes.length; i < len; i++) {
            const mesh = meshes[i];
            this.localInstanceMatrix.multiplyMatrices(this.inverseWorldMatrix, mesh.matrixWorld);
            this.setMatrixAt(i, this.localInstanceMatrix);
            opacityAttr.setX(i, mesh.getOpacity());
            if (hasPalette) {
                paletteOffsetAttr.setX(i, mesh.getPaletteIndex());
                const extraLight = mesh.getExtraLight();
                extraLightAttr.setXYZ(i, extraLight.x, extraLight.y, extraLight.z);
            }
        }
        this.setRenderCount(meshes.length);
        // Upload only the live range, not the full maxInstances slots.
        const uploaded = [...this.instanceMatrixAttributes, opacityAttr];
        if (hasPalette) uploaded.push(paletteOffsetAttr, extraLightAttr);
        for (const attr of uploaded) {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, meshes.length * attr.itemSize);
            attr.needsUpdate = true;
        }
    }
    public dispose(): void {
        (this.depthPass?.material as THREE.Material | undefined)?.dispose();
        this.geometry.dispose();
        (this.material as THREE.Material).dispose();
        this.customDepthMaterial?.dispose();
        this.customDistanceMaterial?.dispose();
    }
}
