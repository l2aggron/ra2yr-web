import { MovePositionHelper } from '@/game/gameobject/unit/MovePositionHelper';
import { RandomTileFinder } from '@/game/map/tileFinder/RandomTileFinder';
import { fleeFacing8 } from '@/game/gameobject/unit/crush';
/** Retail's adjacency table 0x89F688 as (rx, ry): N, NE, E, SE, S, SW, W, NW. */
export const ADJACENT_CELLS: readonly [number, number][] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
interface Game {
    map: {
        tiles: {
            getByMapCoords(rx: number, ry: number): any;
        };
        mapBounds: any;
        tileOccupation: {
            getBridgeOnTile(tile: any): any;
        };
        terrain: {
            findObstacles(params: {
                tile: any;
                onBridge: any;
            }, unit: any): any[];
            getPassableSpeed(tile: any, speedType: any, isInfantry: boolean, onBridge: boolean): number;
        };
    };
}
interface Unit {
    tile: any;
    onBridge?: boolean;
}
interface FleeingUnit {
    isInfantry(): boolean;
    rules: { speedType: any };
    position: {
        worldPosition: {
            x: number;
            z: number;
        };
    };
}
interface MovePosition {
    tile: any;
    onBridge?: any;
}
interface FindFreeMovePositionOptions {
    ignoredBlockers?: any[];
    excludedTiles?: any[];
}
export class ScatterPositionHelper {
    private game: Game;
    private movePositionHelper: MovePositionHelper;
    constructor(game: Game) {
        this.game = game;
        this.movePositionHelper = new MovePositionHelper(game.map as any);
    }
    findPositions(units: Unit[], options: FindFreeMovePositionOptions = {}): Map<Unit, MovePosition> {
        const occupiedTiles = new Set();
        const positions = new Map();
        for (const unit of units) {
            const position = this.findFreeMovePosition(unit, occupiedTiles, options);
            if (position) {
                positions.set(unit, position);
                occupiedTiles.add(position.tile);
            }
        }
        return positions;
    }
    findFreeMovePosition(unit: Unit, occupiedTiles: Set<any>, { ignoredBlockers, excludedTiles }: FindFreeMovePositionOptions = {}): MovePosition | undefined {
        const map = this.game.map;
        const unitBridge = unit.onBridge ? map.tileOccupation.getBridgeOnTile(unit.tile) : undefined;
        const tileFinder = new RandomTileFinder(map.tiles, map.mapBounds, unit.tile, 1, this.game as any, (tile) => !!this.eligiblePosition(unit, unitBridge, tile, { excludedTiles }));
        let found: MovePosition | undefined;
        while (true) {
            const tile = tileFinder.getNextTile();
            if (!tile)
                break;
            found = this.eligiblePosition(unit, unitBridge, tile, { excludedTiles });
            if (found && this.isFree(unit, found, occupiedTiles, ignoredBlockers))
                break;
        }
        return found;
    }
    /**
     * Retail InfantryClass::Scatter 0x51D0D0 (vehicles: UnitClass::Scatter
     * 0x743A50) given a coordinate
     * (asm:506282-506636): one `Random::Range(0, 4)` draw, then the eight
     * neighbours of the infantryman's cell, clockwise through the adjacency
     * table 0x89F688 from `fleeFacing8` (the octant away from `awayFrom`, plus
     * the roll, minus 2). The own cell is not tried. The first neighbour
     * inside the map that the infantryman can enter is the one it runs to.
     * The table, as sub_49F2F0 fills it (cell X in the low word, Y in the
     * high word): N (0,-1), NE (1,-1), E (1,0), SE (1,1), S (0,1), SW (-1,1),
     * W (-1,0), NW (-1,-1). Retail cell X and Y are this engine's rx and ry
     * (Terrain.ts reads element 2, (+1,0), as the cell east of a bib).
     * ceiling: retail takes a cell only IF Terrain::ClimbCheck accepts it and
     * its flag 0x100 (CellClass+0x140) is clear, and otherwise keeps the first
     * enterable cell as a fallback for when none passes; neither test is
     * read here, so the first enterable cell wins and the fallback tier never
     * runs. Reading ClimbCheck adds both at this place.
     */
    findFleePosition(unit: Unit & FleeingUnit, awayFrom: { x: number; y: number }, rng: { generateRandomInt(min: number, max: number): number }, options: FindFreeMovePositionOptions = {}): MovePosition | undefined {
        // UnitClass::Scatter draws 0-2 and subtracts 1 (asm:1436714-1436724), so its
        // roll is one step further in fleeFacing8's infantry scale.
        const roll = unit.isInfantry() ? rng.generateRandomInt(0, 4) : rng.generateRandomInt(0, 2) + 1;
        const world = unit.position.worldPosition;
        const start = fleeFacing8({ x: world.x, y: world.z }, awayFrom, roll);
        const map = this.game.map;
        const unitBridge = unit.onBridge ? map.tileOccupation.getBridgeOnTile(unit.tile) : undefined;
        for (let step = 0; step < ADJACENT_CELLS.length; step++) {
            const [dx, dy] = ADJACENT_CELLS[(start + step) & 7];
            const tile = map.tiles.getByMapCoords(unit.tile.rx + dx, unit.tile.ry + dy);
            if (!tile || !map.mapBounds.isWithinBounds(tile))
                continue;
            const position = this.eligiblePosition(unit, unitBridge, tile, options);
            if (position && map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), !!position.onBridge) > 0 &&
                this.isFree(unit, position, new Set(), undefined))
                return position;
        }
        return undefined;
    }
    /**
     * Whether a scatter may end on `tile` from the unit's own level: on the
     * bridge deck there when the deck is level with the unit, otherwise on
     * the ground when that is within one height level. Returns the position
     * with the level it chose.
     */
    private eligiblePosition(unit: Unit, unitBridge: any, tile: any, { excludedTiles }: FindFreeMovePositionOptions): MovePosition | undefined {
        if (excludedTiles?.includes(tile))
            return undefined;
        const bridge = this.game.map.tileOccupation.getBridgeOnTile(tile);
        if (bridge && this.movePositionHelper.isEligibleTile(tile as any, bridge, unitBridge, unit.tile))
            return { tile, onBridge: bridge };
        if (this.movePositionHelper.isEligibleTile(tile as any, undefined, unitBridge, unit.tile))
            return { tile, onBridge: undefined };
        return undefined;
    }
    /** No other scatter took the tile, and nothing but `ignoredBlockers` stands on it. */
    private isFree(unit: Unit, position: MovePosition, occupiedTiles: Set<any>, ignoredBlockers: any[] | undefined): boolean {
        if (occupiedTiles.has(position.tile))
            return false;
        let obstacles = this.game.map.terrain.findObstacles({ tile: position.tile, onBridge: position.onBridge }, unit);
        if (ignoredBlockers?.length) {
            obstacles = obstacles.filter(obs => !ignoredBlockers.includes(obs.obj));
        }
        return !obstacles.length;
    }
}
