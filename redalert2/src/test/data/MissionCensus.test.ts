import { describe, expect, test } from 'bun:test';
import { parseMission, parseModEncNames } from '../../../../scripts/lib/mission-census';

// A small campaign map in retail layout: two triggers (one with a three-field
// event, one with two actions of which one is a movie), one script of three
// steps, one team type, one task force, and one object of every kind.
const FIXTURE = `
[Basic]
Name=Fixture
Player=Americans
Intro=A01_F00e
Brief=<none>
Win=WIN_MOVIE
InitTime=10000

[Houses]
0=Americans
1=Russians
2=Neutral

[Countries]
0=Americans
1=Russians

[Triggers]
AAA00001=Americans,<none>,Start,1,1,1,1,0
AAA00002=Russians,<none>,Delay,1,1,1,1,0

[Events]
AAA00001=1,47,0,60
AAA00002=2,59,2,5,6,37,0,3

[Actions]
AAA00001=2,10,0,4,0,0,0,0,A,21,6,EVA_Done,0,0,0,0,A
AAA00002=1,53,2,AAA00001,0,0,0,0,A

[ScriptTypes]
0=SCRIPT01

[SCRIPT01]
Name=Attack
0=0,2
1=0,1
2=49,0

[TaskForces]
0=TF01

[TF01]
Name=TF
0=3,HTNK
1=2,E1
Group=-1

[TeamTypes]
0=TEAM01

[TEAM01]
Name=Team
House=Russians
Script=SCRIPT01
TaskForce=TF01

[Infantry]
0=Americans,E1,256,88,101,3,Guard,0,None,0,-1,0,1,1
1=Americans,E1,256,89,101,3,Guard,0,None,0,-1,0,1,1
2=Americans,ADOG,256,90,101,3,Guard,0,None,0,-1,0,1,1

[Units]
0=Russians,HTNK,256,82,84,192,Guard,None,0,-1,0,-1,1,1

[Aircraft]
0=Americans,ORCA,256,82,84,192,Guard,None,0,-1,0,-1,1,1

[Structures]
1000=Americans,GAPOWR,256,83,105,0,08A9A9EC,1,0,1,0,0,None,None,None,1,0
`;

const census = parseMission(FIXTURE, {
    map: 'fixture.map',
    source: 'fixture',
    resolve: { movies: i => (i === 4 ? 'MOVIE_FOUR' : undefined) },
});

describe('parseMission', () => {
    test('counts houses and countries', () => {
        expect(census.houses.count).toBe(3);
        expect(census.houses.names).toEqual(['Americans', 'Russians', 'Neutral']);
        expect(census.houses.countries).toBe(2);
    });

    test('counts triggers and trigger events by id, reading a third field after P1 == 2', () => {
        expect(census.triggers).toBe(2);
        expect(census.events.total).toBe(3);
        expect(census.events.byId).toEqual({ '47': 1, '37': 1, '59': 1 });
        expect(census.problems).toEqual([]);
    });

    test('counts trigger actions by id', () => {
        expect(census.actions.total).toBe(3);
        expect(census.actions.byId).toEqual({ '10': 1, '21': 1, '53': 1 });
    });

    test('counts script actions by id over the scripts listed in [ScriptTypes]', () => {
        expect(census.scripts.count).toBe(1);
        expect(census.scripts.actionsTotal).toBe(3);
        expect(census.scripts.byId).toEqual({ '0': 2, '49': 1 });
    });

    test('counts team types and task forces, and the types a task force asks for', () => {
        expect(census.teams).toEqual({ count: 1, taskForces: 1 });
        expect(census.types.taskForce).toEqual({ HTNK: 3, E1: 2 });
    });

    test('collects movies and speech: [Basic] names, action indexes and resolved names', () => {
        expect(census.media.movies).toEqual([
            { from: 'Basic.Intro', name: 'A01_F00e' },
            { from: 'Basic.Win', name: 'WIN_MOVIE' },
            { from: 'action 10', index: 4, name: 'MOVIE_FOUR' },
        ]);
        expect(census.media.speech).toEqual([{ from: 'action 21', name: 'EVA_Done' }]);
    });

    test('counts placed types per kind', () => {
        expect(census.types.infantry).toEqual({ E1: 2, ADOG: 1 });
        expect(census.types.units).toEqual({ HTNK: 1 });
        expect(census.types.aircraft).toEqual({ ORCA: 1 });
        expect(census.types.structures).toEqual({ GAPOWR: 1 });
    });

    test('lists the [Basic] keys', () => {
        expect(census.basicKeys).toEqual(['Name', 'Player', 'Intro', 'Brief', 'Win', 'InitTime']);
    });

    test('reports an event list shorter than its declared count instead of inventing events', () => {
        const broken = parseMission('[Events]\nX=2,47,0,60\n', { map: 'b', source: 'b' });
        expect(broken.events.total).toBe(1);
        expect(broken.problems.length).toBe(1);
    });
});

describe('parseModEncNames', () => {
    test('reports fields left over after the declared events and actions, and a count that is no number', () => {
        const extra = parseMission(`[Events]
X=1,47,0,60,13
[Actions]
Y=x,1,0,0,0,0,0,0,A
`, { map: 'e', source: 'e' });
        expect(extra.problems.some(p => p.startsWith('Events X') && p.includes('1 fields left over'))).toBe(true);
        expect(extra.problems.some(p => p.startsWith('Actions Y') && p.includes('count "x"'))).toBe(true);
    });

    test('collects speech, sound and movie named by script actions 24, 25 and 26', () => {
        const s = parseMission(`[ScriptTypes]
0=S1
[S1]
0=24,7
1=25,3
2=26,12
`, { map: 's', source: 's', resolve: { movies: (i: number) => `M${i}` } } as any);
        expect(s.media.speech).toEqual([{ from: 'script action 24', index: 7, name: undefined }]);
        expect(s.media.sounds).toEqual([{ from: 'script action 25', index: 3, name: undefined }]);
        expect(s.media.movies).toContainEqual({ from: 'script action 26', index: 12, name: 'M12' });
    });

    test('reads event, action and script-action names from ModEnc wikitext', () => {
        const events = `|-
| rowspan="2" style="border-right: 1px solid #aaaaaa; text-align: center; vertical-align: top;" | {{Tt|1}}
| style="padding-left: 3px;" | {{Tt|Entered by}}
| style="text-align: center;" | 0`;
        const actions = `|-
| rowspan=2 | {{Anchor|10||}}<br>{{Tt|10}}<br>{{co|_|white}}
| {{Tt|Play Movie}}
| style="text-align: center;" | 0`;
        const script = `|-
|style="text-align: center;"| {{Tt|{{Anchor|3|}}}}
|style="text-align: center;"|Target
|'''Attack Quarry Type'''`;
        expect(parseModEncNames('events', events).get(1)).toBe('Entered by');
        expect(parseModEncNames('actions', actions).get(10)).toBe('Play Movie');
        expect(parseModEncNames('scriptActions', script).get(3)).toBe('Attack Quarry Type');
    });
});

// Layouts below are copied from retail maps (all01umd.map from mapsmd03.mix): a base node is
// `000=YAPPPT,46,69` under a house section, a team type is a section named in [TeamTypes] with
// `Droppod=yes`, a placed structure starts with its owner.
const MECHANICS = `
[Basic]
CivEvac=yes

[Houses]
0=Americans
1=Alliance

[Americans]
NodeCount=0

[Alliance]
NodeCount=2
000=YAPPPT,46,69
001=GAGATE_A,47,70

[BuildingTypes]
0=CAPOWR01
1=MYGATE

[CAPOWR01]
TechLevel=-1
Strength=800

[MYGATE]
Image=GAGATE_A
Gate=yes

[GAGATE_A]
Gate=no

[TeamTypes]
0=T_YES
1=T_TRUE
2=T_ONE
3=T_NO
4=T_NONE

[T_YES]
Droppod=yes
[T_TRUE]
Droppod=true
[T_ONE]
Droppod=1
[T_NO]
Droppod=no
[T_NONE]
Name=none

[Structures]
1=Americans,GAGATE_A,256,83,105,0
2=Americans,GAGATE_A,256,84,105,0
3=Alliance,GAGATE_A,256,85,105,0
4=Americans,GAPOWR,256,86,105,0
`;

describe('parseMission mechanics (3.5a)', () => {
    const m = parseMission(MECHANICS, { map: 'm', source: 'm', typeNames: new Set(['GAGATE_A', 'GAPOWR']) } as any).mechanics;

    test('3.5a AC-1: lists the team types whose Droppod is true, read like the port reader (yes, true, 1)', () => {
        expect(m.droppodTeams).toEqual(['T_YES', 'T_TRUE', 'T_ONE']);
    });

    test('3.5a AC-2: counts each placed structure type by owner house', () => {
        expect(m.structureOwners).toEqual({ GAGATE_A: { Americans: 2, Alliance: 1 }, GAPOWR: { Americans: 1 } });
    });

    test('3.5a AC-3: counts the types named by the base nodes of the houses in [Houses]', () => {
        expect(m.baseNodes).toEqual({ YAPPPT: { Alliance: 1 }, GAGATE_A: { Alliance: 1 } });
    });

    test('3.5a AC-4: records keys of sections named in typeNames or in the map own type lists', () => {
        expect(m.overrides).toEqual({
            GAGATE_A: { Gate: 'no' },
            CAPOWR01: { TechLevel: '-1', Strength: '800' },
            MYGATE: { Image: 'GAGATE_A', Gate: 'yes' },
        });
    });

    test('3.5a AC-5: reports [Basic] CivEvac, null when absent', () => {
        expect(m.civEvac).toBe('yes');
        expect(parseMission('[Basic]\nName=x\n', { map: 'n', source: 'n' }).mechanics.civEvac).toBeNull();
    });

    test('3.5a AC-6: a map without such data gives empty mechanics', () => {
        expect(parseMission('', { map: 'e', source: 'e' }).mechanics).toEqual({
            structureOwners: {},
            baseNodes: {},
            droppodTeams: [],
            overrides: {},
            civEvac: null,
            createdBuildings: {},
        });
    });

    test('3.5a AC-2b: action 125 (Create Building At) counts its building name by the trigger house, one per use', () => {
        const text = [
            '[Triggers]',
            '0A=Soviet2 Country,<none>,Setup,1,1,1,1,0',
            '0B=YuriCountry,<none>,Gun,1,1,1,1,0',
            '[Actions]',
            // 125 twice (NAPOWR), a media action between, then another house's 125; P1=10, P2=name, P7=waypoint
            '0A=3,125,10,NAPOWR,0,0,0,0,DC,19,0,Sound,0,0,0,0,A,125,10,NAPOWR,0,0,0,0,DF',
            '0B=1,125,10,YAGGUN,0,0,0,0,BW',
            '0C=1,125,10,NAPOWR,0,0,0,0,BW',
        ].join('\n');
        const c = parseMission(text, { map: 'x', source: 'x' });
        expect(c.mechanics.createdBuildings).toEqual({ NAPOWR: { 'Soviet2 Country': 2 }, YAGGUN: { YuriCountry: 1 } });
        expect(c.problems.some(p => p.includes('0C'))).toBe(true);
    });
});
