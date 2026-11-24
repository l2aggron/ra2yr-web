import { Coords } from "@/game/Coords";
import { TrailerSmokeFx } from "@/engine/renderable/fx/TrailerSmokeFx";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { LandType } from "@/game/type/LandType";
import { LocomotorType } from "@/game/type/LocomotorType";
import * as THREE from "three";

/**
 * Retail ShipLocomotionClass::Process 0x69FC10 (decompile c:557590-557605)
 * spawns one [AudioVisual] Wake anim on every game frame with
 * `CurrentFrame % 8 == 0` (SPEC-LOCO-27). Drive's copy of the same block runs
 * every 10 frames (c:148324); Ship units do not use it.
 */
export const SHIP_WAKE_INTERVAL_TICKS = 8;

export interface WakeState {
    locomotor: LocomotorType;
    /** TechnoRules.underwater, the type's `Underwater=` (TechnoTypeClass+0xD69). */
    underwater: boolean;
    onBridge: boolean;
    moving: boolean;
    submerged: boolean;
    inWater: boolean;
}

export type WakeCadence =
    | { kind: "none" }
    /** One Wake anim on each completed game tick t with t % interval == 0. */
    | { kind: "ticks"; interval: number }
    /** A continuous trailer emitter at the art SpawnDelay (the Hover wake). */
    | { kind: "trailer"; spawnDelay: number };

/**
 * The wake gate. A Ship draws no wake for an `Underwater=yes` type (SUB,
 * BSUB, DLPH, SQD, surfaced or not) or on a bridge, and otherwise one anim
 * per 8 game ticks while it moves over water. Hover keeps its trailer
 * emitter at the art SpawnDelay.
 */
export function wakeCadence(state: WakeState, spawnDelay: number): WakeCadence {
    if (!state.moving || state.submerged || !state.inWater) {
        return { kind: "none" };
    }
    if (state.locomotor === LocomotorType.Ship) {
        return state.underwater || state.onBridge
            ? { kind: "none" }
            : { kind: "ticks", interval: SHIP_WAKE_INTERVAL_TICKS };
    }
    return { kind: "trailer", spawnDelay };
}

/** The number of ticks t in [fromTick, toTick) with t % interval == 0. */
export function wakeTicksBetween(fromTick: number, toTick: number, interval: number): number {
    if (toTick <= fromTick) {
        return 0;
    }
    return Math.floor((toTick - 1) / interval) - Math.floor((fromTick - 1) / interval);
}

export class ShipWakeTrailPlugin {
    private gameObject: any;
    private rules: any;
    private art: any;
    private theater: any;
    private imageFinder: any;
    private gameSpeed: any;
    private currentTick?: () => number;
    private trailPos: THREE.Vector3;
    private renderableManager?: any;
    private trailerFx?: TrailerSmokeFx;
    private lastMoving?: boolean;
    private lastSubmerged?: boolean;
    private lastInWater?: boolean;
    private lastTick?: number;
    /**
     * `currentTick` reads `game.currentTick` (one past the last completed
     * tick). Of the tester tools only UnitMovementTester runs a Game and
     * passes it; the others pass none, and a Ship there draws no wake.
     */
    constructor(gameObject: any, rules: any, art: any, theater: any, imageFinder: any, gameSpeed: any, currentTick?: () => number) {
        this.gameObject = gameObject;
        this.rules = rules;
        this.art = art;
        this.theater = theater;
        this.imageFinder = imageFinder;
        this.gameSpeed = gameSpeed;
        this.currentTick = currentTick;
        this.trailPos = new THREE.Vector3();
    }
    onCreate(renderableManager: any): void {
        this.renderableManager = renderableManager;
    }
    update(time: number): void {
        if (!this.renderableManager)
            return;
        this.trailPos.copy(this.gameObject.position.worldPosition);
        this.trailPos.y = Coords.tileHeightToWorld(this.gameObject.tile.z);
        const locomotor = this.gameObject.rules.locomotor;
        if (locomotor === LocomotorType.Hover) {
            const hoverHeight = this.rules.general.hover.height;
            this.trailPos.x -= hoverHeight;
            this.trailPos.z -= hoverHeight;
        }
        const isMoving = this.gameObject.moveTrait.isMoving();
        const isSubmerged = !!this.gameObject.submergibleTrait?.isSubmerged();
        const isInWater = this.gameObject.zone === ZoneType.Water &&
            this.gameObject.tile.landType === LandType.Water;
        const cadence = wakeCadence({
            locomotor,
            underwater: !!this.gameObject.rules.underwater,
            onBridge: !!this.gameObject.onBridge,
            moving: isMoving,
            submerged: isSubmerged,
            inWater: isInWater,
        }, this.gameObject.art.spawnDelay);
        if (locomotor === LocomotorType.Ship) {
            this.updateShipWake(cadence);
            return;
        }
        const movingChanged = isMoving !== this.lastMoving;
        const submergedChanged = isSubmerged !== this.lastSubmerged;
        const waterChanged = isInWater !== this.lastInWater;
        if (movingChanged || submergedChanged || waterChanged) {
            this.lastMoving = isMoving;
            this.lastSubmerged = isSubmerged;
            this.lastInWater = isInWater;
            if (cadence.kind === "trailer") {
                if (this.trailerFx) {
                    this.trailerFx.enable();
                }
                else {
                    const wakeAnim = this.art.getAnimation(this.rules.audioVisual.wake);
                    if (wakeAnim) {
                        const images = this.imageFinder.findByObjectArt(wakeAnim);
                        const palette = this.theater.getPalette(wakeAnim.paletteType);
                        this.trailerFx = new TrailerSmokeFx(this.trailPos, cadence.spawnDelay, wakeAnim, images, palette, this.gameSpeed);
                        this.renderableManager.addEffect(this.trailerFx);
                    }
                }
            }
            else {
                this.trailerFx?.disable();
            }
        }
    }
    /**
     * Spawn the Wake anim for the game ticks completed since the last render
     * update. The gate state is read now and stands for every tick in that
     * span.
     */
    private updateShipWake(cadence: WakeCadence): void {
        if (!this.currentTick)
            return;
        const tick = this.currentTick();
        const from = this.lastTick === undefined ? tick : this.lastTick;
        this.lastTick = tick;
        if (cadence.kind !== "ticks")
            return;
        // ceiling: one anim per render update. A gap of 8+ ticks between two
        // render updates (a stalled tab) would owe several anims at one spot;
        // the span is clipped to the last interval so it owes at most one.
        const due = wakeTicksBetween(Math.max(from, tick - cadence.interval), tick, cadence.interval);
        if (due > 0) {
            const position = this.trailPos.clone();
            this.renderableManager.createTransientAnim(this.rules.audioVisual.wake, (anim: any) => {
                anim.setPosition(position);
            });
        }
    }
    onRemove(): void {
        this.renderableManager = undefined;
        this.trailerFx?.finishAndRemove();
    }
    dispose(): void {
        this.trailerFx?.finishAndRemove();
    }
}
