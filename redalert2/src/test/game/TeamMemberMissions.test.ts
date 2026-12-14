// yr-port 1.6b-2b-2 team-member-missions: the mission term 0x5B36E0 of the join test 0x6EA610
// (`Recruitable` of the candidate's mission in [MissionControl]), the mission field of a map line
// ([Units], [Infantry], [Aircraft]: Sleep, Harmless, Sticky, Hunt, Area Guard) and the one mission
// model of the 1.6b-2c seam (kflow/tasks/ACTIVE/team-member-missions, AC-1..AC-28; spec
// kflow/specs/teams-scripts.md SPEC-TEAM-67..72). Addresses are gamemd.exe 1.001.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MapFile } from '@/data/MapFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { applyMapMission, StandingMissionTask } from '@/game/gameobject/task/StandingMissionTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { currentMission } from '@/game/gameobject/unit/crush';
import { MissionControlRules, readMissionControls } from '@/game/rules/MissionControlRules';
import { createTeam, type Team } from '@/game/team/Team';
import { findMission, Mission, MISSION_INI_NAMES } from '@/game/type/Mission';
import {
    centre, E1, entry, fakeTask, house, inf, MTNK, setup, STOCK_RECRUITABLE_INI, tank, teamType,
    type FakeGame, type FakeHouse, type FakeObject,
} from '@/test/game/teamFakes';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const { Game } = await import('@/game/Game');

/** The 13 missions of stock rulesmd.ini with `Recruitable=no` (rulesmd.ini:30446-30581), in Mission order. */
const STOCK_NOT_RECRUITABLE = [
    'Sleep', 'Retreat', 'Sticky', 'Enter', 'Capture', 'Eaten', 'Harvest', 'Hunt', 'Unload', 'Sabotage',
    'Construction', 'Selling', 'Harmless',
];

// ---------------------------------------------------------------------------------------------
// The MissionControl record: Recruitable (+6) (SPEC-TEAM-67)
// ---------------------------------------------------------------------------------------------

describe('MissionControlRules: Recruitable (SPEC-TEAM-67)', () => {
    const section = (ini: string) => new IniFile(ini).getSection('Guard') as any;

    test('1.6b-2b-2 AC-1 a section with no Recruitable key keeps the constructor\'s yes', () => {
        expect(new MissionControlRules().recruitable).toBe(true);
        expect(new MissionControlRules().readIni(section('[Guard]\nRate=.030\n')).recruitable).toBe(true);
    });

    test('1.6b-2b-2 AC-1 Recruitable=no reads as false, Recruitable=yes as true', () => {
        expect(new MissionControlRules().readIni(section('[Guard]\nRecruitable=no\n')).recruitable).toBe(false);
        expect(new MissionControlRules().readIni(section('[Guard]\nRecruitable=yes\n')).recruitable).toBe(true);
    });

    test('1.6b-2b-2 AC-2 (excerpt) the Recruitable lines of the stock sections give exactly the 13 missions', () => {
        const controls = readMissionControls(new IniFile(STOCK_RECRUITABLE_INI));
        expect(MISSION_INI_NAMES.filter((_, mission) => !controls[mission].recruitable)).toEqual(STOCK_NOT_RECRUITABLE);
    });
});

// ---------------------------------------------------------------------------------------------
// The mission name search 0x5B3910 and the map line field (SPEC-TEAM-69)
// ---------------------------------------------------------------------------------------------

describe('findMission 0x5B3910 and the mission field of a map line (SPEC-TEAM-69)', () => {
    test('1.6b-2b-2 AC-10 findMission matches without case: `area guard` is AreaGuard, `Foo` is -1', () => {
        expect(findMission('area guard')).toBe(Mission.AreaGuard);
        expect(findMission('Foo')).toBe(-1);
        expect(findMission('')).toBe(-1);
        // A line that ends before the field: retail's null token (c:362460-362461).
        expect(findMission(undefined)).toBe(-1);
        // _strcmpi compares whole strings: a prefix or a padded name is no match.
        expect([findMission('Area'), findMission(' Sleep'), findMission('Sleep ')]).toEqual([-1, -1, -1]);
    });

    test('1.6b-2b-2 AC-10 every name of off_816CAC finds its own index, in any case', () => {
        expect(MISSION_INI_NAMES.map((name) => findMission(name))).toEqual(MISSION_INI_NAMES.map((_, index) => index));
        expect(MISSION_INI_NAMES.map((name) => findMission(name.toUpperCase()))).toEqual(MISSION_INI_NAMES.map((_, index) => index));
    });

    /** The three Foot readers over one map text, run by the real MapFile methods. */
    function readFoot(sections: string) {
        const ini = new IniFile(sections);
        const reader: any = Object.create(MapFile.prototype);
        reader.getSection = (name: string) => ini.getSection(name);
        MapFile.prototype.readVehicles.call(reader);
        MapFile.prototype.readInfantries.call(reader);
        MapFile.prototype.readAircrafts.call(reader);
        return reader;
    }

    test('1.6b-2b-2 AC-9 field 6 of a [Units], [Infantry] and [Aircraft] line is the object\'s mission text', () => {
        const r = readFoot([
            '[Units]', '0=Neutral,HTNK,256,10,20,64,Sleep,None,0,-1,0,-1,0,1,1', '1=Neutral,HTNK,256,11,20,64,Area Guard,None,0,-1,0,-1,0,1,1',
            '[Infantry]', '0=Neutral,E1,256,7,8,2,Hunt,64,None,0,-1,0,0,1,1', '1=Neutral,E1,256,7,9,2,sticky,64,None,0,-1,0,0,1,1',
            '[Aircraft]', '0=Neutral,ORCA,256,5,6,64,Harmless,None,0,-1,0,1',
            '',
        ].join('\n'));
        expect({
            vehicles: r.vehicles.map((v: any) => v.mission),
            infantries: r.infantries.map((i: any) => i.mission),
            aircrafts: r.aircrafts.map((a: any) => a.mission),
        }).toEqual({ vehicles: ['Sleep', 'Area Guard'], infantries: ['Hunt', 'sticky'], aircrafts: ['Harmless'] });
    });
});

// ---------------------------------------------------------------------------------------------
// The port's current mission (SPEC-TEAM-71)
// ---------------------------------------------------------------------------------------------

describe('currentMission with an empty queue (SPEC-TEAM-71)', () => {
    const idle = (guardMode: boolean) => ({ guardMode, unitOrderTrait: { getTasks: () => [] } });

    test('1.6b-2b-2 AC-7 a unit with no task and guardMode on is on Area Guard', () => {
        expect(currentMission(idle(true))).toBe(Mission.AreaGuard);
    });

    test('1.6b-2b-2 AC-8 a unit with no task and guardMode off is on Guard', () => {
        expect(currentMission(idle(false))).toBe(Mission.Guard);
    });

    test('1.6b-2b-2 AC-7 the first task names the mission whatever guardMode says', () => {
        const unit = { guardMode: true, unitOrderTrait: { getTasks: () => [fakeTask(TaskStatus.Running, Mission.Move)] } };
        expect(currentMission(unit)).toBe(Mission.Move);
    });
});

// ---------------------------------------------------------------------------------------------
// The mission term of the join test 0x6EA610 (SPEC-TEAM-68)
// ---------------------------------------------------------------------------------------------

describe('the join test 0x6EA610: the mission term 0x5B36E0 (SPEC-TEAM-68)', () => {
    test('1.6b-2b-2 AC-3 a candidate whose first task reports a mission with Recruitable=no is refused', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const harvesting = tank(owner);
        harvesting.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Harvest));
        const moving = tank(owner);
        moving.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Move));
        expect({ harvesting: team.canJoin(harvesting), moving: team.canJoin(moving) }).toEqual({ harvesting: false, moving: true });
        // The refusal stands after the entry search (c:618554-618561): the entry index is written back.
        expect((team as any).validate(harvesting, false).entry).toBe(0);
    });

    test('1.6b-2b-2 AC-3 each of the 13 stock missions refuses, every other mission passes', () => {
        const refused = MISSION_INI_NAMES.filter((_, mission) => {
            const { team, owner } = setup(teamType([MTNK(2)]));
            const t = tank(owner);
            t.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, mission));
            return !team.canJoin(t);
        });
        expect(refused).toEqual(STOCK_NOT_RECRUITABLE);
    });

    test('1.6b-2b-2 AC-4 force does not pass the mission term: addMember(force) refuses a hunting candidate', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const inForce = tank(owner);
        inForce.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Hunt));
        // A type outside the TaskForce: force carries it past the entry refusal (c:618554), not past the mission.
        const outsider = inf(owner);
        outsider.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Hunt));
        const idleOutsider = inf(owner);
        expect({
            inForce: team.addMember(inForce, true), outsider: team.addMember(outsider, true), idleOutsider: team.addMember(idleOutsider, true),
        }).toEqual({ inForce: false, outsider: false, idleOutsider: true });
        expect(team.members).toEqual([idleOutsider]);
    });

    test('1.6b-2b-2 AC-5 a candidate with an empty queue passes the mission term, guardMode on or off', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const guard = tank(owner);
        const areaGuard = tank(owner);
        (areaGuard as any).guardMode = true;
        expect({ guard: team.canJoin(guard), areaGuard: team.canJoin(areaGuard) }).toEqual({ guard: true, areaGuard: true });
    });

    test('1.6b-2b-2 AC-6 a first task that is cancelling and reports Hunt still refuses the candidate', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const t = tank(owner);
        t.unitOrderTrait.addTask(fakeTask(TaskStatus.Cancelling, Mission.Hunt));
        t.unitOrderTrait.addTask(fakeTask(TaskStatus.NotStarted, Mission.Move));
        expect(team.canJoin(t)).toBe(false);
        // Once the cancelled hunt has left the queue, the move behind it is the mission.
        t.unitOrderTrait.tasks.shift();
        expect(team.canJoin(t)).toBe(true);
    });
});

// ---------------------------------------------------------------------------------------------
// The mission of a map line (SPEC-TEAM-69, -70)
// ---------------------------------------------------------------------------------------------

/**
 * A Foot object as the order queue reads it: a real UnitOrderTrait over a fake unit. `guardMode`
 * follows Techno: `defaultToGuardArea` at the start and after every clearOrders.
 */
function footUnit(f: { armed?: boolean; defaultToGuardArea?: boolean } = {}): any {
    const obj: any = {
        isSpawned: true,
        tile: { rx: 5, ry: 5 },
        guardMode: !!f.defaultToGuardArea,
        guardArea: undefined,
        traits: { filter: () => [] },
        resetGuardModeToIdle() {
            this.guardMode = !!f.defaultToGuardArea;
            this.guardArea = undefined;
        },
        attackTrait: f.armed ? {} : undefined,
    };
    obj.unitOrderTrait = new UnitOrderTrait(obj);
    return obj;
}

/** One tick of the unit's order queue. */
const tick = (obj: any) => obj.unitOrderTrait[NotifyTick.onTick](obj, 1);
/** The classes of the queue's tasks, first to last. */
const queue = (obj: any) => obj.unitOrderTrait.getTasks().map((task: any) => task.constructor.name);

/**
 * Runs the real Game.createInitialMapTechnos over one [Units] line with `mission` in field 6, read
 * by the real MapFile reader. The owner change and the spawn of the fake game drop the object's
 * orders, as an owner change of the real game does (UnitOrderTrait NotifyOwnerChange), so a
 * mission applied before them would be lost.
 */
function placeFromMap(mission: string, f: { armed?: boolean; defaultToGuardArea?: boolean } = {}) {
    const ini = new IniFile(`[Units]\n0=Neutral,HTNK,256,10,20,64,${mission},None,0,-1,0,-1,0,1,1\n`);
    const reader: any = Object.create(MapFile.prototype);
    reader.getSection = (name: string) => ini.getSection(name);
    MapFile.prototype.readVehicles.call(reader);
    const obj = footUnit(f);
    Object.assign(obj, {
        healthTrait: { health: 100, getMaxHitPoints: () => 100, setInitialHitPoints: () => {} },
        rules: {},
        position: { subCell: 0, tileElevation: 0 },
        isBuilding: () => false,
        dispose: () => {},
    });
    const dropOrders = () => {
        obj.unitOrderTrait.clearOrders();
        obj.unitOrderTrait.cancelAllTasks();
    };
    const neutral = { country: { name: 'Neutral' }, isNeutral: true, isObserver: false, isAi: false };
    const game: any = {
        isCampaign: false,
        currentTick: 0,
        rules: { general: { normalTargetingDelay: 15 } },
        playerList: { getAll: () => [neutral] },
        map: { getTags: () => [], tiles: { getByMapCoords: () => obj.tile } },
        validateMapObjectRulesAndArt: () => true,
        createObject: () => obj,
        changeObjectOwner: dropOrders,
        spawnObject: dropOrders,
        destroyObject: () => {},
    };
    Game.prototype.createInitialMapTechnos.call(game, reader.vehicles);
    return obj;
}

describe('the mission of a map line (SPEC-TEAM-69, -70)', () => {
    test('1.6b-2b-2 AC-11 a Sleep line: the spawned object is on Sleep after createInitialMapTechnos', () => {
        const obj = placeFromMap('Sleep');
        expect(currentMission(obj)).toBe(Mission.Sleep);
        expect(queue(obj)).toEqual(['StandingMissionTask']);
    });

    test('1.6b-2b-2 AC-12 a Sticky line: the spawned object is on Sticky', () => {
        expect(currentMission(placeFromMap('Sticky'))).toBe(Mission.Sticky);
    });

    test('1.6b-2b-2 AC-12 a Harmless line: the spawned object is on Harmless', () => {
        expect(currentMission(placeFromMap('Harmless'))).toBe(Mission.Harmless);
    });

    test('1.6b-2b-2 AC-13 a Hunt line on an armed object: its first task is a HuntTask', () => {
        const obj = placeFromMap('Hunt', { armed: true });
        expect(obj.unitOrderTrait.getTasks()[0] instanceof HuntTask).toBe(true);
        expect(currentMission(obj)).toBe(Mission.Hunt);
    });

    test('1.6b-2b-2 AC-13 a Hunt line on an object with no weapon leaves the queue empty (ceiling)', () => {
        const obj = placeFromMap('Hunt', { armed: false });
        expect({ queue: queue(obj), mission: currentMission(obj) }).toEqual({ queue: [], mission: Mission.Guard });
    });

    test('1.6b-2b-2 AC-14 an Area Guard line: the object has guardMode on', () => {
        const obj = placeFromMap('Area Guard');
        expect(obj.guardMode).toBe(true);
        expect(currentMission(obj)).toBe(Mission.AreaGuard);
    });

    test('1.6b-2b-2 AC-15 an Area Guard line: the object\'s queue is empty', () => {
        expect(queue(placeFromMap('Area Guard'))).toEqual([]);
    });

    test('1.6b-2b-2 AC-16 a Guard line or unknown text: the queue is empty and guardMode keeps the type\'s value', () => {
        const state = (obj: any) => ({ queue: queue(obj), guardMode: obj.guardMode });
        expect({
            guard: state(placeFromMap('Guard')),
            unknown: state(placeFromMap('Foo')),
            none: state(placeFromMap('None')),
            // Missions the port gives no start of their own stand as Guard (ceiling).
            harvest: state(placeFromMap('Harvest')),
            move: state(placeFromMap('Move')),
            guardOnAreaGuardType: state(placeFromMap('Guard', { defaultToGuardArea: true })),
        }).toEqual({
            guard: { queue: [], guardMode: false },
            unknown: { queue: [], guardMode: false },
            none: { queue: [], guardMode: false },
            harvest: { queue: [], guardMode: false },
            move: { queue: [], guardMode: false },
            guardOnAreaGuardType: { queue: [], guardMode: true },
        });
    });

    test('1.6b-2b-2 AC-16 applyMapMission ignores -1, as QueueMission 0x5B35E0 does', () => {
        const obj = footUnit({ armed: true });
        applyMapMission(obj, -1, { currentTick: 0 } as any);
        expect({ queue: queue(obj), guardMode: obj.guardMode }).toEqual({ queue: [], guardMode: false });
    });
});

// ---------------------------------------------------------------------------------------------
// The standing mission task (SPEC-TEAM-70): what keeps it and what ends it
// ---------------------------------------------------------------------------------------------

describe('StandingMissionTask (SPEC-TEAM-70)', () => {
    /** A unit on a standing mission whose task has started (one tick ran). */
    function standing(mission: Mission.Sleep | Mission.Harmless | Mission.Sticky = Mission.Sleep) {
        const obj = footUnit();
        applyMapMission(obj, mission, { currentTick: 0 } as any);
        tick(obj);
        return obj;
    }
    /** An order that turns into `tasks` when the queue takes it. */
    const order = (tasks: any[]) => ({ orderType: '0', isValid: () => true, isAllowed: () => true, process: () => tasks, onAdd: () => true });

    test('1.6b-2b-2 AC-17 a unit on a standing Sleep task that receives a move order has lost the Sleep task after one tick', () => {
        const obj = standing();
        const move = new WaitTicksTask(50);
        obj.unitOrderTrait.addOrder(order([move]));
        tick(obj);
        expect(obj.unitOrderTrait.getTasks()).toEqual([move]);
        expect(currentMission(obj)).toBe(Mission.Guard);
    });

    test('1.6b-2b-2 fork-3 a standing task stays first in the queue while nothing else happens', () => {
        const obj = standing();
        for (let i = 0; i < 100; i++) {
            tick(obj);
        }
        expect({ queue: queue(obj), mission: currentMission(obj), status: obj.unitOrderTrait.getTasks()[0].status })
            .toEqual({ queue: ['StandingMissionTask'], mission: Mission.Sleep, status: TaskStatus.Running });
    });

    test('1.6b-2b-2 fork-3 a queued (Shift) order ends the standing task at the next tick and is taken at the one after', () => {
        const obj = standing();
        const move = new WaitTicksTask(50);
        obj.unitOrderTrait.addOrder(order([move]), true);
        tick(obj);
        expect(queue(obj)).toEqual([]);
        // The queue takes an order only at a tick that began with no live task (UnitOrderTrait).
        tick(obj);
        // A queued order adds its 5-tick wait and its guard-mode reset ahead of its tasks.
        expect(obj.unitOrderTrait.getTasks().includes(move)).toBe(true);
        expect(queue(obj)).not.toContain('StandingMissionTask');
    });

    test('1.6b-2b-2 fork-3 a task added behind the standing task ends it and runs at the same tick', () => {
        const obj = standing();
        const wait = new WaitTicksTask(50);
        obj.unitOrderTrait.addTask(wait);
        tick(obj);
        expect({ tasks: obj.unitOrderTrait.getTasks(), status: wait.status }).toEqual({ tasks: [wait], status: TaskStatus.Running });
    });

    test('1.6b-2b-2 fork-3 a task put in front that moves the unit to another cell ends the standing task (the scatter)', () => {
        const obj = standing();
        obj.unitOrderTrait.addTaskToFront(new WaitTicksTask(2));
        tick(obj);
        expect(queue(obj)).toEqual(['WaitTicksTask', 'StandingMissionTask']);
        obj.tile = { rx: 6, ry: 5 };
        for (let i = 0; i < 4; i++) {
            tick(obj);
        }
        expect({ queue: queue(obj), mission: currentMission(obj) }).toEqual({ queue: [], mission: Mission.Guard });
    });

    test('1.6b-2b-2 fork-3 a task put in front that leaves the unit on its cell does not end the standing task (a stun)', () => {
        const obj = standing(Mission.Sticky);
        obj.unitOrderTrait.addTaskToFront(new WaitTicksTask(2));
        for (let i = 0; i < 6; i++) {
            tick(obj);
        }
        expect({ queue: queue(obj), mission: currentMission(obj) }).toEqual({ queue: ['StandingMissionTask'], mission: Mission.Sticky });
    });

    test('1.6b-2b-2 fork-3 the Stop (clearOrders + cancelAllTasks) ends the standing task at the next tick', () => {
        const obj = standing();
        obj.unitOrderTrait.clearOrders();
        obj.unitOrderTrait.cancelAllTasks();
        tick(obj);
        expect(queue(obj)).toEqual([]);
    });

    test('1.6b-2b-2 fork-3 Sticky lets opportunity fire run, Sleep and Harmless do not; none keeps a flyer in the air', () => {
        const flags = (mission: Mission.Sleep | Mission.Harmless | Mission.Sticky) => {
            const task = new StandingMissionTask(mission);
            return { mission: task.getMission(), fire: !task.preventOpportunityFire, landing: !task.preventLanding, cancellable: task.cancellable };
        };
        expect([flags(Mission.Sleep), flags(Mission.Harmless), flags(Mission.Sticky)]).toEqual([
            { mission: Mission.Sleep, fire: false, landing: true, cancellable: true },
            { mission: Mission.Harmless, fire: false, landing: true, cancellable: true },
            { mission: Mission.Sticky, fire: true, landing: true, cancellable: true },
        ]);
    });
});

// ---------------------------------------------------------------------------------------------
// The seam of UpdateMembers 0x6EBAD0 on the mission model (SPEC-TEAM-71, -84)
// ---------------------------------------------------------------------------------------------

describe('UpdateMembers 0x6EBAD0: Unload by the mission model (SPEC-TEAM-71)', () => {
    /**
     * A running team whose one initiated member stands on the focus, with `tasks` as its queue.
     * A member that is not unloading counts as arrived, and the team gets its step-completed mark
     * (+0x80); an unloading member turns "all arrived" off and is not checked (c:619569-619579).
     */
    function atFocus(tasks: (game: FakeGame) => any[]) {
        const owner = house('ai');
        const { game, team } = setup(teamType([E1(5)]), owner);
        const member = inf(owner, { x: centre(10), y: centre(10) });
        expect(team.addMember(member)).toBe(true);
        member.teamInitiated = true;
        team.zone = (game as FakeGame).tileAt(10, 10);
        team.focus = (game as FakeGame).tileAt(10, 10);
        team.isRunning = true;
        team.stepCompleted = false;
        for (const task of tasks(game as FakeGame)) {
            member.unitOrderTrait.addTask(task);
        }
        team.updateMembers();
        return team.stepCompleted;
    }
    const running = <T extends { status: TaskStatus }>(task: T) => {
        task.status = TaskStatus.Running;
        return task;
    };

    test('1.6b-2b-2 AC-19 a member whose current task reports Unload (a DeployIntoTask) is treated as unloading', () => {
        expect({
            deploying: atFocus((game) => [running(new DeployIntoTask(game))]),
            guarding: atFocus(() => [fakeTask(TaskStatus.Running, Mission.Guard)]),
            idle: atFocus(() => []),
        }).toEqual({ deploying: false, guarding: true, idle: true });
    });

    test('1.6b-2b-2 AC-19 a first task that is cancelling and reports Unload still counts: it is the current mission', () => {
        expect(atFocus(() => [fakeTask(TaskStatus.Cancelling, Mission.Unload)])).toBe(false);
    });

    test('1.6b-2b-2 AC-20 (restated by SPEC-TEAM-93) a later task that has not started and reports Unload, behind a live first task, is not unloading', () => {
        // 1.6c: +0xB4 is a pending switch (c:362228-362236), not an order for later, so an Unload
        // queued behind a running task is not QueuedMission. Before 1.6c `queuedUnload` was false.
        expect({
            queuedUnload: atFocus(() => [fakeTask(TaskStatus.Running, Mission.Guard), fakeTask(TaskStatus.NotStarted, Mission.Unload)]),
            // A later task that is being cancelled is not live: it never runs.
            cancelledUnload: atFocus(() => [fakeTask(TaskStatus.Running, Mission.Guard), fakeTask(TaskStatus.Cancelling, Mission.Unload)]),
            queuedGuard: atFocus(() => [fakeTask(TaskStatus.Running, Mission.Guard), fakeTask(TaskStatus.NotStarted, Mission.Guard)]),
        }).toEqual({ queuedUnload: true, cancelledUnload: true, queuedGuard: true });
    });

    test('1.6b-2b-2 AC-20 an unloading member outside the stray is not sent to the focus', () => {
        function run(mission: Mission) {
            const owner = house('ai');
            const { game, team } = setup(teamType([E1(5)]), owner);
            const member: FakeObject = inf(owner, { x: centre(30), y: centre(10) });
            expect(team.addMember(member)).toBe(true);
            member.teamInitiated = true;
            team.zone = (game as FakeGame).tileAt(10, 10);
            team.focus = (game as FakeGame).tileAt(10, 10);
            member.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, mission));
            team.updateMembers();
            return member.unitOrderTrait.tasks.filter((task) => task instanceof MoveTask).length;
        }
        expect({ unloading: run(Mission.Unload), guarding: run(Mission.Guard) }).toEqual({ unloading: 0, guarding: 1 });
    });
});

// ---------------------------------------------------------------------------------------------
// The real game (AC-2, AC-18, AC-21..23)
// ---------------------------------------------------------------------------------------------

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TeamMemberMissions] gameres-export not found; AC-2, AC-18, AC-21..23 skipped. Searched: ${gameRes.searched.join(', ')}`);
}

describe.skipIf(!gameRes.dir)('team-member-missions in a real game', () => {
    // The assertions compare ids and numbers: a failing match on a game object makes bun print
    // the object graph of the whole game (TeamZone.test.ts).
    async function xeb5Game(): Promise<any> {
        const { Engine } = await import('@/engine/Engine');
        const { Rules } = await import('@/game/rules/Rules');
        const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
        const { AiDifficulty } = await import('@/game/gameopts/GameOpts');
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const mapFile = loadMapFile(engine, 'xeb5.map');
        const countries = new Rules(Engine.rules!).getMultiplayerCountries().map((country: any) => country.name);
        const game = await createHeadlessGame({
            mapFile,
            gameOpts: {
                gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
                buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
                multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
                mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
                humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
                aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
            } as any,
            gameId: 'team-member-missions', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
        });
        game.start();
        return game;
    }
    /** The human house: no bot gives its units orders, so a queue holds only what the test put there. */
    const human = (game: any) => game.getCombatants().find((p: any) => !p.isAi);
    /**
     * The tile `dx`, `dy` from the start location of `player`, with both offsets turned toward the
     * mean of the start locations, so the tile is inside the map (TeamMemberOrders.test.ts).
     */
    const near = (game: any, player: any, dx: number, dy: number) => {
        const starts: { x: number; y: number }[] = game.map.startingLocations;
        const start = starts[player.startLocation];
        const mx = starts.reduce((sum, s) => sum + s.x, 0) / starts.length;
        const my = starts.reduce((sum, s) => sum + s.y, 0) / starts.length;
        const tile = game.map.tiles.getByMapCoords(start.x + (mx >= start.x ? dx : -dx), start.y + (my >= start.y ? dy : -dy));
        if (!tile) {
            throw new Error(`no tile at ${dx},${dy} from start location ${player.startLocation}`);
        }
        return tile;
    };
    function spawnUnit(game: any, player: any, name: string, type: ObjectType, tile: any) {
        const obj = game.createUnitForPlayer(game.rules.getObject(name, type), player);
        game.spawnObject(obj, tile);
        return obj;
    }
    const teamOf = (game: any, owner: any, name: string): Team => createTeam(game, teamType([entry(2, ObjectType.Vehicle, name)]), owner)!;

    test('1.6b-2b-2 AC-2 the stock rules give Recruitable=no for exactly the 13 missions', async () => {
        const game = await xeb5Game();
        expect(MISSION_INI_NAMES.filter((_, mission) => !game.rules.missionControl(mission).recruitable)).toEqual(STOCK_NOT_RECRUITABLE);
    }, TIMEOUT_MS);

    test('1.6b-2b-2 AC-18 on the real all02umd.map every Foot object of a Sleep line reports Sleep, at load and after a tick', async () => {
        const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const mapFile: any = loadMapFile(engine, 'all02umd.map');
        const lines = [...mapFile.vehicles, ...mapFile.infantries, ...mapFile.aircrafts].filter((line: any) => findMission(line.mission) === Mission.Sleep);
        const game = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts('all02umd.map', 6), gameId: 'team-member-missions',
            timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
        });
        // The objects a Sleep line spawned: of the line's type name, on the line's cell.
        const spawned = lines.flatMap((line: any) => {
            const tile = game.map.tiles.getByMapCoords(line.rx, line.ry);
            return tile ? game.map.getObjectsOnTile(tile).filter((obj: any) => obj.isTechno() && !obj.isBuilding() && obj.name === line.name) : [];
        });
        const unique = [...new Set(spawned)] as any[];
        const asleep = () => unique.filter((obj) => currentMission(obj) === Mission.Sleep).length;
        const atLoad = asleep();
        game.start();
        game.update();
        expect({ lines: lines.length > 0, spawned: unique.length > 0, atLoad: atLoad === unique.length, afterTick: asleep() === unique.length })
            .toEqual({ lines: true, spawned: true, atLoad: true, afterTick: true });
        // Every Sleep line spawned its object: a line that spawned none would hide a miss.
        expect(unique.length).toBeGreaterThanOrEqual(lines.length);
    }, TIMEOUT_MS);

    test('1.6b-2b-2 AC-21 a real harvester that runs a GatherOreTask cannot join', async () => {
        const { GatherOreTask } = await import('@/game/gameobject/task/harvester/GatherOreTask');
        const game = await xeb5Game();
        const owner = human(game);
        const harvester = spawnUnit(game, owner, 'HARV', ObjectType.Vehicle, near(game, owner, 6, 6));
        const team = teamOf(game, owner, 'HARV');
        // A harvester starts its own harvest when idle, so only the refusal is read after the task.
        harvester.unitOrderTrait.clearOrders();
        harvester.unitOrderTrait.cancelAllTasks();
        harvester.unitOrderTrait.addTask(new GatherOreTask(game));
        expect({ first: harvester.unitOrderTrait.getTasks()[0] instanceof GatherOreTask, mission: currentMission(harvester), canJoin: team.canJoin(harvester) })
            .toEqual({ first: true, mission: Mission.Harvest, canJoin: false });
    }, TIMEOUT_MS);

    /** An armed vehicle of the human house with a HuntTask whose attack child has started. */
    async function hunter() {
        const game = await xeb5Game();
        const owner = human(game);
        const vehicle = spawnUnit(game, owner, 'HTNK', ObjectType.Vehicle, near(game, owner, 4, 4));
        const team = teamOf(game, owner, 'HTNK');
        return { game, vehicle, team };
    }
    /** The Stop, then ticks until `done` holds, at most 60. */
    function stopAndWait(game: any, vehicle: any, done: () => boolean) {
        vehicle.unitOrderTrait.clearOrders();
        vehicle.unitOrderTrait.cancelAllTasks();
        let ticks = 0;
        while (!done() && ticks < 60) {
            game.update();
            ticks++;
        }
    }

    test('1.6b-2b-2 AC-22 AC-23 a real armed vehicle on a HuntTask cannot join; after a Stop and an empty queue it can', async () => {
        const { game, vehicle, team } = await hunter();
        // A probe: out of the game's team list, so no update makes it recruit by itself.
        game.teams.splice(game.teams.indexOf(team), 1);
        const idle = team.canJoin(vehicle);
        vehicle.unitOrderTrait.addTask(new HuntTask(game));
        // Two ticks: the hunt pushes its attack in one tick and the attack starts in the next.
        // Task.cancel does not reach a child that has not started, so a Stop between the two
        // would leave that attack to run to its end (found here 2026-12-14; HuntTask, not this row).
        game.update();
        game.update();
        const hunting = { first: vehicle.unitOrderTrait.getTasks()[0] instanceof HuntTask, canJoin: team.canJoin(vehicle) };
        stopAndWait(game, vehicle, () => vehicle.unitOrderTrait.isIdle());
        expect({ idle, hunting, stopped: { empty: vehicle.unitOrderTrait.isIdle(), canJoin: team.canJoin(vehicle) } })
            .toEqual({ idle: true, hunting: { first: true, canJoin: false }, stopped: { empty: true, canJoin: true } });
    }, TIMEOUT_MS);

    test('1.6b-2b-2 AC-22 AC-23 a live team does not recruit the hunting vehicle in 20 updates, and recruits it after the Stop', async () => {
        const { game, vehicle, team } = await hunter();
        vehicle.unitOrderTrait.addTask(new HuntTask(game));
        for (let i = 0; i < 20; i++) {
            game.update();
        }
        const hunting = { first: vehicle.unitOrderTrait.getTasks()[0] instanceof HuntTask, members: team.members.length, live: game.teams.includes(team) };
        stopAndWait(game, vehicle, () => vehicle.team === team);
        expect({ hunting, recruited: vehicle.team === team, members: team.members.length })
            .toEqual({ hunting: { first: true, members: 0, live: true }, recruited: true, members: 1 });
    }, TIMEOUT_MS);
});
