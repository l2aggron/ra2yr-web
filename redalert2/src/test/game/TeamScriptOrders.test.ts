// yr-port 1.6d script-orders-sov06, part 1: the team target layer (+0x3C, AssignMissionTarget
// 0x6E9050, +0x82, the +0x3C copies and the pointer expiry of +0x3C and +0x40), script action 3 Move
// To Waypoint 0x6EC7D0 and script action 11 Assign New Mission 0x6ED7E0
// (kflow/tasks/DONE/script-orders-sov06, AC-1..AC-32; spec kflow/specs/teams-scripts.md
// SPEC-TEAM-94..98). Addresses are gamemd.exe 1.001; `c:N` is a line of the ReSource gamemd.exe.c.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { createTeam, forgetTeamObject, pushTeamsHash, type Team, type TeamTile } from '@/game/team/Team';
import { scriptActions } from '@/game/team/scriptActions';
import { ScriptType, type ScriptLine } from '@/game/team/TeamTypes';
import { Mission } from '@/game/type/Mission';
import {
    BIT, building, centre, E1, fakeGame, fakeTask, house, inf, teamType,
    type FakeGame, type FakeHouse, type FakeObject,
} from '@/test/game/teamFakes';

/** The order calls of one Stop (clearOrders, then cancelAllTasks). */
const STOP = ['clear', 'cancel'];
/** Stock `Stray` of the fakes, leptons (Rules+0x171C, 2.0 cells). */
const STRAY = 512;

/** A script of `[action, argument]` lines. */
function script(lines: [number, number][]): ScriptType {
    const type = new ScriptType('TEST-SCRIPT');
    type.lines = lines.map(([action, argument]): ScriptLine => ({ action, argument }));
    return type;
}

const cell = (tile: { rx: number; ry: number } | undefined) => (tile ? [tile.rx, tile.ry] : null);
/** The target cells of the member's MoveTasks that are not being cancelled. */
const moves = (obj: FakeObject) => obj.unitOrderTrait.tasks
    .filter((task) => task instanceof MoveTask && !(task as MoveTask).isCancelling())
    .map((task) => cell((task as any).targetTile));

/**
 * A computer team of TaskForce E1 x(cells.length) running `lines`, one member on the centre of each
 * cell. The first update counts the team full, starts it and turns `isReforming` on; the running
 * gate's regroup form then finds every member gathered (the zone is their centre) and clears it. So
 * the team leaves this helper running, with the cursor at -1 and `stepCompleted` on: the next update
 * steps. Waypoint 7 is cell (20,10) unless `waypoints` says otherwise.
 */
function runningTeam(lines: [number, number][], cells: [number, number][] = [[10, 10]], waypoints: Record<number, { rx: number; ry: number }> = { 7: { rx: 20, ry: 10 } }) {
    const owner = house('ai');
    const type = teamType([E1(cells.length)], { script: script(lines) });
    const game = fakeGame([owner], { teamTypes: [type], waypoints });
    const team = createTeam(game, type, owner)!;
    const members = cells.map(([rx, ry]) => {
        const obj = inf(owner, { x: centre(rx), y: centre(ry) });
        expect(team.addMember(obj)).toBe(true);
        return obj;
    });
    team.update();
    expect({ running: team.isRunning, reforming: team.isReforming, cursor: team.cursor }).toEqual({ running: true, reforming: false, cursor: -1 });
    members.forEach((obj) => { obj.unitOrderTrait.calls.length = 0; });
    return { game, team, owner, members };
}

/** Advance the fake clock to `tick`, then update the team. */
function updateAt(game: FakeGame, team: Team, tick: number) {
    game.currentTick = tick;
    team.update();
}

/** A team of up to 5 E1 whose zone is cell (10,10), for a method called on its own. */
function bareTeam() {
    const owner = house('ai');
    const type = teamType([E1(5)]);
    const game = fakeGame([owner], { teamTypes: [type] });
    const team = createTeam(game, type, owner)!;
    team.zone = game.tileAt(10, 10);
    return { game, team, owner };
}

/** An infantry member at lepton (x, y), initiated unless told otherwise, its order calls cleared. */
function memberAt(team: Team, owner: FakeHouse, x: number, y: number, initiated = true): FakeObject {
    const obj = inf(owner, { x, y });
    expect(team.addMember(obj)).toBe(true);
    obj.teamInitiated = initiated;
    obj.unitOrderTrait.calls.length = 0;
    return obj;
}

/** An infantry member on the centre of cell (rx, ry). */
const member = (team: Team, owner: FakeHouse, rx: number, ry: number, initiated = true) => memberAt(team, owner, centre(rx), centre(ry), initiated);

/** An object the team can target: an infantryman of another house on the centre of cell (rx, ry). */
function objectOn(rx: number, ry: number): FakeObject {
    return inf(house('enemy'), { x: centre(rx), y: centre(ry) });
}

const hashOf = (game: FakeGame) => {
    const out: number[] = [];
    pushTeamsHash(out, game);
    return out.join(',');
};

// ---------------------------------------------------------------------------------------------
// AssignMissionTarget 0x6E9050 (SPEC-TEAM-94, -95)
// ---------------------------------------------------------------------------------------------

describe('AssignMissionTarget 0x6E9050 (SPEC-TEAM-94, -95)', () => {
    test('1.6d AC-1 the new target lands in missionTarget (+0x3C)', () => {
        const { game, team } = bareTeam();
        const tile = game.tileAt(20, 10);
        team.assignMissionTarget(tile);
        const object = objectOn(5, 5);
        const first = team.missionTarget;
        team.assignMissionTarget(object);
        expect({ first: first === tile, second: team.missionTarget === object }).toEqual({ first: true, second: true });
    });

    test('1.6d AC-2 a Focus equal to the old missionTarget, or empty, takes the new target', () => {
        const { game, team } = bareTeam();
        const a = game.tileAt(20, 10);
        const b = game.tileAt(30, 10);
        team.missionTarget = a;
        team.focus = a;
        team.assignMissionTarget(b);
        const followed = cell(team.focus as TeamTile);
        team.focus = undefined;
        const c = objectOn(5, 5);
        team.assignMissionTarget(c);
        expect({ followed, filled: team.focus === c }).toEqual({ followed: [30, 10], filled: true });
    });

    test('1.6d AC-3 a Focus other than the old missionTarget stays (Focus written before +0x3C)', () => {
        const { game, team } = bareTeam();
        team.missionTarget = game.tileAt(20, 10);
        team.focus = game.tileAt(12, 12);
        team.assignMissionTarget(game.tileAt(30, 10));
        expect({ focus: cell(team.focus as TeamTile), target: cell(team.missionTarget as TeamTile) }).toEqual({ focus: [12, 12], target: [30, 10] });
    });

    test('1.6d AC-4 a member whose NavCom is the old cell target gets the Stop with guardMode off; another NavCom is left', () => {
        const { game, team, owner } = bareTeam();
        const old = game.tileAt(20, 10);
        team.missionTarget = old;
        const sent = member(team, owner, 10, 10);
        sent.guardMode = true;
        sent.unitOrderTrait.addTask(new MoveTask(game as any, old as any, false) as any);
        const other = member(team, owner, 10, 10);
        other.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(25, 10) as any, false) as any);
        team.assignMissionTarget(game.tileAt(30, 10));
        expect({ sent: sent.unitOrderTrait.calls, guardMode: sent.guardMode, sentMoves: moves(sent), other: other.unitOrderTrait.calls, otherMoves: moves(other) })
            .toEqual({ sent: STOP, guardMode: false, sentMoves: [], other: [], otherMoves: [[25, 10]] });
    });

    test('1.6d AC-5 a member whose current target is the old object target drops it', () => {
        const { game, team, owner } = bareTeam();
        const old = objectOn(20, 10);
        team.missionTarget = old;
        const shooter = member(team, owner, 10, 10);
        shooter.attackTrait.currentTarget = { obj: old };
        const bystander = member(team, owner, 10, 10);
        const elsewhere = { id: 999 };
        bystander.attackTrait.currentTarget = { obj: elsewhere };
        team.assignMissionTarget(game.tileAt(30, 10));
        expect({
            dropped: shooter.attackTrait.dropped.map((d) => d.target === old),
            target: shooter.attackTrait.currentTarget,
            bystander: bystander.attackTrait.dropped.length,
            bystanderCalls: bystander.unitOrderTrait.calls,
        }).toEqual({ dropped: [true], target: undefined, bystander: 0, bystanderCalls: [] });
    });

    test('1.6d AC-5 a member whose current target is the old cell target (no object) gets the Stop and drops it; an object on that cell is left', () => {
        const { game, team, owner } = bareTeam();
        const old = game.tileAt(20, 10);
        team.missionTarget = old;
        const shooter = member(team, owner, 10, 10);
        // On Area Guard, so QueueMission(Guard) is not a no-op and shows as the Stop.
        shooter.guardMode = true;
        shooter.attackTrait.currentTarget = { tile: game.tileAt(20, 10) };
        const other = member(team, owner, 10, 10);
        other.attackTrait.currentTarget = { tile: game.tileAt(25, 10) };
        // A TarCom that is an object is not the cell pointer, even on that cell (c:617469).
        const onCell = member(team, owner, 10, 10);
        onCell.attackTrait.currentTarget = { obj: objectOn(20, 10), tile: game.tileAt(20, 10) };
        team.assignMissionTarget(game.tileAt(30, 10));
        expect({
            calls: shooter.unitOrderTrait.calls, dropped: shooter.attackTrait.dropped.length, target: shooter.attackTrait.currentTarget,
            other: [other.unitOrderTrait.calls, other.attackTrait.dropped.length],
            onCell: [onCell.unitOrderTrait.calls, onCell.attackTrait.dropped.length],
        }).toEqual({ calls: STOP, dropped: 1, target: undefined, other: [[], 0], onCell: [[], 0] });
    });

    test('1.6d AC-4 a member whose NavCom is the cell of the old object target gets the Stop; another NavCom is left', () => {
        const { game, team, owner } = bareTeam();
        const old = objectOn(20, 10);
        team.missionTarget = old;
        const sent = member(team, owner, 10, 10);
        sent.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(20, 10) as any, false) as any);
        const other = member(team, owner, 10, 10);
        other.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(25, 10) as any, false) as any);
        team.assignMissionTarget(game.tileAt(30, 10));
        expect({ sent: sent.unitOrderTrait.calls, sentMoves: moves(sent), dropped: sent.attackTrait.dropped.length, other: other.unitOrderTrait.calls, otherMoves: moves(other) })
            .toEqual({ sent: STOP, sentMoves: [], dropped: 0, other: [], otherMoves: [[25, 10]] });
    });

    test('1.6d AC-6 the current missionTarget again gives no member an order', () => {
        const { game, team, owner } = bareTeam();
        const old = game.tileAt(20, 10);
        team.missionTarget = old;
        const sent = member(team, owner, 10, 10);
        sent.guardMode = true;
        sent.unitOrderTrait.addTask(new MoveTask(game as any, old as any, false) as any);
        team.assignMissionTarget(old);
        expect({ calls: sent.unitOrderTrait.calls, guardMode: sent.guardMode, moves: moves(sent) }).toEqual({ calls: [], guardMode: true, moves: [[20, 10]] });
    });

    test('1.6d AC-7 a cell outside the usable area sets targetOffMap (+0x82)', () => {
        const { game, team } = bareTeam();
        game.offMap.add('40,40');
        team.assignMissionTarget(game.tileAt(40, 40));
        expect(team.targetOffMap).toBe(true);
    });

    test('1.6d AC-8 a cell inside the usable area clears targetOffMap', () => {
        const { game, team } = bareTeam();
        team.targetOffMap = true;
        team.assignMissionTarget(game.tileAt(20, 20));
        expect(team.targetOffMap).toBe(false);
    });

    test('1.6d AC-9 an object or no target keeps targetOffMap as it was', () => {
        const { team } = bareTeam();
        team.targetOffMap = true;
        team.assignMissionTarget(objectOn(5, 5));
        const object = team.targetOffMap;
        team.assignMissionTarget(undefined);
        const none = team.targetOffMap;
        team.targetOffMap = false;
        team.assignMissionTarget(objectOn(6, 6));
        expect({ object, none, offStays: team.targetOffMap }).toEqual({ object: true, none: true, offStays: false });
    });
});

// ---------------------------------------------------------------------------------------------
// The +0x3C copies and resets (SPEC-TEAM-27, -28, -91, -92, -96)
// ---------------------------------------------------------------------------------------------

describe('the +0x3C copies, resets and the pointer expiry (SPEC-TEAM-28, -91, -92, -96)', () => {
    test('1.6d AC-10 while stepCompleted is off and the Focus is empty, the step copies missionTarget into the Focus', () => {
        const { game, team } = runningTeam([[2, 0]]);
        updateAt(game, team, 1);
        expect(team.stepCompleted).toBe(false);
        const target = game.tileAt(25, 10);
        team.missionTarget = target;
        team.focus = undefined;
        updateAt(game, team, 2);
        expect(team.focus === target).toBe(true);
    });

    test('1.6d AC-11 a new line clears missionTarget', () => {
        const { game, team } = runningTeam([[49, 0], [2, 0]]);
        team.missionTarget = game.tileAt(25, 10);
        updateAt(game, team, 1);
        const first = team.missionTarget;
        team.missionTarget = game.tileAt(25, 10);
        updateAt(game, team, 2);
        expect({ first, second: team.missionTarget, cursor: team.cursor }).toEqual({ first: undefined, second: undefined, cursor: 1 });
    });

    test('1.6d AC-12 the +0x81 restart clears missionTarget', () => {
        const { game, team } = runningTeam([[5, 10]]);
        updateAt(game, team, 1);
        team.missionTarget = game.tileAt(25, 10);
        team.restartLine = true;
        updateAt(game, team, 5);
        expect({ target: team.missionTarget, restart: team.restartLine, cursor: team.cursor }).toEqual({ target: undefined, restart: false, cursor: 0 });
    });

    test('1.6d AC-13 UpdateMembers with an empty Focus copies a set missionTarget cell into it', () => {
        const { game, team, owner } = bareTeam();
        const obj = member(team, owner, 10, 10);
        const target = game.tileAt(20, 10);
        team.missionTarget = target;
        team.updateMembers();
        expect({ focus: team.focus === target, moves: moves(obj) }).toEqual({ focus: true, moves: [[20, 10]] });
    });

    test('1.6d AC-14 the pointer expiry clears a missionTarget that is the object', () => {
        const { game, team } = bareTeam();
        const object = objectOn(20, 10);
        team.missionTarget = object;
        forgetTeamObject(game, objectOn(21, 10));
        const kept = team.missionTarget === object;
        forgetTeamObject(game, object);
        expect({ kept, target: team.missionTarget }).toEqual({ kept: true, target: undefined });
    });

    test('1.6d AC-15 the pointer expiry clears a Focus that is the object', () => {
        const { game, team } = bareTeam();
        const object = objectOn(20, 10);
        team.focus = object;
        forgetTeamObject(game, object);
        expect(team.focus).toBeUndefined();
    });

    test('1.6d AC-16 while the Focus is an object, UpdateMembers sends a member that has not arrived to the object\'s cell', () => {
        const { team, owner } = bareTeam();
        const obj = member(team, owner, 10, 10);
        team.focus = objectOn(20, 10);
        team.isRunning = true;
        team.stepCompleted = false;
        team.updateMembers();
        expect({ moves: moves(obj), completed: team.stepCompleted }).toEqual({ moves: [[20, 10]], completed: false });
    });
});

// ---------------------------------------------------------------------------------------------
// The hash and the flags (SPEC-TEAM-50, -95)
// ---------------------------------------------------------------------------------------------

describe('the hash term and the flag of 1.6d', () => {
    test('1.6d AC-17 the team hash changes when only missionTarget changes', () => {
        const { game, team } = bareTeam();
        const none = hashOf(game);
        team.missionTarget = game.tileAt(20, 10);
        const tile = hashOf(game);
        team.missionTarget = objectOn(5, 5);
        const object = hashOf(game);
        expect(new Set([none, tile, object]).size).toBe(3);
    });

    test('1.6d AC-18 the flag mask carries the bit of +0x82', () => {
        const { team } = bareTeam();
        const base = team.flagMask();
        team.targetOffMap = true;
        expect(team.flagMask() ^ base).toBe(BIT(0x82));
    });
});

// ---------------------------------------------------------------------------------------------
// Action 3, Move To Waypoint 0x6EC7D0 (SPEC-TEAM-97)
// ---------------------------------------------------------------------------------------------

describe('action 3 Move To Waypoint 0x6EC7D0 (SPEC-TEAM-97)', () => {
    test('1.6d AC-19 with first-call on, missionTarget becomes the waypoint cell of the argument', () => {
        const { game, team } = runningTeam([[3, 7], [2, 0]]);
        updateAt(game, team, 1);
        expect({ cursor: team.cursor, target: cell(team.missionTarget as TeamTile), focus: cell(team.focus as TeamTile) })
            .toEqual({ cursor: 0, target: [20, 10], focus: [20, 10] });
    });

    test('1.6d AC-20 with first-call off, a missionTarget other than the waypoint stays', () => {
        const { game, team } = runningTeam([[3, 7], [2, 0]]);
        updateAt(game, team, 1);
        const other = game.tileAt(30, 30);
        team.missionTarget = other;
        updateAt(game, team, 2);
        expect({ cursor: team.cursor, kept: team.missionTarget === other }).toEqual({ cursor: 0, kept: true });
    });

    test('1.6d AC-21 an initiated member outside the stray of the waypoint with no NavCom gets a MoveTask to the waypoint cell', () => {
        const { game, team, members } = runningTeam([[3, 7], [2, 0]]);
        updateAt(game, team, 1);
        expect({ moves: moves(members[0]), completed: team.stepCompleted }).toEqual({ moves: [[20, 10]], completed: false });
    });

    test('1.6d AC-22 when every checked member has arrived at the waypoint, the line completes and the cursor rises at the next update', () => {
        const { game, team, members } = runningTeam([[3, 7], [2, 0]]);
        updateAt(game, team, 1);
        const sent = moves(members[0]);
        // The member reaches the waypoint and its move ends.
        members[0].x = centre(20);
        members[0].unitOrderTrait.tasks.length = 0;
        updateAt(game, team, 2);
        const completed = team.stepCompleted;
        updateAt(game, team, 3);
        expect({ sent, completed, cursor: team.cursor }).toEqual({ sent: [[20, 10]], completed: true, cursor: 1 });
    });

    test('1.6d AC-23 a waypoint the map does not define stalls the line for 50 updates', () => {
        const { game, team } = runningTeam([[3, 99], [49, 0]]);
        for (let tick = 1; tick <= 50; tick++) {
            updateAt(game, team, tick);
        }
        expect({ cursor: team.cursor, completed: team.stepCompleted, success: team.isSuccess, target: team.missionTarget })
            .toEqual({ cursor: 0, completed: false, success: false, target: undefined });
    });
});

// ---------------------------------------------------------------------------------------------
// Action 11, Assign New Mission 0x6ED7E0 (SPEC-TEAM-98)
// ---------------------------------------------------------------------------------------------

describe('action 11 Assign New Mission 0x6ED7E0 (SPEC-TEAM-98)', () => {
    const assignNewMission = (team: Team, argument: number, firstCall = false) => scriptActions[11]!(team, { action: 11, argument }, firstCall);

    test('1.6d AC-24 a line of action 11 does not complete within 50 updates', () => {
        const { game, team } = runningTeam([[11, 5], [49, 0]]);
        for (let tick = 1; tick <= 50; tick++) {
            updateAt(game, team, tick);
        }
        expect({ cursor: team.cursor, completed: team.stepCompleted, success: team.isSuccess })
            .toEqual({ cursor: 0, completed: false, success: false });
    });

    for (const rules of [{ engineer: true }, { deploysInto: 'GACNST' }]) {
        test(`11,15 keeps an unarmed hunter with ${Object.keys(rules)[0]}`, () => {
            const { game, members: [member], team } = runningTeam([[11, 15]]);
            Object.assign(member.rules, rules);
            Object.assign(member, { attackTrait: undefined });
            updateAt(game, team, 1);
            const hunt = member.unitOrderTrait.tasks[0];
            expect(hunt).toBeInstanceOf(HuntTask);
            updateAt(game, team, 2);
            expect(member.unitOrderTrait.tasks[0]).toBe(hunt);
        });
    }

    test('11,15 keeps Capture and PlantC4 from Hunt across team updates', () => {
        const { game, members, team } = runningTeam([[11, 15]], [[10, 10], [11, 10]]);
        const target = building(house('enemy'), 12, 10);
        Object.assign(target.rules, { capturable: true });
        Object.assign(target, { c4ChargeTrait: {} });
        Object.assign(game, { areFriendly: () => false, generateRandomInt: () => 0 });
        Object.assign(members[0].rules, { engineer: true });
        Object.assign(members[1].rules, { c4: true });
        for (const member of members) {
            Object.assign(member.attackTrait!, { isDisabled: () => false, findGreatestThreat: () => ({ target }) });
        }
        updateAt(game, team, 1);
        const orders = members.map(member => {
            const tasks = member.unitOrderTrait.tasks;
            expect((tasks.shift() as HuntTask).onTick(member)).toBe(true);
            return tasks[0];
        });
        expect(orders.map(order => order.getMission())).toEqual([Mission.Capture, Mission.Sabotage]);
        for (let tick = 2; tick <= 5; tick++) {
            updateAt(game, team, tick);
            members.forEach((member, i) => expect(member.unitOrderTrait.tasks[0] === orders[i]).toBe(true));
        }
    });

    test('1.6d AC-25 11,15 gives an armed initiated member at 1.5 x Stray with no NavCom and no target the Stop, then a HuntTask', () => {
        const { team, owner } = bareTeam();
        // 1.5 x Stray = 768 leptons = 3 cells: inside 2 x Stray, outside Stray.
        const obj = member(team, owner, 13, 10);
        assignNewMission(team, 15, true);
        expect({ calls: obj.unitOrderTrait.calls, hunt: obj.unitOrderTrait.tasks.map((t) => t instanceof HuntTask), guardMode: obj.guardMode })
            .toEqual({ calls: STOP, hunt: [true], guardMode: false });
    });

    test('1.6d AC-26 a member whose mission already is the stand-in of the argument keeps its queue over two calls', () => {
        /** The order calls and the queue of one member on `argument` after two calls, prepared by `prepare`. */
        function twice(argument: number, prepare: (obj: FakeObject) => void) {
            const { team, owner } = bareTeam();
            const obj = member(team, owner, 10, 10);
            prepare(obj);
            const before = [...obj.unitOrderTrait.tasks];
            assignNewMission(team, argument, true);
            assignNewMission(team, argument);
            return { calls: obj.unitOrderTrait.calls, kept: obj.unitOrderTrait.tasks.length === before.length && obj.unitOrderTrait.tasks.every((t, i) => t === before[i]), guardMode: !!obj.guardMode };
        }
        expect({
            guard: twice(5, () => {}),
            areaGuard: twice(11, (obj) => { obj.guardMode = true; }),
            hunt: twice(15, (obj) => obj.unitOrderTrait.addTask(new HuntTask({}) as any)),
            // An argument with no port order stands in as Guard (fork n).
            attack: twice(1, () => {}),
        }).toEqual({
            guard: { calls: [], kept: true, guardMode: false },
            areaGuard: { calls: [], kept: true, guardMode: true },
            hunt: { calls: [], kept: true, guardMode: false },
            attack: { calls: [], kept: true, guardMode: false },
        });
    });

    test('1.6d AC-26 a member whose old task is still being cancelled reads the pending switch and gets no second Stop', () => {
        const { team, owner } = bareTeam();
        const obj = member(team, owner, 10, 10);
        // A running order whose cancel leaves it in the queue as Cancelling, as a real task does.
        const old = { ...fakeTask(TaskStatus.Running, Mission.Move), cancel() { this.status = TaskStatus.Cancelling; } };
        obj.unitOrderTrait.addTask(old);
        assignNewMission(team, 15, true);
        const first = [...obj.unitOrderTrait.calls];
        const queue = [...obj.unitOrderTrait.tasks];
        obj.unitOrderTrait.calls.length = 0;
        assignNewMission(team, 15);
        expect({
            first, oldStatus: old.status, hunt: queue.map((t) => t instanceof HuntTask),
            second: obj.unitOrderTrait.calls, kept: obj.unitOrderTrait.tasks.length === queue.length && obj.unitOrderTrait.tasks.every((t, i) => t === queue[i]),
        }).toEqual({ first: STOP, oldStatus: TaskStatus.Cancelling, hunt: [false, true], second: [], kept: true });
    });

    test('1.6d AC-27 a member with a current target gets no order', () => {
        const { team, owner } = bareTeam();
        const obj = member(team, owner, 13, 10);
        obj.attackTrait.currentTarget = { obj: { id: 99 } };
        assignNewMission(team, 15, true);
        expect({ calls: obj.unitOrderTrait.calls, tasks: obj.unitOrderTrait.tasks.length }).toEqual({ calls: [], tasks: 0 });
    });

    test('1.6d AC-28 a member with a NavCom gets no order, also beyond 2 x Stray', () => {
        const { game, team, owner } = bareTeam();
        const near = member(team, owner, 13, 10);
        near.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(13, 12) as any, false) as any);
        const far = member(team, owner, 16, 10);
        far.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(16, 12) as any, false) as any);
        assignNewMission(team, 15, true);
        expect({ near: [near.unitOrderTrait.calls, moves(near)], far: [far.unitOrderTrait.calls, moves(far)] })
            .toEqual({ near: [[], [[13, 12]]], far: [[], [[16, 12]]] });
    });

    test('1.6d AC-29 an argument other than 11 sends a member beyond 2 x Stray with no NavCom to the zone cell', () => {
        const { team, owner } = bareTeam();
        // 2 x Stray = 1024 leptons = 4 cells: one lepton beyond it, and exactly on it.
        const beyond = memberAt(team, owner, centre(10) + 2 * STRAY + 1, centre(10));
        const on = memberAt(team, owner, centre(10) + 2 * STRAY, centre(10));
        assignNewMission(team, 15, true);
        expect({
            beyond: moves(beyond), beyondHunt: beyond.unitOrderTrait.tasks.some((t) => t instanceof HuntTask),
            on: on.unitOrderTrait.tasks.map((t) => t instanceof HuntTask),
        }).toEqual({ beyond: [[10, 10]], beyondHunt: false, on: [true] });
    });

    test('1.6d AC-30 the argument 11 gives a member beyond 2 x Stray guardMode on in place of a move', () => {
        const { team, owner } = bareTeam();
        const obj = member(team, owner, 20, 10);
        assignNewMission(team, 11, true);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode, moves: moves(obj) }).toEqual({ calls: STOP, guardMode: true, moves: [] });
    });

    test('1.6d AC-31 the argument 5 leaves a member that reports Unload alone', () => {
        const { team, owner } = bareTeam();
        const obj = member(team, owner, 10, 10);
        obj.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Unload));
        assignNewMission(team, 5, true);
        expect({ calls: obj.unitOrderTrait.calls, tasks: obj.unitOrderTrait.tasks.length }).toEqual({ calls: [], tasks: 1 });
    });

    test('1.6d AC-32 11,1 (Attack, no port order) gives the Stop on the first call and no order on the next', () => {
        const { team, owner } = bareTeam();
        const obj = member(team, owner, 10, 10);
        obj.guardMode = true;
        assignNewMission(team, 1, true);
        const first = [...obj.unitOrderTrait.calls];
        const guardMode = obj.guardMode;
        obj.unitOrderTrait.calls.length = 0;
        assignNewMission(team, 1);
        expect({ first, guardMode, second: obj.unitOrderTrait.calls }).toEqual({ first: STOP, guardMode: false, second: [] });
    });

    test('an uninitiated member within the stray of the zone gets the initiated mark (part A, c:620873-620889)', () => {
        const { team, owner } = bareTeam();
        const near = member(team, owner, 11, 10, false);
        const far = member(team, owner, 20, 10, false);
        assignNewMission(team, 5, true);
        expect({ near: near.teamInitiated, far: far.teamInitiated, farMoves: moves(far) }).toEqual({ near: true, far: false, farMoves: [[10, 10]] });
    });
});
