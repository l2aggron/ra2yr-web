import { SuperWeaponsTrait } from '@/game/trait/SuperWeaponsTrait';
import { NotifyTick as GameTick } from '@/game/trait/interface/NotifyTick';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { DeployOrder } from '@/game/order/DeployOrder';
import '@/game/gameobject/trait/HarvesterTrait';
import { ParadropEffect } from '@/game/superweapon/ParadropEffect';
import * as edges from '@/game/house/houseEdge';

import { Player } from '@/game/Player';
import { Production } from '@/game/player/production/Production';
import { FactoryType } from '@/game/rules/TechnoRules';
import { ProductionTrait } from '@/game/trait/ProductionTrait';
import { NotifySpawn } from '@/game/trait/interface/NotifySpawn';
import { NotifyUnspawn } from '@/game/trait/interface/NotifyUnspawn';
import { NotifyOwnerChange } from '@/game/trait/interface/NotifyOwnerChange';
import { LandType } from '@/game/type/LandType';
import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { ObjectType } from '@/engine/type/ObjectType';
import { Mission } from '@/game/type/Mission';
import { EventType } from '@/game/event/EventType';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { UnlandableTrait } from '@/game/gameobject/trait/UnlandableTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { reinforce } from '@/game/team/reinforcements';
import { TeamData } from '@/game/team/TeamData';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { entry, fakeGame, house, teamType, unit } from './teamFakes';

function scene(action = 7, edge = false, waypoint = -1, blocked = false, missing = '', foot = false, full = false) {
    const owner = Object.assign(house('Americans', { countryId: 0 }), { edge: 2 });
    const ally = house('British', { countryId: 2 });
    const cell = (rx: number, ry: number) => ({ rx, ry, z: 0, dx: rx-ry, dy: rx+ry });
    const target = cell(10, 10), start = cell(10, 30);
    const game: any = fakeGame([owner, ally], { waypoints: { 1: target, 2: start } });
    game.teamData = new TeamData({} as any);
    const chrono = action === 107;
    const type = teamType(full ? [entry(1, ObjectType.Vehicle, 'APC'), entry(2, ObjectType.Infantry, 'E1')]
        : [entry(2, chrono && !foot ? ObjectType.Vehicle : ObjectType.Infantry, chrono && !foot ? 'MTNK' : 'E1')],
        { full, houseName: owner.name, waypoint: 1, droppod: !chrono, useTransportOrigin: !edge, transportWaypoint: 2 });
    type.script!.lines = [{ action: 3, argument: 2 }];
    Object.assign(game.teamData.findOrAllocateTeamType(type.id), type);
    Object.assign(game.map, {
        tiles: { getByMapCoords: cell, getMapSize: () => ({ width: 40, height: 40 }) },
        mapBounds: { getLocalSize: () => ({ x: 0, y: 0, width: 20, height: 40 }) },
        isWithinHardBounds: () => true,
        terrain: { getPassableSpeed: (tile: any) => blocked || (foot && tile.rx === 11 && tile.ry === 12) ? 0 : 1, findObstacles: () => [] },
        getGroundObjectsOnTile: () => [],
    });
    Object.assign(game.rules.general, { paradrop: { paradropPlane: 'PDPLANE', paradropRadius: 1024 },
        flightLevel: 512, chronoMinimumDelay: 17, parachuteMaxFallRate: 1024 });
    const made: any[] = [], events: any[] = [], draws: number[] = [], deaths: any[] = [];
    game.rules.hasObject = () => missing !== 'rules';
    if (missing === 'start') game.map.getTileAtWaypoint = (n: number) => n === 1 ? target : undefined;
    game.rules.getObject = (name: string, type: ObjectType) => ({ name, type, speedType: chrono && !foot ? 1 : 0, ammo: name === 'PDPLANE' ? 100 : -1, passengers: name === 'APC' ? 5 : 0 });
    game.events = { dispatch: (e: any) => events.push(e) };
    game.alliances.isAlliedWith = () => true;
    game.generateRandomInt = (_: number, max: number) => { draws.push(max); return 0; };
    game.generateRandom = () => 0;
    game.destroyObject = (o: any) => deaths.push(o);
    game.unspawnObject = (o: any) => o.isSpawned = false;
    (owner as any).removeOwnedObject = (o: any) => owner.objects.splice(owner.objects.indexOf(o), 1);
    game.createUnitForPlayer = (rules: any) => {
        const o: any = unit(owner, rules.type, rules.name);
        const exit = new UnlandableTrait();
        o.traits = { ...o.traits, get: () => exit };
        o.addTrait = () => {};
        Object.assign(o.rules, rules);
        o.position = { ...o.position, tileElevation: 0 };
        o.isSpawned = false;
        if (rules.passengers) o.transportTrait = { units: [] };
        Object.defineProperty(o, "tileElevation", { get: () => o.position.tileElevation });
        o.isAircraft = () => rules.type === ObjectType.Aircraft;
        o.isInfantry = () => rules.type === ObjectType.Infantry;
        o.dispose = () => o.disposed = true;
        o.warpedOutTrait = { setTimed: (n: number) => o.delay = n, isActive: () => !!o.delay };
        o.resetGuardModeToIdle = () => {};
        o.unitOrderTrait = new UnitOrderTrait(o);
        made.push(o);
        return o;
    };
    game.spawnObject = (o: any, tile: any) => {
        o.tile = tile;
        o.x = tile.rx * 256 + 128;
        o.y = tile.ry * 256 + 128;
        o.isSpawned = true;
    };
    new TriggerExecutorFactory().create({ type: action, params: [0, type.id, 0, 0, 0, 0, waypoint] },
        { name: 'test', house: owner }).execute(game);
    const plane = made.find(o => o.name === 'PDPLANE');
    const task = plane?.unitOrderTrait.getTasks()[0];
    function tick(n = 1, distance = 0) {
        plane.y = 10 * 256 + 128 + distance;
        plane.tile = cell(10, Math.floor(plane.y / 256));
        plane.direction = 0;
        for (let i = 0; i < n; i++) {
            if (task.onTick(plane)) return true;
        }
        return false;
    }
    return { game, owner, ally, made, plane, task, tick, draws, events, deaths, team: game.teams[0], start, target };
}

test('1.7c AC-1 AC-2 AC-4 plane and limbo team', () => {
    for (const action of [7, 80]) {
        const s = scene(action, false, 1);
        expect(s.made.map(o => o.name)).toEqual(['E1', 'E1', 'PDPLANE']);
        expect(s.plane.owner).toBe(s.owner);
        expect(s.plane.tile).toBe(s.start);
        expect(s.draws).toEqual([]);
        for (const man of s.plane.transportTrait.units) {
            expect(man.team).toBe(s.team);
            expect(man.limboData.inTransport).toBe(true);
            expect(man.isSpawned).toBe(false);
        }
        expect(s.team.members).toHaveLength(2);
    }
});
test('1.7c AC-2 no partial creation on missing waypoint or plane rules', () => {
    for (const missing of ['target', 'start', 'rules']) {
        const s = scene(80, false, missing === 'target' ? 9 : 1, false, missing);
        expect(s.made).toHaveLength(0);
        expect(s.team).toBeUndefined();
        expect(s.events).toHaveLength(0);
    }
});
test('1.7c AC-3 south edge', () => {
    const s = scene(7, true);
    expect(s.draws).toEqual([19]);
    expect(s.plane.tile.dy).toBe(40);
});
test('1.7c AC-5 AC-6 AC-7 AC-11 inclusive range, cadence and sides', () => {
    const s = scene();
    s.tick(1, 1025);
    expect(s.task.getMission()).toBe(Mission.ParadropApproach);
    s.tick(2, 1024);
    expect(s.task.getMission()).toBe(Mission.ParadropApproach);
    s.tick(1, 1024);
    expect(s.task.getMission()).toBe(Mission.ParadropOverfly);
    s.plane.x--; // Left of centre, so a half-cell step crosses the west boundary.
    s.tick(); // The new mission looks at once.
    s.plane.x++;
    expect(s.made[1].tile.rx).toBe(9);
    expect(s.made[1].stance).toBe(StanceType.Paradrop);
    s.tick(4);
    expect(s.plane.transportTrait.units).toHaveLength(1);
    s.tick();
    expect(s.made[0].tile.rx).toBe(11);
    expect(s.tick(5)).toBe(true);
    expect(s.draws).toEqual([]);
});
test('1.7c AC-7 the side follows the ammo of the plane, not the men aboard', () => {
    const s = scene();
    s.plane.rules.ammo = 99;
    s.tick(2);
    expect(s.made[1].tile.rx).toBe(11);
});
test('1.7c AC-15 a Full team arrives by chrono with its cargo aboard', () => {
    const s = scene(107, false, -1, false, '', false, true);
    const apc = s.made.find(o => o.name === 'APC');
    expect(s.made.filter(o => o.isSpawned)).toEqual([apc]);
    expect(apc.transportTrait.units).toHaveLength(2);
    expect(s.team.members).toHaveLength(3);
});
test('1.7c AC-8 full infantry cell keeps the newest man aboard', () => {
    const s = scene();
    s.game.map.getGroundObjectsOnTile = () => [{
        type: ObjectType.Terrain, rules: { getOccupiedSubCells: () => [2, 4, 3] },
    }];
    s.game.map.getTheaterType = () => 0;
    s.tick(6);
    expect(s.plane.transportTrait.units.at(-1) === s.made[1]).toBe(true);
    expect(s.draws).toHaveLength(0);
});
test('1.7c AC-8 AC-9 refused head retries, success restores five passes', () => {
    const s = scene(7, false, -1, true);
    s.tick(6);
    expect(s.plane.transportTrait.units.at(-1)).toBe(s.made[1]);
    s.tick(5, 1025);
    expect(s.task.getMission()).toBe(Mission.ParadropApproach);
    s.game.map.terrain.getPassableSpeed = () => 1;
    s.tick(8);
    expect(s.made[1].isSpawned).toBe(true);
    expect(s.task.passes).toBe(5);
});
test('1.7c AC-10 AC-14 retreat after five failed passes, no deaths', () => {
    const s = scene(7, false, -1, true);
    for (let i = 0; i < 5; i++) {
        s.tick(i ? 8 : 6);
        expect(s.tick(5, 1025)).toBe(i === 4);
    }
    s.plane.unitOrderTrait.tasks = [];
    const exit = s.plane.traits.get(UnlandableTrait);
    exit[NotifyTick.onTick](s.plane, s.game);
    s.plane.unitOrderTrait.getTasks()[0].children[1].onTick(s.plane);
    expect(s.team.members).toHaveLength(0);
    expect(s.made.slice(0, 2).every(o => o.disposed)).toBe(true);
    expect(s.deaths).toEqual([]);
});
test('1.7c AC-12 fall survives team update, then move to waypoint', () => {
    const s = scene();
    s.tick(11);
    const man = s.made[1];
    const fall = man.unitOrderTrait.tasks[0];
    s.team.update();
    expect(man.unitOrderTrait.tasks[0] === fall).toBe(true);
    for (const o of s.made.slice(0, 2)) expect(o.unitOrderTrait.tasks.shift().onTick(o)).toBe(true);
    s.team.update();
    expect(man.team).toBe(s.team);
    expect(man.unitOrderTrait.tasks[0].getMission()).toBe(Mission.Move);
});
test('1.7c AC-13 shot down', () => {
    const s = scene();
    // CrashableTrait switches to the ground zone before destroying the plane.
    s.plane.zone = s.made[0].zone;
    s.plane.transportTrait[NotifyDestroy.onDestroy](s.plane, s.game);
    expect(s.deaths.map(o => o.id)).toEqual(s.made.slice(0, 2).map(o => o.id));
});
test('1.7c AC-15 AC-16 AC-17 chrono arrival and failed search', () => {
    for (const w of [-1, 2]) {
        const s = scene(107, false, w);
        expect(s.made).toHaveLength(2);
        for (const o of s.made) {
            expect(o.tile.ry).toBe(w === 2 ? 30 : 10);
            expect(o.delay).toBe(17);
        }
        expect(s.events.filter(e => e.type === EventType.ObjectTeleport)).toHaveLength(2);
    }
    const failed = scene(107, false, -1, true);
    expect(failed.team.members).toHaveLength(0);
    expect(failed.made.every(o => o.disposed)).toBe(true);
});
test('1.7c AC-15 infantry search around the offset cell skips impassable ground', () => {
    const s = scene(107, false, -1, false, '', true);
    expect(s.made).toHaveLength(2);
    for (const man of s.made) {
        expect(Math.max(Math.abs(man.tile.rx - 11), Math.abs(man.tile.ry - 12))).toBe(1);
        expect(man.position.subCell).toBe(2);
    }
});
test('1.7c AC-16 chrono waypoint reader', () => {
    for (const [param, expected] of [['AB', 27], ['-1', -1], ['', -1], [undefined, -1]]) {
        const section = new IniFile('[Actions]\nT=1,107,1,ABC,0,0,0,0' + (param === undefined ? '' : ',' + param) + '\n').getSection('Actions');
        expect((new TriggerReader() as any).readActions(section).actions.get('T')[0].params[6]).toBe(expected);
    }
});
test('1.7c AC-18 allies get arrival', () => {
    for (const action of [7, 107]) {
        const s = scene(action);
        const event = s.events.find(e => e.type === EventType.ReinforcementArrival);
        expect(event.tile).toBe(s.target);
        expect(event.recipients).toEqual([s.owner, s.ally]);
    }
});
test('1.7c AC-22 hash coverage of plane orders', () => {
    const s = scene();
    const orders = s.plane.unitOrderTrait;
    s.task.onStart(s.plane);
    for (const change of [() => s.task.destination.ry++, () => s.task.children[0].status++, () => s.task.passes--, () => s.task.target.rx++, () => s.task.mission++, () => s.task.delay++, () => s.task.ammo = 7]) {
        const hash = orders.getHash(), debug = JSON.stringify(orders.debugGetState());
        change();
        expect(orders.getHash()).not.toBe(hash);
        expect(JSON.stringify(orders.debugGetState())).not.toBe(debug);
    }
});

const res = locateGameRes();
let engine: ReturnType<typeof loadHeadlessEngine>;
async function campaign(name: string, id: string, clear?: string) {
    const mapFile: any = loadMapFile(await (engine ??= loadHeadlessEngine(res.dir!)), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'reinforcement-paradrop',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    game.start();
    // At the start of the map the defences near the drop still stand; the mission drops the men after their fall.
    for (const o of game.getWorld().getAllObjects().filter((o: any) => o.name === clear)) game.destroyObject(o, undefined, true);
    const before = new Set(game.teams);
    game.triggers.setTriggerEnabled(id, true);
    game.triggers.forceTrigger(id, game);
    const teams = game.teams.filter((t: any) => !before.has(t));
    return { game, teams, units: teams.flatMap((t: any) => t.members) };
}

for (const [map, ac, trigger, type, count] of [
    ['all01umd', 19, '08E568DC', 'ENGINEER', 4],
    ['sov01umd', 21, '06A25F3C', 'SENGINEER', 6],
] as const) {
    test.skipIf(!res.dir)(map + ' 1.7c AC-' + ac, async () => {
        const { game, units } = await campaign(map + '.map', trigger, ac === 21 ? 'GAPILL' : undefined);
        const men = units.filter((o: any) => o.name === type);
        expect(men).toHaveLength(count);
        const team = men[0].team;
        expect(team).toBeDefined();
        const plane = men[0].owner.getOwnedObjects().find((o: any) => o.transportTrait?.units.includes(men[0]));
        expect(plane.name).toBe(game.rules.general.paradrop.paradropPlane);
        if (ac === 21) {
            const local = game.map.mapBounds.getLocalSize();
            expect(plane.tile.dy).toBeGreaterThanOrEqual(local.y + local.height);
        }
        const dropped = new Set();
        const landed = new Set();
        // The map clears local 54 as soon as it is set (090AB04C).
        let local54 = false;
        for (let i = 0; i < 4000 && landed.size < count; i++) {
            game.update();
            local54 ||= game.triggers.getLocalVariable('54');
            for (const man of men) {
                if (!man.isSpawned) continue;
                if (man.stance === StanceType.Paradrop) dropped.add(man);
                else if (dropped.has(man)) landed.add(man);
            }
        }
        expect(landed.size).toBe(count);
        if (ac === 19) {
            expect(team.members).toHaveLength(count);
            expect(men.every((o: any) => o.team === team && o.isSpawned && !o.moveTrait.isMoving())).toBe(true);
            expect(local54).toBe(true);
        }
    }, 120000);
}
test.skipIf(!res.dir)('all07smd 1.7c AC-20', async () => {
    const { game, units } = await campaign('all07smd.map', '098DB96C');
    expect(units).toHaveLength(8);
    for (const o of units) {
        expect(o.type).toBe(ObjectType.Vehicle);
        expect(o.isSpawned && game.map.isWithinBounds(o.tile)).toBe(true);
    }
}, 120000);

const local = { x: 4, y: 5, width: 80, height: 60 };
const size = { width: 100, height: 80 };
test('house edge AC-1 four reference points and truncated tie', () => {
    for (const [rx, ry, side] of [[47, 59, 0], [117, 48, 1], [107, 118, 2], [37, 128, 3], [82, 53, 0]]) {
        expect(edges.yardEdge(size, local, { rx, ry })).toBe(side);
    }
});

test('house edge AC-5 one loaded plane per entry on the launch tick', () => {
    const { game, owner, made, draws, target } = scene();
    made.length = 0;
    game.generateRandomInt = (min: number, max: number) => {
        expect(min).toBe(0);
        expect(max).toBe(19);
        draws.push(max);
        return draws.length === 1 ? 3 : 14;
    };
    const trait = new SuperWeaponsTrait();
    const type = SuperWeaponType.AmerParaDrop;
    game.rules.general.paradrop.amerParaDrop = [{ inf: 'E1', num: 2 }, { inf: 'ENGINEER', num: 2 }];
    const weapon = { rules: { type }, canFire: () => true, resetTimer() {} };
    Object.assign(owner, { superWeaponsTrait: { getAll: () => [weapon] } });
    game.getCombatants = () => [];
    game.traits = { filter: () => [] };
    trait.activateSuperWeapon(type, owner, game, target, undefined);
    expect(made).toHaveLength(0);
    trait[GameTick.onTick](game);
    const planes = made.filter(o => o.isAircraft());
    expect(planes).toHaveLength(2);
    expect(draws).toEqual([19, 19]);
    for (const [i, plane] of planes.entries()) {
        expect(plane.tile.dx).toBe(i ? 14 : 3);
        expect(plane.tile.dy).toBeGreaterThanOrEqual(40);
        expect(plane.transportTrait.units).toEqual(made.slice(i * 3, i * 3 + 2));
        expect(plane.transportTrait.units.map((o: any) => o.name)).toEqual(Array(2).fill(i ? 'ENGINEER' : 'E1'));
    }
});

function yards() {
    const rules = { buildingRules: [], infantryRules: [], vehicleRules: [], aircraftRules: [] };
    const trait = new ProductionTrait(rules, { value: false });
    const map = { tiles: {}, mapBounds: { getFullSize: () => ({ width: 200, height: 160 }), getRawLocalSize: () => local } };
    const owner: any = new Player('Americans');
    owner.production = Production.factory(owner, { ...rules, general: { maximumQueuedObjects: 5 } }, {}, [], 10);
    const yard = (rx: number, ry: number) => ({
        owner, rules: { factory: FactoryType.BuildingType }, isBuilding: () => true,
        getFoundationCenterSpot: () => ({ tile: { rx, ry } }),
    });
    return { trait, map, owner, yard };
}

test('house edge AC-1 placement, primary change and capture', () => {
    const { trait, map, owner, yard } = yards();
    const east = yard(117, 48), west = yard(37, 128);
    trait[NotifySpawn.onSpawn](east, { map });
    expect(owner.baseEdge).toBe(1);
    owner.baseEdge = 0;
    trait[NotifySpawn.onSpawn](west, { map });
    expect(owner.baseEdge).toBe(1);
    owner.production.setPrimaryFactory(west, map);
    expect(owner.baseEdge).toBe(3);
    east.owner = yards().owner;
    trait[NotifyOwnerChange.onChange](east, owner, { map });
    expect(east.owner.baseEdge).toBe(1);
    expect(owner.baseEdge).toBe(3);
});

test('house edge AC-2 no yard defaults to top', () => {
    expect(edges.houseEdge(new Player('Americans'))).toBe(0);
});

test('house edge AC-3 losing the yard keeps the last side', () => {
    const { trait, map, owner, yard } = yards();
    const south = yard(107, 118);
    trait[NotifySpawn.onSpawn](south, { map });
    trait[NotifyUnspawn.onUnspawn](south, { map });
    expect(edges.houseEdge(owner)).toBe(2);
});

test('house edge AC-4 scenario Edge takes precedence only for sides 0 through 3', () => {
    for (const edge of [-1, 0, 1, 2, 3, 4]) {
        expect(edges.houseEdge({ edge, baseEdge: 3 })).toBe(edge < 0 || edge > 3 ? 3 : edge);
    }
});

test('house edge AC-7 water under a bridge redirects to the nearest infantry cell', () => {
    const { game, owner, made, target } = scene();
    Object.assign(target, { landType: LandType.Water, onBridgeLandType: LandType.Road });
    game.map.terrain.getPassableSpeed = (t: any) => Number(t.rx === 11 && t.ry === 10);
    const effect = new ParadropEffect(1, owner as any, target, { inf: 'E1', num: 1 });
    effect.onStart(game);
    expect(made.at(-1).unitOrderTrait.getTasks()[0].getSimulationFields().slice(1, 3)).toEqual([11, 10]);
});

test('house edge AC-8 reinforcements draw from the base edge without a scenario override', () => {
    const { game, owner, made } = scene();
    Object.assign(owner, { edge: -1, baseEdge: 3 });
    const type = game.teams[0].type;
    type.useTransportOrigin = false;
    reinforce(game, type);
    expect(made.at(-1).tile.dx).toBeLessThan(0);
});

test('house edge AC-8 the reinforcement plane retreats to the current house side', () => {
    const { game, plane, owner, draws } = scene();
    Object.assign(owner, { edge: -1, baseEdge: 3 });
    plane.unitOrderTrait.tasks = [];
    const exit = plane.traits.get(UnlandableTrait);
    exit.setEnabled(true);
    exit[NotifyTick.onTick](plane, game);
    const tile = plane.unitOrderTrait.getTasks()[0].children[0].targetTile;
    expect([-1, -2]).toContain(tile.dx);
    expect(draws).toEqual([39]);
});

test('house edge AC-1 capture respects the primary yard until DeployOrder selects the captured yard', () => {
    const { trait, map, owner, yard } = yards();
    const east = yard(117, 48), west = yards().yard(37, 128);
    trait[NotifySpawn.onSpawn](east, { map });
    trait[NotifySpawn.onSpawn](west, { map });
    const previous = west.owner;
    west.owner = owner;
    owner.baseEdge = 0;
    trait[NotifyOwnerChange.onChange](west, previous, { map });
    expect(owner.baseEdge).toBe(1);
    const order = new DeployOrder({ map, events: { dispatch() {} } }, false);
    order.sourceObject = west;
    order.onAdd([], false);
    expect(owner.production.getPrimaryFactory(FactoryType.BuildingType)).toBe(west);
    expect(owner.baseEdge).toBe(3);
});

test('house edge AC-3 automatic succession preserves the lost yard edge until another build', () => {
    const { trait, map, owner, yard } = yards();
    const east = yard(117, 48), west = yard(37, 128);
    for (const building of [east, west]) {
        owner.buildings.add(building);
        trait[NotifySpawn.onSpawn](building, { map });
    }
    owner.buildings.delete(east);
    trait[NotifyUnspawn.onUnspawn](east, { map });
    expect(owner.production.getPrimaryFactory(FactoryType.BuildingType)).toBe(west);
    expect(owner.baseEdge).toBe(1);
    trait[NotifySpawn.onSpawn](yard(107, 118), { map });
    expect(owner.baseEdge).toBe(3);
});

for (const water of [false, true]) {
    test('house edge AC-7 keep ' + (water ? 'water when nearest infantry cell is water' : 'land even when blocked'), () => {
        const { game, owner, target, made } = scene();
        Object.assign(target, { landType: water ? LandType.Water : LandType.Road });
        const cell = game.map.tiles.getByMapCoords;
        game.map.tiles.getByMapCoords = (x: number, y: number) => ({
            ...cell(x, y), landType: water ? LandType.Water : LandType.Road,
        });
        game.map.terrain.getPassableSpeed = (t: any) => Number(t.rx === 11 && t.ry === 10);
        new ParadropEffect(1, owner as any, target, { inf: 'E1', num: 1 }).onStart(game);
        expect(made.at(-1).unitOrderTrait.getTasks()[0].getSimulationFields().slice(1, 3)).toEqual([10, 10]);
    });
}

test('house edge AC-12 bottom reinforcement faces north', () => {
    const { plane } = scene(7, true);
    expect(plane.tile.dy).toBe(40);
    expect(plane.direction).toBe(0);
});

test('house edge AC-12 bottom paradrop faces north', () => {
    const { game, owner, target, made } = scene();
    new ParadropEffect(1, owner as any, target, { inf: 'E1', num: 1 }).onStart(game);
    expect(made.at(-1).tile.dy).toBe(40);
    expect(made.at(-1).direction).toBe(0);
});

test.skipIf(!res.dir)('house edge AC-6 superweapon plane drops its cargo and leaves the map', async () => {
    const { game, units } = await campaign('all01umd.map', '08E568DC');
    const owner = units[0].owner;
    const transport = owner.getOwnedObjects().find((o: any) => o.transportTrait?.units.includes(units[0]));
    const target = transport.unitOrderTrait.getTasks()[0].target;
    const before = new Set(owner.getOwnedObjects());
    new ParadropEffect(SuperWeaponType.AmerParaDrop, owner, target, { inf: 'E1', num: 1 }).onStart(game);
    const plane = owner.getOwnedObjects().find((o: any) => !before.has(o) && o.isAircraft());
    const man = plane.transportTrait.units[0];
    let dropped = false;
    let leftMap = false;
    for (let i = 0; i < 4000 && plane.isSpawned; i++) {
        game.update();
        dropped ||= man.isSpawned && man.stance === StanceType.Paradrop;
        leftMap ||= dropped && !game.map.isWithinBounds(plane.tile);
    }
    expect(dropped).toBe(true);
    expect(leftMap).toBe(true);
    expect(plane.isSpawned).toBe(false);
    expect(owner.getOwnedObjects(true).includes(plane)).toBe(false);
    expect(game.getWorld().getAllObjects().includes(plane)).toBe(false);
}, 120000);
