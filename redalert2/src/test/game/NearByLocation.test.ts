import { expect, test } from 'bun:test';
import { nearByLocation } from '@/game/map/nearByLocation';
import { SpeedType } from '@/game/type/SpeedType';

function search() {
    const origin = { rx: 40, ry: 40, z: 0 };
    let draws = 0;
    const game: any = {
        currentTick: 0, generateRandom: () => ++draws,
        map: {
            tiles: {
                getMapSize: () => ({ width: 40, height: 40 }),
                getByMapCoords: (rx: number, ry: number) => ({ rx, ry, z: 0 }),
            },
            isWithinBounds: () => true,
            getGroundObjectsOnTile: (t: typeof origin) => t.rx === 40 && t.ry === 40 ? [{ isTechno: () => true }] : [],
            terrain: { getPassableSpeed: () => 1 },
        },
    };
    const pick = (tick = 0, zoneId?: number) => {
        game.currentTick = tick;
        const t = nearByLocation(game, origin, SpeedType.Track, zoneId, 1, 1, null);
        return t && [t.rx - 40, t.ry - 40];
    };
    return { pick, map: game.map, draws: () => draws };
}

test('1.7b AC-16 ring order', () => {
    const { pick } = search();
    expect(Array.from({ length: 8 }, (_, i) => pick(i))).toEqual([
        [-1,-1], [-1,1], [0,-1], [0,1], [1,-1], [1,1], [-1,0], [1,0],
    ]);
});
test('1.7b AC-16 prefer a visible cell beyond a cliff', () => {
    const { map, pick } = search();
    map.tiles.getByMapCoords = (rx: number, ry: number) => ({ rx, ry, z: rx === 40 && ry === 40 ? 2 : 0 });
    expect(pick()).toEqual([-1,1]);
});
test('1.7b AC-17 reject even one occupant', () => {
    expect(search().pick()).not.toEqual([0,0]);
});
test('1.7b AC-18 cap the fourth ring at 24', () => {
    const { map, pick } = search();
    map.terrain.getPassableSpeed = ({ rx, ry }: any) => Number(Math.max(Math.abs(rx-40), Math.abs(ry-40)) >= 4);
    expect(pick(49)).toEqual([-4,4]);
});
test('1.7b AC-17 restrict a Track search to the requested zone', () => {
    const { map, pick } = search();
    map.terrain.getIslandIdMap = () => ({ get: (t: any) => t.rx });
    expect(pick(0, 41)).toEqual([1,-1]);
});
test('1.7b AC-19 no random draw', () => {
    const { draws, pick } = search();
    pick();
    expect(draws()).toBe(0);
});
