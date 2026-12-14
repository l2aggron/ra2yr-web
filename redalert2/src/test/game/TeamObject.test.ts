// yr-port 1.6b-1 team-object: TeamClass creation, members, recruitment, strength and dissolution
// (kflow/tasks/ACTIVE/team-object, AC-1..AC-45, AC-49..AC-51; spec kflow/specs/teams-scripts.md
// SPEC-TEAM-10..21, -44..-50). Addresses are gamemd.exe 1.001.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { Techno } from '@/game/gameobject/Techno';
import { createTeam, isHumanControlled, pushTeamsHash, Team, updateTeams, type TeamGame, type TeamHouse, type TeamMember } from '@/game/team/Team';
import { ScriptType, TaskForce, TeamType, type TaskForceEntry } from '@/game/team/TeamTypes';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

// ---------------------------------------------------------------------------------------------
// Fakes of the narrow interfaces of Team.ts
// ---------------------------------------------------------------------------------------------

interface FakeHouse extends TeamHouse {
    name: string;
    objects: FakeObject[];
}

interface FakeObject extends TeamMember {
    owner: FakeHouse | undefined;
    hitPoints: number;
    x: number;
    y: number;
}

let nextId = 1;

function house(name: string, f: { isAi?: boolean; isNeutral?: boolean; countryId?: number; startLocation?: number; isInPlayerControl?: boolean } = {}): FakeHouse {
    const h: FakeHouse = {
        name,
        isAi: f.isAi ?? true,
        isInPlayerControl: f.isInPlayerControl ?? false,
        isNeutral: f.isNeutral ?? false,
        country: f.countryId === undefined ? undefined : { id: f.countryId },
        startLocation: f.startLocation,
        objects: [],
        getOwnedObjectsByType(type: ObjectType) {
            return h.objects.filter((o) => o.type === type && !o.limboData);
        },
    };
    return h;
}

function unit(owner: FakeHouse, type: ObjectType, name: string, f: { x?: number; y?: number; passengers?: number; group?: number } = {}): FakeObject {
    const obj: FakeObject = {
        id: nextId++,
        name,
        type,
        owner,
        isDestroyed: false,
        isSpawned: true,
        limboData: undefined,
        hitPoints: 100,
        healthTrait: { getHitPoints: () => obj.hitPoints },
        rules: { passengers: f.passengers ?? 0 },
        tag: undefined,
        team: undefined,
        teamGroup: f.group ?? -1,
        recruitableA: true,
        recruitableB: true,
        teamInitiated: false,
        x: f.x ?? 0,
        y: f.y ?? 0,
        position: { getMapPosition: () => ({ x: obj.x, y: obj.y }) },
    };
    owner.objects.push(obj);
    return obj;
}

const inf = (owner: FakeHouse, f: { x?: number; y?: number; group?: number } = {}) => unit(owner, ObjectType.Infantry, 'E1', f);
const tank = (owner: FakeHouse, f: { x?: number; y?: number; passengers?: number } = {}) => unit(owner, ObjectType.Vehicle, 'MTNK', f);
const jet = (owner: FakeHouse) => unit(owner, ObjectType.Aircraft, 'ORCA');

const TAGS = [{ id: '01000001' }, { id: '01000002' }];

interface FakeGame extends TeamGame {
    teams: Team[];
    players: FakeHouse[];
}

function fakeGame(players: FakeHouse[], f: { isCampaign?: boolean; teamTypes?: TeamType[]; waypoints?: Record<number, { rx: number; ry: number }> } = {}): FakeGame {
    const waypoints = f.waypoints ?? {};
    const countries = ['Americans', 'Russians', 'YuriCountry'];
    return {
        teams: [],
        players,
        isCampaign: f.isCampaign ?? false,
        currentTick: 0,
        teamData: { teamTypes: f.teamTypes ?? [] },
        rules: {
            general: { dissolveUnfilledTeamDelay: 5000 },
            findCountryByName: (text: string) => countries.find((c) => c.toLowerCase() === text.toLowerCase()),
            getCountryNames: () => countries,
        },
        map: {
            getTags: () => TAGS,
            getWaypoint: (n: number) => (waypoints[n] ? { number: n, ...waypoints[n] } : undefined),
            getTileAtWaypoint: (n: number) => waypoints[n],
        },
        getAllPlayers: () => players,
    };
}

function entry(count: number, type: TaskForceEntry['type'], typeName: string): TaskForceEntry {
    return { count, type, typeName };
}

function teamType(entries: TaskForceEntry[], f: Partial<TeamType> = {}): TeamType {
    const type = new TeamType('TEST-TEAM');
    const force = new TaskForce('TEST-TF');
    force.entries = entries;
    type.taskForce = force;
    type.script = new ScriptType('TEST-SCRIPT');
    Object.assign(type, f);
    return type;
}

const E1 = (count: number) => entry(count, ObjectType.Infantry, 'E1');
const MTNK = (count: number) => entry(count, ObjectType.Vehicle, 'MTNK');
const ORCA = (count: number) => entry(count, ObjectType.Aircraft, 'ORCA');

/** A team of `type` for `owner` in a fresh skirmish fake. */
function setup(type: TeamType, owner = house('ai')) {
    const game = fakeGame([owner], { teamTypes: [type] });
    const team = createTeam(game, type, owner)!;
    return { game, team, owner };
}

/** Flag offsets of TeamClass, bit = offset - 0x74 (Team.flagMask). */
const BIT = (offset: number) => 1 << (offset - 0x74);

// ---------------------------------------------------------------------------------------------
// CreateTeam 0x6F09C0 and the constructor 0x6E8A90
// ---------------------------------------------------------------------------------------------

describe('createTeam: the owner (SPEC-TEAM-10)', () => {
    test('AC-1 a house passed by the caller is the owner', () => {
        const a = house('a', { countryId: 0 });
        const b = house('b', { countryId: 1 });
        const type = teamType([E1(1)], { houseName: 'Americans' });
        const game = fakeGame([a, b], { teamTypes: [type] });
        expect(createTeam(game, type, b)?.owner).toBe(b);
    });

    test('AC-2 no house passed: the first house of the HouseType that House= names', () => {
        const a = house('a', { countryId: 0 });
        const b = house('b', { countryId: 1 });
        const c = house('c', { countryId: 1 });
        const type = teamType([E1(1)], { houseName: 'Russians' });
        const game = fakeGame([a, b, c], { teamTypes: [type] });
        expect(createTeam(game, type)?.owner).toBe(b);
    });

    test('AC-3 House=<Player @ B> takes the house on start location 1', () => {
        const a = house('a', { countryId: 0, startLocation: 0 });
        const b = house('b', { countryId: 0, startLocation: 1 });
        const type = teamType([E1(1)], { houseName: '<Player @ B>' });
        const game = fakeGame([a, b], { teamTypes: [type] });
        expect(createTeam(game, type)?.owner).toBe(b);
    });

    test('AC-4 no owner resolves: no team', () => {
        const a = house('a', { countryId: 0 });
        for (const houseName of [null, '<none>', 'YuriCountry', 'NoSuchCountry']) {
            const type = teamType([E1(1)], { houseName });
            const game = fakeGame([a], { teamTypes: [type] });
            expect(createTeam(game, type)).toBeUndefined();
            expect(game.teams).toEqual([]);
            expect(type.liveInstances).toBe(0);
        }
    });
});

describe('createTeam: Max (SPEC-TEAM-11, SPEC-TEAM-46)', () => {
    test('AC-5 Max=1 in a campaign: the second team of the TeamType is refused, whatever its house', () => {
        const a = house('a');
        const b = house('b');
        const type = teamType([E1(1)], { max: 1 });
        const game = fakeGame([a, b], { isCampaign: true, teamTypes: [type] });
        expect(createTeam(game, type, a)).toBeInstanceOf(Team);
        expect(createTeam(game, type, b)).toBeUndefined();
        expect(game.teams.length).toBe(1);
    });

    test('AC-6 Max=1 outside a campaign: the count is per house', () => {
        const a = house('a');
        const b = house('b');
        const type = teamType([E1(1)], { max: 1 });
        const game = fakeGame([a, b], { isCampaign: false, teamTypes: [type] });
        expect(createTeam(game, type, a)).toBeInstanceOf(Team);
        expect(createTeam(game, type, b)).toBeInstanceOf(Team);
        expect(createTeam(game, type, a)).toBeUndefined();
        expect(game.teams.length).toBe(2);
    });

    test('AC-7 knowWhatImDoing ignores Max', () => {
        const a = house('a');
        const type = teamType([E1(1)], { max: 1 });
        const game = fakeGame([a], { isCampaign: true, teamTypes: [type] });
        expect(createTeam(game, type, a, true)).toBeInstanceOf(Team);
        expect(createTeam(game, type, a, true)).toBeInstanceOf(Team);
        expect(game.teams.length).toBe(2);
        const capped = teamType([E1(1)], { max: 0 });
        expect(createTeam(game, capped, a)).toBeUndefined();
        expect(createTeam(game, capped, a, true)).toBeInstanceOf(Team);
    });
});

describe('the team constructor 0x6E8A90 (SPEC-TEAM-12)', () => {
    test('AC-8 the state of a new team', () => {
        const owner = house('ai');
        const type = teamType([E1(2)]);
        const game = fakeGame([owner], { teamTypes: [type] });
        game.currentTick = 77;
        const team = createTeam(game, type, owner)!;
        expect({
            mask: team.flagMask(), counts: team.counts, total: team.total, cursor: team.cursor,
            created: team.creationTick, members: team.members.length, inList: game.teams.indexOf(team),
        }).toEqual({
            mask: BIT(0x7a) | BIT(0x7d) | BIT(0x80), counts: [0, 0, 0, 0, 0, 0], total: 0, cursor: -1,
            created: 77, members: 0, inList: 0,
        });
    });

    test('AC-9 the TeamType live instances rise by 1', () => {
        const owner = house('ai');
        const type = teamType([E1(2)]);
        const game = fakeGame([owner], { teamTypes: [type] });
        createTeam(game, type, owner);
        expect(type.liveInstances).toBe(1);
        createTeam(game, type, owner);
        expect(type.liveInstances).toBe(2);
    });

    test('AC-10 the zone is the tile of the TeamType waypoint', () => {
        const owner = house('ai');
        const type = teamType([E1(2)], { waypoint: 3 });
        const tile = { rx: 10, ry: 20 };
        const game = fakeGame([owner], { teamTypes: [type], waypoints: { 3: tile } });
        expect(createTeam(game, type, owner)!.zone).toBe(tile);
        const noWaypoint = teamType([E1(2)]);
        expect(createTeam(game, noWaypoint, owner)!.zone).toBeUndefined();
    });

    test('AC-11 the team holds the map tag that Tag= names', () => {
        const owner = house('ai');
        const type = teamType([E1(2)], { tagName: '01000002' });
        const game = fakeGame([owner], { teamTypes: [type] });
        expect(createTeam(game, type, owner)!.tag).toBe(TAGS[1]);
    });
});

// ---------------------------------------------------------------------------------------------
// AddMember 0x6EA500, the join test 0x6EA610, LiberateMember 0x6EA870
// ---------------------------------------------------------------------------------------------

describe('addMember (SPEC-TEAM-16, SPEC-TEAM-45)', () => {
    test('AC-12 the second member heads the member list', () => {
        const { team, owner } = setup(teamType([E1(3)]));
        const first = inf(owner);
        const second = inf(owner);
        expect(team.addMember(first)).toBe(true);
        expect(team.addMember(second)).toBe(true);
        expect(team.members).toEqual([second, first]);
        expect({ count: team.counts[0], total: team.total, team: second.team === team }).toEqual({ count: 2, total: 2, team: true });
    });

    test('AC-13 only the first member is initiated', () => {
        const { team, owner } = setup(teamType([E1(3)]));
        const first = inf(owner);
        const second = inf(owner);
        team.addMember(first);
        team.addMember(second);
        expect([first.teamInitiated, second.teamInitiated]).toEqual([true, false]);
    });

    test('AC-14 TeamType Group -1: the member takes the TaskForce Group', () => {
        const type = teamType([E1(3)]);
        type.taskForce!.group = 4;
        const { team, owner } = setup(type);
        const member = inf(owner);
        team.addMember(member);
        expect(member.teamGroup).toBe(4);
        expect(type.teamGroup()).toBe(4);
        type.group = 2;
        expect(type.teamGroup()).toBe(2);
    });

    test('AC-15 mark B takes AreTeamMembersRecruitable', () => {
        const { team, owner } = setup(teamType([E1(3)], { areTeamMembersRecruitable: false }));
        const member = inf(owner);
        team.addMember(member);
        expect(member.recruitableB).toBe(false);
    });

    test('AC-16 OnTransOnly=yes: the tag goes only to a type with Passengers above 0', () => {
        const owner = house('ai');
        const type = teamType([E1(1), MTNK(1)], { onTransOnly: true, tagName: '01000001' });
        const game = fakeGame([owner], { teamTypes: [type] });
        const team = createTeam(game, type, owner)!;
        const soldier = inf(owner);
        const transport = tank(owner, { passengers: 5 });
        team.addMember(soldier);
        team.addMember(transport);
        expect([soldier.tag, transport.tag]).toEqual([undefined, TAGS[0]]);
        // Control: without OnTransOnly every member gets the tag.
        const plain = createTeam(game, teamType([E1(1)], { tagName: '01000001' }), owner)!;
        const other = inf(owner);
        plain.addMember(other);
        expect(other.tag).toBe(TAGS[0]);
    });

    test('AC-17 a member of another team leaves it first', () => {
        const owner = house('ai');
        const low = teamType([E1(2)], { priority: 3 });
        const high = teamType([E1(2)], { priority: 5 });
        const game = fakeGame([owner], { teamTypes: [low, high] });
        const oldTeam = createTeam(game, low, owner)!;
        const newTeam = createTeam(game, high, owner)!;
        const member = inf(owner);
        oldTeam.addMember(member);
        expect(newTeam.addMember(member)).toBe(true);
        expect({ count: oldTeam.counts[0], total: oldTeam.total, list: oldTeam.members.length, team: member.team === newTeam })
            .toEqual({ count: 0, total: 0, list: 0, team: true });
    });
});

describe('the join test 0x6EA610 (SPEC-TEAM-15)', () => {
    test('AC-18 a current team of equal or higher Priority keeps the object', () => {
        const owner = house('ai');
        const mid = teamType([E1(2)], { priority: 5 });
        const same = teamType([E1(2)], { priority: 5 });
        const lower = teamType([E1(2)], { priority: 4 });
        const higher = teamType([E1(2)], { priority: 6 });
        const game = fakeGame([owner], { teamTypes: [mid, same, lower, higher] });
        const current = createTeam(game, mid, owner)!;
        const member = inf(owner);
        current.addMember(member);
        expect(createTeam(game, same, owner)!.addMember(member)).toBe(false);
        expect(createTeam(game, lower, owner)!.addMember(member)).toBe(false);
        expect(member.team).toBe(current);
        expect(createTeam(game, higher, owner)!.addMember(member)).toBe(true);
    });

    test('AC-19 an object of another house is refused', () => {
        const { team } = setup(teamType([E1(2)]));
        const stranger = inf(house('other'));
        expect(team.addMember(stranger)).toBe(false);
        expect(team.total).toBe(0);
    });

    test('AC-20 a full entry refuses the object', () => {
        const { team, owner } = setup(teamType([E1(1)]));
        team.addMember(inf(owner));
        const extra = inf(owner);
        expect(team.canJoin(extra)).toBe(false);
        expect(team.addMember(extra)).toBe(false);
        expect(team.counts[0]).toBe(1);
    });

    test('AC-21 mark A off and Autocreate=no: refused; Autocreate=yes: accepted', () => {
        const no = setup(teamType([E1(2)], { autocreate: false }));
        const a = inf(no.owner);
        a.recruitableA = false;
        expect(no.team.addMember(a)).toBe(false);
        const yes = setup(teamType([E1(2)], { autocreate: true }));
        const b = inf(yes.owner);
        b.recruitableA = false;
        expect(yes.team.addMember(b)).toBe(true);
    });

    test('AC-22 mark B off and Autocreate=yes: a vehicle is refused', () => {
        const { team, owner } = setup(teamType([MTNK(2)], { autocreate: true }));
        const vehicle = tank(owner);
        vehicle.recruitableB = false;
        expect(team.addMember(vehicle)).toBe(false);
        // Control: Autocreate=no takes it.
        const other = setup(teamType([MTNK(2)], { autocreate: false }));
        const second = tank(other.owner);
        second.recruitableB = false;
        expect(other.team.addMember(second)).toBe(true);
    });

    test('AC-23 mark B off and Autocreate=yes: an aircraft is accepted', () => {
        const { team, owner } = setup(teamType([ORCA(2)], { autocreate: true }));
        const aircraft = jet(owner);
        aircraft.recruitableB = false;
        expect(team.addMember(aircraft)).toBe(true);
    });

    test('a dead, a hit-point-less and a limbo object are refused; a type outside the TaskForce too', () => {
        const { team, owner } = setup(teamType([E1(5)]));
        const dead = inf(owner);
        dead.isDestroyed = true;
        const hurt = inf(owner);
        hurt.hitPoints = 0;
        const limbo = inf(owner);
        limbo.limboData = {};
        const vehicle = tank(owner);
        expect([dead, hurt, limbo, vehicle].map((o) => team.canJoin(o))).toEqual([false, false, false, false]);
        const member = inf(owner);
        team.addMember(member);
        expect(team.canJoin(member)).toBe(false);
    });
});

describe('liberateMember (SPEC-TEAM-21)', () => {
    test('AC-24 the only initiated member leaves: the new head gets the mark', () => {
        const owner = house('ai');
        const type = teamType([E1(3)], { waypoint: 0 });
        const game = fakeGame([owner], { teamTypes: [type], waypoints: { 0: { rx: 1, ry: 1 } } });
        const team = createTeam(game, type, owner)!;
        const first = inf(owner);
        const second = inf(owner);
        const third = inf(owner);
        team.addMember(first);
        team.addMember(second);
        team.addMember(third);
        team.liberateMember(first);
        expect({ list: team.members, head: third.teamInitiated, other: second.teamInitiated, zone: team.zone, count: team.counts[0], total: team.total, team: first.team })
            .toEqual({ list: [third, second], head: true, other: false, zone: undefined, count: 2, total: 2, team: undefined });
        expect(team.flagMask() & (BIT(0x7d) | BIT(0x7e))).toBe(BIT(0x7d) | BIT(0x7e));
    });

    test('AC-25 a member of a computer house loses the team tag', () => {
        const owner = house('ai', { isAi: true });
        const type = teamType([E1(2)], { tagName: '01000001' });
        const game = fakeGame([owner], { teamTypes: [type] });
        const team = createTeam(game, type, owner)!;
        const member = inf(owner);
        team.addMember(member);
        team.liberateMember(member);
        expect(member.tag).toBeUndefined();
    });

    test('AC-26 a member of a human house keeps the team tag', () => {
        const owner = house('human', { isAi: false });
        const type = teamType([E1(2)], { tagName: '01000001' });
        const game = fakeGame([owner], { teamTypes: [type] });
        const team = createTeam(game, type, owner)!;
        const member = inf(owner);
        team.addMember(member);
        team.liberateMember(member);
        expect(member.tag).toBe(TAGS[0]);
        expect(member.team).toBeUndefined();
    });

    test('isHumanControlled: the human flag, and PlayerControl in a campaign only (0x50B730)', () => {
        const human = house('h', { isAi: false });
        const controlled = house('c', { isAi: true, isInPlayerControl: true });
        const computer = house('ai', { isAi: true });
        expect([human, controlled, computer].map((h) => isHumanControlled(h, false))).toEqual([true, false, false]);
        expect([human, controlled, computer].map((h) => isHumanControlled(h, true))).toEqual([true, true, false]);
    });

    test('isHumanControlled: a neutral house with isAi false is not human (+0x1EC is 0, c:207841)', () => {
        // The skirmish @@NEUTRAL@@ house has isAi false; retail sets +0x1EC only for session
        // players (c:537823) and the campaign player house (c:539893).
        const neutral = house('n', { isAi: false, isNeutral: true });
        expect(isHumanControlled(neutral, false)).toBe(false);
        expect(isHumanControlled(neutral, true)).toBe(false);
    });
});

// ---------------------------------------------------------------------------------------------
// The count 0x6EA3E0 and TeamClass::Update 0x6E9140
// ---------------------------------------------------------------------------------------------

/** A team of `type` with `n` infantry members; the count has run. */
function teamWith(type: TeamType, n: number, owner = house('ai')) {
    const s = setup(type, owner);
    for (let i = 0; i < n; i++) {
        s.team.addMember(inf(s.owner));
    }
    s.team.countStrength();
    return s;
}

describe('the count 0x6EA3E0 (SPEC-TEAM-17)', () => {
    test('AC-27 Reinforce=yes, sum 9: under strength at 3 members', () => {
        const { team } = teamWith(teamType([E1(9)], { reinforce: true }), 3);
        expect(team.isUnderStrength).toBe(true);
    });

    test('AC-28 Reinforce=yes, sum 9: not under strength at 4 members', () => {
        const { team } = teamWith(teamType([E1(9)], { reinforce: true }), 4);
        expect(team.isUnderStrength).toBe(false);
        expect(team.isFullStrength).toBe(false);
    });

    test('Reinforce=yes, sum 2: under strength below the sum', () => {
        expect(teamWith(teamType([E1(2)], { reinforce: true }), 1).team.isUnderStrength).toBe(true);
        expect(teamWith(teamType([E1(2)], { reinforce: true }), 2).team.isUnderStrength).toBe(false);
    });

    test('AC-29 Reinforce=no: not under strength after the team was once full', () => {
        const { team } = teamWith(teamType([E1(2)], { reinforce: false }), 1);
        expect(team.isUnderStrength).toBe(true);
        team.addMember(inf(team.owner as FakeHouse));
        team.countStrength();
        expect({ full: team.isFullStrength, hasBeen: team.isHasBeen, under: team.isUnderStrength }).toEqual({ full: true, hasBeen: true, under: false });
        team.liberateMember(team.members[0]);
        team.countStrength();
        expect({ full: team.isFullStrength, under: team.isUnderStrength }).toEqual({ full: false, under: false });
    });

    test('AC-30 total 0 with IsHasBeen on destroys the team', () => {
        const { team, game } = teamWith(teamType([E1(1)]), 1);
        expect(team.isHasBeen).toBe(true);
        team.liberateMember(team.members[0]);
        expect(team.countStrength()).toBe(false);
        expect({ destroyed: team.isDestroyed, inList: game.teams.includes(team) }).toEqual({ destroyed: true, inList: false });
    });

    test('total 0 before the team was full: kept, under strength', () => {
        const { team, game } = teamWith(teamType([E1(2)]), 0);
        expect(team.countStrength()).toBe(true);
        expect({ inList: game.teams.includes(team), under: team.isUnderStrength }).toEqual({ inList: true, under: true });
    });
});

describe('TeamClass::Update 0x6E9140: start and stop (SPEC-TEAM-18, -19)', () => {
    test('AC-31 a full team that does not run starts', () => {
        const { team } = teamWith(teamType([E1(2)]), 2);
        team.cursor = 4;
        team.stepCompleted = false;
        team.update();
        expect({ running: team.isRunning, hasBeen: team.isHasBeen, under: team.isUnderStrength, cursor: team.cursor, step: team.stepCompleted })
            .toEqual({ running: true, hasBeen: true, under: false, cursor: -1, step: true });
    });

    test('AC-32 a running team under strength stops with the cursor at -1', () => {
        const { team } = teamWith(teamType([E1(6)], { reinforce: true }), 6);
        team.update();
        expect(team.isRunning).toBe(true);
        team.cursor = 2;
        for (let i = 0; i < 4; i++) {
            team.liberateMember(team.members[0]);
        }
        team.update();
        expect({ running: team.isRunning, cursor: team.cursor, under: team.isUnderStrength }).toEqual({ running: false, cursor: -1, under: true });
    });
});

describe('recruit 0x6EAA90 (SPEC-TEAM-14, SPEC-TEAM-49)', () => {
    /** A team of `type` with waypoint 0 at cell (10,10): origin (2688, 2688) in leptons. */
    function recruiting(type: TeamType, owner = house('ai')) {
        type.waypoint = 0;
        const game = fakeGame([owner], { teamTypes: [type], waypoints: { 0: { rx: 10, ry: 10 } } });
        const team = createTeam(game, type, owner)!;
        return { game, team, owner };
    }

    test('AC-33 the candidate with the least squared distance to the waypoint', () => {
        const { team, owner } = recruiting(teamType([E1(1)]));
        const far = inf(owner, { x: 2688 + 300, y: 2688 });
        const near = inf(owner, { x: 2688, y: 2688 - 200 });
        const farther = inf(owner, { x: 2688 - 400, y: 2688 });
        team.update();
        expect(team.members).toEqual([near]);
        expect([far.team, farther.team]).toEqual([undefined, undefined]);
    });

    test('AC-34 Recruiter=yes: a same-group candidate at d+12799 beats another-group candidate at d', () => {
        const { team, owner } = recruiting(teamType([E1(1)], { recruiter: true, group: 1 }));
        // d = 1 for the other-group one (+12800 = 12801), 80^2 + 80^2 = 12800 for the same-group one.
        const other = inf(owner, { x: 2688 + 1, y: 2688, group: 2 });
        const same = inf(owner, { x: 2688 + 80, y: 2688 + 80, group: 1 });
        team.update();
        expect(team.members).toEqual([same]);
        expect(other.team).toBeUndefined();
    });

    test('Recruiter=no: a candidate of another group is not considered; a tie keeps the first of the pool', () => {
        const strict = recruiting(teamType([E1(1)], { recruiter: false, group: 1 }));
        inf(strict.owner, { x: 2688, y: 2688, group: 2 });
        strict.team.update();
        expect(strict.team.members).toEqual([]);
        const tie = recruiting(teamType([E1(1)], { group: -2 }));
        const first = inf(tie.owner, { x: 2688 + 10, y: 2688 });
        inf(tie.owner, { x: 2688 - 10, y: 2688 });
        tie.team.update();
        expect(tie.team.members).toEqual([first]);
    });

    test('AC-35 at most one object per entry per update', () => {
        const { team, owner } = recruiting(teamType([E1(3), MTNK(2)]));
        for (let i = 0; i < 3; i++) inf(owner, { x: 2688 + i, y: 2688 });
        tank(owner);
        tank(owner);
        team.update();
        expect([...team.counts.slice(0, 2), team.total]).toEqual([1, 1, 2]);
        team.update();
        expect([...team.counts.slice(0, 2), team.total]).toEqual([2, 2, 4]);
    });

    test('AC-36 Reinforce=no: a running team does not recruit', () => {
        const { team, owner } = recruiting(teamType([E1(2)], { reinforce: false }));
        inf(owner);
        inf(owner);
        team.update();
        team.update();
        team.update();
        expect({ running: team.isRunning, total: team.total }).toEqual({ running: true, total: 2 });
        team.liberateMember(team.members[0]);
        inf(owner);
        team.update();
        expect({ running: team.isRunning, total: team.total }).toEqual({ running: true, total: 1 });
    });

    test('AC-37 a human owner and IsHasBeen on: no recruit; a computer owner recruits', () => {
        const run = (owner: FakeHouse) => {
            const { team } = recruiting(teamType([E1(3)], { reinforce: true }), owner);
            for (let i = 0; i < 3; i++) inf(owner);
            for (let i = 0; i < 4; i++) team.update();
            expect({ running: team.isRunning, total: team.total }).toEqual({ running: true, total: 3 });
            team.liberateMember(team.members[0]);
            inf(owner);
            team.update();
            return { running: team.isRunning, hasBeen: team.isHasBeen, total: team.total };
        };
        expect(run(house('human', { isAi: false }))).toEqual({ running: true, hasBeen: true, total: 2 });
        expect(run(house('ai', { isAi: true }))).toEqual({ running: true, hasBeen: true, total: 3 });
    });

    test('a vehicle candidate is checked for owner and type before the join test; its passengers are offered to the team', () => {
        const { team, owner } = recruiting(teamType([MTNK(1), E1(2)]));
        const transport = tank(owner, { passengers: 5 });
        const rider = inf(owner);
        rider.limboData = {}; // a passenger is in limbo: the join test refuses it (0x6EA610)
        (transport as any).transportTrait = { units: [rider] };
        team.update();
        expect(team.members[team.members.length - 1]).toBe(transport);
        expect(rider.team).toBeUndefined();
    });
});

describe('TeamClass::Update 0x6E9140: dissolve (SPEC-TEAM-20)', () => {
    function empty(isCampaign: boolean) {
        const owner = house('ai');
        const type = teamType([E1(2)]);
        const game = fakeGame([owner], { isCampaign, teamTypes: [type] });
        game.currentTick = 100;
        const team = createTeam(game, type, owner)!;
        return { game, team };
    }

    test('AC-38 outside a campaign an empty never-full team is destroyed at age delay + 1', () => {
        const { game, team } = empty(false);
        game.currentTick = 100 + 5001;
        team.update();
        expect({ destroyed: team.isDestroyed, inList: game.teams.includes(team) }).toEqual({ destroyed: true, inList: false });
    });

    test('AC-39 outside a campaign the team is kept at age delay', () => {
        const { game, team } = empty(false);
        game.currentTick = 100 + 5000;
        team.update();
        expect({ destroyed: team.isDestroyed, inList: game.teams.includes(team) }).toEqual({ destroyed: false, inList: true });
    });

    test('AC-40 in a campaign an empty never-full team is kept', () => {
        const { game, team } = empty(true);
        game.currentTick = 100 + 50000;
        team.update();
        expect({ destroyed: team.isDestroyed, inList: game.teams.includes(team) }).toEqual({ destroyed: false, inList: true });
    });
});

describe('the destructor 0x6E8DE0 (SPEC-TEAM-48)', () => {
    test('AC-41 every former member has no team', () => {
        const { team, owner } = setup(teamType([E1(3)], { tagName: '01000001' }));
        const a = inf(owner);
        const b = inf(owner);
        team.addMember(a);
        team.addMember(b);
        team.destroy();
        expect([a.team, b.team, team.members.length, team.total]).toEqual([undefined, undefined, 0, 0]);
        expect(team.tag).toBeUndefined();
    });

    test('AC-42 the TeamType live instances drop by 1', () => {
        const { team, game } = setup(teamType([E1(3)]));
        const type = team.type;
        createTeam(game, type, team.owner);
        expect(type.liveInstances).toBe(2);
        team.destroy();
        expect(type.liveInstances).toBe(1);
    });

    test('AC-43 the other teams keep their order', () => {
        const owner = house('ai');
        const type = teamType([E1(3)]);
        const game = fakeGame([owner], { teamTypes: [type] });
        const [t1, t2, t3, t4] = [0, 1, 2, 3].map(() => createTeam(game, type, owner)!);
        t2.destroy();
        expect(game.teams).toEqual([t1, t3, t4]);
    });
});

describe('updateTeams and pushTeamsHash (SPEC-TEAM-44, SPEC-TEAM-50)', () => {
    test('updateTeams walks a copy: a team created in the loop is not updated this frame', () => {
        const owner = house('ai');
        const type = teamType([E1(3)]);
        const game = fakeGame([owner], { teamTypes: [type] });
        const first = createTeam(game, type, owner)!;
        let late: Team | undefined;
        const seen: Team[] = [];
        first.update = () => {
            seen.push(first);
            if (!late) {
                const created = createTeam(game, type, owner)!;
                created.update = () => void seen.push(created);
                late = created;
            }
        };
        updateTeams(game);
        expect(seen).toEqual([first]);
        updateTeams(game);
        expect(seen).toEqual([first, first, late!]);
    });

    test('AC-44 the hash changes when a member joins', () => {
        const { game, team, owner } = setup(teamType([E1(3)]));
        const before: number[] = [];
        pushTeamsHash(before, game);
        team.addMember(inf(owner));
        const after: number[] = [];
        pushTeamsHash(after, game);
        expect(before.length).toBeGreaterThan(0);
        expect(after).not.toEqual(before);
    });

    test('AC-45 no team: the hash writes nothing', () => {
        const game = fakeGame([house('ai')]);
        const out: number[] = [];
        pushTeamsHash(out, game);
        expect(out).toEqual([]);
    });
});

describe('Techno team fields', () => {
    test('AC-49 a new Techno starts with group -1 and marks A and B on', () => {
        const techno = new Techno(ObjectType.Vehicle as any, 'MTNK', { cost: 700, defaultToGuardArea: false } as any, {} as any);
        expect({ group: techno.teamGroup, a: techno.recruitableA, b: techno.recruitableB, initiated: techno.teamInitiated, team: techno.team })
            .toEqual({ group: -1, a: true, b: true, initiated: false, team: undefined });
    });
});

// ---------------------------------------------------------------------------------------------
// The real game (AC-50, AC-51)
// ---------------------------------------------------------------------------------------------

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TeamObject] gameres-export not found; AC-50 and AC-51 skipped. Searched: ${gameRes.searched.join(', ')}`);
}

describe.skipIf(!gameRes.dir)('team-object in a real game (xeb5 skirmish)', () => {
    async function xeb5Game(): Promise<any> {
        const { Engine } = await import('@/engine/Engine');
        const { Rules } = await import('@/game/rules/Rules');
        const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
        const { AiDifficulty } = await import('@/game/gameopts/GameOpts');
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const mapFile = loadMapFile(engine, 'xeb5.map');
        const countries = new Rules(Engine.rules!).getMultiplayerCountries().map((country: any) => country.name);
        return createHeadlessGame({
            mapFile,
            gameOpts: {
                gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
                buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
                multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
                mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
                humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
                aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
            } as any,
            gameId: 'team-object', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
        });
    }

    /** A spawned E1 of `owner`, and a team whose TaskForce takes it. */
    function memberAndTeam(game: any) {
        const owner = game.getCombatants().find((p: any) => p.isAi);
        const rules = game.rules.getObject('E1', ObjectType.Infantry);
        const soldier = game.createUnitForPlayer(rules, owner);
        const tile = owner.startLocation !== undefined
            ? game.map.tiles.getByMapCoords(game.map.startingLocations[owner.startLocation].x + 3, game.map.startingLocations[owner.startLocation].y + 3)
            : undefined;
        game.spawnObject(soldier, tile);
        const team = createTeam(game, teamType([E1(2)]), owner)!;
        return { soldier, team };
    }

    test('AC-50 Game.destroyObject drops the member from its team', async () => {
        const game = await xeb5Game();
        const { soldier, team } = memberAndTeam(game);
        expect(team.addMember(soldier)).toBe(true);
        expect(soldier.team).toBe(team);
        game.destroyObject(soldier, undefined, true);
        expect({ members: team.members.length, total: team.total, count: team.counts[0], team: soldier.team })
            .toEqual({ members: 0, total: 0, count: 0, team: undefined });
    }, TIMEOUT_MS);

    test('AC-51 Game.update updates the teams after triggers.update', async () => {
        const game = await xeb5Game();
        game.start();
        const { team } = memberAndTeam(game);
        const order: string[] = [];
        const triggersUpdate = game.triggers.update.bind(game.triggers);
        game.triggers.update = (g: any) => {
            order.push('triggers');
            triggersUpdate(g);
        };
        const teamUpdate = team.update.bind(team);
        team.update = () => {
            order.push('team');
            teamUpdate();
        };
        game.update();
        expect(order).toEqual(['triggers', 'team']);
        expect(game.teams).toEqual([team]);
    }, TIMEOUT_MS);
});
