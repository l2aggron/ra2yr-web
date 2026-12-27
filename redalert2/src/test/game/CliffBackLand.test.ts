import { expect, test } from 'bun:test';
import { TerrainType as T } from '@/engine/type/TerrainType';
import { LandType as L } from '@/game/type/LandType';
import { TileCollection } from '@/game/map/TileCollection';
import { TileOccupation } from '@/game/map/TileOccupation';
import { MapBounds } from '@/game/map/MapBounds';
import { Terrain } from '@/game/map/Terrain';
import { BridgeTrait } from '@/game/gameobject/trait/BridgeTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { SpeedType } from '@/game/type/SpeedType';

import { LosHelper } from '@/game/gameobject/unit/LosHelper';
import { CollisionHelper } from '@/game/gameobject/unit/CollisionHelper';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { WallTrait } from '@/game/gameobject/trait/WallTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { AnimTerrainEffect } from '@/game/gameobject/common/AnimTerrainEffect';
import { TiberiumTrait } from '@/game/gameobject/trait/TiberiumTrait';
import { TiberiumTreeTrait } from '@/game/gameobject/trait/TiberiumTreeTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';

function scene(z = 4, low = T.Clear, ramp = 0, key = 2, cliff = false) {
    const data = Array.from({ length: 49 }, (_, i) => {
        const rx = i % 7, ry = Math.floor(i / 7);
        const high = rx === 3 && ry === 3;
        return { rx, ry, dx: rx - ry + 7, dy: rx + ry, z: high ? z : 0, tileNum: +high, subTile: 0 };
    });
    const sets = {
        getTileImage: (n: number) => ({
            terrainType: n ? (cliff ? T.Cliff : T.Clear) : low,
            height: n && cliff ? 4 : 0, rampType: n ? 0 : ramp,
            radarLeft: { clone: () => ({ multiplyScalar: () => undefined }) },
        }),
        isCliffTile: (n: number) => !!n && cliff,
        isHighBridgeBoundaryTile: () => false,
    };
    const tiles = new TileCollection(data, sets, { cliffBackImpassability: key }, () => 0);
    const at = (x: number, y: number) => tiles.getByMapCoords(x, y)!;
    return { tiles, sets, low: at(3, 4), at, occupation: new TileOccupation(tiles) };
}

const rocks = ({ tiles }: ReturnType<typeof scene>) => tiles.getAll().filter(t => t.landType === L.Rock).map(t => t.id);
test('AC-1 exactly six low cells around a high clear tile', () => {
    expect(rocks(scene())).toEqual(['1_1', '2_2', '4_2', '4_3', '2_4', '3_4']);
});
test('AC-2 a three-level cliff does nothing', () => {
    expect(rocks(scene(3, T.Clear, 0, 2, true))).toEqual([]);
});
test('AC-3 ramps, non-cliff neighbours and gaps over four count', () => {
    for (const t of [T.Clear, T.Default, T.Shore, T.Water, 1, 2, 3, 4])
        expect(scene(5, t, 1).low.landType).toBe(L.Rock);
});
test('AC-4 only eligible terrain changes', () => {
    const types = [T.Pavement, T.Dirt, T.Rough, T.Railroad, T.Tunnel, T.Rock1, T.Rock2, T.Cliff];
    expect(types.map(t => scene(4, t, 0, 2, true).low.landType))
        .toEqual([L.Road, L.Road, L.Rough, L.Railroad, L.Cliff, L.Rock, L.Rock, L.Cliff]);
});
test('AC-5 only key two enables the rule', () => {
    for (const key of [0, 1, 3]) expect(rocks(scene(4, T.Clear, 0, key, true))).toEqual([]);
});

function overlay(land: L, building = false, noUseTileLandType = true) {
    return {
        rules: { land, wall: land === L.Wall, noUseTileLandType },
        isBuilding: () => building, isOverlay: () => !building, isTiberium: () => land === L.Tiberium,
        isBridge: () => land === L.Road, isHighBridge: () => false,
    };
}
test('AC-6 ore, low bridge, walls and Clear overlays turn Rock even on road', () => {
    for (const obj of [overlay(L.Tiberium), overlay(L.Road), overlay(L.Wall), overlay(L.Wall, true), overlay(L.Clear)]) {
        const { low, occupation } = scene(4, T.Pavement);
        occupation.occupySingleTile(low, obj);
        expect(low.landType).toBe(L.Rock);
    }
});
test('AC-6 own land replaces natural rock away from cliffs', () => {
    const { low, occupation } = scene(0, T.Rock1);
    occupation.occupySingleTile(low, overlay(L.Railroad));
    expect(low.landType).toBe(L.Railroad);
});
test('AC-7 removal restores the general rule on road and clear', () => {
    for (const type of [T.Pavement, T.Clear]) {
        const { low, occupation } = scene(4, type, 0, 2, true);
        const ore = overlay(L.Tiberium);
        occupation.occupySingleTile(low, ore);
        occupation.unoccupySingleTile(low, ore);
        expect(low.landType).toBe(type === T.Pavement ? L.Road : L.Rock);
    }
});

test('AC-7 ore changes movement regions on a road below a cliff', () => {
    const { tiles, occupation, low } = scene(4, T.Dirt);
    const terrain = new Terrain(tiles, 0, new MapBounds(), occupation as any, {} as any);
    const ore = { ...overlay(L.Tiberium), isTerrain: () => false };
    occupation.occupySingleTile(low, ore);
    occupation.unoccupySingleTile(low, ore);
    expect(terrain.movementRegionVersion).toBe(2);
});
test('AC-7 a broken bridge exposes the marked ground', () => {
    const { low } = scene(4, T.Water);
    const bridge = new BridgeTrait({ getPieceAtTile() {}, findDominoPieces: () => [] });
    const lands: L[] = [];
    bridge[NotifyDestroy.onDestroy]({ tile: low }, {
        map: { tileOccupation: { calculateTilesForGameObject: () => [low] }, getGroundObjectsOnTile: () => [] },
        rules: { getLandRules: (land: L) => lands.push(land) },
    }, undefined);
    expect(lands).toEqual([L.Rock]);
});

test('AC-8 census counts both directions and compares all Track pairs', async () => {
    const { compareLand } = await import('../../../../scripts/cliff-land-census');
    const inspect = (fixture: ReturnType<typeof scene>) => {
        const { tiles, sets, occupation, at, low } = fixture;
        const starts = [at(0, 0), low, at(6, 6)];
        const counts = compareLand(tiles, sets, occupation, 2, () =>
            starts.map(t => t.landType === L.Rock ? undefined : 1));
        return counts;
    };
    const added = inspect(scene());
    expect(added.toRock).toEqual({ nonCliff: 6 });
    expect(added.pairs).toEqual([
        { a: 0, b: 1, before: true, after: false },
        { a: 0, b: 2, before: true, after: true },
        { a: 1, b: 2, before: true, after: false },
    ]);
    expect(inspect(scene(3, T.Clear, 0, 2, true)).fromRock).toEqual({ gap: 6 });
    expect(inspect(scene(4, T.Clear, 1, 2, true)).toRock).toEqual({ ramp: 6 });
    expect(inspect(scene(4, T.Dirt, 0, 2, true)).fromRock).toEqual({ otherLand: 6 });
    const road = scene(4, T.Dirt);
    road.occupation.occupySingleTile(road.low, overlay(L.Tiberium));
    expect(inspect(road).toRock).toEqual({ ore: 1 });
    expect(road.low.landType).toBe(L.Rock);
    const rock = scene(0, T.Rock1);
    rock.occupation.occupySingleTile(rock.low, overlay(L.Railroad));
    expect(inspect(rock).fromRock).toEqual({ overlay: 1 });
});

test('AC-6 opted-out overlay keeps road, Clear still follows the cliff path', () => {
    const { low, occupation } = scene(4, T.Dirt);
    const obj = overlay(L.Railroad, false, false);
    occupation.occupySingleTile(low, obj);
    expect(low.landType).toBe(L.Road);
    occupation.unoccupySingleTile(low, obj);
    occupation.occupySingleTile(low, overlay(L.Clear));
    expect(low.landType).toBe(L.Rock);
});

test('AC-6 Clear crate invalidates a cached road below a cliff', () => {
    const { tiles, occupation, low } = scene(4, T.Dirt);
    const bounds = new MapBounds();
    bounds.isWithinBounds = () => true;
    const rules = { getLandRules: (l: L) => ({ getSpeedModifier: () => l === L.Road ? 1 : 0 }) };
    const terrain = new Terrain(tiles, 0, bounds, occupation as any, rules as any);
    const island = () => terrain.getIslandIdMap(SpeedType.Track, false, false).get(low, false);
    const no = () => false;
    const crate = { ...overlay(L.Clear), rules: { land: L.Clear, crate: true }, isTerrain: no, isAircraft: no,
        isInfantry: no, isVehicle: no, isSmudge: no, isTechno: no, isBridgePlaceholder: no };
    expect(island()).toBeDefined();
    occupation.occupySingleTile(low, crate);
    expect(island()).toBeUndefined();
    occupation.unoccupySingleTile(low, crate);
    expect(island()).toBeDefined();
});

function wallScene(building = false) {
    const fixture = scene(4, T.Pavement);
    const no = () => false;
    const wall = { ...overlay(L.Wall, building), wallTrait: new WallTrait(), isTechno: () => building,
        isTerrain: no, isAircraft: no, isInfantry: no, isVehicle: no, isSmudge: no, isBridgePlaceholder: no };
    fixture.occupation.occupySingleTile(fixture.low, wall);
    return { ...fixture, wall };
}
function crusherSpeed({ tiles, low, occupation }: ReturnType<typeof scene>) {
    const bounds = new MapBounds();
    bounds.isWithinBounds = () => true;
    const rules = { getLandRules: (l: L) => ({ getSpeedModifier: () => l === L.Road || l === L.Clear ? 1 : 0 }) };
    const terrain = new Terrain(tiles, 0, bounds, occupation as any, rules as any);
    return terrain.getPassableSpeed(low, SpeedType.Track, false, false, [], false, true);
}
test('AC-9 a Track crusher crosses a wall on road below a cliff', () => {
    expect(crusherSpeed(wallScene())).toBe(1);
});
test('AC-9 a Track crusher cannot cross natural Rock or marked Clear without a wall', () => {
    expect([T.Rock1, T.Clear].map(type => crusherSpeed(scene(4, type)))).toEqual([0, 0]);
});
for (const building of [false, true]) {
    const kind = building ? 'building' : 'overlay';
    test('AC-10 line of sight stops at a cliff-side wall ' + kind, () => {
        const { tiles, occupation, at } = wallScene(building);
        const weapon = { rules: { spawner: false }, warhead: { rules: { wall: false } },
            projectileRules: { subjectToWalls: true, subjectToCliffs: false } };
        expect(new LosHelper(tiles, occupation).hasLineOfSight(at(2, 4), at(4, 4), weapon)).toBe(false);
    });
    test('AC-10 a shot hits a cliff-side wall ' + kind, () => {
        const { occupation, low, at, wall } = wallScene(building);
        const hit = new CollisionHelper(occupation).checkCollisions(
            { tile: low, tileElevation: 1 }, { tile: at(2, 4), tileElevation: 1 }, { walls: true });
        expect(hit.type).toBe(CollisionType.Wall);
        expect(hit.target).toBe(wall);
    });
}
test('SPEC-PASS-52 a shot names the building wall it hits on open ground', () => {
    const { occupation, at, wall } = wallScene(true);
    const open = at(5, 5);
    occupation.occupySingleTile(open, wall);
    expect(open.landType).toBe(L.Wall);
    const hit = new CollisionHelper(occupation).checkCollisions(
        { tile: open, tileElevation: 1 }, { tile: at(2, 4), tileElevation: 1 }, { walls: true });
    expect(hit.target).toBe(wall);
});
test('AC-11 linked damage reaches a neighbouring wall below a cliff', () => {
    const { tiles, occupation, at, wall } = wallScene();
    const healthTrait = { health: 20, inflictDamage(n: number) { this.health -= n; } };
    Object.assign(wall, { healthTrait });
    const map = { tiles, getObjectsOnTile: occupation.getObjectsOnTile.bind(occupation) };
    new WallTrait()[NotifyDamage.onDamage]({ tile: at(2, 4) }, { map }, 9, {});
    expect(healthTrait.health).toBe(16);
});

function oreScene() {
    const { tiles, low, occupation, at } = scene();
    const ore = { ...overlay(L.Tiberium), value: 9 };
    const trait = new TiberiumTrait(ore as any);
    occupation.occupySingleTile(low, Object.assign(ore, { traits: new Map([[TiberiumTrait, trait]]) }));
    const map = { tiles, getObjectsOnTile: occupation.getObjectsOnTile.bind(occupation),
        mapBounds: { isWithinBounds: (tile: typeof low) => tile === low } };
    return { map, low, at, trait };
}
test('AC-12 a crater removes bails from ore below a cliff', () => {
    const { map, low, trait } = oreScene();
    const art = { hasObject: () => true, getAnimation: () => ({ crater: true }) };
    new AnimTerrainEffect().destroyOre('S_CLSN16', low, { map, art });
    expect(trait.getBailCount()).toBe(4);
});
test('AC-12 a tree replenishes existing ore below a cliff', () => {
    const { map, at, trait } = oreScene();
    const tree = new TiberiumTreeTrait({ animationProbability: 1 });
    for (let i = 0; i < 3; i++) tree[NotifyTick.onTick]({ tile: at(2, 4) }, { map });
    expect(trait.getBailCount()).toBe(11);
});
