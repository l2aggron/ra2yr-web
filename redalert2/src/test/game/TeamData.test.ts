// team-data (yr-port 1.6a): the three lists [TeamTypes], [ScriptTypes] and [TaskForces], read from
// aimd.ini (IsGlobal = 1) and then from the map (IsGlobal = 0) in the order of the retail map loader
// 0x686B20 (c:537384-537389). Spec: kflow/specs/teams-scripts.md SPEC-TEAM-1..9, -39..-43.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { IniSection, iniReadBool, iniReadInt } from '@/data/IniSection';
import { ObjectType } from '@/engine/type/ObjectType';
import { TeamData } from '@/game/team/TeamData';
import { waypointIndex } from '@/game/team/TeamTypes';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

/** The three type tables a TaskForce entry is looked up in, with only the names that matter. */
const RULES = {
    infantryRules: new Map<string, any>([['E1', {}], ['E2', {}]]),
    vehicleRules: new Map<string, any>([['HTNK', {}], ['MTNK', {}]]),
    aircraftRules: new Map<string, any>([['ZEP', {}]]),
};

function ini(text: string): IniFile {
    return new IniFile(text);
}

const EMPTY = ini('');

describe('team-data: list reads and cross-file links', () => {
    test('AC-1 a map TeamType resolves a Script that only aimd.ini lists to that aimd ScriptType', () => {
        const ai = ini(`
[ScriptTypes]
0=AIScript
[AIScript]
0=3,1
1=6,1
[TaskForces]
0=TF1
[TF1]
0=1,E1
`);
        const map = ini(`
[TeamTypes]
0=MapTeam
[MapTeam]
Script=AIScript
TaskForce=TF1
`);
        const data = TeamData.read(ai, map, RULES);
        const team = data.teamTypes.find((t) => t.id === 'MapTeam')!;
        const script = data.scriptTypes.find((s) => s.id === 'AIScript')!;
        expect(team.script).toBe(script);
        expect(script.lines).toEqual([{ action: 3, argument: 1 }, { action: 6, argument: 1 }]);
        expect(data.scriptTypes.filter((s) => s.id.toLowerCase() === 'aiscript').length).toBe(1);
    });

    test('AC-2 a map TeamType id in other letter case re-reads the aimd.ini object', () => {
        const { data } = sharedTeam();
        expect(data.teamTypes.length).toBe(1);
        expect(data.teamTypes[0].id).toBe('TeamA');
    });

    test('AC-3 a key the map section lacks keeps the aimd.ini value', () => {
        const { data } = sharedTeam();
        const team = data.teamTypes[0];
        expect(team.priority).toBe(12); // aimd only
        expect(team.max).toBe(4); // map overrides
    });

    test('AC-4 an object listed only in aimd.ini is global', () => {
        const ai = ini(`
[TeamTypes]
0=AITeam
[AITeam]
Script=S1
TaskForce=TF1
[ScriptTypes]
0=S1
[S1]
0=3,0
[TaskForces]
0=TF1
[TF1]
0=1,E1
`);
        const data = TeamData.read(ai, EMPTY, RULES);
        expect(data.teamTypes[0].isGlobal).toBe(true);
        expect(data.scriptTypes[0].isGlobal).toBe(true);
        expect(data.taskForces[0].isGlobal).toBe(true);
    });

    test('AC-5 an object that the map lists again is not global', () => {
        const ai = ini(`
[TeamTypes]
0=T1
[T1]
Script=S1
TaskForce=TF1
[ScriptTypes]
0=S1
[S1]
0=3,0
[TaskForces]
0=TF1
[TF1]
0=1,E1
`);
        const map = ini(`
[TeamTypes]
0=t1
[ScriptTypes]
0=s1
[TaskForces]
0=tf1
`);
        const data = TeamData.read(ai, map, RULES);
        expect(data.teamTypes[0].isGlobal).toBe(false);
        expect(data.scriptTypes[0].isGlobal).toBe(false);
        expect(data.taskForces[0].isGlobal).toBe(false);
    });
});

/** aimd lists TeamA with Priority 12 and Max 2; the map lists TEAMA and sets Max 4 in [TeamA]. */
function sharedTeam() {
    const ai = ini(`
[TeamTypes]
0=TeamA
[TeamA]
Priority=12
Max=2
Script=S1
TaskForce=TF1
[ScriptTypes]
0=S1
[S1]
0=3,0
[TaskForces]
0=TF1
[TF1]
0=1,E1
`);
    const map = ini(`
[TeamTypes]
0=TEAMA
[TeamA]
Max=4
`);
    return { data: TeamData.read(ai, map, RULES) };
}

describe('team-data: TeamType keys', () => {
    test('AC-6 a section with only Script and TaskForce holds the SPEC-TEAM-3 defaults', () => {
        const map = ini(`
[TeamTypes]
0=T
[T]
Script=S
TaskForce=F
[ScriptTypes]
0=S
[S]
0=3,0
[TaskForces]
0=F
[F]
0=1,E1
`);
        const team = TeamData.read(EMPTY, map, RULES).teamTypes[0];
        expect(team.name).toBe('T');
        expect(team.priority).toBe(7);
        expect(team.max).toBe(-1);
        expect(team.veteranLevel).toBe(1);
        expect(team.group).toBe(-1);
        expect(team.waypoint).toBe(-1);
        expect(team.transportWaypoint).toBe(-1);
        expect(team.mindControlDecision).toBe(0);
        expect(team.techLevel).toBe(0);
        expect(team.houseName).toBeNull();
        expect(team.tagName).toBeNull();
        expect(team.areTeamMembersRecruitable).toBe(true);
        for (const key of [
            'loadable', 'full', 'annoyance', 'guardSlower', 'recruiter', 'autocreate', 'prebuild', 'reinforce',
            'whiner', 'aggressive', 'looseRecruit', 'suicide', 'droppod', 'useTransportOrigin', 'onTransOnly',
            'avoidThreats', 'ionImmune', 'transportsReturnOnUnload', 'isBaseDefense', 'onlyTargetHouseEnemy',
        ] as const) {
            expect([key, team[key]]).toEqual([key, false]);
        }
    });

    test('AC-7 all 34 keys round-trip, the booleans alternating yes and no', () => {
        const map = ini(`
[TeamTypes]
0=T
[T]
Name=Full Team
House=Russians
VeteranLevel=3
MindControlDecision=2
Loadable=yes
Full=no
Annoyance=yes
GuardSlower=no
Autocreate=yes
Prebuild=no
Reinforce=yes
Droppod=no
UseTransportOrigin=yes
Recruiter=no
Whiner=yes
Suicide=no
LooseRecruit=yes
Aggressive=no
OnTransOnly=yes
Priority=40
Max=5
TechLevel=8
Tag=01000042
Group=3
AvoidThreats=no
IonImmune=yes
IsBaseDefense=no
OnlyTargetHouseEnemy=yes
TransportsReturnOnUnload=no
AreTeamMembersRecruitable=no
Waypoint=C
TransportWaypoint=AB
Script=S
TaskForce=F
[ScriptTypes]
0=S
[S]
0=3,0
[TaskForces]
0=F
[F]
0=1,E1
`);
        const data = TeamData.read(EMPTY, map, RULES);
        const team = data.teamTypes[0];
        expect(team.name).toBe('Full Team');
        expect(team.houseName).toBe('Russians');
        expect(team.veteranLevel).toBe(3);
        expect(team.mindControlDecision).toBe(2);
        // Alternating values in the ini order, so two cross-wired neighbours cannot both stay green.
        const booleans = {
            loadable: true, full: false, annoyance: true, guardSlower: false, autocreate: true, prebuild: false,
            reinforce: true, droppod: false, useTransportOrigin: true, recruiter: false, whiner: true,
            suicide: false, looseRecruit: true, aggressive: false, onTransOnly: true, avoidThreats: false,
            ionImmune: true, isBaseDefense: false, onlyTargetHouseEnemy: true, transportsReturnOnUnload: false,
        } as const;
        for (const [key, value] of Object.entries(booleans) as [keyof typeof booleans, boolean][]) {
            expect([key, team[key]]).toEqual([key, value]);
        }
        expect(team.priority).toBe(40);
        expect(team.max).toBe(5);
        expect(team.techLevel).toBe(8);
        expect(team.tagName).toBe('01000042');
        expect(team.group).toBe(3);
        expect(team.areTeamMembersRecruitable).toBe(false);
        expect(team.waypoint).toBe(2);
        expect(team.transportWaypoint).toBe(27);
        expect(team.script).toBe(data.scriptTypes[0]);
        expect(team.taskForce).toBe(data.taskForces[0]);
    });

    test('AC-8 the waypoint decoder maps A, Z, AA, AZ, BA, 1 to 0, 25, 26, 51, 52, -1', () => {
        expect(['A', 'Z', 'AA', 'AZ', 'BA', '1'].map(waypointIndex)).toEqual([0, 25, 26, 51, 52, -1]);
        expect(['a', 'ba', 'B7', ''].map(waypointIndex)).toEqual([0, 52, 1, -1]);
    });
});

describe('team-data: TaskForce and ScriptType sections', () => {
    test('AC-9 an entry whose type is no infantry, vehicle or aircraft gives its place to the next entry', () => {
        const map = ini(`
[TaskForces]
0=F
[F]
0=2,E1
1=3,NOSUCH
2=1,HTNK
3=4,ZEP
`);
        const force = TeamData.read(EMPTY, map, RULES).taskForces[0];
        expect(force.entries.map((e) => [e.count, e.typeName, e.type])).toEqual([
            [2, 'E1', ObjectType.Infantry],
            [1, 'HTNK', ObjectType.Vehicle],
            [4, 'ZEP', ObjectType.Aircraft],
        ]);
    });

    test('AC-10 the TaskForce reader ignores key 6', () => {
        const map = ini(`
[TaskForces]
0=F
[F]
0=1,E1
5=1,E2
6=1,MTNK
Group=4
`);
        const force = TeamData.read(EMPTY, map, RULES).taskForces[0];
        expect(force.entries.map((e) => e.typeName)).toEqual(['E1', 'E2']);
        expect(force.group).toBe(4);
    });

    test('AC-11 a script with keys 0, 1, 2 and 4 holds 4 lines, key 4 at index 3', () => {
        const map = ini(`
[ScriptTypes]
0=S
[S]
0=3,0
1=5,2
2=6,1
4=49,0
`);
        const script = TeamData.read(EMPTY, map, RULES).scriptTypes[0];
        expect(script.lines.length).toBe(4);
        expect(script.lines[3]).toEqual({ action: 49, argument: 0 });
    });

    test('AC-12 the ScriptType reader ignores key 50', () => {
        const lines = Array.from({ length: 51 }, (_, i) => `${i}=11,${i}`).join('\n');
        const map = ini(`[ScriptTypes]\n0=S\n[S]\n${lines}\n`);
        const script = TeamData.read(EMPTY, map, RULES).scriptTypes[0];
        expect(script.lines.length).toBe(50);
        expect(script.lines[49]).toEqual({ action: 11, argument: 49 });
    });

    test('AC-13 a map re-read of an aimd.ini ScriptType holds the map lines only', () => {
        const ai = ini(`
[ScriptTypes]
0=S
[S]
0=3,0
1=5,2
2=6,1
`);
        const map = ini(`
[ScriptTypes]
0=S
[S]
0=49,0
`);
        const script = TeamData.read(ai, map, RULES).scriptTypes[0];
        expect(script.lines).toEqual([{ action: 49, argument: 0 }]);
    });

    test('AC-14 a map re-read of an aimd.ini TaskForce holds the map entries only, Group kept', () => {
        const ai = ini(`
[TaskForces]
0=F
[F]
0=2,E1
1=1,HTNK
Group=6
`);
        const map = ini(`
[TaskForces]
0=F
[F]
0=5,ZEP
`);
        const force = TeamData.read(ai, map, RULES).taskForces[0];
        expect(force.entries.map((e) => [e.count, e.typeName])).toEqual([[5, 'ZEP']]);
        expect(force.group).toBe(6);
    });
});

describe('team-data: array order and fallbacks', () => {
    test('AC-15 a script a map TeamType names precedes an aimd.ini script no TeamType names', () => {
        const ai = ini(`
[ScriptTypes]
0=Unnamed
1=Named
[Unnamed]
0=3,0
[Named]
0=5,1
[TaskForces]
0=F
[F]
0=1,E1
`);
        const map = ini(`
[TeamTypes]
0=T
[T]
Script=Named
TaskForce=F
`);
        const data = TeamData.read(ai, map, RULES);
        expect(data.scriptTypes.map((s) => s.id)).toEqual(['Named', 'Unnamed']);
    });

    test('AC-16 TaskForce=<none> takes the first TaskForce of the array at that moment', () => {
        // T1 names F2 first, so F2 is the first TaskForce when T2 is read; F1 comes later in the list.
        const map = ini(`
[TeamTypes]
0=T1
1=T2
[T1]
Script=S
TaskForce=F2
[T2]
Script=S
TaskForce=<none>
[ScriptTypes]
0=S
[S]
0=3,0
[TaskForces]
0=F1
1=F2
[F1]
0=1,E1
[F2]
0=1,E2
`);
        const data = TeamData.read(EMPTY, map, RULES);
        const t2 = data.teamTypes.find((t) => t.id === 'T2')!;
        expect(data.taskForces.map((f) => f.id)).toEqual(['F2', 'F1']);
        expect(t2.taskForce?.id).toBe('F2');
    });

    test('AC-17 with an empty TaskForce array a Script=<none> TeamType keeps no script', () => {
        const map = ini(`
[ScriptTypes]
0=S
[S]
0=3,0
[TeamTypes]
0=T0
1=T
[T0]
Script=S
TaskForce=<none>
[T]
Script=<none>
TaskForce=<none>
[TaskForces]
0=F
[F]
0=1,E1
`);
        const data = TeamData.read(EMPTY, map, RULES);
        // T0 put S into the script array before T is read, so only the TaskForce failure leaves T scriptless.
        // [TaskForces] is read after [TeamTypes]: F exists by the end, so a fallback deferred past the
        // list reads would hand T both F and S.
        expect(data.scriptTypes.map((s) => s.id)).toEqual(['S']);
        expect(data.taskForces.map((f) => f.id)).toEqual(['F']);
        const team = data.teamTypes.find((t) => t.id === 'T')!;
        expect(team.taskForce).toBeNull();
        expect(team.script).toBeNull();
    });

    test('AC-17b with an empty ScriptType array a Script=<none> TeamType keeps no script (SPEC-TEAM-43)', () => {
        // T0 names F, so F is in the TaskForce array when T is read; S is listed only in [ScriptTypes],
        // which is read after [TeamTypes].
        const map = ini(`
[TeamTypes]
0=T0
1=T
[T0]
TaskForce=F
[T]
Script=<none>
TaskForce=F
[ScriptTypes]
0=S
[S]
0=3,0
[TaskForces]
0=F
[F]
0=1,E1
`);
        const data = TeamData.read(EMPTY, map, RULES);
        expect(data.scriptTypes.map((s) => s.id)).toEqual(['S']);
        const team = data.teamTypes.find((t) => t.id === 'T')!;
        expect(team.taskForce?.id).toBe('F');
        expect(team.script).toBeNull();
    });

    test('AC-18 a listed TeamType with no section keeps its earlier values', () => {
        const ai = ini(`
[TeamTypes]
0=T
[T]
Priority=20
Waypoint=B
Script=S
TaskForce=F
[ScriptTypes]
0=S
[S]
0=3,0
[TaskForces]
0=F
[F]
0=1,E1
`);
        const map = ini(`
[TeamTypes]
0=T
`);
        const team = TeamData.read(ai, map, RULES).teamTypes[0];
        expect(team.priority).toBe(20);
        expect(team.waypoint).toBe(1);
        expect(team.script?.id).toBe('S');
        expect(team.isGlobal).toBe(false);
    });
});

describe('team-data: INI value reads', () => {
    function section(entries: Record<string, string>): IniSection {
        return new IniSection('X').fromJson(entries);
    }

    test('AC-19 iniReadBool decides by the first character', () => {
        const s = section({ a: 'Yes', b: 't', c: '1x', d: 'No', e: 'f', g: '0', h: 'on', i: '' });
        expect(['a', 'b', 'c'].map((k) => iniReadBool(s, k, false))).toEqual([true, true, true]);
        expect(['d', 'e', 'g'].map((k) => iniReadBool(s, k, true))).toEqual([false, false, false]);
        expect([iniReadBool(s, 'h', true), iniReadBool(s, 'h', false)]).toEqual([true, false]);
        expect([iniReadBool(s, 'i', true), iniReadBool(s, 'missing', true)]).toEqual([true, true]);
    });

    test('AC-20 iniReadInt reads $1F and 1Fh as 31, and 12abc as 12', () => {
        const s = section({ a: '$1F', b: '1Fh', c: '12abc', d: '-7', e: '' });
        expect(['a', 'b', 'c', 'd'].map((k) => iniReadInt(s, k, 99))).toEqual([31, 31, 12, -7]);
        expect([iniReadInt(s, 'e', 99), iniReadInt(s, 'missing', 99)]).toEqual([99, 99]);
    });
});

const TIMEOUT_MS = 300_000;
const gameRes = locateGameRes();

/**
 * The action ids sov06lmd's own scripts use, measured by this test on 2026-12-14 and equal to the raw
 * count below; the mission census gave their number (8) and no list. ModEnc names: 0 Attack Quarry
 * Type, 1 Attack Waypoint, 3 Move To Waypoint, 5 Guard Area, 11 Assign New Mission, 16 Patrol To
 * Waypoint, 46 Attack Enemy Structure, 49 Register Success.
 */
const SOV06LMD_ACTION_IDS = [0, 1, 3, 5, 11, 16, 46, 49];

/**
 * The distinct arguments of the out-of-line actions in sov06lmd's own scripts, measured by AC-34 on
 * 2026-12-14 (yr-port 1.6d step 1). 0: QuarryType; 1, 3, 16: waypoint index; 11: Mission id; 46:
 * BuildingTypes index in the low 16 bits, the selector in the high 16 bits.
 */
const SOV06LMD_ACTION_ARGUMENTS: Record<number, number[]> = {
    0: [1, 2, 4, 5, 6, 7, 9],
    1: [29],
    3: [0, 4, 5, 7, 8, 16, 29, 32, 35],
    // 5 Guard, 11 Area Guard, 15 Hunt.
    11: [5, 11, 15],
    16: [0, 21, 22, 23],
    // 0x20009, 0x2000D, 0x20043: selector 2 (nearest); 0x30009: selector 3 (farthest).
    46: [13, 14, 25, 65, 67, 131081, 131085, 131139, 196617],
};

describe.skipIf(!gameRes.dir)('team-data: sov06lmd', () => {
    let gamePromise: Promise<any> | undefined;
    async function sov06(): Promise<{ game: any; mapFile: any }> {
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const mapFile: any = loadMapFile(engine, 'sov06lmd.map');
        gamePromise ??= createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts('sov06lmd.map', 6), gameId: 'team-data',
            timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
        });
        return { game: await gamePromise, mapFile };
    }

    test('AC-21 one local TeamType per value of the map [TeamTypes]', async () => {
        const { game, mapFile } = await sov06();
        const listed = [...mapFile.getSection('TeamTypes').entries.values()].map((v: string) => v.toLowerCase());
        const local = game.teamData.teamTypes.filter((t: any) => !t.isGlobal).map((t: any) => t.id.toLowerCase());
        expect(listed.length).toBeGreaterThan(0);
        expect(local.sort()).toEqual([...new Set(listed)].sort());
    }, TIMEOUT_MS);

    test('AC-22 every local TeamType has a script and a task force', async () => {
        const { game } = await sov06();
        const local = game.teamData.teamTypes.filter((t: any) => !t.isGlobal);
        const missing = local.filter((t: any) => !t.script || !t.taskForce).map((t: any) => t.id);
        expect(missing).toEqual([]);
    }, TIMEOUT_MS);

    test('AC-23 the distinct action ids of the local scripts are the pinned set', async () => {
        const { game, mapFile } = await sov06();
        const local = game.teamData.scriptTypes.filter((s: any) => !s.isGlobal);
        const ids = [...new Set(local.flatMap((s: any) => s.lines.map((l: any) => l.action)))].sort((a: any, b: any) => a - b);
        // An independent count from the raw sections: the first number of each value of keys 0..49.
        const raw = new Set<number>();
        for (const id of mapFile.getSection('ScriptTypes').entries.values()) {
            const section = mapFile.getSection(id);
            for (let k = 0; k < 50; k++) {
                const value = section?.get(String(k));
                if (typeof value === 'string' && value !== '') raw.add(parseInt(value, 10));
            }
        }
        expect(ids).toEqual([...raw].sort((a, b) => a - b));
        expect(ids).toEqual(SOV06LMD_ACTION_IDS);
    }, TIMEOUT_MS);

    /** The distinct arguments of each action of the local scripts, ascending. */
    async function argumentsByAction(): Promise<Record<number, number[]>> {
        const { game } = await sov06();
        const byAction: Record<number, number[]> = {};
        for (const s of game.teamData.scriptTypes.filter((t: any) => !t.isGlobal)) {
            for (const line of s.lines) {
                (byAction[line.action] ??= []).push(line.argument);
            }
        }
        for (const action of Object.keys(byAction)) {
            byAction[+action] = [...new Set(byAction[+action])].sort((a, b) => a - b);
        }
        return byAction;
    }

    test('1.6d AC-33 the argument of every action-3 line resolves to a waypoint tile', async () => {
        const { game } = await sov06();
        const waypoints = (await argumentsByAction())[3] ?? [];
        expect(waypoints.length).toBeGreaterThan(0);
        expect(waypoints.filter((n) => !game.map.getTileAtWaypoint(n))).toEqual([]);
    }, TIMEOUT_MS);

    test('1.6d AC-34 the argument sets of the actions 0, 1, 3, 11, 16 and 46 are the pinned sets', async () => {
        const byAction = await argumentsByAction();
        const pinned = Object.fromEntries(Object.keys(SOV06LMD_ACTION_ARGUMENTS).map((action) => [action, byAction[+action] ?? []]));
        expect(pinned).toEqual(SOV06LMD_ACTION_ARGUMENTS);
    }, TIMEOUT_MS);
});
