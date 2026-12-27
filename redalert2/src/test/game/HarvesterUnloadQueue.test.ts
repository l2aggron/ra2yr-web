import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import { HarvesterTrait, HarvesterStatus } from '@/game/gameobject/trait/HarvesterTrait';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { CallbackTask } from '@/game/gameobject/task/system/CallbackTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { NotifyTeleport } from '@/game/gameobject/trait/interface/NotifyTeleport';
import { MoveResult, MoveState } from '@/game/gameobject/trait/MoveTrait';
import { LocomotorType } from '@/game/type/LocomotorType';
import { TeleportMoveToRefineryTask } from '@/game/gameobject/task/harvester/TeleportMoveToRefineryTask';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { GameSpeed } from '@/game/GameSpeed';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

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
            general: { harvesterLoadRate: 2, harvesterDumpRate: 0.016, harvesterTooFarDistance: 5, closeEnough: 2, purifierBonus: 0.25,
                tiberiumShortScan: 6, tiberiumLongScan: 21, chronoHarvTooFarDistance: 50 },
            getTiberium: () => ({ value: 25 }),
        },
        map: {
            tiles: { getByMapCoords: tileAt },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: {
                getBridgeOnTile: () => undefined,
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
        afterTick: (action: { run(): void }) => action.run(),
    };
    const owner = { isCombatant: () => true, buildings: new Set<any>(), credits: 0, isAi: false };
    const refinery: any = {
        name: 'GAREFN',
        tile: tileAt(REFINERY_ORIGIN.rx, REFINERY_ORIGIN.ry),
        centerTile: tileAt(REFINERY_ORIGIN.rx + 2, REFINERY_ORIGIN.ry + 1),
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

    test('a waiter already on a valid cell stays put (AC-2)', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        // ring 2 around the queueing cell, off the exits, cells inward are free
        const unit = w.harvester('H', 16, 21);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        expect(task.children.some((c: any) => c instanceof MoveTask)).toBe(false);
        expect(task.children[0]).toBeInstanceOf(WaitTicksTask);
        expect(unit.tile).toBe(w.tileAt(16, 21));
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

// Rework round 2 (bot houses). [General] HarvesterTooFarDistance=5 (retail
// rulesmd.ini): a harvester farther than that from the refinery it wants
// "will move next to it instead of reserving it". The waiting-cell ring
// reaches 6.4 cells from the pad, and a waiter already on a valid ring cell
// stays put, so a bot miner (no Dock order, explicitOrder=false) parked on an
// outer ring cell was "too far" on every poll and stayed put on every poll:
// a live ReturnOreTask, a full bin and a free dock, for ever.
describe('a waiter beyond HarvesterTooFarDistance (AC-11, AC-12)', () => {
    /** Ring cell (dx 4, dy 1) around the art QueueingCell (14,21): 5.10 cells from the pad. */
    const FAR = { rx: 18, ry: 22 };

    test('a waiter parked beyond the distance takes the free dock (AC-11)', () => {
        const w = world();
        const unit = w.harvester('H', FAR.rx, FAR.ry);
        const task = startReturn(w, unit);
        let reserved = false;
        // 60 polls = 4 s of retail's 15-frame re-ask: no dock contender exists
        for (let i = 0; i < 60 && !reserved; i++) {
            task.children.length = 0;
            expect(task.onTick(unit)).toBe(false);
            const move = task.children.find((c: any) => c instanceof MoveTask) as any;
            if (move) {
                // it drives to its waiting cell first: arrive there
                unit.tile = move.targetTile;
                unit.moveTrait.lastMoveResult = MoveResult.Success;
            }
            reserved = w.refinery.dockTrait.hasReservedDockForUnit(unit);
        }
        expect(reserved).toBe(true);
        expect(at((firstMove(task) as any).targetTile, PAD)).toBe(true);
    });

    test('the waiting cell is within the distance of the pad (AC-12)', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        // A crowd on every free cell within 5 of the pad except one, (15,24).
        const keep = { rx: 15, ry: 24 };
        for (let rx = 6; rx <= 22; rx++) {
            for (let ry = 14; ry <= 30; ry++) {
                if (rx >= 10 && rx < 14 && ry >= 20 && ry < 23) continue; // foundation
                if (Math.hypot(rx - PAD.rx, ry - PAD.ry) > 5) continue;
                if (EXITS.some((e) => e.rx === rx && e.ry === ry) || (rx === keep.rx && ry === keep.ry)) continue;
                w.harvester('crowd' + rx + ',' + ry, rx, ry).unitOrderTrait.addTask(new WaitTicksTask(1000));
            }
        }
        const unit = w.harvester('H', FAR.rx, FAR.ry);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        const target = (firstMove(task) as any).targetTile;
        expect(Math.hypot(target.rx - PAD.rx, target.ry - PAD.ry)).toBeLessThanOrEqual(5);
        expect(at(target, keep)).toBe(true);
    });
});

describe('a Dock order when every waiting cell is taken', () => {
    test('keeps the chosen refinery and takes its dock once it frees', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        for (let rx = 6; rx <= 22; rx++) {
            for (let ry = 14; ry <= 30; ry++) {
                if (rx >= 10 && rx < 14 && ry >= 20 && ry < 23) continue; // foundation
                if (Math.hypot(rx - PAD.rx, ry - PAD.ry) > 5) continue;
                if (EXITS.some((e) => e.rx === rx && e.ry === ry)) continue;
                w.harvester('crowd' + rx + ',' + ry, rx, ry).unitOrderTrait.addTask(new WaitTicksTask(1000));
            }
        }
        const unit = w.harvester('H', 18, 22);
        const task = new ReturnOreTask(w.game, w.refinery, false, true); // DockOrder: explicitOrder
        unit.unitOrderTrait.addTask(task);
        task.onStart(unit);
        expect(task.onTick(unit)).toBe(false);
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.MovingToRefinery);
        expect(task.children[0]).toBeInstanceOf(WaitTicksTask);
        w.refinery.dockTrait.undockUnit(docked);
        task.children.length = 0;
        expect(task.onTick(unit)).toBe(false);
        expect(w.refinery.dockTrait.hasReservedDockForUnit(unit)).toBe(true);
        expect(at((firstMove(task) as any).targetTile, PAD)).toBe(true);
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

// Task yr-harvester-retail-gaps-chrono-miner (yr-port 5.5ah). Retail puts a Drive on
// top of the Chrono Miner's Teleport for every order and takes it off for one move:
// a miner in radio contact with a refinery, ordered to its pad (UnitClass::
// AssignDestination 0x741970, gamemd.exe.c:685567-685598).
describe('the Chrono Miner warps to the refinery (5.5ah)', () => {
    function chronoMiner(w: ReturnType<typeof world>, rx: number, ry: number) {
        const unit = w.harvester('CMIN', rx, ry);
        unit.rules.teleporter = true;
        unit.rules.locomotor = LocomotorType.Chrono;
        const warps: any[] = [];
        w.game.currentTick = 100;
        Object.assign(unit.moveTrait, {
            moveState: MoveState.ReachedNextWaypoint,
            velocity: { set() {} },
            unreservePathNodes() {},
            teleportUnitToTile(tile: any) { warps.push(tile); unit.tile = tile; this.lastTeleportTick = w.game.currentTick; },
        });
        return { unit, warps };
    }
    /** The return's move, taken at a waypoint: MoveTask.onStart leaves this state. */
    function tickMove(task: any, unit: any) {
        const move = task.children.find((c: any) => c instanceof TeleportMoveToRefineryTask) as any;
        expect(move).toBeInstanceOf(TeleportMoveToRefineryTask);
        return { move, done: move.onTick(unit) };
    }

    for (const [name, rx, ry] of [['one cell from the pad', 14, 21], ['within HarvesterTooFarDistance', 17, 21],
        ['49 cells away', 62, 21]] as const) {
        test(`${name}: warps onto the pad from where it stands (AC-1)`, () => {
            const w = world();
            const { unit, warps } = chronoMiner(w, rx, ry);
            const task = new ReturnOreTask(w.game);
            unit.unitOrderTrait.addTask(task);
            task.onStart(unit);
            expect(task.onTick(unit)).toBe(false);
            expect(tickMove(task, unit).done).toBe(true);
            expect(warps).toEqual([w.tileAt(PAD.rx, PAD.ry)]);
        });
    }

    test('a blocked pad: lands on a waiting cell off the exits, then asks every 15 ticks (AC-2, AC-3)', () => {
        const w = world();
        const blocker = w.harvester('A', PAD.rx, PAD.ry); // on the pad, not docked
        const { unit, warps } = chronoMiner(w, 40, 21);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        expect(tickMove(task, unit).done).toBe(true);
        expect(warps.length).toBe(1);
        const landing = warps[0];
        expect([PAD, ...EXITS].some((cell) => at(landing, cell))).toBe(false);
        expect(Math.hypot(landing.rx - PAD.rx, landing.ry - PAD.ry)).toBeLessThanOrEqual(5);

        task.children.length = 0;
        expect(task.onTick(unit)).toBe(false);
        const second = tickMove(task, unit);
        expect(second.done).toBe(false);
        expect(second.move.children[0]).toBeInstanceOf(WaitTicksTask);
        expect((second.move.children[0] as any).ticks).toBe(15);
        expect(warps.length).toBe(1);

        blocker.tile = w.tileAt(30, 30);
        second.move.children.length = 0;
        expect(second.move.onTick(unit)).toBe(true);
        expect(at(warps[1], PAD)).toBe(true);
    });

    test('a warp at the end of a cell step ends the task (AC-2)', () => {
        const w = world();
        const blocker = w.harvester('A', PAD.rx, PAD.ry);
        const { unit, warps } = chronoMiner(w, 40, 21);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        const move = task.children.find((c: any) => c instanceof TeleportMoveToRefineryTask) as any;
        // Mid-drive: MoveTask re-enters the overridden onTick when the step is done.
        move.path = [{ tile: w.tileAt(38, 21) }, { tile: w.tileAt(39, 21) }];
        unit.moveTrait.moveState = MoveState.Moving;
        unit.moveTrait.locomotor = { tick: () => ({ distance: new Vector3(), done: true }) };
        expect(move.onTick(unit)).toBe(true);
        expect(move.children).toEqual([]);
        expect(warps.length).toBe(1);
        expect(blocker.tile).toBe(w.tileAt(PAD.rx, PAD.ry));
    });

    test('no route and a blocked pad: a Dock order lands it near the refinery (AC-2, AC-5)', () => {
        const w = world();
        w.harvester('A', PAD.rx, PAD.ry);
        const { unit, warps } = chronoMiner(w, 40, 21);
        const home = unit.tile;
        w.setIslands((tile) => (tile === home ? 1 : 2));
        const task = new ReturnOreTask(w.game, w.refinery, false, true);
        unit.unitOrderTrait.addTask(task);
        task.onStart(unit);
        expect(task.onTick(unit)).toBe(false);
        expect(tickMove(task, unit).done).toBe(true);
        expect(Math.hypot(warps[0].rx - PAD.rx, warps[0].ry - PAD.ry)).toBeLessThanOrEqual(5);
    });

    test('no route, a blocked pad and a closed queueing cell: it still lands near the refinery (AC-2, AC-5)', () => {
        const w = world();
        w.harvester('A', PAD.rx, PAD.ry);
        const { unit, warps } = chronoMiner(w, 40, 21);
        const home = unit.tile;
        // A pillbox on the art QueueingCell: no island there.
        w.setIslands((tile) => (tile === home ? 1 : at(tile, { rx: 14, ry: 21 }) ? undefined : 2) as any);
        const task = new ReturnOreTask(w.game, w.refinery, false, true);
        unit.unitOrderTrait.addTask(task);
        task.onStart(unit);
        expect(task.onTick(unit)).toBe(false);
        expect(tickMove(task, unit).done).toBe(true);
        expect(Math.hypot(warps[0].rx - PAD.rx, warps[0].ry - PAD.ry)).toBeLessThanOrEqual(5);
    });

    test('the open Bib column of the refinery is no waiting cell (AC-2)', () => {
        const w = world();
        // Bib=yes opens the last foundation column: the refinery blocks no cell of it.
        const { findObstacles } = w.game.map.terrain;
        w.game.map.terrain.findObstacles = (node: any, unit: any) => findObstacles(node, unit)
            .filter(({ obj }: any) => obj !== w.refinery || node.tile.rx !== PAD.rx);
        w.harvester('A', PAD.rx, PAD.ry);
        // Everything outside the foundation is taken.
        for (let rx = 6; rx <= 22; rx++) {
            for (let ry = 14; ry <= 30; ry++) {
                if (rx >= 10 && rx < 14 && ry >= 20 && ry < 23) continue;
                w.harvester('crowd' + rx + ',' + ry, rx, ry);
            }
        }
        const { unit, warps } = chronoMiner(w, 40, 21);
        const task = startReturn(w, unit);
        expect(task.onTick(unit)).toBe(false);
        expect(tickMove(task, unit).done).toBe(false);
        expect(warps).toEqual([]);
    });

    test.each([
        ['one below the other', { rx: 10, ry: 26 }, { rx: 40, ry: 24 }],
        ['side by side', { rx: 16, ry: 20 }, { rx: 10, ry: 40 }],
    ])('two refineries with blocked pads, %s: it settles beside one (AC-3)', (_name, origin, from) => {
        const w = world();
        const second: any = { ...w.refinery, tile: w.tileAt(origin.rx, origin.ry), centerTile: w.tileAt(origin.rx + 2, origin.ry + 1) };
        second.dockTrait = new DockTrait(second, w.game.map.tiles, 1, [{ x: 0, z: 0 } as any]);
        w.owner.buildings.add(second);
        w.harvester('A', PAD.rx, PAD.ry);
        w.harvester('B', origin.rx + 3, origin.ry + 1);
        const { unit, warps } = chronoMiner(w, from.rx, from.ry);
        const task: any = new ReturnOreTask(w.game);
        // The mock objects have no real world position; rank by the foundation centres.
        task.rangeHelper.distance2 = (a: any, b: any) =>
            (a.tile.rx + 0.5 - b.tile.rx - FOUNDATION.width / 2) ** 2 + (a.tile.ry + 0.5 - b.tile.ry - FOUNDATION.height / 2) ** 2;
        unit.unitOrderTrait.addTask(task);
        task.onStart(unit);
        for (let pass = 0; pass < 8; pass++) {
            w.game.currentTick++;
            expect(task.onTick(unit)).toBe(false);
            tickMove(task, unit);
            task.children.length = 0;
        }
        expect(warps.length).toBe(1);
    });

    test('no route: the automatic return picks no refinery (AC-4)', () => {
        const w = world();
        const { unit, warps } = chronoMiner(w, 16, 21);
        w.setIslands((tile) => (tile === unit.tile ? 1 : 2));
        const task = new ReturnOreTask(w.game);
        unit.unitOrderTrait.addTask(task);
        task.onStart(unit);
        expect(task.onTick(unit)).toBe(true);
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
        expect(warps).toEqual([]);
    });

    test('no route: a Dock order still warps it, also after a busy dock (AC-5)', () => {
        const w = world();
        const docked = w.harvester('A', PAD.rx, PAD.ry);
        w.refinery.dockTrait.dockUnitAt(docked, 0);
        const { unit, warps } = chronoMiner(w, 40, 21);
        const home = unit.tile;
        w.setIslands((tile) => (tile === home ? 1 : 2));
        const task = new ReturnOreTask(w.game, w.refinery, false, true);
        unit.unitOrderTrait.addTask(task);
        task.onStart(unit);
        expect(task.onTick(unit)).toBe(false);
        expect(task.children[0]).toBeInstanceOf(WaitTicksTask);
        w.refinery.dockTrait.undockUnit(docked);
        docked.tile = w.tileAt(30, 30);
        task.children.length = 0;
        expect(task.onTick(unit)).toBe(false);
        expect(tickMove(task, unit).done).toBe(true);
        expect(at(warps[0], PAD)).toBe(true);
    });
});
