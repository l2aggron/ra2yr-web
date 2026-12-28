import { setHullStencil } from '../fx/airDrawSlot';
import { setTransparent } from '../../gfx/material/setTransparent';
import { addVoxelDepthPass, VOXEL_COLOUR_OFFSET } from '../../gfx/voxelDepth';
import { TextureUtils } from '@/engine/gfx/TextureUtils';
import { VxlBuilder } from '@/engine/renderable/builder/VxlBuilder';
import { PalettePhongMaterial } from '@/engine/gfx/material/PalettePhongMaterial';
import { Palette } from '@/data/Palette';
import * as THREE from 'three';
interface VxlSection {
    name: string;
    transfMatrix: THREE.Matrix4;
    scaleHvaMatrix(matrix: THREE.Matrix4): THREE.Matrix4;
}
interface VxlFile {
    sections: VxlSection[];
}
interface HvaSection {
    getMatrix(index: number): THREE.Matrix4;
    matrices?: THREE.Matrix4[];
}
interface HvaFile {
    sections: HvaSection[];
}
interface VxlGeometryPool {
    get(section: VxlSection): THREE.BufferGeometry;
}
export class VxlNonBatchedBuilder extends VxlBuilder {
    private vxlFile: VxlFile;
    private hvaFile: HvaFile | null;
    private palette: Palette;
    private vxlGeometryPool: VxlGeometryPool;
    private clippingPlanes: THREE.Plane[];
    private castShadow: boolean;
    private material?: PalettePhongMaterial;
    private opacity = 1;
    private depthMaterial?: PalettePhongMaterial;
    private depthPasses = new Map<THREE.Mesh, THREE.Mesh>();
    private extraLight?: any;
    private hvaAnimated?: Array<{
        mesh: THREE.Mesh;
        section: VxlSection;
        hvaSection: HvaSection;
        frameCount: number;
    }>;
    private lastHvaFrame: number = 0;
    constructor(vxlFile: VxlFile, palette: Palette, hvaFile: HvaFile | null, vxlGeometryPool: VxlGeometryPool, parent: THREE.Camera, private shadeTable: THREE.Texture) {
        super(parent);
        this.vxlFile = vxlFile;
        this.hvaFile = hvaFile;
        this.palette = palette;
        this.vxlGeometryPool = vxlGeometryPool;
        this.clippingPlanes = [];
        this.castShadow = true;
    }
    createVxlMeshes(): Map<string, THREE.Mesh> {
        const paletteTexture = TextureUtils.textureFromPalette(this.palette);
        const material = this.material = new PalettePhongMaterial({
            shadeTable: this.shadeTable,
            palette: paletteTexture,
            vertexColors: true,
        });
        if (this.extraLight) {
            material.extraLight = this.extraLight;
        }
        material.clippingPlanes = this.clippingPlanes;
        const sections = this.vxlFile.sections;
        const meshMap = new Map<string, THREE.Mesh>();
        sections.forEach((section, index) => {
            const geometry = this.vxlGeometryPool.get(section);
            const mesh = new THREE.Mesh(geometry, material);
            let transformMatrix = section.transfMatrix;
            const hvaSection = this.hvaFile?.sections[index];
            if (hvaSection) {
                transformMatrix = section.scaleHvaMatrix(hvaSection.getMatrix(0));
                const frameCount = hvaSection.matrices?.length ?? 1;
                if (frameCount > 1) {
                    (this.hvaAnimated ??= []).push({ mesh, section, hvaSection, frameCount });
                }
            }
            mesh.applyMatrix4(transformMatrix);
            meshMap.set(section.name, mesh);
            mesh.castShadow = this.castShadow;
        });
        this.sections = meshMap;
        this.updateWaveMaterial();
        this.setOpacity(this.opacity);
        return meshMap;
    }
    // Multi-frame HVA animations (retail plays them continuously — e.g. the
    // spy plane's propeller alternates two frames). Sections driven by the
    // Rotors= smooth-spin system are excluded so the two don't fight.
    updateHvaAnimation(timeMs: number, excludeSections?: Set<string>): void {
        if (!this.hvaAnimated?.length) {
            return;
        }
        this.applyHvaFrame(Math.floor(timeMs / 125), excludeSections);
    }
    // Pose every multi-frame section at HVA frame `frame` (mod its frame count).
    // The wall-clock path above and a unit counter (retail TechnoClass+0x148,
    // e.g. the gattling barrels) both feed it.
    applyHvaFrame(frame: number, excludeSections?: Set<string>): void {
        if (!this.hvaAnimated?.length) {
            return;
        }
        if (frame === this.lastHvaFrame) {
            return;
        }
        this.lastHvaFrame = frame;
        for (const { mesh, section, hvaSection, frameCount } of this.hvaAnimated) {
            if (excludeSections?.has(section.name)) {
                continue;
            }
            const matrix = section.scaleHvaMatrix(hvaSection.getMatrix(frame % frameCount));
            // Assign, never applyMatrix4: VxlBuilder.build() clears
            // matrixAutoUpdate, so applyMatrix4 would premultiply this frame
            // onto the previous tick's matrix and the section would drift away.
            mesh.matrix.copy(matrix);
            mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
        }
    }
    setPalette(palette: Palette): void {
        this.palette = palette;
        if (this.object && this.material) {
            const paletteTexture = TextureUtils.textureFromPalette(palette);
            this.material.palette = paletteTexture;
        }
    }
    setExtraLight(extraLight: any): void {
        this.extraLight = extraLight;
        if (this.object && this.material) {
            this.material.extraLight = extraLight;
        }
    }
    setShadow(castShadow: boolean): void {
        this.castShadow = castShadow;
        if (this.sections) {
            this.sections.forEach((mesh) => {
                mesh.castShadow = castShadow;
            });
        }
    }
    setClippingPlanes(clippingPlanes: THREE.Plane[]): void {
        this.clippingPlanes = clippingPlanes;
        if (this.object && this.material) {
            this.material.clippingPlanes = clippingPlanes;
            if (this.depthMaterial) this.depthMaterial.clippingPlanes = clippingPlanes;
        }
    }
    protected updateWaveMaterial(): void {
        // All sections here belong to this hull alone.
        if (this.material) setHullStencil(this.material, this.waveRef);
    }
    setOpacity(opacity: number): void {
        this.opacity = opacity;
        const material = this.material;
        if (!material) return;
        material.opacity = opacity;
        const transparent = opacity < 1;
        if (transparent === material.transparent) return;
        setTransparent(material, transparent);
        if (this.waveRef) this.updateWaveOrder();
        material.depthWrite = !transparent;
        if (transparent && !this.depthMaterial) {
            const depth = this.depthMaterial = material.clone();
            depth.clippingPlanes = this.clippingPlanes;
            this.sections?.forEach(mesh => this.depthPasses.set(mesh, addVoxelDepthPass(mesh, depth)));
            return;
        }
        for (const [mesh, pass] of this.depthPasses) {
            pass.visible = transparent;
            mesh.renderOrder -= mesh.userData.casterSlotOffset;
            mesh.userData.casterSlotOffset = transparent ? VOXEL_COLOUR_OFFSET : 0;
            mesh.renderOrder += mesh.userData.casterSlotOffset;
        }
    }
    dispose(): void {
        if (this.object && this.material) {
            this.depthMaterial?.dispose();
            this.material.dispose();
        }
    }
}
