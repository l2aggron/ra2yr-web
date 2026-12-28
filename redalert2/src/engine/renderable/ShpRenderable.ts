import { LATE_HULL_ORDER } from './fx/airDrawSlot';
import { ShpBuilder } from "./builder/ShpBuilder";
import { ShadowRenderable } from "./ShadowRenderable";
import { Coords } from "@/game/Coords";
import * as THREE from "three";
export class ShpRenderable {
    private builder: ShpBuilder;
    private shadowRenderable?: ShadowRenderable;
    private zShapeFixBuilder?: ShpBuilder;
    private target?: THREE.Object3D;
    private shapeMesh?: THREE.Object3D;
    private zShapeFixMesh?: THREE.Object3D;
    private shadowMesh?: THREE.Object3D;
    private bodyRenderOrder?: number;
    private waveBucket?: number;
    private opacity: number = 1;
    static factory(shpFile: any, palette: any, camera: any, drawOffset: {
        x: number;
        y: number;
    }, hasShadow: boolean = false, shadowHeightTileAdjust: number = 0, useBatching: boolean = false, frameOffset: number = 0, hasZShapeFix: boolean = false): ShpRenderable {
        const shadowRenderable = hasShadow
            ? new ShadowRenderable(shpFile, camera, drawOffset, shadowHeightTileAdjust)
            : undefined;
        const isoWorldScale = Coords.ISO_WORLD_SCALE;
        let builder = new ShpBuilder(shpFile, palette, camera, isoWorldScale, useBatching, frameOffset);
        builder.setOffset(drawOffset);
        let zShapeFixBuilder: ShpBuilder | undefined;
        if (hasZShapeFix) {
            zShapeFixBuilder = new ShpBuilder(shpFile, palette, camera, isoWorldScale, useBatching, frameOffset);
            zShapeFixBuilder.setOffset(drawOffset);
            zShapeFixBuilder.flat = true;
        }
        return new ShpRenderable(builder, shadowRenderable, zShapeFixBuilder);
    }
    constructor(builder: ShpBuilder, shadowRenderable?: ShadowRenderable, zShapeFixBuilder?: ShpBuilder) {
        this.builder = builder;
        this.shadowRenderable = shadowRenderable;
        this.zShapeFixBuilder = zShapeFixBuilder;
    }
    get3DObject(): THREE.Object3D | undefined {
        return this.target;
    }
    setBatched(batched: boolean): void {
        this.builder.setBatched(batched);
        this.zShapeFixBuilder?.setBatched(batched);
        this.shadowRenderable?.setBatched(batched);
    }
    setBatchPalettes(palettes: any[]): void {
        this.builder.setBatchPalettes(palettes);
        this.zShapeFixBuilder?.setBatchPalettes(palettes);
    }
    setSize(size: number): void {
        this.builder.setSize(size);
        this.zShapeFixBuilder?.setSize(size);
        this.shadowRenderable?.setSize(size);
    }
    getFlat(): boolean {
        return this.builder.flat;
    }
    setFlat(flat: boolean): void {
        this.builder.flat = flat;
    }
    setFrame(frame: number): void {
        if (this.builder.getFrame() !== frame) {
            this.builder.setFrame(frame);
            this.zShapeFixBuilder?.setFrame(frame);
            this.shadowRenderable?.setBaseFrame(frame);
        }
    }
    getFrame(): number {
        return this.builder.getFrame();
    }
    setFrameOffset(offset: number): void {
        this.builder.setFrameOffset(offset);
        this.zShapeFixBuilder?.setFrameOffset(offset);
        this.shadowRenderable?.setFrameOffset(offset);
    }
    setPalette(palette: any): void {
        this.builder.setPalette(palette);
        this.zShapeFixBuilder?.setPalette(palette);
    }
    setExtraLight(light: any): void {
        this.builder.setExtraLight(light);
        this.zShapeFixBuilder?.setExtraLight(light);
    }
    setOpacity(opacity: number): void {
        this.builder.setOpacity(opacity);
        this.zShapeFixBuilder?.setOpacity(opacity);
        this.opacity = opacity;
        this.updateBodyRenderOrder();
    }
    setForceTransparent(transparent: boolean): void {
        this.builder.setForceTransparent(transparent);
        this.zShapeFixBuilder?.setForceTransparent(transparent);
    }
    get frameCount(): number {
        return this.shadowRenderable
            ? this.builder.frameCount / 2
            : this.builder.frameCount;
    }
    getShapeMesh(): THREE.Object3D | undefined {
        return this.shapeMesh;
    }
    /**
     * Moves the sprite and its flat depth copy in the draw order; the shadow keeps its slot.
     * A half-transparent body goes back to slot 0: it still writes depth, so drawn first among the
     * transparent meshes it would cut the shadows and anims behind it out of the picture.
     */
    setBodyRenderOrder(order: number): void {
        this.bodyRenderOrder = order;
        this.updateBodyRenderOrder();
    }
    setWaveStencil(ref: number, bucket: number): void {
        this.builder.setWaveStencil(ref);
        this.zShapeFixBuilder?.setWaveStencil(ref);
        this.waveBucket = ref ? bucket : undefined;
        this.updateBodyRenderOrder(bucket);
    }
    private updateBodyRenderOrder(restoredBucket?: number): void {
        const bucket = this.waveBucket ?? restoredBucket;
        if (bucket === undefined && this.bodyRenderOrder === undefined) return;
        for (const mesh of [this.shapeMesh, this.zShapeFixMesh]) {
            if (!mesh) continue;
            if (bucket !== undefined) {
                const material = (mesh as THREE.Mesh).material as THREE.Material;
                mesh.renderOrder = this.waveBucket !== undefined && !material.transparent ? LATE_HULL_ORDER : bucket;
            } else {
                mesh.renderOrder = this.opacity < 1 ? 0 : this.bodyRenderOrder!;
            }
        }
    }
    getShadowMesh(): THREE.Object3D | undefined {
        return this.shadowMesh;
    }
    /** See ShadowRenderable.setOffsetShift; a no-op without a shadow. */
    setShadowOffsetShift(shift: {
        x: number;
        y: number;
    }): void {
        this.shadowRenderable?.setOffsetShift(shift);
    }
    /** See ShadowRenderable.drawOverDecks; a no-op without a shadow. */
    drawShadowOverDecks(): void {
        this.shadowRenderable?.drawOverDecks();
    }
    setShadowVisible(visible: boolean): void {
        this.shadowRenderable?.setVisible(visible);
    }
    create3DObject(): void {
        if (!this.target) {
            this.shapeMesh = this.builder.build();
            if (this.shadowRenderable || this.zShapeFixBuilder) {
                const container = new THREE.Object3D();
                container.matrixAutoUpdate = false;
                container.add(this.shapeMesh);
                if (this.shadowRenderable) {
                    this.shadowRenderable.create3DObject();
                    this.shadowMesh = this.shadowRenderable.get3DObject();
                    container.add(this.shadowMesh);
                }
                if (this.zShapeFixBuilder) {
                    this.zShapeFixMesh = this.zShapeFixBuilder.build();
                    container.add(this.zShapeFixMesh!);
                }
                this.target = container;
            }
            else {
                this.target = this.shapeMesh;
            }
        }
    }
    update(delta: number): void { }
    dispose(): void {
        this.builder.dispose();
        this.zShapeFixBuilder?.dispose();
        this.shadowRenderable?.dispose();
    }
}
