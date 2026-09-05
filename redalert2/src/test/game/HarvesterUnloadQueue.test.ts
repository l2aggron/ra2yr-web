import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import { HarvesterTrait, HarvesterStatus } from '@/game/gameobject/trait/HarvesterTrait';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { CallbackTask } from '@/game/gameobject/task/system/CallbackTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { NotifyTeleport } from '@/game/gameobject/trait/interface/NotifyTeleport';
import { MoveResult } from '@/game/gameobject/trait/MoveTrait';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { GameSpeed } from '@/game/GameSpeed';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';
import { Vector2 } from '@/game/math/Vector2';

// Task yr-ai-harvester-unload-queue-stall: a bot fields four harvesters per
// refinery; three of them waited for the one dock on the pad's exit cells and
// boxed the unloading one in. Retail refuses all but one radio link and sends
// a refused harvester to a FREE cell near the refinery.

/** A 4x3 refinery at (10,20): pad (13,21), art QueueingCell=4,1 -> (14,21). */
const REFINERY_ORIGIN = { rx: 10, ry: 20 };
const FOUNDATION = { width: 4, height: 3 };
const PAD = { rx: 13, ry: 21 };
const EXITS = [{ rx: 14, ry: 20 }, { rx: 14, ry: 21 }, { rx: 14, ry: 22 }];
const at = (tile: any, c: { rx: number; ry: number }) => tile.rx === c.rx && tile.ry === c.ry;

function world() {
    const cells = new Map<string, any>();
    const tileAt = (rx: number, ry: number): any => {
        const key = rx + ',' + ry;
        let cell = cells.get(key);
        if (!cell) {
            cell = { rx, ry, z: 0, landType: LandType.Clear, onBridgeLandType: undefined, terrainType: undefined };
            cells.set(key, cell);
        }
        return cell;
    };
    const objects: any[] = [];
    const occupies = (obj: any, tile: any) => obj.isBuilding()
        ? tile.rx >= obj.tile.rx && tile.rx < obj.tile.rx + FOUNDATION.width &&
          tile.ry >= obj.tile.ry && tile.ry < obj.tile.ry + FOUNDATION.height
        : obj.tile === tile;
    const objectsOnTile = (tile: any) => objects.filter((o) => occupies(o, tile));
    const foundationTiles = (obj: any) => {
        const tiles: any[] = [];
        for (let dy = 0; dy < FOUNDATION.height; dy++) {
            for (let dx = 0; dx < FOUNDATION.width; dx++) {
                tiles.push(tileAt(obj.tile.rx + dx, obj.tile.ry + dy));
            }
        }
        return tiles;
    };
    let islandOf = (_tile: any) => 1;
    const game: any = {
        rules: {
            general: { harvesterTooFarDistance: 5, closeEnough: 2, purifierBonus: 0.25 },
            ai: { tiberiumNearScan: 5, tiberiumFarScan: 20 },
            getTiberium: () => ({ value: 25 }),
        },
        map: {
            tiles: { getByMapCoords: tileAt },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: {
                calculateTilesForGameObject: (tile: any, obj: any) => obj.isBuilding() ? foundationTiles(obj) : [tile],
                isTileOccupiedBy: (tile: any, obj: any) => occupies(obj, tile),
            },
            terrain: {
                getPassableSpeed: () => 1,
                getIslandIdMap: () => ({ get: (tile: any) => islandOf(tile) }),
                findObstacles: ({ tile }: any, unit: any) =>
                    objectsOnTile(tile).filter((o) => o !== unit).map((obj) => ({ obj })),
            },
            getObjectsOnTile: objectsOnTile,
        },
        areFriendly: () => true,
        afterTick: (cb: () => void) => cb(),
    };
    const owner = { isCombatant: () => true, buildings: new Set<any>(), credits: 0, isAi: false };
    const refinery: any = {
        name: 'GAREFN',
        tile: tileAt(REFINERY_ORIGIN.rx, REFINERY_ORIGIN.ry),
        owner,
        isSpawned: true,
        isDisposed: false,
        isBuilding: () => true,
        isUnit: () => false,
        rules: { refinery: true, enslaves: false, orePurifier: false },
        art: { foundation: FOUNDATION, queueingCell: new Vector2(4, 1) },
        getFoundation: () => FOUNDATION,
        warpedOutTrait: { isActive: () => false },
        position: { getMapPosition: () => ({ x: 0, y: 0 }), worldPosition: { x: 0, y: 0, z: 0 } },
    };
    refinery.dockTrait = new DockTrait(refinery, game.map.tiles, 1, [{ x: 0, z: 0 }]);
    owner.buildings.add(refinery);
    objects.push(refinery);
    const harvester = (name: string, rx: number, ry: number, ore = 10) => {
        const dockable = new DockableTrait();
        const unit: any = {
            name,
            isSpawned: true,
            isDestroyed: false,
            owner,
            tile: tileAt(rx, ry),
            onBridge: undefined,
            zone: ZoneType.Ground,
            direction: 270,
            position: { worldPosition: { x: 0, y: 0, z: 0 } },
            rules: { speedType: SpeedType.Track, teleporter: false, dock: ['GAREFN'], naval: false },
            isInfantry: () => false,
            isBuilding: () => false,
            isUnit: () => true,
            isVehicle: () => true,
            isAircraft: () => false,
            moveTrait: { lastMoveResult: undefined, isDisabled: () => false, reservedPathNodes: [] },
            traits: {
                find: (T: any) => (T === DockableTrait ? dockable : undefined),
                get: (T: any) => (T === DockableTrait ? dockable : undefined),
                filter: () => [],
            },
            resetGuardModeToIdle: () => undefined,
        };
        unit.unitOrderTrait = new UnitOrderTrait(unit);
        unit.harvesterTrait = new HarvesterTrait(10);
        (unit.harvesterTrait as any).ore = ore;
        objects.push(unit);
        return unit;
    };
    return {
        game, tileAt, refinery, harvester, owner,
        setIslands: (fn: (tile: any) => number) => { islandOf = fn; },
    };
}

/** Starts a ReturnOreTask forced at the refinery and runs one tick. */
function startReturn(w: ReturnType<typeof world>, unit: any) {
    const task = new ReturnOreTask(w.game, w.refinery);
    unit.unitOrderTrait.addTask(task);
    task.onStart(unit);
    return task;
}

function firstMove(task: any): MoveTask {
    const move = task.children.find((c: any) => c instanceof MoveTask);
    expect(move).toBeInstanceOf(MoveTask);
    return move;
}

describe('waiting for a dock', () => {
    test('dock taken: the task waits (AC-1)', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        const unit = w.harvester('H', 20, 21);
        const task = startReturn(w, unit);
        for (let i = 0; i < 10; i++) {
            expect(task.onTick(unit)).toBe(false);
            expect(unit.harvesterTrait.status).toBe(HarvesterStatus.MovingToRefinery);
            expect(at((firstMove(task) as any).targetTile, PAD)).toBe(false);
            expect(w.refinery.dockTrait.hasReservedDockForUnit(unit)).toBe(false);
            task.children.length = 0;
        }
    });

    test('waiting cell avoids the exits (AC-2)', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        const queued = w.harvester('B', 14, 21); // on the art QueueingCell
        queued.unitOrderTrait.addTask(new WaitTicksTask(1000));
        const unit = w.harvester('H', 20, 21);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        const move = firstMove(task) as any;
        const target = move.targetTile;
        expect(at(target, PAD)).toBe(false);
        expect(EXITS.some((e) => at(target, e))).toBe(false);
        expect(w.game.map.terrain.findObstacles({ tile: target }, unit)).toEqual([]);
        expect(target).not.toBe(unit.tile);
        // never "close enough" onto an exit cell
        expect(move.options?.closeEnoughTiles).toBe(0);
    });

    test('dock freed: reserve and move (AC-3)', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        const unit = w.harvester('H', 20, 21);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        // the harvester arrives on its waiting cell
        const move = firstMove(task) as any;
        unit.tile = move.targetTile;
        unit.moveTrait.lastMoveResult = MoveResult.Success;
        const callback = task.children.find((c: any) => c instanceof CallbackTask)!;
        task.children.length = 0;
        callback.onTick(unit);
        const wait = task.children[0] as any;
        expect(wait).toBeInstanceOf(WaitTicksTask);
        expect(wait.ticks).toBeLessThanOrEqual(5 * GameSpeed.BASE_TICKS_PER_SECOND);
        // the dock frees up while it waits
        w.refinery.dockTrait.undockUnit(docked);
        task.children.length = 0;
        expect(task.onTick(unit)).toBe(false);
        expect(w.refinery.dockTrait.hasReservedDockForUnit(unit)).toBe(true);
        expect(at((firstMove(task) as any).targetTile, PAD)).toBe(true);
    });

    test('a foreign status ends the task (AC-5)', () => {
        const w = world();
        const unit = w.harvester('H', 20, 21);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        unit.harvesterTrait.status = HarvesterStatus.Harvesting;
        task.children.length = 0;
        expect(task.onTick(unit)).toBe(true);
        expect(task.children.length).toBe(0);
    });

    test('no queueing tile keeps the refinery scan (AC-6)', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        const unit = w.harvester('H', 20, 21);
        w.setIslands((tile) => (tile === unit.tile ? 1 : 2));
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(true);
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
        task.onEnd(unit);
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
    });
});

describe('DockableTrait on teleport (AC-7)', () => {
    test('a teleport without keepDock releases the reservation', () => {
        const w = world();
        const unit = w.harvester('H', 20, 21);
        w.refinery.dockTrait.reserveDockAt(unit, 0);
        expect(w.refinery.dockTrait.hasReservedDockForUnit(unit)).toBe(true);
        unit.traits.get(DockableTrait)[NotifyTeleport.onBeforeTeleport](unit, w.game, w.tileAt(30, 30), false);
        expect(w.refinery.dockTrait.hasReservedDockForUnit(unit)).toBe(false);
        expect(w.refinery.dockTrait.getFirstAvailableDockNumber()).toBe(0);
    });

    test('a teleport that keeps the dock keeps the reservation', () => {
        const w = world();
        const unit = w.harvester('H', 20, 21);
        w.refinery.dockTrait.reserveDockAt(unit, 0);
        unit.traits.get(DockableTrait)[NotifyTeleport.onBeforeTeleport](unit, w.game, w.tileAt(30, 30), true);
        expect(w.refinery.dockTrait.hasReservedDockForUnit(unit)).toBe(true);
    });
});

describe('the departure leg (AC-4 support)', () => {
    test('the gather queued after unloading ignores the refinery on its first move', () => {
        const w = world();
        w.tileAt(17, 21).landType = LandType.Tiberium;
        const unit = w.harvester('H', PAD.rx, PAD.ry);
        const task = startReturn(w, unit);
        (task as any).target = w.refinery;
        w.refinery.dockTrait.dockUnitAt(unit, 0);
        unit.harvesterTrait.status = HarvesterStatus.Unloading;
        expect(task.onTick(unit)).toBe(true);
        expect(w.owner.credits).toBe(250);
        const gather = unit.unitOrderTrait.getTasks()[1] as any;
        expect(gather).toBeInstanceOf(GatherOreTask);
        gather.onStart(unit);
        expect(gather.onTick(unit)).toBe(false);
        const move = firstMove(gather) as any;
        expect(at(move.targetTile, { rx: 17, ry: 21 })).toBe(true);
        expect(move.options?.ignoredBlockers).toContain(w.refinery);
    });
});
