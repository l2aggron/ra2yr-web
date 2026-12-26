import { Coords } from "@/game/Coords";
import { ImageFinder } from "@/engine/ImageFinder";
import { BatchShpBuilder } from "@/engine/renderable/builder/BatchShpBuilder";
import { ShpAggregator } from "@/engine/renderable/builder/ShpAggregator";
import { MapSpriteTranslation } from "@/engine/renderable/MapSpriteTranslation";
import { ShadowRenderable } from "@/engine/renderable/ShadowRenderable";
import { drawInCasterSlot, SHADOW_BATCH_SLOT_OFFSET } from "@/engine/renderable/entity/unit/bridgeRenderOrder";
import { isNotNullOrUndefined } from "@/util/typeGuard";
import * as THREE from "three";
import { MathUtils as EngineMathUtils } from "@/engine/gfx/MathUtils";
import { ObjectType } from "@/engine/type/ObjectType";

// ZAdjust counts screen rows of the ground: a cell step toward the viewer is 15 rows and moves
// the depth by 15 rows / tan(pitch). Infantry draws at -10 (dword_825500, asm:500290), a fence or a
// crate at -15 - 2, so the fence is 7 rows nearer than a soldier on its cell.
// ceiling: a wall and a rock (-2) are 8 rows farther than that soldier in retail and level with him
// here; it can show only for a soldier less than half a cell behind one.
// translateTowardsCamera applies the remaining cos(camera.rotation.y) scale.
const OVERLAY_ADVANCE_ROWS = 7;
export function advanceOverlay(position: THREE.Vector3, camera: THREE.Camera, obj: {
    rules: { wall: boolean; isARock: boolean }; art: { flat: boolean };
}): void {
    if (obj.art.flat || obj.rules.wall || obj.rules.isARock)
        return;
    const shift = new THREE.Object3D();
    EngineMathUtils.translateTowardsCamera(shift, camera, OVERLAY_ADVANCE_ROWS * Coords.ISO_WORLD_SCALE / Math.tan(-camera.rotation.x));
    position.add(shift.position);
}

interface BatchShpSpec {
    shpFile: any;
    frameNo: number;
    depth: number;
    flat: boolean;
    position: THREE.Vector3;
    offset: THREE.Vector2;
    lightMult?: THREE.Color;
}
interface ObjectSpecs {
    main: BatchShpSpec;
    shadow?: BatchShpSpec;
}
export class MapSpriteBatchLayer {
    private label: string;
    private spriteUseDepth: (obj: any) => number;
    private theater: any;
    private art: any;
    private imageFinder: ImageFinder;
    private camera: any;
    private lighting: any;
    private shpAggregator: ShpAggregator;
    private textureCache: Map<string, any>;
    private batchShpSpecsByObject: Map<any, ObjectSpecs>;
    private batchShpBuilders: Map<string, BatchShpBuilder[]>;
    private shadowBatchShpBuilders: BatchShpBuilder[];
    private batchedObjectRules: Set<any>;
    private aggregatedImageData: any;
    private target?: THREE.Object3D;
    public meshRenderOrder: number = 0;
    public meshNoDepth: boolean = false;
    private sortPending: boolean = false;
    private lastSortTime: number = 0;
    constructor(label: string, batchedObjectRules: any[], spriteUseDepth: (obj: any) => number, theater: any, art: any, imageFinder: ImageFinder, camera: any, lighting: any, shpAggregator: ShpAggregator) {
        this.label = label;
        this.spriteUseDepth = spriteUseDepth;
        this.theater = theater;
        this.art = art;
        this.imageFinder = imageFinder;
        this.camera = camera;
        this.lighting = lighting;
        this.shpAggregator = shpAggregator;
        this.textureCache = new Map();
        this.batchShpSpecsByObject = new Map();
        this.batchShpBuilders = new Map();
        this.shadowBatchShpBuilders = [];
        this.batchedObjectRules = new Set(batchedObjectRules);
        this.aggregatedImageData = this.createAggregatedShpFile(`agg_${label}.shp`);
    }
    get3DObject(): THREE.Object3D | undefined {
        return this.target;
    }
    create3DObject(): void {
        let obj = this.get3DObject();
        if (!obj) {
            obj = new THREE.Object3D();
            obj.name = this.label;
            obj.matrixAutoUpdate = false;
            this.target = obj;
        }
    }
    private createAggregatedShpFile(filename: string): any {
        const shpFrameInfos = [...this.batchedObjectRules.values()]
            .map((rule) => {
            const objectArt = this.art.getObject(rule.name, rule.type);
            let imageData;
            try {
                imageData = this.imageFinder.findByObjectArt(objectArt);
            }
            catch (error) {
                if (error instanceof ImageFinder.MissingImageError)
                    return;
                throw error;
            }
            return ShpAggregator.getShpFrameInfo(imageData, objectArt.hasShadow);
        })
            .filter(isNotNullOrUndefined);
        return this.shpAggregator.aggregate(shpFrameInfos, filename);
    }
    update(deltaTime: number): void {
        // Deterministic draw order for ground sprites (see resortBuilders).
        // Debounced: initial map load streams objects in for a few frames, and
        // ore add/remove churn shouldn't trigger a repack every tick.
        if (this.sortPending && performance.now() - this.lastSortTime > 1000) {
            this.sortPending = false;
            this.lastSortTime = performance.now();
            this.resortBuilders();
        }
    }
    /**
     * Repacks batch slots into isometric painter order: sprites lower on the
     * screen draw over the ones above, matching the original engine's
     * row-by-row cell rendering. These layers render with depth testing off,
     * so slot order alone decides overlap winners — left to async art-load
     * arrival order it differs per machine (iPad drew bright pavement over
     * the dark paths that Mac rendered on top).
     */
    private resortBuilders(): void {
        const byPainterOrder = (a: any, b: any) =>
            (a.position.x + a.position.z) - (b.position.x + b.position.z) ||
            (a.position.x - a.position.z) - (b.position.x - b.position.z) ||
            a.frameNo - b.frameNo;
        for (const builders of this.batchShpBuilders.values()) {
            for (const builder of builders) {
                builder.resort(byPainterOrder);
            }
        }
        // Shadow builders are skipped: uniform translucent black, order-independent.
    }
    updateLighting(): void {
        this.batchShpSpecsByObject.forEach((specs, obj) => {
            specs.main.lightMult?.copy(this.lighting.compute(obj.art.lightingType, obj.tile));
        });
        [...this.batchShpBuilders.values()]
            .flat()
            .forEach((builder) => builder.updateLighting());
    }
    shouldBeBatched(obj: any): boolean {
        return this.batchedObjectRules.has(obj.rules);
    }
    private getBatchKey(obj: any): string {
        return obj.art.paletteType + "_" + obj.art.customPaletteName;
    }
    addObject(obj: any): void {
        const batchKey = this.getBatchKey(obj);
        let builders = this.batchShpBuilders.get(batchKey);
        if (!builders) {
            builders = [];
            this.batchShpBuilders.set(batchKey, builders);
        }
        let availableBuilder = builders.find((builder) => !builder.isFull());
        if (!availableBuilder) {
            if (!this.get3DObject())
                throw new Error("Not implemented");
            const palette = this.theater.getPalette(obj.art.paletteType, obj.art.customPaletteName);
            const newBuilder = new BatchShpBuilder(this.aggregatedImageData.file, palette, this.camera, this.textureCache, undefined, undefined, undefined, Coords.ISO_WORLD_SCALE);
            builders.push(newBuilder);
            const mesh = newBuilder.build();
            mesh.renderOrder = this.meshRenderOrder;
            if (this.meshNoDepth) {
                const mat = mesh.material as THREE.Material;
                mat.depthTest = false;
                mat.depthWrite = false;
            }
            this.get3DObject()!.add(mesh);
            availableBuilder = newBuilder;
        }
        const mainSpec = this.buildBatchShpSpec(obj, this.aggregatedImageData);
        const groundPosition = mainSpec.position;
        if (obj.rules.type === ObjectType.Overlay && !this.meshNoDepth) {
            mainSpec.position = groundPosition.clone();
            advanceOverlay(mainSpec.position, this.camera, obj);
        }
        availableBuilder.add(mainSpec as any);
        let shadowSpec: BatchShpSpec | undefined;
        if (obj.art.hasShadow) {
            let shadowBuilder = this.shadowBatchShpBuilders.find((builder) => !builder.isFull());
            if (!shadowBuilder) {
                if (!this.get3DObject())
                    throw new Error("Not implemented");
                const newShadowBuilder = new BatchShpBuilder(this.aggregatedImageData.file, ShadowRenderable.getOrCreateShadowPalette(), this.camera, this.textureCache, 0.5, true, undefined, Coords.ISO_WORLD_SCALE);
                this.shadowBatchShpBuilders.push(newShadowBuilder);
                const shadowMesh = newShadowBuilder.build();
                this.prepareShadowMesh(shadowMesh);
                this.get3DObject()!.add(shadowMesh);
                shadowBuilder = newShadowBuilder;
            }
            shadowSpec = this.buildShadowBatchShpSpec({ ...mainSpec, position: groundPosition }, this.aggregatedImageData);
            shadowBuilder.add(shadowSpec as any);
        }
        this.batchShpSpecsByObject.set(obj, { main: mainSpec, shadow: shadowSpec });
        this.sortPending = true;
    }
    /** Draw state of one shadow batch mesh (a `BatchShpBuilder` with opacity 0.5, transparent). */
    prepareShadowMesh(shadowMesh: THREE.Mesh): void {
        shadowMesh.name = this.label + "_shadow";
        // In the layer's own slot, after its sprites: a high-bridge deck drawn
        // later covers the shadow of a tree under it. Before the ground
        // receiver and writing depth, so the receiver adds no second layer
        // under a tree shadow (drawInCasterSlot).
        drawInCasterSlot(shadowMesh, this.meshRenderOrder, this.meshRenderOrder, {
            slotOffset: SHADOW_BATCH_SLOT_OFFSET,
            depthWrite: true,
        });
        if (this.meshNoDepth) {
            const mat = shadowMesh.material as THREE.Material;
            mat.depthTest = false;
            mat.depthWrite = false;
        }
    }
    private buildBatchShpSpec(obj: any, aggregatedData: any): BatchShpSpec {
        const foundation = obj.getFoundation();
        const spriteTranslation = new MapSpriteTranslation(foundation.width, foundation.height);
        const worldPosition = obj.position.worldPosition.clone();
        const { spriteOffset, anchorPointWorld } = spriteTranslation.compute();
        worldPosition.x += anchorPointWorld.x;
        worldPosition.z += anchorPointWorld.y;
        const imageData = this.imageFinder.findByObjectArt(obj.art);
        const imageIndex = aggregatedData.imageIndexes.get(imageData);
        if (imageIndex === undefined) {
            throw new Error("SHP file not found in aggregated image data");
        }
        return {
            shpFile: imageData,
            frameNo: imageIndex,
            depth: this.spriteUseDepth(obj),
            flat: obj.art.flat,
            position: worldPosition,
            offset: spriteOffset.clone().add(obj.art.getDrawOffset()),
            lightMult: this.lighting.compute(obj.art.lightingType, obj.tile),
        };
    }
    private buildShadowBatchShpSpec(mainSpec: BatchShpSpec, aggregatedData: any): BatchShpSpec {
        const imageIndex = aggregatedData.imageIndexes.get(mainSpec.shpFile);
        if (imageIndex === undefined) {
            throw new Error("SHP file not found in aggregated image data");
        }
        return {
            ...mainSpec,
            position: mainSpec.position.clone().add(new THREE.Vector3(0, 0.1, 0)),
            flat: true,
            frameNo: imageIndex + aggregatedData.file.numImages / 2,
            lightMult: undefined,
        };
    }
    removeObject(obj: any): void {
        const specs = this.batchShpSpecsByObject.get(obj);
        if (!specs)
            return;
        const batchKey = this.getBatchKey(obj);
        const builders = this.batchShpBuilders.get(batchKey);
        const mainBuilder = builders?.find((builder) => builder.has(specs.main as any));
        if (mainBuilder) {
            mainBuilder.remove(specs.main as any);
            if (mainBuilder.isEmpty() && builders!.length > 1) {
                this.get3DObject()?.remove(mainBuilder.build());
                mainBuilder.dispose();
                builders?.splice(builders.indexOf(mainBuilder), 1);
            }
            if (specs.shadow) {
                const shadowBuilder = this.shadowBatchShpBuilders.find((builder) => builder.has(specs.shadow as any));
                shadowBuilder?.remove(specs.shadow as any);
                if (shadowBuilder?.isEmpty() && this.shadowBatchShpBuilders.length > 1) {
                    this.get3DObject()?.remove(shadowBuilder.build());
                    shadowBuilder.dispose();
                    this.shadowBatchShpBuilders.splice(this.shadowBatchShpBuilders.indexOf(shadowBuilder), 1);
                }
            }
            this.batchShpSpecsByObject.delete(obj);
            this.sortPending = true;
        }
    }
    hasObject(obj: any): boolean {
        return this.batchShpSpecsByObject.has(obj);
    }
    getObjectFrameCount(obj: any): number {
        const specs = this.batchShpSpecsByObject.get(obj);
        if (!specs) {
            throw new Error(`Batch SHP spec for object "${obj.name}" not found`);
        }
        return specs.main.shpFile.numImages * (specs.shadow ? 0.5 : 1);
    }
    setObjectFrame(obj: any, frameIndex: number): void {
        const specs = this.batchShpSpecsByObject.get(obj);
        if (!specs) {
            throw new Error(`Batch SHP spec for object "${obj.name}" not found`);
        }
        if (frameIndex >= specs.main.shpFile.numImages * (specs.shadow ? 0.5 : 1)) {
            return;
        }
        const baseImageIndex = this.aggregatedImageData.imageIndexes.get(specs.main.shpFile);
        specs.main.frameNo = baseImageIndex + frameIndex;
        if (specs.shadow) {
            specs.shadow.frameNo = specs.main.frameNo + this.aggregatedImageData.file.numImages / 2;
        }
        const batchKey = this.getBatchKey(obj);
        const mainBuilder = this.batchShpBuilders
            .get(batchKey)
            ?.find((builder) => builder.has(specs.main as any));
        mainBuilder?.update(specs.main as any);
        if (specs.shadow) {
            const shadowBuilder = this.shadowBatchShpBuilders.find((builder) => builder.has(specs.shadow as any));
            shadowBuilder?.update(specs.shadow as any);
        }
    }
    dispose(): void {
        [
            ...this.batchShpBuilders.values(),
            ...this.shadowBatchShpBuilders,
        ]
            .flat()
            .forEach((builder) => builder.dispose());
        [...this.textureCache.values()].forEach((texture) => texture.dispose());
        this.textureCache.clear();
    }
}
