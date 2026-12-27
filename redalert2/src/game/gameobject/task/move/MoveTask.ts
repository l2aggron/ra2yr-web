import { allowOffMap, hasScriptedExit } from '@/game/gameobject/allowOffMap';
import { Mission } from "@/game/type/Mission";
import { Task } from "@/game/gameobject/task/system/Task";
import { SUB_CELLS } from "@/game/gameobject/infantry/subCells";
import { MovementZone } from "@/game/type/MovementZone";
import { findIndexReverse, findReverse } from "@/util/array";
import { SpeedType } from "@/game/type/SpeedType";
import { MoveState, CollisionState, MoveResult, MoveTrait } from "@/game/gameobject/trait/MoveTrait";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
import { MoveAsideTask } from "@/game/gameobject/task/move/MoveAsideTask";
import { MovePositionHelper } from "@/game/gameobject/unit/MovePositionHelper";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import AppLogger from "@/util/logger";
const Logger = AppLogger;
import { Coords } from "@/game/Coords";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { getZoneType, ZoneType } from "@/game/gameobject/unit/ZoneType";
import { LocomotorFactory } from "@/game/gameobject/locomotor/LocomotorFactory";
import { RandomTileFinder } from "@/game/map/tileFinder/RandomTileFinder";
import { ObjectTeleportEvent } from "@/game/event/ObjectTeleportEvent";
import { NotifyTeleport } from "@/game/gameobject/trait/interface/NotifyTeleport";
import { PowerupType } from "@/game/type/PowerupType";
import { Vector2 } from "@/game/math/Vector2";
import type { Game } from "@/game/Game";
import type { Tile } from "@/game/map/Tile";
import type { GameObject } from "@/game/gameobject/GameObject";
import type { Bridge } from "@/game/gameobject/Bridge";
import type { Building } from "@/game/gameobject/Building";
import type { Unit } from "@/game/gameobject/Unit";
import type { Vehicle } from "@/game/gameobject/Vehicle";
import type { Locomotor } from "@/game/gameobject/locomotor/Locomotor";
import type { Weapon } from "@/game/gameobject/Weapon";
import { Target } from "@/game/Target";
import { isWallObject } from "@/game/map/TileOccupation";
import { crushesAllWalls, isCrushableBy, isCrushableOverlay, passesScatterContentFilter, scattersFromCrushWarning, tiltOnCrushApproach, tiltOnWallApproach } from "@/game/gameobject/unit/crush";
import { queueScatter } from "@/game/gameobject/unit/scatterContent";
const VELOCITY_FACTOR = 1.5;
const MAX_PLANNING_TICKS = 200;
const WAIT_TICKS = 40;
const MAX_UNREACHABLE_TARGETS = 5;
const isBeyondSide = (area: { x: number; y: number; width: number; height: number }, side: number, tile: { dx: number; dy: number }): boolean =>
    side === 0 ? tile.dy < area.y
        : side === 1 ? tile.dx >= area.x + area.width
        : side === 2 ? tile.dy >= area.y + area.height
        : tile.dx < area.x;
/** Whether a velocity points out across that side: dy grows with x + z, dx with x - z. */
const isOutward = (side: number, velocity: { x: number; z: number }): boolean =>
    side === 0 ? velocity.x + velocity.z < 0
        : side === 1 ? velocity.x - velocity.z > 0
        : side === 2 ? velocity.x + velocity.z > 0
        : velocity.x - velocity.z < 0;
interface MoveOptions {
    targetOffset?: Vector2;
    allowOutOfBoundsTarget?: boolean;
    /** Ends the move once the unit is beyond this side of the usable area and flies outward (0 top, 1 right, 2 bottom, 3 left). */
    endBeyondSide?: number;
    strictCloseEnough?: boolean;
    closeEnoughTiles?: number;
    ignoredBlockers?: GameObject[];
    pathFinderIgnoredBlockers?: GameObject[];
    maxExpandedPathNodes?: number;
    stopOnBlocker?: GameObject;
    forceWaitOnPathBlocked?: boolean;
}
interface PathNode {
    tile: Tile;
    onBridge?: Bridge;
}
interface BlockedPathNode {
    node: PathNode;
    obj: GameObject;
}
interface GroundPathPlan {
    path: PathNode[];
    /** The building the unit stands in, granted by this plan (SPEC-PASS-48). */
    startBuildingGrant?: Building;
    blockedPathNodes: BlockedPathNode[];
}
interface TargetLinesConfig {
    pathNodes: PathNode[];
    isRecalc?: boolean;
}
interface UnreachableTarget {
    tile: Tile;
    toBridge: boolean;
}
export class MoveTask extends Task {
    /** Retail Move: a move order. */
    getMission(): Mission {
        return Mission.Move;
    }
    protected game: Game;
    protected targetTile: Tile;
    protected toBridge: boolean;
    protected options?: MoveOptions;
    public preventOpportunityFire = false;
    private logger: typeof Logger;
    private destinationLeptons: Vector2;
    private currentWaypointLeptons: Vector2;
    private needsPathUpdate = false;
    private targetChangeRequested = false;
    private allObstaclesAreBlockers = false;
    private blockedPathNodes: BlockedPathNode[] = [];
    private unreachableTargets: UnreachableTarget[] = [];
    private pushTried = false;
    private cancelProcessed = false;
    private cancelRepositionPending = false;
    private targetLinesConfig: TargetLinesConfig;
    private path?: PathNode[];
    private groundPathPlan?: GroundPathPlan;
    private targetOffset?: Vector2;
    private inPlanningForTicks?: number;
    /**
     * The building the unit stood in when a plan started there (SPEC-PASS-48).
     * Kept out of `options`, which belong to the caller and are shared with
     * duplicate(); read only through ignoredBlockersFor().
     */
    private startBuildingGrant?: Building;
    constructor(game: Game, targetTile: Tile, toBridge: boolean, options?: MoveOptions) {
        super();
        this.game = game;
        this.targetTile = targetTile;
        this.toBridge = toBridge;
        this.options = options;
        this.logger = AppLogger.get("move") as any;
        this.destinationLeptons = new Vector2();
        this.currentWaypointLeptons = new Vector2();
        this.targetLinesConfig = { pathNodes: [] };
    }
    duplicate(): MoveTask {
        // The start-building grant is task state, not an option: the copy
        // starts without it and grants anew if it plans from inside a building.
        return new MoveTask(this.game, this.targetTile, this.toBridge, this.options);
    }
    /**
     * The blockers this task may pass: the caller's `ignoredBlockers` plus the
     * start-building grant while it lasts (SPEC-PASS-48). The grant ends for
     * good once the unit's tile is off the building's footprint or the
     * building is no longer spawned. Both inputs are sim state, so every
     * client ends it on the same tick.
     *
     * ceiling: the end is a footprint test, not retail's radio protocol -
     * retail sends RadioCommand 3 (over and out) when the cell ahead of the
     * unit holds no building (gamemd.exe.c:682711-682723), from
     * UnitClass::AssignDestination (:685835-685843) and on a player order
     * (:166663-166678). Upgrade path: a real link object between unit and
     * building that those three sites close.
     */
    protected ignoredBlockersFor(unit: Unit): GameObject[] | undefined {
        const ignored = this.options?.ignoredBlockers;
        const grant = this.startBuildingGrant;
        if (!grant) {
            return ignored;
        }
        if (!grant.isSpawned ||
            !this.game.map.tileOccupation.calculateTilesForGameObject(grant.tile, grant).includes(unit.tile)) {
            this.startBuildingGrant = undefined;
            return ignored;
        }
        if (ignored?.includes(grant)) {
            return ignored;
        }
        return ignored ? [...ignored, grant] : [grant];
    }
    onStart(unit: Unit): void {
        if (unit.moveTrait.currentWaypoint) {
            throw new Error("Nested move tasks are not supported");
        }
        if (unit.moveTrait.locomotor === undefined) {
            unit.moveTrait.locomotor = new LocomotorFactory(this.game).create(unit);
        }
        this.ensureGroundLayerUnderBridge(unit);
        if (unit.moveTrait.lastTargetOffset) {
            this.targetOffset = unit.moveTrait.lastTargetOffset;
        }
        else {
            this.targetOffset = this.computeTargetOffset(unit);
        }
        if (unit.moveTrait.lastVelocity) {
            unit.moveTrait.velocity = unit.moveTrait.lastVelocity;
        }
        if (!this.path) {
            if (this.groundPathPlan) {
                if (this.groundPathPlan.path[this.groundPathPlan.path.length - 1].tile === unit.tile) {
                    this.path = this.applyGroundPathPlan(this.groundPathPlan);
                }
                else {
                    this.computePath(unit, unit.moveTrait.locomotor);
                }
                this.groundPathPlan = undefined;
            }
            else {
                this.computePath(unit, unit.moveTrait.locomotor);
            }
            this.targetLinesConfig.isRecalc = false;
        }
        this.updateDestination(this.path, this.targetOffset);
        unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
        unit.moveTrait.lastMoveResult = undefined;
        unit.moveTrait.lastTargetOffset = undefined;
        unit.moveTrait.lastVelocity = undefined;
    }
    private computeTargetOffset(unit: Unit): Vector2 {
        return this.options?.targetOffset ??
            (unit.isInfantry()
                ? unit.position.getTileOffset()
                : unit.position.computeSubCellOffset(0));
    }
    private canTargetTile(unit: Unit): boolean {
        const map = this.game.map;
        return !!this.options?.allowOutOfBoundsTarget || map.mapBounds.isWithinBounds(this.targetTile) ||
            (unit.rules.movementZone === MovementZone.Fly ? hasScriptedExit(unit, map) : allowOffMap(unit, map));
    }
    private computePath(unit: Unit, locomotor: Locomotor): void {
        let path: PathNode[];
        if (!this.canTargetTile(unit)) {
            path = [];
        }
        else if (unit.rules.movementZone === MovementZone.Fly) {
            path = this.computeAirPath(unit);
        }
        else if ((locomotor as any).ignoresTerrain) {
            path = this.computeDirectJumpPath(unit);
        }
        else {
            const plan = this.computeGroundPath(unit);
            path = this.applyGroundPathPlan(plan);
        }
        if (unit.rules.movementZone === MovementZone.Fly) {
            this.targetLinesConfig.pathNodes = path.map(({ tile, onBridge }) => ({
                tile,
                onBridge
            }));
            if (path.length) {
                this.targetLinesConfig.pathNodes[0].onBridge = this.toBridge
                    ? this.game.map.tileOccupation.getBridgeOnTile(this.targetTile)
                    : undefined;
            }
        }
        else {
            this.targetLinesConfig.pathNodes = path;
        }
        this.path = path;
    }
    private computeAirPath(unit: Unit): PathNode[] {
        return [
            { tile: this.targetTile, onBridge: undefined },
            { tile: unit.tile, onBridge: undefined }
        ];
    }
    private computeDirectJumpPath(unit: Unit): PathNode[] {
        const map = this.game.map;
        const canUseBridgeLayer = !Target.usesGroundLayerUnderBridge(unit);
        const unitBridge = canUseBridgeLayer && unit.onBridge
            ? map.tileOccupation.getBridgeOnTile(unit.tile)
            : undefined;
        let targetTile = this.targetTile;
        let targetBridge = canUseBridgeLayer && this.toBridge
            ? map.tileOccupation.getBridgeOnTile(this.targetTile)
            : undefined;
        const ignoredBlockers = this.ignoredBlockersFor(unit);
        const finder = new RadialTileFinder(map.tiles, map.mapBounds, targetTile, { width: 1, height: 1 }, 0, 5, (tile) => {
            const bridge = canUseBridgeLayer
                ? map.tileOccupation.getBridgeOnTile(tile)
                : undefined;
            return (map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), !!bridge, ignoredBlockers, false, crushesAllWalls(unit.rules.movementZone)) > 0 &&
                !map.terrain
                    .findObstacles({ tile, onBridge: bridge }, unit)
                    .find((obstacle) => !ignoredBlockers?.includes(obstacle.obj)));
        });
        const newTile = finder.getNextTile();
        if (!newTile) {
            return [];
        }
        if (newTile !== targetTile) {
            targetTile = newTile;
            targetBridge = canUseBridgeLayer
                ? map.tileOccupation.getBridgeOnTile(targetTile)
                : undefined;
        }
        return [
            { tile: targetTile, onBridge: targetBridge },
            { tile: unit.tile, onBridge: unitBridge }
        ];
    }
    /** Whether the move ends on this node before the path does, so a curve may not carry the unit past it. */
    protected endsAt(unit: Unit, node: PathNode): boolean {
        return false;
    }
    /** A gate that opens for the mover is no reason for a detour, and the way through it is a real one. */
    private isAlliedGate(unit: Unit, obj: GameObject): boolean {
        return obj.isBuilding() && obj.rules.gate && this.game.isAlliedWithObject(obj, unit);
    }
    private gateStepCost(unit: Unit, gate: Building): number {
        if (gate.gateTrait?.isOpen() || this.game.isAlliedWithObject(gate, unit)) {
            return 1;
        }
        return this.selectWeaponVsObstacle(unit, gate, true) ? 20 : Infinity;
    }
    private computeGroundPath(unit: Unit): GroundPathPlan {
        const forceGroundLayer = Target.usesGroundLayerUnderBridge(unit);
        let startTile = unit.tile;
        let startBridge = !forceGroundLayer && unit.onBridge
            ? this.game.map.tileOccupation.getBridgeOnTile(startTile)
            : undefined;
        if (unit.moveTrait.moveState === MoveState.Moving &&
            unit.moveTrait.currentWaypoint) {
            startTile = unit.moveTrait.currentWaypoint.tile;
            startBridge = forceGroundLayer
                ? undefined
                : unit.moveTrait.currentWaypoint.onBridge;
        }
        const plan: GroundPathPlan = {
            path: [],
            blockedPathNodes: []
        };
        const ignoredBlockers = this.ignoredBlockersFor(unit);
        const startBuilding = this.game.map
            .getObjectsOnTile(startTile)
            .find((obj) => obj.isBuilding());
        if (startBuilding &&
            !this.game.map.terrain.getPassableSpeed(startTile, unit.rules.speedType, unit.isInfantry(), false, [], false, crushesAllWalls(unit.rules.movementZone), allowOffMap(unit, this.game.map))) {
            const isIgnored = ignoredBlockers?.includes(startBuilding);
            if (!isIgnored) {
                plan.startBuildingGrant = startBuilding as Building;
            }
            if (!isIgnored && startBuilding.dockTrait) {
                const dockTiles = new Set(startBuilding.dockTrait?.getAllDockTiles());
                const buildingTiles = this.game.map.tileOccupation.calculateTilesForGameObject(startBuilding.tile, startBuilding);
                buildingTiles
                    .filter((tile) => !dockTiles.has(tile))
                    .forEach((tile) => plan.blockedPathNodes.push({
                    node: { tile, onBridge: undefined },
                    obj: startBuilding
                }));
            }
        }
        const disguisedUnit = this.game.map
            .getGroundObjectsOnTile(this.targetTile)
            .find((obj) => (obj.isInfantry() || obj.isVehicle()) &&
            obj.disguiseTrait?.hasTerrainDisguise() &&
            !(this.game.alliances.haveSharedIntel(unit.owner, obj.owner) ||
                obj.owner.sharedDetectDisguiseTrait?.has(unit)));
        if (disguisedUnit) {
            const bridge = this.toBridge
                ? this.game.map.tileOccupation.getBridgeOnTile(this.targetTile)
                : undefined;
            plan.blockedPathNodes.push({
                node: { tile: this.targetTile, onBridge: bridge },
                obj: disguisedUnit
            });
        }
        const allIgnoredBlockers = [
            ...new Set([
                ...(ignoredBlockers ?? []),
                ...(this.options?.pathFinderIgnoredBlockers ?? []),
                ...(plan.startBuildingGrant ? [plan.startBuildingGrant] : [])
            ])
        ];
        const allBlockedNodes = [...this.blockedPathNodes, ...plan.blockedPathNodes];
        const offLimits = this.getOffLimitsCheck(unit);
        // The passability graph knows no house, so it opens every wall to CrusherAll.
        const crushesWalls = crushesAllWalls(unit.rules.movementZone);
        const hasExcludedNodes = forceGroundLayer || this.allObstaclesAreBlockers || !!allBlockedNodes.length || !!offLimits;
        const path = this.game.map.terrain.computePath(unit.rules.speedType, unit.isInfantry(), startTile, !!startBridge, this.targetTile, forceGroundLayer ? false : this.toBridge, {
            gateStepCost: gate => this.gateStepCost(unit, gate as Building),
            isClosed: crushesWalls ? (node) => this.hasFriendlyWall(unit, node) : undefined,
            maxExpandedNodes: this.allObstaclesAreBlockers
                ? Math.min(300, this.options?.maxExpandedPathNodes ?? Number.POSITIVE_INFINITY)
                : this.options?.maxExpandedPathNodes,
            bestEffort: !this.options?.strictCloseEnough,
            allowOffMap: allowOffMap(unit, this.game.map),
            crushesAllWalls: crushesAllWalls(unit.rules.movementZone),
            ignoredBlockers: allIgnoredBlockers,
            excludeTiles: hasExcludedNodes
                ? (node) => (forceGroundLayer && !!node.onBridge) ||
                    !!offLimits?.(node) ||
                    ((this.allObstaclesAreBlockers || !!allBlockedNodes.length) &&
                        this.nodeIsBlockedForPathfinding(node, unit, allIgnoredBlockers, allBlockedNodes))
                : undefined
        });
        plan.path = path;
        return plan;
    }
    private ensureGroundLayerUnderBridge(unit: Unit): void {
        if (!Target.usesGroundLayerUnderBridge(unit) || !unit.onBridge) {
            return;
        }
        unit.onBridge = false;
        unit.position.tileElevation = 0;
        unit.zone = getZoneType(unit.tile.landType);
    }
    /**
     * A subclass veto on path nodes that is not about obstacles - the factory
     * exit lane uses it. Separate from blockedPathNodes, whose entries track
     * units and are pruned on every plan.
     */
    protected getOffLimitsCheck(unit: Unit): ((node: PathNode) => boolean) | undefined {
        return undefined;
    }
    private nodeIsBlockedForPathfinding(node: PathNode, unit: Unit, ignoredBlockers: GameObject[], blockedNodes: BlockedPathNode[]): boolean {
        if (this.allObstaclesAreBlockers) {
            return !!this.game.map.terrain
                .findObstacles(node, unit)
                .find((obstacle) => !ignoredBlockers?.includes(obstacle.obj));
        }
        return !!blockedNodes.find(({ node: blockedNode }) => blockedNode.tile === node.tile && blockedNode.onBridge === node.onBridge);
    }
    private applyGroundPathPlan(plan: GroundPathPlan): PathNode[] {
        this.blockedPathNodes = this.blockedPathNodes.filter((blocked) => blocked.obj.isSpawned && blocked.node.tile === blocked.obj.tile);
        if (plan.startBuildingGrant) {
            this.startBuildingGrant = plan.startBuildingGrant;
        }
        this.blockedPathNodes.push(...plan.blockedPathNodes);
        return plan.path;
    }
    private updateDestination(path: PathNode[], offset: Vector2): void {
        const tile = path.length ? path[0].tile : this.targetTile;
        this.destinationLeptons
            .set(tile.rx * Coords.LEPTONS_PER_TILE, tile.ry * Coords.LEPTONS_PER_TILE)
            .add(offset);
    }
    protected canStopAtTile(unit: Unit, tile: Tile, onBridge: boolean): boolean {
        if (unit.zone === ZoneType.Air && unit.isVehicle() && unit.rules.balloonHover) {
            // Retail 0x54BFF0: such a vehicle never comes down, so only another flier over the cell turns it away.
            if (this.game.map.getObjectsOnTile(tile).some((obj) => obj.isUnit() &&
                obj !== unit &&
                obj.zone === ZoneType.Air &&
                obj.tile === tile &&
                obj.moveTrait.moveState !== MoveState.Moving)) {
                return false;
            }
        }
        else if (unit.zone === ZoneType.Air) {
            if ((!unit.isAircraft() || !unit.airportBoundTrait) &&
                !unit.rules.spawned &&
                (!this.game.map.terrain.getPassableSpeed(tile, SpeedType.Amphibious, false, onBridge) ||
                    this.game.map
                        .getObjectsOnTile(tile)
                        .filter((obj) => (obj.isBuilding() &&
                        !obj.isDestroyed &&
                        !obj.dockTrait?.hasReservedDockForUnit(unit) &&
                        !unit.rules.dock.includes(obj.name)) ||
                        (obj.isUnit() &&
                            obj.tile === tile &&
                            obj.moveTrait.moveState !== MoveState.Moving &&
                            obj !== unit)).length)) {
                return false;
            }
        }
        else if (unit.isInfantry()) {
            const infantryOnTile = this.game.map
                .getGroundObjectsOnTile(tile)
                .filter((obj) => obj.isInfantry() &&
                obj.tile === tile &&
                obj.onBridge === onBridge &&
                obj.moveTrait.moveState !== MoveState.Moving &&
                obj !== unit);
            if (infantryOnTile.length > 2 ||
                infantryOnTile.find((inf) => inf.position.subCell === unit.position.subCell)) {
                return false;
            }
        }
        if (unit.zone !== ZoneType.Air &&
            unit.rules.tooBigToFitUnderBridge &&
            !onBridge &&
            tile.onBridgeLandType !== undefined) {
            return false;
        }
        if (!this.isCancelling() &&
            this.options?.strictCloseEnough &&
            this.options?.closeEnoughTiles !== undefined &&
            !this.isCloseEnoughToDest(unit, tile, this.options.closeEnoughTiles)) {
            return false;
        }
        return true;
    }
    protected isCloseEnoughToDest(unit: Unit, tile: Tile, maxDistance?: number): boolean {
        if (maxDistance === undefined) {
            return true;
        }
        const rangeHelper = new RangeHelper(this.game.map.tileOccupation);
        return rangeHelper.tileDistance(this.targetTile, tile) <= maxDistance;
    }
    protected hasReachedDestination(unit: Unit): boolean {
        return !this.path!.length;
    }
    setEndBeyondSide(side: number | undefined): void {
        this.options = { ...this.options, endBeyondSide: side };
    }
    updateTarget(tile: Tile, toBridge: boolean, targetOffset?: Vector2): void {
        this.targetTile = tile;
        this.toBridge = toBridge;
        if (targetOffset) {
            // Both halves are needed: onStart derives the offset from the
            // options, onTick's path recompute reads the field, and a caller
            // may set the target either before or after the task has started.
            this.options = { ...this.options, targetOffset };
            this.targetOffset = targetOffset;
        }
        this.needsPathUpdate = true;
        this.targetChangeRequested = true;
    }
    onEnd(unit: Unit): void {
        unit.moveTrait.collisionState = CollisionState.Resolved;
        unit.moveTrait.currentWaypoint = undefined;
        if (!this.targetOffset!.equals(this.computeTargetOffset(unit))) {
            unit.moveTrait.lastTargetOffset = this.targetOffset;
        }
    }
    forceCancel(unit: Unit): boolean {
        if (!this.cancellable || this.children.some((child) => !child.cancellable)) {
            return false;
        }
        if (!this.options?.allowOutOfBoundsTarget &&
            !this.game.map.isWithinBounds(unit.tile)) {
            return false;
        }
        if (this.status === TaskStatus.Running || this.status === TaskStatus.Cancelling) {
            unit.moveTrait.unreservePathNodes();
            unit.moveTrait.lastMoveResult = MoveResult.Cancel;
            this.onEnd(unit);
            unit.moveTrait.lastTargetOffset = this.targetOffset;
            unit.moveTrait.lastVelocity = unit.moveTrait.velocity.clone();
        }
        this.status = TaskStatus.Cancelled;
        return true;
    }
    onTick(unit: Unit): boolean {
        // MoveTrait drops the locomotor while a task other than a move is in front.
        if (!unit.moveTrait.locomotor) return true;
        if (this.options?.endBeyondSide !== undefined && !this.isCancelling() &&
            isBeyondSide(this.game.map.mapBounds.getLocalSize(), this.options.endBeyondSide, unit.tile) &&
            isOutward(this.options.endBeyondSide, unit.moveTrait.velocity)) {
            unit.moveTrait.lastMoveResult = MoveResult.Success;
            return true;
        }
        // A moving unit replans from its waypoint. Do not latch entry on a step that ends outside.
        if (unit.inPlayfield === false && this.game.map.isWithinBounds(unit.tile) &&
            (unit.moveTrait.moveState !== MoveState.Moving || !unit.moveTrait.currentWaypoint ||
                this.game.map.isWithinBounds(unit.moveTrait.currentWaypoint.tile))) {
            unit.inPlayfield = true;
            // The entry graph can route around a blocker by crossing the edge again.
            if (this.path?.some(node => !this.game.map.isWithinBounds(node.tile))) {
                this.needsPathUpdate = true;
            }
        }
        if (unit.moveTrait.isDisabled() &&
            unit.moveTrait.moveState === MoveState.ReachedNextWaypoint) {
            if (this.isCancelling()) {
                unit.moveTrait.lastMoveResult = MoveResult.Cancel;
                return true;
            }
            return false;
        }
        if (this.needsPathUpdate) {
            this.ensureGroundLayerUnderBridge(unit);
            if (unit.moveTrait.moveState === MoveState.PlanMove) {
                this.inPlanningForTicks = undefined;
                unit.moveTrait.currentWaypoint = undefined;
                unit.moveTrait.collisionState = CollisionState.Resolved;
                unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                unit.moveTrait.velocity.set(0, 0, 0);
            }
            this.computePath(unit, unit.moveTrait.locomotor);
            if (!this.path!.length) {
                this.unreachableTargets.push({
                    tile: this.targetTile,
                    toBridge: this.toBridge
                });
            }
            this.updateDestination(this.path!, this.targetOffset!);
            this.targetLinesConfig.isRecalc = !this.targetChangeRequested;
            this.targetChangeRequested = false;
            this.needsPathUpdate = false;
            this.allObstaclesAreBlockers = false;
        }
        const map = this.game.map;
        if (unit.moveTrait.moveState === MoveState.ReachedNextWaypoint) {
            unit.moveTrait.unreservePathNodes();
            const waypointIndex = this.path!.findIndex((node) => node === unit.moveTrait.currentWaypoint);
            if (waypointIndex !== -1) {
                this.path!.splice(waypointIndex);
            }
            else {
                this.path!.pop();
            }
            unit.moveTrait.currentWaypoint = undefined;
            if (this.isCancelling() ? !this.cancelProcessed : this.hasReachedDestination(unit)) {
                const notCloseEnough = !this.isCancelling() &&
                    !this.isCloseEnoughToDest(unit, unit.tile, this.options?.closeEnoughTiles);
                if (!notCloseEnough && this.canStopAtTile(unit, unit.tile, unit.onBridge)) {
                    unit.moveTrait.lastMoveResult = this.isCancelling()
                        ? MoveResult.Cancel
                        : MoveResult.Success;
                    return true;
                }
                if (this.unreachableTargets.length > MAX_UNREACHABLE_TARGETS) {
                    unit.moveTrait.lastMoveResult = MoveResult.Fail;
                    this.log(unit, "bail_max_unreachable_dest");
                    return true;
                }
                let relocTile = unit.tile;
                let relocBridge = !Target.usesGroundLayerUnderBridge(unit) && unit.onBridge
                    ? map.tileOccupation.getBridgeOnTile(relocTile)
                    : undefined;
                if (notCloseEnough) {
                    relocTile = this.targetTile;
                    relocBridge = !Target.usesGroundLayerUnderBridge(unit) && this.toBridge
                        ? map.tileOccupation.getBridgeOnTile(relocTile)
                        : undefined;
                }
                const newTile = this.findRelocationTile(relocTile, relocBridge, unit);
                if (!newTile) {
                    unit.moveTrait.lastMoveResult = notCloseEnough
                        ? MoveResult.Fail
                        : MoveResult.CloseEnough;
                    this.log(unit, "bail_no_free_dest");
                    return true;
                }
                const newBridge = !Target.usesGroundLayerUnderBridge(unit)
                    ? map.tileOccupation.getBridgeOnTile(newTile)
                    : undefined;
                this.updateTarget(newTile, !!newBridge);
                if (this.isCancelling()) {
                    this.cancelProcessed = true;
                    this.cancelRepositionPending = true;
                }
                return false;
            }
            if (this.cancelProcessed && !this.path!.length) {
                unit.moveTrait.lastMoveResult = MoveResult.Cancel;
                return true;
            }
            this.cancelProcessed = false;
            unit.moveTrait.moveState = MoveState.PlanMove;
            const locomotor = unit.moveTrait.locomotor;
            const nextNode = this.path![this.path!.length - 1];
            unit.moveTrait.currentWaypoint = locomotor.selectNextWaypoint
                ? locomotor.selectNextWaypoint(unit, this.endsAt(unit, nextNode) ? [nextNode] : this.path!)
                : this.path![this.path!.length - 1];
            this.currentWaypointLeptons
                .set(unit.moveTrait.currentWaypoint.tile.rx, unit.moveTrait.currentWaypoint.tile.ry)
                .multiplyScalar(Coords.LEPTONS_PER_TILE)
                .add(this.targetOffset!);
            const newWaypointTasks = locomotor.onNewWaypoint(unit, this.currentWaypointLeptons, this.destinationLeptons);
            if (newWaypointTasks) {
                this.children.push(...newWaypointTasks);
                return false;
            }
        }
        if (unit.moveTrait.moveState === MoveState.PlanMove) {
            if (this.isCancelling() && !this.cancelRepositionPending) {
                unit.moveTrait.currentWaypoint = undefined;
                unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                return this.onTick(unit);
            }
            this.inPlanningForTicks = this.inPlanningForTicks === undefined
                ? 0
                : this.inPlanningForTicks + 1;
            if (this.inPlanningForTicks > MAX_PLANNING_TICKS) {
                this.needsPathUpdate = true;
                this.allObstaclesAreBlockers = true;
                unit.moveTrait.velocity.set(0, 0, 0);
                this.log(unit, "repath_plan_timeout");
                return false;
            }
            if (unit.rules.movementZone !== MovementZone.Fly &&
                !unit.moveTrait.locomotor.ignoresTerrain) {
                const pathToCheck = this.path!
                    .slice(this.path!.indexOf(unit.moveTrait.currentWaypoint!))
                    .reverse();
                const currentVelocity = unit.moveTrait.velocity.length();
                const ignoredBlockers = this.ignoredBlockersFor(unit);
                for (const node of pathToCheck) {
                    if (node.onBridge?.isDestroyed) {
                        node.onBridge = undefined;
                    }
                    if (Target.usesGroundLayerUnderBridge(unit) && node.onBridge) {
                        this.needsPathUpdate = true;
                        unit.moveTrait.currentWaypoint = undefined;
                        unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                        return this.onTick(unit);
                    }
                }
                for (const node of pathToCheck) {
                    if (!map.terrain.getPassableSpeed(node.tile, unit.rules.speedType, unit.isInfantry(), !!node.onBridge, ignoredBlockers, false, crushesAllWalls(unit.rules.movementZone), allowOffMap(unit, this.game.map))) {
                        if (this.options?.stopOnBlocker &&
                            map.terrain
                                .findObstacles(node, unit)
                                .some((obstacle) => obstacle.obj === this.options.stopOnBlocker)) {
                            unit.moveTrait.lastMoveResult = MoveResult.CloseEnough;
                            return true;
                        }
                        this.needsPathUpdate = true;
                        unit.moveTrait.currentWaypoint = undefined;
                        unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                        return this.onTick(unit);
                    }
                    if (!node.onBridge) {
                        const crate = map
                            .getGroundObjectsOnTile(node.tile)
                            .find((obj) => obj.isOverlay() && obj.rules.crate);
                        if (crate) {
                            if (this.game.crateGeneratorTrait.peekInsideCrate(crate, this.game) === PowerupType.Unit) {
                                this.game.crateGeneratorTrait.pickupCrate(unit, crate, this.game);
                                // Its event 49 can destroy or teleport the picker. A teleport has emptied the
                                // order queue; true would tick the orphaned parent task once more.
                                if (unit.isDestroyed) return true;
                                if (!unit.moveTrait.locomotor) return false;
                                const spawnedUnit = this.game.map
                                    .getGroundObjectsOnTile(node.tile)
                                    .find((obj) => obj.isUnit() && !obj.onBridge);
                                if (spawnedUnit) {
                                    this.needsPathUpdate = true;
                                    this.blockedPathNodes.push({ node, obj: spawnedUnit });
                                    unit.moveTrait.currentWaypoint = undefined;
                                    unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                                    return this.onTick(unit);
                                }
                            }
                        }
                    }
                    const obstacles = map.terrain
                        .findObstacles(node, unit)
                        .filter((obstacle) => !ignoredBlockers?.includes(obstacle.obj));
                    for (const obstacle of obstacles) {
                        // A gate that is not open, whose owner treats the
                        // mover's owner as allied (directed, F6): retail
                        // IsCellOccupied answers Move 3 (ClosedGate,
                        // c:683938-683962, c:239287-239302) and the
                        // locomotor's ProcessCollision asks the cell
                        // (IsPassableAllied 0x578AD0) to open the gate
                        // (MakeTraversable 0x452540), then waits. No repath,
                        // no push, no attack. Any other house falls through
                        // to the building-blocker code below. SPEC-GATE-10.
                        // ceiling: the request comes from the whole stretch up
                        // to the current waypoint, so a locomotor that picks a
                        // far waypoint asks some cells early; retail asks from
                        // the cell before the gate. Upgrade path: run the check
                        // per cell entered, as ProcessCollision does.
                        // ceiling: the wait counts toward MAX_PLANNING_TICKS,
                        // so a modded DeployTime above about .2 (180 ticks)
                        // makes the mover repath round the gate. Upgrade path:
                        // reset inPlanningForTicks while a gate is opening.
                        const gateTrait = obstacle.obj.isBuilding() ? (obstacle.obj as Building).gateTrait : undefined;
                        if (gateTrait && this.game.isAlliedWithObject(obstacle.obj, unit)) {
                            if (gateTrait.requestOpen(obstacle.obj, this.game)) {
                                continue;
                            }
                            unit.moveTrait.velocity.set(0, 0, 0);
                            return false;
                        }
                        if (obstacle.static) {
                            this.needsPathUpdate = true;
                            unit.moveTrait.currentWaypoint = undefined;
                            unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                            return this.onTick(unit);
                        }
                        if (this.canDriveOver(unit, obstacle.obj)) {
                            continue;
                        }
                        if (obstacle.obj.isOverlay() || isWallObject(obstacle.obj)) {
                            this.needsPathUpdate = true;
                            unit.moveTrait.currentWaypoint = undefined;
                            unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                            return this.onTick(unit);
                        }
                        if (obstacle.obj.isTerrain()) {
                            if (!unit.isInfantry()) {
                                throw new Error(`Obstacle ${obstacle.obj.name} should be a blocker for non infantry`);
                            }
                            const freeSubCell = this.findFreeSubCell(unit, node);
                            if (freeSubCell !== undefined) {
                                this.relocateToSubCell(unit, freeSubCell);
                            }
                            else {
                                this.needsPathUpdate = true;
                                this.blockedPathNodes.push({ node, obj: obstacle.obj });
                                unit.moveTrait.currentWaypoint = undefined;
                                unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                            }
                            return this.onTick(unit);
                        }
                        if (!obstacle.obj.isTechno()) {
                            throw new Error("Unexpected obstacle of type " + obstacle.obj.type);
                        }
                        const blocker = obstacle.obj as Unit;
                        const blockerVelocity = blocker.isUnit() ? blocker.moveTrait.velocity.length() : 0;
                        if (blocker.isAircraft() &&
                            blocker.zone === ZoneType.Ground &&
                            ignoredBlockers?.some((ignored) => ignored.isBuilding() && ignored.dockTrait?.isDocked(blocker))) {
                            continue;
                        }
                        if (pathToCheck.length === 1 &&
                            blocker.isUnit() &&
                            blockerVelocity &&
                            currentVelocity &&
                            currentVelocity <= blockerVelocity &&
                            unit.direction === blocker.direction &&
                            blocker.tile === node.tile &&
                            blocker.moveTrait.currentWaypoint?.tile !== node.tile) {
                            break;
                        }
                        if (blocker.isBuilding() ||
                            blocker.moveTrait.moveState === MoveState.Idle ||
                            blocker.moveTrait.collisionState !== CollisionState.Resolved) {
                            if (!currentVelocity &&
                                unit.moveTrait.collisionState !== CollisionState.Resolved &&
                                blocker.isUnit() &&
                                blocker.moveTrait.collisionState !== CollisionState.Resolved) {
                                if (this.inPlanningForTicks + 1 > MAX_PLANNING_TICKS) {
                                    this.needsPathUpdate = true;
                                    this.allObstaclesAreBlockers = true;
                                    this.log(unit, "repath_waited_too_long_blocker " + blocker.id);
                                    unit.moveTrait.velocity.set(0, 0, 0);
                                }
                                return false;
                            }
                            if (blocker.isInfantry() &&
                                unit.isInfantry() &&
                                blocker.moveTrait.collisionState === CollisionState.Resolved) {
                                const freeSubCell = this.findFreeSubCell(unit, node);
                                if (freeSubCell !== undefined) {
                                    this.relocateToSubCell(unit, freeSubCell);
                                    return this.onTick(unit);
                                }
                            }
                            const freeWaypointIndex = findIndexReverse(this.path!.slice(0, this.path!.indexOf(node)), (waypoint) => !map.terrain
                                .findObstacles(waypoint, unit)
                                .filter((obstacle) => !ignoredBlockers?.includes(obstacle.obj)).length);
                            if (freeWaypointIndex === -1) {
                                if (this.canStopAtTile(unit, unit.tile, unit.onBridge) &&
                                    this.isCloseEnoughToDest(unit, unit.tile, this.options?.closeEnoughTiles)) {
                                    unit.moveTrait.lastMoveResult = MoveResult.CloseEnough;
                                    this.log(unit, "bail_waypoints_blocked_close_enough");
                                    return true;
                                }
                                if (!(this.options?.closeEnoughTiles === 0 ||
                                    (Math.abs(unit.tile.rx - this.targetTile.rx) <= 1 &&
                                        Math.abs(unit.tile.ry - this.targetTile.ry) <= 1))) {
                                    this.needsPathUpdate = true;
                                    this.blockedPathNodes.push(...this.path!
                                        .slice(0, this.path!.indexOf(node) + 1)
                                        .map((waypoint) => ({
                                        node: waypoint,
                                        obj: map.terrain.findObstacles(waypoint, unit)[0].obj
                                    })));
                                    unit.moveTrait.velocity.set(0, 0, 0);
                                    this.log(unit, "repath_waypoints_blocked_too_far");
                                    return false;
                                }
                            }
                            let alternatePath: PathNode[] = [];
                            if (freeWaypointIndex !== -1) {
                                const targetWaypoint = this.path![freeWaypointIndex];
                                const forceGroundLayer = Target.usesGroundLayerUnderBridge(unit);
                                alternatePath = map.terrain.computePath(unit.rules.speedType, unit.isInfantry(), unit.tile, forceGroundLayer ? false : unit.onBridge, targetWaypoint.tile, forceGroundLayer ? false : !!targetWaypoint.onBridge, {
                                    gateStepCost: gate => this.gateStepCost(unit, gate as Building),
                                    maxExpandedNodes: 15,
                                    bestEffort: false,
                                    excludeTiles: (testNode) => (forceGroundLayer && !!testNode.onBridge) ||
                                        !!map.terrain
                                            .findObstacles(testNode, unit)
                                            .some(({ obj }) => !ignoredBlockers?.includes(obj) && !this.isAlliedGate(unit, obj)),
                                    allowOffMap: allowOffMap(unit, this.game.map),
                                    crushesAllWalls: crushesAllWalls(unit.rules.movementZone),
                                    ignoredBlockers
                                });
                            }
                            if (!alternatePath.length &&
                                blocker.owner === unit.owner &&
                                pathToCheck.length === 1) {
                            }
                            else if (alternatePath.length) {
                                this.path!.splice(freeWaypointIndex, this.path!.length, ...alternatePath);
                                unit.moveTrait.currentWaypoint = undefined;
                                unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                                return this.onTick(unit);
                            }
                            else {
                                const weapon = this.selectWeaponVsObstacle(unit, blocker);
                                if (weapon) {
                                    this.children.push(unit.attackTrait.createAttackTask(this.game, blocker, blocker.tile, weapon, { passive: true, holdGround: true }));
                                    unit.moveTrait.velocity.set(0, 0, 0);
                                }
                                else if (this.options?.forceWaitOnPathBlocked) {
                                    this.children.push(new WaitTicksTask(WAIT_TICKS));
                                    this.inPlanningForTicks = 0;
                                    unit.moveTrait.velocity.set(0, 0, 0);
                                    unit.moveTrait.collisionState = CollisionState.Waiting;
                                }
                                else {
                                    this.needsPathUpdate = true;
                                    this.blockedPathNodes.push({ node, obj: blocker });
                                    if (blocker.isBuilding()) {
                                        this.allObstaclesAreBlockers = true;
                                    }
                                    this.log(unit, "repath_unavoidable_blocker " + blocker.id);
                                    unit.moveTrait.velocity.set(0, 0, 0);
                                }
                                return false;
                            }
                            const blockerHasTasks = blocker.unitOrderTrait.hasTasks();
                            if (this.pushTried ||
                                blocker.isBuilding() ||
                                blocker.moveTrait.collisionState === CollisionState.Waiting ||
                                blockerHasTasks ||
                                (blocker.isAircraft() && blocker.missileSpawnTrait)) {
                                if (!this.options?.forceWaitOnPathBlocked &&
                                    (blocker.isBuilding() ||
                                        (blockerHasTasks && blocker.moveTrait.moveState === MoveState.Idle) ||
                                        this.inPlanningForTicks + WAIT_TICKS > MAX_PLANNING_TICKS)) {
                                    this.needsPathUpdate = true;
                                    this.allObstaclesAreBlockers = true;
                                    this.log(unit, "repath_blocker_busy_wait_timeout " + blocker.id);
                                    unit.moveTrait.velocity.set(0, 0, 0);
                                }
                                else {
                                    this.children.push(new WaitTicksTask(WAIT_TICKS));
                                    if (this.options?.forceWaitOnPathBlocked) {
                                        this.inPlanningForTicks = 0;
                                    }
                                    else {
                                        this.inPlanningForTicks += WAIT_TICKS;
                                    }
                                    unit.moveTrait.velocity.set(0, 0, 0);
                                    unit.moveTrait.collisionState = CollisionState.Waiting;
                                }
                                return false;
                            }
                            const pushDirection = new Vector2(blocker.tile.rx - unit.tile.rx, blocker.tile.ry - unit.tile.ry);
                            this.pushTried = true;
                            blocker.unitOrderTrait.addTask(new MoveAsideTask(this.game, pushDirection));
                            this.children.push(new WaitTicksTask(1));
                            unit.moveTrait.velocity.set(0, 0, 0);
                            unit.moveTrait.collisionState = CollisionState.Waiting;
                            this.log(unit, "push " + blocker.id);
                            return false;
                        }
                        if (blocker.isInfantry() && unit.isInfantry()) {
                            const freeSubCell = this.findFreeSubCell(unit, node);
                            if (freeSubCell !== undefined) {
                                this.relocateToSubCell(unit, freeSubCell);
                                return this.onTick(unit);
                            }
                        }
                        if (!currentVelocity) {
                            if (this.inPlanningForTicks > WAIT_TICKS) {
                                unit.moveTrait.collisionState = CollisionState.Waiting;
                            }
                            return false;
                        }
                        if (Math.abs(unit.direction - blocker.direction) === 180) {
                            unit.moveTrait.velocity.set(0, 0, 0);
                            unit.moveTrait.collisionState = CollisionState.Waiting;
                            return false;
                        }
                        if (Math.abs(unit.direction - blocker.direction) <= 45 &&
                            blockerVelocity * VELOCITY_FACTOR < currentVelocity) {
                            const nodeIndex = this.path!.indexOf(node);
                            if (nodeIndex >= 5) {
                                const backtrackIndex = findIndexReverse(this.path!.slice(0, nodeIndex - 5), (waypoint) => !map.terrain.findObstacles(waypoint, unit).length);
                                if (backtrackIndex !== -1) {
                                    const backtrackTarget = this.path![backtrackIndex];
                                    const forceGroundLayer = Target.usesGroundLayerUnderBridge(unit);
                                    const backtrackPath = map.terrain.computePath(unit.rules.speedType, unit.isInfantry(), unit.tile, forceGroundLayer ? false : unit.onBridge, backtrackTarget.tile, forceGroundLayer ? false : !!backtrackTarget.onBridge, {
                                        gateStepCost: gate => this.gateStepCost(unit, gate as Building),
                                        maxExpandedNodes: 15,
                                        bestEffort: false,
                                        excludeTiles: (testNode) => (forceGroundLayer && !!testNode.onBridge) ||
                                            map.terrain.findObstacles(testNode, unit).some(({ obj }) => !this.isAlliedGate(unit, obj)) ||
                                            this.path!.findIndex((waypoint) => waypoint.tile === testNode.tile &&
                                                waypoint.onBridge === testNode.onBridge) > backtrackIndex,
                                        allowOffMap: allowOffMap(unit, this.game.map),
                                        crushesAllWalls: crushesAllWalls(unit.rules.movementZone)
                                    });
                                    if (backtrackPath.length) {
                                        this.path!.splice(backtrackIndex, this.path!.length, ...backtrackPath);
                                        unit.moveTrait.currentWaypoint = undefined;
                                        unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                                        return this.onTick(unit);
                                    }
                                }
                            }
                            unit.moveTrait.collisionState = CollisionState.Waiting;
                            unit.moveTrait.velocity.set(0, 0, 0);
                            return false;
                        }
                        unit.moveTrait.velocity.set(0, 0, 0);
                        unit.moveTrait.collisionState = CollisionState.Waiting;
                        return false;
                    }
                }
                if (unit.crusher &&
                    unit.isVehicle() &&
                    pathToCheck.some((node) => !node.onBridge &&
                        map
                            .getGroundObjectsOnTile(node.tile)
                            .some(isWallObject))) {
                    tiltOnWallApproach(unit as unknown as Vehicle);
                }
                // ceiling: one pass per plan. On a curve with a wall in its first cell and a vehicle in
                // the second, the wall clears the crush flag and nothing sets it again; retail sets it
                // per cell. Upgrade path: run the pass for each cell of a curve.
                // The CrusherAll arm of the same ProcessCollision: a vehicle on
                // the ground layer of a span tile that the mover can crush.
                // Retail reaches GetUnit(0) only on entering a cell to crush its
                // occupant, as IsCellOccupied (0x73F0A0) blocks any other techno;
                // here the convoy rule above can let the mover plan into the
                // tile of a moving vehicle it cannot crush. Both arms write the
                // same -0.05, so one write stands for either.
                else if (unit.isVehicle() &&
                    crushesAllWalls(unit.rules.movementZone) &&
                    pathToCheck.some((node) => !node.onBridge &&
                        map
                            .getGroundObjectsOnTile(node.tile)
                            .some((obj) => obj !== unit &&
                            obj.isVehicle() &&
                            !obj.onBridge &&
                            this.canDriveOver(unit, obj)))) {
                    tiltOnCrushApproach(unit as unknown as Vehicle);
                }
                // CellClass::ScatterContent (0x481670) runs no alliance test:
                // own-house and allied infantry are warned too. Its filter walks
                // the cell's list on the warned level (AltObject on the bridge
                // deck); the crusher is not on it, as the warned cell is the one
                // past its current waypoint. TileOccupation also lists a mover
                // that has only reserved the tile on its path, so only those
                // whose own tile is this one are walked.
                // ceiling: unknown whether retail's cell list (cell+0xE4/+0xE8,
                // gamemd.exe.c:103527) already holds a foot in transit into the
                // cell; the walk is proven, the join point is not. The live
                // crush-matrix walkC row (scatter before the crush) holds with
                // this reading. Upgrade path: cite the retail Mark/occupy-down
                // address that adds a foot to the cell list.
                if (unit.crusher && currentVelocity) {
                    const currentIndex = this.path!.indexOf(unit.moveTrait.currentWaypoint!);
                    if (currentIndex > 0) {
                        const nextNode = this.path![currentIndex - 1];
                        const cellOccupants = map
                            .getGroundObjectsOnTile(nextNode.tile)
                            .filter((obj) => obj.onBridge === !!nextNode.onBridge && obj.tile === nextNode.tile);
                        for (const crushable of cellOccupants.filter((obj) => obj.isInfantry())) {
                            this.scatterAhead(crushable, cellOccupants);
                        }
                    }
                }
                if (!unit.moveTrait.reservedPathNodes.length) {
                    unit.moveTrait.reservedPathNodes.push(...pathToCheck);
                    pathToCheck.forEach((node) => {
                        map.tileOccupation.occupySingleTile(node.tile, unit);
                    });
                }
            }
            unit.moveTrait.moveState = MoveState.Moving;
            this.inPlanningForTicks = undefined;
            this.unreachableTargets.length = 0;
            this.pushTried = false;
            if (unit.moveTrait.collisionState === CollisionState.Waiting) {
                unit.moveTrait.collisionState = CollisionState.Resolved;
            }
        }
        if (unit.moveTrait.moveState === MoveState.Moving) {
            const locomotor = unit.moveTrait.locomotor;
            const { distance, done, isTeleport } = locomotor.tick(unit, this.currentWaypointLeptons, this.destinationLeptons, (this.isCancelling() || !this.path!.length) && !this.cancelRepositionPending, this.isCancelling() && !this.cancelRepositionPending);
            if (isTeleport) {
                unit.traits.filter(NotifyTeleport).forEach((trait) => {
                    trait[NotifyTeleport.onBeforeTeleport](unit, this.game, true, true);
                });
            }
            if (distance.length()) {
                const oldTile = unit.tile;
                const allowOutOfBounds = locomotor.allowOutOfBounds;
                if (distance.y) {
                    const oldElevation = unit.tileElevation;
                    unit.position.moveByLeptons3(distance, allowOutOfBounds);
                    unit.moveTrait.handleElevationChange(oldElevation, this.game);
                }
                else {
                    unit.position.moveByLeptons(distance.x, distance.z, allowOutOfBounds);
                }
                if (unit.tile !== oldTile) {
                    const canUseBridgeLayer = !Target.usesGroundLayerUnderBridge(unit);
                    const oldBridge = canUseBridgeLayer && unit.onBridge
                        ? this.game.map.tileOccupation.getBridgeOnTile(oldTile)
                        : undefined;
                    const currentNode = findReverse(this.path!, (node) => node.tile === unit.tile);
                    const newBridge = canUseBridgeLayer
                        ? currentNode
                            ? currentNode.onBridge
                            : oldBridge || unit.moveTrait.currentWaypoint!.onBridge
                                ? this.game.map.tileOccupation.getBridgeOnTile(unit.tile)
                                : undefined
                        : undefined;
                    unit.moveTrait.handleTileChange(oldTile, newBridge, false, this.game, isTeleport, !currentNode && !!locomotor.crushesOnPathOnly);
                    if (isTeleport) {
                        unit.moveTrait.lastTeleportTick = this.game.currentTick;
                        this.game.events.dispatch(new ObjectTeleportEvent(unit, true, oldTile));
                    }
                    if (unit.isDestroyed) {
                        return true;
                    }
                    if (!unit.moveTrait.locomotor) return false; // event 49 teleported it, see above
                }
            }
            if (done) {
                unit.moveTrait.moveState = MoveState.ReachedNextWaypoint;
                return this.onTick(unit);
            }
        }
        return false;
    }
    /**
     * Retail UnitClass::IsCellOccupied (gamemd.exe 0x73F0A0,
     * out/UnitClass_EvaluateTarget_0x73F0A0.c): an enemy techno in the cell
     * ahead lets a `Crusher=yes` mover in only WHEN ObjectClass::IsCrushable
     * accepts it (:317-319), with no SpeedType test; any other techno stays a
     * blocker. A wall lets it in WHEN it is `Crushable=yes` and the
     * mover is a crusher, or WHEN the mover's MovementZone is CrusherAll
     * (:136-139). Only a vehicle: FootClass::TryCrushCell (0x41C130) is empty,
     * so an infantryman never crushes what it walks into.
     */
    private canDriveOver(unit: Unit, obj: GameObject): boolean {
        if (obj.isOverlay() || isWallObject(obj)) {
            return isCrushableOverlay(obj, unit) && !this.isFriendlyWall(unit, obj);
        }
        return obj.isTechno() && unit.isVehicle() && unit.crusher && isCrushableBy(obj, unit, this.game);
    }
    /**
     * Retail 0x73F0A0 (c:683836-683861): a wall whose house the mover's house treats as an ally answers
     * code 4, and the locomotor does not enter. A map wall has no house. A Crushable=yes wall (GASAND,
     * overlay 0) is entered all the same (c:150344-150350).
     * ceiling: retail plans through such a wall at 60 cells' cost (0x81870C) and then shoots it; the port
     * has no wall-attack leg, so the wall is closed. Upgrade path: a step cost beside gateStepCost.
     */
    private isFriendlyWall(unit: Unit, obj: GameObject): boolean {
        return obj.isBuilding() && isWallObject(obj) && !obj.rules.crushable && this.game.isAlliedWithObject(unit, obj);
    }
    // ceiling: a wall under a high deck would count for canDriveOver and not here; no wall can be built there.
    private hasFriendlyWall(unit: Unit, node: PathNode): boolean {
        return !node.onBridge && this.game.map.getGroundObjectsOnTile(node.tile).some((obj) => this.isFriendlyWall(unit, obj));
    }
    /**
     * Retail TryCrushCell(cell, warn=1) -> CellClass::ScatterContent with
     * ignoreMission=1 and a4=0 (UnitClass_TryCrushCell_0x7416A0.c:94). Two
     * filters run in turn on every infantryman on the cell, of any house:
     * - ScatterContent's own (passesScatterContentFilter): an elite techno in
     *   the cell, PlayerScatter=yes, the SCATTER ability, or a house IQ at or
     *   above [IQ] Scatter. In stock a computer house passes on its IQ and a
     *   human house's rookie does not, so a crusher runs it down.
     * - InfantryClass::Scatter's (scattersFromCrushWarning): a standing one
     *   goes whatever it is doing, a moving one only WHEN its mission states
     *   `Scatter=yes` and it is Fraidycat, a human house's deployed one never.
     * One that passes both gets its scatter from queueScatter (scatterContent.ts).
     */
    private scatterAhead(infantry: GameObject, cellOccupants: GameObject[]): void {
        const playerScatter = this.game.rules.combatDamage.playerScatter;
        if (!passesScatterContentFilter(infantry as any, cellOccupants as any[], playerScatter, this.game.rules.iq.scatter) ||
            !scattersFromCrushWarning(infantry as any, playerScatter, this.game.rules)) {
            return;
        }
        queueScatter(this.game, infantry);
    }
    /** The move resumes from another tile than the one its path starts at. */
    requestPathUpdate(): void {
        this.needsPathUpdate = true;
    }
    private selectWeaponVsObstacle(unit: Unit, target: GameObject, evenBusy = false): Weapon | undefined {
        if (this.game.areFriendly(target, unit) ||
            !unit.attackTrait ||
            unit.attackTrait.isDisabled() ||
            (!evenBusy && !unit.attackTrait.isIdle())) {
            return undefined;
        }
        const weapon = unit.attackTrait.selectWeaponVersus(unit, target, this.game, false, true);
        if (!weapon ||
            weapon.name === unit.armedTrait?.deathWeapon?.name ||
            (weapon.rules.limboLaunch && weapon.warhead.rules.parasite) ||
            weapon.warhead.rules.mindControl) {
            return undefined;
        }
        return weapon;
    }
    protected findRelocationTile(preferredTile: Tile, preferredBridge: Bridge | undefined, unit: Unit): Tile | undefined {
        const map = this.game.map;
        if (unit.rules.movementZone === MovementZone.Fly) {
            const isValidTile = (tile: Tile): boolean => !map.tileOccupation
                .getGroundObjectsOnTile(tile)
                .some((obj) => (obj.isBuilding() && !obj.isDestroyed) ||
                obj.isTerrain() ||
                (obj.isOverlay() && obj.rules.isARock));
            const randomFinder = new RandomTileFinder(map.tiles, map.mapBounds, preferredTile, 1, this.game, isValidTile);
            let relocTile = randomFinder.getNextTile();
            if (!relocTile) {
                const radialFinder = new RadialTileFinder(map.tiles, map.mapBounds, preferredTile, unit.getFoundation(), 2, 15, isValidTile);
                relocTile = radialFinder.getNextTile();
            }
            return relocTile;
        }
        else {
            const forceGroundLayer = Target.usesGroundLayerUnderBridge(unit);
            const unitOnBridge = forceGroundLayer ? false : unit.onBridge;
            const crossesAllWalls = crushesAllWalls(unit.rules.movementZone);
            const islandMap = !this.ignoredBlockersFor(unit)?.length &&
                map.terrain.getPassableSpeed(unit.tile, unit.rules.speedType, unit.isInfantry(), unitOnBridge, [], false, crossesAllWalls, allowOffMap(unit, this.game.map))
                ? this.game.map.terrain.getIslandIdMap(unit.rules.speedType, unit.isInfantry(), crossesAllWalls, allowOffMap(unit, this.game.map))
                : undefined;
            const unitIslandId = islandMap?.get(unit.tile, unitOnBridge);
            const moveHelper = new MovePositionHelper(map);
            // Behind a friendly wall lies the same island for CrusherAll, but no way: without this test the
            // vehicle takes one tile after another there as its new target and paces along the wall.
            let reachable: ReturnType<typeof map.terrain.getReachableMap> | undefined;
            const isReachable = (tile: Tile, onBridge: boolean): boolean => {
                if (!crossesAllWalls || !islandMap) return true;
                reachable ??= map.terrain.getReachableMap({
                    tile: unit.tile,
                    onBridge: unitOnBridge ? map.tileOccupation.getBridgeOnTile(unit.tile) : undefined
                }, unit.rules.speedType, unit.isInfantry(), true, allowOffMap(unit, map), (node) => this.hasFriendlyWall(unit, node));
                return reachable.has(tile, onBridge);
            };
            const finder = new RadialTileFinder(map.tiles, map.mapBounds, preferredTile, { width: 1, height: 1 }, 0, 5, (tile) => {
                const bridge = !forceGroundLayer
                    ? map.tileOccupation.getBridgeOnTile(tile)
                    : undefined;
                return (!this.unreachableTargets.find((target) => target.tile === tile && target.toBridge === !!bridge) &&
                    (unit.zone === ZoneType.Air ||
                        (islandMap?.get(tile, !!bridge) === unitIslandId &&
                            !map.terrain.findObstacles({ tile, onBridge: bridge }, unit).length &&
                            moveHelper.isEligibleTile(tile as any, bridge, preferredBridge as any, preferredTile as any))) &&
                    this.canStopAtTile(unit, tile, !!bridge) &&
                    (unit.zone === ZoneType.Air || isReachable(tile, !!bridge)));
            }, !allowOffMap(unit, map));
            return finder.getNextTile();
        }
    }
    private findFreeSubCell(unit: Unit, node: PathNode): number | undefined {
        const allOccupied = this.getOccupiedSubCells(unit, node);
        return SUB_CELLS.find((subCell) => !allOccupied.includes(subCell));
    }
    /** The infantry sub-cells of `node` that another infantryman or a terrain object holds. */
    protected getOccupiedSubCells(unit: Unit, node: PathNode): number[] {
        const groundObjects = this.game.map.getGroundObjectsOnTile(node.tile);
        const occupiedByInfantry = groundObjects
            .filter((obj) => obj.isInfantry() &&
            obj.onBridge === !!node.onBridge &&
            obj !== unit)
            .map((inf) => inf.position.desiredSubCell);
        const occupiedByTerrain = groundObjects
            .filter((obj) => obj.isTerrain())
            .map((terrain) => terrain.rules.getOccupiedSubCells(this.game.map.getTheaterType()))
            .flat();
        return [...occupiedByInfantry, ...occupiedByTerrain];
    }
    /**
     * Replaces the route with one leg inside the tile the unit stands on: it
     * walks to `subCell` and the move ends there. For a unit that is between
     * waypoints (MoveState.ReachedNextWaypoint), from a subclass's onTick
     * before it hands the tick to this class.
     *
     * A computed path never holds such a leg - it starts on the unit's tile
     * and onTick drops that node as already reached - so the tile is listed
     * twice: the copy is the start node onTick drops, the other one is the
     * waypoint the locomotor walks to. Retail does the same thing with
     * ILocomotion::Force_Immediate_Destination (vtable +0x78), which
     * FootClass::Approach_Target calls at 0x4D5F5F.
     */
    protected startIntraCellMove(unit: Unit, subCell: number): void {
        const bridge = !Target.usesGroundLayerUnderBridge(unit) && unit.onBridge
            ? this.game.map.tileOccupation.getBridgeOnTile(unit.tile)
            : undefined;
        const leg: PathNode = { tile: unit.tile, onBridge: bridge };
        this.targetTile = unit.tile;
        this.toBridge = !!bridge;
        unit.position.desiredSubCell = subCell;
        this.targetOffset = unit.position.computeSubCellOffset(subCell);
        this.path = [leg, { ...leg }];
        this.targetLinesConfig.pathNodes = this.path;
        unit.moveTrait.currentWaypoint = undefined;
        this.updateDestination(this.path, this.targetOffset);
        // A path update still pending from updateTarget would replace the leg.
        this.needsPathUpdate = false;
        this.targetChangeRequested = false;
    }
    private relocateToSubCell(unit: Unit, subCell: number): void {
        unit.position.desiredSubCell = subCell;
        const newOffset = unit.position.computeSubCellOffset(subCell);
        this.targetOffset = newOffset;
        this.currentWaypointLeptons
            .set(unit.moveTrait.currentWaypoint!.tile.rx, unit.moveTrait.currentWaypoint!.tile.ry)
            .multiplyScalar(Coords.LEPTONS_PER_TILE)
            .add(this.targetOffset);
        this.updateDestination(this.path!, this.targetOffset);
        unit.moveTrait.locomotor.onWaypointUpdate?.(unit, this.currentWaypointLeptons, this.destinationLeptons);
    }
    getTargetLinesConfig(unit: Unit): TargetLinesConfig {
        if (!this.path) {
            const locomotor = new LocomotorFactory(this.game).create(unit);
            // Air previews use computePath too. Only ground orders cache a cancellation plan.
            if (unit.rules.movementZone !== MovementZone.Fly && this.canTargetTile(unit) &&
                !(locomotor as any).ignoresTerrain &&
                unit.unitOrderTrait.getCurrentTask()?.isCancelling()) {
                if (!this.groundPathPlan) {
                    const plan = this.computeGroundPath(unit);
                    this.targetLinesConfig.pathNodes = plan.path;
                    if (plan.path.length) {
                        this.groundPathPlan = plan;
                    }
                }
            }
            else {
                unit.moveTrait.locomotor ??= locomotor;
                this.computePath(unit, unit.moveTrait.locomotor);
            }
            this.targetLinesConfig.isRecalc = false;
        }
        return this.targetLinesConfig;
    }
    private log(unit: Unit, message: string): void {
        this.logger.debug(`<${unit.id}>: ${message}`);
    }
}
