import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { FactoryType } from '@/game/rules/TechnoRules';
import { HouseProduction } from '@/game/house/HouseProduction';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { reinforce } from '@/game/team/reinforcements';
import { SpeedType } from '@/game/type/SpeedType';
import { entry, fakeGame, house, teamType, unit } from './teamFakes';

function scene(flags = {}, ai = false, mixed = false) {
    const owner = house('Russians', { countryId: 1 });
    const host: any = house('YuriCountry', { isAi: ai });
    const origin = { rx: 10, ry: 10, z: 0 };
    const game: any = fakeGame([owner, host], { waypoints: { 1: origin } });
    const cell = (rx: number, ry: number) => ({ rx, ry, z: 0 });
    const buildings: any[] = host.buildings = [];
    function building(x: number, y: number) {
        const b = {
            tile: cell(x, y), owner: host, type: ObjectType.Building,
            healthTrait: { getHitPoints: () => 100 },
            art: { art: { getString: () => '2x2' } },
            getFoundation: () => ({ width: 2, height: 2 }),
            rules: { factory: FactoryType.None, ...flags },
        };
        buildings.push(b);
        return b;
    }
    const b = building(8, 9);
    const made: any[] = [], placed: any[] = [], events: any[] = [], draws: number[] = [];
    game.map.tiles = { getByMapCoords: cell, getMapSize: () => ({ width: 40, height: 40 }) };
    game.map.getGroundObjectsOnTile = ({ rx, ry }: any) => buildings.filter(o =>
        [0, 1].includes(rx-o.tile.rx) && [0, 1].includes(ry-o.tile.ry));
    game.map.terrain.findObstacles = () => [];
    game.map.terrain.getIslandIdMap = () => ({ get: () => 1 });
    game.isCampaign = true;
    game.houseProduction = new HouseProduction(game);
    game.houseProduction.base = (h: any) => ({ tile: h === host ? cell(30, 30) : cell(20, 20), radius: 768 });
    game.generateRandomInt = (_: number, max: number) => { draws.push(max); return 0; };
    game.events = { dispatch: (event: any) => events.push(event) };
    game.alliances.isAlliedWith = () => false;
    game.rules.getObject = (name: string, type: ObjectType) => ({ name, type, speedType: SpeedType.Foot });
    (owner as any).removeOwnedObject = (o: any) => owner.objects.splice(owner.objects.indexOf(o), 1);
    game.createUnitForPlayer = (rules: any, player: any) => {
        const o: any = unit(player, rules.type, rules.name);
        Object.assign(o.rules, rules);
        o.dispose = () => o.disposed = true;
        o.isSpawned = false;
        made.push(o);
        return o;
    };
    game.spawnObject = (o: any, tile: any) => { o.tile = tile; o.isSpawned = true; placed.push(o); };
    const entries = [entry(2, ObjectType.Infantry, 'INIT')];
    if (mixed) entries.push(entry(1, ObjectType.Vehicle, 'LTNK'));
    const type = teamType(entries, { houseName: owner.name, waypoint: 1 });
    const fire = (wp?: number) => reinforce(game, type, wp);
    const target = () => made[0].unitOrderTrait.tasks[0]?.targetTile;
    return { game, b, building, owner, host, made, placed, events, draws, fire, target, origin, cell };
}

const barracks = { factory: FactoryType.InfantryType, yuriBarracks: true };
function blocked() {
    const s = scene();
    s.game.map.terrain.findObstacles = () => [{}];
    s.fire();
    return s;
}

test('1.7d AC-1', () => {
    const s = scene();
    s.building(11, 10);
    s.fire(1);
    expect(s.placed.map(o => o.tile)).toEqual([s.cell(9, 10), s.cell(9, 10)]);
    expect(s.placed[0]).toBe(s.made[1]);
});
test('1.7d AC-2', () => {
    const s = scene();
    s.fire();
    expect(s.made[0].tile).toEqual(s.cell(9, 10));
    expect(s.made[0].owner).toBe(s.owner);
});
test('1.7d AC-3', () => {
    const s = scene({}, false, true);
    s.fire();
    expect(s.placed.map(o => o.tile)).toEqual(Array(3).fill(s.origin));
});
test('1.7d AC-4', () => {
    const s = scene();
    s.game.map.terrain.getPassableSpeed = () => 0;
    s.fire();
    expect(s.events).toHaveLength(1);
});
test('1.7d AC-5', () => {
    const s = scene();
    s.fire();
    expect(s.target()).toEqual(s.origin);
});
test('1.7d AC-6', () => {
    const s = scene();
    s.game.impassable.add('10,10');
    s.fire();
    expect(s.target()).toEqual(s.cell(8, 11));
});
test('1.7d AC-7', () => {
    const s = scene(barracks);
    s.b.tile = s.cell(9, 8);
    s.fire();
    expect(s.target()).toEqual(s.cell(11, 9));
});
test('1.7d AC-8', () => {
    const s = blocked();
    expect(s.owner.objects).toHaveLength(0);
    expect(s.made.map(o => o.disposed)).toEqual([true, true]);
    expect(s.placed).toHaveLength(0);
});
test('1.7d AC-9', () => {
    const s = blocked();
    expect(s.game.teams[0].members).toHaveLength(0);
    expect(s.made.every(o => !o.team)).toBe(true);
});
test('1.7d AC-10', () => {
    const s = scene({ refinery: true });
    expect(s.fire()).toBe(false);
    expect(s.owner.objects).toHaveLength(0);
});
test('1.7d AC-11', () => {
    const s = scene();
    s.fire();
    expect(s.made[0].tile).toEqual(s.cell(9, 10));
    expect(s.target()).toEqual(s.origin);
    expect(s.made.every(o => o.team && o.teamInitiated)).toBe(true);
});
test('1.7d AC-12', () => {
    const s = scene(barracks);
    for (const x of [20, 25]) {
        const vat: any = s.building(x, 20);
        vat.rules.cloning = true;
        vat.factoryTrait = { status: 0, produceGroundUnitAt(b: any, item: any, game: any) {
            game.spawnObject(game.createUnitForPlayer(item.rules, b.owner), b.tile);
            this.status = 1;
        } };
    }
    s.fire();
    expect(s.placed.map(o => o.owner.name)).toEqual(Array(2).fill(['YuriCountry', 'YuriCountry', 'Russians']).flat());
    expect(s.placed[0].team).toBeUndefined();
});
test('1.7d AC-13', () => {
    const s = scene(barracks, true);
    s.fire();
    expect(s.made[0].guardMode).toBe(true);
    expect(s.made[0].guardArea.tile).toEqual(s.cell(30, 30));
});
test('1.7d AC-14', () => {
    const s = scene({}, true);
    s.fire();
    expect(s.draws).toEqual([768, 255, 768, 255]);
});
test('1.7d AC-15', () => {
    const s = scene({}, true);
    s.fire();
    expect(s.made[0].guardArea).toBeUndefined();
});
test('1.7d AC-16', () => {
    const s = scene();
    s.fire();
    expect(s.draws).toHaveLength(0);
});
test('1.7d AC-17', () => {
    const s = scene();
    s.fire(1);
    expect(s.events).toHaveLength(0);
});
test('1.7d AC-18', () => {
    const s = scene();
    s.fire();
    const team = s.made[0].team;
    for (const o of s.made) o.guardArea = { housePost: true, tile: s.origin };
    team.stepCompleted = true;
    team.step();
    expect(s.made.every(o => !o.guardArea)).toBe(true);
});

const res = locateGameRes();
test.skipIf(!res.dir)('1.7d AC-19 all02umd action 7 at 70,74', async () => {
    const name = 'all02umd.map';
    const mapFile: any = loadMapFile(await loadHeadlessEngine(res.dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'reinforcement-exits',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    try {
        game.start();
        const previous = new Set(game.teams);
        game.triggers.forceTrigger('04EF835C', game);
        const team = game.teams.find((t: any) => !previous.has(t) && t.type.id === '0915DDCC')!;
        const men = [...team.members];
        expect(men.map(o => o.name)).toEqual(Array(4).fill('INIT'));
        const plant = game.map.getGroundObjectsOnTile(men[0].tile).find((o: any) => o.name === 'YAPOWR');
        expect(plant).toBeDefined();
        const inside = (o: any) => game.map.tileOccupation.isTileOccupiedBy(o.tile, plant);
        expect(men.every(inside)).toBe(true);
        const outside = () => men.every(o => o.isSpawned && !o.isDestroyed && !inside(o));
        for (let i = 0; i < 200 && !outside(); i++) game.update();
        expect(outside()).toBe(true);
    } finally {
        game.dispose();
    }
});
