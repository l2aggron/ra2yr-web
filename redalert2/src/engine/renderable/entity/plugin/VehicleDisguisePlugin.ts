import { unbox } from "@/util/BoxedVar";
import { MapSpriteTranslation } from "@/engine/renderable/MapSpriteTranslation";
import { ShpRenderable } from "@/engine/renderable/ShpRenderable";
import { ObjectType } from "@/engine/type/ObjectType";
import * as THREE from "three";

/** (frame - DisguiseCreationFrame + 64) mod 256, with C's sign, as retail's `and 800000FFh` fix-up. */
export function mirageDisguisePhase(tick: number, disguisedAtTick: number): number {
    return (tick - disguisedAtTick + 64) % 256;
}

/**
 * Retail TechnoClass::IsClearlyVisibleTo 0x70EE30 (gamemd.exe.asm:1348890-1348980), true = the
 * draw code keeps the unit's own type (the tank), false = it draws the disguise (the draw site
 * asm:1426183-1426194). The owner test is "owner is the local player" (0x50B6F0), a local,
 * unsynced read. SPEC-DIS-27.
 *   (a) the fake-blink runs and the viewer does not own the unit -> tank;
 *   (b) the viewer owns the disguised unit -> the disguise only in phases [72,119];
 *   (c) otherwise the disguise, unless the viewer's sensors cover the unit. No alliance test.
 */
export function mirageShowsTank(view: {
    disguised: boolean;
    fakeBlinking: boolean;
    ownedByViewer: boolean;
    sensedByViewer: boolean;
    phase: number;
}): boolean {
    if (view.fakeBlinking && !view.ownedByViewer) {
        return true;
    }
    if (view.ownedByViewer && view.disguised) {
        return !(view.phase >= 72 && view.phase <= 119);
    }
    if (!view.disguised) {
        return true;
    }
    return view.sensedByViewer;
}

/**
 * Retail TechnoClass::GetDisguiseFlags 0x70ED80 (asm:1348795-1348882), called only for the
 * viewer's own disguised unit: TransLucent25 (flag 2) in [64,68), [76,80), [112,116), [124,128)
 * and TransLucent50 (flag 4) in [68,76), [116,124); as opacity 0.75 and 0.5. SPEC-DIS-28.
 */
export function mirageDisguiseOpacity(phase: number): number {
    if (phase < 64 || phase >= 128 || (phase >= 80 && phase < 112)) {
        return 1;
    }
    if ((phase >= 68 && phase < 76) || (phase >= 116 && phase < 124)) {
        return 0.5;
    }
    return 0.75;
}

export class VehicleDisguisePlugin {
    private gameObject: any;
    private disguiseTrait: any;
    private localPlayer: any;
    private renderable: any;
    private art: any;
    private imageFinder: any;
    private theater: any;
    private camera: any;
    private lighting: any;
    private useSpriteBatching: boolean;
    /** `game.currentTick`, the frame the draw reads (see `update`). Absent in most tester tools. */
    private currentTick?: () => number;

    /** The viewer knows the unit is a tank: hover name, highlight and the position object follow it. */
    private canSeeThroughDisguise: boolean = false;
    private disguiseObj?: THREE.Object3D;
    private disguiseObjName?: string;
    private disguiseRenderable?: ShpRenderable;
    /** The last decision, for `debugGetState` (the e2e probe). */
    private drawn: "tank" | "terrain" = "tank";
    private opacity: number = 1;
    private phase?: number;
    private fakeBlinking: boolean = false;
    private lastTick?: number;

    constructor(gameObject: any, disguiseTrait: any, localPlayer: any, renderable: any, art: any, imageFinder: any, theater: any, camera: any, lighting: any, useSpriteBatching: boolean, currentTick?: () => number) {
        this.gameObject = gameObject;
        this.disguiseTrait = disguiseTrait;
        this.localPlayer = localPlayer;
        this.renderable = renderable;
        this.art = art;
        this.imageFinder = imageFinder;
        this.theater = theater;
        this.camera = camera;
        this.lighting = lighting;
        this.useSpriteBatching = useSpriteBatching;
        this.currentTick = currentTick;
    }

    onCreate(): void { }

    /**
     * The tick is `game.currentTick`, one past the last completed tick. Retail's GameFrameLoop
     * draws (TacticalMap::Redraw, asm:617922) before the frame's logic and increments
     * CurrentFrame at the end of the loop (asm:618413-618415), so its draw reads the frame about
     * to run, the same value.
     * ceiling: with no tick source (the tester tools other than UnitMovementTester) the phase and
     * the fake-blink are unknown; the viewer's own Mirage then draws as the tank, opaque.
     */
    update(_time: number): void {
        if (this.gameObject.isDestroyed ||
            this.gameObject.warpedOutTrait.isActive()) {
            return;
        }

        const disguised = this.disguiseTrait.isDisguised();
        const localPlayer = unbox<any>(this.localPlayer);
        const tick = this.currentTick?.();
        this.lastTick = tick;
        // No local player (a replay) or an observer sees every unit as it is.
        const seesAll = !localPlayer || !!localPlayer.isObserver;
        const ownedByViewer = !!localPlayer && localPlayer === this.gameObject.owner;
        const sensedByViewer = !!localPlayer?.sharedDetectDisguiseTrait?.has(this.gameObject);
        this.fakeBlinking = tick !== undefined && this.disguiseTrait.isFakeBlinking(tick);
        this.phase = tick !== undefined ? mirageDisguisePhase(tick, this.disguiseTrait.getDisguisedAtTick()) : undefined;

        let showTank: boolean;
        this.opacity = 1;
        if (seesAll) {
            showTank = true;
        }
        else if (ownedByViewer && this.phase === undefined) {
            showTank = true;
        }
        else {
            showTank = mirageShowsTank({
                disguised,
                fakeBlinking: this.fakeBlinking,
                ownedByViewer,
                sensedByViewer,
                phase: this.phase ?? 0,
            });
            if (ownedByViewer && disguised && this.phase !== undefined) {
                this.opacity = mirageDisguiseOpacity(this.phase);
            }
        }
        this.canSeeThroughDisguise = seesAll || ownedByViewer || showTank;
        const showTree = disguised && !showTank;
        this.drawn = showTree ? "terrain" : "tank";

        if (showTree) {
            this.ensureDisguiseObj();
            if (this.renderable.mainObj) {
                this.renderable.mainObj.visible = false;
            }
            this.renderable.posObj.visible = this.canSeeThroughDisguise;
            if (this.disguiseObj) {
                this.disguiseObj.visible = true;
                this.disguiseRenderable?.setOpacity(this.opacity);
            }
            this.setMainVehicleOpacity(1);
        }
        else {
            if (this.renderable.mainObj) {
                this.renderable.mainObj.visible = true;
            }
            this.renderable.posObj.visible = true;
            if (this.disguiseObj) {
                this.disguiseObj.visible = false;
            }
            this.setMainVehicleOpacity(this.opacity);
        }

        // Update disguise lighting
        if (this.disguiseObj?.visible && this.disguiseRenderable && disguised) {
            const disguise = this.disguiseTrait.getDisguise();
            if (disguise?.rules.type === ObjectType.Terrain) {
                const terrainArt = this.art.getObject(disguise.rules.name, ObjectType.Terrain);
                const extraLight = this.lighting
                    .compute(terrainArt.lightingType, this.gameObject.tile, this.gameObject.tileElevation)
                    .addScalar(-1);
                this.disguiseRenderable.setExtraLight(extraLight);
            }
        }
    }

    /** The e2e probe: what the local view draws of this unit on the last update. */
    debugGetState(): { drawn: "tank" | "terrain"; opacity: number; phase: number | null; fakeBlinking: boolean; tick: number | null } {
        return {
            drawn: this.drawn,
            opacity: this.opacity,
            phase: this.phase ?? null,
            fakeBlinking: this.fakeBlinking,
            tick: this.lastTick ?? null,
        };
    }

    /** Builds the terrain sprite, again when a new disguise picked another tree. */
    private ensureDisguiseObj(): void {
        const disguise = this.disguiseTrait.getDisguise();
        if (!disguise || disguise.rules.type !== ObjectType.Terrain) return;
        if (this.disguiseObj && this.disguiseObjName === disguise.rules.name) return;
        this.removeDisguiseObj();
        const terrainArt = this.art.getObject(disguise.rules.name, ObjectType.Terrain);
        this.disguiseObj = this.createDisguiseObj(terrainArt);
        this.disguiseObjName = disguise.rules.name;
        this.renderable.get3DObject().add(this.disguiseObj);
    }

    private removeDisguiseObj(): void {
        if (this.disguiseObj) {
            this.renderable.get3DObject().remove(this.disguiseObj);
            this.disguiseObj = undefined;
            this.disguiseObjName = undefined;
        }
        this.disguiseRenderable?.dispose();
        this.disguiseRenderable = undefined;
    }

    private setMainVehicleOpacity(opacity: number): void {
        if (this.renderable.vxlBuilders) {
            for (const builder of this.renderable.vxlBuilders) {
                builder.setOpacity(opacity);
            }
        }
        if (this.renderable.shpRenderable) {
            this.renderable.shpRenderable.setOpacity(opacity);
        }
        if (this.renderable.placeholder) {
            this.renderable.placeholder.setOpacity(opacity);
        }
    }

    private createDisguiseObj(disguise: any): THREE.Object3D {
        const obj = new THREE.Object3D();
        obj.matrixAutoUpdate = false;
        const width = 1;
        const height = 1;
        const translation = new MapSpriteTranslation(width, height);
        const { spriteOffset, anchorPointWorld } = translation.compute();
        obj.position.x = anchorPointWorld.x;
        obj.position.z = anchorPointWorld.y;
        obj.updateMatrix();
        const images = this.imageFinder.findByObjectArt(disguise);
        const palette = this.theater.getPalette(disguise.paletteType, disguise.customPaletteName);
        const renderable = ShpRenderable.factory(images, palette, this.camera, spriteOffset, disguise.hasShadow);
        renderable.setBatched(this.useSpriteBatching);
        if (this.useSpriteBatching) {
            renderable.setBatchPalettes([palette]);
        }
        renderable.setFrame(0);
        renderable.create3DObject();
        obj.add(renderable.get3DObject());
        this.disguiseRenderable = renderable;
        return obj;
    }

    updateLighting(): void {
        if (this.disguiseObj?.visible && this.disguiseRenderable) {
            const disguise = this.disguiseTrait.getDisguise();
            if (disguise) {
                if (disguise.rules.type !== ObjectType.Terrain) {
                    throw new Error("Unsupported disguise type " + ObjectType[disguise.rules.type]);
                }
                const terrainObj = this.art.getObject(disguise.rules.name, ObjectType.Terrain);
                this.disguiseRenderable.setExtraLight(this.lighting
                    .compute(terrainObj.lightingType, this.gameObject.tile, this.gameObject.tileElevation)
                    .addScalar(-1));
            }
        }
    }

    onRemove(): void {
        this.setMainVehicleOpacity(1);
        if (this.disguiseObj) {
            this.renderable.get3DObject().remove(this.disguiseObj);
            this.disguiseObj = undefined;
            this.disguiseObjName = undefined;
        }
    }

    getUiNameOverride(): string | undefined {
        if (this.gameObject.disguiseTrait?.hasTerrainDisguise() &&
            !this.canSeeThroughDisguise) {
            return "";
        }
    }

    shouldDisableHighlight(): boolean {
        return (!!this.gameObject.disguiseTrait?.hasTerrainDisguise() &&
            !this.canSeeThroughDisguise);
    }

    dispose(): void {
        this.disguiseRenderable?.dispose();
    }
}
