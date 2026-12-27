import { LandType, getLandType } from '@/game/type/LandType';
import { EventDispatcher } from '@/util/event';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
export function isWallObject(obj: any): boolean {
    return !!obj.rules?.wall && (obj.isOverlay() || obj.isBuilding());
}
export enum LayerType {
    All = 0,
    Ground = 1,
    Air = 2
}
export class TileOccupation {
    private tiles: any;
    private tileOccupation: Set<any>[][];
    private emptyTiles: Set<any>;
    private _onChange: EventDispatcher<TileOccupation>;
    get onChange() {
        return this._onChange.asEvent();
    }
    constructor(tiles: any) {
        this.tiles = tiles;
        this.tileOccupation = [];
        this.emptyTiles = new Set();
        this._onChange = new EventDispatcher();
        let occupation = this.tileOccupation;
        for (const tile of tiles.getAll()) {
            occupation[tile.rx] = occupation[tile.rx] || [];
            occupation[tile.rx][tile.ry] = new Set();
            this.emptyTiles.add(tile);
        }
    }
    occupyTileRange(pos: any, obj: any) {
        const tiles = this.calculateTilesForGameObject(pos, obj);
        tiles.forEach(tile => this.occupyTile(tile, obj));
        this._onChange.dispatch(this, {
            tiles,
            object: obj,
            type: 'added'
        });
    }
    unoccupyTileRange(pos: any, obj: any) {
        const tiles = this.calculateTilesForGameObject(pos, obj);
        tiles.forEach(tile => this.unoccupyTile(tile, obj));
        this._onChange.dispatch(this, {
            tiles,
            object: obj,
            type: 'removed'
        });
    }
    occupySingleTile(tile: any, obj: any) {
        this.occupyTile(tile, obj);
        this._onChange.dispatch(this, {
            tiles: [tile],
            object: obj,
            type: 'added'
        });
    }
    unoccupySingleTile(tile: any, obj: any) {
        this.unoccupyTile(tile, obj);
        this._onChange.dispatch(this, {
            tiles: [tile],
            object: obj,
            type: 'removed'
        });
    }
    calculateTilesForGameObject(pos: any, obj: any) {
        return this.tiles.getInRectangle(pos, obj.getFoundation());
    }
    occupyTile(tile: any, obj: any) {
        const occupation = this.tileOccupation[tile.rx]?.[tile.ry];
        if (occupation) {
            occupation.add(obj);
            this.emptyTiles.delete(tile);
            tile.landType = this.computeTileLandType(tile);
            tile.onBridgeLandType = this.computeOnBridgeLandType(tile);
        }
    }
    unoccupyTile(tile: any, obj: any) {
        const occupation = this.tileOccupation[tile.rx]?.[tile.ry];
        if (occupation) {
            occupation.delete(obj);
            if (!occupation.size) {
                this.emptyTiles.add(tile);
            }
            tile.landType = this.computeTileLandType(tile);
            tile.onBridgeLandType = this.computeOnBridgeLandType(tile);
        }
    }
    isTileOccupiedBy(tile: any, obj: any): boolean {
        return !!this.tileOccupation[tile.rx]?.[tile.ry]?.has(obj);
    }
    computeTileLandType(tile: any): LandType {
        const baseLandType = getLandType(tile.terrainType, tile.belowCliff);
        for (const obj of this.tileOccupation[tile.rx]?.[tile.ry] ?? []) {
            if (isWallObject(obj)) {
                return tile.belowCliff ? LandType.Rock : LandType.Wall;
            }
            if (!obj.isOverlay()) continue;
            if (obj.isTiberium()) {
                return tile.belowCliff ? LandType.Rock : LandType.Tiberium;
            }
            // A raised deck leaves the ground alone. Even Clear takes the
            // overlay path below a cliff (RecalcAttributes, c:100135-100191).
            if (obj.rules.noUseTileLandType !== false) {
                if (tile.belowCliff) return LandType.Rock;
                // ceiling: preserve the port's Clear default on ordinary ground
                // until Clear replacement is audited outside the cliff rule.
                if (obj.rules.land !== LandType.Clear || baseLandType === LandType.Rock)
                    return obj.rules.land;
            }
        }
        return baseLandType;
    }
    /**
     * The land of the bridge layer, defined only where a RAISED deck stands
     * over the cell. Retail has a second layer only there: the OnBridge mark is
     * set on a 4-level drop into a cell carrying the bridge flag 0x100
     * (DriveLocomotionClass_ProcessCollision_0x4B0F20.c:455-463) and the second
     * occupation byte is read only at Level + 4 (CellClass_IsClearToMove_0x4834A0.c).
     * A low bridge is the cell's own ground (computeTileLandType).
     */
    computeOnBridgeLandType(tile: any): LandType | undefined {
        return this.getBridgeOnTile(tile) ? LandType.Road : undefined;
    }
    getTileZone(tile: any, useBaseLandType: boolean = false): ZoneType {
        return getZoneType(useBaseLandType ? tile.landType : (tile.onBridgeLandType ?? tile.landType));
    }
    /**
     * The bridge an object on this cell can stand ON, as a layer apart from the
     * ground: a high bridge's deck. A low bridge lies on the ground and is the
     * ground (computeTileLandType), so it is not returned here; every caller
     * that decides `onBridge`, a path layer or a deck height reads this one
     * definition. Code that needs the overlay itself, low or high (to damage,
     * repair or pick it), asks getBridgeOverlayOnTile.
     */
    getBridgeOnTile(tile: any) {
        const bridge = this.getBridgeOverlayOnTile(tile);
        return bridge?.isHighBridge() ? bridge : undefined;
    }
    /** The bridge overlay lying on this cell, low or high. */
    getBridgeOverlayOnTile(tile: any) {
        for (const obj of this.tileOccupation[tile.rx]?.[tile.ry] ?? []) {
            if (obj.isOverlay() && obj.isBridge()) {
                return obj;
            }
        }
    }
    getObjectsOnTile(tile: any): any[] {
        return [...(this.tileOccupation[tile.rx]?.[tile.ry] ?? [])];
    }
    getGroundObjectsOnTile(tile: any): any[] {
        const objects: any[] = [];
        for (const obj of this.tileOccupation[tile.rx]?.[tile.ry] ?? []) {
            if (!(obj.isTechno() && !obj.isBuilding() && obj.zone === ZoneType.Air)) {
                objects.push(obj);
            }
        }
        return objects;
    }
    getAirObjectsOnTile(tile: any): any[] {
        const objects: any[] = [];
        for (const obj of this.tileOccupation[tile.rx]?.[tile.ry] ?? []) {
            if (obj.isUnit() && obj.zone === ZoneType.Air) {
                objects.push(obj);
            }
        }
        return objects;
    }
    getObjectsOnTileByLayer(tile: any, layer: LayerType): any[] {
        switch (layer) {
            case LayerType.Ground:
                return this.getGroundObjectsOnTile(tile);
            case LayerType.Air:
                return this.getAirObjectsOnTile(tile);
            case LayerType.All:
                return this.getObjectsOnTile(tile);
            default:
                throw new Error(`Unhandled layer type "${layer}"`);
        }
    }
    getEmptyTiles(): any[] {
        return [...this.emptyTiles];
    }
}
