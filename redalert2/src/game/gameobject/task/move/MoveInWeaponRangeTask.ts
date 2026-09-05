import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { GameObject } from "@/game/gameobject/GameObject";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { Coords } from "@/game/Coords";
import { LosHelper } from "@/game/gameobject/unit/LosHelper";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { MovementZone } from "@/game/type/MovementZone";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { MoveState } from "@/game/gameobject/trait/MoveTrait";
import { RandomTileFinder } from "@/game/map/tileFinder/RandomTileFinder";
import { LocomotorType } from "@/game/type/LocomotorType";
import { bresenham } from "@/util/bresenham";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { Vector2 } from "@/game/math/Vector2";
import { deckBridgeOnTile } from "@/game/map/bridgeLevel";
export const STRAFE_CLOSE_ENOUGH = 2;
export class MoveInWeaponRangeTask extends MoveTask {
    public target: any;
    private weapon: any;
    private recalcMinRange: boolean = true;
    private cancelRequested: boolean = false;
    private bomberInitialLock: boolean = false;
    private rangeHelper: RangeHelper;
    private losHelper: LosHelper;
    private bomberManeuverTile?: any;
    private bomberQueuedTargetTile?: any;
    constructor(game: any, target: any, unit: any, weapon: any) {
        super(game, target instanceof GameObject
            ? target.isBuilding()
                ? (target as any).centerTile
                : target.tile
            : target, unit, {
            pathFinderIgnoredBlockers: target instanceof GameObject && weapon.range > 0 ? [target] : undefined,
        });
        this.target = target;
        this.weapon = weapon;
        this.rangeHelper = new RangeHelper(game.map.tileOccupation);
        this.losHelper = new LosHelper(game.map.tiles, game.map.tileOccupation);
    }
    /**
     * Where retail parks a BalloonHover attacker that is going for a building:
     * UnitClass::ApproachTarget @0x7414E0 hands the target OBJECT to
     * SetDestination @0x741970 instead of picking a stand-off cell the way
     * FootClass::ApproachTarget @0x4D5690 does, and an object destination
     * resolves through BuildingClass::GetCoords @0x447AC0 to the foundation's
     * geometric middle. That point is a coordinate, not a cell: on an even
     * foundation dimension it lands on a cell boundary, so it needs the tile
     * AND the sub-tile offset, the same pair the tank bunker's drive-in leg
     * uses (EnterBunkerTask.createParkingTask).
     */
    private getHoverParkSpot(unit: any): { tile: any; offset: Vector2 } | undefined {
        return unit?.rules.balloonHover &&
            !unit.rules.hoverAttack &&
            this.target instanceof GameObject &&
            this.target.isBuilding()
            ? (this.target as any).getFoundationCenterSpot(this.game.map.tiles)
            : undefined;
    }
    onStart(unit: any) {
        let target = this.target;
        let map = this.game.map;
        const parkSpot = this.getHoverParkSpot(unit);
        if (parkSpot) {
            // MoveTask.onStart prefers a sub-cell offset carried over from the
            // unit's last move to the one in the options, so a stale carry
            // would silently win over the parking point. Drop it, the way
            // TankBunkerTrait.store drops the bunker's after the drive-in: the
            // building's coordinate is not a sub-cell to be carried anywhere.
            unit.moveTrait.lastTargetOffset = undefined;
            this.updateTarget(parkSpot.tile, false, parkSpot.offset);
        }
        if (target instanceof GameObject &&
            target.isBuilding() &&
            unit.rules.movementZone !== MovementZone.Fly) {
            let centerTile = target.tile;
            const foundation = target instanceof GameObject
                ? target.getFoundation()
                : { width: 1, height: 1 };
            const tileFinder = new RadialTileFinder(map.tiles, map.mapBounds, centerTile, foundation, 1, 5, (tile) => map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), false) > 0 && Math.abs(tile.z - centerTile.z) < 2);
            const tile = tileFinder.getNextTile();
            if (tile && this.rangeHelper.tileDistance(target, tile) > Math.SQRT2) {
                this.updateTarget(tile, false);
            }
        }
        this.bomberInitialLock = this.isCloseEnoughToDest(unit, unit.tile);
        super.onStart(unit);
    }
    cancel() {
        if (this.bomberManeuverTile) {
            this.cancelRequested = true;
        }
        else {
            super.cancel();
        }
    }
    shouldAirStrafe(unit: any): boolean {
        return (unit.rules.movementZone === MovementZone.Fly &&
            unit.rules.locomotor === LocomotorType.Aircraft &&
            unit.rules.fighter &&
            this.weapon.projectileRules.iniRot > 1);
    }
    isBombingRun(unit: any): boolean {
        return (unit.rules.movementZone === MovementZone.Fly &&
            unit.rules.locomotor === LocomotorType.Aircraft &&
            this.weapon.projectileRules.iniRot <= 1);
    }
    isAirStrafeCloseEnough(unit: any): boolean {
        return (this.rangeHelper.tileDistance(unit, this.targetTile) <
            Math.min(this.weapon.range, STRAFE_CLOSE_ENOUGH));
    }
    bomberCanReturn(unit: any): boolean {
        return (!this.bomberManeuverTile ||
            this.rangeHelper.tileDistance(unit, this.bomberManeuverTile) <= 1);
    }
    findStrafeDestination(unit: any, targetTile: any): any {
        // The strafe candidate is a cell, but the shooter flies over it: a bare
        // cell would be measured on the ground and the bridge gate would refuse
        // a pass over a deck. The flyer's own altitude rides along instead.
        const tileFinder = new RandomTileFinder(this.game.map.tiles, this.game.map.mapBounds, targetTile as any, this.weapon.range, this.game, (tile) => this.rangeHelper.isInWeaponRange(unit, targetTile, this.weapon, this.game.rules, { rx: tile.rx, ry: tile.ry, z: tile.z + unit.position.tileElevation } as any));
        return tileFinder.getNextTile();
    }
    hasReachedDestination(unit: any): boolean {
        return (super.hasReachedDestination(unit) ||
            this.canStopAtTile(unit, unit.tile, unit.onBridge));
    }
    canStopAtTile(unit: any, tile: any, onBridge: boolean): boolean {
        if (unit.zone !== ZoneType.Air &&
            this.target instanceof GameObject &&
            this.game.map.tileOccupation.isTileOccupiedBy(tile, this.target) &&
            (!this.target.isUnit() ||
                (this.target.tile === tile &&
                    (this.target as any).moveTrait.moveState !== MoveState.Moving &&
                    this.target.position.subCell === unit.position.subCell))) {
            return false;
        }
        if (unit.zone !== ZoneType.Air) {
            if (!super.canStopAtTile(unit, tile, onBridge)) {
                return false;
            }
        }
        else if (!this.getHoverParkSpot(unit) &&
            this.game.map.tileOccupation
                .getAirObjectsOnTile(tile)
                .filter((obj: any) => obj.isUnit() &&
                obj.moveTrait.moveState !== MoveState.Moving &&
                obj !== unit).length) {
            // Air units normally refuse to settle on a tile another one is
            // already parked on, so idling aircraft do not pile up. A
            // BalloonHover attacker going for a building is the exception:
            // retail sends every one of them to the SAME point (the building's
            // coordinate) and never turns them away, because
            // FlyLocomotionClass does not override
            // ILocomotion::Can_Enter_Cell - it inherits LocomotionClass's
            // @0x55ABF0, which returns Move::OK unconditionally, unlike the
            // Drive (@0x41CE20) and Jumpjet (@0x5250D0) overrides. Applying
            // the rule here made a second disc ordered onto an already drained
            // building burn MAX_MOVE_ATTEMPTS and drop its attack instead of
            // stacking on the first.
            return false;
        }
        return (!(this.isBombingRun(unit) && !this.bomberCanReturn(tile)) &&
            (this.isCancelling() || this.isCloseEnoughToDest(unit, tile)));
    }
    /**
     * ceiling: this override drops MoveTask's `maxDistance`/`closeEnoughTiles`
     * slot - "close enough" for an attacker is weapon range, not a tile count -
     * so a MoveInWeaponRangeTask constructed WITH `closeEnoughTiles` would lose
     * the strictCloseEnough limit at MoveTask.ts:398. No caller sets one (the
     * constructor passes only pathFinderIgnoredBlockers). Upgrade path: take the
     * limit as an own field and AND it in here, rather than through the
     * inherited slot, which is how it came to be read as a bridge layer.
     */
    isCloseEnoughToDest(unit: any, tile: any): boolean {
        if (unit.rules.balloonHover && !unit.rules.hoverAttack) {
            // The approach ends on the cell that holds retail's building
            // coordinate (getHoverParkSpot), not on the nearest cell the
            // building occupies: accepting any foundation tile here stopped
            // the disc on the first corner it touched. On an even foundation
            // dimension that cell is the one down-right of `centerTile`,
            // because the coordinate falls on their shared boundary. The drain
            // LINK stays looser and still holds from any foundation tile
            // (DrainTrait.isOverTarget), so a disc nudged off the middle keeps
            // draining.
            const parkSpot = this.getHoverParkSpot(unit);
            return this.rangeHelper.isInTileRange(tile, parkSpot ? parkSpot.tile : this.target, 0, 0);
        }
        if (this.weapon.rules.cellRangefinding || !unit.isInfantry()) {
            return (this.rangeHelper.isInWeaponRange(unit, this.target, this.weapon, this.game.rules, this.rangeSourceAt(tile, unit)) &&
                this.losHelper.hasLineOfSight(tile, this.target, this.weapon));
        }
        const offset = unit.zone === ZoneType.Air
            ? unit.position.computeSubCellOffset(unit.position.desiredSubCell)
            : unit.position.getTileOffset();
        const { minRange, range } = this.rangeHelper.computeWeaponRangeVsTarget(tile, this.target, this.weapon, this.game.rules);
        const worldPos = Coords.tile3dToWorld(tile.rx + offset.x / Coords.LEPTONS_PER_TILE, tile.ry + offset.y / Coords.LEPTONS_PER_TILE, tile.z + unit.position.tileElevation);
        return ((unit.isUnit() && unit.rules.movementZone === MovementZone.Fly
            ? this.rangeHelper.isInRange2(worldPos, this.target, minRange, range)
            : this.rangeHelper.isInRange3(worldPos, this.target, minRange, range)) &&
            this.losHelper.hasLineOfSight(tile, this.target, this.weapon));
    }
    /**
     * The unit's firing position at `tile`, at the height it would actually fire
     * from: retail measures the shooter at its own Z (`a2[2]` in
     * TechnoClass::CheckTargetLOS 0x6F7220), which is why an aircraft over a
     * bridge is not gated by the deck beneath it, while RangeHelper measures a
     * bare cell at the cell's ground height and would put that aircraft under
     * the deck.
     *
     * On the unit's OWN cell the height is already known - position.tileElevation
     * carries both the deck it stands on and the altitude it flies at
     * (Game.ts:401) - and so is the layer, which is why a unit standing UNDER a
     * bridge stays under it here. A cell it has not reached has neither, so it
     * answers with what the unit would have there: the deck where the cell
     * carries one and the unit is not flying over it, its own altitude where it
     * is.
     */
    private rangeSourceAt(tile: any, unit: any): any {
        if (tile === unit.tile) {
            return {
                rx: tile.rx,
                ry: tile.ry,
                z: tile.z + unit.position.tileElevation,
                onBridge: !!unit.onBridge,
            };
        }
        const airborne = unit.zone === ZoneType.Air;
        const deck = airborne
            ? undefined
            : deckBridgeOnTile(this.game.map.tileOccupation, tile);
        return {
            rx: tile.rx,
            ry: tile.ry,
            // An airborne unit takes its altitude with it; one on the ground
            // takes the cell's own layer, so a unit that is on a deck NOW is not
            // measured four levels up over the open ground beside it.
            z: tile.z + (airborne ? unit.position.tileElevation : deck?.tileElevation ?? 0),
            onBridge: !!deck,
        };
    }
    findRelocationTile(fromTile: any, toTile: any, unit: any): any {
        if (unit.rules.movementZone !== MovementZone.Fly) {
            return super.findRelocationTile(fromTile, toTile, unit);
        }
        else {
            const map = this.game.map;
            const tileFinder = new RandomTileFinder(map.tiles, map.mapBounds, fromTile, 1, this.game, (tile) => this.isCancelling() || this.isCloseEnoughToDest(unit, tile));
            return tileFinder.getNextTile();
        }
    }
    retarget(newTarget: any, updatePath: boolean) {
        const targetTile = newTarget instanceof GameObject
            ? newTarget.isBuilding()
                ? (newTarget as any).centerTile
                : newTarget.tile
            : newTarget;
        if (this.bomberManeuverTile) {
            this.bomberQueuedTargetTile = targetTile;
        }
        else {
            this.updateTarget(targetTile, updatePath);
            this.recalcMinRange = true;
        }
        this.target = newTarget;
        if (this.options?.ignoredBlockers) {
            this.options.ignoredBlockers =
                newTarget instanceof GameObject ? [newTarget] : undefined;
        }
        if (!this.options) {
            this.options = {};
        }
        this.options.pathFinderIgnoredBlockers =
            newTarget instanceof GameObject ? [newTarget] : undefined;
    }
    onTick(unit: any): boolean {
        if (this.recalcMinRange) {
            this.recalcMinRange = false;
            const relocTile = this.findMinRangeRelocationTile(unit, this.targetTile);
            if (relocTile !== this.targetTile) {
                if (!relocTile) {
                    this.cancel();
                    return false;
                }
                this.updateTarget(relocTile, !!relocTile.onBridgeLandType);
            }
        }
        if (this.shouldAirStrafe(unit) && !this.isCancelling()) {
            this.updateTarget(this.target instanceof GameObject
                ? this.target.isBuilding()
                    ? (this.target as any).centerTile
                    : this.target.tile
                : this.target, false);
            if (!this.isAirStrafeCloseEnough(unit)) {
                const strafeDest = this.findStrafeDestination(unit, this.targetTile);
                if (strafeDest) {
                    this.updateTarget(strafeDest, false);
                }
            }
        }
        if (this.isBombingRun(unit) &&
            !this.isCancelling() &&
            (!unit.ammo || this.weapon.getBurstsFired() || this.bomberInitialLock) &&
            !this.bomberManeuverTile) {
            this.bomberInitialLock = false;
            const unitPos = unit.position.getMapPosition();
            const targetTile = this.target instanceof GameObject
                ? this.target.isBuilding()
                    ? (this.target as any).centerTile
                    : this.target.tile
                : this.target;
            const direction = new Vector2(targetTile.rx + 0.5, targetTile.ry + 0.5)
                .clone()
                .multiplyScalar(Coords.LEPTONS_PER_TILE)
                .sub(unitPos);
            let distance = direction.length();
            if (!distance) {
                direction.copy(FacingUtil.toMapCoords(unit.direction));
                distance = Number.EPSILON;
            }
            const maneuverPos = unitPos
                .clone()
                .add(direction.setLength(distance + 7 * Coords.LEPTONS_PER_TILE));
            const maneuverMapCoords = maneuverPos
                .multiplyScalar(1 / Coords.LEPTONS_PER_TILE)
                .floor();
            const bresCoords = bresenham(maneuverMapCoords.x, maneuverMapCoords.y, unit.tile.rx, unit.tile.ry);
            if (!bresCoords.length) {
                throw new Error("Bresenham returned no tiles");
            }
            const firstCoord = bresCoords[0];
            this.bomberManeuverTile =
                this.game.map.tiles.getByMapCoords(firstCoord.x, firstCoord.y) ??
                    this.game.map.tiles.getPlaceholderTile(firstCoord.x, firstCoord.y);
            this.options.allowOutOfBoundsTarget = true;
            this.updateTarget(this.bomberManeuverTile, false);
        }
        if (this.bomberManeuverTile && this.bomberCanReturn(unit.tile)) {
            this.bomberManeuverTile = undefined;
            if (this.bomberQueuedTargetTile) {
                this.updateTarget(this.bomberQueuedTargetTile, false);
                this.recalcMinRange = true;
                this.bomberQueuedTargetTile = undefined;
            }
        }
        if (this.cancelRequested) {
            if (!this.bomberManeuverTile) {
                this.cancelRequested = false;
                this.cancel();
            }
        }
        return !!(this.isBombingRun(unit) &&
            this.isCancelling() &&
            this.forceCancel(unit)) || super.onTick(unit);
    }
    forceCancel(unit: any): boolean {
        return !this.bomberManeuverTile && super.forceCancel(unit);
    }
    findMinRangeRelocationTile(unit: any, targetTile: any): any {
        const { minRange, range } = this.rangeHelper.computeWeaponRangeVsTarget(unit, this.target, this.weapon, this.game.rules);
        if (unit.rules.locomotor === LocomotorType.Chrono) {
            return this.rangeHelper.isInRange(unit, this.target, range - 1, range, this.weapon.rules.cellRangefinding)
                ? targetTile
                : (this.findTileInRange(unit, targetTile, range - 1, 2 * range) ?? targetTile);
        }
        else {
            return this.rangeHelper.isInRange(unit, this.target, minRange, Number.POSITIVE_INFINITY, this.weapon.rules.cellRangefinding)
                ? targetTile
                : this.findTileInRange(unit, targetTile, 2 * minRange, range - minRange);
        }
    }
    findTileInRange(unit: any, targetTile: any, minDist: number, maxDist: number): any {
        const map = this.game.map;
        const direction = new Vector2(unit.tile.rx - targetTile.rx, unit.tile.ry - targetTile.ry)
            .setLength(minDist)
            .floor()
            .add(new Vector2(targetTile.rx, targetTile.ry));
        let tile;
        for (const coord of bresenham(direction.x, direction.y, targetTile.rx, targetTile.ry)) {
            tile = map.tiles.getByMapCoords(coord.x, coord.y);
            if (tile)
                break;
        }
        if (tile) {
            const tileFinder = new RadialTileFinder(map.tiles, map.mapBounds, tile as any, { width: 1, height: 1 }, 0, maxDist, (t) => this.rangeHelper.isInWeaponRange(unit, this.target, this.weapon, this.game.rules, this.rangeSourceAt(t, unit)) &&
                this.losHelper.hasLineOfSight(t, this.target, this.weapon) &&
                map.terrain.getPassableSpeed(t, unit.rules.speedType, unit.isInfantry(), !!t.onBridgeLandType) > 0 &&
                !map.terrain.findObstacles({ tile: t, onBridge: !!t.onBridgeLandType }, unit).length);
            return tileFinder.getNextTile();
        }
    }
}
