import { describe, expect, test } from 'bun:test';
// HarvesterTrait sits at the head of the task-module import cycle; importing it
// first reproduces the app's load order (see RetailFidelityRound2.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { HarvesterStatus, HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { IniFile } from '@/data/IniFile';
import { TiberiumType } from '@/engine/type/TiberiumType';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { LandType } from '@/game/type/LandType';

// Task yr-harvester-retail-gaps-rates (yr-port 5.5g): the vehicle harvester's
// retail rates. c-lines are ReSource gamemd.exe.c.
// - The bale clock: the animation stage (+0xF8 value, +0x10C rate) steps after
//   MissionClass::Update, so an action gated on "value >= 9" fires 9 x rate + 1
//   frames after the stage reset. A bale resets it with [General]
//   HarvesterLoadRate (ProcessResourceHarvesting, 682498-682510); status 0 -> 1
//   resets it with a literal 2 (683346-683352); a dry cell zeroes the rate and
//   case 1 restarts it on the next frame (682515-682520, 683375-683383).
// - The dump: one ore type per cycle, ore first, each GiveTiberium call
//   truncated (682738-682773, 0x4F9610 at 210976-210981); the dock is left on
//   the tick after the pass that finds the store empty (0x73D630, asm 1427960-1427968).
// - The failed long scan: status 4 and a 105-frame mission delay (683366-683371).

function generalRulesFrom(extra: string): GeneralRules {
    const rules = new GeneralRules();
    const base = 'ParadropPlane=PDPLANE\n' +
        ['Power', 'Factory', 'Barracks', 'Radar', 'Tech', 'Proc'].map((c) => `Prerequisite${c}=X\n`).join('');
    rules.readIni(new IniFile('[General]\n' + base + extra).getSection('General') as any);
    return rules;
}

describe('rules reads', () => {
    test('AC-1 an absent [General] HarvesterLoadRate reads as the integer 2', () => {
        expect(generalRulesFrom('').harvesterLoadRate).toBe(2);
        expect(generalRulesFrom('HarvesterLoadRate=3\n').harvesterLoadRate).toBe(3);
    });
    test('AC-2 an absent [General] HarvesterDumpRate reads as the double 0.016', () => {
        expect(generalRulesFrom('').harvesterDumpRate).toBe(0.016);
        // A present key is a ReadDouble key: the float32 of its text (SPEC-RULES-20).
        expect(generalRulesFrom('HarvesterDumpRate=.02\n').harvesterDumpRate).toBe(Math.fround(0.02));
    });
});

// --- a one-row map with ore cells that hold bales --------------------------

interface World {
    currentTick: number;
    bales: { tick: number; rx: number }[];
    [key: string]: any;
}

/** Stock [General] values that the harvester tasks read. */
const STOCK_GENERAL = {
    closeEnough: 2,
    tiberiumShortScan: 6,
    tiberiumLongScan: 32,
    slaveMinerSlaveScan: 14,
    purifierBonus: 0.25,
    harvesterLoadRate: 2,
    harvesterDumpRate: 0.016,
    // rulesmd.ini [General] AIVirtualPurifiers=4,2,0, by difficulty index.
    aiVirtualPurifiers: [4, 2, 0],
};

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
            general: { ...STOCK_GENERAL, ...general },
            getTiberium: (type: TiberiumType) => ({ value: type === TiberiumType.Gems ? 50 : 25 }),
        },
        areFriendly: () => true,
        unspawnObject: (overlay: any) => {
            overlays.delete(overlay.tile);
            overlay.tile.landType = LandType.Clear;
        },
    };
    for (const [key, count] of Object.entries(ore)) {
        const tile = tiles.getByMapCoords(Number(key), 0);
        let bails = count;
        overlays.set(tile, {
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
        });
    }
    return world;
}

interface HarvesterOptions {
    rx: number;
    infantry?: boolean;
    /** Column of the live master; undefined = not enslaved. */
    minerRx?: number;
    storage?: number;
    purifiers?: number;
    /** `difficultyIndex`: the house's section index, 0 = [Easy] (SPEC-DIFF-2). */
    ai?: { difficulty: number; difficultyIndex: number };
}

function makeHarvester(world: World, opts: HarvesterOptions): any {
    const infantry = opts.infantry ?? false;
    const buildings: any[] = [{ rules: { refinery: true } }];
    for (let i = 0; i < (opts.purifiers ?? 0); i++) {
        buildings.push({ rules: { orePurifier: true } });
    }
    const owner: any = {
        name: 'p1', credits: 0, isAi: !!opts.ai, aiDifficulty: opts.ai?.difficulty,
        difficultyIndex: opts.ai?.difficultyIndex,
        buildings, isCombatant: () => true,
    };
    const unit: any = {
        name: infantry ? 'SLAV' : 'HORV',
        isSpawned: true,
        isDestroyed: false,
        isDisposed: false,
        tile: world.map.tiles.getByMapCoords(opts.rx, 0),
        onBridge: false,
        direction: 270,
        isInfantry: () => infantry,
        rules: { speedType: 0, slaved: infantry, harvester: true, harvestRate: infantry ? 150 : 1 },
        owner,
        harvesterTrait: new HarvesterTrait(opts.storage ?? 20),
        moveTrait: { isDisabled: () => false },
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    if (opts.minerRx !== undefined) {
        unit.slaveOwnerMiner = {
            name: 'YAREFN',
            isSpawned: true,
            isDestroyed: false,
            tile: world.map.tiles.getByMapCoords(opts.minerRx, 0),
            rules: { slaveReloadRate: 25 },
        };
    }
    return unit;
}

/** One game tick: the order queue, then (when asked) the harvester trait. */
const tick = (world: World, unit: any, traitToo = false) => {
    world.currentTick++;
    unit.unitOrderTrait[NotifyTick.onTick](unit, world);
    if (traitToo) {
        unit.harvesterTrait[NotifyTick.onTick](unit, world);
    }
};

const tasksOf = (unit: any): any[] => unit.unitOrderTrait.getTasks();
const gaps = (ticks: number[]) => ticks.slice(1).map((t, i) => t - ticks[i]);

/** Queues a GatherOreTask and ticks until `bales` bales are taken (or the budget runs out). */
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

// --- the bale clock (SPEC-HARV-15) -----------------------------------------

describe('the bale clock', () => {
    test('AC-3 a vehicle on ore with room left takes a bale every 9 x HarvesterLoadRate + 1 ticks', () => {
        const world = makeWorld({ 10: 50 });
        digBales(world, makeHarvester(world, { rx: 10 }), 4);
        expect(gaps(world.bales.map((b) => b.tick))).toEqual([19, 19, 19]);
        const slow = makeWorld({ 10: 50 }, { harvesterLoadRate: 3 });
        digBales(slow, makeHarvester(slow, { rx: 10 }), 4);
        expect(gaps(slow.bales.map((b) => b.tick))).toEqual([28, 28, 28]);
    });

    test('AC-5 a vehicle GatherOreTask started on an ore cell takes its first bale 19 ticks after the scan', () => {
        // The scan runs on the task's first tick (tick 1). Status 0 -> 1 resets
        // the stage with a literal rate 2, whatever HarvesterLoadRate says.
        for (const harvesterLoadRate of [2, 5]) {
            const world = makeWorld({ 10: 50 }, { harvesterLoadRate });
            digBales(world, makeHarvester(world, { rx: 10 }), 1);
            expect(world.bales[0].tick - 1).toBe(19);
        }
    });

    /**
     * Mines cell 10 dry (2 bales), and returns the tick D on which the dry
     * cell sent the harvester toward cell 11, with the gather task.
     */
    function mineDry(world: World, unit: any) {
        const gather = digBales(world, unit, 2);
        expect(world.bales.map((b) => b.rx)).toEqual([10, 10]);
        for (let i = 0; i < 100 && !gather.children.some((c: any) => c instanceof MoveTask); i++) {
            tick(world, unit);
        }
        const move = gather.children.find((c: any) => c instanceof MoveTask);
        expect(move?.targetTile.rx).toBe(11);
        return { gather, dryTick: world.currentTick };
    }

    test('AC-4 after a dry cell the first bale on the next cell comes no earlier than 9 x rate + 2 ticks', () => {
        // The dry tick itself comes one bale period after the last bale: the
        // dry test runs on the tick the next bale would have been taken.
        const world = makeWorld({ 10: 2, 11: 20 });
        const unit = makeHarvester(world, { rx: 10 });
        const { gather, dryTick } = mineDry(world, unit);
        expect(dryTick - world.bales[1].tick).toBe(19);
        // Arrive at once: the move is replaced by a teleport onto cell 11.
        gather.children.length = 0;
        unit.tile = world.map.tiles.getByMapCoords(11, 0);
        for (let i = 0; i < 100 && world.bales.length < 3; i++) {
            tick(world, unit);
        }
        expect(world.bales[2].rx).toBe(11);
        expect(world.bales[2].tick - dryTick).toBe(9 * 2 + 2);
    });

    test('AC-4 a move that outlasts the clock takes the bale on the arrival tick', () => {
        const world = makeWorld({ 10: 2, 11: 20 });
        const unit = makeHarvester(world, { rx: 10 });
        const { gather, dryTick } = mineDry(world, unit);
        // A 29-tick drive: a wait child stands in for the MoveTask.
        gather.children.length = 0;
        gather.children.push(new WaitTicksTask(28));
        unit.tile = world.map.tiles.getByMapCoords(11, 0);
        for (let i = 0; i < 100 && world.bales.length < 3; i++) {
            tick(world, unit);
        }
        expect(world.bales[2].tick - dryTick).toBe(29);
    });
});

// --- the dump (SPEC-HARV-17) -----------------------------------------------

/**
 * Puts a loaded vehicle at the Docking step of a running ReturnOreTask and
 * ticks until it has left the dock (or `budget` runs out). Records every
 * credit change and the tick the refinery let the unit go.
 */
function runDock(world: World, unit: any, cargo: { ore?: number; gems?: number }, budget = 200) {
    const log = { dockTick: -1, credits: [] as { tick: number; delta: number }[], undockTick: -1, queueAtUndock: [] as any[] };
    const refinery = {
        isSpawned: true,
        owner: unit.owner,
        rules: { refinery: true },
        warpedOutTrait: { isActive: () => false },
        dockTrait: {
            dockUnitAt: () => { log.dockTick = world.currentTick; },
            undockUnit: () => {
                log.undockTick = world.currentTick;
                log.queueAtUndock = tasksOf(unit).map((t: any) => t.constructor);
            },
            unreserveDockForUnit: () => {},
        },
    };
    const task: any = new ReturnOreTask(world);
    task.status = TaskStatus.Running;
    task.target = refinery;
    unit.harvesterTrait.ore = cargo.ore ?? 0;
    unit.harvesterTrait.gems = cargo.gems ?? 0;
    unit.harvesterTrait.status = HarvesterStatus.Docking;
    unit.unitOrderTrait.addTask(task);
    for (let i = 0; i < budget && log.undockTick < 0; i++) {
        const before = unit.owner.credits;
        tick(world, unit);
        if (unit.owner.credits !== before) {
            log.credits.push({ tick: world.currentTick, delta: unit.owner.credits - before });
        }
    }
    return log;
}

describe('the dump', () => {
    // Retail UnitClass::Mission_Unload 0x73D630, status 3. The entry pass on
    // tick E resets the stage and returns the mission delay ([Unload] Rate x
    // 900 + Random(0,2) = 14..16 frames, not modelled: under stock rules the
    // draw moves no tick, so it cannot be forced here). Every dump pass returns
    // 1 (loc_73E5B1), so after that wait the gate value >= ceil(HarvesterDumpRate
    // x 900) runs every frame. The stage steps after the mission: a pass on E+k
    // reads k - 1, a pass k ticks after a dump reads k (a dump zeroes only the
    // value). The pass that finds the store empty sets status 4; the harvester
    // leaves on the next tick.
    test('AC-7 a vehicle credits its first ore type on E+16, E = the PreparingToUnload tick', () => {
        const world = makeWorld({});
        const log = runDock(world, makeHarvester(world, { rx: 12 }), { ore: 10 });
        expect(log.dockTick).toBeGreaterThan(0);
        expect(log.credits).toEqual([{ tick: log.dockTick + 16, delta: 250 }]);
        // Gems alone are the first ore type too.
        const gemsOnly = makeWorld({});
        const gems = runDock(gemsOnly, makeHarvester(gemsOnly, { rx: 12 }), { gems: 2 });
        expect(gems.credits).toEqual([{ tick: gems.dockTick + 16, delta: 100 }]);
    });

    test('AC-8 with ore and gems aboard the gems are credited 15 ticks after the ore', () => {
        const world = makeWorld({});
        const log = runDock(world, makeHarvester(world, { rx: 12 }), { ore: 4, gems: 3 });
        expect(log.credits).toEqual([
            { tick: log.dockTick + 16, delta: 100 },
            { tick: log.dockTick + 31, delta: 150 },
        ]);
    });

    test('AC-9 the vehicle leaves the dock 1 tick after the pass that finds the store empty', () => {
        // Ore only: dump E+16, empty pass E+31, leave E+32.
        const oreOnly = makeWorld({});
        const one = runDock(oreOnly, makeHarvester(oreOnly, { rx: 12 }), { ore: 10 });
        expect(one.undockTick - one.dockTick).toBe(32);
        // Ore and gems: E+16, E+31, empty pass E+46, leave E+47.
        const both = makeWorld({});
        const two = runDock(both, makeHarvester(both, { rx: 12 }), { ore: 4, gems: 3 });
        expect(two.undockTick - two.dockTick).toBe(47);
        // It goes back out on that tick, with no rest in between: the ending
        // return task is still in the queue, the next gather right behind it.
        expect(two.queueAtUndock).toEqual([ReturnOreTask, GatherOreTask]);
        // An empty store on entry: the first gate pass (E+16) finds it empty.
        const empty = makeWorld({});
        const none = runDock(empty, makeHarvester(empty, { rx: 12 }), {});
        expect(none.credits).toEqual([]);
        expect(none.undockTick - none.dockTick).toBe(17);
    });

    test('AC-7..AC-9 a non-stock HarvesterDumpRate: first dump E + ceil(rate x 900) + 1, then every ceil(rate x 900)', () => {
        // .03 x 900 = 27: the first pass to read 27 is on E+28; a dump zeroes
        // the value, so the next pass to read 27 is 27 ticks on.
        const both = makeWorld({}, { harvesterDumpRate: 0.03 });
        const two = runDock(both, makeHarvester(both, { rx: 12 }), { ore: 4, gems: 3 });
        expect(two.credits.map((c) => c.tick - two.dockTick)).toEqual([28, 55]);
        expect(two.undockTick - two.dockTick).toBe(83);
        const oreOnly = makeWorld({}, { harvesterDumpRate: 0.03 });
        const one = runDock(oreOnly, makeHarvester(oreOnly, { rx: 12 }), { ore: 1 });
        expect(one.credits.map((c) => c.tick - one.dockTick)).toEqual([28]);
        expect(one.undockTick - one.dockTick).toBe(56);
    });

    test('AC-10 13 ore bales with 5 purifiers credit 731', () => {
        // GiveTiberium(13) = 325, then GiveTiberium(5 x .25 x 13 = 16.25) = 406;
        // one-step pricing floor(325 x .25) x 5 would give 405.
        const world = makeWorld({});
        const unit = makeHarvester(world, { rx: 12, purifiers: 5 });
        runDock(world, unit, { ore: 13 });
        expect(unit.owner.credits).toBe(731);
    });

    test('AC-10 the AI virtual purifiers join the bonus call', () => {
        // Brutal AI (difficulty index 0, [Easy]): AIVirtualPurifiers[0] = 4
        // virtual purifiers, 4 x .25 x 13 = 13 bales -> 325.
        const world = makeWorld({});
        const unit = makeHarvester(world, { rx: 12, ai: { difficulty: 0, difficultyIndex: 0 } });
        runDock(world, unit, { ore: 13, gems: 3 });
        // Gems: 3 x 50 = 150, then 4 x .25 x 3 = 3 bales -> 150.
        expect(unit.owner.credits).toBe(650 + 300);
    });
});

// --- the failed long scan (SPEC-HARV-5, -18) --------------------------------

/** Queues a GatherOreTask on a map with no ore and logs the status every tick. */
function runNoOre(world: World, unit: any, ticks: number) {
    unit.unitOrderTrait.addTask(new GatherOreTask(world));
    const log: { tick: number; status: HarvesterStatus; tasks: any[] }[] = [];
    for (let i = 0; i < ticks; i++) {
        tick(world, unit, true);
        log.push({ tick: world.currentTick, status: unit.harvesterTrait.status, tasks: tasksOf(unit).map((t: any) => t.constructor) });
    }
    const entry = log.find((l) => l.status === HarvesterStatus.LookingForOreSite)!;
    return { log, entryTick: entry.tick };
}

describe('the failed long scan', () => {
    test('AC-12 a vehicle whose long scan finds no ore goes Idle exactly 105 ticks later', () => {
        const world = makeWorld({});
        const { log, entryTick } = runNoOre(world, makeHarvester(world, { rx: 12 }), 200);
        expect(entryTick).toBe(1);
        const idle = log.find((l) => l.tick > entryTick && l.status === HarvesterStatus.Idle)!;
        expect(idle.tick - entryTick).toBe(105);
    });

    test('AC-13 while LookingForOreSite the trait queues no task', () => {
        const world = makeWorld({});
        const { log, entryTick } = runNoOre(world, makeHarvester(world, { rx: 12 }), 200);
        const looking = log.filter((l) => l.tick >= entryTick && l.tick < entryTick + 105);
        expect(looking.every((l) => l.status === HarvesterStatus.LookingForOreSite)).toBe(true);
        expect(looking.every((l) => l.tasks.length === 0)).toBe(true);
    });

    test('AC-12 the Idle that follows keeps the 20 s floor of SPEC-HARV-7: no scan of its own', () => {
        const world = makeWorld({});
        const { log, entryTick } = runNoOre(world, makeHarvester(world, { rx: 12 }), 600);
        const idleTick = entryTick + 105;
        const nextGather = log.find((l) => l.tick > idleTick && l.tasks.length > 0)
            ?? log.find((l) => l.tick > idleTick && l.status === HarvesterStatus.LookingForOreSite);
        expect(nextGather).toBeDefined();
        expect(nextGather!.tick - idleTick).toBeGreaterThan(300);
    });

    test('AC-14 a leftover Idle counter does not shorten the 105 ticks', () => {
        const world = makeWorld({});
        const unit = makeHarvester(world, { rx: 12 });
        (unit.harvesterTrait as any).ticksSinceLastOreCheck = 300;
        const { log, entryTick } = runNoOre(world, unit, 200);
        const idle = log.find((l) => l.tick > entryTick && l.status === HarvesterStatus.Idle)!;
        expect(idle.tick - entryTick).toBe(105);
        expect(log.filter((l) => l.tick < idle.tick).every((l) => l.tasks.length === 0)).toBe(true);
    });

    test('AC-15 an enslaved slave keeps the 20 s re-poll while LookingForOreSite', () => {
        const world = makeWorld({});
        const slave = makeHarvester(world, { rx: 12, infantry: true, minerRx: 12 });
        const { log, entryTick } = runNoOre(world, slave, 400);
        expect(log.find((l) => l.tick === entryTick + 105)!.status).toBe(HarvesterStatus.LookingForOreSite);
        const repoll = log.find((l) => l.tick > entryTick && l.tasks.length > 0);
        // The counter starts at 0 on the entry tick and fires once it is past
        // 20 s x 15 = 300.
        expect(repoll!.tick - entryTick).toBe(301);
        expect(log.filter((l) => l.tick > entryTick).every((l) => l.status === HarvesterStatus.LookingForOreSite)).toBe(true);
    });
});
