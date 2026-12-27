import { Mission } from "@/game/type/Mission";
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
import { GameMath } from "@/game/math/GameMath";
import { navCom } from "@/game/team/navCom";
import type { Tile } from "@/game/map/TileCollection";
// The `CloseRange=yes` clauses of FootClass::Approach_Target 0x4D5690
// (TechnoTypeClass+0x695), all in leptons.
/** Cell centres further apart than this get no step inside the cell (dbl_7E9240, read at 0x4D5E88). */
const CLOSE_RANGE_INTRACELL_LEPTONS = 384;
/** A stop spot nearer the target than this is taken whatever the weapon reaches (dbl_7E9230, read at 0x4D6251). */
const CLOSE_RANGE_ACCEPT_LEPTONS = 307.2;
// CellClass::FindInfantrySubposition 0x481180.
/** Coordinates nearer their cell's centre than this name no spot of their own. */
const SPOT_CENTRE_LEPTONS = 60;
/**
 * The spots the function tries, in order, WHEN the one the coordinates name is
 * taken: its rows at 0x81CC84 + 4 * spot are {0,1,4,3}, {0,1,4,2} and
 * {0,2,3,1}, and its loop passes over every entry below 2.
 */
const SPOT_ALTERNATES: Record<number, number[]> = { 2: [4, 3], 3: [4, 2], 4: [2, 3] };
const INFANTRY_SPOTS = [2, 3, 4];
/**
 * The flat distance as retail holds it: an int out of `_ftol` 0x7C5F00, which
 * truncates (X87Chop.ts). The correction steps make the integer exact whatever
 * the host's last bit of Math.sqrt.
 */
function truncatedLeptons(from: Vector2, to: Vector2): number {
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    const squared = dx * dx + dy * dy;
    let leptons = Math.floor(Math.sqrt(squared));
    while (leptons * leptons > squared) {
        leptons--;
    }
    while ((leptons + 1) * (leptons + 1) <= squared) {
        leptons++;
    }
    return leptons;
}
export class MoveInWeaponRangeTask extends MoveTask {
    /** Retail Attack: the approach of an attack order. */
    getMission(): Mission {
        return Mission.Attack;
    }
    public target: any;
    private weapon: any;
    private recalcMinRange: boolean = true;
    private cancelRequested: boolean = false;
    /** The cell a Fighter heads for (SPEC-AIR-49), kept until nextFireLocationTick. */
    private fireLocation?: Tile;
    private nextFireLocationTick: number = 0;
    private bomberInitialLock: boolean = false;
    private rangeHelper: RangeHelper;
    private losHelper: LosHelper;
    private bomberManeuverTile?: any;
    private bomberQueuedTargetTile?: any;
    /** The tile a CloseRange infantryman stood on when this approach started. */
    private closeRangeStartTile?: any;
    /** The approach has asked once for the step inside the start tile (0x4D5D41). */
    private closeRangeStartSeen: boolean = false;
    /** The unit is on a leg inside one tile, to a sub-cell (startIntraCellMove). */
    private closeRangeStepping: boolean = false;
    /** That leg is the step inside the start tile (0x4D5D41), not the walk to a stop tile's sub-cell. */
    private closeRangeIntraCellStep: boolean = false;
    /** The approach's bridge layer before the step overwrote it, for the walk on after the step. */
    private closeRangeStepFromBridge: boolean = false;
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
        this.closeRangeStartTile = unit.tile;
        this.bomberInitialLock = this.isCloseEnoughToDest(unit, unit.tile);
        super.onStart(unit);
    }
    updateTarget(tile: any, toBridge: boolean, targetOffset?: Vector2): void {
        // A new destination replaces the leg inside the tile with a path.
        this.closeRangeStepping = false;
        this.closeRangeIntraCellStep = false;
        super.updateTarget(tile, toBridge, targetOffset);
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
    bomberCanReturn(unit: any): boolean {
        return (!this.bomberManeuverTile ||
            this.rangeHelper.tileDistance(unit, this.bomberManeuverTile) <= 1);
    }
    private updateFireLocation(unit: any): void {
        if (!this.fireLocation || this.game.currentTick >= this.nextFireLocationTick) {
            this.fireLocation = this.pickFireLocation(unit);
            // Mission_Attack states 1 and 5 each wait Rate plus jitter, 3 and 4 one tick each.
            const wait = Math.trunc(this.game.rules.missionControl(Mission.Attack).rate * 900);
            this.nextFireLocationTick = this.game.currentTick + 2 * wait + 2 +
                this.game.generateRandomInt(0, 2) + this.game.generateRandomInt(0, 2);
        }
        if (this.targetTile !== this.fireLocation) {
            this.updateTarget(this.fireLocation, false);
        }
    }
    /** AircraftClass::FindFireLocation 0x4197C0, SPEC-AIR-49/50. */
    private pickFireLocation(unit: any): Tile {
        const tile = this.targetTileOf(this.target);
        const movingTarget = this.target instanceof GameObject && this.target.isUnit();
        let centre = movingTarget ? this.closeRangeTargetCoords() : this.cellCentre(tile.rx, tile.ry);
        if (this.target instanceof GameObject && this.target.isBuilding()) {
            // BuildingClass::GetCoords 0x447AC0: the middle of the foundation, not of centerTile.
            const { rx, ry } = this.target.tile;
            centre = new Vector2(rx, ry).multiplyScalar(Coords.LEPTONS_PER_TILE).add((this.target as any).getFoundationCenterOffset());
        }
        const destination = movingTarget ? navCom(this.target) : undefined;
        const ref = destination ? this.cellCentre(destination.rx, destination.ry) : unit.position.getMapPosition();
        const { tiles, mapBounds } = this.game.map;
        const step = Coords.LEPTONS_PER_TILE;
        for (let r = this.weapon.range * step - step; r > step; r -= step) {
            let best: Tile | undefined;
            let previous: Tile | undefined;
            let nearest = Infinity;
            for (let f = 0; f < 255; f += 16) {
                const angle = ((f << 8) - 0x3fff) * (-2 * Math.PI / 65536);
                const x = Math.trunc(GameMath.cos(angle) * r + centre.x);
                const y = Math.trunc(centre.y - GameMath.sin(angle) * r);
                const candidate = tiles.getByMapCoords(Math.trunc(x / step), Math.trunc(y / step));
                // AirportBound passes the cell check. Skirmish skips the reveal gate.
                if (!candidate || !mapBounds.isWithinBounds(candidate)) continue;
                const dx = x - ref.x;
                const dy = y - ref.y;
                const distance = Math.trunc(GameMath.sqrt(dx * dx + dy * dy));
                if (distance < nearest) {
                    previous = best;
                    best = candidate;
                    nearest = distance;
                }
            }
            if (best) {
                return this.game.generateRandomInt(0, 99) >= 50 ? previous ?? best : best;
            }
        }
        // ceiling: keep aiming at the target cell until the attack can return home on failure.
        return tile;
    }
    hasReachedDestination(unit: any): boolean {
        if (this.closeRangeStepping) {
            // The leg ends on the sub-cell, not where the tile first allows a stop.
            return super.hasReachedDestination(unit);
        }
        return (super.hasReachedDestination(unit) ||
            this.canStopAtTile(unit, unit.tile, unit.onBridge));
    }
    /**
     * The path runs on to the target's own cell. A two-cell curve over the first cell in range would head for
     * that cell, which the target blocks, and the unit would plan the same path for ever.
     */
    protected endsAt(unit: any, node: any): boolean {
        return !this.isCancelling() && this.canStopAtTile(unit, node.tile, !!node.onBridge);
    }
    canStopAtTile(unit: any, tile: any, onBridge: boolean): boolean {
        // ceiling: the sub-cell test below reads a stopped hover by where it came to
        // rest. A hover stops where its last step ended, 0..step leptons past the centre
        // of its cell (HoverLocomotor, task 5.4zj), so ObjectPosition.subCell gives 1..4
        // for the quarter of the cell it stands in, and 0 only on a centre line. Every
        // other vehicle stands on the centre and reads 0. With a hover as the target, an
        // infantryman whose sub-cell has that number may not stop in the hover's cell,
        // one on another sub-cell may, and a vehicle (sub-cell 0) is not held off by
        // this test. Not compared with retail. Upgrade path: compare sub-cells only
        // where the target is an infantryman.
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
        if (this.isInWeaponRangeAt(unit, tile)) {
            return true;
        }
        // The leg to a stop tile's sub-cell ends the approach wherever it ends
        // (the 307.2 clause); the step inside the start tile only in range.
        // ceiling: if another infantryman takes the chosen spot during the leg,
        // MoveTask.relocateToSubCell moves the unit to the first free spot and the
        // leg still ends here, maybe out of range; AttackTask then spends one move
        // attempt and the next approach recovers. Upgrade path: remember the
        // judged spot and accept only while desiredSubCell still equals it.
        return this.isCloseRangeInfantry(unit) &&
            ((this.closeRangeStepping && !this.closeRangeIntraCellStep && tile === unit.tile) ||
                this.findCloseRangeStopSubCell(unit, tile) !== undefined);
    }
    /**
     * Whether the weapon reaches the target from `tile`. An infantryman is
     * measured on `subCell` of the tile, or without one on the offset it
     * carries.
     */
    private isInWeaponRangeAt(unit: any, tile: any, subCell?: number): boolean {
        if (this.weapon.rules.cellRangefinding || !unit.isInfantry()) {
            return (this.rangeHelper.isInWeaponRange(unit, this.target, this.weapon, this.game.rules, this.rangeSourceAt(tile, unit)) &&
                this.losHelper.hasLineOfSight(tile, this.target, this.weapon));
        }
        const offset = subCell !== undefined
            ? unit.position.computeSubCellOffset(subCell)
            : unit.zone === ZoneType.Air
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
     * `CloseRange=yes` (TechnoTypeClass+0x695) changes the approach of an
     * infantryman on the ground. Stock carriers: BRUTE, DNOA, MUMY.
     * ceiling: retail gates only two of its seven reads on WhatAmI() ==
     * Infantry (0x4D5D05, 0x4D6096), so the key on a vehicle would still
     * step inside the cell and take the 307.2 clause; no stock vehicle
     * carries it. Upgrade path: drop the isInfantry() term and give a vehicle
     * the cell centre as its only spot.
     */
    private isCloseRangeInfantry(unit: any): boolean {
        return unit.isInfantry() && !!unit.rules.closeRange && unit.zone !== ZoneType.Air;
    }
    /** The target's coordinate (GetCoords, vtable +0x48) in map leptons; a target cell answers with its centre. */
    private closeRangeTargetCoords(): Vector2 {
        if (this.target instanceof GameObject) {
            const position = this.target.position.worldPosition;
            return new Vector2(position.x, position.z);
        }
        return this.cellCentre(this.target.rx, this.target.ry);
    }
    private cellCentre(rx: number, ry: number): Vector2 {
        return new Vector2(rx + 0.5, ry + 0.5).multiplyScalar(Coords.LEPTONS_PER_TILE);
    }
    private subCellCoords(unit: any, tile: any, subCell: number): Vector2 {
        return unit.position
            .computeSubCellOffset(subCell)
            .add(new Vector2(tile.rx, tile.ry).multiplyScalar(Coords.LEPTONS_PER_TILE));
    }
    /**
     * CellClass::FindInfantrySubposition 0x481180 the way Approach_Target
     * calls it at 0x4D5EC6 and 0x4D60E4 (ignoreContents 0, alt 0,
     * useCellCoords 1): the infantry spot of `tile` that `coords` name, or
     * undefined WHEN no spot is free.
     *
     * The function was written for coordinates inside the cell it is asked
     * about and reads only the low byte of each one. Handed the target's
     * coordinates it therefore answers with the spot the TARGET stands on in
     * its own cell - spot 2 for x > 128 and y <= 128, 3 for x <= 128 and
     * y > 128, 4 for both above 128 - and with that row's fallbacks WHEN the
     * spot is taken.
     *
     * `selfIsThere`: the unit's own spot counts as taken. Retail lifts the
     * unit off the map (Mark, vtable +0x124, at 0x4D62D4) only round the
     * cell-clear test that follows, not round this call.
     *
     * Not carried over: the function returns no spot for a cell that a
     * vehicle or a building occupies (flags 0x20 and 0x40). Here the caller's
     * stop test (canStopAtTile, Terrain.findObstacles) refuses such a tile.
     *
     * ceiling: coordinates within 60 leptons of their cell's centre (a parked
     * vehicle, a building), or in the quarter with no spot (x <= 128 and
     * y <= 128), name none. Retail then draws one of four rotations of
     * {1,2,3,4} from the scenario RNG (0x81CC98) and takes the first free spot
     * of it; a spot that fails the caller's test is drawn again on the next
     * approach call. This takes the free spot nearest the coordinates, the
     * one those repeated draws settle on WHEN any spot passes. Upgrade path:
     * draw the rotation from the game's RNG and hold it for the approach.
     *
     * ceiling: both retail calls pass alt 0 (the pushes at 0x4D5EAD and 0x4D60C8),
     * so retail counts the spots taken on the ground layer
     * (OccupationFlags, cell+0x124) even for a cell with a bridge deck and a
     * unit on that deck; AltOccupationFlags (cell+0x128) is never read here.
     * This counts the layer the unit would stand on, because the stop test
     * (MoveTask.canStopAtTile) and startIntraCellMove keep one infantryman
     * per spot PER LAYER: a ground-only count would send the unit onto a deck
     * spot another infantryman holds. Only a CloseRange infantryman next to
     * its target on or under a deck sees a difference. Upgrade path: count
     * the ground layer here and let the arrival on a taken deck spot fall
     * back to MoveTask's free-spot relocation (relocateToSubCell).
     */
    private findInfantrySubposition(unit: any, tile: any, coords: Vector2, selfIsThere: boolean): number | undefined {
        const bridge = tile === unit.tile
            ? unit.onBridge
                ? this.game.map.tileOccupation.getBridgeOnTile(tile)
                : undefined
            : deckBridgeOnTile(this.game.map.tileOccupation, tile);
        const taken = this.getOccupiedSubCells(unit, { tile, onBridge: bridge });
        if (selfIsThere) {
            taken.push(unit.position.subCell);
        }
        const isFree = (subCell: number) => !taken.includes(subCell);
        const inCell = new Vector2(Math.floor(coords.x) & 0xff, Math.floor(coords.y) & 0xff);
        const half = Coords.LEPTONS_PER_TILE / 2;
        let named = 0;
        if (truncatedLeptons(inCell, new Vector2(half, half)) >= SPOT_CENTRE_LEPTONS) {
            named = (inCell.x > half ? 1 : 0) | (inCell.y > half ? 2 : 0);
            if (named) {
                named++;
            }
        }
        if (named) {
            return isFree(named) ? named : SPOT_ALTERNATES[named].find(isFree);
        }
        let nearest: number | undefined;
        let nearestLeptons = Number.POSITIVE_INFINITY;
        for (const subCell of INFANTRY_SPOTS.filter(isFree)) {
            const leptons = truncatedLeptons(this.subCellCoords(unit, tile, subCell), coords);
            if (leptons < nearestLeptons) {
                nearest = subCell;
                nearestLeptons = leptons;
            }
        }
        return nearest;
    }
    /**
     * The step inside the unit's own tile, 0x4D5D41-0x4D5F62: with the two
     * cell centres at most 384 leptons apart, the spot FindInfantrySubposition
     * names in the unit's cell is taken WHEN it is nearer the target than the
     * unit's cell centre is. For a techno both distances run to the centre of
     * its cell (GetCell 0x5F6960, vtable +0x1BC: the cell of its Location,
     * which for a building is the top-left foundation cell); for anything
     * else the spot is measured to the target's own coordinate.
     */
    private findCloseRangeIntraCellStep(unit: any): number | undefined {
        const coords = this.closeRangeTargetCoords();
        const targetCell = this.target instanceof GameObject && this.target.isTechno()
            ? this.cellCentre(this.target.tile.rx, this.target.tile.ry)
            : this.cellCentre(Math.floor(coords.x / Coords.LEPTONS_PER_TILE), Math.floor(coords.y / Coords.LEPTONS_PER_TILE));
        const measuredTo = this.target instanceof GameObject && this.target.isTechno() ? targetCell : coords;
        const betweenCentres = truncatedLeptons(this.cellCentre(unit.tile.rx, unit.tile.ry), targetCell);
        if (betweenCentres > CLOSE_RANGE_INTRACELL_LEPTONS) {
            return undefined;
        }
        const subCell = this.findInfantrySubposition(unit, unit.tile, coords, true);
        return subCell !== undefined &&
            truncatedLeptons(this.subCellCoords(unit, unit.tile, subCell), measuredTo) < betweenCentres
            ? subCell
            : undefined;
    }
    /**
     * The sub-cell a CloseRange infantryman would stop on in `tile`, or
     * undefined WHEN the tile is no stop for it. Retail judges a candidate
     * cell from the spot FindInfantrySubposition names in it, not from the
     * cell centre (0x4D60A5), and takes the cell WHEN IsCloseEnough 0x6F7220
     * holds from that spot or the spot is less than 307.2 leptons from the
     * target (0x4D623F; the distance is an int by then, so 307 is the last
     * one in).
     *
     * The cell-clear test that follows in retail, IsClearToMove 0x4834A0
     * between Mark(0) at 0x4D62D4 and Mark(1) at 0x4D637D, is the caller's
     * canStopAtTile, which never counts the unit itself. Its result lands in
     * the slot the plain branch writes at 0x4D641D: the listing shows another
     * one at 0x4D6379 only because it counts two arguments for Mark, which
     * takes one.
     */
    private findCloseRangeStopSubCell(unit: any, tile: any): number | undefined {
        const coords = this.closeRangeTargetCoords();
        const standsOnStart = tile === unit.tile && tile === this.closeRangeStartTile;
        const subCell = this.findInfantrySubposition(unit, tile, coords, standsOnStart);
        if (subCell === undefined) {
            return undefined;
        }
        return this.isInWeaponRangeAt(unit, tile, subCell) ||
            truncatedLeptons(this.subCellCoords(unit, tile, subCell), coords) < CLOSE_RANGE_ACCEPT_LEPTONS
            ? subCell
            : undefined;
    }
    /**
     * Runs WHEN a CloseRange infantryman stands between two waypoints, before
     * MoveTask decides whether the approach is over.
     * - In weapon range from where it stands, nothing changes: retail leaves
     *   Approach_Target at its top on IsCloseEnough (gamemd.exe.c:178588).
     * - On the tile it started on it is asked once for the step inside the
     *   cell (findCloseRangeIntraCellStep).
     * - On any tile that is a stop for it (findCloseRangeStopSubCell) it
     *   walks to the sub-cell the tile was judged by. The approach ends WHEN
     *   that leg does, in weapon range or not (the 307.2 clause).
     * - WHEN the step inside the start tile ends out of weapon range, the
     *   approach goes on to the target's tile. Retail's step sets v158 and
     *   jumps to LABEL_143, which hands SetDestination (vtable +0x480,
     *   gamemd.exe.c:178780) v159, on that path still the target's own cell
     *   (c:178673); the next calls leave at the top once IsCloseEnough holds.
     *   closeRangeStartSeen keeps the step from repeating on that tile.
     */
    private tickCloseRange(unit: any): void {
        if (this.isCancelling() ||
            unit.moveTrait.isDisabled() ||
            unit.moveTrait.moveState !== MoveState.ReachedNextWaypoint ||
            this.isInWeaponRangeAt(unit, unit.tile)) {
            return;
        }
        if (this.closeRangeStepping) {
            // The leg's one waypoint is set while the unit walks it, and
            // ReachedNextWaypoint with it set means the leg is over.
            if (this.closeRangeIntraCellStep && unit.moveTrait.currentWaypoint) {
                this.updateTarget(this.targetTileOf(this.target), this.closeRangeStepFromBridge);
            }
            return;
        }
        let subCell: number | undefined;
        let intraCell = false;
        if (!this.closeRangeStartSeen && unit.tile === this.closeRangeStartTile) {
            this.closeRangeStartSeen = true;
            subCell = this.findCloseRangeIntraCellStep(unit);
            intraCell = subCell !== undefined;
        }
        subCell ??= this.findCloseRangeStopSubCell(unit, unit.tile);
        if (subCell !== undefined && subCell !== unit.position.subCell) {
            this.closeRangeStepFromBridge = this.toBridge;
            this.startIntraCellMove(unit, subCell);
            this.closeRangeStepping = true;
            this.closeRangeIntraCellStep = intraCell;
        }
    }
    /** The tile an approach aims at for `target`: a building's centre tile, a unit's own tile, a cell itself. */
    private targetTileOf(target: any): any {
        return target instanceof GameObject
            ? target.isBuilding()
                ? (target as any).centerTile
                : target.tile
            : target;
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
        // AttackTask also calls this when the same target moved: that keeps the fire location.
        if (newTarget !== this.target) {
            this.nextFireLocationTick = 0;
        }
        const targetTile = this.targetTileOf(newTarget);
        if (this.bomberManeuverTile) {
            this.bomberQueuedTargetTile = targetTile;
        }
        else {
            this.updateTarget(targetTile, updatePath);
            this.recalcMinRange = true;
        }
        this.target = newTarget;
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
            this.updateFireLocation(unit);
            // The target left while the plane was on its way. Retail hovers until the next pick;
            // MoveTask would count the arrival as a failed move and AttackTask would give up.
            if (unit.tile === this.fireLocation &&
                unit.moveTrait.moveState === MoveState.ReachedNextWaypoint &&
                !this.isCloseEnoughToDest(unit, unit.tile)) {
                unit.moveTrait.velocity.set(0, 0, 0);
                return false;
            }
        }
        if (this.isBombingRun(unit) &&
            !this.isCancelling() &&
            (!unit.ammo || this.weapon.getBurstsFired() || this.bomberInitialLock) &&
            !this.bomberManeuverTile) {
            this.bomberInitialLock = false;
            const unitPos = unit.position.getMapPosition();
            const targetTile = this.targetTileOf(this.target);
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
        if (this.isCloseRangeInfantry(unit)) {
            this.tickCloseRange(unit);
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
