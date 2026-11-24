import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { ExitFactoryTask } from '@/game/gameobject/task/move/ExitFactoryTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { Terrain } from '@/game/map/Terrain';
import { FactoryType } from '@/game/rules/TechnoRules';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';

// Task yr-factory-exit-block. ExitFactoryTask heads for the factory's INTERNAL
// rally - a cell of the footprint - and only switches to the player's rally
// point once the unit has passed the factory's impassable columns. It decided
// that with "is the factory a blocker on my cell", which yr-building-impassable-
// scope redefined as "am I off the footprint": on a war factory that can never
// come true from inside, so the tank parked on the exit lane, blocked the next
// one, and the player's rally point was never applied - it is applied nowhere
// else (ExitFactoryTask.ts:88-94 is the only site).

const noopSubscribe = { subscribe: () => {} };
const FOUNDATION = { width: 5, height: 3 };
const ORIGIN = { rx: 10, ry: 20 };

let onStartSpy: any;
let onTickSpy: any;
beforeAll(() => {
    // Under test is ExitFactoryTask's own exit bookkeeping; MoveTask's path
    // machinery wants a whole live game and is exercised elsewhere.
    onStartSpy = spyOn(MoveTask.prototype, 'onStart').mockImplementation(() => {});
    onTickSpy = spyOn(MoveTask.prototype, 'onTick').mockImplementation(() => false);
});
afterAll(() => {
    onStartSpy.mockRestore();
    onTickSpy.mockRestore();
});

function scene(factoryRules: any = {}, factoryType: FactoryType = FactoryType.UnitType) {
    const cells = new Map<string, any>();
    const tileAt = (rx: number, ry: number) => {
        const key = rx + ',' + ry;
        if (!cells.has(key)) {
            cells.set(key, { rx, ry, landType: LandType.Clear, onBridgeLandType: undefined, terrainType: undefined });
        }
        return cells.get(key);
    };
    const squatters: any[] = [];
    const factory: any = {
        tile: tileAt(ORIGIN.rx, ORIGIN.ry),
        isTerrain: () => false,
        isBuilding: () => true,
        isUnit: () => false,
        isDestroyed: false,
        art: { foundation: FOUNDATION },
        factoryTrait: { type: factoryType },
        rules: {
            invisibleInGame: false, leaveRubble: false, gate: false,
            unitRepair: false, bunker: false, weaponsFactory: true, bib: true,
            numberImpassableRows: 1,
            ...factoryRules,
        },
    };
    const occupies = (tile: any) =>
        tile.rx >= ORIGIN.rx && tile.rx < ORIGIN.rx + FOUNDATION.width &&
        tile.ry >= ORIGIN.ry && tile.ry < ORIGIN.ry + FOUNDATION.height;
    const tileOccupation: any = {
        onChange: noopSubscribe,
        getBridgeOnTile: () => undefined,
        getObjectsOnTile: (tile: any) => (occupies(tile) ? [factory] : []),
        getGroundObjectsOnTile: (tile: any) => squatters.filter((u) => u.tile === tile),
        calculateTilesForGameObject: () => {
            const tiles: any[] = [];
            for (let dy = 0; dy < FOUNDATION.height; dy++) {
                for (let dx = 0; dx < FOUNDATION.width; dx++) {
                    tiles.push(tileAt(ORIGIN.rx + dx, ORIGIN.ry + dy));
                }
            }
            return tiles;
        },
        isTileOccupiedBy: (tile: any, obj: any) => obj === factory && occupies(tile),
    };
    const terrain = new Terrain(
        { forEach: () => {} } as any,
        'temperate' as any,
        { isWithinBounds: () => true, onLocalResize: noopSubscribe } as any,
        tileOccupation,
        { getLandRules: () => ({ getSpeedModifier: () => 1 }) } as any,
    );
    const game: any = {
        map: { terrain, tileOccupation, tiles: { getByMapCoords: tileAt } },
        rules: { general: { closeEnough: 3 } },
    };
    return { game, factory, tileAt, squatters };
}

function mover(tile: any, isInfantry = false, orderTrait?: any) {
    return {
        tile,
        isUnit: () => true,
        isInfantry: () => isInfantry,
        rules: { speedType: isInfantry ? SpeedType.Foot : SpeedType.Track },
        moveTrait: { moveState: MoveState.ReachedNextWaypoint },
        unitOrderTrait: orderTrait ?? { getCurrentTask: () => undefined, addTask: () => {}, addTaskNext: () => {} },
    };
}

/** Run the task past the ramp-clearing pass, which costs two ticks. */
function runExit(game: any, factory: any, unit: any, internalRally: any, rallyNode: any) {
    const task: any = new ExitFactoryTask(game, factory, internalRally, rallyNode);
    task.onStart(unit);
    task.onTick(unit);
    task.onTick(unit);
    return task;
}

describe('the exit ends at the rally point, not on the lane (AC-1)', () => {
    test('a tank that has passed the impassable column drops the link and heads for the rally', () => {
        const { game, factory, tileAt } = scene();
        const internalRally = tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1);
        const rallyNode = { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined };
        const task = runExit(game, factory, mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1)), internalRally, rallyNode);
        expect(task.options.ignoredBlockers).toBeUndefined();
        expect(task.targetTile).toBe(rallyNode.tile);
    });

    test('a tank still on the impassable column keeps the link and the internal rally', () => {
        const { game, factory, tileAt } = scene();
        const internalRally = tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1);
        const rallyNode = { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined };
        const task = runExit(game, factory, mover(tileAt(ORIGIN.rx, ORIGIN.ry + 1)), internalRally, rallyNode);
        expect(task.options.ignoredBlockers).toEqual([factory]);
        expect(task.targetTile).toBe(internalRally);
    });

    test('the player rally point is the tile the unit is retargeted to', () => {
        const { game, factory, tileAt } = scene();
        const playerRally = { tile: tileAt(ORIGIN.rx - 6, ORIGIN.ry + 7), onBridge: undefined };
        const task = runExit(game, factory, mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1)),
            tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1), playerRally);
        expect(task.targetTile).toBe(playerRally.tile);
        expect(task.cancellable).toBe(true);
        expect(task.options.closeEnoughTiles).toBe(3);
        expect(task.options.strictCloseEnough).toBe(false);
    });
});

describe('a unit parked on the exit lane is scattered for the next one (AC-2)', () => {
    test('the ramp scan covers the lane and orders the squatter away', () => {
        const { game, factory, tileAt, squatters } = scene();
        const lane = tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1);
        const scattered: any[] = [];
        squatters.push(mover(lane, false, {
            getCurrentTask: () => undefined,
            addTask: (task: any) => scattered.push(task),
            addTaskNext: () => {},
        }));
        const unit = mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1));
        const task: any = new ExitFactoryTask(game, factory, lane,
            { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined });
        task.onStart(unit);
        // The link opens columns 1..4 of the 5x3 footprint - twelve cells.
        expect(task.checkRampTiles.length).toBe(12);
        expect(task.checkRampTiles).toContain(lane);
        task.onTick(unit);
        expect(scattered.length).toBe(1);
    });
});

describe('infantry keeps the pre-scoping rule (AC-3)', () => {
    test('a GI on a keyless barracks footprint holds the link until it is off', () => {
        const { game, factory, tileAt } = scene(
            { weaponsFactory: false, numberImpassableRows: -1 }, FactoryType.InfantryType);
        const internalRally = tileAt(ORIGIN.rx + 4, ORIGIN.ry + 2);
        const rallyNode = { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined };
        const inside: any = new ExitFactoryTask(game, factory, internalRally, rallyNode);
        inside.onTick(mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1), true));
        expect(inside.options.ignoredBlockers).toEqual([factory]);
        const outside: any = new ExitFactoryTask(game, factory, internalRally, rallyNode);
        outside.onTick(mover(tileAt(ORIGIN.rx + 5, ORIGIN.ry + 1), true));
        expect(outside.options.ignoredBlockers).toBeUndefined();
        expect(outside.targetTile).toBe(rallyNode.tile);
    });
});

describe('the exit runs down the door lane, not over the roof (AC-4)', () => {
    test('while the link is held, foundation cells off the exit row are out of the reach of the planner', () => {
        const { game, factory, tileAt } = scene();
        const unit = mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1));
        const task: any = new ExitFactoryTask(game, factory, tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1),
            { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined });
        task.onStart(unit);
        const offLimits = task.getOffLimitsCheck(unit);
        expect(offLimits).toBeDefined();
        // the exit row itself stays open, end to end
        for (let dx = 0; dx < FOUNDATION.width; dx++) {
            expect(offLimits({ tile: tileAt(ORIGIN.rx + dx, ORIGIN.ry + 1) })).toBe(false);
        }
        // the rows above and below it are not routes
        expect(offLimits({ tile: tileAt(ORIGIN.rx + 2, ORIGIN.ry) })).toBe(true);
        expect(offLimits({ tile: tileAt(ORIGIN.rx + 2, ORIGIN.ry + 2) })).toBe(true);
        // and nothing outside the footprint is touched
        expect(offLimits({ tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 7) })).toBe(false);
        expect(offLimits({ tile: tileAt(ORIGIN.rx - 1, ORIGIN.ry) })).toBe(false);
    });

    test('the veto lifts the moment the unit is off the footprint', () => {
        const { game, factory, tileAt } = scene();
        const unit = mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1));
        const task: any = new ExitFactoryTask(game, factory, tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1),
            { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined });
        task.onStart(unit);
        expect(task.getOffLimitsCheck(unit)).toBeDefined();
        unit.tile = tileAt(ORIGIN.rx + 5, ORIGIN.ry + 1);
        expect(task.getOffLimitsCheck(unit)).toBeUndefined();
    });

    test('a barracks exit is not lane-restricted', () => {
        const { game, factory, tileAt } = scene(
            { weaponsFactory: false, bib: false, numberImpassableRows: -1 }, FactoryType.InfantryType);
        const unit = mover(tileAt(ORIGIN.rx, ORIGIN.ry + 2), true);
        const task: any = new ExitFactoryTask(game, factory, tileAt(ORIGIN.rx, ORIGIN.ry + 3),
            { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined });
        task.onStart(unit);
        expect(task.getOffLimitsCheck(unit)).toBeUndefined();
    });
});

describe('a squatter on the ramp restarts its order only when that order can be suspended', () => {
    // Review 2 of yr-berserk-retail-gaps: the ramp scan asked only canResume,
    // while the other two suspend sites (AttackTrait.canOverrideOrder,
    // MoveTask.scatterAhead) also demand a running, cancellable task. A queued
    // order cannot be cancelled (Task.cancel leaves it NotStarted), so its
    // duplicate would run as a second copy behind it.
    const pushOnRamp = (status: TaskStatus, cancellable: boolean) => {
        const { game, factory, tileAt, squatters } = scene();
        const lane = tileAt(ORIGIN.rx + 4, ORIGIN.ry + 1);
        const order = new Task().setCancellable(cancellable);
        order.status = status;
        (order as any).duplicate = () => new Task();
        const next: any[] = [];
        squatters.push(mover(lane, false, {
            getCurrentTask: () => order,
            canResume: () => true,
            addTask: () => {},
            addTaskNext: (task: any) => next.push(task),
        }));
        const task: any = new ExitFactoryTask(game, factory, lane,
            { tile: tileAt(ORIGIN.rx + 9, ORIGIN.ry + 1), onBridge: undefined });
        task.onStart(mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1)));
        task.onTick(mover(tileAt(ORIGIN.rx + 2, ORIGIN.ry + 1)));
        return { order, next };
    };

    test('a running, cancellable order is suspended: duplicate and scatter queued, the order cancelled', () => {
        const { order, next } = pushOnRamp(TaskStatus.Running, true);
        expect(next).toHaveLength(2);
        expect(order.status).toBe(TaskStatus.Cancelling);
    });

    test('an order that has not started is left alone', () => {
        const { order, next } = pushOnRamp(TaskStatus.NotStarted, true);
        expect(next).toHaveLength(0);
        expect(order.status).toBe(TaskStatus.NotStarted);
    });

    test('an order that may not be cancelled is left alone', () => {
        const { order, next } = pushOnRamp(TaskStatus.Running, false);
        expect(next).toHaveLength(0);
        expect(order.status).toBe(TaskStatus.Running);
    });

    // Review 3: a squatter whose order is already winding down (Cancelling)
    // was left on the ramp with nothing queued, so the exit waited on it. It
    // still has to leave: the scatter goes next, with no duplicate, since the
    // order is ending anyway.
    test('an order that is already cancelling gets the scatter queued behind it, and no duplicate', () => {
        const { order, next } = pushOnRamp(TaskStatus.Cancelling, true);
        expect(next).toHaveLength(1);
        expect(next[0]).toBeInstanceOf(ScatterTask);
        expect(order.status).toBe(TaskStatus.Cancelling);
    });
});
