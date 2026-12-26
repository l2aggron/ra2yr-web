// yr-port 1.6c script-stepper: the running branch of TeamClass::Update 0x6E9140 (c:617509-618204):
// the suspend gate, the gates of a running team, the regroup form 0x6EB870, the step and the
// 65-slot action table with the inline actions 5, 6 and 49; and the +0xB4 stand-in of
// UpdateMembers (kflow/tasks/ACTIVE/script-stepper, AC-1..AC-32; spec kflow/specs/teams-scripts.md
// SPEC-TEAM-25..33, -89..-93). Addresses are gamemd.exe 1.001.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, spyOn, test } from 'bun:test';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { EvacuateTransportTask } from '@/game/gameobject/task/EvacuateTransportTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { pushTeamsHash, type Team } from '@/game/team/Team';
import { SCRIPT_ACTION_COUNT, scriptActions } from '@/game/team/scriptActions';
import { ScriptType, type ScriptLine } from '@/game/team/TeamTypes';
import { Mission } from '@/game/type/Mission';
import {
    BIT, building, centre, E1, fakeTask, house, inf, jet, MTNK, ORCA, setup, tank, teamType,
    type FakeGame, type FakeHouse, type FakeObject,
} from '@/test/game/teamFakes';

/** The order calls of one Stop (clearOrders, then cancelAllTasks). */
const STOP = ['clear', 'cancel'];

test('1.7b AC-23 a dropped passenger joins the transport team once', () => {
    const { game, team, owner } = setup(teamType([MTNK(1), E1(1)]));
    const carrier = tank(owner, { x: centre(10), y: centre(10), passengers: 1 });
    expect(team.addMember(carrier)).toBe(true);
    const passenger = inf(owner);
    Object.defineProperty(passenger.position, 'tileElevation', { writable: true, value: 0 });
    Object.assign(passenger.unitOrderTrait, { unmarkNextQueuedOrder() {} });
    Object.assign(game.map, { getTileZone: () => carrier.zone });
    Object.assign(game, {
        unlimboObject: (unit: FakeObject) => { unit.isSpawned = true; },
        events: { dispatch() {} },
    });
    const task = new EvacuateTransportTask(game as any, true);
    const target = { spawnNode: { tile: game.tileAt(11, 10) }, moveNode: { tile: game.tileAt(12, 10) } };
    for (let drop = 0; drop < 2; drop++) {
        passenger.isSpawned = false;
        expect((task as any).evacuateUnit(passenger, carrier, target)).toBe(true);
        expect(passenger.team === team).toBe(true);
        expect(team.members.filter(m => m === passenger)).toHaveLength(1);
    }
});

describe('1.7b action 8 (SPEC-TEAM-110, -111)', () => {
    function convoy(argument = 0, transportsReturnOnUnload = false, air = false) {
        const { game, team, owner } = setup(teamType([MTNK(1), E1(1), ...(air ? [ORCA(1)] : [])],
            { transportsReturnOnUnload }));
        const at = { x: centre(10), y: centre(10) };
        const carrier = tank(owner, { ...at, passengers: 2 });
        const escort = inf(owner, at);
        const plane = jet(owner, { ...at, rules: { passengers: 2 } });
        Object.assign(game.rules, { getObject: () => plane.rules });
        team.zone = game.tileAt(10, 10);
        for (const obj of air ? [carrier, escort, plane] : [carrier, escort]) {
            expect(team.addMember(obj)).toBe(true);
            obj.teamInitiated = true;
        }
        team.stepCompleted = false;
        const run = () => scriptActions[8]!(team, { action: 8, argument }, false);
        return { team, owner, carrier, escort, plane, run };
    }

    test('AC-23 gather and order Unload once', () => {
        const { carrier, escort, run } = convoy();
        carrier.teamInitiated = false;
        Object.assign(carrier, { transportTrait: { units: [escort] } });
        carrier.attackTrait.currentTarget = { obj: escort };
        run();
        expect(carrier.teamInitiated).toBe(true);
        expect(carrier.attackTrait.currentTarget).toBeUndefined();
        const task = carrier.unitOrderTrait.tasks[0];
        expect(task).toBeInstanceOf(EvacuateTransportTask);
        run();
        expect(carrier.unitOrderTrait.tasks).toHaveLength(1);
        expect(carrier.unitOrderTrait.tasks[0]).toBe(task);
    });

    test('AC-24 initiated cargo holds even when a building blocks Unload on the carrier cell', () => {
        const { team, owner, carrier, escort, run } = convoy(3);
        carrier.x = centre(15);
        building(owner, 15, 10);
        Object.assign(carrier, { transportTrait: { units: [escort] } });
        run();
        expect(team.stepCompleted).toBe(false);
        expect(team.total).toBe(2);
        expect(carrier.unitOrderTrait.tasks).toHaveLength(0);
    });

    test('AC-24 uninitiated ground cargo outside the zone gathers without holding', () => {
        const { team, carrier, escort, run } = convoy();
        Object.assign(carrier, { x: centre(20), teamInitiated: false, transportTrait: { units: [escort] } });
        run();
        expect(team.stepCompleted).toBe(true);
        expect(moves(carrier)).toEqual([[10, 10]]);
    });

    test('AC-24 an uninitiated aircraft with cargo outside the zone holds', () => {
        const { team, plane, escort, run } = convoy(3, false, true);
        Object.assign(plane, { x: centre(20), teamInitiated: false, transportTrait: { units: [escort] } });
        run();
        expect(team.stepCompleted).toBe(false);
        expect(plane.unitOrderTrait.tasks[0]).toBeInstanceOf(EvacuateTransportTask);
    });

    for (const argument of [0, 1, 2, 3]) {
        test(`AC-25 argument table ${argument}`, () => {
            const { team, carrier, escort, run } = convoy(argument);
            run();
            expect(team.stepCompleted).toBe(true);
            expect(carrier.team === team).toBe(argument === 0 || argument === 1);
            expect(escort.team === team).toBe(argument === 0 || argument === 2);
        });
        test(`AC-26 return flag ${argument}`, () => {
            const { team, carrier, escort, run } = convoy(argument, true);
            team.sendTo(carrier, team.zoneTile()!, false);
            carrier.attackTrait.currentTarget = { obj: escort };
            run();
            expect(carrier.team).toBeUndefined();
            expect(carrier.attackTrait.dropped).toEqual([{ target: escort, team: undefined }]);
            expect(carrier.attackTrait.currentTarget).toBeUndefined();
            expect(moves(carrier)).toEqual([]);
            expect(escort.team === team).toBe(argument === 0 || argument === 2);
        });
    }

    // c:622181-622183: LiberateMember, SetTarget(0) and SetDestination(0); the idle mission stays.
    test('AC-25 a released member keeps its Area Guard and loses its move', () => {
        const { team, escort, run } = convoy(3);
        Object.assign(escort, { armed: true });
        escort.unitOrderTrait.clearOrders = () => { escort.guardMode = false; }; // resetGuardModeToIdle
        team.sendTo(escort, team.game.map.tiles.getByMapCoords(20, 10)!, false);
        escort.guardMode = true;
        run();
        expect(escort.team).toBeUndefined();
        expect(escort.guardMode).toBe(true);
        expect(moves(escort)).toEqual([]);
    });

    test('AC-25 a released computer harvester keeps its new GatherOreTask', () => {
        const { team, owner, run } = convoy(3);
        const harvester = tank(owner, { x: centre(10), y: centre(10), rules: { harvester: true } });
        expect(team.addMember(harvester, true)).toBe(true);
        run();
        expect(harvester.team).toBeUndefined();
        expect(harvester.unitOrderTrait.tasks.some(task => task instanceof GatherOreTask)).toBe(true);
    });

    test('AC-25 an air transport in the task force makes the ground carrier a non-transport', () => {
        const { team, carrier, plane, run } = convoy(2, false, true);
        run();
        expect(carrier.team === team).toBe(true);
        expect(plane.team).toBeUndefined();
    });
});

/** A script of `[action, argument]` lines. */
function script(lines: [number, number][]): ScriptType {
    const type = new ScriptType('TEST-SCRIPT');
    type.lines = lines.map(([action, argument]): ScriptLine => ({ action, argument }));
    return type;
}

/**
 * A computer team of TaskForce E1 x`size` running `lines`, its members on the centre of cell
 * (10,10). The first update counts the team full, starts it and turns `isReforming` on (the
 * under-strength verdict changed, c:618427-618433); the running gate then runs the regroup form,
 * which finds every member gathered and clears `isReforming` (c:617679-617683). So the team leaves
 * this helper running, with the cursor at -1 and `stepCompleted` on: the next update steps.
 */
function runningTeam(lines: [number, number][], size = 1) {
    const owner = house('ai');
    const { game, team } = setup(teamType([E1(size)], { script: script(lines) }), owner);
    const members: FakeObject[] = [];
    for (let i = 0; i < size; i++) {
        const obj = inf(owner, { x: centre(10), y: centre(10) });
        expect(team.addMember(obj)).toBe(true);
        members.push(obj);
    }
    team.update();
    return { game: game as FakeGame, team, owner, members };
}

/** Advance the fake clock to `tick`, then update the team. */
function updateAt(game: FakeGame, team: Team, tick: number) {
    game.currentTick = tick;
    team.update();
}

const cell = (tile: { rx: number; ry: number } | undefined) => (tile ? [tile.rx, tile.ry] : null);
/** The target cells of the member's MoveTasks that are not being cancelled. */
const moves = (obj: FakeObject) => obj.unitOrderTrait.tasks
    .filter((task) => task instanceof MoveTask && !(task as MoveTask).isCancelling())
    .map((task) => cell((task as any).targetTile));

/** A team whose zone is cell (10,10), for the regroup form called on its own. */
function regroupTeam() {
    const owner = house('ai');
    const { game, team } = setup(teamType([E1(5)]), owner);
    const fake = game as FakeGame;
    team.zone = fake.tileAt(10, 10);
    return { game: fake, team, owner };
}

/** An infantry member on the centre of cell (rx, ry), with the initiated mark as given. */
function member(team: Team, owner: FakeHouse, rx: number, ry: number, initiated = true): FakeObject {
    const obj = inf(owner, { x: centre(rx), y: centre(ry) });
    expect(team.addMember(obj)).toBe(true);
    obj.teamInitiated = initiated;
    obj.unitOrderTrait.calls.length = 0;
    return obj;
}

// ---------------------------------------------------------------------------------------------
// The suspend gate (SPEC-TEAM-25)
// ---------------------------------------------------------------------------------------------

describe('the suspend gate of 0x6E9140 (SPEC-TEAM-25)', () => {
    function suspended(timer: { start: number; left: number }, tick: number) {
        const owner = house('ai');
        const { game, team } = setup(teamType([E1(5)]), owner);
        expect(team.addMember(inf(owner, { x: centre(10), y: centre(10) }))).toBe(true);
        team.isSuspended = true;
        team.suspendTimer = timer;
        updateAt(game as FakeGame, team, tick);
        return { suspended: team.isSuspended, needsCount: team.needsCount };
    }

    test('1.6c AC-1 while the suspend timer has time left, the update returns before the count', () => {
        expect({
            running: suspended({ start: 0, left: 10 }, 9),
            // A stopped timer (start -1) returns its stored value (c:617579-617587).
            stopped: suspended({ start: -1, left: 10 }, 500),
        }).toEqual({
            running: { suspended: true, needsCount: true },
            stopped: { suspended: true, needsCount: true },
        });
    });

    test('1.6c AC-2 when the suspend timer has no time left, the team clears isSuspended in that update', () => {
        expect({
            expired: suspended({ start: 0, left: 10 }, 10),
            stoppedAtZero: suspended({ start: -1, left: 0 }, 3),
        }).toEqual({
            expired: { suspended: false, needsCount: false },
            stoppedAtZero: { suspended: false, needsCount: false },
        });
    });
});

// ---------------------------------------------------------------------------------------------
// The gates of a running team (SPEC-TEAM-26, -90)
// ---------------------------------------------------------------------------------------------

describe('the gates of a running team (SPEC-TEAM-26, -90)', () => {
    test('1.6c AC-3 while a running team reforms, the update runs the regroup form and leaves the cursor', () => {
        const { game, team } = runningTeam([[49, 0], [2, 0]], 2);
        const straggler = team.members[0] as FakeObject;
        straggler.x = centre(30);
        straggler.teamInitiated = false;
        team.isReforming = true;
        updateAt(game, team, 1);
        expect({
            cursor: team.cursor,
            stepCompleted: team.stepCompleted,
            reforming: team.isReforming,
            // Part A of 0x6EB870: an uninitiated member outside the stray goes to the zone's cell.
            sent: moves(straggler).length,
            success: team.isSuccess,
            // Part A never clears the result (c:619444-619460), so the form returns true.
        }).toEqual({ cursor: -1, stepCompleted: true, reforming: false, sent: 1, success: false });
    });

    test('1.6c AC-4 while the head member is warped out, the update runs no script line', () => {
        function run(warped: boolean) {
            const { game, team } = runningTeam([[49, 0], [2, 0]]);
            (team.members[0] as FakeObject).warpedOutTrait = { isActive: () => warped };
            updateAt(game, team, 1);
            return { cursor: team.cursor, success: team.isSuccess };
        }
        expect({ warped: run(true), free: run(false) }).toEqual({
            warped: { cursor: -1, success: false },
            free: { cursor: 0, success: true },
        });
    });

    test('1.6c AC-5 when the running gate\'s regroup returns true, the team clears isReforming', () => {
        const { team } = runningTeam([[2, 0]]);
        expect({ running: team.isRunning, reforming: team.isReforming, cursor: team.cursor })
            .toEqual({ running: true, reforming: false, cursor: -1 });
    });

    test('1.6c AC-5 (false half) when the running gate\'s regroup returns false, the team stays reforming and runs no line', () => {
        const { game, team } = runningTeam([[49, 0], [2, 0]], 2);
        const obj = team.members[0] as FakeObject;
        expect(obj.teamInitiated).toBe(true);
        // Initiated, outside the stray, no NavCom: part B clears the result (c:619462-619497).
        obj.x = centre(30);
        team.isReforming = true;
        updateAt(game, team, 1);
        expect({ reforming: team.isReforming, cursor: team.cursor, success: team.isSuccess })
            .toEqual({ reforming: true, cursor: -1, success: false });
    });
});

// ---------------------------------------------------------------------------------------------
// The regroup form 0x6EB870 (SPEC-TEAM-89)
// ---------------------------------------------------------------------------------------------

describe('the regroup form 0x6EB870 (SPEC-TEAM-89)', () => {
    test('1.6c AC-6 a live uninitiated member outside the stray with no NavCom gets a MoveTask to the zone cell', () => {
        const { team, owner } = regroupTeam();
        const straggler = member(team, owner, 20, 10, false);
        const result = team.regroup();
        expect({ moves: moves(straggler), initiated: straggler.teamInitiated, result })
            .toEqual({ moves: [[10, 10]], initiated: false, result: true });
    });

    test('1.6c AC-7 an initiated member within the stray whose mission is not Guard gets the Stop with guardMode off', () => {
        const { team, owner } = regroupTeam();
        const obj = member(team, owner, 10, 10);
        obj.guardMode = true;
        obj.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Move));
        team.regroup();
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: false });
    });

    test('1.6c AC-8 an initiated member within the stray already on Guard keeps its queue', () => {
        const { team, owner } = regroupTeam();
        const idle = member(team, owner, 10, 10);
        const guarding = member(team, owner, 10, 10);
        guarding.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Guard));
        team.regroup();
        expect({ idle: idle.unitOrderTrait.calls, guarding: guarding.unitOrderTrait.calls, tasks: guarding.unitOrderTrait.tasks.length })
            .toEqual({ idle: [], guarding: [], tasks: 1 });
    });

    test('1.6c AC-9 an initiated member outside the stray on Area Guard with a target gets no order', () => {
        const { team, owner } = regroupTeam();
        const obj = member(team, owner, 20, 10);
        obj.guardMode = true;
        obj.attackTrait.currentTarget = { obj: { id: 99 } };
        const result = team.regroup();
        expect({ calls: obj.unitOrderTrait.calls, moves: moves(obj), guardMode: obj.guardMode, result })
            .toEqual({ calls: [], moves: [], guardMode: true, result: true });
    });

    test('1.6c AC-10 an initiated member outside the stray with no NavCom makes the form return false and goes to the zone, not the focus', () => {
        const { game, team, owner } = regroupTeam();
        team.focus = game.tileAt(40, 40);
        const obj = member(team, owner, 20, 10);
        const result = team.regroup();
        expect({ result, moves: moves(obj) }).toEqual({ result: false, moves: [[10, 10]] });
    });

    test('1.6c AC-10 no SetTarget: part B sends the member to the zone and keeps its target', () => {
        // Retail part B gives Move and the destination but no SetTarget(0) (c:619484-619495).
        const { team, owner } = regroupTeam();
        const obj = member(team, owner, 20, 10);
        const target = { obj: { id: 99 } };
        obj.attackTrait.currentTarget = target;
        const result = team.regroup();
        expect({ result, moves: moves(obj), target: obj.attackTrait.currentTarget })
            .toEqual({ result: false, moves: [[10, 10]], target });
    });

    test('1.6c AC-11 an initiated member outside the stray with a NavCom keeps the result true', () => {
        const { game, team, owner } = regroupTeam();
        const obj = member(team, owner, 20, 10);
        obj.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(25, 10) as any, false) as any);
        const result = team.regroup();
        expect({ result, calls: obj.unitOrderTrait.calls, moves: moves(obj) }).toEqual({ result: true, calls: [], moves: [[25, 10]] });
    });
});

// ---------------------------------------------------------------------------------------------
// The step (SPEC-TEAM-27, -28, -91, -92)
// ---------------------------------------------------------------------------------------------

describe('the step of 0x6E9140 (SPEC-TEAM-27, -28, -91, -92)', () => {
    test('1.6c AC-12 the next line starts in the same update that finds stepCompleted on, with first-call on', () => {
        const { game, team } = runningTeam([[49, 0], [5, 10], [2, 0]]);
        updateAt(game, team, 1);
        expect({ cursor: team.cursor, stepCompleted: team.stepCompleted }).toEqual({ cursor: 0, stepCompleted: true });
        updateAt(game, team, 2);
        expect({ cursor: team.cursor, timer: team.guardTimer }).toEqual({ cursor: 1, timer: { start: 2, left: 150 } });
    });

    test('1.6c AC-13 the cursor past the last line destroys the team, an empty script at start included', () => {
        const empty = runningTeam([]);
        const alive = !empty.team.isDestroyed;
        updateAt(empty.game, empty.team, 1);
        const one = runningTeam([[49, 0]]);
        updateAt(one.game, one.team, 1);
        const afterLine = !one.team.isDestroyed;
        updateAt(one.game, one.team, 2);
        expect({
            emptyAliveAfterRegroup: alive,
            emptyDestroyed: empty.team.isDestroyed,
            emptyInVector: empty.game.teams.includes(empty.team),
            oneAliveOnItsLine: afterLine,
            oneDestroyed: one.team.isDestroyed,
            memberFreed: one.members[0].team,
        }).toEqual({
            emptyAliveAfterRegroup: true,
            emptyDestroyed: true,
            emptyInVector: false,
            oneAliveOnItsLine: true,
            oneDestroyed: true,
            memberFreed: undefined,
        });
    });

    test('1.6c AC-14 a jump that makes the cursor negative (6,0) destroys the team at the next update', () => {
        const { game, team } = runningTeam([[6, 0], [2, 0]]);
        updateAt(game, team, 1);
        const after = { cursor: team.cursor, destroyed: team.isDestroyed };
        updateAt(game, team, 2);
        expect({ after, destroyed: team.isDestroyed }).toEqual({ after: { cursor: -2, destroyed: false }, destroyed: true });
    });

    test('1.6c AC-15 a new line clears the focus', () => {
        const { game, team } = runningTeam([[49, 0], [2, 0]]);
        team.focus = game.tileAt(12, 12);
        updateAt(game, team, 1);
        const onFirst = cell(team.focus);
        team.focus = game.tileAt(12, 12);
        updateAt(game, team, 2);
        const onSecond = cell(team.focus);
        team.focus = game.tileAt(12, 12);
        // Line 1 (2,0) never completes: the next update starts no line and keeps the focus.
        updateAt(game, team, 3);
        expect({ onFirst, onSecond, held: cell(team.focus) }).toEqual({ onFirst: null, onSecond: null, held: [12, 12] });
    });

    test('1.6c AC-16 while stepCompleted is off, the current line runs with first-call off', () => {
        const { game, team } = runningTeam([[5, 10]]);
        updateAt(game, team, 1);
        updateAt(game, team, 5);
        expect({ cursor: team.cursor, timer: team.guardTimer, stepCompleted: team.stepCompleted })
            .toEqual({ cursor: 0, timer: { start: 1, left: 150 }, stepCompleted: false });
    });

    test('1.6c AC-17 restartLine runs the current line again with first-call on and the cursor unchanged', () => {
        const { game, team } = runningTeam([[5, 10]]);
        updateAt(game, team, 1);
        team.restartLine = true;
        team.focus = game.tileAt(12, 12);
        updateAt(game, team, 5);
        expect({ cursor: team.cursor, timer: team.guardTimer, restart: team.restartLine, focus: cell(team.focus) })
            .toEqual({ cursor: 0, timer: { start: 5, left: 150 }, restart: false, focus: null });
    });

    test('1.6c AC-18 the stepper starts at most one new line per update', () => {
        const { game, team } = runningTeam([[49, 0], [49, 0], [2, 0]]);
        const cursors: number[] = [];
        for (let tick = 1; tick <= 4; tick++) {
            updateAt(game, team, tick);
            cursors.push(team.cursor);
        }
        expect(cursors).toEqual([0, 1, 2, 2]);
    });
});

// ---------------------------------------------------------------------------------------------
// The action table and the inline actions (SPEC-TEAM-29..33)
// ---------------------------------------------------------------------------------------------

describe('the action table and the inline actions 5, 6, 49 (SPEC-TEAM-29..33)', () => {
    /** The cursor and the state after the helper's regroup update and 50 more. */
    function fiftyUpdates(action: number) {
        const { game, team } = runningTeam([[action, 0], [49, 0]]);
        for (let tick = 1; tick <= 50; tick++) {
            updateAt(game, team, tick);
        }
        return { cursor: team.cursor, stepCompleted: team.stepCompleted, destroyed: team.isDestroyed, success: team.isSuccess };
    }
    const stalled = { cursor: 0, stepCompleted: false, destroyed: false, success: false };

    test('campaign AC-17 absent slots stop the cursor', () => {
        expect([fiftyUpdates(17), fiftyUpdates(18)]).toEqual([stalled, stalled]);
    });

    test('1.6c AC-19 a line of action 2 does not complete within 50 updates', () => {
        expect(fiftyUpdates(2)).toEqual(stalled);
    });

    test('1.6c AC-20 a line of an action above 64 or negative does not complete within 50 updates', () => {
        expect({ above: fiftyUpdates(65), far: fiftyUpdates(1000), negative: fiftyUpdates(-1) })
            .toEqual({ above: stalled, far: stalled, negative: stalled });
    });

    test('1.6c AC-21 an id from 0 to 64 with no handler (2) does not complete', () => {
        expect({ slot: scriptActions[2], run: fiftyUpdates(2) }).toEqual({ slot: undefined, run: stalled });
    });

    test('1.6c AC-22 6,1 on line 2 makes the next update run line 0', () => {
        const { game, team } = runningTeam([[49, 0], [49, 0], [6, 1]]);
        const cursors: number[] = [];
        for (let tick = 1; tick <= 4; tick++) {
            updateAt(game, team, tick);
            cursors.push(team.cursor);
        }
        expect(cursors).toEqual([0, 1, -1, 0]);
    });

    test('1.6c AC-23 6,3 on line 0 makes the next update run line 2', () => {
        const { game, team } = runningTeam([[6, 3], [49, 0], [2, 0]]);
        updateAt(game, team, 1);
        const jumped = team.cursor;
        updateAt(game, team, 2);
        expect({ jumped, cursor: team.cursor, line1Ran: team.isSuccess }).toEqual({ jumped: 1, cursor: 2, line1Ran: false });
    });

    test('1.6c AC-24 action 49 sets isSuccess and does not destroy the team', () => {
        const { game, team } = runningTeam([[49, 0], [2, 0]]);
        updateAt(game, team, 1);
        expect({ success: team.isSuccess, destroyed: team.isDestroyed, stepCompleted: team.stepCompleted })
            .toEqual({ success: true, destroyed: false, stepCompleted: true });
    });

    test('1.6c AC-25 5,10 started at tick T completes at T+150 and not at T+149', () => {
        const T = 7;
        const { game, team } = runningTeam([[5, 10], [2, 0]]);
        updateAt(game, team, T);
        const started = { cursor: team.cursor, timer: team.guardTimer };
        updateAt(game, team, T + 149);
        const at149 = team.stepCompleted;
        updateAt(game, team, T + 150);
        const at150 = team.stepCompleted;
        updateAt(game, team, T + 151);
        expect({ started, at149, at150, next: team.cursor }).toEqual({
            started: { cursor: 0, timer: { start: T, left: 150 } }, at149: false, at150: true, next: 1,
        });
    });

    test('1.6c AC-26 while action 5 runs, the team runs the regroup form on every update', () => {
        const { game, team } = runningTeam([[5, 10]]);
        const regroup = spyOn(team, 'regroup');
        for (let tick = 1; tick <= 3; tick++) {
            updateAt(game, team, tick);
        }
        expect(regroup).toHaveBeenCalledTimes(3);
    });

    test('1.6c AC-27 action 5 with an argument of 0 or less completes on its first call', () => {
        function run(argument: number) {
            const { game, team } = runningTeam([[5, argument], [2, 0]]);
            updateAt(game, team, 1);
            return { cursor: team.cursor, stepCompleted: team.stepCompleted };
        }
        expect({ zero: run(0), negative: run(-3), one: run(1) }).toEqual({
            zero: { cursor: 0, stepCompleted: true },
            negative: { cursor: 0, stepCompleted: true },
            one: { cursor: 0, stepCompleted: false },
        });
    });

    test('1.6c AC-30 the scriptActions table holds 65 slots, handlers for the ported actions only', () => {
        // Row 1.7b adds Unload (SPEC-TEAM-110, -111), row 1.6e the inline 7, 12, 23, 38, 39 and 40 (SPEC-TEAM-34, -35).
        const filled = scriptActions.map((handler, id) => (handler ? id : -1)).filter((id) => id !== -1);
        expect({ count: SCRIPT_ACTION_COUNT, length: scriptActions.length, frozen: Object.isFrozen(scriptActions), filled })
            .toEqual({ count: 65, length: 65, frozen: true, filled: [0, 1, 3, 5, 6, 7, 8, 9, 11, 12, 14, 16, 19, 20, 21, 23, 34, 37, 38, 39, 40, 41, 42, 43, 46, 47, 49, 50, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64] });
    });
});

// ---------------------------------------------------------------------------------------------
// The +0xB4 stand-in (SPEC-TEAM-93)
// ---------------------------------------------------------------------------------------------

describe('the +0xB4 stand-in of UpdateMembers (SPEC-TEAM-93)', () => {
    /** A running team whose one initiated member stands on the focus; true when UpdateMembers sets +0x80. */
    function atFocus(tasks: ReturnType<typeof fakeTask>[]) {
        const owner = house('ai');
        const { game, team } = setup(teamType([E1(5)]), owner);
        const obj = inf(owner, { x: centre(10), y: centre(10) });
        expect(team.addMember(obj)).toBe(true);
        obj.teamInitiated = true;
        team.zone = (game as FakeGame).tileAt(10, 10);
        team.focus = (game as FakeGame).tileAt(10, 10);
        team.isRunning = true;
        team.stepCompleted = false;
        tasks.forEach((task) => obj.unitOrderTrait.addTask(task));
        team.updateMembers();
        return team.stepCompleted;
    }

    test('1.6c AC-28 a live first task with a later NotStarted Unload task is not unloading', () => {
        expect({
            moveThenUnload: atFocus([fakeTask(TaskStatus.Running, Mission.Move), fakeTask(TaskStatus.NotStarted, Mission.Unload)]),
            notStartedFirst: atFocus([fakeTask(TaskStatus.NotStarted, Mission.Guard), fakeTask(TaskStatus.NotStarted, Mission.Unload)]),
        }).toEqual({ moveThenUnload: true, notStartedFirst: true });
    });

    test('1.6c AC-29 a first task that is not live, with Unload as the first live task, is unloading', () => {
        expect({
            cancellingFirst: atFocus([fakeTask(TaskStatus.Cancelling, Mission.Guard), fakeTask(TaskStatus.NotStarted, Mission.Unload)]),
            cancellingThenGuard: atFocus([fakeTask(TaskStatus.Cancelling, Mission.Guard), fakeTask(TaskStatus.NotStarted, Mission.Guard)]),
        }).toEqual({ cancellingFirst: false, cancellingThenGuard: true });
    });
});

// ---------------------------------------------------------------------------------------------
// The hash and the flags (SPEC-TEAM-50)
// ---------------------------------------------------------------------------------------------

describe('the hash terms and the flag mask of 1.6c', () => {
    test('1.6c AC-31 the team hash changes when only the guard timer changes', () => {
        const { game, team } = runningTeam([[2, 0]]);
        const before: number[] = [];
        pushTeamsHash(before, game);
        team.guardTimer = { start: team.guardTimer.start, left: team.guardTimer.left + 15 };
        const after: number[] = [];
        pushTeamsHash(after, game);
        team.suspendTimer = { start: team.suspendTimer.start + 1, left: team.suspendTimer.left };
        const suspend: number[] = [];
        pushTeamsHash(suspend, game);
        expect({ guard: after.join() !== before.join(), suspend: suspend.join() !== after.join() }).toEqual({ guard: true, suspend: true });
    });

    test('1.6c AC-32 the flag mask carries the bits of +0x81, +0x83 and +0x84', () => {
        const { team } = runningTeam([[2, 0]]);
        const base = team.flagMask();
        team.restartLine = true;
        const restart = team.flagMask() ^ base;
        team.restartLine = false;
        team.isSuspended = true;
        const suspended = team.flagMask() ^ base;
        team.isSuspended = false;
        team.isSuccess = true;
        const success = team.flagMask() ^ base;
        expect({ restart, suspended, success }).toEqual({ restart: BIT(0x81), suspended: BIT(0x83), success: BIT(0x84) });
    });
});
