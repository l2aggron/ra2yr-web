import { LastRadarEventCmd } from '@/gui/screen/game/worldInteraction/keyboard/command/LastRadarEventCmd';
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { EvacuateTransportTask } from '@/game/gameobject/task/EvacuateTransportTask';
import { SpeedType } from '@/game/type/SpeedType';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { ObjectType } from '@/engine/type/ObjectType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { coordsOf, distance3, type Team } from '@/game/team/Team';
import { TeamData } from '@/game/team/TeamData';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { entry, fakeGame, house, TAGS, teamType, unit } from './teamFakes';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ResizePlayerViewExecutor } from '@/game/trigger/executor/ResizePlayerViewExecutor';

const tanks = entry(3, ObjectType.Vehicle, 'LTNK');
const troops = entry(2, ObjectType.Infantry, 'LUNR');

function scene() {
    const owner = Object.assign(house('YuriCountry', { countryId: 2, isAi: true }), { edge: 0 });
    const other = house('Russians', { countryId: 1 });
    const tile = { rx: 10, ry: 11 };
    const target = { rx: 20, ry: 21, z: 0 };
    const game: any = fakeGame([other, owner], { waypoints: { 1: tile, 2: target } });
    Object.assign(game.map, {
        tiles: { getMapSize: () => ({ width: 40, height: 40 }), getByMapCoords: (rx: number, ry: number) => ({ rx, ry, z: 0 }) },
        terrain: { getPassableSpeed: () => 1 },
        getGroundObjectsOnTile: () => [],
    });
    const events: any[] = [];
    game.events = { dispatch: (event: any) => events.push(event) };
    game.alliances.isAlliedWith = () => false;
    game.teamData = new TeamData({} as any);
    const type = teamType([tanks, troops], { houseName: owner.name, waypoint: 1, max: 1 });
    Object.assign(game.teamData.findOrAllocateTeamType(type.id), type);
    const live = game.teamData.teamTypes[0] as typeof type;
    const made: any[] = [], placed: any[] = [], tags: unknown[] = [];
    game.rules.getObject = (name: string, type: ObjectType) => ({ name, type, naval: name === 'YHVR', passengers: ['YHVR', 'FV'].includes(name) ? 1 : 0 });
    game.createUnitForPlayer = (rules: any, player: typeof owner) => {
        const obj: any = unit(player, rules.type, rules.name);
        Object.assign(obj.rules, rules, { size: 3, sizeLimit: 1 });
        if (rules.passengers) obj.transportTrait = { units: [] };
        obj.isSpawned = false;
        obj.position = { ...obj.position, subCell: 3, tileElevation: 0 };
        obj.xp = 0.4;
        obj.veteranTrait = { setRelativeXP: (xp: number) => obj.xp = xp };
        made.push(obj);
        return obj;
    };
    game.spawnObject = (obj: any, cell: unknown) => {
        obj.inPlayfield = game.map.isWithinBounds(cell); // As Game.doSpawnObject does.
        tags.push(obj.tag);
        obj.tile = cell;
        obj.isSpawned = true;
        placed.push(obj);
    };
    function fire(action = 7, id = 'test-Team', waypoint = 2) {
        new TriggerExecutorFactory().create({ type: action, params: [0, id, 0, 0, 0, 0, waypoint] }, { name: 'test', house: other }).execute(game);
        return game.teams.at(-1) as Team;
    }
    return { game, owner, target, events, type: live, tile, made, placed, tags, fire };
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
test('1.7 AC-6 reinforcements outside the limits keep the mark clear', () => {
    const s = scene();
    s.game.map.isWithinBounds = () => false;
    s.fire();
    expect(s.placed.map(unit => unit.inPlayfield)).toEqual(Array(5).fill(false));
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
    const s = scene();
    s.type.droppod = true;
    s.fire();
    expect(s.made).toHaveLength(0);
    expect(s.game.teams).toHaveLength(0);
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
async function mission(name = 'sov06lmd.map') {
    const mapFile: any = loadMapFile(await (engine ??= loadHeadlessEngine(res.dir!)), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'reinforcements',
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
        game.triggers.setTriggerEnabled('079E07EC', true);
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
    }, 30000);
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
    }, 30000);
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
    }, 30000);
    test('1.7 AC-29', async () => {
        const { game, mapFile } = await mission();
        const actions = mapFile.triggers.flatMap((t: any) => t.actions).filter((a: any) => a.type === 7);
        expect(actions).toHaveLength(13);
        for (const a of actions) {
            const type = game.teamData.findTeamType(a.params[1]);
            expect(type.full || type.droppod || type.taskForce.entries.some((e: any) =>
                game.rules.getObject(e.typeName, e.type).passengers > 0)).toBe(false);
        }
    }, 30000);
    test('1.7 AC-30', async () => {
        async function run() {
            const { game } = await mission();
            for (let i = 0; i < 600; i++) game.update();
            expect(game.getAllPlayers().find((p: any) => p.name === 'Russians').getOwnedObjects()
                .some((o: any) => o.name === 'SMCV')).toBe(true);
            return game.getHash();
        }
        expect(await run()).toBe(await run());
    }, 30000);
});

function convoy(full = true, second = 'FV') {
    const s = scene();
    s.type.full = full;
    s.type.taskForce!.entries.push(entry(1, ObjectType.Vehicle, 'FV'), entry(1, ObjectType.Vehicle, second));
    return s;
}

test('1.7b AC-1', () => {
    const s = convoy();
    s.fire();
    expect(s.made[6].transportTrait.units.map((u: any) => s.made.indexOf(u))).toEqual([0,1,2,3,4]);
});
test('1.7b AC-2', () => {
    const s = convoy();
    s.fire();
    expect(s.made[6].transportTrait.units).toHaveLength(5);
});
test('1.7b AC-3', () => {
    const s = convoy(true, 'YHVR');
    s.fire();
    expect(s.made[6].transportTrait.units.at(-1) === s.made[5]).toBe(true);
});
test('1.7b AC-4', () => {
    const s = convoy();
    const team = s.fire();
    expect(s.made).toHaveLength(7);
    for (const u of s.made.slice(0,5)) {
        expect(u.limboData).toEqual({ selected: false, inTransport: true });
        expect(!u.isSpawned && u.teamInitiated && team.members.includes(u)).toBe(true);
    }
});
test('1.7b AC-5 unload the newest passenger first', () => {
    const s = convoy();
    s.fire();
    const carrier = s.made[6];
    carrier.tile.z = 0;
    s.game.map.mapBounds = { isWithinBounds: () => true };
    s.game.map.tileOccupation = { getBridgeOnTile: () => undefined };
    s.game.map.terrain.findObstacles = () => [];
    s.game.map.getTileZone = () => carrier.zone;
    for (const u of carrier.transportTrait.units) {
        u.isInfantry = () => u.type === ObjectType.Infantry;
        u.unitOrderTrait = { unmarkNextQueuedOrder() {}, addTask() {} };
    }
    const exits: number[] = [];
    s.game.unlimboObject = (u: any) => exits.push(s.made.indexOf(u));
    const task = new EvacuateTransportTask(s.game, true);
    task.onStart(carrier);
    task.onTick(carrier);
    expect(exits).toEqual([4]);
});
test('1.7b AC-6', () => {
    const s = convoy(false);
    s.fire();
    expect(s.placed).toHaveLength(7);
});
test('1.7b AC-7', () => {
    const s = convoy();
    s.fire();
    expect(s.placed.map(u => s.made.indexOf(u))).toEqual([6,5]);
    expect(s.made[5].transportTrait.units).toHaveLength(0);
});
test('1.7b AC-8 read action waypoint', () => {
    const actions = new IniFile('[Actions]\nT=1,80,0,ABC,0,0,0,0,C\n').getSection('Actions');
    const list = (new TriggerReader() as any).readActions(actions).actions.get('T');
    expect(list?.map((a: any) => [a.type, a.params[1], a.params[6]])).toEqual([[80, 'ABC', 2]]);
});
test('1.7b AC-8', () => {
    const s = scene();
    s.fire(80);
    expect(s.placed[0]?.tile).toEqual(s.target);
});
test('1.7b AC-9', () => {
    const s = scene();
    s.fire(80, 'missing');
    expect(s.made).toHaveLength(0);
});
test('1.7b AC-10', () => {
    const s = scene();
    s.fire(80, undefined, 99);
    expect(s.made).toHaveLength(0);
});
test('1.7b AC-11', () => {
    const s = scene();
    s.owner.edge = 1;
    s.fire(80);
    expect(s.placed.map(u => u.direction)).toEqual([0,0,0,0,0]);
});
for (const ac of [12,13]) {
    test('1.7b AC-' + ac, () => {
        const s = scene();
        s.owner.edge = 1;
        s.game.offMap.add('20,21');
        s.fire(80);
        if (ac === 12) expect(s.placed[0]?.tile === s.target).toBe(true);
        else expect(s.placed[0]?.direction).toBe(270);
    });
}
test('1.7b AC-14', () => {
    const s = scene();
    s.game.map.terrain.getPassableSpeed = (t: any) => Number(t.rx !== 20);
    s.fire(80);
    expect(s.placed).toHaveLength(5);
    expect(s.placed.every(u => u.tile === s.placed[0].tile && u.tile.rx === 19)).toBe(true);
});
test('1.7b AC-14 use the lead transport speed and place it on the passable deck', () => {
    const s = convoy();
    const rules = s.game.rules.getObject;
    s.game.rules.getObject = (name: string, type: ObjectType) => ({
        ...rules(name, type), speedType: name === 'FV' ? SpeedType.Track : SpeedType.Foot,
    });
    s.game.map.tiles.getByMapCoords = (rx: number, ry: number) => ({ rx, ry, z: 0, onBridgeLandType: 0 });
    s.game.map.tileOccupation = { getBridgeOnTile: () => ({ tileElevation: 4 }) };
    s.game.map.terrain.getPassableSpeed = (_: any, speed: SpeedType, _foot: boolean, deck: boolean) =>
        Number(speed === SpeedType.Track && deck);
    s.fire(80);
    expect(s.placed.map(u => [u.onBridge, u.position.tileElevation])).toEqual([[true, 4], [true, 4]]);
});
test('1.7b AC-15', () => {
    const s = convoy();
    s.game.map.terrain.getPassableSpeed = () => 0;
    s.fire(80);
    expect(s.game.teams).toHaveLength(0);
    expect(s.made).toHaveLength(0);
});
test.skipIf(!res.dir)('1.7b AC-27 all01umd', async () => {
    const { game } = await mission('all01umd.map');
    game.triggers.setTriggerEnabled('0B16029C', true);
    game.triggers.forceTrigger('0B16029C', game);
    const transports = game.teams.flatMap((t: Team) => t.members).filter((u: any) => u.name === 'YHVR');
    expect(transports.filter((u: any) => u.isSpawned)).toHaveLength(1);
    expect(transports).toHaveLength(1);
    expect(transports[0].transportTrait?.units).toHaveLength(5);
    // The cargo has never stood on the map, and the state hash and the updates read it all the same.
    expect(Number.isInteger(game.getHash())).toBe(true);
    for (let i = 0; i < 300; i++) game.update();
    expect(Number.isInteger(game.getHash())).toBe(true);
    expect(game.getLimboObjects().filter((u: any) => transports[0].transportTrait.units.includes(u))).toHaveLength(5);
}, 30000);

test.skipIf(!res.dir)('1.7b AC-28 all01umd hover 3 lands its cargo', async () => {
    const { game } = await mission('all01umd.map');
    // Create_Hover_3 starts at 37 and has one Move (38) before Unload (8,2).
    game.triggers.setTriggerEnabled('0B16029C', true);
    game.triggers.forceTrigger('0B16029C', game);
    const team = game.teams.find((t: Team) => t.type.id === '0A7F16AC')!;
    const carrier = team.members.find((u: any) => u.name === 'YHVR')!;
    const cargo = [...carrier.transportTrait!.units];
    expect(cargo).toHaveLength(5);
    expect(cargo.every(u => !u.isSpawned)).toBe(true);
    let reachedLoaded = false;
    for (let tick = 0; tick < 1800; tick++) {
        game.update();
        if (team.type.script?.lines[team.cursor]?.action === 8 && carrier.transportTrait!.units.length) {
            reachedLoaded = true;
        }
        if (reachedLoaded && !carrier.transportTrait!.units.length) break;
    }
    expect(reachedLoaded).toBe(true);
    expect(carrier.transportTrait!.units).toHaveLength(0);
    expect(cargo.every(u => u.isSpawned && !u.isDestroyed && game.map.isWithinBounds(u.tile))).toBe(true);
}, 60000);

test('1.7b allied arrival records the original waypoint only for allies', () => {
    const s = scene();
    const ally = {}, enemy = {};
    s.game.getAllPlayers = () => [s.owner, ally, enemy];
    s.game.alliances.isAlliedWith = (a: any, b: any) => a === s.owner && b === ally;
    s.game.map.terrain.getPassableSpeed = (t: any) => Number(t.rx !== 20);
    s.fire(80);
    const pans: number[][] = [];
    for (const player of [s.owner, ally, enemy]) {
        const cmd = new LastRadarEventCmd(player, { computeCameraPanFromTile: (...args: number[]) => args },
            { setPan: (xy: number[]) => pans.push(xy) });
        for (const event of s.events) cmd.handleGameEvent(event);
        cmd.execute();
    }
    expect(pans).toEqual([[20,21], [20,21]]);
});

// Use the same straight run for drive, hover and naval movement. Keep the
// script on action 3 so the team cannot release a member short of the waypoint.
for (const [type, scripted] of [['HTNK', true], ['LCRF', true], ['SUB', true], ['HTNK', false]] as const) {
    test.skipIf(!res.dir)('sov01umd map edge AC-' + (scripted ? 21 : 22) + ' ' + type, async () => {
        const { game, mapFile } = await mission('sov01umd.map');
        try {
            const map = game.map;
            const rules = game.rules.getObject(type, ObjectType.Vehicle);
            const start = map.tiles.getAll().find((t: any) => {
                if (t.dx < 16 || t.dx > 84 || t.dx % 2 || t.dy - t.z < 16 || t.dy - t.z > 250) return false;
                return [0, 1, 2, 3].every(i => {
                    const tile = map.tiles.getByMapCoords(t.rx - i, t.ry + i);
                    return tile && tile.z === t.z && !tile.rampType && !map.getGroundObjectsOnTile(tile).length &&
                        map.terrain.getPassableSpeed(tile, rules.speedType, false, false, [], false, false, true) > 0;
                });
            });
            expect(start).toBeDefined();
            const goal = map.tiles.getByMapCoords(start.rx - 3, start.ry + 3);
            new ResizePlayerViewExecutor({ params: [0, 0, start.dx / 2, 2, 58, 140] }, {}).execute(game);
            expect(map.isWithinBounds(start)).toBe(true);
            expect(map.isWithinBounds(goal)).toBe(false);
            const unit = game.createUnitForPlayer(rules, game.getPlayerByName(mapFile.basic.player));
            game.spawnObject(unit, start);
            unit.inPlayfield = true;
            if (scripted) {
                const argument = 701;
                mapFile.waypoints.unshift({ number: argument, rx: goal.rx, ry: goal.ry });
                unit.team = { isRunning: true, cursor: 0, type: { script: { lines: [{ action: 3, argument }] } } } as Team;
            }
            unit.unitOrderTrait.addTask(new MoveTask(game, goal, false, { closeEnoughTiles: 0 }));
            for (let tick = 0; tick < 240 && unit.tile !== goal; tick++) {
                game.update();
                if (!scripted) expect(map.isWithinBounds(unit.tile)).toBe(true);
            }
            expect(unit.tile === goal).toBe(scripted);
        } finally { game.dispose(); }
    }, 120000);
}
