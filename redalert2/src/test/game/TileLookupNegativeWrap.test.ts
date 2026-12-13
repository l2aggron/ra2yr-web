import { describe, expect, test } from 'bun:test';
import { TerrainType } from '@/engine/type/TerrainType';
import { TileCollection, TileDirection } from '@/game/map/TileCollection';

// Task tile-lookup-negative-wrap: retail MapClass::GetCellAt 0x5657A0 indexes
// x + (y << 9) as unsigned and hands out a dummy cell when the index is out of
// range, so a negative coordinate never reaches a real map cell. Our dummy is
// undefined; the flat index x + y*width must not wrap (-1, y) onto the tile
// (width - 1, y - 1) at the opposite map edge.

const SIZE = 20;

/**
 * A full SIZE x SIZE map built through the real constructor. The display
 * coordinates follow the game's diamond layout (dx = rx - ry + SIZE,
 * dy = rx + ry), so the tile (rx = SIZE-1, ry = 0) sits on the last display
 * column and a negative dx can wrap onto it.
 */
function makeCollection(): TileCollection {
    const tileData = [];
    for (let ry = 0; ry < SIZE; ry++) {
        for (let rx = 0; rx < SIZE; rx++) {
            tileData.push({ rx, ry, dx: rx - ry + SIZE, dy: rx + ry, z: 0, tileNum: 0, subTile: 0 });
        }
    }
    const tileSets = {
        getTileImage: () => ({
            terrainType: TerrainType.Clear,
            rampType: 0,
            height: 0,
            radarLeft: { clone: () => ({ multiplyScalar: () => undefined }) },
        }),
        isCliffTile: () => false,
        isHighBridgeBoundaryTile: () => false,
    };
    return new TileCollection(tileData, tileSets, { cliffBackImpassability: 0 }, () => 0);
}

describe('TileCollection lookups never wrap a negative coordinate', () => {
    const tiles = makeCollection();
    const { width } = tiles.getMapSize();
    const display = tiles.getDisplaySize();

    test('fixture: the wrap partners of the probed negative coordinates are real tiles', () => {
        expect(width).toBe(SIZE);
        expect(tiles.getByMapCoords(width - 1, 3)?.rx).toBe(width - 1);
        expect(tiles.getByDisplayCoords(display.width - 1, SIZE - 1)?.dx).toBe(display.width - 1);
    });

    test('AC-1: getByMapCoords with x < 0 returns undefined', () => {
        // Old code: -1 + 4*20 = 79 -> the tile (19, 3).
        expect(tiles.getByMapCoords(-1, 4)).toBeUndefined();
        expect(tiles.getByMapCoords(-2, 10)).toBeUndefined();
    });

    test('AC-2: getByMapCoords with y < 0 returns undefined', () => {
        expect(tiles.getByMapCoords(3, -1)).toBeUndefined();
        expect(tiles.getByMapCoords(0, -2)).toBeUndefined();
        expect(tiles.getByMapCoords(-1, -1)).toBeUndefined();
    });

    test('AC-3: every tile getByMapCoords returns has rx === x and ry === y', () => {
        const mismatches: string[] = [];
        let found = 0;
        for (let y = -2; y <= SIZE + 1; y++) {
            for (let x = -2; x <= SIZE + 1; x++) {
                const tile = tiles.getByMapCoords(x, y);
                if (!tile) continue;
                found++;
                if (tile.rx !== x || tile.ry !== y) {
                    mismatches.push(`(${x},${y}) -> (${tile.rx},${tile.ry})`);
                }
            }
        }
        expect(mismatches).toEqual([]);
        expect(found).toBe(SIZE * SIZE);
    });

    test('AC-4: getByDisplayCoords rejects negatives and every returned tile has dx === x and dy === y', () => {
        const mismatches: string[] = [];
        let found = 0;
        for (let y = -2; y <= display.height + 1; y++) {
            for (let x = -2; x <= display.width + 1; x++) {
                const tile = tiles.getByDisplayCoords(x, y);
                if (!tile) continue;
                found++;
                if (x < 0 || y < 0 || tile.dx !== x || tile.dy !== y) {
                    mismatches.push(`(${x},${y}) -> (${tile.dx},${tile.dy})`);
                }
            }
        }
        expect(mismatches).toEqual([]);
        expect(found).toBe(SIZE * SIZE);
    });

    test('AC-5: the neighbours of a tile with rx = 0 never include a tile with rx = width - 1', () => {
        const edge = tiles.getByMapCoords(0, 5)!;
        expect(edge.rx).toBe(0);
        const all = tiles.getAllNeighbourTiles(edge);
        expect(all.filter((t) => t.rx === width - 1).map((t) => t.id)).toEqual([]);
        // (0,5) has five on-map neighbours: (1,6), (1,4), (0,6), (1,5), (0,4).
        expect(all.length).toBe(5);
        const directions = [
            TileDirection.Top, TileDirection.TopLeft, TileDirection.TopRight, TileDirection.Left,
            TileDirection.Right, TileDirection.BottomLeft, TileDirection.Bottom, TileDirection.BottomRight,
        ];
        const wrapped = directions
            .map((d) => [d, tiles.getNeighbourTile(edge, d)] as const)
            .filter(([, t]) => t !== undefined && t.rx === width - 1)
            .map(([d, t]) => `${TileDirection[d]} -> ${t!.id}`);
        expect(wrapped).toEqual([]);
    });
});
