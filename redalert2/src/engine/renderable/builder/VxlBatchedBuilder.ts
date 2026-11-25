import { TextureUtils } from "@/engine/gfx/TextureUtils";
import { BatchedMesh } from "@/engine/gfx/batch/BatchedMesh";
import { VxlBuilder } from "@/engine/renderable/builder/VxlBuilder";
import { PalettePhongMaterial } from "@/engine/gfx/material/PalettePhongMaterial";
import { VxlFile } from "@/data/VxlFile";
import { HvaFile } from "@/data/HvaFile";
import { Palette } from "@/data/Palette";
import * as THREE from "three";
export class VxlBatchedBuilder extends VxlBuilder {
    // Keyed by palette texture, then by transparency: opaque voxels stay in the opaque pass
    // (as in VxlNonBatchedBuilder, where transparent = opacity < 1).
    private static materialCache = new Map<THREE.Texture, Map<boolean, {
        material: PalettePhongMaterial;
        usages: number;
    }>>();
    private vxlFile: VxlFile;
    private hvaFile?: HvaFile;
    private palettes: Palette[];
    private palette: Palette;
    private vxlGeometryPool: any;
    private clippingPlanes: THREE.Plane[] = [];
    private opacity: number = 1;
    private castShadow: boolean = true;
    private materialCacheKey?: THREE.Texture;
    private materialTransparent: boolean = false;
    private hvaAnimated?: Array<{
        mesh: BatchedMesh;
        section: any;
        hvaSection: any;
        frameCount: number;
    }>;
    private lastHvaFrame: number = 0;
    private extraLight: any;
    constructor(vxlFile: VxlFile, hvaFile: HvaFile | undefined, palettes: Palette[], palette: Palette, vxlGeometryPool: any, camera: any) {
        super(camera);
        this.vxlFile = vxlFile;
        this.hvaFile = hvaFile;
        this.palettes = palettes;
        this.palette = palette;
        this.vxlGeometryPool = vxlGeometryPool;
    }
    createVxlMeshes(): Map<string, BatchedMesh> {
        const texture = TextureUtils.textureFromPalettes(this.palettes);
        this.materialCacheKey = texture;
        this.materialTransparent = this.opacity < 1;
        const material = this.useMaterial(texture, this.materialTransparent);
        const paletteIndex = this.getPaletteIndex(this.palette);
        const sections = this.vxlFile.sections;
        const meshes = new Map<string, BatchedMesh>();
        sections.forEach((section: any, index: number) => {
            const geometry = this.vxlGeometryPool.get(section);
            const mesh = new BatchedMesh(geometry, material);
            let matrix = section.transfMatrix;
            const hvaSection = this.hvaFile?.sections[index];
            if (hvaSection) {
                matrix = section.scaleHvaMatrix(hvaSection.getMatrix(0));
                const frameCount = hvaSection.matrices?.length ?? 1;
                if (frameCount > 1) {
                    (this.hvaAnimated ??= []).push({ mesh, section, hvaSection, frameCount });
                }
            }
            mesh.applyMatrix4(matrix);
            meshes.set(section.name, mesh);
            mesh.castShadow = this.castShadow;
            mesh.setPaletteIndex(paletteIndex);
            if (this.extraLight) {
                mesh.setExtraLight(this.extraLight);
            }
            mesh.setOpacity(this.opacity);
            mesh.setClippingPlanes(this.clippingPlanes);
        });
        return meshes;
    }
    // Multi-frame HVA animations, same semantics as VxlNonBatchedBuilder.updateHvaAnimation.
    // The instancing batch re-reads every section's matrixWorld each frame, so the new
    // matrix only has to be assigned and flagged for a world-matrix refresh.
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
            // Assign, never applyMatrix4: VxlBuilder.build() clears matrixAutoUpdate.
            mesh.matrix.copy(matrix);
            mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
            mesh.matrixWorldNeedsUpdate = true;
        }
    }
    private useMaterial(texture: THREE.Texture, transparent: boolean): PalettePhongMaterial {
        let byTransparency = VxlBatchedBuilder.materialCache.get(texture);
        if (!byTransparency) {
            byTransparency = new Map();
            VxlBatchedBuilder.materialCache.set(texture, byTransparency);
        }
        let cached = byTransparency.get(transparent);
        let material: PalettePhongMaterial;
        if (cached) {
            material = cached.material;
            cached.usages++;
        }
        else {
            material = new PalettePhongMaterial({
                palette: texture,
                paletteCount: this.palettes.length,
                vertexColors: true,
                transparent
            });
            // Batches sit at the origin, so three's per-object back-to-front sort of
            // different section geometries is not reliable; a translucent batch must not
            // hide the batches drawn after it, as three's own transparent pass expects.
            // ceiling: overlapping translucent pixels of different batches may still blend in the
            // wrong order, and a lone translucent unit loses self-occlusion (hidden faces and the
            // turret/body/barrel batches blend in draw order; the non-batched builder keeps depth
            // writes and hides them); full fix = cross-batch ordering of translucent instances.
            material.depthWrite = !transparent;
            cached = { material, usages: 1 };
            byTransparency.set(transparent, cached);
        }
        return material;
    }
    private freeMaterial(): void {
        const byTransparency = VxlBatchedBuilder.materialCache.get(this.materialCacheKey);
        const cached = byTransparency?.get(this.materialTransparent);
        if (cached) {
            if (cached.usages === 1) {
                byTransparency.delete(this.materialTransparent);
                if (byTransparency.size === 0) {
                    VxlBatchedBuilder.materialCache.delete(this.materialCacheKey);
                }
                cached.material.dispose();
            }
            else {
                cached.usages--;
            }
        }
    }
    private getPaletteIndex(palette: Palette): number {
        const index = this.palettes.findIndex((p) => p.hash === palette.hash);
        if (index === -1) {
            throw new Error("Provided palette not found in the list of available palettes");
        }
        return index;
    }
    setPalette(palette: Palette): void {
        this.palette = palette;
        if (this.object && this.sections) {
            const index = this.getPaletteIndex(palette);
            this.sections.forEach((section: any) => section.setPaletteIndex(index));
        }
    }
    setExtraLight(light: any): void {
        this.extraLight = light;
        if (this.object && this.sections) {
            this.sections.forEach((section: any) => section.setExtraLight(light));
        }
    }
    setShadow(castShadow: boolean): void {
        this.castShadow = castShadow;
        this.sections?.forEach((section: any) => {
            section.castShadow = castShadow;
        });
    }
    setClippingPlanes(planes: any[]): void {
        this.clippingPlanes = planes;
        if (this.object && this.sections) {
            this.sections.forEach((section: any) => section.setClippingPlanes(planes));
        }
    }
    setOpacity(opacity: number): void {
        this.opacity = opacity;
        if (this.object && this.sections) {
            const transparent = opacity < 1;
            if (transparent !== this.materialTransparent) {
                this.freeMaterial();
                this.materialTransparent = transparent;
                const material = this.useMaterial(this.materialCacheKey!, transparent);
                this.sections.forEach((section) => { section.material = material; });
            }
            this.sections.forEach((section: any) => section.setOpacity(opacity));
        }
    }
    dispose(): void {
        if (this.object) {
            this.freeMaterial();
            this.object = undefined;
        }
    }
}
