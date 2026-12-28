import { DisableReason } from '@/game/gameobject/trait/DisableReason';
import { fnv32a, pushHashDouble } from '@/util/math';
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { NotifyDestroy } from "@/game/gameobject/trait/interface/NotifyDestroy";
import { NotifyUnspawn } from "@/game/gameobject/trait/interface/NotifyUnspawn";
import { ZoneType, getZoneType } from "@/game/gameobject/unit/ZoneType";
import { InfDeathType } from "@/game/gameobject/infantry/InfDeathType";
import { ObjectTeleportEvent } from "@/game/event/ObjectTeleportEvent";
import { DeathType } from "@/game/gameobject/common/DeathType";
import { NotifyTeleport } from "@/game/gameobject/trait/interface/NotifyTeleport";
import { LocomotorType } from "@/game/type/LocomotorType";
import { JumpjetLocomotor } from "@/game/gameobject/locomotor/JumpjetLocomotor";
import type { HoverMotion } from "@/game/gameobject/locomotor/HoverLocomotor";
import { SpeedType } from "@/game/type/SpeedType";
import { WingedLocomotor } from "@/game/gameobject/locomotor/WingedLocomotor";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { NotifyTileChange as GlobalNotifyTileChange } from "@/game/trait/interface/NotifyTileChange";
import { NotifyTileChange } from "@/game/gameobject/trait/interface/NotifyTileChange";
import { EnterTileEvent } from "@/game/event/EnterTileEvent";
import { Vector3 } from "@/game/math/Vector3";
import { NotifyElevationChange } from "@/game/trait/interface/NotifyElevationChange";
import { Target } from "@/game/Target";
import { isWallObject } from "@/game/map/TileOccupation";
import { crushKiller, isCrushableBy, isCrushableOverlay, isFallingDown, tiltOnWallCrush, tileCenterLeptons, withinCrushRange } from "@/game/gameobject/unit/crush";
interface GameObject {
    inPlayfield?: boolean;
    rules: any;
    veteranTrait?: any;
    crateBonuses: any;
    healthTrait: any;
    position: any;
    tile: any;
    tileElevation: number;
    direction: number;
    zone: ZoneType;
    onBridge: boolean;
    owner: any;
    crusher: boolean;
    spinVelocity: number;
    traits: any[];
    turretTrait?: any;
    attackTrait?: any;
    unitOrderTrait: any;
    moveTrait: MoveTrait;
    stance?: StanceType;
    infDeathType?: InfDeathType;
    deathType?: DeathType;
    isDestroyed: boolean;
    isVehicle(): boolean;
    isAircraft(): boolean;
    isUnit(): boolean;
    isInfantry(): boolean;
    isTechno(): boolean;
    isOverlay(): boolean;
    rocking?: { facing: number; speed: number };
    applyRockingSpeed(facing: number, speed: number): void;
}
interface TileOccupation {
    unoccupyTileRange(tile: any, obj: GameObject): void;
    occupyTileRange(tile: any, obj: GameObject): void;
    getBridgeOnTile(tile: any): any;
    getGroundObjectsOnTile(tile: any): GameObject[];
    unoccupySingleTile(tile: any, obj: GameObject): void;
}
interface GameState {
    currentTick: number;
    map: any;
    rules: any;
    events: any;
    traits: any[];
    crateGeneratorTrait: any;
    areFriendly(a: GameObject, b: GameObject): boolean;
    destroyObject(obj: GameObject, source: any): void;
}
interface Task {
    children: Task[];
}
interface PathNode {
    tile: any;
}
interface Waypoint {
}
export enum MoveState {
    Idle = 0,
    ReachedNextWaypoint = 1,
    PlanMove = 2,
    Moving = 3
}
export enum MoveResult {
    Success = 0,
    Cancel = 1,
    CloseEnough = 2,
    Fail = 3
}
export enum CollisionState {
    Waiting = 0,
    Resolved = 1
}
const isMoveTask = (task: Task): boolean => {
    return task instanceof MoveTask || (task.children[0] && isMoveTask(task.children[0]));
};
export class MoveTrait {
    private gameObject: GameObject;
    private tileOccupation: TileOccupation;
    private disableMask = 0;
    private velocity: Vector3 = new Vector3();
    private reservedPathNodes: PathNode[] = [];
    private moveState: MoveState = MoveState.Idle;
    private collisionState: CollisionState = CollisionState.Resolved;
    private locomotor?: any;
    private currentWaypoint?: Waypoint;
    private lastTargetOffset?: any;
    private lastVelocity?: Vector3;
    private lastMoveResult?: MoveResult;
    private lastTeleportTick?: number;
    /**
     * Retail JumpjetLocomotionClass +0x88, the wobble phase (asm 587410-587443).
     * It lives here, not on the JumpjetLocomotor, because MoveTask drops the
     * locomotor instance whenever the unit goes idle, while retail keeps its
     * locomotor for the life of the unit.
     */
    jumpjetWobblePhase: number = 0;
    /**
     * Retail HoverLocomotionClass +0x50 and +0x30: the speed fraction V and the
     * movement heading of a hover unit. They live here for the same reason as the
     * wobble phase: retail's locomotor carries them from one move to the next
     * (SPEC-LOCO-39). The HoverLocomotor makes the object on its first frame
     * (hoverMotionOf).
     */
    hoverMotion?: HoverMotion;
    /**
     * The speed with no damage factor: what the Drive and Ship locomotors
     * multiply their speed fraction by. Retail puts the damage factor into the
     * fraction's target, once per cell step (DriveLocomotor.computeSpeedTarget),
     * and a cancelled move slows through Stop_Moving's 0.3f cap on that target
     * (0x4AFE00, SPEC-LOCO-35).
     */
    get maxSpeed(): number {
        return (this.gameObject.rules.speed *
            (this.gameObject.veteranTrait?.getVeteranSpeedMultiplier() ?? 1) *
            this.gameObject.crateBonuses.speed);
    }
    get baseSpeed(): number {
        return (this.maxSpeed *
            (this.gameObject.isVehicle() &&
                this.gameObject.healthTrait.health <= 50 &&
                this.gameObject.rules.locomotor !== LocomotorType.Hover
                ? 0.75
                : 1));
    }
    constructor(gameObject: GameObject, tileOccupation: TileOccupation) {
        this.gameObject = gameObject;
        this.tileOccupation = tileOccupation;
    }
    isDisabled(): boolean {
        return this.disableMask !== 0;
    }
    setDisabled(value: boolean, reason = DisableReason.General): void {
        this.disableMask = value ? this.disableMask | reason : this.disableMask & ~reason;
    }
    isMoving(): boolean {
        return this.moveState === MoveState.Moving;
    }
    isIdle(): boolean {
        return this.moveState === MoveState.Idle;
    }
    isWaiting(): boolean {
        return this.collisionState === CollisionState.Waiting;
    }
    [NotifyTick.onTick](gameObject: GameObject, gameState: GameState): void {
        // A magnetron hold (and a squid grab) disable this trait: the
        // MagnetizedTrait owns height and drag. Without this return,
        // WingedLocomotor.tickStationary still runs, sees zone Air and no
        // reserved pad, and crashes an AirportBound jet the moment it is
        // lifted — SPEC-MAG-54 would be unreachable.
        if (this.isDisabled()) {
            return;
        }
        // The unit's tasks ran before this trait in the tick (UnitOrderTrait is
        // first in the trait list). A hover that MoveTask left in PlanMove did
        // not get its next path cell: the cell is blocked, the task waits or
        // plans again, or it gave up and ended. Retail's path step 0x514F70
        // writes V = 0 where it refuses the next cell, and Process 0x514310
        // does where the step returns a refusal (asm 492492, 492681). The test
        // comes before the reset below, which takes a unit whose task ended in
        // PlanMove to Idle.
        // ceiling: a refusal that MoveTask answers with a new path inside the
        // same tick ends that tick in Moving and keeps V. Upgrade path: MoveTask
        // tells the locomotor at each of its blocked branches.
        if (this.moveState === MoveState.PlanMove) {
            this.hoverMotion?.refuse();
        }
        if (this.moveState !== MoveState.Idle && this.collisionState === CollisionState.Resolved) {
            const currentTask = gameObject.unitOrderTrait.getCurrentTask();
            if (!(currentTask && isMoveTask(currentTask))) {
                this.velocity.set(0, 0, 0);
                this.moveState = MoveState.Idle;
                this.locomotor = undefined;
            }
        }
        if (this.moveState === MoveState.Idle) {
            if (gameObject.rules.locomotor === LocomotorType.Jumpjet) {
                JumpjetLocomotor.tickStationary(gameObject as any, gameState as any);
            }
            else if (gameObject.isAircraft() &&
                gameObject.rules.locomotor === LocomotorType.Aircraft) {
                WingedLocomotor.tickStationary(gameObject as any, gameState as any);
            }
        }
    }
    [NotifyDestroy.onDestroy](gameObject: GameObject, gameState: GameState): void {
        this.unreservePathNodes();
    }
    /**
     * A unit that leaves the map without dying (unspawn, or limbo: a Terror
     * Drone or Squid jumping in, a transport, a Tank Bunker) frees the cells
     * its move still holds. Retail FootClass::Limbo 0x4DB260 (c:182225-182263,
     * asm 381373-381499) calls Mark_All_Occupation_Bits(MARK_UP) through the
     * locomotor (ILocomotion +0x9C); for Drive that is 0x4B48D0 -> 0x4B0AD0 ->
     * UnitClass 0x744210, which clears bit 0x20 on the head-to cell
     * (SPEC-LOCO-44). Game.doUnspawnObject has already cleared the unit's own
     * cell, so the own-cell skip in unreservePathNodes loses nothing.
     */
    [NotifyUnspawn.onUnspawn](gameObject: GameObject, gameState: GameState): void {
        this.unreservePathNodes();
    }
    teleportUnitToTile(targetTile: any, bridge: any, fromTile: any, preserveMovement: boolean, gameState: GameState): void {
        const gameObject = this.gameObject;
        const oldTile = gameObject.tile;
        (gameObject.traits as any)
            .filter(NotifyTeleport)
            .forEach((trait: any) => {
            trait[NotifyTeleport.onBeforeTeleport](gameObject, gameState, fromTile, preserveMovement);
        });
        gameObject.position.tileElevation = gameObject.tileElevation;
        gameObject.position.tile = targetTile;
        if (gameObject.inPlayfield === false && gameState.map.isWithinBounds(targetTile)) {
            gameObject.inPlayfield = true;
        }
        gameObject.position.subCell = gameObject.position.desiredSubCell;
        this.handleTileChange(oldTile, bridge, true, gameState, true);
        if (!preserveMovement) {
            this.unreservePathNodes();
            this.velocity.set(0, 0, 0);
            this.moveState = MoveState.Idle;
            this.collisionState = CollisionState.Resolved;
            this.locomotor = undefined;
            this.currentWaypoint = undefined;
            this.lastTargetOffset = undefined;
            this.lastVelocity = undefined;
            this.lastMoveResult = MoveResult.Cancel;
            if (gameObject.isVehicle()) {
                gameObject.spinVelocity = 0;
            }
        }
        this.lastTeleportTick = gameState.currentTick;
        gameState.events.dispatch(new ObjectTeleportEvent(gameObject, fromTile, oldTile));
    }
    /**
     * `offPath`: the unit entered a cell that is not on its path. Only a hover does:
     * its heading takes it through the cell beside a diagonal path step, or wide on a
     * turn. Retail's hover crushes and takes crates in the per-cell call, unit vtable
     * +0x18C (UnitClass 0x739EC0), which the locomotor makes where it reaches a
     * waypoint: from the path step 0x514F70 (asm 494250-494253) and at the end of the
     * path in Process 0x514310 (asm 492443-492446). The cell change of Process (asm
     * 492626-492672) lifts the occupation mark, sets OnBridge (+0x8C) by the flag 0x100
     * of the new cell and places the mark there. It makes no such call. So an off-path
     * cell gets the occupation, zone and bridge updates and neither the crush pass nor
     * the crate pass.
     */
    handleTileChange(oldTile: any, bridge: any, teleporting: boolean, gameState: GameState, isTeleport: boolean = false, offPath: boolean = false): void {
        const gameObject = this.gameObject;
        if (Target.usesGroundLayerUnderBridge(gameObject)) {
            bridge = undefined;
            if (gameObject.onBridge) {
                gameObject.onBridge = false;
                gameObject.position.tileElevation = 0;
                gameObject.zone = getZoneType(gameObject.tile.landType);
            }
        }
        gameState.map.tileOccupation.unoccupyTileRange(oldTile, gameObject);
        gameState.map.tileOccupation.occupyTileRange(gameObject.tile, gameObject);
        gameState.map.technosByTile.updateObject(gameObject);
        if (gameObject.zone !== ZoneType.Air) {
            const oldBridge = gameObject.onBridge ?
                gameState.map.tileOccupation.getBridgeOnTile(oldTile) : undefined;
            const oldLandType = gameObject.onBridge ?
                oldTile.onBridgeLandType : oldTile.landType;
            const newLandType = bridge ?
                gameObject.tile.onBridgeLandType : gameObject.tile.landType;
            if (oldLandType !== newLandType) {
                const speedModifier = gameState.rules
                    .getLandRules(newLandType)
                    .getSpeedModifier(gameObject.rules.speedType);
                if (speedModifier > 0 ||
                    gameObject.rules.speedType === SpeedType.Amphibious ||
                    isTeleport) {
                    gameObject.zone = getZoneType(newLandType);
                }
            }
            if (bridge !== oldBridge) {
                gameObject.position.tileElevation +=
                    -(oldBridge?.tileElevation ?? 0) + (bridge?.tileElevation ?? 0);
                gameObject.onBridge = !!bridge;
            }
            const nodeIndex = gameObject.moveTrait.reservedPathNodes.findIndex(node => node.tile === gameObject.tile);
            if (nodeIndex !== -1) {
                gameObject.moveTrait.reservedPathNodes.splice(nodeIndex, 1);
            }
            if (gameObject.crusher && !offPath) {
                // Retail's crush pass, UnitClass::TryCrushCell (0x7416A0) driven
                // from UnitClass::UpdatePosition (0x739EC0) with warn=0. Two
                // mechanisms live here: the object predicate for technos, and
                // the overlay/wall path, which is cell data and carries neither
                // the alliance test nor the distance gate.
                const tileCenter = tileCenterLeptons(gameObject.tile);
                const crushableObjects = gameState.map
                    .getGroundObjectsOnTile(gameObject.tile)
                    .filter(obj => (!obj.isUnit() || obj.onBridge === gameObject.onBridge) &&
                    (obj.isOverlay() || isWallObject(obj)
                        ? isCrushableOverlay(obj, gameObject)
                        : !isFallingDown(obj) &&
                            withinCrushRange(tileCenter, obj) &&
                            isCrushableBy(obj, gameObject, gameState, teleporting)));
                for (const crushable of crushableObjects) {
                    if (!crushable.isDestroyed) {
                        if (crushable.isInfantry()) {
                            crushable.infDeathType = InfDeathType.None;
                        }
                        const builtWall = !crushable.isOverlay() && isWallObject(crushable);
                        if (gameObject.isVehicle() && (crushable.isOverlay() || builtWall)) {
                            // Retail UpdatePosition 0x739EC0 adds 0.02 to the
                            // forwards tilt on every overlay crush and reads no
                            // TiltsWhenCrushes; that key gates only the nose-up
                            // tilt on the approach (MoveTask, tiltOnWallApproach).
                            tiltOnWallCrush(gameObject);
                        }
                        crushable.deathType = DeathType.Crush;
                        gameState.destroyObject(crushable, builtWall ? undefined : crushKiller(gameObject));
                    }
                }
            }
            if (!gameObject.onBridge && !offPath) {
                const crate = gameState.map.tileOccupation
                    .getGroundObjectsOnTile(gameObject.tile)
                    .find(obj => obj.isOverlay() && obj.rules.crate);
                if (crate) {
                    gameState.crateGeneratorTrait.pickupCrate(gameObject, crate, gameState);
                }
            }
        }
        (gameState.traits as any)
            .filter(GlobalNotifyTileChange)
            .forEach((trait: any) => {
            trait[GlobalNotifyTileChange.onTileChange](gameObject, gameState, oldTile, isTeleport);
        });
        (gameObject.traits as any)
            .filter(NotifyTileChange)
            .forEach((trait: any) => {
            trait[NotifyTileChange.onTileChange](gameObject, gameState, oldTile, isTeleport);
        });
        gameState.events.dispatch(new EnterTileEvent(gameObject.tile, gameObject));
    }
    handleElevationChange(oldElevation: number, gameState: GameState): void {
        (gameState.traits as any)
            .filter(NotifyElevationChange)
            .forEach((trait: any) => {
            trait[NotifyElevationChange.onElevationChange](this.gameObject, gameState, oldElevation);
        });
    }
    unreservePathNodes(): void {
        this.reservedPathNodes.forEach(node => {
            if (node.tile !== this.gameObject.tile) {
                this.tileOccupation.unoccupySingleTile(node.tile, this.gameObject);
            }
        });
        this.reservedPathNodes.length = 0;
    }
    dispose(): void {
        this.gameObject = undefined as any;
    }

    /**
     * SPEC-NET-HASHCOV-2, in debugGetState key order; doubles as 8 bytes each. Skipped:
     * locomotor (MoveTask builds a new one per move from the fields hashed here);
     * currentWaypoint, lastTargetOffset, lastVelocity and lastMoveResult (written, never
     * read); tileOccupation (the shared map index).
     * ceiling: hoverMotion.heading (a HoverHeading) is not folded, only the hover
     * motion's presence, speed fraction and step tick; upgrade path: a getHash on
     * HoverHeading folded here.
     */
    getHash(): number {
        const out = [this.disableMask, this.moveState, this.collisionState];
        pushHashDouble(out, this.velocity.x);
        pushHashDouble(out, this.velocity.y);
        pushHashDouble(out, this.velocity.z);
        pushHashDouble(out, this.gameObject.direction);
        out.push(this.reservedPathNodes.length);
        for (const node of this.reservedPathNodes) {
            out.push(node.tile.rx, node.tile.ry);
        }
        pushHashDouble(out, this.jumpjetWobblePhase);
        out.push(this.hoverMotion ? 1 : 0);
        pushHashDouble(out, this.hoverMotion?.speedFraction);
        out.push(this.hoverMotion?.stepTick ?? -1, this.lastTeleportTick ?? -1);
        return fnv32a(out);
    }
    debugGetState(): {
        disableMask: number;
        moveState: MoveState;
        collisionState: CollisionState;
        velocityX: number;
        velocityY: number;
        velocityZ: number;
        direction: number;
        reservedPathNodes: Array<{ rx: number; ry: number }>;
        jumpjetWobblePhase: number;
        hoverMotion: boolean;
        hoverSpeedFraction: number | null;
        hoverStepTick: number;
        lastTeleportTick: number;
    } {
        return {
            disableMask: this.disableMask,
            moveState: this.moveState,
            collisionState: this.collisionState,
            velocityX: this.velocity.x,
            velocityY: this.velocity.y,
            velocityZ: this.velocity.z,
            direction: this.gameObject.direction,
            reservedPathNodes: this.reservedPathNodes.map((node) => ({ rx: node.tile.rx, ry: node.tile.ry })),
            jumpjetWobblePhase: this.jumpjetWobblePhase,
            hoverMotion: !!this.hoverMotion,
            hoverSpeedFraction: this.hoverMotion?.speedFraction ?? null,
            hoverStepTick: this.hoverMotion?.stepTick ?? -1,
            lastTeleportTick: this.lastTeleportTick ?? -1,
        };
    }
}
