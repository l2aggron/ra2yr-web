import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester task import cycle CabHutTrait pulls in.
import '@/game/gameobject/trait/HarvesterTrait';
import { TileOccupation } from '@/game/map/TileOccupation';
import { Terrain } from '@/game/map/Terrain';
import { BridgeTrait } from '@/game/gameobject/trait/BridgeTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { TerrainType } from '@/engine/type/TerrainType';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { TileCollection } from '@/game/map/TileCollection';
import { CabHutTrait } from '@/game/gameobject/trait/CabHutTrait';

// yr-mutator-bridge-spawn-level, rework item 2 / yr-low-bridge-onbridge-convention,
// route 3 (owner, 2026-11-22, owner-questions item 19): only a RAISED bridge is "on the
// bridge", as in retail, engine-wide.
//
// Retail: a low bridge overlay ([LOBRDG01..] Land=Road, NoUseTileLandType=true,
// kflow/sources/modenc-nousetilelandtype-wikitext.md) replaces the land of the
// cell it lies on, so the cell itself becomes road; a high bridge
// ([BRIDGE1] NoUseTileLandType=false) keeps the land under it and adds the deck
// as a second layer. The OnBridge mark (+0x8C) is set only on a 4-level drop
// into a cell carrying the bridge flag 0x100
// (DriveLocomotionClass_ProcessCollision_0x4B0F20.c:455-463), and the second
// occupation layer exists only at Level + 4 (CellClass_IsClearToMove_0x4834A0.c).

const noopSubscribe = { subscribe: () => {} };

function cell(rx: number, ry: number, terrainType: TerrainType = TerrainType.Water) {
    return { rx, ry, z: 0, terrainType, landType: LandType.Water, onBridgeLandType: undefined as LandType | undefined };
}

function overlay(kind: 'low' | 'high', tile: any) {
    return {
        tile,
        tileElevation: kind === 'high' ? 4 : 0,
        isOverlay: () => true,
        isBuilding: () => false,
        isTerrain: () => false,
        isAircraft: () => false,
        isInfantry: () => false,
        isVehicle: () => false,
        isSmudge: () => false,
        isTiberium: () => false,
        isBridge: () => true,
        isHighBridge: () => kind === 'high',
        isLowBridge: () => kind === 'low',
        isBridgePlaceholder: () => false,
        // [LOBRDG01] Land=Road; [BRIDGE1] declares no Land.
        rules: { land: kind === 'low' ? LandType.Road : LandType.Clear, wall: false, crate: false },
    };
}

function occupation(...tiles: any[]) {
    return new TileOccupation({
        getAll: () => tiles,
        getInRectangle: (pos: any) => [pos],
    });
}

describe('yr-low-bridge-onbridge-convention: only a raised bridge is a bridge layer', () => {
    test('AC-11: a low bridge over water makes its cell road on the ground layer', () => {
        const water = cell(3, 3);
        const occ = occupation(water);
        occ.occupySingleTile(water, overlay('low', water));
        expect(water.landType).toBe(LandType.Road);
    });

    test('AC-12: a low bridge cell carries no bridge layer and no deck lookup', () => {
        const water = cell(3, 3);
        const occ = occupation(water);
        occ.occupySingleTile(water, overlay('low', water));
        expect(water.onBridgeLandType).toBeUndefined();
        expect(occ.getBridgeOnTile(water)).toBeUndefined();
    });

    test('AC-13: the low bridge overlay itself is still found by the overlay lookup', () => {
        const water = cell(3, 3);
        const occ = occupation(water);
        const bridge = overlay('low', water);
        occ.occupySingleTile(water, bridge);
        expect((occ as any).getBridgeOverlayOnTile(water)).toBe(bridge);
    });

    test('AC-14: a high bridge keeps the water under it and adds the deck layer', () => {
        const water = cell(3, 3);
        const occ = occupation(water);
        const bridge = overlay('high', water);
        occ.occupySingleTile(water, bridge);
        expect(water.landType).toBe(LandType.Water);
        expect(water.onBridgeLandType).toBe(LandType.Road);
        expect(occ.getBridgeOnTile(water)).toBe(bridge);
    });

    test('AC-15: when the low bridge goes, the cell is water again', () => {
        const water = cell(3, 3);
        const occ = occupation(water);
        const bridge = overlay('low', water);
        occ.occupySingleTile(water, bridge);
        occ.unoccupySingleTile(water, bridge);
        expect(water.landType).toBe(LandType.Water);
    });

    test('AC-16: a man walks a low bridge at ground level and a ship cannot pass it', () => {
        const water = cell(3, 3);
        const occ = occupation(water);
        occ.occupySingleTile(water, overlay('low', water));
        // [Road] Foot=100%, Float=0%; [Water] Foot=0%, Float=100% (rulesmd.ini).
        const speeds: Record<number, Partial<Record<SpeedType, number>>> = {
            [LandType.Road]: { [SpeedType.Foot]: 1, [SpeedType.Track]: 1, [SpeedType.Float]: 0 },
            [LandType.Water]: { [SpeedType.Foot]: 0, [SpeedType.Track]: 0, [SpeedType.Float]: 1 },
        };
        const terrain = new Terrain(
            { forEach: () => {} } as any,
            'temperate' as any,
            { isWithinBounds: () => true, onLocalResize: noopSubscribe } as any,
            occ as any,
            { getLandRules: (land: LandType) => ({ getSpeedModifier: (speed: SpeedType) => speeds[land]?.[speed] ?? 0 }) } as any,
        );
        // The overlay itself is no obstacle on the ground it forms: the blocker
        // check runs too (measured live 2026-11-22 on lostlake.map, a GI could
        // not path onto a low bridge until Terrain.isBlockerObject agreed).
        expect(terrain.getPassableSpeed(water as any, SpeedType.Foot, true, false)).toBeGreaterThan(0);
        expect(terrain.getPassableSpeed(water as any, SpeedType.Track, false, false)).toBeGreaterThan(0);
        expect(terrain.getPassableSpeed(water as any, SpeedType.Float, false, false)).toBe(0);
    });
});

function unitOn(tile: any, speedType: SpeedType) {
    return {
        tile, onBridge: false, zone: ZoneType.Ground, isDestroyed: false, stance: 0,
        rules: { speedType },
        isUnit: () => true,
        isInfantry: () => speedType === SpeedType.Foot,
        moveTrait: { reservedPathNodes: [], currentWaypoint: undefined },
    };
}

/**
 * A 5x3 map with a river down column rx=2 and a low bridge across it at
 * (2,1), on the real TileCollection, TileOccupation and Terrain.
 */
function riverWithLowBridge() {
    const width = 5;
    const height = 3;
    const tiles: any[] = [];
    const byRxy: any[] = [];
    for (let ry = 0; ry < height; ry++) {
        for (let rx = 0; rx < width; rx++) {
            const water = rx === 2;
            const tile = {
                rx, ry, dx: rx - ry + width, dy: rx + ry, z: 0, rampType: 0, id: rx + '_' + ry,
                terrainType: water ? TerrainType.Water : TerrainType.Clear,
                landType: water ? LandType.Water : LandType.Clear, onBridgeLandType: undefined,
            };
            tiles.push(tile);
            byRxy[rx + ry * width] = tile;
        }
    }
    const collection: any = Object.create(TileCollection.prototype);
    collection.tiles = tiles;
    collection.tilesByRxy = byRxy;
    collection.rSize = { width, height };
    collection.getByMapCoords = (x: number, y: number) =>
        x < 0 || y < 0 || x >= width || y >= height ? undefined : byRxy[x + y * width];
    const occ = new TileOccupation(collection);
    const tileAt = (rx: number, ry: number) => byRxy[rx + ry * width];
    occ.occupySingleTile(tileAt(2, 1), overlay('low', tileAt(2, 1)));
    const passable: Partial<Record<LandType, SpeedType[]>> = {
        [LandType.Clear]: [SpeedType.Foot, SpeedType.Track, SpeedType.Hover],
        [LandType.Road]: [SpeedType.Foot, SpeedType.Track, SpeedType.Hover],
        [LandType.Water]: [SpeedType.Float, SpeedType.Hover],
    };
    const terrain = new Terrain(
        collection,
        'temperate' as any,
        { isWithinBounds: (t: any) => !!t && t.rx >= 0 && t.ry >= 0 && t.rx < width && t.ry < height, onLocalResize: noopSubscribe } as any,
        occ as any,
        { getLandRules: (land: LandType) => ({ getSpeedModifier: (speed: SpeedType) => (passable[land]?.includes(speed) ? 1 : 0) }) } as any,
    );
    return { occ, terrain, tileAt };
}

describe('yr-low-bridge-onbridge-convention: the ground path runs over a low bridge', () => {
    test('AC-16b a man finds a ground path across the river over the low bridge, on no bridge layer', () => {
        const { terrain, tileAt } = riverWithLowBridge();
        const path = terrain.computePath(SpeedType.Foot, false, tileAt(0, 1), false, tileAt(4, 1), false, { bestEffort: false });
        expect(path.length).toBeGreaterThan(0);
        expect(path.some((node: any) => node.tile === tileAt(2, 1))).toBe(true);
        expect(path.filter((node: any) => node.onBridge)).toEqual([]);
    });

    test('AC-16c a ship cannot sail through the low bridge', () => {
        const { terrain, tileAt } = riverWithLowBridge();
        const path = terrain.computePath(SpeedType.Float, false, tileAt(2, 0), false, tileAt(2, 2), false, { bestEffort: false });
        expect(path).toEqual([]);
    });
});

describe('yr-low-bridge-onbridge-convention: a repaired low bridge carries the unit in its gap', () => {
    test('AC-22 a hover unit on the water in the gap survives the repair and stands on the road, at ground level', () => {
        const { occ, terrain, tileAt } = riverWithLowBridge();
        const gap = tileAt(2, 1);
        // On the bank: the repair must not touch it.
        const bystander = unitOn(tileAt(0, 1), SpeedType.Foot);
        const hover = { ...unitOn(gap, SpeedType.Hover), zone: ZoneType.Water };
        const destroyed: any[] = [];
        const bridges = { getPieceAtTile: () => ({}), getPieceTiles: () => [gap] };
        const context: any = {
            map: {
                terrain,
                getTileZone: (tile: any) => occ.getTileZone(tile),
                getGroundObjectsOnTile: (tile: any) => [hover, bystander].filter((obj) => obj.tile === tile),
            },
            destroyObject: (obj: any) => destroyed.push(obj),
        };
        new CabHutTrait({ tile: { rx: 0, ry: 0 } } as any, bridges).updateUnitsUnderBridgePiece(gap, { isHigh: false }, context, {});
        expect(destroyed).toEqual([]);
        expect(hover.onBridge).toBe(false);
        expect(hover.zone).toBe(ZoneType.Ground);
    });
});

describe('yr-low-bridge-onbridge-convention: a destroyed low bridge drops the men on it', () => {
    function destroyBridge(bridge: any, unit: any) {
        const destroyed: any[] = [];
        const bridges = { getPieceAtTile: () => ({}), findDominoPieces: () => [] };
        // A man on the bank beside the bridge: the trait must leave him alone.
        const bystander = unitOn(cell(4, 3, TerrainType.Clear), SpeedType.Foot);
        const world: any = {
            map: {
                tileOccupation: { calculateTilesForGameObject: (tile: any) => [tile] },
                getGroundObjectsOnTile: (tile: any) => [unit, bystander].filter((obj) => obj.tile === tile),
            },
            rules: {
                // [Water]: a man sinks, a hover unit floats.
                getLandRules: () => ({ getSpeedModifier: (speed: SpeedType) => (speed === SpeedType.Hover ? 1 : 0) }),
            },
            destroyObject: (obj: any) => destroyed.push(obj),
        };
        new BridgeTrait(bridges)[NotifyDestroy.onDestroy](bridge, world, undefined);
        expect(destroyed).not.toContain(bystander);
        return destroyed;
    }

    test('AC-17: a man standing on a low bridge over water dies with it', () => {
        const water = cell(3, 3);
        const man = unitOn(water, SpeedType.Foot);
        expect(destroyBridge(overlay('low', water), man)).toEqual([man]);
    });

    test('AC-18: a hover unit on a low bridge over water survives and floats on the water', () => {
        const water = cell(3, 3);
        const hover = unitOn(water, SpeedType.Hover);
        expect(destroyBridge(overlay('low', water), hover)).toEqual([]);
        expect(hover.zone).toBe(ZoneType.Water);
    });
});
