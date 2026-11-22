import { LandType, getLandType } from '@/game/type/LandType';
import { EventDispatcher } from '@/util/event';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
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
        if (tile.landType === LandType.Rock)
            return LandType.Rock;
        const baseLandType = getLandType(tile.terrainType);
        for (const obj of this.tileOccupation[tile.rx]?.[tile.ry] ?? []) {
            if ((obj.isOverlay() || obj.isBuilding()) && obj.rules.wall) {
                return LandType.Wall;
            }
            if (obj.isOverlay() && obj.isTiberium()) {
                return LandType.Tiberium;
            }
            // A LOW bridge replaces the land of its cell ([LOBRDG01..] Land=Road,
            // NoUseTileLandType=true): the cell itself is road, one layer, as in
            // retail. A high bridge keeps the land under it (NoUseTileLandType=no)
            // and adds its deck as a second layer, see computeOnBridgeLandType.
            // ceiling: keyed on isHighBridge(), not on the NoUseTileLandType key
            // itself. OverlayRules reads that key with `!!getString`, so "false"
            // parses as true, and ObjectArt picks the overlay palette from it:
            // fixing the parse recolours the 10 overlays that set it false. The
            // upgrade is `getBool("NoUseTileLandType", true)` there, with a render
            // check, then `obj.rules.noUseTileLandType` here.
            if (obj.isOverlay() &&
                obj.rules.land !== LandType.Clear &&
                !obj.isHighBridge() &&
                !obj.isBridgePlaceholder()) {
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
