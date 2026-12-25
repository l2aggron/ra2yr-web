import { expect, test } from 'bun:test';
import { MovementZone as Z } from '@/game/type/MovementZone';
import { LandType } from '@/game/type/LandType';
import { movementRegion, zoneAllows } from '@/game/map/movementRegion';

function grid(wall = false) {
    const tiles = Array.from({ length: 25 }, (_, i) => ({
        rx: i % 5, ry: Math.floor(i / 5), z: 0, landType: LandType.Clear,
    }));
    const map = {
        getTheaterType: () => 0,
        tiles: { getByMapCoords: (x: number, y: number) => x >= 0 && x < 5 ? tiles[y * 5 + x] : undefined },
        isWithinBounds: () => true,
        tileOccupation: {
            getBridgeOnTile: () => undefined,
            getGroundObjectsOnTile: (tile: typeof tiles[number]) => {
                if (tile === tiles[12]) return [{ isBuilding: () => true, isTerrain: () => false, isOverlay: () => false }];
                return wall && Math.max(Math.abs(tile.rx - 2), Math.abs(tile.ry - 2)) === 1
                    ? [{ isOverlay: () => true, isTerrain: () => false, rules: { wall: true } }] : [];
            },
        },
    };
    const rules = { getLandRules: () => ({ getSpeedModifier: () => 1 }) };
    return (zone: Z, height = 0) => {
        tiles[12].z = height;
        return movementRegion({ map, rules }, zone, tiles[0])(tiles[12], false);
    };
}

test('1.6d-3 AC-28 passable types in port enum order', () => {
    const types = [0, 1, 2, 3, 4, 5, 6, 7];
    expect(Array.from({ length: 12 }, (_, z) => types.filter(t => zoneAllows(z, t)).join('')))
        .toEqual(['034', '0134', '012345', '01', '012', '012', '0123456', '05', '0125', '0', '0126', '4']);
});
test('1.6d-3 AC-29 clear under a building', () => expect(grid()(Z.Normal)).toBe(true));
test('1.6d-3 AC-30 Destroyer crosses the ring', () => expect(grid(true)(Z.Destroyer)).toBe(true));
test('1.6d-3 AC-31 Normal stops at walls', () => expect(grid(true)(Z.Normal)).toBe(false));
test('1.6d-3 AC-32 one level joins, two do not', () => {
    expect(grid()(Z.Normal, 1)).toBe(true);
    expect(grid()(Z.Normal, 2)).toBe(false);
});
