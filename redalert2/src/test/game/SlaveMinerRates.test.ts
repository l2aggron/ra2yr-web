import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { describe, expect, test } from 'bun:test';
// HarvesterTrait sits at the head of the task-module import cycle; importing it
// first reproduces the app's load order (see RetailFidelityRound2.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { HarvesterStatus, HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { SlaveMinerTrait } from '@/game/gameobject/trait/SlaveMinerTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TiberiumType } from '@/engine/type/TiberiumType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { LandType } from '@/game/type/LandType';

// Task yr-slave-miner-rates (yr-port 5.3d): the three Slave Miner rate keys.
// - SlaveReloadRate: the slave rests after paying its master, ProcessSlaves
//   0x6AF6C0 state 5 (gamemd.exe.c:570003-570013, 570058-570075).
// - [SLAV] HarvestRate: frames between bales, InfantryClass::Mission_Harvest
//   0x522E70 (gamemd.exe.c:243799-243852).
// - [General] SlaveMinerSlaveScan: the slave's ore scan radius, Rules+0x1784
//   (gamemd.exe.c:569837-569845), rings 1..N-1 of FindMoveTarget 0x4DD0A0.
// Stock lines quoted from retail rulesmd.ini (kflow/sources/gamemd-decompile/cache/rulesmd.ini).

const techno = (ini: string, name: string, type = ObjectType.Infantry): any =>
    new TechnoRules(type, new IniFile(ini).getSection(name) as any, 0, {} as any);

function generalRulesFrom(extra: string): GeneralRules {
    const rules = new GeneralRules();
    const base = 'ParadropPlane=PDPLANE\n' +
        ['Power', 'Factory', 'Barracks', 'Radar', 'Tech', 'Proc'].map((c) => `Prerequisite${c}=X\n`).join('');
    rules.readIni(new IniFile('[General]\n' + base + extra).getSection('General') as any);
    return rules;
}

describe('rules reads', () => {
    test('AC-3 ApproachTargetResetMultiplier keeps fractional cells', () => {
        expect(generalRulesFrom('ApproachTargetResetMultiplier=2.75').approachTargetResetMultiplier).toBe(2.75);
        expect(generalRulesFrom('').approachTargetResetMultiplier).toBe(1.5);
    });
    test('AC-1 [YAREFN] SlaveReloadRate=25 reads as slaveReloadRate 25', () => {
        // rulesmd.ini:13276
        expect(techno('[YAREFN]\nSlaveReloadRate=25\n', 'YAREFN', ObjectType.Building).slaveReloadRate).toBe(25);
        expect(techno('[YAREFN]\n', 'YAREFN', ObjectType.Building).slaveReloadRate).toBe(0);
    });
    test('AC-2 [SLAV] HarvestRate=150 reads as harvestRate 150, and 1 when absent', () => {
        // rulesmd.ini:5052, the stock line with its trailing alternatives.
        expect(techno('[SLAV]\nHarvestRate=150;180;210;75;frames between bale pickup\n', 'SLAV').harvestRate).toBe(150);
        expect(techno('[SLAV]\n', 'SLAV').harvestRate).toBe(1);
    });
    test('AC-3 SlaveMinerSlaveScan=14 reads as slaveMinerSlaveScan 14', () => {
        // rulesmd.ini:314
        expect(generalRulesFrom('SlaveMinerSlaveScan=14;gs slaves scan longer than the miner since they trust if things could get better, the miner would move\n')
            .slaveMinerSlaveScan).toBe(14);
        expect(generalRulesFrom('').slaveMinerSlaveScan).toBe(14);
    });
});

// --- a one-row map with ore cells that hold bales --------------------------

interface World {
    currentTick: number;
    bales: { tick: number; rx: number }[];
    [key: string]: any;
}

function makeWorld(ore: Record<number, number>, general: any = {}): World {
    const row = new Map<number, any>();
    const tiles = {
        getByMapCoords: (rx: number, ry: number) => {
            if (ry !== 0 || rx < 0 || rx > 60) {
                return undefined;
            }
            if (!row.has(rx)) {
                row.set(rx, { rx, ry: 0, z: 0, landType: ore[rx] ? LandType.Tiberium : LandType.Clear });
            }
            return row.get(rx);
        },
    };
    const overlays = new Map<any, any>();
    const world: World = {
        currentTick: 0,
        bales: [],
        map: {
            tiles,
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getBridgeOnTile: () => undefined },
            terrain: {
                getPassableSpeed: () => 1,
                getIslandIdMap: () => ({ get: () => 1 }),
                findObstacles: () => [],
            },
            getObjectsOnTile: (tile: any) => (overlays.has(tile) ? [overlays.get(tile)] : []),
        },
        rules: {
            general: {
                closeEnough: 2,
                tiberiumShortScan: 6,
                tiberiumLongScan: 32,
                slaveMinerSlaveScan: 14,
                purifierBonus: 0.25,
                harvesterLoadRate: 2,
                harvesterDumpRate: 0.016,
                ...general,
            },
            getTiberium: () => ({ value: 25 }),
        },
        areFriendly: () => true,
        // The real unspawn leaves the cell's land type Clear on the same call.
        unspawnObject: (overlay: any) => {
            overlays.delete(overlay.tile);
            overlay.tile.landType = LandType.Clear;
        },
    };
    for (const [key, count] of Object.entries(ore)) {
        const tile = tiles.getByMapCoords(Number(key), 0);
        let bails = count;
        const overlay = {
            tile,
            isOverlay: () => true,
            isTiberium: () => true,
            traits: {
                get: () => ({
                    getBailCount: () => bails,
                    getTiberiumType: () => TiberiumType.Ore,
                    collectBail: () => {
                        bails--;
                        world.bales.push({ tick: world.currentTick, rx: tile.rx });
                        return TiberiumType.Ore;
                    },
                }),
            },
        };
        overlays.set(tile, overlay);
    }
    return world;
}

interface HarvesterOptions {
    rx: number;
    infantry?: boolean;
    /** Column of the live master; undefined = not enslaved. */
    minerRx?: number;
    /** A master that is gone: the back-reference dangles (a freed slave). */
    freed?: boolean;
    storage?: number;
    harvestRate?: number;
    reloadRate?: number;
}

/** The refinery that GatherOreTask's hasRefinery check sees; no dock, so a ReturnOreTask finds none to drive to. */
const plainRefinery = { rules: { refinery: true } };

function makeHarvester(world: World, opts: HarvesterOptions): any {
    const infantry = opts.infantry ?? true;
    const owner: any = { name: 'yuri', credits: 0, isAi: false, buildings: [plainRefinery], isCombatant: () => true };
    const unit: any = {
        name: infantry ? 'SLAV' : 'HARV',
        isSpawned: true,
        isDestroyed: false,
        isDisposed: false,
        tile: world.map.tiles.getByMapCoords(opts.rx, 0),
        onBridge: false,
        isInfantry: () => infantry,
        rules: { speedType: 0, slaved: infantry, harvester: true, harvestRate: opts.harvestRate ?? (infantry ? 150 : 1) },
        owner,
        harvesterTrait: new HarvesterTrait(opts.storage ?? 20),
        resetGuardModeToIdle() {},
        moveTrait: {},
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    if (opts.minerRx !== undefined) {
        unit.slaveOwnerMiner = {
            name: 'YAREFN',
            isSpawned: !opts.freed,
            isDestroyed: false,
            tile: world.map.tiles.getByMapCoords(opts.minerRx, 0),
            rules: { slaveReloadRate: opts.reloadRate ?? 25 },
        };
    }
    return unit;
}

/** One game tick of the unit's order queue, as the world runs it. */
const tick = (world: World, unit: any) => {
    world.currentTick++;
    unit.unitOrderTrait[NotifyTick.onTick](unit, 0);
};

const tasksOf = (unit: any): any[] => unit.unitOrderTrait.getTasks();

const gaps = (ticks: number[]) => ticks.slice(1).map((t, i) => t - ticks[i]);

// --- the rest after payment ----------------------------------------------

/**
 * Puts a loaded harvester in the Unloading step of a running ReturnOreTask, at
 * a refinery that records when it lets the unit go, and ticks until the
 * payment lands and then `after` more ticks.
 */
function runPayment(world: World, unit: any, after: number) {
    unit.healthTrait = new HealthTrait(125, unit, 0.5, 0.25);
    unit.healthTrait.health = 40;
    const log = { payTick: -1, undockTick: -1, gatherStartTick: -1, queueAtPay: [] as any[] };
    const refinery = {
        isSpawned: true,
        owner: unit.owner,
        rules: { refinery: true },
        warpedOutTrait: { isActive: () => false },
        dockTrait: {
            undockUnit: () => { log.undockTick = world.currentTick; },
            unreserveDockForUnit: () => {},
        },
    };
    const task: any = new ReturnOreTask(world);
    task.status = TaskStatus.Running;
    task.target = refinery;
    unit.harvesterTrait.ore = 5;
    unit.harvesterTrait.status = HarvesterStatus.Unloading;
    unit.unitOrderTrait.addTask(task);
    for (let i = 0; i < 200 && (log.payTick < 0 || world.currentTick < log.payTick + after); i++) {
        tick(world, unit);
        if (log.payTick < 0 && unit.owner.credits > 0) {
            log.payTick = world.currentTick;
            log.queueAtPay = tasksOf(unit).map((t: any) => t.constructor);
        }
        // The world has no ore, so a started GatherOreTask leaves the slave
        // LookingForOreSite on its first tick: the status says when it began.
        if (log.gatherStartTick < 0 && unit.harvesterTrait.status === HarvesterStatus.LookingForOreSite) {
            log.gatherStartTick = world.currentTick;
        }
    }
    return log;
}

describe('SlaveReloadRate: the rest after payment', () => {
    test('AC-4 an enslaved slave runs no GatherOreTask for SlaveReloadRate ticks after it pays', () => {
        const world = makeWorld({});
        const slave = makeHarvester(world, { rx: 12, minerRx: 11, reloadRate: 25 });
        const log = runPayment(world, slave, 30);
        expect(log.payTick).toBeGreaterThan(0);
        expect(log.queueAtPay).toEqual([WaitTicksTask, GatherOreTask]);
        expect(log.gatherStartTick - log.payTick).toBeGreaterThanOrEqual(25);
    });

    test('AC-5 the GatherOreTask starts once SlaveReloadRate ticks have passed since the payment', () => {
        const world = makeWorld({});
        const slave = makeHarvester(world, { rx: 12, minerRx: 11, reloadRate: 25 });
        const log = runPayment(world, slave, 30);
        expect(log.gatherStartTick - log.payTick).toBe(25);
        const other = makeWorld({});
        const restless = makeHarvester(other, { rx: 12, minerRx: 11, reloadRate: 7 });
        const quick = runPayment(other, restless, 10);
        expect(quick.gatherStartTick - quick.payTick).toBe(7);
    });

    test('AC-6 the dock is free on the payment tick', () => {
        const world = makeWorld({});
        const slave = makeHarvester(world, { rx: 12, minerRx: 11, reloadRate: 25 });
        const log = runPayment(world, slave, 30);
        expect(log.undockTick).toBe(log.payTick);
    });

    test('AC-4 a slave re-aimed during its rest is left with exactly one GatherOreTask', () => {
        // SlaveMinerTrait.restartGather (a pack-up) cancels the queue and adds
        // a fresh gather while the WaitTicksTask is running; the gather queued
        // behind the wait has not started, so cancelling it must drop it.
        const world = makeWorld({});
        const slave = makeHarvester(world, { rx: 12, minerRx: 11, reloadRate: 25 });
        const log = runPayment(world, slave, 3);
        expect(tasksOf(slave).map((t: any) => t.constructor)).toEqual([WaitTicksTask, GatherOreTask]);
        expect(world.currentTick - log.payTick).toBe(3);
        (new SlaveMinerTrait() as any).restartGather(slave, world);
        const gathers = tasksOf(slave).filter((t: any) => t instanceof GatherOreTask);
        expect(gathers).toHaveLength(1);
        // 9.13 AC-7: the rest was cut short, the slave still comes out healed.
        expect((gathers[0] as any).afterDelivery).toBe(true);
    });

    test('AC-10 a freed slave cannot deposit its old load', () => {
        const world = makeWorld({});
        const freed = makeHarvester(world, { rx: 12, minerRx: 11, freed: true });
        const log = runPayment(world, freed, 2);
        expect(freed.healthTrait.health).toBe(40);
        expect(log.payTick).toBe(-1);
        expect(log.gatherStartTick).toBe(-1);
        // A vehicle dumps one ore type per cycle (task 5.5g, SPEC-HARV-17):
        // its ore is paid on E+16, the gate pass 15 ticks on (E+31) finds the
        // store empty, and it leaves the dock and starts out on the next tick.
        const other = makeWorld({});
        const vehicle = makeHarvester(other, { rx: 12, infantry: false });
        const run = runPayment(other, vehicle, 17);
        expect(vehicle.healthTrait.health).toBe(40);
        expect(run.payTick).toBeGreaterThan(0);
        expect(run.undockTick - run.payTick).toBe(16);
        expect(run.gatherStartTick).toBe(run.undockTick);
    });
});

// --- the bale pace --------------------------------------------------------

/** Starts a GatherOreTask and ticks until `bales` bales are taken (or the budget runs out). */
function digBales(world: World, unit: any, bales: number, budget = 2000) {
    const gather: any = new GatherOreTask(world);
    // The target-line refresh would build a locomotor for a MoveTask child,
    // which this map stub cannot; the lines are not under test.
    gather.useChildTargetLines = false;
    unit.unitOrderTrait.addTask(gather);
    for (let i = 0; i < budget && world.bales.length < bales; i++) {
        tick(world, unit);
    }
    return gather;
}

describe('HarvestRate: the bale pace', () => {
    test('AC-8 an infantry harvester on ore with room left takes a bale every HarvestRate ticks', () => {
        const world = makeWorld({ 10: 50 });
        const slave = makeHarvester(world, { rx: 10, minerRx: 11, harvestRate: 150 });
        digBales(world, slave, 4);
        expect(gaps(world.bales.map((b) => b.tick))).toEqual([150, 150, 150]);
    });

    test('AC-8 the pace is the infantry type\'s HarvestRate, while enslaved, down to 1', () => {
        for (const harvestRate of [7, 1]) {
            const world = makeWorld({ 10: 50 });
            const slave = makeHarvester(world, { rx: 10, minerRx: 11, harvestRate });
            digBales(world, slave, 4);
            expect(gaps(world.bales.map((b) => b.tick))).toEqual([harvestRate, harvestRate, harvestRate]);
        }
    });

    test('AC-9 a vehicle harvester keeps its own pace of one bale every 19 ticks, not HarvestRate', () => {
        // Task 5.5g (SPEC-HARV-15): 9 x [General] HarvesterLoadRate (2) + 1.
        // Before it the pace was WaitMinutesTask(1 / 60) + 1 = 16.
        const world = makeWorld({ 10: 50 });
        const harvester = makeHarvester(world, { rx: 10, infantry: false, harvestRate: 150 });
        digBales(world, harvester, 4);
        expect(gaps(world.bales.map((b) => b.tick))).toEqual([19, 19, 19]);
    });

    test('AC-9 a vehicle harvester whose bale fills the bin still waits out the bale before it leaves', () => {
        const world = makeWorld({ 10: 50 });
        const harvester = makeHarvester(world, { rx: 10, infantry: false, storage: 2 });
        digBales(world, harvester, 2);
        expect(harvester.harvesterTrait.status).toBe(HarvesterStatus.Harvesting);
        expect(tasksOf(harvester).some((t: any) => t instanceof ReturnOreTask)).toBe(false);
    });

    test('AC-10 the slave whose bale fills its bin heads home on that tick', () => {
        const world = makeWorld({ 10: 50 });
        const slave = makeHarvester(world, { rx: 10, minerRx: 11, storage: 3 });
        digBales(world, slave, 3);
        const fullTick = world.bales[2].tick;
        expect(world.currentTick).toBe(fullTick);
        expect(slave.harvesterTrait.isFull()).toBe(true);
        // The plain refinery has no dock, so the ReturnOreTask that ran on this
        // tick leaves the slave LookingForRefinery; a slave still waiting out
        // the bale would be Harvesting.
        expect(slave.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
    });

    test('AC-11 the slave whose bale empties its cell starts its next search on that tick', () => {
        const world = makeWorld({ 10: 2, 13: 20 });
        const slave = makeHarvester(world, { rx: 10, minerRx: 11 });
        const gather = digBales(world, slave, 2);
        expect(world.bales.map((b) => b.rx)).toEqual([10, 10]);
        expect(world.currentTick).toBe(world.bales[1].tick);
        expect(slave.harvesterTrait.status).toBe(HarvesterStatus.MovingToOreSite);
        const move = gather.children.find((child: any) => child instanceof MoveTask);
        expect(move?.targetTile.rx).toBe(13);
    });
});

// --- the scan radius ------------------------------------------------------

/** Runs one gather tick and returns the column the unit was sent to, or undefined. */
function gatherDestination(world: World, unit: any, status?: HarvesterStatus) {
    const gather: any = new GatherOreTask(world);
    gather.onStart(unit);
    if (status !== undefined) {
        unit.harvesterTrait.status = status;
    }
    gather.onTick(unit);
    const move = gather.children.find((child: any) => child instanceof MoveTask);
    return move?.targetTile.rx;
}

describe('SlaveMinerSlaveScan: the slave scan radius', () => {
    test('AC-12 an enslaved slave finds ore at ring SlaveMinerSlaveScan - 1', () => {
        // TiberiumLongScan 10 would stop short of ring 13: the slave radius rules.
        const world = makeWorld({ 33: 5 }, { tiberiumShortScan: 6, tiberiumLongScan: 10, slaveMinerSlaveScan: 14 });
        const slave = makeHarvester(world, { rx: 20, minerRx: 20 });
        expect(gatherDestination(world, slave)).toBe(33);
    });

    test('AC-13 an enslaved slave does not find ore at ring SlaveMinerSlaveScan', () => {
        // TiberiumLongScan 51 would reach ring 14: the slave radius rules.
        const world = makeWorld({ 34: 5 }, { tiberiumShortScan: 6, tiberiumLongScan: 51, slaveMinerSlaveScan: 14 });
        const slave = makeHarvester(world, { rx: 20, minerRx: 20 });
        expect(gatherDestination(world, slave)).toBeUndefined();
        expect(slave.harvesterTrait.status).toBe(HarvesterStatus.LookingForOreSite);
    });

    test('AC-14 the rescan after the slave\'s cell runs out uses SlaveMinerSlaveScan', () => {
        // Loaded, on a spent cell, ore at ring 10 from the miner: past
        // TiberiumShortScan 6, so the short rescan would send it home.
        const world = makeWorld({ 30: 5 }, { tiberiumShortScan: 6, tiberiumLongScan: 32, slaveMinerSlaveScan: 14 });
        const slave = makeHarvester(world, { rx: 25, minerRx: 20 });
        slave.harvesterTrait.ore = 2;
        expect(gatherDestination(world, slave, HarvesterStatus.Harvesting)).toBe(30);
        expect(slave.harvesterTrait.status).toBe(HarvesterStatus.MovingToOreSite);
    });

    test('AC-14 after a spent cell the slave heads for the ore its master-centred check found', () => {
        // The spent cell S (15) is 5 cells west of the master (20); the only
        // other ore (30) is ring 10 from the master but ring 15 from S. The
        // check scans from the master and finds it, so the destination must be
        // that site, not a second scan around S that stops at ring 13.
        const world = makeWorld({ 15: 1, 30: 5 }, { tiberiumShortScan: 6, tiberiumLongScan: 32, slaveMinerSlaveScan: 14 });
        const slave = makeHarvester(world, { rx: 15, minerRx: 20 });
        const gather = digBales(world, slave, 1);
        expect(world.bales.map((b) => b.rx)).toEqual([15]);
        expect(world.currentTick).toBe(world.bales[0].tick);
        expect(slave.harvesterTrait.status).toBe(HarvesterStatus.MovingToOreSite);
        const move = gather.children.find((child: any) => child instanceof MoveTask);
        expect(move?.targetTile.rx).toBe(30);
    });

    test('AC-15 a vehicle harvester keeps TiberiumShortScan / TiberiumLongScan', () => {
        const general = { tiberiumShortScan: 6, tiberiumLongScan: 32, slaveMinerSlaveScan: 14 };
        // Ore 20 rings out: past the slave radius, inside TiberiumLongScan.
        for (const opts of [
            { rx: 20, infantry: false },
        ] as HarvesterOptions[]) {
            const world = makeWorld({ 40: 5 }, general);
            expect(gatherDestination(world, makeHarvester(world, opts))).toBe(40);
        }
        // A loaded vehicle on a spent cell with ore 10 rings out: the short
        // rescan misses it, so it heads home.
        const world = makeWorld({ 30: 5 }, general);
        const harvester = makeHarvester(world, { rx: 20, infantry: false });
        harvester.harvesterTrait.ore = 2;
        expect(gatherDestination(world, harvester, HarvesterStatus.Harvesting)).toBeUndefined();
        expect(harvester.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
    });
});

test('9.13 AC-7 and 9.13 AC-8 full health when the rest expires without delaying gathering', () => {
    for (const reloadRate of [0, 7, 25]) {
        const world = makeWorld({});
        const slave = makeHarvester(world, { rx: 12, minerRx: 11, reloadRate });
        const log = runPayment(world, slave, reloadRate + 1);
        expect(log.gatherStartTick - log.payTick).toBe(reloadRate);
        expect(slave.healthTrait.getHitPoints()).toBe(125);
        if (reloadRate > 0) {
            const early = makeWorld({});
            const resting = makeHarvester(early, { rx: 12, minerRx: 11, reloadRate });
            runPayment(early, resting, reloadRate - 1);
            expect(resting.healthTrait.health).toBe(40);
        }
    }
});
