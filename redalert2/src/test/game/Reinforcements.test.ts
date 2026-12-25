import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { ObjectType } from '@/engine/type/ObjectType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { coordsOf, distance3, type Team } from '@/game/team/Team';
import { TeamData } from '@/game/team/TeamData';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { entry, fakeGame, house, TAGS, teamType, unit } from './teamFakes';

const tanks = entry(3, ObjectType.Vehicle, 'LTNK');
const troops = entry(2, ObjectType.Infantry, 'LUNR');

function scene() {
    const owner = Object.assign(house('YuriCountry', { countryId: 2, isAi: true }), { edge: 0 });
    const other = house('Russians', { countryId: 1 });
    const tile = { rx: 10, ry: 11 };
    const game: any = fakeGame([other, owner], { waypoints: { 1: tile } });
    game.teamData = new TeamData({} as any);
    const type = teamType([tanks, troops], { houseName: owner.name, waypoint: 1, max: 1 });
    Object.assign(game.teamData.findOrAllocateTeamType(type.id), type);
    const live = game.teamData.teamTypes[0] as typeof type;
    const made: any[] = [], placed: any[] = [], tags: unknown[] = [];
    game.rules.getObject = (name: string, type: ObjectType) => ({ name, type, passengers: name === 'APOCARRIER' ? 4 : 0 });
    game.createUnitForPlayer = (rules: any, player: typeof owner) => {
        const obj: any = unit(player, rules.type, rules.name);
        obj.isSpawned = false;
        obj.position.subCell = 3;
        obj.xp = 0.4;
        obj.veteranTrait = { setRelativeXP: (xp: number) => obj.xp = xp };
        made.push(obj);
        return obj;
    };
    game.spawnObject = (obj: any, cell: unknown) => {
        tags.push(obj.tag);
        obj.tile = cell;
        obj.isSpawned = true;
        placed.push(obj);
    };
    function fire(action = 7, id = 'test-Team') {
        new TriggerExecutorFactory().create({ type: action, params: [0, id] }, { name: 'test', house: other }).execute(game);
        return game.teams.at(-1) as Team;
    }
    return { game, owner, type: live, tile, made, placed, tags, fire };
}

test('1.7 AC-1', () => {
    const actions = new IniFile('[Actions]\nT=2,4,0,ABC,0,0,0,0,A,7,0,DEF,0,0,0,0,A\n').getSection('Actions');
    const list = (new TriggerReader() as any).readActions(actions).actions.get('T');
    expect(list?.map((a: any) => [a.type, a.params[1]])).toEqual([[4, 'ABC'], [7, 'DEF']]);
});
test('1.7 AC-2', () => {
    const s = scene();
    expect(s.fire(4).type).toBe(s.type);
    expect(s.made).toHaveLength(0);
});
test('1.7 AC-3', () => {
    const s = scene();
    expect(s.fire(4).owner).toBe(s.owner);
});
test('1.7 AC-4', () => {
    const s = scene();
    s.fire(4);
    s.fire(4);
    expect(s.game.teams).toHaveLength(2);
});
test('1.7 AC-5', () => {
    const s = scene();
    for (const action of [4, 7]) s.fire(action, 'absent');
    expect(s.game.teams).toHaveLength(0);
    expect(s.game.teamData.teamTypes).toHaveLength(1);
});
test('1.7 AC-6', () => {
    const s = scene();
    s.fire();
    expect(s.made.map(o => o.name)).toEqual(['LTNK', 'LTNK', 'LTNK', 'LUNR', 'LUNR']);
    for (const o of s.made) expect(o.owner).toBe(s.owner);
});
test('1.7 AC-7', () => {
    const s = scene();
    const team = s.fire();
    expect(s.game.teams).toHaveLength(1);
    expect(team.members).toHaveLength(5);
    for (const o of s.made) expect(o.team).toBe(team);
});
test('1.7 AC-8', () => {
    const s = scene();
    s.fire();
    expect(s.made.map(o => o.teamInitiated)).toEqual(Array(5).fill(true));
});
test('1.7 AC-9', () => {
    const s = scene();
    s.type.script!.lines = [{ action: 5, argument: 10 }];
    const team = s.fire();
    expect([team.isForcedActive, team.isUnderStrength]).toEqual([true, false]);
    team.update();
    expect([team.cursor, team.isReforming]).toEqual([0, false]);
});
test('1.7 AC-10', () => {
    for (const missing of [true, false]) {
        const s = scene();
        if (missing) s.type.script = null;
        else s.type.script!.lines = [];
        s.fire();
        expect(s.type.script?.lines).toEqual([{ action: 5, argument: 0 }]);
    }
});
test('1.7 AC-11', () => {
    const s = scene();
    s.type.tagName = TAGS[0].id;
    const team = s.fire();
    expect(s.tags).toEqual(Array(5).fill(TAGS[0]));
    expect(s.game.tagChanges).toHaveLength(5);
    team.destroy();
    expect(s.game.tagChanges).toHaveLength(10);
    for (const o of s.made) expect(o.tag).toBeUndefined();
});
test('1.7 AC-12', () => {
    const s = scene();
    s.fire();
    expect(s.placed.map(o => o.id)).toEqual(s.made.map(o => o.id).reverse());
    expect(s.placed).toHaveLength(5);
});
test('1.7 AC-13', () => {
    const s = scene();
    s.fire();
    expect(s.placed.filter(o => o.name === 'LTNK').map(o => o.tile)).toEqual(Array(3).fill(s.tile));
});
test('1.7 AC-14', () => {
    const s = scene();
    s.fire();
    expect(s.placed.filter(o => o.name === 'LUNR').map(o => [o.tile, o.position.subCell])).toEqual([[s.tile, 0], [s.tile, 0]]);
});
test('1.7 AC-15', () => {
    for (const [edge, facing] of [[0, 0], [1, 270], [2, 180], [3, 90], [-1, 0], [4, 0]]) {
        const s = scene();
        s.owner.edge = edge;
        s.fire();
        expect(s.placed.map(o => o.direction)).toEqual(Array(5).fill(facing));
    }
});
test('1.7 AC-15 an aircraft faces the opposite way', () => {
    for (const [edge, facing] of [[0, 180], [1, 90], [2, 0], [3, 270]]) {
        const s = scene();
        s.type.taskForce!.entries = [{ ...s.type.taskForce!.entries[0], type: ObjectType.Aircraft }];
        s.owner.edge = edge;
        s.fire();
        expect(new Set(s.placed.map(o => o.direction))).toEqual(new Set([facing]));
    }
});
test('1.7 AC-16', () => {
    for (const [level, xp] of [[0, -0.25], [1, 0.4], [2, 1], [3, 2]]) {
        const s = scene();
        s.type.veteranLevel = level;
        s.fire();
        expect(s.made.map(o => o.xp)).toEqual(Array(5).fill(xp));
    }
});
test('1.7 AC-17', () => {
    for (const droppod of [true, false]) {
        const s = scene();
        s.type.droppod = droppod;
        s.type.full = !droppod;
        if (!droppod) s.type.taskForce!.entries.push(entry(1, ObjectType.Vehicle, 'APOCARRIER'));
        s.fire();
        expect(s.made).toHaveLength(0);
        expect(s.game.teams).toHaveLength(0);
    }
});
test('1.7 AC-23', () => {
    const s = scene();
    s.game.offMap.add('10,11');
    const team = s.fire();
    team.calcCenter();
    expect(team.members).toHaveLength(5);
    expect(team.zone === undefined && team.closestMember === undefined).toBe(true);
});

const res = locateGameRes();
let engine: ReturnType<typeof loadHeadlessEngine>;
async function mission() {
    const mapFile: any = loadMapFile(await (engine ??= loadHeadlessEngine(res.dir!)), 'sov06lmd.map');
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts('sov06lmd.map', 6), gameId: 'reinforcements',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    game.start();
    return { game, mapFile };
}

describe.skipIf(!res.dir)('sov06lmd', () => {
    for (const [ac, id, name, count, ticks] of [
        [24, '05E81BEC', 'SMCV', 1, 200], [25, '043FEB4C', 'HTNK', 1, 900], [26, '05E805AC', 'LUNR', 5, 200],
    ] as const) {
        test('1.7 AC-' + ac, async () => {
            const { game } = await mission();
            game.triggers.forceTrigger(id, game);
            const units = game.teams.flatMap((t: Team) => t.members).filter((o: any) => o.name === name);
            expect(units).toHaveLength(count);
            for (const o of units) {
                expect(o.owner.name).toBe('Russians');
                expect(o.inPlayfield).toBe(false);
            }
            const arrived = () => units.every((o: any) => game.map.isWithinBounds(o.tile) &&
                (ac !== 25 || distance3(coordsOf(o), coordsOf(game.map.getTileAtWaypoint(4))) <= game.rules.general.stray));
            for (let i = 0; i < ticks && !arrived(); i++) game.update();
            expect(arrived()).toBe(true);
        }, 30000);
    }
    test('1.7 AC-11 DISK joins and releases its live team tag', async () => {
        const { game } = await mission();
        const spawn = game.spawnObject.bind(game);
        const tags: unknown[] = [];
        game.spawnObject = (obj: any, tile: unknown) => {
            if (obj.name === 'DISK') tags.push(obj.tag);
            spawn(obj, tile);
        };
        game.triggers.forceTrigger('079E07EC', game);
        const team = game.teams.find((t: Team) => t.type.id === '08F7BDEC');
        const tag = team.tag;
        expect(tag?.id).toBe('0915BD6C');
        expect(tags).toHaveLength(1);
        expect(tags[0] === tag).toBe(true);
        const disk = team.members[0];
        game.update();
        expect(game.triggers.isTagLive(tag)).toBe(true);
        team.destroy();
        expect(disk.tag).toBeUndefined();
        game.update();
        expect(game.triggers.isTagLive(tag)).toBe(false);
    });
    test('1.7 AC-27', async () => {
        const { game } = await mission();
        game.triggers.forceTrigger('091BCB2C', game);
        for (const [name, wp, count] of [['LTNK', 10, 3], ['LUNR', 9, 5]] as const) {
            const units = game.teams.flatMap((t: Team) => t.members).filter((o: any) => o.name === name);
            expect(units).toHaveLength(count);
            for (const o of units) {
                expect(o.owner.name).toBe('YuriCountry');
                expect(o.tile === game.map.getTileAtWaypoint(wp)).toBe(true);
                if (name === 'LUNR') expect(o.position.subCell).toBe(0);
            }
        }
    });
    test('1.7 AC-28', async () => {
        const { game } = await mission();
        const owner = game.getAllPlayers().find((p: any) => p.name === 'Russians');
        const free = Array.from({ length: 5 }, () => game.createUnitForPlayer(game.rules.getObject('LUNR', ObjectType.Infantry), owner));
        for (const o of free) game.spawnObject(o, game.map.getTileAtWaypoint(5));
        game.triggers.forceTrigger('05E9BCAC', game);
        const team = game.teams.find((t: Team) => t.type.id === '08EC7C8C');
        expect(team).toBeDefined();
        for (let i = 0; i < 100 && !team.isFullStrength; i++) game.update();
        expect(team.members).toHaveLength(5);
        expect(team.isFullStrength).toBe(true);
        for (const o of free) expect(o.team === team).toBe(true);
    });
    test('1.7 AC-29', async () => {
        const { game, mapFile } = await mission();
        const actions = mapFile.triggers.flatMap((t: any) => t.actions).filter((a: any) => a.type === 7);
        expect(actions).toHaveLength(13);
        for (const a of actions) {
            const type = game.teamData.findTeamType(a.params[1]);
            expect(type.full || type.droppod || type.taskForce.entries.some((e: any) =>
                game.rules.getObject(e.typeName, e.type).passengers > 0)).toBe(false);
        }
    });
    test('1.7 AC-30', async () => {
        async function run() {
            const { game } = await mission();
            for (let i = 0; i < 600; i++) game.update();
            expect(game.getAllPlayers().find((p: any) => p.name === 'Russians').getOwnedObjects()
                .some((o: any) => o.name === 'SMCV')).toBe(true);
            return game.getHash();
        }
        expect(await run()).toBe(await run());
    }, 60000);
});
