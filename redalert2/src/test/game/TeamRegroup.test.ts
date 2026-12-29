// yr-port 1.6b-2c team-regroup: the regroup cell (Focus, TeamClass+0x40) that the stop of
// 0x6EA0D0 picks (the building search and Safety_Point 0x4CBC40), FetchALeader 0x6EC3D0, the focus
// distance of CalcCenter (0x5F6500) and UpdateMembers 0x6EBAD0
// (kflow/tasks/ACTIVE/team-regroup, AC-1..AC-28; spec kflow/specs/teams-scripts.md
// SPEC-TEAM-80..88). Addresses are gamemd.exe 1.001.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { AiRules } from '@/game/rules/AiRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { createTeam, debugTeams, pushTeamsHash, type Team, type TeamTarget, type TeamTile } from '@/game/team/Team';
import type { TeamType } from '@/game/team/TeamTypes';
import {
    building, centre, E1, fakeGame, fakeTask, house, inf, setup, tank, teamType,
    type FakeGame, type FakeHouse, type FakeObject,
} from '@/test/game/teamFakes';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

/** The order calls of one Stop (clearOrders, then cancelAllTasks). */
const STOP = ['clear', 'cancel'];

/** A computer team of TaskForce E1 x5, so two or three members keep it under strength. */
function regroupTeam(f: Partial<TeamType> = {}) {
    const owner = house('ai');
    const { game, team } = setup(teamType([E1(5)], f), owner);
    return { game: game as FakeGame, team, owner };
}

/** An infantry member on the centre of cell (rx, ry), with the initiated mark as given. */
function member(team: Team, owner: FakeHouse, rx: number, ry: number, initiated = true, rules: Partial<FakeObject['rules']> = {}): FakeObject {
    const obj = inf(owner, { x: centre(rx), y: centre(ry), rules });
    expect(team.addMember(obj)).toBe(true);
    obj.teamInitiated = initiated;
    return obj;
}

const stop = (team: Team) => (team as any).stop();
/** A cell as [rx, ry]; the stop writes a cell into the Focus, so a TeamTarget here is a TeamTile. */
const cell = (target: TeamTarget | undefined) => {
    const tile = target as TeamTile | undefined;
    return tile ? [tile.rx, tile.ry] : null;
};
/** The target cells of the member's MoveTasks that are not being cancelled. */
const moves = (obj: FakeObject) => obj.unitOrderTrait.tasks
    .filter((task) => task instanceof MoveTask && !(task as MoveTask).isCancelling())
    .map((task) => cell((task as any).targetTile));

// ---------------------------------------------------------------------------------------------
// The building search of the stop 0x6EA0D0 (SPEC-TEAM-80, -81)
// ---------------------------------------------------------------------------------------------

describe('the stop 0x6EA0D0: the regroup cell (SPEC-TEAM-80, -81, -83)', () => {
    /** A team whose zone after CalcCenter is cell (10,10): one initiated member stands there. */
    function zoneTen() {
        const { game, team, owner } = regroupTeam();
        const leader = member(team, owner, 10, 10);
        return { game, team, owner, leader };
    }

    test('1.6b-2c AC-1 with no building of the owner, the focus is the zone\'s cell', () => {
        const { team } = zoneTen();
        stop(team);
        expect({ zone: cell(team.zone as any), focus: cell(team.focus) }).toEqual({ zone: [10, 10], focus: [10, 10] });
    });

    test('1.6b-2c AC-2 a building with a primary weapon is not a candidate', () => {
        const { team, owner } = zoneTen();
        building(owner, 20, 10, { weapon: { name: 'Tesla' } });
        stop(team);
        expect(cell(team.focus)).toEqual([10, 10]);
    });

    test('1.6b-2c AC-3 a building in limbo is not a candidate', () => {
        const { team, owner } = zoneTen();
        const plant = building(owner, 20, 10);
        plant.limboData = { inTransport: false };
        stop(team);
        expect(cell(team.focus)).toEqual([10, 10]);
    });

    test('1.6b-2c AC-4 the building of the smaller truncated 3D distance wins', () => {
        const { team, owner } = zoneTen();
        // East: 10 cells flat, 2560. South: 9 cells flat (2304) but 1300 up: sqrt(2304^2 + 1300^2) = 2645.
        building(owner, 20, 10);
        building(owner, 10, 19, { z: 1300 });
        stop(team);
        // The east building's Safety_Point (AC-7). The south one would give (9,17).
        expect(cell(team.focus)).toEqual([18, 11]);
    });

    test('the south building wins on the flat (the 3D test of AC-4 has teeth)', () => {
        const { team, owner } = zoneTen();
        building(owner, 20, 10);
        building(owner, 10, 19);
        stop(team);
        // Bearing south: octant 4, dir 7 (NW), start (8,17), steps east: (9,17) first.
        expect(cell(team.focus)).toEqual([9, 17]);
    });

    test('1.6b-2c AC-5 UnitRepair halves the cost: a depot at d1 beats a plain building at d2 when d1/2 < d2 < d1', () => {
        const { team, owner } = zoneTen();
        // Depot east at 2560 (cost 1280); plain building south at 7 cells, 1792.
        building(owner, 20, 10, { unitRepair: true });
        building(owner, 10, 17);
        stop(team);
        expect(cell(team.focus)).toEqual([18, 11]);
    });

    test('1.6b-2c AC-6 on a cost tie the first building in id order wins', () => {
        const { team, owner } = zoneTen();
        const west = building(owner, 0, 10);
        const east = building(owner, 20, 10);
        // The house list holds the east building first; the search walks the id order.
        owner.objects.splice(owner.objects.indexOf(west), 1);
        owner.objects.splice(owner.objects.indexOf(east) + 1, 0, west);
        expect(west.id < east.id).toBe(true);
        stop(team);
        // Bearing west: octant 6, dir 1 (NE), start (2,8), steps south: (2,9) first.
        expect(cell(team.focus)).toEqual([2, 9]);
    });

    test('1.6b-2c AC-7 zone (10,10), building (20,10), free tiles: the focus is (18,11)', () => {
        const { team, owner } = zoneTen();
        building(owner, 20, 10);
        stop(team);
        expect(cell(team.focus)).toEqual([18, 11]);
    });

    test('1.6b-2c AC-8 with (18,11) blocked for the leader, the focus is (18,10)', () => {
        const { game, team, owner } = zoneTen();
        building(owner, 20, 10);
        game.impassable.add('18,11');
        stop(team);
        expect(cell(team.focus)).toEqual([18, 10]);
    });

    test('1.6b-2c AC-9 with every tile of the walk blocked, the focus is the zone\'s cell', () => {
        const { game, team, owner } = zoneTen();
        building(owner, 20, 10);
        // Distance 2 walks (18,11)..(18,8); distance 3 walks (17,12)..(17,7).
        for (let rx = 15; rx <= 19; rx++) {
            for (let ry = 5; ry <= 14; ry++) {
                game.impassable.add(`${rx},${ry}`);
            }
        }
        stop(team);
        expect(cell(team.focus)).toEqual([10, 10]);
    });

    test('a stop with no member empties the zone and writes no focus', () => {
        const { team } = regroupTeam();
        stop(team);
        expect({ zone: team.zone, focus: team.focus }).toEqual({ zone: undefined, focus: undefined });
    });
});

// ---------------------------------------------------------------------------------------------
// FetchALeader 0x6EC3D0 (SPEC-TEAM-82)
// ---------------------------------------------------------------------------------------------

describe('fetchLeader 0x6EC3D0 (SPEC-TEAM-82)', () => {
    test('1.6b-2c AC-10 the eligible member of the highest LeadershipRating leads; a tie keeps the first in list order', () => {
        const { team, owner } = regroupTeam();
        const low = member(team, owner, 1, 1, true, { leadershipRating: 3 });
        const second = member(team, owner, 2, 1, true, { leadershipRating: 7 });
        const first = member(team, owner, 3, 1, true, { leadershipRating: 7 });
        // Not initiated and not an aircraft: not eligible, whatever its rating.
        const stray = member(team, owner, 4, 1, false, { leadershipRating: 9 });
        expect(team.members.map((m) => m.id)).toEqual([stray.id, first.id, second.id, low.id]);
        expect(team.fetchLeader()?.id).toBe(first.id);
    });

    test('1.6b-2c AC-11 with no eligible member, the list head leads', () => {
        const { team, owner } = regroupTeam();
        const a = member(team, owner, 1, 1, false, { leadershipRating: 3 });
        const b = member(team, owner, 2, 1, false, { leadershipRating: 7 });
        a.teamInitiated = false;
        b.isDestroyed = true;
        expect(team.members[0].id).toBe(b.id);
        expect(team.fetchLeader()?.id).toBe(b.id);
    });
});

// ---------------------------------------------------------------------------------------------
// CalcCenter reads the focus (SPEC-TEAM-52, -83)
// ---------------------------------------------------------------------------------------------

describe('CalcCenter: the distance to the focus 0x5F6500 (SPEC-TEAM-52)', () => {
    test('1.6b-2c AC-12 the candidate of the least squared distance to the focus cell centre is the closest member', () => {
        const { game, team, owner } = regroupTeam();
        const far = member(team, owner, 0, 0);
        const near = member(team, owner, 19, 19);
        team.focus = game.tileAt(20, 20);
        team.calcCenter();
        // With no focus every distance is 0 and the last candidate, `far`, would win.
        expect(team.closestMember?.id).toBe(near.id);
        expect(far.id).not.toBe(near.id);
    });

    test('1.6b-2c AC-13 a candidate on the focus cell centre gives the place to the next candidate', () => {
        const { game, team, owner } = regroupTeam();
        const farthest = member(team, owner, 10, 20);
        const next = member(team, owner, 17, 20);
        const onCentre = member(team, owner, 20, 20);
        expect(team.members.map((m) => m.id)).toEqual([onCentre.id, next.id, farthest.id]);
        team.focus = game.tileAt(20, 20);
        team.calcCenter();
        expect(team.closestMember?.id).toBe(next.id);
    });
});

// ---------------------------------------------------------------------------------------------
// UpdateMembers 0x6EBAD0 (SPEC-TEAM-84..87)
// ---------------------------------------------------------------------------------------------

describe('UpdateMembers 0x6EBAD0 (SPEC-TEAM-84..87)', () => {
    test('1.6b-2c AC-14 at the stop, an uninitiated member farther than Stray from the zone gets a MoveTask to the zone tile', () => {
        const { team, owner } = regroupTeam();
        member(team, owner, 10, 10);
        const recruit = member(team, owner, 20, 20, false);
        stop(team);
        expect({ focus: cell(team.focus), moves: moves(recruit), initiated: recruit.teamInitiated })
            .toEqual({ focus: [10, 10], moves: [[10, 10]], initiated: false });
    });

    test('1.6b-2c AC-15 at the stop, an uninitiated member within Stray of the zone gets the initiated mark', () => {
        const { team, owner } = regroupTeam();
        member(team, owner, 10, 10);
        const recruit = member(team, owner, 10, 11, false);
        stop(team);
        expect({ initiated: recruit.teamInitiated, moves: moves(recruit) }).toEqual({ initiated: true, moves: [] });
    });

    test('1.6b-2c AC-16 at the stop, an initiated member farther than Stray from the focus with no MoveTask gets a MoveTask to the focus tile', () => {
        const { team, owner } = regroupTeam();
        const leader = member(team, owner, 10, 10);
        building(owner, 20, 10);
        stop(team);
        expect({ focus: cell(team.focus), moves: moves(leader) }).toEqual({ focus: [18, 11], moves: [[18, 11]] });
    });

    test('1.6b-2c AC-17 an initiated member outside the stray that has a MoveTask to another tile keeps it', () => {
        const { game, team, owner } = regroupTeam();
        const leader = member(team, owner, 10, 10);
        building(owner, 20, 10);
        const own = new MoveTask(game as any, game.tileAt(5, 5) as any, false);
        leader.unitOrderTrait.addTask(own);
        stop(team);
        expect({ focus: cell(team.focus), same: leader.unitOrderTrait.tasks.length === 1 && leader.unitOrderTrait.tasks[0] === own, calls: leader.unitOrderTrait.calls })
            .toEqual({ focus: [18, 11], same: true, calls: [] });
    });

    test('a Stray below the sub-cell margin requires the destination tile', () => {
        const { team, owner } = regroupTeam();
        team.stray = () => 128;
        const leader = member(team, owner, 10, 10);
        building(owner, 20, 10);
        stop(team);
        expect((leader.unitOrderTrait.tasks[0] as any).options.closeEnoughTiles).toBe(0);
    });

    test('5.9e the move of a member may stop only inside the stray, or it would be sent again for ever', () => {
        const { team, owner } = regroupTeam();
        const leader = member(team, owner, 10, 10);
        building(owner, 20, 10);
        stop(team);
        // CloseEnough is 576 leptons, Stray 512. MoveTask compares whole cells, the arrival test
        // compares leptons from sub-cell to sub-cell: a walker that may stop at `limit` cells must be
        // inside the stray in the worst corner of both cells (64 leptons per axis each).
        const limit = (leader.unitOrderTrait.tasks[0] as any).options.closeEnoughTiles;
        expect(limit).toBeGreaterThanOrEqual(1);
        for (let dx = 0; dx <= 3; dx++) for (let dy = 0; dy <= 3; dy++) {
            if (Math.hypot(dx, dy) > limit) continue;
            expect(Math.hypot(dx * 256 + 128, dy * 256 + 128)).toBeLessThanOrEqual(512);
        }
    });

    test('gatherAtZone stays inside Stray and retries immediately after a failed move', () => {
        const { team, owner } = regroupTeam();
        const walker = member(team, owner, 16, 10, false);
        team.zone = { rx: 10, ry: 10 };
        team.regroup();
        expect((walker.unitOrderTrait.tasks[0] as any).options.closeEnoughTiles).toBe(1.25);
        walker.unitOrderTrait.tasks.length = 0;
        team.regroup();
        expect(moves(walker)).toEqual([[10, 10]]);
    });

    test('AC-19 regroup part B lets a blocked walker stop inside CloseEnough', () => {
        const { team, owner } = regroupTeam();
        const walker = member(team, owner, 16, 10);
        team.zone = { rx: 10, ry: 10 };
        team.regroup();
        expect((walker.unitOrderTrait.tasks[0] as any).options.closeEnoughTiles).toBe(2.25);
    });

    test('a send after liberation leaves no team timer', () => {
        const { team, owner } = regroupTeam();
        const walker = member(team, owner, 16, 10);
        team.liberateMember(walker);
        team.sendTo(walker, { rx: 10, ry: 10 }, false);
        expect(team.sentAt.has(walker.id)).toBe(false);
    });

    test('AC-20 action 3 completes at every permitted stopping tile', () => {
        const owner = house('ai');
        const type = teamType([E1(1)]);
        type.script!.lines = [{ action: 3, argument: 7 }, { action: 2, argument: 0 }];
        const game = fakeGame([owner], { teamTypes: [type], waypoints: { 7: { rx: 20, ry: 10 } } });
        const team = createTeam(game, type, owner)!;
        const walker = member(team, owner, 10, 10);
        team.update();
        game.currentTick++;
        team.update();
        expect(moves(walker)).toEqual([[20, 10]]);
        expect(team.stepCompleted).toBe(false);
        const limit = (walker.unitOrderTrait.tasks[0] as any).options.closeEnoughTiles;
        expect(limit).toBeGreaterThanOrEqual(1);
        walker.unitOrderTrait.tasks.length = 0;
        const radius = Math.floor(limit);
        for (let dx = -radius; dx <= radius; dx++) for (let dy = -radius; dy <= radius; dy++) {
            if (Math.hypot(dx, dy) > limit) continue;
            expect(Math.hypot(dx, dy) * 256).toBeLessThanOrEqual(team.stray());
            walker.x = centre(20 + dx);
            walker.y = centre(10 + dy);
            team.stepCompleted = false;
            team.updateMembers();
            expect(team.stepCompleted).toBe(true);
        }
    });

    test('5.9e AC-20 blocked walker, initiated true', () => {
        const { game, team, owner } = regroupTeam();
        const walker = member(team, owner, 12, 10);
        walker.x += 26;
        team.zone = {rx:10,ry:10};
        let holds = 0, sends = 0;
        for (game.currentTick=0; game.currentTick<200; game.currentTick++) {
            holds = team.regroup() ? 0 : holds+1;
            expect(holds).toBeLessThanOrEqual(2);
            sends += moves(walker).length;
            walker.unitOrderTrait.tasks.length = 0;
        }
        expect(sends).toBe(23);
    });

    test('1.6b-2c AC-18 under Aggressive=yes, a member outside the stray that has a target gets no new task', () => {
        function run(target: boolean) {
            const { team, owner } = regroupTeam({ aggressive: true });
            const leader = member(team, owner, 10, 10);
            building(owner, 20, 10);
            if (target) {
                leader.attackTrait.currentTarget = { obj: { id: 990 } };
            }
            stop(team);
            return { moves: moves(leader), calls: leader.unitOrderTrait.calls, dropped: leader.attackTrait.dropped.length };
        }
        expect({ fighting: run(true), idle: run(false) }).toEqual({
            fighting: { moves: [], calls: [], dropped: 0 },
            idle: { moves: [[18, 11]], calls: STOP, dropped: 0 },
        });
    });

    test('1.6b-2c AC-19 an arrived member whose MoveTask target is within CloseEnough, not moving and with no target, gets the Stop', () => {
        function run(f: { moving?: boolean; target?: boolean; farTile?: boolean }) {
            const { game, team, owner } = regroupTeam();
            const leader = member(team, owner, 10, 10);
            team.focus = game.tileAt(10, 10);
            // CloseEnough 2.25 = 576: (12,10) is 512 away, (13,10) 768.
            leader.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(f.farTile ? 13 : 12, 10) as any, false));
            leader.moving = !!f.moving;
            if (f.target) {
                leader.attackTrait.currentTarget = { obj: { id: 991 } };
            }
            leader.guardMode = true;
            team.updateMembers();
            return { calls: leader.unitOrderTrait.calls, guardMode: leader.guardMode };
        }
        // 1.6b-2b-3: after SetDestination(0) (c:619662) the infantryman is on Move with no NavCom and
        // a team, so 0x51CBA0 gives Guard (c:239510-239517): the Stop, `guardMode` off.
        const untouched = { calls: [], guardMode: true };
        expect({ close: run({}), moving: run({ moving: true }), target: run({ target: true }), far: run({ farTile: true }) })
            .toEqual({ close: { calls: STOP, guardMode: false }, moving: untouched, target: untouched, far: untouched });
    });

    test('1.6b-2c AC-20 while the current script action is 53 or 54, updateMembers uses RelaxedStray', () => {
        function run(action: number) {
            const { game, team, owner } = regroupTeam();
            member(team, owner, 10, 10);
            const recruit = inf(owner, { x: centre(10) + 640, y: centre(10) });
            expect(team.addMember(recruit)).toBe(true);
            team.type.script!.lines = [{ action, argument: 0 }];
            team.cursor = 0;
            team.zone = game.tileAt(10, 10);
            team.focus = game.tileAt(10, 10);
            team.updateMembers();
            return { initiated: recruit.teamInitiated, moves: moves(recruit) };
        }
        // 640 is beyond Stray (512) and within RelaxedStray (768).
        expect({ a53: run(53), a54: run(54), a0: run(0) }).toEqual({
            a53: { initiated: true, moves: [] },
            a54: { initiated: true, moves: [] },
            a0: { initiated: false, moves: [[10, 10]] },
        });
    });

    test('1.6b-2c AC-21 while a member is in the air, its stray to the focus is doubled', () => {
        function run(zone: ZoneType) {
            const { game, team, owner } = regroupTeam();
            const jumper = tank(owner, { x: centre(10) + 768, y: centre(10) });
            expect(team.addMember(jumper, true)).toBe(true);
            jumper.zone = zone;
            team.zone = game.tileAt(10, 10);
            team.focus = game.tileAt(10, 10);
            team.updateMembers();
            return moves(jumper);
        }
        // 768 is beyond Stray (512) and within twice Stray (1024).
        expect({ air: run(ZoneType.Air), ground: run(ZoneType.Ground) }).toEqual({ air: [], ground: [[10, 10]] });
    });

    test('1.6b-2c AC-22 when every checked member has arrived and the team runs, stepCompleted goes on', () => {
        function run(running: boolean) {
            const { game, team, owner } = regroupTeam();
            member(team, owner, 10, 10);
            member(team, owner, 11, 10);
            team.focus = game.tileAt(10, 10);
            team.isRunning = running;
            team.stepCompleted = false;
            team.updateMembers();
            return team.stepCompleted;
        }
        expect({ running: run(true), stopped: run(false) }).toEqual({ running: true, stopped: false });
    });

    test('a member still on its way keeps stepCompleted off', () => {
        const { game, team, owner } = regroupTeam();
        member(team, owner, 10, 10);
        member(team, owner, 20, 10);
        team.focus = game.tileAt(10, 10);
        team.isRunning = true;
        team.stepCompleted = false;
        team.updateMembers();
        expect(team.stepCompleted).toBe(false);
    });

    test('1.6b-2c AC-24 with no focus, updateMembers adds no task', () => {
        const { team, owner } = regroupTeam();
        member(team, owner, 10, 10);
        const recruit = member(team, owner, 20, 20, false);
        const leader = team.members[1] as FakeObject;
        expect(team.focus).toBeUndefined();
        team.updateMembers();
        expect({ recruit: moves(recruit), leader: moves(leader), calls: recruit.unitOrderTrait.calls }).toEqual({ recruit: [], leader: [], calls: [] });
    });
});

// ---------------------------------------------------------------------------------------------
// The update of a team that does not run (SPEC-TEAM-88)
// ---------------------------------------------------------------------------------------------

describe('TeamClass::Update 0x6E9140: UpdateMembers of a team that does not run (SPEC-TEAM-88)', () => {
    test('1.6b-2c AC-23 a team with a focus that does not run sends a new uninitiated recruit outside the stray to the zone', () => {
        const { game, team, owner } = regroupTeam();
        member(team, owner, 10, 10);
        const recruit = member(team, owner, 20, 20, false);
        team.focus = game.tileAt(15, 15);
        expect(team.isRunning).toBe(false);
        team.update();
        expect({ zone: cell(team.zone as any), moves: moves(recruit) }).toEqual({ zone: [10, 10], moves: [[10, 10]] });
    });
});

// ---------------------------------------------------------------------------------------------
// The hash and the debug view (SPEC-TEAM-50, -83)
// ---------------------------------------------------------------------------------------------

describe('the focus in the hash and the debug view', () => {
    function pair() {
        const make = () => {
            const { game, team, owner } = regroupTeam();
            member(team, owner, 10, 10);
            return { game, team };
        };
        return [make(), make()];
    }

    test('1.6b-2c AC-25 two games that differ only in a team\'s focus hash differently', () => {
        // One game in three states: the fake object ids of two separate games would differ too.
        const [{ game, team }] = pair();
        const hash = () => {
            const out: number[] = [];
            pushTeamsHash(out, game);
            return out.join(',');
        };
        const none = hash();
        team.focus = game.tileAt(12, 13);
        const first = hash();
        team.focus = game.tileAt(12, 14);
        const second = hash();
        expect(new Set([none, first, second]).size).toBe(3);
        // The focus follows the closest member's id: -1 for none, else rx, ry. Since 1.6d the mission
        // target +0x3C (-1 for none) follows the focus (SPEC-TEAM-50, -94); since 1.6c the guard and
        // suspend timers (start, time left: 0,0,0,0 from the constructor) follow that.
        // The member has never been sent, so its last send tick is -1.
        const closest = team.closestMember!.id;
        expect([none.endsWith(`,${closest},-1,-1,0,0,0,0,${team.members.map((m) => [m.id, m.teamGroup, 1, 1, -1].join(',')).join(',')}`), first.includes(`,${closest},12,13,`)])
            .toEqual([true, true]);
    });

    test('1.6b-2c AC-26 debugTeams holds the key focus', () => {
        const [a, b] = pair();
        b.team.focus = b.game.tileAt(12, 13);
        expect({ none: (debugTeams(a.game)[0] as any).focus, set: (debugTeams(b.game)[0] as any).focus }).toEqual({ none: null, set: [12, 13] });
    });
});

// ---------------------------------------------------------------------------------------------
// GeneralRules: Stray and RelaxedStray (AC-28)
// ---------------------------------------------------------------------------------------------

// Keys that GeneralRules.readIni refuses to go without (scaffolding, as CampaignMoneyDelta.test.ts).
const REQUIRED = [
    'NormalTargetingDelay=15', 'ParadropPlane=PDPLANE', 'PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR',
    'PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP', 'PrerequisiteBarracks=NAHAND,GAPILE,YABRCK',
    'PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS', 'PrerequisiteTech=GATECH,NATECH,YATECH',
    'PrerequisiteProc=GAREFN,NAREFN,YAREFN',
].join('\n');

function general(text: string): GeneralRules {
    const rules = new GeneralRules();
    rules.readIni(new IniFile(`[General]\n${REQUIRED}\n${text}\n`).getSection('General') as any);
    return rules;
}

describe('GeneralRules: Stray, RelaxedStray, CloseEnough as ReadCoord leptons', () => {
    test('1.6b-2c AC-28 Stray and RelaxedStray are trunc(value x 256), default 512', () => {
        const stock = general('Stray=2.0\nRelaxedStray=3.0\nCloseEnough=2.25');
        const absent = general('');
        // 1.3 is float32 1.2999999523 (ReadDouble), x 256 = 332.79998779, RoundToInt chops to 332.
        const odd = general('Stray=1.3\nRelaxedStray=0.999');
        expect({
            stock: [stock.stray, stock.relaxedStray, stock.closeEnoughLeptons],
            absent: [absent.stray, absent.relaxedStray, absent.closeEnoughLeptons],
            odd: [odd.stray, odd.relaxedStray],
        }).toEqual({ stock: [512, 768, 576], absent: [512, 512, 640], odd: [332, 255] });
        // The cell value of CloseEnough stays for its other readers (GatherOreTask).
        expect(stock.closeEnough).toBe(2.25);
    });
});

describe('AiRules', () => {
    test('[AI] PathDelay converts minutes to frames', () => {
        for (const [minutes, frames] of [[.01, 9], [.02, 18]]) {
            const ini = new IniFile(`[AI]\nPathDelay=${minutes}\n`);
            expect(new AiRules().readIni(ini.getSection('AI')).pathDelay).toBe(frames);
        }
    });
});

// ---------------------------------------------------------------------------------------------
// The real game (AC-27)
// ---------------------------------------------------------------------------------------------

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TeamRegroup] gameres-export not found; AC-27 skipped. Searched: ${gameRes.searched.join(', ')}`);
}

describe.skipIf(!gameRes.dir)('team-regroup in a real game (xeb5 skirmish)', () => {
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
            gameId: 'team-regroup', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
        });
        game.start();
        return game;
    }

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

    test('1.6b-2c AC-27 a real AI team stops by a real weaponless building; the members outside the stray hold a MoveTask to the focus after one update', async () => {
        const game = await xeb5Game();
        const owner = game.getCombatants().find((p: any) => p.isAi);
        const plant = game.createObject(ObjectType.Building, 'NAPOWR');
        game.changeObjectOwner(plant, owner);
        game.spawnObject(plant, near(game, owner, 14, 4));
        const soldiers = [[2, 10], [3, 10], [2, 11]].map(([dx, dy]) => {
            const obj = game.createUnitForPlayer(game.rules.getObject('E1', ObjectType.Infantry), owner);
            game.spawnObject(obj, near(game, owner, dx, dy));
            return obj;
        });
        const team = createTeam(game, teamType([E1(5)]), owner)!;
        for (const soldier of soldiers) {
            expect(team.addMember(soldier)).toBe(true);
            soldier.teamInitiated = true;
        }
        // A running team under strength stops at its next update (SPEC-TEAM-19).
        team.isRunning = true;
        game.update();
        const focus = team.focus as TeamTile | undefined;
        const stray = game.rules.general.stray;
        const outside = !focus ? [] : soldiers.filter((s: any) => {
            const p = s.position.getMapPosition();
            return Math.hypot(p.x - (focus.rx * 256 + 128), p.y - (focus.ry * 256 + 128)) > stray;
        });
        const targets = outside.map((s: any) => {
            const task = s.unitOrderTrait.getTasks().find((t: any) => !t.isCancelling());
            return task instanceof MoveTask && (task as any).targetTile === focus;
        });
        expect({
            running: team.isRunning,
            focus: focus !== undefined,
            awayFromZone: focus !== undefined && focus !== team.zone,
            outside: outside.length,
            targets,
        }).toEqual({ running: false, focus: true, awayFromZone: true, outside: 3, targets: [true, true, true] });
    }, TIMEOUT_MS);
});

describe('1.6b-2c review 1', () => {
    test('1.6b-2c review-1 a running task that cannot be cancelled does not hide the queued MoveTask, so the member is sent once', () => {
        const { team, owner } = regroupTeam();
        const leader = member(team, owner, 10, 10);
        building(owner, 20, 10);
        // A running task with cancellable = false (ExitFactoryTask, CheerTask): cancel leaves it running.
        leader.unitOrderTrait.addTask(fakeTask(TaskStatus.Running));
        stop(team);
        team.updateMembers();
        team.updateMembers();
        expect({ moves: moves(leader), calls: leader.unitOrderTrait.calls }).toEqual({ moves: [[18, 11]], calls: STOP });
    });

    test('1.6b-2c review-1 a wall is no candidate of the building search (retail places a wall as an overlay)', () => {
        const { team, owner } = regroupTeam();
        member(team, owner, 10, 10);
        const wall = building(owner, 20, 10);
        (wall.rules as any).wall = true;
        stop(team);
        expect(cell(team.focus)).toEqual([10, 10]);
    });
});
