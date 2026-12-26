import { weaponShooter } from '@/game/WeaponTargeting';
import { Coords } from '@/game/Coords';
import * as MathUtil from '@/util/math';
import { ZoneType } from './ZoneType';
import { MovementZone } from '@/game/type/MovementZone';
import { Vector2 } from '../../math/Vector2';
import { Vector3 as WorldVector } from '../../math/Vector3';
import { deckElevationOnTile, isBelowDeck } from '@/game/map/bridgeLevel';
interface Position {
    worldPosition: Vector3;
    tileElevation: number;
}
interface GameObject {
    position: Position;
    tile: Tile;
    isUnit(): boolean;
    isBuilding(): boolean;
    isTechno(): boolean;
    rules: GameObjectRules;
    zone?: ZoneType;
    getFoundation(): Foundation;
}
interface GameObjectRules {
    movementZone: MovementZone;
    airRangeBonus: number;
}
interface Tile {
    z: number;
    rx: number;
    ry: number;
}
interface Vector3 {
    x: number;
    y: number;
    z: number;
    distanceTo(other: Vector3): number;
}
interface Vector3Like {
    x: number;
    z: number;
    addScalar?: (scalar: number) => void;
}
interface TileCoord {
    rx: number;
    ry: number;
    z: number;
    /**
     * Which layer of the cell the shot is measured from. A bridged cell has
     * two - the ground and the deck over it - and a bare cell carries only the
     * ground height, so a caller standing a unit on the deck (the approach's
     * stop test and the firing-position searches in MoveInWeaponRangeTask) says
     * so here. Without it a unit already on the deck is measured underneath it
     * and the shooter gate below refuses its own position for ever.
     */
    onBridge?: boolean;
}
interface Weapon {
    minRange: number;
    range: number;
    rules: WeaponRules;
    projectileRules: ProjectileRules;
    warhead: Warhead;
}
interface WeaponRules {
    limboLaunch: boolean;
    cellRangefinding: boolean;
}
interface ProjectileRules {
    arcing: boolean;
    vertical: boolean;
    subjectToElevation: boolean;
    isAntiAir: boolean;
}
interface Warhead {
    rules: WarheadRules;
}
interface WarheadRules {
    ivanBomb: boolean;
}
interface Foundation {
    width: number;
    height: number;
}
interface GameRules {
    elevationModel: ElevationModel;
}
interface ElevationModel {
    getBonus(fromElevation: number, toElevation: number): number;
}
interface TileOccupation {
    calculateTilesForGameObject(tile: Tile, gameObject: GameObject): Tile[];
    getBridgeOnTile(tile: Tile): {
        tileElevation: number;
    } | undefined | null;
}
// Retail's arcing gate allows the lob onto a deck only while the target is less
// than 3 * LevelHeight above the shooter; a level is LevelHeight, so the limit
// is 3 levels in our units (see bridgeLevel.ts for the unit equivalence).
const MAX_ARCING_LEVELS_ONTO_BRIDGE = 3;
type RangeTarget = GameObject | Vector3Like | TileCoord | Tile[];
const hasPosition = (obj: any): obj is GameObject => obj.position !== undefined;
const hasAddScalar = (obj: any): obj is Vector3Like => obj.addScalar !== undefined;
export class RangeHelper {
    private tileOccupation: TileOccupation;
    constructor(tileOccupation: TileOccupation) {
        this.tileOccupation = tileOccupation;
    }
    isInWeaponRange(shooter: GameObject, target: RangeTarget, weapon: Weapon, gameRules: GameRules, rangeSource?: RangeTarget): boolean {
        const effectiveShooter = rangeSource ?? shooter;
        if (weapon.rules.limboLaunch) {
            const shooterElevation = hasPosition(effectiveShooter)
                ? effectiveShooter.position.tileElevation + effectiveShooter.tile.z
                : (effectiveShooter as TileCoord).z;
            const targetElevation = hasPosition(target)
                ? target.position.tileElevation + target.tile.z
                : (target as TileCoord).z;
            if (Math.abs(shooterElevation - targetElevation) > 2) {
                return false;
            }
        }
        const { minRange, range } = this.computeWeaponRangeVsTarget(effectiveShooter, target, weapon, gameRules);
        // One deck lookup per cell per call. This runs for every candidate
        // techno in AttackTrait.scanForTarget's loop, for every armed unit, on
        // every scan tick, and getBridgeOnTile walks the cell's object list.
        const targetTile = this.tileOf(target);
        const targetCellDeck = targetTile
            ? deckElevationOnTile(this.tileOccupation, targetTile)
            : undefined;
        // Retail measures the distance against the DECK-adjusted target, but keeps
        // the range term (the SubjectToElevation bonus above) on the unrewritten
        // heights - `v7` versus `GroundHeight` in CheckTargetLOS 0x6F7220.
        const measuredTargetDeck = hasPosition(target) && target.zone === ZoneType.Air
            ? undefined
            : targetCellDeck;
        const measuredTarget = this.deckAdjustedTarget(target, measuredTargetDeck);
        const inRange = weapon.rules.cellRangefinding
            ? this.isInTileRange(effectiveShooter, target, minRange, range)
            : shooter.isUnit() && shooter.rules.movementZone === MovementZone.Fly
                ? this.isInRange2(effectiveShooter, measuredTarget, minRange, range)
                : this.isInRange3(effectiveShooter, measuredTarget, minRange, range);
        return inRange && this.passesBridgeGate(effectiveShooter, target, weapon, targetTile, targetCellDeck, measuredTargetDeck);
    }
    /**
     * Retail TechnoClass::CheckTargetLOS 0x6F7220 rewrites the target's Z before
     * it measures anything: a target that IsOnFloor() in a cell flagged with a
     * bridge (0x100) is measured at GetGroundHeight() + BridgeHeight, its own Z
     * discarded. There is no OnBridge term in that guard, so a target standing
     * UNDER the bridge is lifted onto the deck as well - which, with the gate
     * below, is why two units under one bridge cannot shoot each other in retail.
     * For a target already on the deck the rewrite is a no-op, because our engine
     * folds the bridge's tileElevation into the unit's own (Game.ts:401).
     */
    private deckAdjustedTarget(target: RangeTarget, deckElevation: number | undefined): RangeTarget {
        if (deckElevation === undefined) {
            return target;
        }
        const worldPosition = this.getWorldPosition3D(target);
        return new WorldVector(worldPosition.x, Coords.tileHeightToWorld(deckElevation), worldPosition.z);
    }
    /**
     * The two bridge gates of CheckTargetLOS 0x6F7220, which are keyed on
     * DIFFERENT cells. The non-arcing one keys on the SHOOTER's cell: a shooter
     * standing in a bridge cell below the deck reaches nothing whose measured Z
     * is at or above that deck, which is what makes a unit regain its shot by
     * stepping off the bridge cell. The arcing one keys on the TARGET's cell: a
     * shell may not be lobbed onto a deck more than 3 levels above the shooter.
     * Swapping the two cells produces plausible-looking but wrong behaviour.
     */
    private passesBridgeGate(shooter: RangeTarget, target: RangeTarget, weapon: Weapon, targetTile: Tile | undefined, targetCellDeck: number | undefined, measuredTargetDeck: number | undefined): boolean {
        const shooterTile = this.tileOf(shooter);
        if (!shooterTile || !targetTile) {
            return true;
        }
        const targetElevation = measuredTargetDeck ?? this.ownElevation(target, targetTile, targetCellDeck);
        const shooterDeck = deckElevationOnTile(this.tileOccupation, shooterTile);
        const shooterElevation = this.ownElevation(shooter, shooterTile, shooterDeck);
        if (weapon.projectileRules.arcing) {
            return targetCellDeck === undefined ||
                targetElevation - shooterElevation < MAX_ARCING_LEVELS_ONTO_BRIDGE;
        }
        return shooterDeck === undefined ||
            !isBelowDeck(shooterElevation, shooterDeck) ||
            isBelowDeck(targetElevation, shooterDeck);
    }
    /**
     * The object's own Z in tile elevation levels. A unit carries the deck in
     * its own tileElevation already (Game.ts:401); a bare cell carries only the
     * ground, so it is lifted onto the deck of `deckElevation` when the caller
     * placed it there. A cell that claims the deck of a cell that has none is
     * left on the ground - there is no other height to give it.
     */
    private ownElevation(obj: RangeTarget, tile: Tile, deckElevation: number | undefined): number {
        if (hasPosition(obj)) {
            return tile.z + obj.position.tileElevation;
        }
        const coord = obj as TileCoord;
        return coord.onBridge ? deckElevation ?? coord.z : coord.z;
    }
    /**
     * The one cell a range target is asked about for the bridge rules. A bare
     * world position and a multi-cell tile list have no single cell, and neither
     * shape ever reaches the bridge gates in play (they are the projectile and
     * cell-rangefinding paths), so they are answered as "no cell".
     */
    private tileOf(obj: RangeTarget): Tile | undefined {
        if (hasPosition(obj)) {
            return obj.tile;
        }
        if (hasAddScalar(obj) || Array.isArray(obj)) {
            return undefined;
        }
        return obj as Tile;
    }
    computeWeaponRangeVsTarget(shooter: RangeTarget, target: RangeTarget, weapon: Weapon, gameRules: GameRules): {
        minRange: number;
        range: number;
    } {
        let rangeBonus = 0;
        if (!weapon.projectileRules.arcing &&
            !weapon.projectileRules.vertical &&
            !weapon.warhead.rules.ivanBomb) {
            // Distances are measured centre to centre, but a building's centre is
            // half a foundation away from the cell the shot actually crosses to.
            // The allowance belongs to the building, not to its side of the shot:
            // granting it only to a building TARGET let an attacker stand where it
            // could hit a 3x3-or-larger garrison while the garrison's own weapon
            // measured short, which inverted the retail weapon ranges (an
            // OccupyWeapon is deliberately longer than the occupant's primary:
            // UCPsychicJab 6 vs PsychicJab 4.5, UCM1Carbine 6 vs M1Carbine 4).
            rangeBonus += this.foundationAllowance(shooter) + this.foundationAllowance(target);
        }
        if (weapon.projectileRules.subjectToElevation &&
            !(weapon.projectileRules.arcing && !hasPosition(target))) {
            const shooterElevation = hasPosition(shooter)
                ? shooter.tile.z + shooter.position.tileElevation
                : (shooter as TileCoord).z;
            const targetElevation = hasPosition(target)
                ? target.tile.z + target.position.tileElevation
                : (target as TileCoord).z;
            if (targetElevation < shooterElevation) {
                rangeBonus += gameRules.elevationModel.getBonus(shooterElevation, targetElevation);
            }
        }
        if (weapon.projectileRules.isAntiAir &&
            hasPosition(shooter) && shooter.isTechno() &&
            hasPosition(target) && target.isUnit() &&
            target.zone === ZoneType.Air) {
            rangeBonus += weaponShooter(shooter).rules.airRangeBonus;
        }
        return {
            minRange: weapon.minRange,
            range: weapon.range + rangeBonus
        };
    }
    private foundationAllowance(obj: RangeTarget): number {
        if (!hasPosition(obj) || !obj.isBuilding()) {
            return 0;
        }
        const foundation = obj.getFoundation();
        return foundation.width > 1 && foundation.height > 1
            ? Math.ceil(Math.min(foundation.width, foundation.height) / 2)
            : 0;
    }
    isInRange(source: RangeTarget, target: RangeTarget, minRange: number, maxRange: number, useTileRange = false): boolean {
        if (useTileRange) {
            return this.isInTileRange(source, target, minRange, maxRange);
        }
        else if (hasPosition(source) && source.isUnit() &&
            source.rules.movementZone === MovementZone.Fly) {
            return this.isInRange2(source, target, minRange, maxRange);
        }
        else {
            return this.isInRange3(source, target, minRange, maxRange);
        }
    }
    public isInRange3(source: RangeTarget, target: RangeTarget, minRange: number, maxRange: number): boolean {
        const distance = this.distance3(source, target) / Coords.LEPTONS_PER_TILE;
        return MathUtil.isBetween(distance, minRange, maxRange);
    }
    public isInRange2(source: RangeTarget, target: RangeTarget, minRange: number, maxRange: number): boolean {
        const distance = this.distance2(source, target) / Coords.LEPTONS_PER_TILE;
        return MathUtil.isBetween(distance, minRange, maxRange);
    }
    public distance3(source: RangeTarget, target: RangeTarget): number {
        const sourcePos = this.getWorldPosition3D(source);
        const targetPos = this.getWorldPosition3D(target);
        return sourcePos.distanceTo(targetPos);
    }
    public distance2(source: RangeTarget, target: RangeTarget): number {
        const sourcePos = this.getWorldPosition2D(source);
        const targetPos = this.getWorldPosition2D(target);
        return sourcePos.distanceTo(targetPos);
    }
    private getWorldPosition3D(obj: RangeTarget): Vector3 {
        if (hasPosition(obj)) {
            return obj.position.worldPosition;
        }
        else if (hasAddScalar(obj)) {
            return obj as Vector3;
        }
        else {
            const tile = obj as TileCoord;
            return Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
        }
    }
    private getWorldPosition2D(obj: RangeTarget): Vector2 {
        if (hasPosition(obj)) {
            const worldPos = obj.position.worldPosition;
            return new Vector2(worldPos.x, worldPos.z);
        }
        else if (hasAddScalar(obj)) {
            const vec = obj as Vector3Like;
            return new Vector2(vec.x, vec.z);
        }
        else {
            const tile = obj as TileCoord;
            return new Vector2(tile.rx + 0.5, tile.ry + 0.5)
                .multiplyScalar(Coords.LEPTONS_PER_TILE);
        }
    }
    public isInTileRange(source: RangeTarget, target: RangeTarget, minRange: number, maxRange: number): boolean {
        const distance = this.tileDistance(source, target);
        return MathUtil.isBetween(distance, minRange, maxRange);
    }
    public tileDistance(source: RangeTarget, target: RangeTarget): number {
        const sourceTiles = this.getTiles(source);
        const targetTiles = this.getTiles(target);
        const sourceVec = new Vector2();
        const targetVec = new Vector2();
        let minDistance = Number.POSITIVE_INFINITY;
        for (const sourceTile of sourceTiles) {
            for (const targetTile of targetTiles) {
                sourceVec.set(sourceTile.rx, sourceTile.ry);
                targetVec.set(targetTile.rx, targetTile.ry);
                const distance = sourceVec.distanceTo(targetVec);
                if (distance <= minDistance) {
                    minDistance = distance;
                }
            }
        }
        return minDistance;
    }
    private getTiles(obj: RangeTarget): Tile[] {
        if (hasPosition(obj)) {
            return this.tileOccupation.calculateTilesForGameObject(obj.tile, obj);
        }
        else if (Array.isArray(obj)) {
            return obj;
        }
        else {
            return [obj as Tile];
        }
    }
}
