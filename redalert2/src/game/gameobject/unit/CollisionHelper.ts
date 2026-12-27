import { TerrainType } from '@/engine/type/TerrainType';
import { LandType } from '@/game/type/LandType';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { deckBridgeOnTile, hasDeck } from '@/game/map/bridgeLevel';
import { isWallObject } from '@/game/map/TileOccupation';
interface TileOccupation {
    getObjectsOnTile(tile: any): any[];
    getBridgeOnTile(tile: any): any;
    getBridgeOverlayOnTile(tile: any): any;
}
interface CollisionOptions {
    walls?: boolean;
    units?: (owner: any) => boolean;
    shore?: boolean;
    ground?: boolean;
    cliffs?: boolean;
}
interface CollisionResult {
    type: CollisionType;
    target?: any;
}
export class CollisionHelper {
    private tileOccupation: TileOccupation;
    constructor(tileOccupation: TileOccupation) {
        this.tileOccupation = tileOccupation;
    }
    checkCollisions(source: any, target: any, options: CollisionOptions): CollisionResult {
        const sourceTile = source.tile;
        let bridge: any, unit: any, wall: any;
        for (const obj of this.tileOccupation.getObjectsOnTile(sourceTile)) {
            if (obj.isOverlay() && obj.isBridge())
                bridge = obj;
            if (options.walls && isWallObject(obj))
                wall = obj;
            if (obj.isTechno() && !obj.isDestroyed)
                unit = obj;
        }
        if (options.walls) {
            if (source.tileElevation <= 2 && wall) {
                return { type: CollisionType.Wall, target: wall };
            }
            if (options.units &&
                unit?.tile === sourceTile &&
                (!unit.isUnit() || unit.zone === ZoneType.Ground) &&
                source.tileElevation <= 1.1 &&
                options.units(unit.owner)) {
                return { type: CollisionType.Wall, target: unit };
            }
        }
        // A low bridge makes its cell road (TileOccupation.computeTileLandType),
        // so a Level=yes projectile meets it here, as shore, like retail's
        // LandType test does.
        if (options.shore && sourceTile.landType !== LandType.Water) {
            return { type: CollisionType.Shore };
        }
        if (options.ground && source.tileElevation < 0) {
            return { type: CollisionType.Ground };
        }
        const sourceHeight = source.tileElevation + sourceTile.z;
        const targetHeight = target.tileElevation + target.tile.z;
        // Retail BulletClass::Update 0x4666E0 tests the cell the bullet left as
        // well as the one it entered (`oldCell->Flags & 0x100 || newCell->Flags
        // & 0x100`) and stops the crossing in either direction. A deck is any
        // bridge standing above its cell: BridgeHeight = 416 leptons =
        // BridgeLevels(4) * LevelHeight(104), our overlay's tileElevation of 4.
        const deckBridge = hasDeck(bridge)
            ? bridge
            : deckBridgeOnTile(this.tileOccupation, target.tile);
        if (deckBridge) {
            // `BridgeHeight + Cell::GetGroundHeight(v161)` off the NEW coord
            // (gamemd.exe.c:82610) - the ground under the cell the bullet
            // entered, even when the bridge flag came from the cell it left.
            // The two differ wherever a bridge cell sits beside a ramp.
            const bridgeHeight = sourceTile.z + deckBridge.tileElevation;
            // Retail compares strictly on both sides (`v162 > v61 && v165 <
            // v61` and its mirror, gamemd.exe.c:82611-82622) - symmetric, with
            // no slack under the deck. Our elevations are quantised to levels,
            // so a step that lands exactly ON the deck plane is common where a
            // lepton z never is, and counts as a crossing rather than sailing
            // on through; a step that ends one level short of the deck does
            // NOT, which is the one behaviour this differs in from the
            // pre-task code (it carried a non-retail `bridgeHeight - 1` on the
            // upward side only).
            if ((targetHeight > bridgeHeight && sourceHeight <= bridgeHeight) ||
                (targetHeight < bridgeHeight && sourceHeight >= bridgeHeight)) {
                return targetHeight < bridgeHeight
                    ? { type: CollisionType.UnderBridge, target: deckBridge }
                    : { type: CollisionType.OnBridge, target: deckBridge };
            }
        }
        if (options.cliffs) {
            const heightDiff = sourceTile.z - target.tile.z;
            if (source.tileElevation < 0 && heightDiff >= 4) {
                return { type: CollisionType.Cliff };
            }
        }
        return { type: CollisionType.None };
    }
    computeDetonationZone(tile: any, height: number, collisionType: CollisionType): ZoneType {
        const bridge = this.tileOccupation.getBridgeOverlayOnTile(tile);
        if (collisionType === CollisionType.None && height > 1.5 + (bridge?.tileElevation ?? 0)) {
            return ZoneType.Air;
        }
        if ((bridge && height > 1.5) ||
            tile.terrainType !== TerrainType.Water ||
            bridge?.isLowBridge()) {
            return ZoneType.Ground;
        }
        return ZoneType.Water;
    }
}
