import { GameSpeed } from "@/game/GameSpeed";
import { WithPosition } from "@/engine/renderable/WithPosition";
import { AnimProps } from "@/engine/AnimProps";
import { Animation, AnimationState } from "@/engine/Animation";
import { ShpRenderable } from "@/engine/renderable/ShpRenderable";
import { ImageFinder } from "@/engine/ImageFinder";
import { DebugUtils } from "@/engine/gfx/DebugUtils";
import { MapSpriteTranslation } from "@/engine/renderable/MapSpriteTranslation";
import { SimpleRunner } from "@/engine/animation/SimpleRunner";
import { MathUtils } from "@/engine/gfx/MathUtils";
import { Coords } from "@/game/Coords";
import { setBucketRenderOrder } from "@/engine/renderable/entity/unit/bridgeRenderOrder";
import * as THREE from 'three';
interface ObjectArt {
    paletteType: string;
    customPaletteName?: string;
    startSound?: string;
    report?: string;
    translucent: boolean;
    translucency: number;
    zAdjust?: number;
    flat: boolean;
    art: any;
    getDrawOffset(): {
        x: number;
        y: number;
    };
}
interface Theater {
    getPalette(paletteType: string, customPaletteName?: string): any;
}
interface Camera {
}
interface DebugFrame {
    value: boolean;
}
interface WorldSound {
    playEffect(sound: string, position: THREE.Vector3, param3?: any, param4?: number, param5?: number): SoundHandle;
}
interface SoundHandle {
    isLoop: boolean;
    stop(): void;
}
interface Palette {
    clone(): Palette;
    remap(colorMap: any): void;
}
export class Anim {
    public objectArt: ObjectArt;
    public extraOffset: {
        x: number;
        y: number;
    };
    public imageFinder: ImageFinder;
    public theater: Theater;
    public camera: Camera;
    public debugFrame: DebugFrame;
    public gameSpeed: number;
    public useSpriteBatching: boolean;
    public extraLight: THREE.Vector3;
    public worldSound?: WorldSound;
    public renderOrder: number = 0;
    // The bridge bucket (bridgeRenderOrder.ts): 0 leaves the meshes alone. Kept
    // apart from `renderOrder`, which also turns depth testing off and bars batching.
    private bridgeBucket: number = 0;
    public name: string;
    public palette: Palette;
    public withPosition: WithPosition;
    private target?: THREE.Object3D;
    private mainObj?: ShpRenderable;
    private animation?: Animation;
    private animationRunner?: SimpleRunner;
    private shpFile?: any;
    private soundHandle?: SoundHandle;
    // Set when the SHP lookup failed: there is no Animation to reach STOPPED,
    // so `isAnimFinished()` has to say so itself (see createMainObject).
    private imageMissing: boolean = false;
    constructor(name: string, objectArt: ObjectArt, extraOffset: {
        x: number;
        y: number;
    }, imageFinder: ImageFinder, theater: Theater, camera: Camera, debugFrame: DebugFrame, gameSpeed: number, useSpriteBatching: boolean, extraLight: THREE.Vector3 = new THREE.Vector3(0, 0, 0), worldSound?: WorldSound, palette?: Palette) {
        this.objectArt = objectArt;
        this.extraOffset = extraOffset;
        this.imageFinder = imageFinder;
        this.theater = theater;
        this.camera = camera;
        this.debugFrame = debugFrame;
        this.gameSpeed = gameSpeed;
        this.useSpriteBatching = useSpriteBatching;
        this.extraLight = extraLight;
        this.worldSound = worldSound;
        this.name = name;
        this.palette = palette ?? this.theater.getPalette(this.objectArt.paletteType, this.objectArt.customPaletteName);
        this.withPosition = new WithPosition();
    }
    get3DObject(): THREE.Object3D | undefined {
        return this.target;
    }
    create3DObject(): void {
        let obj = this.get3DObject();
        if (!obj) {
            obj = new THREE.Object3D();
            obj.name = "anim_" + this.name;
            this.target = obj;
            obj.matrixAutoUpdate = false;
            this.withPosition.matrixUpdate = true;
            this.withPosition.applyTo(this);
            this.createObjects(obj);
        }
    }
    setPosition(position: {
        x: number;
        y: number;
        z: number;
    }): void {
        this.withPosition.setPosition(position.x, position.y, position.z);
    }
    getPosition(): THREE.Vector3 {
        return this.withPosition.getPosition();
    }
    /** Drive an attached animation from simulation time without ticking its runner. */
    setTransitionFrame(elapsedTicks: number, reverse: boolean): void {
        const props = this.animation?.props;
        if (!props) return;
        // Retail 0x421EA0 starts reverse playback at End - 1. Without End,
        // frameCount already excludes the shadow half of the SHP.
        const last = Math.min(props.frameCount, props.art.getNumber("End", props.frameCount)) - 1;
        // ceiling: the simulation assumes 60 frames without End. Hold the
        // endpoint until it finishes, pending SHP lengths in simulation art.
        const step = Math.floor(elapsedTicks * props.rate / GameSpeed.BASE_TICKS_PER_SECOND);
        const frame = reverse ? Math.max(props.start, last - step) : Math.min(last, props.start + step);
        this.mainObj?.setFrame(frame);
    }
    playStartSound(): void {
        const sound = this.objectArt.startSound ?? this.objectArt.report;
        if (sound && !this.soundHandle &&
            this.animation?.getState() === AnimationState.NOT_STARTED) {
            // Retail plays the sound at the anim's own coordinates (AnimClass
            // update, gamemd 0x423AC0: vtable +0x48 GetCoords ->
            // StartAudioController). `withPosition` is local to whatever the
            // anim hangs under (an infantry's posWrap, a building), so the
            // world position comes from the scene graph. getWorldPosition
            // rebuilds matrixWorld from each ancestor's .matrix, so a parent
            // with matrixAutoUpdate off must keep its .matrix current.
            const worldPosition = this.target!.getWorldPosition(new THREE.Vector3());
            this.soundHandle = this.worldSound?.playEffect(sound, worldPosition, undefined, 1, 0.25);
        }
    }
    update(deltaTime: number): void {
        if (this.animationRunner && this.animation && this.mainObj) {
            this.playStartSound();
            this.animationRunner.tick(deltaTime);
            const obj = this.mainObj.get3DObject();
            if (obj) {
                obj.visible = this.animation.getState() !== AnimationState.DELAYED;
            }
            this.mainObj.setFrame(this.animationRunner.getCurrentFrame());
            const isTranslucent = this.objectArt.translucent;
            const translucency = this.objectArt.translucency;
            if (isTranslucent || translucency > 0) {
                let opacity: number;
                if (isTranslucent) {
                    const props = this.animation.props;
                    opacity = 1 - this.animationRunner.getCurrentFrame() / (props.end - props.start);
                }
                else {
                    opacity = 1 - translucency;
                }
                this.mainObj.setOpacity(opacity);
            }
        }
    }
    private createObjects(parentObj: THREE.Object3D): void {
        const dimensions = { width: 1, height: 1 };
        if (this.debugFrame.value) {
            const wireframe = DebugUtils.createWireframe(dimensions, 0);
            parentObj.add(wireframe);
        }
        const spriteTranslation = new MapSpriteTranslation(dimensions.width, dimensions.height);
        const { spriteOffset, anchorPointWorld } = spriteTranslation.compute();
        const anchorOffset = this.computeSpriteAnchorOffset(spriteOffset);
        const container = new THREE.Object3D();
        container.matrixAutoUpdate = false;
        this.mainObj = this.createMainObject(anchorOffset);
        if (this.mainObj) {
            this.mainObj.setExtraLight(this.extraLight);
            const shouldBatch = this.useSpriteBatching && !this.renderOrder;
            this.mainObj.setBatched(shouldBatch);
            if (shouldBatch) {
                this.mainObj.setBatchPalettes([this.palette]);
            }
            const isTranslucent = this.objectArt.translucent;
            const translucency = this.objectArt.translucency;
            if (isTranslucent || translucency > 0) {
                this.mainObj.setForceTransparent(true);
            }
            this.mainObj.create3DObject();
            if (this.renderOrder) {
                if (shouldBatch) {
                    throw new Error("Render order not supported with batching");
                }
                const shapeMesh = this.mainObj.getShapeMesh();
                shapeMesh.renderOrder = this.renderOrder;
                (shapeMesh as any).material.depthTest = !this.renderOrder;
                (shapeMesh as any).material.transparent = !!this.renderOrder;
            }
            const mainObj3D = this.mainObj.get3DObject();
            if (this.bridgeBucket && mainObj3D) {
                // Only the draw order moves; depthTest and transparent stay as
                // the sprite made them. Batches key on renderOrder (MeshBatchManager).
                setBucketRenderOrder(mainObj3D, this.bridgeBucket);
            }
            if (mainObj3D) {
                container.add(mainObj3D);
            }
            container.position.x = anchorPointWorld.x;
            container.position.z = anchorPointWorld.y;
            if (this.objectArt.zAdjust) {
                MathUtils.translateTowardsCamera(container, this.camera as any, -this.objectArt.zAdjust * Coords.ISO_WORLD_SCALE);
            }
            container.updateMatrix();
            parentObj.add(container);
        }
    }
    setExtraLight(light: THREE.Vector3): void {
        this.extraLight = light;
        this.mainObj?.setExtraLight(this.extraLight);
    }
    setRenderOrder(order: number): void {
        if (this.mainObj) {
            throw new Error("Render order must be set before 3DObject is created");
        }
        this.renderOrder = order;
    }
    /** Puts the anim's meshes in a bridge bucket; like setRenderOrder, before the 3D object exists. */
    setBridgeBucket(bucket: number): void {
        if (this.mainObj) {
            throw new Error("Bridge bucket must be set before 3DObject is created");
        }
        this.bridgeBucket = bucket;
    }
    private computeSpriteAnchorOffset(spriteOffset: {
        x: number;
        y: number;
    }): {
        x: number;
        y: number;
    } {
        const drawOffset = this.objectArt.getDrawOffset();
        return {
            x: spriteOffset.x + drawOffset.x + this.extraOffset.x,
            y: spriteOffset.y + drawOffset.y + this.extraOffset.y
        };
    }
    private createMainObject(offset: {
        x: number;
        y: number;
    }): ShpRenderable | undefined {
        let shpFile: any;
        try {
            shpFile = this.shpFile = this.imageFinder.findByObjectArt(this.objectArt as any);
        }
        catch (error) {
            if (error instanceof ImageFinder.MissingImageError) {
                // Nothing to draw and nothing to tick, so the anim counts as
                // finished from here: without this a TransientAnim's
                // `isAnimFinished()` compared undefined to STOPPED forever and
                // the invisible object stayed in the container for the rest of
                // the match. The name goes in the warning because the error
                // only carries the art name, and one anim's is another's.
                this.imageMissing = true;
                console.warn(`Anim "${this.name}": ${error.message}`);
                return undefined;
            }
            throw error;
        }
        const animProps = new AnimProps(this.objectArt.art, shpFile);
        const renderable = ShpRenderable.factory(shpFile, this.palette, this.camera, offset, animProps.shadow);
        renderable.setFlat(this.objectArt.flat);
        this.animation = new Animation(animProps, this.gameSpeed as any);
        this.animationRunner = new SimpleRunner();
        this.animationRunner.animation = this.animation;
        return renderable;
    }
    getAnimProps(): AnimProps | undefined {
        return this.animation?.props;
    }
    getShpFile(): any {
        return this.shpFile;
    }
    remapColor(colorMap: any): void {
        if (this.mainObj) {
            throw new Error("Palette can only be remapped before creating 3DObject");
        }
        const clonedPalette = this.palette.clone();
        clonedPalette.remap(colorMap);
        this.palette = clonedPalette;
    }
    isAnimFinished(): boolean {
        return this.imageMissing || this.animation?.getState() === AnimationState.STOPPED;
    }
    endAnimationLoop(): void {
        this.animation?.endLoopAndPlayToEnd();
    }
    reset(): void {
        this.animation?.reset();
    }
    dispose(): void {
        this.mainObj?.dispose();
        if (this.soundHandle?.isLoop) {
            this.soundHandle.stop();
        }
    }
}
