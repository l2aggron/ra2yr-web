import { describe, expect, test } from 'bun:test';
// MoveTask sits in an import cycle with the harvester tasks; loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { MovementZone } from '@/game/type/MovementZone';
import { SpeedType } from '@/game/type/SpeedType';

// Task yr-minor-render-remainder, zone B (SPEC-PASS-48). A unit that plans a
// path while it stands on an impassable cell of a building gets that building
// ignored, so it can drive out. Retail ends that link once the unit has left
// the building (RadioCommand 3, gamemd.exe.c:682711-682723). The task used to
// push the grant into the caller's options.ignoredBlockers, so it outlived the
// exit, leaked into the caller's array and into every duplicate().

const SIZE = 20;
const ORIGIN = { rx: 5, ry: 5 };
const FOUNDATION = { width: 3, height: 3 };

function scene() {
    const tiles: any[][] = [];
    for (let rx = 0; rx < SIZE; rx++) {
        tiles.push([]);
        for (let ry = 0; ry < SIZE; ry++) {
            tiles[rx].push({ rx, ry, id: rx + ',' + ry });
        }
    }
    const tileAt = (rx: number, ry: number) => tiles[rx]?.[ry];
    const building: any = {
        name: 'GAWEAP',
        tile: tileAt(ORIGIN.rx, ORIGIN.ry),
        isSpawned: true,
        isBuilding: () => true,
    };
    // Pure geometry, like TileOccupation.calculateTilesForGameObject: the
    // footprint does not change when the building is despawned, so the
    // despawn test below can only pass through the `isSpawned` check.
    const footprint = (): any[] => {
        const out: any[] = [];
        for (let dx = 0; dx < FOUNDATION.width; dx++) {
            for (let dy = 0; dy < FOUNDATION.height; dy++) {
                out.push(tileAt(ORIGIN.rx + dx, ORIGIN.ry + dy));
            }
        }
        return out;
    };
    const onFootprint = (tile: any) => footprint().includes(tile);
    // Occupancy is what despawning changes: a despawned building blocks and
    // occupies nothing, while its footprint geometry stays the same.
    const occupied = (tile: any) => building.isSpawned && onFootprint(tile);
    const getPassableSpeed = (tile: any, _speed: any, _inf: any, _bridge: any, ignored: any[] = []) =>
        occupied(tile) && !ignored.includes(building) ? 0 : 1;
    const plans: { ignoredBlockers: any[] }[] = [];
    // Breadth-first search on a 4-connected grid. Like Terrain.computePath it
    // returns the path destination-first and, with bestEffort, falls back to
    // the reachable tile nearest the destination.
    const computePath = (_speed: any, _inf: any, start: any, _sb: any, target: any, _tb: any, opts: any) => {
        const ignored = opts.ignoredBlockers ?? [];
        plans.push({ ignoredBlockers: [...ignored] });
        const prev = new Map<any, any>([[start, undefined]]);
        const queue = [start];
        while (queue.length) {
            const tile = queue.shift();
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const next = tileAt(tile.rx + dx, tile.ry + dy);
                if (!next || prev.has(next) || !getPassableSpeed(next, 0, false, false, ignored)) {
                    continue;
                }
                if (opts.excludeTiles?.({ tile: next, onBridge: undefined })) {
                    continue;
                }
                prev.set(next, tile);
                queue.push(next);
            }
        }
        let end = prev.has(target) ? target : undefined;
        if (!end && opts.bestEffort) {
            const dist = (t: any) => Math.abs(t.rx - target.rx) + Math.abs(t.ry - target.ry);
            end = [...prev.keys()].sort((a, b) => dist(a) - dist(b))[0];
        }
        const path: any[] = [];
        for (let t = end; t; t = prev.get(t)) {
            path.push({ tile: t, onBridge: undefined });
        }
        return path;
    };
    const terrain = {
        getPassableSpeed,
        computePath,
        findObstacles: () => [],
    };
    const tileOccupation = {
        getBridgeOnTile: () => undefined,
        calculateTilesForGameObject: (_tile: any, obj: any) => (obj === building ? footprint() : []),
    };
    const game: any = {
        map: {
            terrain,
            tileOccupation,
            isWithinBounds: () => true,
            mapBounds: { isWithinBounds: () => true },
            getObjectsOnTile: (tile: any) => (occupied(tile) ? [building] : []),
            getGroundObjectsOnTile: () => [],
        },
    };
    const unit: any = {
        tile: tileAt(ORIGIN.rx + 1, ORIGIN.ry + 1),
        onBridge: false,
        isInfantry: () => false,
        rules: { speedType: SpeedType.Track, movementZone: MovementZone.Normal },
        moveTrait: { moveState: MoveState.ReachedNextWaypoint },
    };
    const locomotor = { ignoresTerrain: false };
    const plan = (task: any) => {
        task.computePath(unit, locomotor);
        return task.path as { tile: any }[];
    };
    return { game, building, unit, tileAt, onFootprint, plan, plans };
}

describe('the start building is ignored while the unit stands on its footprint (AC-3)', () => {
    test('a plan from the centre cell of the footprint leaves the building', () => {
        const { game, building, unit, tileAt, onFootprint, plan, plans } = scene();
        const task: any = new MoveTask(game, tileAt(15, 6), false, {});
        const path = plan(task);
        expect(plans[0].ignoredBlockers).toContain(building);
        expect(path[0].tile).toBe(tileAt(15, 6));
        expect(path.some((node) => onFootprint(node.tile))).toBe(true);
    });

    test('a re-plan while the unit is still on the footprint keeps the building ignored', () => {
        const { game, building, unit, tileAt, plan, plans } = scene();
        const task: any = new MoveTask(game, tileAt(15, 6), false, {});
        plan(task);
        unit.tile = tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1);
        task.targetTile = tileAt(15, 12);
        const path = plan(task);
        expect(plans[1].ignoredBlockers).toContain(building);
        expect(path[0].tile).toBe(tileAt(15, 12));
    });
});

describe('the grant ends once the unit is off the footprint (AC-4)', () => {
    test('a later plan toward a footprint cell does not enter the building', () => {
        const { game, building, unit, tileAt, onFootprint, plan, plans } = scene();
        const task: any = new MoveTask(game, tileAt(15, 6), false, {});
        plan(task);
        unit.tile = tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1);
        task.targetTile = tileAt(ORIGIN.rx + 1, ORIGIN.ry + 1);
        const path = plan(task);
        expect(plans[1].ignoredBlockers).not.toContain(building);
        expect(path.some((node) => onFootprint(node.tile))).toBe(false);
    });

    test('a despawned building ends the grant', () => {
        const { game, building, unit, tileAt, plan, plans } = scene();
        const task: any = new MoveTask(game, tileAt(15, 6), false, {});
        plan(task);
        building.isSpawned = false;
        task.targetTile = tileAt(15, 12);
        plan(task);
        expect(plans[1].ignoredBlockers).not.toContain(building);
    });
});

describe('the caller\'s options are not written (AC-5)', () => {
    test('options.ignoredBlockers holds the same contents before and after planning', () => {
        const { game, unit, tileAt, plan } = scene();
        const other: any = { name: 'OTHER', isBuilding: () => false };
        const callerList = [other];
        const options = { ignoredBlockers: callerList };
        const task: any = new MoveTask(game, tileAt(15, 6), false, options);
        plan(task);
        unit.tile = tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1);
        plan(task);
        expect(options.ignoredBlockers).toBe(callerList);
        expect(callerList).toEqual([other]);
    });

    test('a task with no list of its own does not create one in the options', () => {
        const { game, tileAt, plan } = scene();
        const options: any = {};
        const task: any = new MoveTask(game, tileAt(15, 6), false, options);
        plan(task);
        expect(options.ignoredBlockers).toBeUndefined();
    });

    test('a duplicate() carries no grant', () => {
        const { game, building, unit, tileAt, onFootprint, plan, plans } = scene();
        const task: any = new MoveTask(game, tileAt(15, 6), false, {});
        plan(task);
        expect(plans[0].ignoredBlockers).toContain(building);
        const copy: any = task.duplicate();
        unit.tile = tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1);
        copy.targetTile = tileAt(ORIGIN.rx + 1, ORIGIN.ry + 1);
        const path = plan(copy);
        expect(plans[1].ignoredBlockers).not.toContain(building);
        expect(path.some((node) => onFootprint(node.tile))).toBe(false);
    });
});
