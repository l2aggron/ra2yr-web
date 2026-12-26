import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game } from '@/game/Game';
import { World } from '@/game/World';
import { Traits } from '@/game/Traits';
import { GameObject } from '@/game/gameobject/GameObject';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { TileOccupation } from '@/game/map/TileOccupation';
import { TerrainType } from '@/engine/type/TerrainType';

// Task yr-unspawn-leaks-reserved-cells, SPEC-LOCO-44: a ground unit that leaves
// the map in mid-move (unspawn or limbo) releases every path cell it reserved.

const SIZE = 10;

function fakeTiles() {
    const grid: any[][] = [];
    for (let rx = 0; rx < SIZE; rx++) {
        grid[rx] = [];
        for (let ry = 0; ry < SIZE; ry++) {
            grid[rx][ry] = { rx, ry, z: 0, rampType: 0, terrainType: TerrainType.Clear, landType: 0 };
        }
    }
    return {
        getAll: () => grid.flat(),
        getByMapCoords: (rx: number, ry: number) => grid[rx]?.[ry],
        getPlaceholderTile: (rx: number, ry: number) => grid[rx]?.[ry],
        getInRectangle: (pos: any, size: any) => {
            const out: any[] = [];
            for (let x = pos.rx; x < pos.rx + size.width; x++) {
                for (let y = pos.ry; y < pos.ry + size.height; y++) {
                    if (grid[x]?.[y]) out.push(grid[x][y]);
                }
            }
            return out;
        },
    };
}

let nextId = 1;

/** A ground unit with a real MoveTrait and GameObject's own trait dispatch. */
function makeUnit(tiles: any, tileOccupation: TileOccupation) {
    const owner = {
        isNeutral: false,
        removeOwnedObject: () => {},
        addUnitsLost: () => {},
    };
    const unit: any = {
        id: nextId++, name: 'HTNK', owner,
        isDestroyed: false, isSpawned: false,
        limboData: undefined,
        rules: { speedType: 0 },
        art: { canHideThings: false },
        cachedTraits: { tick: [] },
        traits: new Traits(),
        position: new ObjectPosition(tiles, tileOccupation),
        isTechno: () => true, isBuilding: () => false,
        isProjectile: () => false, isDebris: () => false,
        isOverlay: () => false, isUnit: () => true,
        getFoundation: () => ({ width: 1, height: 1 }),
        onSpawn: GameObject.prototype.onSpawn,
        onUnspawn: GameObject.prototype.onUnspawn,
        onDestroy: GameObject.prototype.onDestroy,
        dispose: () => {},
        get tile() { return this.position.tile; },
    };
    unit.moveTrait = new MoveTrait(unit, tileOccupation as any);
    unit.traits.add(unit.moveTrait);
    return unit;
}

/** The reservation exactly as MoveTask.ts:957-962 makes it. */
// ceiling: a copy of the MoveTask reservation, not MoveTask itself; if MoveTask changes how it
// reserves (SPEC-LOCO-44 names the head-to-only upgrade), add a test that plans a real MoveTask.
function reservePath(unit: any, tileOccupation: TileOccupation, pathTiles: any[]) {
    const pathToCheck = pathTiles.map((tile) => ({ tile }));
    if (!unit.moveTrait.reservedPathNodes.length) {
        unit.moveTrait.reservedPathNodes.push(...pathToCheck);
        pathToCheck.forEach((node) => {
            tileOccupation.occupySingleTile(node.tile, unit);
        });
    }
}

function scenario() {
    const tiles = fakeTiles();
    const tileOccupation = new TileOccupation(tiles);
    const map: any = {
        tiles,
        mapBounds: { isWithinBounds: () => true },
        isWithinBounds: () => true,
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
        tileOccupation,
        tileOcclusion: { addOccluder: () => {}, removeOccluder: () => {} },
        technosByTile: { add: () => {}, remove: () => {} },
    };
    const unitSelection: any = {
        cleanupUnit: () => {},
        getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
        addToSelection: () => {},
        addUnitsToGroup: () => {},
    };
    const world = new World();
    const game = new Game(
        world, map, { general: {} }, {}, undefined, 'test', 0,
        { gameSpeed: 3 }, undefined, [], unitSelection, undefined, 1, undefined, undefined,
    );

    const unit = makeUnit(tiles, tileOccupation);
    const start = tiles.getByMapCoords(2, 2);
    unit.position.tile = start;
    game.spawnObject(unit, start);
    // The path run from the unit's own cell eastwards, as pathToCheck is laid out
    // (MoveTask.ts:614-616: from the current waypoint back to the unit).
    const reserved = [2, 3, 4, 5].map((rx) => tiles.getByMapCoords(rx, 2));
    reservePath(unit, tileOccupation, reserved);

    return { game, world, tiles, tileOccupation, unit, reserved };
}

function tilesListing(tileOccupation: TileOccupation, tiles: any[], obj: any) {
    return tiles.filter((tile) => tileOccupation.isTileOccupiedBy(tile, obj)).map((t) => `${t.rx},${t.ry}`);
}

describe('the scenario reserves what MoveTask reserves', () => {
    test('before leaving the map the unit is listed on every reserved cell', () => {
        const { tileOccupation, unit, reserved } = scenario();
        expect(tilesListing(tileOccupation, reserved, unit)).toEqual(['2,2', '3,2', '4,2', '5,2']);
        expect(unit.moveTrait.reservedPathNodes.length).toBe(4);
    });
});

describe('AC-1: unspawn in mid-move frees the reserved cells', () => {
    test('Game.unspawnObject leaves the unit listed on none of the reserved cells', () => {
        const { game, tiles, tileOccupation, unit, reserved } = scenario();
        game.unspawnObject(unit);
        expect(tilesListing(tileOccupation, reserved, unit)).toEqual([]);
        expect(tilesListing(tileOccupation, tiles.getAll(), unit)).toEqual([]);
    });
});

describe('AC-2: limbo in mid-move frees the reserved cells', () => {
    test('Game.limboObject (keepRendered false) leaves the unit listed on none of the reserved cells', () => {
        const { game, tiles, tileOccupation, unit, reserved } = scenario();
        game.limboObject(unit, { selected: false });
        expect(tilesListing(tileOccupation, reserved, unit)).toEqual([]);
        expect(tilesListing(tileOccupation, tiles.getAll(), unit)).toEqual([]);
    });
});

describe('AC-3: a limbo that keeps the unit rendered still frees the reserved cells', () => {
    test('Game.limboObject (keepRendered true) leaves the unit listed on none of the reserved cells', () => {
        const { game, world, tiles, tileOccupation, unit, reserved } = scenario();
        game.limboObject(unit, { selected: false, keepRendered: true });
        expect(world.hasObjectId(unit.id)).toBe(true);
        expect(tilesListing(tileOccupation, reserved, unit)).toEqual([]);
        expect(tilesListing(tileOccupation, tiles.getAll(), unit)).toEqual([]);
    });
});

describe('AC-4: the MoveTrait forgets its reservation when the unit leaves the map', () => {
    test('after unspawn reservedPathNodes is empty', () => {
        const { game, unit } = scenario();
        game.unspawnObject(unit);
        expect(unit.moveTrait.reservedPathNodes).toEqual([]);
    });

    test('after limbo reservedPathNodes is empty', () => {
        const { game, unit } = scenario();
        game.limboObject(unit, { selected: false });
        expect(unit.moveTrait.reservedPathNodes).toEqual([]);
    });

    test('after a kept-rendered limbo reservedPathNodes is empty', () => {
        const { game, unit } = scenario();
        game.limboObject(unit, { selected: false, keepRendered: true });
        expect(unit.moveTrait.reservedPathNodes).toEqual([]);
    });
});

describe('AC-5: destroy in mid-move releases once through onDestroy and again through unspawn', () => {
    test('Game.destroyObject completes and leaves no cell listing the unit', () => {
        const { game, tiles, tileOccupation, unit } = scenario();
        expect(() => game.destroyObject(unit, undefined, true)).not.toThrow();
        expect(tilesListing(tileOccupation, tiles.getAll(), unit)).toEqual([]);
        expect(unit.moveTrait.reservedPathNodes).toEqual([]);
    });
});

describe('AC-6: a cell shared with a second unit stays reserved for that unit', () => {
    test('unspawning the first unit leaves the second listed on the shared cell', () => {
        const { game, tiles, tileOccupation, unit } = scenario();
        const other = makeUnit(tiles, tileOccupation);
        const otherStart = tiles.getByMapCoords(4, 4);
        other.position.tile = otherStart;
        game.spawnObject(other, otherStart);
        const shared = tiles.getByMapCoords(4, 2);
        reservePath(other, tileOccupation, [otherStart, tiles.getByMapCoords(4, 3), shared]);

        game.unspawnObject(unit);

        expect(tileOccupation.isTileOccupiedBy(shared, unit)).toBe(false);
        expect(tileOccupation.isTileOccupiedBy(shared, other)).toBe(true);
        expect(other.moveTrait.reservedPathNodes.length).toBe(3);
    });
});
