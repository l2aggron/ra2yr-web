import { describe, expect, test } from 'bun:test';
// HarvesterTrait sits at the head of the task-module import cycle; importing it
// first reproduces the app's load order (see RetailFidelityRound2.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { HarvesterStatus, HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { GatherOrder } from '@/game/order/GatherOrder';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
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
import { BuildStatus } from '@/game/gameobject/Building';
import { LandType } from '@/game/type/LandType';

// Task yr-slave-miner-retail: the Slave Miner economy as retail plays it.

const gatherGame: any = {
    mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
    map: { tileOccupation: {} },
    rules: { ai: { tiberiumNearScan: 10, tiberiumFarScan: 40 } },
};

const oreTarget = () => ({ isOre: true, tile: { rx: 10, ry: 12 }, obj: undefined });

// [SMIN]: DeploysInto=YAREFN, Enslaves=SLAV, no Harvester=yes -> no harvesterTrait.
const slaveMiner = (overrides: any = {}) => ({
    isVehicle: () => true,
    isInfantry: () => false,
    isBuilding: () => false,
    owner: {},
    rules: { enslaves: 'SLAV', deploysInto: 'YAREFN' },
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
        expect((tasks[0] as any).targetTile).toEqual({ rx: 10, ry: 12 });
    });

    test('an ordinary harvester still gets a GatherOreTask', () => {
        const tasks = order(oreMiner()).process();
        expect(tasks.map((task: any) => task.constructor)).toEqual([GatherOreTask]);
    });

    test('a miner that cannot deploy, or one over bare ground, is not a gather target', () => {
        expect(order(slaveMiner({ rules: { enslaves: 'SLAV' } })).isValid()).toBe(false);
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
                map: { tiles, mapBounds: { isWithinBounds: () => true } },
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
        expect(run([20], { unitOrderTrait: { hasTasks: () => true, addTasks: () => undefined } })).toEqual([]);
        expect(run([20], { buildStatus: BuildStatus.BuildUp })).toEqual([]);
        expect(run([20], { rules: { enslaves: 'SLAV' } })).toEqual([]);
    });
});
