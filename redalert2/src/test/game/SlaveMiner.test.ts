import { describe, expect, test } from 'bun:test';
// HarvesterTrait sits at the head of the task-module import cycle; importing it
// first reproduces the app's load order (see RetailFidelityRound2.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { HarvesterStatus, HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { GatherOrder } from '@/game/order/GatherOrder';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { MoveOrder } from '@/game/order/MoveOrder';
import { OrderUnitsAction } from '@/game/action/OrderUnitsAction';
import { isEnslaved } from '@/game/gameobject/unit/isEnslaved';
import { SequenceReader } from '@/game/art/SequenceReader';
import { SequenceType } from '@/game/art/SequenceType';
import * as sequenceMap from '@/game/gameobject/infantry/sequenceMap';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { PointerType } from '@/engine/type/PointerType';
import { SlaveMinerTrait } from '@/game/gameobject/trait/SlaveMinerTrait';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyBuildStatus } from '@/game/gameobject/trait/interface/NotifyBuildStatus';
import { BuildStatus } from '@/game/gameobject/Building';
import { LandType } from '@/game/type/LandType';
import { findDeployableCell } from '@/game/gameobject/unit/findDeployableCell';
import { canTakeOrders } from '@/game/gameobject/unit/isEnslaved';
import { DefaultActionHandler, ActionFilter } from '@/gui/screen/game/worldInteraction/DefaultActionHandler';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { ObjectType } from '@/engine/type/ObjectType';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { ConstructionWorker } from '@/game/ConstructionWorker';
import { DeployOrder } from '@/game/order/DeployOrder';
import { OrderType } from '@/game/order/OrderType';
import { NotifyOrder } from '@/game/gameobject/trait/interface/NotifyOrder';
import { SpeedType } from '@/game/type/SpeedType';

// Task yr-slave-miner-retail: the Slave Miner economy as retail plays it.

/** A map that is one movement zone: every cell is reachable from every other. */
const oneIsland = { getIslandIdMap: () => ({ get: () => 1 }) };

/** The miner a bare placement search is asked for: one cell, standing on `tile`. */
const standingMiner = (tile: any) => ({ owner: {}, tile, getFoundation: () => ({ width: 1, height: 1 }) });

const gatherGame: any = {
    mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
    map: {
        tileOccupation: { getBridgeOnTile: () => undefined },
        mapBounds: { isWithinBounds: () => true },
        tiles: { getByMapCoords: (rx: number, ry: number) => (ry === 0 && rx === 11 ? { rx, ry } : undefined) },
        terrain: oneIsland,
    },
    rules: {
        general: { harvesterLoadRate: 2, harvesterDumpRate: 0.016, slaveMinerShortScan: 8, tiberiumShortScan: 11, tiberiumLongScan: 41 },
    },
    getConstructionWorker: () => ({ canPlaceAt: () => true }),
};

const oreTarget = () => ({ isOre: true, tile: { rx: 10, ry: 0 }, obj: undefined });

// [SMIN]: DeploysInto=YAREFN, Enslaves=SLAV, no Harvester=yes -> no harvesterTrait.
const slaveMiner = (overrides: any = {}) => ({
    isVehicle: () => true,
    isInfantry: () => false,
    isBuilding: () => false,
    owner: {},
    tile: { rx: 11, ry: 0 },
    getFoundation: () => ({ width: 1, height: 1 }),
    rules: { resourceGatherer: true, resourceDestination: true, deploysInto: 'YAREFN' },
    moveTrait: { isDisabled: () => false },
    ...overrides,
});

// A Chrono Miner mines by itself: Harvester=yes, no Enslaves.
const oreMiner = (overrides: any = {}) => ({
    isVehicle: () => true,
    isInfantry: () => false,
    isBuilding: () => false,
    owner: {},
    rules: { harvester: true },
    harvesterTrait: { isEmpty: () => true },
    moveTrait: { isDisabled: () => false },
    ...overrides,
});

describe('AC-1 the slave miner takes a harvest order', () => {
    const order = (source: any, target: any = oreTarget()) => {
        const gatherOrder = new GatherOrder(gatherGame);
        gatherOrder.set(source, target);
        return gatherOrder;
    };

    test('an Enslaves vehicle over ore is a valid gather target with the harvest cursor', () => {
        const gatherOrder = order(slaveMiner());
        expect(gatherOrder.isValid()).toBe(true);
        expect(gatherOrder.getPointerType(false)).toBe(PointerType.AttackNoRange);
        expect(gatherOrder.getPointerType(true)).toBe(PointerType.AttackMini);
    });

    test('the miner drives to the patch and deploys instead of mining itself', () => {
        const tasks = order(slaveMiner()).process();
        expect(tasks.map((task: any) => task.constructor)).toEqual([MoveTask, DeployIntoTask]);
        // Where the clicked cell would hold the building, that is where it
        // goes; the ore-cell case the user hit is AC-R2 below.
        expect((tasks[0] as any).targetTile).toEqual({ rx: 10, ry: 0 });
    });

    test('an ordinary harvester still gets a GatherOreTask', () => {
        const tasks = order(oreMiner()).process();
        expect(tasks.map((task: any) => task.constructor)).toEqual([GatherOreTask]);
    });

    test('a miner that cannot deploy, or one over bare ground, is not a gather target', () => {
        expect(order(slaveMiner({ rules: { resourceGatherer: true, resourceDestination: true } })).isValid()).toBe(false);
        expect(order(slaveMiner(), { isOre: false, tile: {}, obj: undefined }).isValid()).toBe(false);
        expect(order(slaveMiner({ moveTrait: { isDisabled: () => true } })).isValid()).toBe(false);
    });
});

describe('AC-2 / AC-3 enslaved slaves take no orders', () => {
    const player = { name: 'yuri' };
    const slave = (owner: any = player, slaveOwnerMiner?: any) => ({
        name: 'SLAV',
        owner,
        slaveOwnerMiner,
        rules: { slaved: true, spawned: false },
        isDestroyed: false,
        isCrashing: false,
        isDisposed: false,
        warpedOutTrait: { isActive: () => false },
    });
    const orderedUnits = (units: any[]) => {
        const orderFactory = {
            create: () => {
                const order: any = {
                    targetOptional: true,
                    singleSelectionRequired: false,
                    set(sourceObject: any, target: any) {
                        order.sourceObject = sourceObject;
                        order.target = target;
                        return order;
                    },
                    isValid: () => true,
                    isAllowed: () => true,
                };
                return order;
            },
        };
        const orderActionContext = {
            getOrCreateSelection: () => ({ getSelectedUnits: () => units }),
        };
        const action = new OrderUnitsAction({} as any, {} as any, orderActionContext, orderFactory);
        return (action as any).validateOrders(player).map((order: any) => order.sourceObject);
    };

    test('a slave owned by a live miner is dropped from the order batch', () => {
        const miner = { isDestroyed: false, isSpawned: true };
        const enslaved = slave(player, miner);
        const free = slave();
        expect(orderedUnits([enslaved, free])).toEqual([free]);
    });

    test('a slave freed by undeploy or by the miner dying is orderable again', () => {
        const undeployed = slave(player, undefined);
        const bereaved = slave(player, { isDestroyed: true, isSpawned: false });
        const unspawned = slave(player, { isDestroyed: false, isSpawned: false });
        expect(orderedUnits([undeployed, bereaved, unspawned]))
            .toEqual([undeployed, bereaved, unspawned]);
    });

    test('isEnslaved is true only while the owning miner is alive and on the map', () => {
        expect(isEnslaved({ slaveOwnerMiner: { isDestroyed: false, isSpawned: true } })).toBe(true);
        expect(isEnslaved({ slaveOwnerMiner: { isDestroyed: true, isSpawned: true } })).toBe(false);
        expect(isEnslaved({ slaveOwnerMiner: { isDestroyed: false, isSpawned: false } })).toBe(false);
        expect(isEnslaved({ slaveOwnerMiner: undefined })).toBe(false);
    });
});

describe('AC-4 the slave digs and carries', () => {
    test('SequenceReader reads Shovel and Carry from [SlaveSequence]', () => {
        // artmd.ini [SlaveSequence]: Shovel=116,6,6 / Carry=228,6,6
        const sequences = new SequenceReader().readIni(new Map([
            ['Walk', '8,6,6'],
            ['Shovel', '116,6,6'],
            ['Carry', '228,6,6'],
        ]));
        expect(sequences.get(SequenceType.Shovel))
            .toMatchObject({ startFrame: 116, frameCount: 6, facingMult: 6 });
        expect(sequences.get(SequenceType.Carry))
            .toMatchObject({ startFrame: 228, frameCount: 6, facingMult: 6 });
    });

    const available = [SequenceType.Ready, SequenceType.Walk, SequenceType.FireUp,
        SequenceType.Shovel, SequenceType.Carry];
    const find = (isMoving: boolean, isFiring: boolean, harvest: any, sequences = available) =>
        sequenceMap.findSequence(ZoneType.Ground, StanceType.None, isMoving, isFiring, false, sequences, harvest);

    test('harvesting plays Shovel, moving loaded plays Carry', () => {
        expect(find(false, false, { isHarvesting: true, isCarrying: false })).toBe(SequenceType.Shovel);
        expect(find(true, false, { isHarvesting: false, isCarrying: true })).toBe(SequenceType.Carry);
    });

    test('an empty walk stays Walk and firing still wins', () => {
        expect(find(true, false, { isHarvesting: false, isCarrying: false })).toBe(SequenceType.Walk);
        expect(find(false, false, { isHarvesting: false, isCarrying: false })).toBe(SequenceType.Ready);
        expect(find(true, true, { isHarvesting: true, isCarrying: true })).toBe(SequenceType.FireUp);
    });

    test('infantry without the sequences falls back to the plain walk cycle', () => {
        const plain = [SequenceType.Ready, SequenceType.Walk, SequenceType.FireUp];
        expect(find(false, false, { isHarvesting: true, isCarrying: false }, plain)).toBe(SequenceType.Ready);
        expect(find(true, false, { isHarvesting: false, isCarrying: true }, plain)).toBe(SequenceType.Walk);
    });

    test('HarvesterTrait reports the two states the renderable needs', () => {
        const trait: any = new HarvesterTrait(20);
        expect(trait.isHarvesting()).toBe(false);
        expect(trait.isEmpty()).toBe(true);
        trait.status = HarvesterStatus.Harvesting;
        trait.ore = 3;
        expect(trait.isHarvesting()).toBe(true);
        expect(trait.isEmpty()).toBe(false);
    });
});

describe('AC-5 a deployed miner whose ore ran out relocates', () => {
    // Retail SlaveManagerClass::ProcessDeployAction 0x6AFD60 case 5: the MASTER
    // scans SlaveMinerShortScan for ore, and on finding none scans
    // SlaveMinerLongScan for a spot at least SlaveMinerScanCorrection cells
    // better, then QueueMission(19 = Selling) on itself -> undeploy -> drive ->
    // redeploy. The slaves never report anything; see
    // kflow/wiki/hypothesis-slave-miner-relocation.md.
    const world = (oreColumns: number[]) => {
        const row = new Map<number, any>();
        const tiles = {
            getByMapCoords: (rx: number, ry: number) => {
                if (ry !== 0 || rx < 0 || rx > 60) {
                    return undefined;
                }
                if (!row.has(rx)) {
                    row.set(rx, {
                        rx, ry: 0, z: 0,
                        landType: oreColumns.includes(rx) ? LandType.Tiberium : LandType.Clear,
                    });
                }
                return row.get(rx);
            },
        };
        return {
            tiles,
            game: {
                currentTick: 10,
                rules: { general: { slaveMinerShortScan: 8, slaveMinerLongScan: 48, slaveMinerScanCorrection: 3 } },
                map: { tiles, mapBounds: { isWithinBounds: () => true }, terrain: oneIsland },
                // An ore cell carries an overlay, so no building may stand on it —
                // the real ConstructionWorker.isTileBuildable refuses it.
                getConstructionWorker: () => ({
                    canPlaceAt: (_name: string, tile: any) => tile.landType !== LandType.Tiberium,
                }),
            },
        };
    };
    const run = (oreColumns: number[], overrides: any = {}) => {
        const { tiles, game } = world(oreColumns);
        const queued: any[] = [];
        const building: any = {
            name: 'YAREFN',
            tile: tiles.getByMapCoords(0, 0),
            getFoundation: () => ({ width: 1, height: 1 }),
            buildStatus: BuildStatus.Ready,
            rules: { enslaves: 'SLAV', undeploysInto: 'SMIN' },
            owner: { isCombatant: () => true },
            unitOrderTrait: { hasTasks: () => false, addTasks: (...tasks: any[]) => queued.push(...tasks) },
            ...overrides,
        };
        Object.assign(game, overrides.game ?? {});
        new SlaveMinerTrait()[NotifyTick.onTick](building, game);
        return queued;
    };

    test('ore still inside the short scan keeps the miner where it is', () => {
        expect(run([3])).toEqual([]);
    });

    test('no ore in the short scan and ore in the long scan queues undeploy, move, deploy', () => {
        const queued = run([20]);
        expect(queued.map((task: any) => task.constructor))
            .toEqual([UndeployIntoTask, MoveTask, DeployIntoTask]);
        expect((queued[1] as any).targetTile.rx).toBe(21);
    });

    test('it parks beside the patch, never on an ore cell', () => {
        const queued = run([20, 21]);
        expect((queued[1] as any).targetTile.rx).toBe(19);
    });

    test('a patch that is not SlaveMinerScanCorrection cells better is not worth getting up for', () => {
        const shortScan = { game: { rules: { general: { slaveMinerShortScan: 2, slaveMinerLongScan: 48, slaveMinerScanCorrection: 3 } } } };
        // ore at 4: outside the 2-cell short scan, but parking at 3 is only
        // three cells closer than standing at 0, which retail calls not worth it.
        expect(run([4], shortScan)).toEqual([]);
        expect(run([12], shortScan).map((task: any) => task.constructor))
            .toEqual([UndeployIntoTask, MoveTask, DeployIntoTask]);
    });

    test('no ore anywhere within the long scan leaves it alone', () => {
        expect(run([])).toEqual([]);
    });

    test('the decision runs on the retail ten-tick gate, and never while busy', () => {
        expect(run([20], { game: { currentTick: 13 } })).toEqual([]);
        expect(run([20], { unitOrderTrait: { hasTasks: () => true, isOnlyAttacking: () => false, addTasks: () => undefined } })).toEqual([]);
        expect(run([20], { buildStatus: BuildStatus.BuildUp })).toEqual([]);
        expect(run([20], { rules: { enslaves: 'SLAV' } })).toEqual([]);
    });
});

// --- rework round 1 -----------------------------------------------------
// User, live check: the harvest cursor appeared only for the mobile SMIN, and
// the ordered miner drove onto the clicked ore cell, where the ore overlay left
// it unable to deploy.

const oreRow = (oreColumns: number[]) => {
    const row = new Map<number, any>();
    return {
        getByMapCoords: (rx: number, ry: number) => {
            if (ry !== 0 || rx < 0 || rx > 60) {
                return undefined;
            }
            if (!row.has(rx)) {
                row.set(rx, {
                    rx, ry: 0, z: 0,
                    landType: oreColumns.includes(rx) ? LandType.Tiberium : LandType.Clear,
                });
            }
            return row.get(rx);
        },
    };
};

const orderGame = (tiles: any, shortScan = 8): any => ({
    mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
    map: { tiles, mapBounds: { isWithinBounds: () => true }, terrain: oneIsland },
    rules: {
        general: { harvesterLoadRate: 2, harvesterDumpRate: 0.016, slaveMinerShortScan: shortScan, tiberiumShortScan: 11, tiberiumLongScan: 41 },
        getObject: () => ({ name: 'YAREFN', type: ObjectType.Building }),
    },
    // The real ConstructionWorker refuses an ore cell: the overlay is a ground
    // object and isTileBuildable rejects it.
    getConstructionWorker: () => ({
        canPlaceAt: (_name: string, tile: any) => tile.landType !== LandType.Tiberium,
    }),
});

describe('rework AC-R1 the DEPLOYED miner takes the harvest order too', () => {
    const tiles = oreRow([20]);
    const game = orderGame(tiles);
    const deployedMiner = (overrides: any = {}) => ({
        name: 'YAREFN',
        isVehicle: () => false,
        isInfantry: () => false,
        isBuilding: () => true,
        owner: {},
        tile: tiles.getByMapCoords(40, 0),
        getFoundation: () => ({ width: 1, height: 1 }),
        rules: { resourceGatherer: true, resourceDestination: true, undeploysInto: 'SMIN' },
        ...overrides,
    });
    const order = (source: any, target?: any) => {
        const gatherOrder = new GatherOrder(game);
        gatherOrder.set(source, target ?? { isOre: true, tile: tiles.getByMapCoords(20, 0), obj: undefined });
        return gatherOrder;
    };

    test('ore under the cursor is a valid gather target with the harvest cursor', () => {
        const gatherOrder = order(deployedMiner());
        expect(gatherOrder.isValid()).toBe(true);
        expect(gatherOrder.getPointerType(false)).toBe(PointerType.AttackNoRange);
    });

    test('it packs up, drives and redeploys - the same sequence the relocation uses', () => {
        const tasks = order(deployedMiner()).process();
        expect(tasks.map((task: any) => task.constructor))
            .toEqual([UndeployIntoTask, MoveTask, DeployIntoTask]);
        expect((tasks[1] as any).targetTile.rx).toBe(21);
    });

    test('a building that cannot undeploy, or gathers no resources, is not a gather target', () => {
        expect(order(deployedMiner({ rules: { resourceGatherer: true, resourceDestination: true } })).isValid()).toBe(false);
        expect(order(deployedMiner({ rules: { resourceDestination: true, undeploysInto: 'SMIN' } })).isValid()).toBe(false);
        expect(order(deployedMiner({ rules: { resourceGatherer: true, undeploysInto: 'SMIN' } })).isValid()).toBe(false);
        expect(order(deployedMiner(), { isOre: false, tile: tiles.getByMapCoords(20, 0), obj: undefined }).isValid())
            .toBe(false);
    });
});

describe('rework AC-R2 the ordered miner parks where it can deploy', () => {
    const miner = (tiles: any) => ({
        name: 'SMIN',
        isVehicle: () => true,
        isInfantry: () => false,
        isBuilding: () => false,
        owner: {},
        rules: { resourceGatherer: true, resourceDestination: true, deploysInto: 'YAREFN' },
        moveTrait: { isDisabled: () => false },
        tile: tiles.getByMapCoords(0, 0),
        getFoundation: () => ({ width: 1, height: 1 }),
    });
    const destinationFor = (oreColumns: number[], clicked: number, shortScan?: number) => {
        const tiles = oreRow(oreColumns);
        const game = orderGame(tiles, shortScan);
        const gatherOrder = new GatherOrder(game);
        gatherOrder.set(miner(tiles), { isOre: true, tile: tiles.getByMapCoords(clicked, 0), obj: undefined });
        const tasks = gatherOrder.process();
        expect(tasks.map((task: any) => task.constructor)).toEqual([MoveTask, DeployIntoTask]);
        return (tasks[0] as any).targetTile;
    };

    test('the destination is the deployable cell beside the patch, not the ore cell itself', () => {
        expect(destinationFor([20], 20).rx).toBe(21);
    });

    test('it steps past a cell that is ore as well', () => {
        expect(destinationFor([20, 21], 20).rx).toBe(19);
    });

    test('with nowhere deployable in range it still drives at the patch', () => {
        expect(destinationFor([20], 20, 0).rx).toBe(20);
    });
});

describe('rework AC-R3 a deploy that lands on an unusable cell tries again nearby', () => {
    const tiles = oreRow([20]);
    const game = orderGame(tiles);
    const unit = (rx: number, overrides: any = {}) => ({
        name: 'SMIN',
        isVehicle: () => true,
        isBuilding: () => false,
        owner: {},
        rules: { deploysInto: 'YAREFN' },
        tile: tiles.getByMapCoords(rx, 0),
        getFoundation: () => ({ width: 1, height: 1 }),
        ...overrides,
    });

    test('standing on ore, it moves to the nearest deployable cell instead of giving up', () => {
        const task: any = new DeployIntoTask(game, 8);
        const stranded = unit(20);
        expect(task.onTick(stranded)).toBe(false);
        expect(task.children.map((child: any) => child.constructor)).toEqual([MoveTask]);
        expect(task.children[0].targetTile.rx).toBe(21);
    });

    test('it gives up rather than shuffling forever', () => {
        const task: any = new DeployIntoTask(game, 8);
        const stranded = unit(20);
        for (let i = 0; i < DeployIntoTask.MAX_PLACEMENT_ATTEMPTS; i++) {
            expect(task.onTick(stranded)).toBe(false);
        }
        expect(task.onTick(stranded)).toBe(true);
    });

    test('a deploy with no retry radius keeps the old give-up behaviour', () => {
        const task: any = new DeployIntoTask(game);
        // An infested vehicle makes MorphIntoTask bail on its own first check,
        // which is proof the retry branch did not intercept the tick.
        const infested = unit(20, {
            parasiteableTrait: { isInfested: () => true, beingBoarded: false },
        });
        game.getUnitSelection = () => ({
            isSelected: () => false,
            getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
        });
        task.onStart(infested);
        expect(task.onTick(infested)).toBe(true);
        expect(task.children.filter((child: any) => child instanceof MoveTask)).toEqual([]);
    });
});

describe('rework AC-R4 findDeployableCell is the single placement search', () => {
    const tiles = oreRow([20]);
    const game = orderGame(tiles);

    test('it answers with the cell itself when that cell is deployable', () => {
        expect(findDeployableCell(game, standingMiner(tiles.getByMapCoords(0, 0)), 'YAREFN', tiles.getByMapCoords(5, 0), 8)?.rx).toBe(5);
    });

    test('it answers with the nearest deployable neighbour otherwise', () => {
        expect(findDeployableCell(game, standingMiner(tiles.getByMapCoords(0, 0)), 'YAREFN', tiles.getByMapCoords(20, 0), 8)?.rx).toBe(21);
    });

    test('it answers with nothing when the radius holds no deployable cell', () => {
        expect(findDeployableCell(game, standingMiner(tiles.getByMapCoords(0, 0)), 'YAREFN', tiles.getByMapCoords(20, 0), 0)).toBeUndefined();
    });
});

describe('rework AC-R5 a miner whose slaves were killed makes new ones', () => {
    // Retail [SMIN]/[YAREFN] SlaveRegenRate=500: the manager reloads a timer
    // with it and puts one slave back when it runs out, never past SlavesNumber.
    const workforce = (overrides: any = {}) => {
        const tiles = oreRow([]);
        const spawned: any[] = [];
        const owner = { isCombatant: () => true, isNeutral: false, removeOwnedObject: () => undefined };
        const context: any = {
            currentTick: 1,
            rules: {
                hasObject: () => true,
                getObject: () => ({ name: 'SLAV', speedType: 0 }),
                general: { slaveMinerShortScan: 8, slaveMinerLongScan: 48, slaveMinerScanCorrection: 3 },
            },
            map: {
                tiles,
                mapBounds: { isWithinBounds: () => true },
                terrain: { ...oneIsland, getPassableSpeed: () => 1, findObstacles: () => [] },
            },
            getWorld: () => ({ getAllObjects: () => [] }),
            createUnitForPlayer: (rules: any) => ({
                name: 'SLAV', rules, owner,
                isSpawned: false, isDestroyed: false, isDisposed: false,
                isInfantry: () => true,
                dispose: () => undefined,
            }),
            spawnObject: (slave: any) => {
                slave.isSpawned = true;
                spawned.push(slave);
            },
        };
        const building: any = {
            id: 1,
            name: 'YAREFN',
            tile: tiles.getByMapCoords(40, 0),
            getFoundation: () => ({ width: 1, height: 1 }),
            buildStatus: BuildStatus.Ready,
            owner,
            rules: { enslaves: 'SLAV', slavesNumber: 5, slaveRegenRate: 500, ...overrides },
            unitOrderTrait: { hasTasks: () => false, addTasks: () => undefined },
        };
        const trait: any = new SlaveMinerTrait();
        trait[NotifyBuildStatus.onStatusChange](BuildStatus.BuildUp, building, context);
        const alive = () => spawned.filter((slave: any) => !slave.isDestroyed).length;
        const tick = (times: number) => {
            for (let i = 0; i < times; i++) {
                trait[NotifyTick.onTick](building, context);
            }
        };
        return { alive, tick, spawned, building };
    };

    test('the miner starts with a full workforce and keeps it', () => {
        const { alive, tick } = workforce();
        expect(alive()).toBe(5);
        tick(2000);
        expect(alive()).toBe(5);
    });

    test('one killed slave is replaced after SlaveRegenRate ticks, not before', () => {
        const { alive, tick, spawned } = workforce();
        spawned[0].isDestroyed = true;
        expect(alive()).toBe(4);
        tick(499);
        expect(alive()).toBe(4);
        tick(1);
        expect(alive()).toBe(5);
    });

    test('a wiped-out workforce comes back all at once, one timer per empty slot', () => {
        // Retail arms a RespawnTimer on every emptied SlaveControl node and they
        // run in parallel, so five deaths in one moment are five births in one
        // moment - not a queue.
        const { alive, tick, spawned } = workforce();
        spawned.forEach((slave: any) => { slave.isDestroyed = true; });
        expect(alive()).toBe(0);
        tick(499);
        expect(alive()).toBe(0);
        tick(1);
        expect(alive()).toBe(5);
        tick(2000);
        expect(alive()).toBe(5);
    });

    test('deaths at different moments respawn on their own schedules', () => {
        const { alive, tick, spawned } = workforce();
        spawned[0].isDestroyed = true;
        tick(200);
        spawned[1].isDestroyed = true;
        // The first death's timer runs out here (200 + 300), the second's has
        // only reached 300 of its own 500.
        tick(300);
        expect(alive()).toBe(4);
        tick(199);
        expect(alive()).toBe(4);
        tick(1);
        expect(alive()).toBe(5);
    });

    test('a slave taken away by another owner counts as missing', () => {
        const { alive, tick, spawned } = workforce();
        spawned[0].owner = { name: 'someone else' };
        tick(500);
        expect(alive()).toBe(6);
    });

    test('without SlaveRegenRate nothing is regenerated', () => {
        const { alive, tick, spawned } = workforce({ slaveRegenRate: 0 });
        spawned[0].isDestroyed = true;
        tick(5000);
        expect(alive()).toBe(4);
    });
});

describe('rework AC-R6 an enslaved slave offers no action at all', () => {
    // Retail [SLAV]: "the only thing the player can do to an enslaved slave is
    // select it". Dropping the order in the action filter was not enough - the
    // cursor pipeline and the order voice never asked, so the player saw a move
    // cursor and heard SlaveFreedMove for an order that was then thrown away.
    const slave = (slaveOwnerMiner?: any) => ({
        name: 'SLAV',
        owner: { name: 'yuri' },
        slaveOwnerMiner,
        rules: { slaved: true, spawned: false, voiceMove: 'SlaveFreedMove', voiceAttack: 'SlaveFreedAttackCommand' },
        isDestroyed: false,
        isCrashing: false,
        isDisposed: false,
        warpedOutTrait: { isActive: () => false },
    });
    const liveMiner = { isDestroyed: false, isSpawned: true };

    const actionFor = (unit: any) => {
        const player = unit.owner;
        const handler: any = new DefaultActionHandler({}, player, {}, { tileOccupation: { getBridgeOnTile: () => undefined } });
        const selectStub: any = {
            setForce: () => selectStub,
            setTypeSelect: () => selectStub,
            isValidTarget: () => false,
        };
        const orderStub: any = {
            orderType: 1,
            minimapAllowed: true,
            singleSelectionRequired: false,
            set: () => orderStub,
            isValid: () => true,
        };
        handler.selectAction = selectStub;
        handler.defaultActions = [orderStub];
        return handler.getDefaultAction(unit, [unit], { gameObject: undefined, tile: { rx: 1, ry: 1, z: 0 } }, ActionFilter.All, false, false, undefined, false);
    };

    test('the cursor pipeline offers an order to a free slave and none to an enslaved one', () => {
        expect(actionFor(slave())).toBeDefined();
        expect(actionFor(slave(liveMiner))).toBeUndefined();
    });

    test('the order voice stays silent for an enslaved slave', () => {
        const played: string[] = [];
        const handler: any = Object.create(SoundHandler.prototype);
        handler.sound = { play: (name: string) => played.push(name) };
        handler.lastFeedbackTime = undefined;
        handler.handleOrderPushed(slave(liveMiner), 1, 1);
        expect(played).toEqual([]);
        handler.lastFeedbackTime = undefined;
        handler.handleOrderPushed(slave(), 1, 1);
        expect(played).toEqual(['SlaveFreedMove']);
    });

    test('canTakeOrders is the one predicate both pipelines ask', () => {
        expect(canTakeOrders(slave())).toBe(true);
        expect(canTakeOrders(slave(liveMiner))).toBe(false);
        expect(canTakeOrders({ rules: { spawned: true } })).toBe(false);
    });
});

// --- rework round 2 -----------------------------------------------------
// User, live check: after harvest-ordering the miner onto ore in another area,
// the slaves keep running to the old patch. The slaves are generic harvesters
// and a generic harvester remembers its ore site, so a relocated miner
// inherited a workforce still walking to the patch it had left.
// Retail has no such memory: SlaveManagerClass limboes a slave inside the
// master after every delivery and unlimboes it beside the master
// (ProcessSlaves 0x6AF6C0 case 4 -> 5, unlimbo pass 0x6B04C0), so every scan
// starts from the master's current cell.

const gatherWorld = (tiles: any): any => ({
    map: {
        tiles,
        mapBounds: { isWithinBounds: () => true },
        tileOccupation: { getBridgeOnTile: () => undefined },
        terrain: {
            getPassableSpeed: () => 1,
            getIslandIdMap: () => ({ get: () => 1 }),
            findObstacles: () => [],
        },
        // Every scanned ring scores its cells by bails x Value (SPEC-HARV-29),
        // so a Tiberium cell carries the ore overlay its land type implies.
        getObjectsOnTile: (tile: any) => (tile.landType === LandType.Tiberium ? [{
            isOverlay: () => true,
            isTiberium: () => true,
            traits: { get: () => ({ getBailCount: () => 1, getTiberiumType: () => 0 }) },
        }] : []),
    },
    rules: {
        general: { harvesterLoadRate: 2, harvesterDumpRate: 0.016, closeEnough: 2, tiberiumShortScan: 6, tiberiumLongScan: 51, slaveMinerSlaveScan: 14 },
        getTiberium: () => ({ value: 25 }),
    },
});

describe('rework AC-R7 the workforce follows the miner to its new patch', () => {
    // Ore at 5 (the patch the miner left) and at 45 (the patch it drove to).
    const tiles = oreRow([5, 45]);
    const world = gatherWorld(tiles);
    const yuri = { name: 'yuri', buildings: [], isCombatant: () => true, isNeutral: false };
    const minerAt = (rx: number) => ({
        name: 'YAREFN',
        tile: tiles.getByMapCoords(rx, 0),
        isSpawned: true,
        isDestroyed: false,
    });

    const harvesterAt = (rx: number, remembered: number, overrides: any = {}) => ({
        name: 'SLAV',
        owner: yuri,
        rules: { slaved: true, speedType: 0 },
        tile: tiles.getByMapCoords(rx, 0),
        onBridge: undefined,
        isSpawned: true,
        isDestroyed: false,
        isDisposed: false,
        isInfantry: () => true,
        harvesterTrait: {
            status: HarvesterStatus.MovingToOreSite,
            lastOreSite: tiles.getByMapCoords(remembered, 0),
            lastGatherExplicit: false,
            isEmpty: () => true,
            isFull: () => false,
        },
        unitOrderTrait: { getTasks: () => [] },
        ...overrides,
    });

    /** Runs one gather tick and returns the column the unit was sent to. */
    const gatherDestination = (unit: any, task?: any) => {
        const gather: any = task ?? new GatherOreTask(world);
        gather.onStart(unit);
        expect(gather.onTick(unit)).toBe(false);
        const move = gather.children.find((child: any) => child instanceof MoveTask);
        return move.targetTile.rx;
    };

    test('an enslaved slave searches from its miner, not from the site it remembers', () => {
        // Standing beside the old patch it remembers, owned by a miner that has
        // redeployed 39 cells away next to the new one.
        const slave = harvesterAt(6, 5, { slaveOwnerMiner: minerAt(44) });
        expect(gatherDestination(slave)).toBe(45);
    });

    test('a freed slave and an ordinary harvester still go back to the site they remember', () => {
        // isEnslaved is the gate: no live miner owns these, so the generic
        // "return to the patch you were working" behaviour is untouched.
        expect(gatherDestination(harvesterAt(6, 5))).toBe(5);
        expect(gatherDestination(harvesterAt(6, 5, {
            slaveOwnerMiner: { isSpawned: false, isDestroyed: false },
        }))).toBe(5);
        expect(gatherDestination(harvesterAt(44, 5, { rules: { harvester: true, speedType: 0 } }))).toBe(5);
    });

    /** Redeploys a miner at `rx` and lets it adopt the orphans it finds. */
    const adopt = (rx: number, orphans: any[]) => {
        const context: any = gatherWorld(tiles);
        Object.assign(context.rules, {
            hasObject: () => true,
            getObject: () => ({ name: 'SLAV', speedType: 0 }),
        });
        context.getWorld = () => ({ getAllObjects: () => orphans });
        const building: any = {
            id: 1,
            name: 'YAREFN',
            tile: tiles.getByMapCoords(rx, 0),
            getFoundation: () => ({ width: 1, height: 1 }),
            buildStatus: BuildStatus.Ready,
            isSpawned: true,
            isDestroyed: false,
            owner: yuri,
            // One slot, filled by the orphan, so nothing is spawned on top.
            rules: { enslaves: 'SLAV', slavesNumber: 1 },
        };
        new SlaveMinerTrait()[NotifyBuildStatus.onStatusChange](BuildStatus.BuildUp, building, context);
        return building;
    };

    const recordingOrderTrait = () => {
        const trait: any = {
            cancelCount: 0,
            queued: [] as any[],
            cancelAllTasks: () => { trait.cancelCount++; },
            addTask: (task: any) => trait.queued.push(task),
            getTasks: () => [],
        };
        return trait;
    };

    test('adoption restarts an empty slave that was gathering at the old patch', () => {
        const orderTrait = recordingOrderTrait();
        const slave = harvesterAt(6, 5, { unitOrderTrait: orderTrait });
        const miner = adopt(44, [slave]);

        expect(slave.slaveOwnerMiner).toBe(miner);
        // Retail's Guard sweep (0x6B0490) at the end of PackingUp: the run the
        // slave had already committed to is dropped, and the fresh one starts
        // from the miner - the task it was running still held the old tile.
        expect(orderTrait.cancelCount).toBe(1);
        expect(orderTrait.queued.map((task: any) => task.constructor)).toEqual([GatherOreTask]);
        expect(gatherDestination(slave, orderTrait.queued[0])).toBe(45);
    });

    test('a loaded slave keeps its return trip instead of being sent back out', () => {
        const orderTrait = recordingOrderTrait();
        const slave = harvesterAt(6, 5, { unitOrderTrait: orderTrait });
        slave.harvesterTrait.isEmpty = () => false;
        adopt(44, [slave]);

        expect(orderTrait.cancelCount).toBe(0);
        expect(orderTrait.queued).toEqual([]);
    });
});

// --- rework round 3 -----------------------------------------------------
// The owner expected a Slave Miner leaving the factory to go and farm by itself
// instead of waiting for an order. Retail agrees, on a delay:
// UnitClass::Mission_Guard 0x740810 polls SlaveManagerClass::ShouldWakeUpNow 0x6B1020 once the miner has
// held Guard for [General]SlaveMinerKickFrameDelay (150) frames.

describe('AC-8 a mobile Slave Miner puts itself back to work', () => {
    const mobile = (oreColumns: number[], overrides: any = {}, startRx = 0) => {
        const tiles = oreRow(oreColumns);
        const game: any = {
            rules: {
                general: {
                    slaveMinerShortScan: 8,
                    slaveMinerLongScan: 48,
                    slaveMinerScanCorrection: 3,
                    slaveMinerKickFrameDelay: 150,
                },
            },
            map: { tiles, mapBounds: { isWithinBounds: () => true }, terrain: oneIsland },
            getConstructionWorker: () => ({
                canPlaceAt: (_name: string, tile: any) => tile.landType !== LandType.Tiberium,
            }),
        };
        const queued: any[] = [];
        const state = { busy: false };
        const unit: any = {
            name: 'SMIN',
            isVehicle: () => true,
            tile: tiles.getByMapCoords(startRx, 0),
            getFoundation: () => ({ width: 1, height: 1 }),
            rules: { enslaves: 'SLAV', deploysInto: 'YAREFN' },
            owner: { isCombatant: () => true, isAi: false },
            moveTrait: { isDisabled: () => false },
            unitOrderTrait: {
                hasTasks: () => state.busy,
                getTasks: () => (state.busy ? [new Task()] : []),
                addTasks: (...tasks: any[]) => queued.push(...tasks),
            },
            ...overrides,
        };
        const trait: any = new SlaveMinerTrait();
        const tick = (count: number) => {
            for (let i = 0; i < count; i++) {
                trait[NotifyTick.onTick](unit, game);
            }
        };
        return { queued, tick, state };
    };

    test('ore inside the short scan sends it to deploy, after the kick delay and not before', () => {
        const { queued, tick } = mobile([5]);
        tick(149);
        expect(queued).toEqual([]);
        tick(1);
        expect(queued.map((task: any) => task.constructor)).toEqual([MoveTask, DeployIntoTask]);
        // Beside the patch, never on it: an ore cell holds no building.
        expect((queued[0] as any).targetTile.rx).toBe(6);
    });

    test('a miner running an order of its own is never overridden, and starts the wait over afterwards', () => {
        const { queued, tick, state } = mobile([5]);
        state.busy = true;
        tick(400);
        expect(queued).toEqual([]);
        // Retail resets CurrentMissionStartTime when the mission changes, so
        // the miner owes a full delay again once the order is done.
        state.busy = false;
        tick(149);
        expect(queued).toEqual([]);
        tick(1);
        expect(queued.map((task: any) => task.constructor)).toEqual([MoveTask, DeployIntoTask]);
    });

    test('no ore anywhere leaves it standing', () => {
        const { queued, tick } = mobile([]);
        tick(600);
        expect(queued).toEqual([]);
    });

    test('the short scan decides whether to get up, the long scan decides where', () => {
        // Ore at 20 is outside SlaveMinerShortScan (8) and inside
        // SlaveMinerLongScan (48). ShouldWakeUpNow short-scans, so a human
        // player's miner stays put; an AI house skips that test entirely
        // (HouseClass+0x1EC IsHumanPlayer).
        const human = mobile([20]);
        human.tick(600);
        expect(human.queued).toEqual([]);

        const ai = mobile([20], { owner: { isCombatant: () => true, isAi: true } });
        ai.tick(150);
        expect(ai.queued.map((task: any) => task.constructor)).toEqual([MoveTask, DeployIntoTask]);
        expect((ai.queued[0] as any).targetTile.rx).toBe(21);
    });

    test('a miner parked on ore wakes even with nothing inside the short scan', () => {
        const onOre = mobile([30, 45], {}, 30);
        onOre.tick(150);
        expect(onOre.queued.map((task: any) => task.constructor)).toEqual([MoveTask, DeployIntoTask]);
        expect((onOre.queued[0] as any).targetTile.rx).toBe(46);

        const offOre = mobile([45], {}, 30);
        offOre.tick(600);
        expect(offOre.queued).toEqual([]);
    });

    test('a vehicle that cannot deploy into anything never gets up', () => {
        const { queued, tick } = mobile([5], { rules: { enslaves: 'SLAV' } });
        tick(600);
        expect(queued).toEqual([]);
    });

    test('a non-combatant owner is left out, as the deployed miner already is', () => {
        const { queued, tick } = mobile([5], { owner: { isCombatant: () => false, isAi: false } });
        tick(600);
        expect(queued).toEqual([]);
    });
});

// --- rework round 4 -----------------------------------------------------
// C&C wiki [Slave] (kflow/sources/cnc-wiki-slave-wikitext.md:51): "If their
// miner is destroyed the slaves ... become controllable by whichever player
// destroyed their miner." Here that hand-over is NotifyDestroy.onDestroy.

describe('AC-9 killing the miner frees its slaves to the killer', () => {
    const house = (name: string, overrides: any = {}) => ({
        name,
        isCombatant: () => true,
        isNeutral: false,
        defeated: false,
        removeOwnedObject: () => undefined,
        ...overrides,
    });

    const workforce = (owner: any) => {
        const tiles = oreRow([]);
        const spawned: any[] = [];
        const context: any = {
            currentTick: 1,
            rules: {
                hasObject: () => true,
                getObject: () => ({ name: 'SLAV', speedType: 0 }),
                general: { slaveMinerShortScan: 8, slaveMinerLongScan: 48, slaveMinerScanCorrection: 3 },
            },
            map: {
                tiles,
                mapBounds: { isWithinBounds: () => true },
                terrain: { ...oneIsland, getPassableSpeed: () => 1, findObstacles: () => [] },
            },
            getWorld: () => ({ getAllObjects: () => [] }),
            createUnitForPlayer: (rules: any, forOwner: any) => ({
                name: 'SLAV', rules, owner: forOwner,
                isSpawned: false, isDestroyed: false, isDisposed: false,
                isInfantry: () => true,
                dispose: () => undefined,
            }),
            spawnObject: (slave: any) => {
                slave.isSpawned = true;
                spawned.push(slave);
            },
        };
        const building: any = {
            id: 1,
            name: 'YAREFN',
            tile: tiles.getByMapCoords(40, 0),
            getFoundation: () => ({ width: 1, height: 1 }),
            buildStatus: BuildStatus.Ready,
            isSpawned: true,
            isDestroyed: false,
            owner,
            rules: { enslaves: 'SLAV', slavesNumber: 5, slaveRegenRate: 500 },
            unitOrderTrait: { hasTasks: () => false, addTasks: () => undefined },
        };
        const trait: any = new SlaveMinerTrait();
        trait[NotifyBuildStatus.onStatusChange](BuildStatus.BuildUp, building, context);
        const handovers: any[] = [];
        const world = {
            changeObjectOwner: (obj: any, newOwner: any) => {
                handovers.push(newOwner);
                obj.owner = newOwner;
            },
        };
        /** Kills the miner and answers with the house each slave now serves. */
        const kill = (attacker: any) => {
            building.isDestroyed = true;
            trait[NotifyDestroy.onDestroy](building, world, attacker);
            return spawned.map((slave: any) => slave.owner.name);
        };
        return { spawned, kill, building, handovers };
    };

    const yuri = house('yuri');

    test('the whole surviving workforce answers to the house that killed the miner', () => {
        const allies = house('allies');
        const { kill } = workforce(yuri);
        expect(kill({ obj: { owner: allies } })).toEqual(['allies', 'allies', 'allies', 'allies', 'allies']);
    });

    test('kill credit assigned to a player hands the slaves to that player', () => {
        // The credit carries a house directly when no object is behind the kill
        // (a superweapon, an expiring parasite).
        const soviets = house('soviets');
        expect(workforce(yuri).kill({ player: soviets })).toEqual(Array(5).fill('soviets'));
        expect(workforce(yuri).kill({ owner: soviets })).toEqual(Array(5).fill('soviets'));
    });

    test('a slave that died with the miner is not handed over, the living ones are', () => {
        const allies = house('allies');
        const { kill, spawned } = workforce(yuri);
        spawned[0].isDestroyed = true;
        spawned[1].isDisposed = true;
        expect(kill({ obj: { owner: allies } }))
            .toEqual(['yuri', 'yuri', 'allies', 'allies', 'allies']);
    });

    test('nobody to credit the kill to leaves the workforce where it was', () => {
        expect(workforce(yuri).kill(undefined)).toEqual(Array(5).fill('yuri'));
        expect(workforce(yuri).kill({})).toEqual(Array(5).fill('yuri'));
    });

    test('the owner killing its own miner keeps its slaves - it liberates nobody', () => {
        const { kill, handovers } = workforce(yuri);
        expect(kill({ obj: { owner: yuri } })).toEqual(Array(5).fill('yuri'));
        // The house list alone cannot tell "kept" from "handed to itself", and
        // a hand-over is not free: NotifyOwnerChange cancels the slave's tasks.
        expect(handovers).toEqual([]);
    });

    test('a defeated or non-combatant killer inherits nothing', () => {
        expect(workforce(yuri).kill({ obj: { owner: house('allies', { defeated: true }) } }))
            .toEqual(Array(5).fill('yuri'));
        expect(workforce(yuri).kill({ obj: { owner: house('neutral', { isCombatant: () => false }) } }))
            .toEqual(Array(5).fill('yuri'));
    });

    test('the dead miner keeps no claim on the slaves it lost', () => {
        const allies = house('allies');
        const { kill, spawned, building } = workforce(yuri);
        kill({ obj: { owner: allies } });
        // isEnslaved reads the back-reference, and the miner behind it is dead,
        // so the freed slaves take orders from their new owner.
        expect(spawned.every((slave: any) => slave.slaveOwnerMiner === building)).toBe(true);
        expect(spawned.some((slave: any) => isEnslaved(slave))).toBe(false);
        expect(spawned.every((slave: any) => canTakeOrders(slave))).toBe(true);
    });
});

// AC-10 / AC-10a: the user's live cancel case. A miner running [MoveTask,
// DeployIntoTask] from a gather order and then told to move somewhere else must
// drop the deploy it never started and owe a full
// [General]SlaveMinerKickFrameDelay of idling after that Move ends.
//
// Retail: the player's mission event in `EventClass::ProcessEvent` queues the
// mission, then for a Foot with a slave manager and a mission other than Attack
// calls `SlaveManagerClass::AllGuard` 0x6B0C80 (gamemd.exe.asm:347650-347656):
// state back to Ready, LastScanFrame = now. Ready never deploys
// (ProcessDeployAction 0x6AFD60 case 0), and the next wake is gated on the Guard
// mission's own start time (0x740810, 0x744100).

describe('AC-10 a fresh order cancels the queued deploy and restarts the kick delay', () => {
    /** An order with no `onAdd` of its own: the generic path of addOrder. */
    const orderStub = (tasks: any[] = []) => ({
        orderType: 1,
        onAdd: () => undefined,
        isValid: () => true,
        isAllowed: () => true,
        process: () => tasks,
    });

    /** A task that runs for `ticks` ticks and then reports itself finished. */
    class ScriptedTask extends Task {
        private remaining: number;
        constructor(ticks: number) {
            super();
            this.remaining = ticks;
        }
        onTick(): boolean {
            // A cancelled task stops at the next tick, the way MoveTask does.
            return this.isCancelling() || --this.remaining <= 0;
        }
    }

    const mobileMiner = (oreColumns: number[], startRx = 0) => {
        const tiles = oreRow(oreColumns);
        const game: any = {
            rules: {
                general: {
                    slaveMinerShortScan: 8,
                    slaveMinerLongScan: 48,
                    slaveMinerScanCorrection: 3,
                    slaveMinerKickFrameDelay: 150,
                },
            },
            map: { tiles, mapBounds: { isWithinBounds: () => true }, terrain: oneIsland },
            mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
            getConstructionWorker: () => ({
                canPlaceAt: (_name: string, tile: any) => tile.landType !== LandType.Tiberium,
            }),
        };
        const unit: any = {
            name: 'SMIN',
            isVehicle: () => true,
            isUnit: () => true,
            isBuilding: () => false,
            isSpawned: true,
            tile: tiles.getByMapCoords(startRx, 0),
            getFoundation: () => ({ width: 1, height: 1 }),
            rules: { enslaves: 'SLAV', deploysInto: 'YAREFN' },
            owner: { isCombatant: () => true, isAi: false },
            moveTrait: { isDisabled: () => false },
            traits: { filter: () => [] },
            resetGuardModeToIdle: () => undefined,
        };
        unit.unitOrderTrait = new UnitOrderTrait(unit);
        // The self-kick's own tasks are recorded instead of queued: driving a
        // real MoveTask needs a locomotor, and what is under test is when the
        // kick fires, not what its drive does.
        const kicked: any[] = [];
        unit.unitOrderTrait.addTasks = (...tasks: any[]) => { kicked.push(...tasks); };
        const slaveTrait: any = new SlaveMinerTrait();
        // The order trait runs first, so tasks the self-kick queues are not
        // ticked in the same frame they were queued.
        const tick = (count: number) => {
            for (let i = 0; i < count; i++) {
                (unit.unitOrderTrait as any)[NotifyTick.onTick](unit, 1);
                slaveTrait[NotifyTick.onTick](unit, game);
            }
        };
        const tasks = () => unit.unitOrderTrait.getTasks();
        const taskTypes = () => tasks().map((task: any) => task.constructor);
        const kickedTypes = () => kicked.map((task: any) => task.constructor);
        /** The real order the UI commits for a right click on open ground. */
        const moveOrderTo = (rx: number) => new MoveOrder(game, game.map, { isSelected: () => false }).set(unit, {
            tile: tiles.getByMapCoords(rx, 0),
            obj: undefined,
            getBridgeFor: () => undefined,
        });
        /**
         * A real `MoveTask` whose physics are scripted. `MoveOrder.onAdd` finds
         * the drive by `constructor === MoveTask`, so a subclass would send the
         * order down the generic path this block exists to tell apart.
         */
        const drive = (ticks: number) => {
            const move: any = new MoveTask(game, unit.tile, false);
            let left = ticks;
            move.onStart = () => undefined;
            move.onTick = () => --left <= 0;
            move.onEnd = () => undefined;
            move.getTargetLinesConfig = () => undefined;
            return move;
        };
        return { unit, game, tiles, tick, tasks, taskTypes, kickedTypes, moveOrderTo, drive };
    };

    test('AC-10 a real Move retargets the running drive and drops the queued deploy', () => {
        const { unit, game, tiles, tasks, taskTypes, moveOrderTo, drive } = mobileMiner([5]);
        const move = drive(1000);
        const deploy = new DeployIntoTask(game, 8);
        unit.unitOrderTrait.addTask(move);
        unit.unitOrderTrait.addTask(deploy);
        move.status = TaskStatus.Running;

        unit.unitOrderTrait.addOrder(moveOrderTo(30), false);

        expect(taskTypes()).toEqual([MoveTask]);
        expect(tasks()[0]).toBe(move);
        expect(move.targetTile).toBe(tiles.getByMapCoords(30, 0));
        // MoveOrder.onAdd keeps the running drive and only points it elsewhere.
        expect(move.status).toBe(TaskStatus.Running);
    });

    test('AC-10 the dropped deploy never starts once the retargeted drive arrives', () => {
        const { unit, game, tick, taskTypes, moveOrderTo, drive } = mobileMiner([5]);
        const deploy = new DeployIntoTask(game, 8);
        unit.unitOrderTrait.addTask(drive(21));
        unit.unitOrderTrait.addTask(deploy);
        tick(1);

        unit.unitOrderTrait.addOrder(moveOrderTo(30), false);
        tick(25);

        expect(taskTypes()).toEqual([]);
        expect((deploy as any).status).toBe(TaskStatus.NotStarted);
    });

    test('a queued Move leaves the deploy alone - only a fresh order clears the plan', () => {
        const { unit, game, tasks, taskTypes, moveOrderTo, drive } = mobileMiner([5]);
        const move = drive(1000);
        const deploy = new DeployIntoTask(game, 8);
        unit.unitOrderTrait.addTask(move);
        unit.unitOrderTrait.addTask(deploy);
        move.status = TaskStatus.Running;

        unit.unitOrderTrait.addOrder(moveOrderTo(30), true);

        expect(taskTypes()).toEqual([MoveTask, DeployIntoTask]);
        expect(tasks()[1]).toBe(deploy);
        expect(move.status).toBe(TaskStatus.Running);
    });

    test('an order with no retarget of its own cancels the drive and drops the deploy', () => {
        const { unit, game, tasks, taskTypes } = mobileMiner([5]);
        const move = new MoveTask(game, unit.tile, false);
        const deploy = new DeployIntoTask(game, 8);
        unit.unitOrderTrait.addTask(move);
        unit.unitOrderTrait.addTask(deploy);
        (move as any).status = TaskStatus.Running;

        unit.unitOrderTrait.addOrder(orderStub([new ScriptedTask(1)]) as any, false);

        expect(taskTypes()).toEqual([MoveTask]);
        expect(tasks()[0]).toBe(move);
        expect((move as any).status).toBe(TaskStatus.Cancelling);
    });

    test('AC-10a after the real Move ends the miner owes a full kick delay, not the ticks it banked', () => {
        const { unit, game, tick, taskTypes, kickedTypes, moveOrderTo, drive } = mobileMiner([5]);
        // 100 ticks of idling before the relocation: two thirds of the way to
        // the self-kick.
        tick(100);
        expect(kickedTypes()).toEqual([]);

        unit.unitOrderTrait.addTask(drive(21));
        unit.unitOrderTrait.addTask(new DeployIntoTask(game, 8));
        tick(1);
        unit.unitOrderTrait.addOrder(moveOrderTo(3), false);

        // The drive ends on the 20th of these ticks, which is also the first
        // idle tick: the order trait runs before the slave trait.
        tick(19);
        expect(taskTypes()).toEqual([MoveTask]);
        tick(1);
        expect(taskTypes()).toEqual([]);

        // Had the counter kept the 100 banked ticks, the kick would land here.
        tick(148);
        expect(kickedTypes()).toEqual([]);
        tick(1);
        expect(kickedTypes()).toEqual([MoveTask, DeployIntoTask]);
    });
});

// --- round 7 (2026-11-23) -------------------------------------------------
// Retail's manager reads neither the owner's shroud nor the master's mission:
// gamemd.exe.c:570400-570417 (the placement search takes no house),
// c:570274-570324 (case 5 has no mission check), and an Attack event leaves the
// manager in Travelling with no destination (asm:347650-347656, c:179966).

/** A real ConstructionWorker over one row of cells, some shrouded for the owner. */
const shroudedWorld = (oreColumns: number[], shroudedColumns: number[]) => {
    const row = oreRow(oreColumns);
    // The real worker refuses a ramp, and reads `rampType` off every cell.
    const tiles = {
        getByMapCoords: (rx: number, ry: number) => {
            const tile = row.getByMapCoords(rx, ry);
            return tile && Object.assign(tile, { rampType: 0 });
        },
    };
    const shrouded = new Set(shroudedColumns);
    const game: any = {
        currentTick: 0,
        gameOpts: { buildOffAlly: false },
        alliances: { getAllies: () => [] },
        events: { subscribe: () => () => undefined },
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: (tile: any) => shrouded.has(tile.rx) }) },
        rules: {
            general: {
                slaveMinerShortScan: 8,
                slaveMinerLongScan: 48,
                slaveMinerScanCorrection: 3,
                slaveMinerKickFrameDelay: 150,
            },
            getObject: () => ({ name: 'YAREFN', type: ObjectType.Building }),
        },
        map: {
            tiles,
            mapBounds: { isWithinBounds: () => true },
            terrain: oneIsland,
            tileOccupation: { onChange: { subscribe: () => undefined, unsubscribe: () => undefined } },
            isWithinBounds: () => true,
            getObjectsOnTile: () => [],
            getGroundObjectsOnTile: (tile: any) => (tile.landType === LandType.Tiberium ? [{
                isBuilding: () => false,
                isSmudge: () => false,
            }] : []),
        },
        getUnitSelection: () => ({
            isSelected: () => false,
            getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
        }),
    };
    const rules = {
        getBuilding: () => ({ constructionYard: false, adjacent: 0 }),
        getLandRules: () => ({ buildable: true, getSpeedModifier: () => 1 }),
    };
    const art = { getObject: () => ({ foundation: { width: 1, height: 1 }, foundationCenter: { x: 0, y: 0 } }) };
    const worker = new ConstructionWorker({ buildings: [] } as any, rules as any, art as any, game.map, game);
    game.getConstructionWorker = () => worker;
    return { tiles, game, worker };
};

describe('AC-11 / AC-12 a deploy places through the shroud, other construction does not', () => {
    test('AC-12 an ordinary placement still refuses a shrouded cell', () => {
        const { tiles, worker } = shroudedWorld([], [5]);
        expect(worker.canPlaceAt('GAPOWR', tiles.getByMapCoords(5, 0) as any, { ignoreAdjacent: true })).toBe(false);
        expect(worker.getPlacementPreview('GAPOWR', tiles.getByMapCoords(5, 0) as any, { ignoreAdjacent: true })[0].buildable).toBe(false);
        expect(worker.canPlaceAt('GAPOWR', tiles.getByMapCoords(6, 0) as any, { ignoreAdjacent: true })).toBe(true);
    });

    test('AC-11 the miner placement search answers with a shrouded cell', () => {
        const { tiles, game } = shroudedWorld([20], [19, 20, 21]);
        expect(findDeployableCell(game, standingMiner(tiles.getByMapCoords(0, 0)), 'YAREFN', tiles.getByMapCoords(20, 0), 8)?.rx).toBe(21);
    });

    test('AC-11 an idle AI miner parks beside an unexplored patch', () => {
        const shroudedColumns = Array.from({ length: 56 }, (_unused, index) => index + 5);
        const { tiles, game } = shroudedWorld([20], shroudedColumns);
        const queued: any[] = [];
        const unit: any = {
            name: 'SMIN',
            isVehicle: () => true,
            tile: tiles.getByMapCoords(0, 0),
            getFoundation: () => ({ width: 1, height: 1 }),
            rules: { enslaves: 'SLAV', deploysInto: 'YAREFN' },
            owner: { isCombatant: () => true, isAi: true },
            moveTrait: { isDisabled: () => false },
            unitOrderTrait: { hasTasks: () => false, getTasks: () => [], addTasks: (...tasks: any[]) => queued.push(...tasks) },
        };
        const trait: any = new SlaveMinerTrait();
        for (let i = 0; i < 150; i++) {
            trait[NotifyTick.onTick](unit, game);
        }
        expect(queued.map((task: any) => task.constructor)).toEqual([MoveTask, DeployIntoTask]);
        expect(queued[0].targetTile.rx).toBe(21);
    });

    const deployer = (tile: any, rules: any) => ({
        isVehicle: () => true,
        isBuilding: () => false,
        isInfantry: () => false,
        tile,
        owner: {},
        rules,
        moveTrait: {},
    });

    test('AC-11 the deploy of a miner standing on a shrouded cell goes through', () => {
        const { tiles, game } = shroudedWorld([], [5]);
        const morph: any[] = [];
        game.unspawnObject = (unit: any) => morph.push(unit);
        const unit: any = { ...deployer(tiles.getByMapCoords(5, 0), { enslaves: 'SLAV', deploysInto: 'YAREFN' }), dispose: () => undefined };
        game.getConstructionWorker().placeAt = () => {
            throw new Error('placed');
        };
        const task: any = new DeployIntoTask(game);
        task.morphInto = { name: 'YAREFN', type: ObjectType.Building };
        expect(() => task.onTick(unit)).toThrow('placed');
        expect(morph).toEqual([unit]);
    });

    test('5.5aa: an MCV on a shrouded cell deploys too', () => {
        const { tiles, game } = shroudedWorld([], [5]);
        const morph: any[] = [];
        game.unspawnObject = (unit: any) => morph.push(unit);
        const unit: any = { ...deployer(tiles.getByMapCoords(5, 0), { deploysInto: 'GACNST' }), dispose: () => undefined };
        game.getConstructionWorker().placeAt = () => {
            throw new Error('placed');
        };
        const task: any = new DeployIntoTask(game);
        task.morphInto = { name: 'GACNST', type: ObjectType.Building };
        expect(() => task.onTick(unit)).toThrow('placed');
        expect(morph).toEqual([unit]);
    });

    test('the deploy order agrees for the miner and the MCV', () => {
        const { tiles, game } = shroudedWorld([], [5]);
        const tile = tiles.getByMapCoords(5, 0);
        const miner = new DeployOrder(game, false).set(deployer(tile, { enslaves: 'SLAV', deploysInto: 'YAREFN' }), undefined);
        const mcv = new DeployOrder(game, false).set(deployer(tile, { deploysInto: 'GACNST' }), undefined);
        expect(miner.isAllowed()).toBe(true);
        expect(mcv.isAllowed()).toBe(true);
    });
});

/** A running attack whose end the test controls. */
class ScriptedAttack extends AttackTask {
    constructor(game: any) {
        super(game, { getBridge: () => undefined }, {});
    }
    onStart(): void { }
    onTick(): boolean {
        return this.isCancelling();
    }
    onEnd(): void { }
}

/** A real order queue on a miner standing on a row of cells. */
const orderedMiner = (oreColumns: number[], blockedColumns: number[] = [], building = false) => {
    const { tiles, game } = shroudedWorld(oreColumns, []);
    game.map.tileOccupation.getBridgeOnTile = () => undefined;
    const blocked = new Set(blockedColumns);
    const worker = game.getConstructionWorker();
    const canPlaceAt = worker.canPlaceAt.bind(worker);
    worker.canPlaceAt = (name: string, tile: any, options: any) => !blocked.has(tile.rx) && canPlaceAt(name, tile, options);
    const motion = { idle: true };
    const trait: any = new SlaveMinerTrait();
    const unit: any = {
        name: building ? 'YAREFN' : 'SMIN',
        isVehicle: () => !building,
        isUnit: () => !building,
        isBuilding: () => building,
        isInfantry: () => false,
        isSpawned: true,
        buildStatus: BuildStatus.Ready,
        tile: tiles.getByMapCoords(0, 0),
        getFoundation: () => ({ width: 1, height: 1 }),
        rules: building
            ? { enslaves: 'SLAV', undeploysInto: 'SMIN' }
            : { enslaves: 'SLAV', deploysInto: 'YAREFN' },
        owner: { isCombatant: () => true, isAi: false },
        moveTrait: { isDisabled: () => false, isIdle: () => motion.idle },
        traits: { filter: (type: any) => (type === NotifyOrder ? [trait] : []) },
        resetGuardModeToIdle: () => undefined,
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    const order = unit.unitOrderTrait;
    const attackOrder = (attack: any) => ({
        orderType: OrderType.Attack,
        onAdd: () => true,
        isValid: () => true,
        isAllowed: () => true,
        process: () => [attack],
    });
    /**
     * The real order a right click on open ground commits, so its own `onAdd`
     * decides between retargeting a live drive and queueing a fresh one. Only
     * the fresh drive's physics are scripted.
     */
    const moveOrder = (rx = 30) => {
        const move: any = new MoveOrder(game, game.map, { isSelected: () => false }).set(unit, {
            tile: tiles.getByMapCoords(rx, 0),
            obj: undefined,
            getBridgeFor: () => undefined,
        });
        move.process = () => [drive()];
        return move;
    };
    /** A drive whose physics are scripted: it runs until it is cancelled. */
    const drive = () => {
        const move: any = new MoveTask(game, unit.tile, false);
        move.onStart = () => undefined;
        move.onTick = () => move.isCancelling();
        move.onEnd = () => undefined;
        move.getTargetLinesConfig = () => undefined;
        return move;
    };
    const tick = (count: number) => {
        for (let i = 0; i < count; i++) {
            game.currentTick++;
            order[NotifyTick.onTick](unit, 1);
            trait[NotifyTick.onTick](unit, game);
        }
    };
    const types = () => order.getTasks().map((task: any) => task.constructor);
    return { tiles, game, unit, order, trait, motion, attackOrder, moveOrder, drive, tick, types };
};

describe('AC-13 a deployed miner out of ore gets up whatever it is shooting at', () => {
    test('a running attack gives way to undeploy, move and deploy', () => {
        const { game, order, tick, types } = orderedMiner([20], [], true);
        const attack = new ScriptedAttack(game);
        order.addTask(attack);
        tick(1);
        expect(attack.status).toBe(TaskStatus.Running);
        // Stop before the deploy chain runs: its first task packs the building.
        while (game.currentTick % SlaveMinerTrait.SCAN_PERIOD !== 0) {
            tick(1);
        }
        expect(attack.status).toBe(TaskStatus.Cancelling);
        expect(types()).toEqual([ScriptedAttack, UndeployIntoTask, MoveTask, DeployIntoTask]);
    });

    test('with ore still in the short scan the attack goes on', () => {
        const { game, order, tick, types } = orderedMiner([3], [], true);
        const attack = new ScriptedAttack(game);
        order.addTask(attack);
        tick(40);
        expect(types()).toEqual([ScriptedAttack]);
        expect(attack.status).toBe(TaskStatus.Running);
    });

    test('a task that is not an attack still holds the decision', () => {
        const { game, order, tick, types } = orderedMiner([20], [], true);
        const pack: any = new UndeployIntoTask(game);
        pack.onStart = () => undefined;
        pack.onTick = () => false;
        order.addTask(pack);
        tick(40);
        expect(types()).toEqual([UndeployIntoTask]);
    });

    test('an attack another order is already cancelling holds the decision too', () => {
        const { game, order, tick, types, moveOrder } = orderedMiner([20], [], true);
        const attack: any = new ScriptedAttack(game);
        attack.onTick = () => false;
        order.addTask(attack);
        tick(1);
        // The order queues no drive of its own, so the cancelling attack stays the
        // only task: only `!task.isCancelling()` can hold the decision here.
        const move = moveOrder();
        move.process = () => [];
        order.addOrder(move, false);
        expect(attack.status).toBe(TaskStatus.Cancelling);
        tick(25);
        expect(types()).not.toContain(UndeployIntoTask);
        expect(types()).not.toContain(DeployIntoTask);
    });
});

describe('AC-14 an Attack order leaves a relocating miner in Travelling', () => {
    /** Mid-drive to a relocation, then attacked: the state retail keeps. */
    const attacked = (oreColumns: number[] = [20], blocked: number[] = [], override: any = {}) => {
        const world = orderedMiner(oreColumns, blocked);
        const { game, order, tick, attackOrder, motion, drive } = world;
        order.addTask(drive());
        order.addTask(new DeployIntoTask(game, 8));
        motion.idle = false;
        tick(3);
        const attack: any = new ScriptedAttack(game);
        order.addOrder({ ...attackOrder(attack), ...override }, false);
        return { ...world, attack };
    };
    /** Ticks until the queue's first live task is of this type, or the budget ends. */
    const tickUntil = (world: any, type: any, budget: number) => {
        for (let spent = 0; spent < budget; spent++) {
            if (world.order.getTasks().some((task: any) => task.constructor === type)) {
                return spent;
            }
            world.tick(1);
        }
        return -1;
    };

    test('stopped with no destination, it deploys where it stands', () => {
        const world = attacked();
        world.tick(2);
        expect(world.types()).toEqual([ScriptedAttack]);
        world.motion.idle = true;
        expect(tickUntil(world, DeployIntoTask, 45)).toBeGreaterThanOrEqual(0);
        expect(world.attack.status).toBe(TaskStatus.Cancelling);
    });

    test('5.5aa: an attack-move at an object keeps the relocation, one at a cell ends it', () => {
        for (const targetted of [true, false]) {
            const world = attacked([20], [], { orderType: OrderType.AttackMove, isTargetted: () => targetted });
            world.tick(2);
            world.motion.idle = true;
            expect(tickUntil(world, DeployIntoTask, 45) >= 0).toBe(targetted);
        }
    });

    test('while the attack is driving at its target the deploy waits', () => {
        const world = attacked();
        world.tick(1);
        const approach = world.drive();
        approach.status = TaskStatus.Running;
        approach.blocking = false;
        world.attack.children.push(approach);
        world.tick(200);
        expect(world.types()).toEqual([ScriptedAttack]);
        expect(world.attack.status).toBe(TaskStatus.Running);
        // In range: the approach ends and the locomotor stops.
        world.attack.children.length = 0;
        world.motion.idle = true;
        expect(tickUntil(world, DeployIntoTask, 45)).toBeGreaterThanOrEqual(0);
    });

    test('a first look while still rolling backs off 30 ticks before it deploys', () => {
        const world = attacked();
        // Run to the first ten-tick pass: the locomotor is still moving.
        world.tick(1);
        while (world.game.currentTick % SlaveMinerTrait.SCAN_PERIOD !== 0) {
            world.tick(1);
        }
        world.motion.idle = true;
        world.tick(29);
        expect(world.types()).toEqual([ScriptedAttack]);
        world.tick(1);
        expect(world.types()).toContain(DeployIntoTask);
    });

    test('stopped on a cell that will not hold it, it drives back to the patch', () => {
        const world = attacked([20], [0]);
        world.tick(2);
        world.motion.idle = true;
        expect(tickUntil(world, MoveTask, 100)).toBeGreaterThanOrEqual(0);
        const move: any = world.order.getTasks().find((task: any) => task.constructor === MoveTask);
        expect(move.targetTile.rx).toBe(21);
        expect(world.types()).toContain(DeployIntoTask);
        expect(world.attack.isCancelling() || world.attack.status === TaskStatus.Cancelled).toBe(true);
    });

    test('a later Move order ends the relocation, as AllGuard does', () => {
        const world = attacked();
        world.tick(1);
        world.order.addOrder(world.moveOrder(), false);
        world.motion.idle = true;
        world.tick(100);
        expect(world.types()).not.toContain(DeployIntoTask);
    });

    test('an Attack on a miner that was not relocating never deploys it', () => {
        const { game, order, tick, types, attackOrder } = orderedMiner([3]);
        const attack = new ScriptedAttack(game);
        order.addOrder(attackOrder(attack), false);
        tick(100);
        expect(types()).toEqual([ScriptedAttack]);
        expect(attack.status).toBe(TaskStatus.Running);
    });
});

describe('AC-15 the placement search keeps to the movement zone the miner stands in', () => {
    /**
     * A terrain whose island map gives each column the zone `zoneOf` names,
     * recording the speed type asked for. Retail hard-codes SpeedType 1
     * (Track) in `FindPlacementCells2` 0x6B0300 (gamemd.exe.c:570399-570416).
     */
    const zones = (zoneOf: (rx: number) => number | undefined) => {
        const asked: any[] = [];
        return {
            asked,
            terrain: {
                getIslandIdMap: (speedType: SpeedType, isInfantry: boolean) => {
                    asked.push([speedType, isInfantry]);
                    return { get: (tile: any) => zoneOf(tile.rx) };
                },
            },
        };
    };
    // Columns 0-10 are one zone and 11-60 another: water or a cliff between.
    const island = (rx: number) => (rx <= 10 ? 1 : 2);

    test('ore across the water yields no cell, not a cell the miner cannot reach', () => {
        const tiles = oreRow([20]);
        const game = orderGame(tiles);
        const { terrain, asked } = zones(island);
        game.map.terrain = terrain;
        expect(findDeployableCell(game, standingMiner(tiles.getByMapCoords(0, 0)), 'YAREFN', tiles.getByMapCoords(20, 0), 8))
            .toBeUndefined();
        expect(asked).toEqual([[SpeedType.Track, false]]);
    });

    test('the nearest cell on the near side of the shore is the answer', () => {
        const tiles = oreRow([20]);
        const game = orderGame(tiles);
        game.map.terrain = zones((rx) => (rx <= 13 ? 1 : 2)).terrain;
        expect(findDeployableCell(game, standingMiner(tiles.getByMapCoords(0, 0)), 'YAREFN', tiles.getByMapCoords(20, 0), 8)?.rx)
            .toBe(13);
    });

    test('a deployed miner takes the zone of the cells around its building', () => {
        // The building is a blocker: its own cell sits on no island.
        const { game, tick, types } = orderedMiner([20], [], true);
        game.map.terrain = zones((rx) => (rx === 0 ? undefined : island(rx))).terrain;
        tick(40);
        expect(types()).toEqual([]);
    });

    test('a deployed miner beside a reachable patch still relocates', () => {
        const { game, tick, types } = orderedMiner([20], [], true);
        game.map.terrain = zones((rx) => (rx === 0 ? undefined : 1)).terrain;
        tick(10);
        expect(types()).toEqual([UndeployIntoTask, MoveTask, DeployIntoTask]);
    });

    test('an idle AI miner does not drive at ore on another island', () => {
        const { game, unit, tick, types } = orderedMiner([20]);
        unit.owner.isAi = true;
        game.map.terrain = zones(island).terrain;
        tick(game.rules.general.slaveMinerKickFrameDelay + 10);
        expect(types()).toEqual([]);
    });
});

describe('AC-16 an order queued behind an attack holds a deployed miner', () => {
    test('a Shift order waiting behind the attack is not only attacking', () => {
        const { game, order, tick } = orderedMiner([3], [], true);
        order.addTask(new ScriptedAttack(game));
        tick(1);
        expect(order.isOnlyAttacking()).toBe(true);
        order.addOrder({ orderType: OrderType.Move, onAdd: () => true, isValid: () => true, isAllowed: () => true, process: () => [] } as any, true);
        expect(order.isOnlyAttacking()).toBe(false);
    });

    test('out of ore, the miner keeps the attack and the queued order instead of relocating', () => {
        const { game, order, tick, types } = orderedMiner([20], [], true);
        const attack = new ScriptedAttack(game);
        order.addTask(attack);
        tick(1);
        const queued = { orderType: OrderType.Move, onAdd: () => true, isValid: () => true, isAllowed: () => true, process: () => [] };
        order.addOrder(queued as any, true);
        tick(40);
        expect(types()).toEqual([ScriptedAttack]);
        expect(attack.status).toBe(TaskStatus.Running);
        expect((order as any).orders).toEqual([queued]);
    });
});

describe('AC-17 a Move that retargets the drive ends a relocation held by an Attack', () => {
    test('the retargeted drive arrives and the miner does not deploy there', () => {
        const { game, order, tick, types, attackOrder, moveOrder, drive, motion } = orderedMiner([20]);
        const move = drive();
        order.addTask(move);
        order.addTask(new DeployIntoTask(game, 8));
        motion.idle = false;
        tick(1);
        expect(move.status).toBe(TaskStatus.Running);
        // Shift+Attack keeps the drive and puts the manager in Travelling.
        order.addOrder(attackOrder(new ScriptedAttack(game)), true);
        // A plain Move now points the live drive elsewhere (MoveOrder.onAdd).
        order.addOrder(moveOrder(30), false);
        expect(types()).toEqual([MoveTask]);
        expect(order.getTasks()[0]).toBe(move);
        expect(move.targetTile.rx).toBe(30);
        // The drive arrives and the locomotor stops.
        move.onTick = () => true;
        motion.idle = true;
        tick(100);
        expect(types()).not.toContain(DeployIntoTask);
    });
});
