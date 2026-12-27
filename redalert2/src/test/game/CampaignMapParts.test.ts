import { expect, spyOn, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { ConstructionWorker } from '@/game/ConstructionWorker';
import { TileOccupation } from '@/game/map/TileOccupation';
import { LandType } from '@/game/type/LandType';
import { Terrain } from '@/game/map/Terrain';
import { TileCollection } from '@/game/map/TileCollection';
import { MovementZone } from '@/game/type/MovementZone';
import { TerrainType } from '@/engine/type/TerrainType';
import { FreeUnitTrait } from '@/game/gameobject/trait/FreeUnitTrait';
import { Game } from '@/game/Game';
import { Traits } from '@/game/Traits';
import { Warhead } from '@/game/Warhead';
import { PowerTrait } from '@/game/trait/PowerTrait';
import { Building, BuildStatus } from '@/game/gameobject/Building';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { ObjectType } from '@/engine/type/ObjectType';
import { MapBounds } from '@/game/map/MapBounds';
import { ResizePlayerViewExecutor } from '@/game/trigger/executor/ResizePlayerViewExecutor';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { SpeedType } from '@/game/type/SpeedType';
import { MapApi } from '@/game/api/MapApi';
import { MatchAwarenessImpl } from '@/game/ai/thirdpartbot/builtIn/bot/logic/awareness';

function fixture() {
    const objects: any[] = [], events: any[] = [], updates: string[] = [];
    const house = { name: 'Base', country: { id: 3 }, getOwnedObjects: () => objects.filter(o => o.owner === house), powerTrait: {
        updateFrom: (obj: any, mode: string) => updates.push(mode + obj.rules.power),
    } };
    const other = { name: 'Army', country: { id: 4 }, getOwnedObjects: () => objects.filter(o => o.owner === other) };
    const tile = (rx: number, ry: number) => ({ rx, ry });
    const map = {
        isWithinBounds: () => true, tiles: { getByMapCoords: tile }, getTags: () => [],
        getTileAtWaypoint: (id: number) => id === 478 ? tile(20, 20) : undefined,
        getGroundObjectsOnTile: (t: any) => objects.filter(o => o.tile.rx === t.rx && o.tile.ry === t.ry),
        mapBounds: { isWithinBounds: () => true },
        tileOccupation: { getBridgeOnTile: () => undefined, occupyTileRange() {} },
        technosByTile: { add() {} },
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
    };
    const game: any = Object.assign(Object.create(Game.prototype), {
        map, isCampaign: true, startingBuildings: new Map(), traits: new Traits(),
        generateRandomInt: () => 0,
        world: { getAllObjects: () => [...objects].reverse(), spawnObject: (o: any) => objects.push(o) },
        events: { dispatch: (e: any) => events.push(e) }, updatableObjects: new Set(),
        playerList: { getAll: () => [house, other] },
        houseProduction: { recalculate: (p: any) => updates.push('tech ' + p.name) },
        rules: { combatDamage: { c4Warhead: 'C4' }, getWarhead: (name: string) => ({ name }) },
        art: { getObject: () => ({ foundation: { width: 1, height: 1 } }) },
        validateMapObjectRulesAndArt: () => true,
        getConstructionWorker: () => ({
            canPlaceAt: (_: string, t: any, options: any) =>
                !map.getGroundObjectsOnTile(t).some(o => !options.ignoreObjects?.includes(o)),
        }),
        changeObjectOwner: (o: any, p: any) => o.owner = p,
        createObject: (_: ObjectType, name: string) => make('building', name),
    });
    game.traits.add(new PowerTrait());
    function make(kind: string, name = kind) {
        const o: any = {
            id: objects.length + 1, owner: house, name, traits: new Traits(), cachedTraits: { tick: [] },
            rules: { power: kind === 'building' ? 50 : 0 }, art: { foundationCenter: { x: 0, y: 0 } },
            position: {
                tile: tile(1, 1), desiredSubCell: 0,
                set subCell(value: number) { this.desiredSubCell = value; },
                get subCell() { return this.desiredSubCell; },
            },
            get tile() { return this.position.tile; },
            isBuilding: () => kind === 'building', isVehicle: () => kind === 'tank',
            isUnit: () => kind !== 'building', isOverlay: () => false,
            isInfantry: () => kind === 'soldier', isTechno: () => true, isTerrain: () => false,
            isProjectile: () => false, isDebris: () => false, isSpawned: true,
            warpedOutTrait: { isActive: () => false },
            placeFinished: Building.prototype.placeFinished, onSpawn() {}, resetGuardModeToIdle() {},
            dispose() { this.isDisposed = true; },
        };
        o.healthTrait = new HealthTrait(300, o, .5, .2);
        o.moveTrait = new MoveTrait(o, map.tileOccupation as any);
        o.moveTrait.handleTileChange = () => {};
        o.orders = new UnitOrderTrait(o);
        o.traits.add(o.orders);
        return o;
    }
    function add(kind: string) {
        const o = make(kind);
        objects.push(o);
        return o;
    }
    function fire(type: number, value = '3') {
        const action = { type, params: [0, value, 0, 0, 0, 0, 478] };
        const executor: any = new TriggerExecutorFactory().create(action, {});
        executor.execute(game, [], { house, eventHouse: other });
    }
    return { game, house, other, objects, events, updates, add, make, fire };
}

test('map parts AC-1..5 reverse creation order, skip cargo and clear old orders', () => {
    const { add, other, fire, events } = fixture();
    const units = ['tank','soldier','soldier','tank','tank'].map(add);
    const passenger = add('soldier');
    passenger.limboData = { transport: units[4] };
    const enemy = add('tank');
    enemy.owner = other;
    units[4].orders.orders.push({});
    units[4].orders.tasks.push({});
    fire(128);
    expect(units.map(o => [o.tile.rx, o.tile.ry])).toEqual([[19,20],[19,19],[20,19],[21,19],[20,20]]);
    expect(passenger.limboData.transport).toBe(units[4]);
    expect([passenger.tile.rx, enemy.tile.rx]).toEqual([1,1]);
    expect(units[4].orders.orders).toHaveLength(0);
    expect(units[4].orders.hasTasks()).toBe(false);
    expect(events).toHaveLength(5);
});

test('map parts AC-3 a later soldier skips the cell closed only to vehicles', () => {
    const { game, add, fire } = fixture();
    const soldier = add('soldier'), tank = add('tank');
    game.map.terrain.getPassableSpeed = (t: any, _: any, foot: boolean) => foot || t.ry !== 20 ? 1 : 0;
    fire(128);
    expect([tank.tile, soldier.tile]).toEqual([{rx:21,ry:19},{rx:20,ry:19}]);
});

test('map parts AC-3 a failed transfer leaves the cell for the next unit', () => {
    const { add, fire } = fixture();
    const next = add('tank'), busy = add('soldier');
    busy.warpedOutTrait = { isActive: () => true };
    fire(128);
    expect([busy.tile.rx, next.tile.rx]).toEqual([1,20]);
});

test('map parts AC-1 the scenario draw rotates the free infantry subcells', () => {
    const { game, add, fire, other } = fixture();
    const soldier = add('soldier'), resident = add('soldier');
    resident.owner = other;
    resident.position = { tile: { rx: 20, ry: 20 }, desiredSubCell: 3 };
    const draws: number[][] = [];
    game.generateRandomInt = (min: number, max: number) => {
        draws.push([min, max]);
        return 2;
    };
    fire(128);
    expect(soldier.position.subCell).toBe(4);
    expect(draws).toEqual([[0, 3]]);
});

test('map parts AC-3 index 350 is the last offer', () => {
    const { game, add, fire } = fixture();
    const old = add('tank'), recent = add('tank');
    let offers = 0;
    game.map.terrain.getPassableSpeed = () => ++offers === 351 ? 1 : 0;
    fire(128);
    expect(recent.tile).toEqual({ rx: 29, ry: 15 });
    expect(offers).toBe(351);
    expect(old.tile.rx).toBe(1);
});

test('map parts AC-6..7 place a finished plant once with power and production notifications', () => {
    const { objects, updates, fire, house } = fixture();
    fire(125, 'NAPOWR');
    fire(125, 'NAPOWR');
    expect(objects).toHaveLength(1);
    expect(objects[0].name).toBe('NAPOWR');
    expect(objects[0].owner).toBe(house);
    expect(objects[0].tile).toEqual({rx:20,ry:20});
    expect(objects[0]._buildStatus).toBe(BuildStatus.Ready);
    expect(updates).toEqual(['add50', 'tech Base']);
});

test('map parts AC-8..9 restore the original house in reverse map order and heal survivors', () => {
    const { game, objects, fire } = fixture();
    game.createInitialMapTechnos(['A','B','C'].map((name, i) => ({
        owner: 'Army', type: ObjectType.Building, name, rx: 10+i, ry: 4, health: 128,
        isStructure: () => true, isVehicle: () => false, isInfantry: () => false, isAircraft: () => false,
    })));
    objects.splice(1);
    fire(130, '4');
    expect(objects.map(o => [o.name, o.tile.rx, o.owner.name, o.healthTrait.getHitPoints()]))
        .toEqual([['A',10,'Army',300],['C',12,'Army',300],['B',11,'Army',300]]);
});

test('map parts AC-6 mobile occupants leave before placement and return in reverse order', () => {
    const { game, add, fire, objects } = fixture();
    const log: number[] = [];
    game.limboObject = (o: any) => { log.push(-o.id); o.isSpawned = false; };
    game.unlimboObject = (o: any, tile: any) => {
        expect(objects[2].name).toBe('NAPOWR');
        log.push(o.id);
        o.isSpawned = true;
        o.position.tile = tile;
    };
    for (const o of [add('soldier'), add('soldier')]) o.position.tile = { rx: 20, ry: 20 };
    fire(125, 'NAPOWR');
    expect(log).toEqual([-1,-2,2,1]);
    expect(objects[0].tile).not.toEqual(objects[2].tile);
});

test('map parts AC-6 a path reservation outside the foundation does not lift its owner', () => {
    const { game, add, fire, objects } = fixture();
    const approaching = add('tank');
    game.map.getGroundObjectsOnTile = () => [approaching];
    game.limboObject = () => { throw new Error('lifted a remote unit'); };
    fire(125, 'NAPOWR');
    expect(objects[1].name).toBe('NAPOWR');
    expect(approaching.tile).toEqual({ rx: 1, ry: 1 });
});

for (const [type, ids] of [[120,[1,4]], [121,[2,5]], [122,[3]]] as const) {
    test('map parts AC-10..13 ordered C4 hits and release for ' + type, () => {
        const { add, fire, other } = fixture();
        const units = ['building','tank','tank','building','soldier','tank','soldier'].map(add);
        units[2].rules.naval = units[3].rules.naval = true;
        units[5].limboData = {};
        units[6].mindControllableTrait = { getOriginalOwner: () => other };
        const held = add(type === 120 ? 'building' : 'tank');
        held.rules.naval = type === 122;
        held.mindControllableTrait = { getOriginalOwner: () => other };
        const log: string[] = [];
        const controller = units[ids[0]-1];
        controller.mindControllerTrait = { releaseAll() { units[6].owner = other; log.push('release'); } };
        const kill = spyOn(Warhead.prototype, 'killTarget').mockImplementation(function(this: Warhead, o: any) {
            expect(o.healthTrait.getHitPoints()).toBe(0);
            log.push(this.rules.name + ':' + o.id);
            o.isDestroyed = true;
        });
        try {
            fire(type);
            expect(log).toEqual(['release', ...ids.map(id => 'C4:' + id)]);
            expect(units[6].owner).toBe(other);
        } finally { kill.mockRestore(); }
    });
}

test('map parts AC-11 test limbo at the turn of each object and visit new survivors', () => {
    const { game, add, fire, objects } = fixture();
    const first = add('tank'), passenger = add('soldier');
    add('tank');
    passenger.limboData = {};
    game.world.getAllObjects = () => objects.filter(o => !o.limboData);
    const ids: number[] = [];
    const kill = spyOn(Warhead.prototype, 'killTarget').mockImplementation((obj: any) => {
        ids.push(obj.id);
        obj.isDestroyed = true;
        if (obj === first) {
            passenger.limboData = undefined;
            add('soldier');
        }
    });
    try {
        fire(121);
        expect(ids).toEqual([1,2,3,4]);
    } finally { kill.mockRestore(); }
});

function placementFixture() {
    const base = fixture();
    const { game, house, objects, make } = base;
    const cells = Array.from({ length: 25 }, (_, i) => ({
        rx: 19 + i % 5, ry: 19 + Math.floor(i / 5), z: 0, rampType: 0,
        terrainType: TerrainType.Clear, landType: LandType.Clear,
    }));
    const tiles = {
        getAll: () => cells,
        getByMapCoords: (x: number, y: number) => cells.find(t => t.rx === x && t.ry === y),
        getInRectangle: (pos: any, size: any) => cells.filter(t =>
            t.rx >= pos.rx && t.rx < pos.rx + size.width && t.ry >= pos.ry && t.ry < pos.ry + size.height),
    };
    const occupation = new TileOccupation(tiles);
    const tile = tiles.getByMapCoords(20, 20)!;
    Object.assign(game.map, {
        tiles, tileOccupation: occupation, isWithinBounds: () => true, getTileAtWaypoint: () => tile,
        getGroundObjectsOnTile: occupation.getGroundObjectsOnTile.bind(occupation),
        getObjectsOnTile: occupation.getObjectsOnTile.bind(occupation),
    });
    game.map.technosByTile.remove = () => {};
    game.map.terrain.invalidateTiles = () => {};
    game.unitSelection = { cleanupUnit() {} };
    game.world.removeObject = (o: any) => objects.splice(objects.indexOf(o), 1);
    game.events.subscribe = () => () => {};
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    Object.assign(house, { removeOwnedObject() {}, addUnitsLost() {} });
    Object.assign(game.rules, {
        getBuilding: () => ({}), getLandRules: (land: LandType) => ({ buildable: land === LandType.Clear }),
        hasObject: (name: string, type: ObjectType) => name === 'HARV' && type === ObjectType.Vehicle,
        getObject: (name: string) => ({ name }),
    });
    const worker = new ConstructionWorker(house as any, game.rules, game.art, game.map, game);
    game.getConstructionWorker = () => worker;
    const single = { width: 1, height: 1 };
    game.art.getObject = () => ({ foundation: { width: 2, height: 2 } });
    function create(kind: string, name: string) {
        const o = make(kind, name);
        o.getFoundation = () => o.isBuilding() && !o.wallTrait ? game.art.getObject().foundation : single;
        o.isSmudge = () => false;
        o.onDestroy = o.onUnspawn = () => {};
        if (name === 'NAREFN') {
            o.rules.freeUnit = 'HARV';
            o.traits.add(new FreeUnitTrait());
        }
        return o;
    }
    game.createObject = (_: ObjectType, name: string) => create('building', name);
    game.createUnitForPlayer = (rules: any, owner: any) => Object.assign(create('tank', rules.name), { owner });
    return { ...base, create, tile, occupation };
}

test('map parts AC-9 replace LeaveRubble remains at the starting cell', () => {
    const { game, house, fire, tile, objects, occupation, create } = placementFixture();
    const old = create('building', 'HOUSE');
    old.rules.leaveRubble = true;
    game.spawnObject(old, tile);
    game.destroyObject(old, undefined, true);
    expect(occupation.isTileOccupiedBy(tile, old)).toBe(true);
    game.startingBuildings.set(house, [{ name: old.name, rx: 20, ry: 20 }]);
    fire(130);
    expect(objects.map(o => o.name)).toEqual(['HOUSE']);
    expect(objects[0]).not.toBe(old);
    expect(occupation.getGroundObjectsOnTile(tile)).toEqual([objects[0]]);
});

for (const wall of [false, true]) {
    test('map parts AC-6 clear foundation before placement over ' + (wall ? 'wall' : 'ore'), () => {
        const { game, fire, objects, create } = placementFixture();
        const cell = game.map.tiles.getByMapCoords(21, 21);
        const o = create('building', wall ? 'NAWALL' : 'ORE');
        if (wall) {
            o.rules.wall = true;
            o.wallTrait = {};
        } else {
            o.isOverlay = o.isTiberium = () => true;
            o.isBuilding = o.isTechno = o.isBridge = () => false;
        }
        game.spawnObject(o, cell);
        expect(cell.landType).toBe(wall ? LandType.Wall : LandType.Tiberium);
        fire(125, 'NAPOWR');
        expect(objects.map(obj => obj.name)).toEqual(['NAPOWR']);
        expect(cell.landType).toBe(LandType.Clear);
    });
}

for (const action of [125, 130]) {
    test('map parts AC-6..9 NAREFN supplies one harvester for ' + action, () => {
        const { game, fire, house, objects } = placementFixture();
        game.startingBuildings.set(house, [{ name: 'NAREFN', rx: 20, ry: 20 }]);
        fire(action, action === 125 ? 'NAREFN' : '3');
        expect(objects.map(o => o.name)).toEqual(['NAREFN', 'HARV']);
        expect(objects[1].owner).toBe(house);
        fire(130);
        expect(objects).toHaveLength(2);
    });
}

test('map parts AC-10 action 120 spares a placed wall', () => {
    const { add, fire } = fixture();
    const wall = add('building');
    wall.wallTrait = {};
    const plant = add('building');
    const hits: number[] = [];
    const kill = spyOn(Warhead.prototype, 'killTarget').mockImplementation((o: any) => { hits.push(o.id); });
    try {
        fire(120);
        expect(hits).toEqual([plant.id]);
    } finally { kill.mockRestore(); }
});

test('sov06lmd AC-6..9 build NAREFN over ore and restore it from rubble', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } =
        await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const name = 'sov06lmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), localPlayerName: mapFile.basic.player,
        gameId: 'campaign-map-parts-test', timestamp: 1765670400000,
    });
    try {
        game.start();
        const house = game.getPlayerByName('Russians');
        const worker = game.getConstructionWorker(house);
        const options = { normalizedTile: true, ignoreShroud: true, ignoreAdjacent: true };
        const tile = game.map.tiles.getAll().find((t: any) => {
            if (!worker.canPlaceAt('NAREFN', t, options)) return false;
            const area = game.map.tiles.getInRectangle({ rx: t.rx - 1, ry: t.ry - 1 }, { width: 5, height: 5 });
            return area.length === 25 && area.every((c: any) => c.landType === LandType.Clear &&
                c.z === t.z && game.map.isWithinBounds(c) && !game.map.getGroundObjectsOnTile(c).length);
        });
        expect(tile).toBeDefined();
        const ore = game.createObject(ObjectType.Overlay, 'TIB01');
        ore.overlayId = 102;
        ore.value = 5;
        game.spawnObject(ore, tile);
        expect(tile.landType).toBe(LandType.Tiberium);
        const miners = () => house.getOwnedObjects().filter((o: any) => o.name === 'HARV').length;
        const before = miners();
        const fire = (type: number, value: string) => {
            const action = { type, params: [0, value, 0, 0, 0, 0, 478] };
            const executor: any = new TriggerExecutorFactory().create(action, {});
            executor.execute(game, [], { house, eventHouse: house });
        };
        const waypoint = spyOn(game.map, 'getTileAtWaypoint').mockReturnValue(tile);
        try { fire(125, 'NAREFN'); } finally { waypoint.mockRestore(); }
        const refinery = () => game.map.getGroundObjectsOnTile(tile).find((o: any) => o.name === 'NAREFN');
        const first = refinery();
        expect(first.owner).toBe(house);
        expect(ore.isDestroyed).toBe(true);
        expect(miners()).toBe(before + 1);
        // Give only this instance LeaveRubble so the same cell exercises both actions.
        first.rules = Object.assign(Object.create(first.rules), { leaveRubble: true });
        game.destroyObject(first, undefined, true);
        expect(refinery()).toBe(first);
        game.startingBuildings.set(house, [{ name: 'NAREFN', rx: tile.rx, ry: tile.ry }]);
        fire(130, '8997');
        expect(game.world.hasObjectId(first.id)).toBe(false);
        expect(refinery().owner).toBe(house);
        expect(miners()).toBe(before + 2);
    } finally { game.dispose(); }
}, 120000);

function resizeScene() {
    const bounds = new MapBounds().fromMapFile({
        fullSize: { width: 58, height: 140 },
        localSize: { x: 4, y: 0, width: 52, height: 90 },
    }, { getCutoffTileHeight: () => 9 });
    const units = [40, 230].map((dy, i) => ({
        isTechno: () => true, tile: { dx: 20, dy, z: 0 }, inPlayfield: i === 0,
        owner: { isAi: false }, isSpawned: true, isBuilding: () => false,
    }));
    const map = { mapBounds: bounds, isWithinBounds: bounds.isWithinBounds.bind(bounds) };
    const seen: unknown[] = [];
    function resize(...rect: number[]) {
        new ResizePlayerViewExecutor({ params: [0, 0, ...rect] }, {}).execute({
            map, world: { getAllObjects: () => units }, getLimboObjects: () => [],
            mapShroudTrait: { revealSight: (unit: unknown) => seen.push(unit) },
        });
    }
    return { bounds, units, resize, seen };
}

test('map parts AC-18 move the limits twice across the old edge', () => {
    const { resize, bounds } = resizeScene();
    resize(4, 104, 54, 33);
    expect(bounds.getRawLocalSize()).toEqual({ x: 4, y: 104, width: 52, height: 30 });
    resize(4, 5, 52, 84);
    expect(bounds.getRawLocalSize()).toEqual({ x: 4, y: 5, width: 52, height: 84 });
});

test('map parts AC-19 clip action 40 separately from map load', () => {
    const { resize, bounds } = resizeScene();
    expect(bounds.getRawLocalSize().y).toBe(0);
    resize(-3, -1, 80, 180);
    expect(bounds.getRawLocalSize()).toEqual({ x: 2, y: 2, width: 54, height: 132 });
});

test('map parts AC-20 reset both marks from current cells', () => {
    const { resize, units } = resizeScene();
    resize(4, 104, 54, 33);
    expect(units.map(u => u.inPlayfield)).toEqual([false, true]);
});

test('map parts AC-20 sight comes from the human unit that entered', () => {
    const { resize, units, seen } = resizeScene();
    resize(4, 104, 54, 33);
    expect(seen).toEqual([units[1]]);
});

test('map parts AC-20 include a passenger outside the world list', () => {
    const { bounds } = resizeScene();
    const passenger = { tile: { dx: 20, dy: 40, z: 0 }, isTechno: () => true, inPlayfield: true };
    new ResizePlayerViewExecutor({ params: [0, 0, 4, 104, 54, 33] }, {}).execute({
        map: { mapBounds: bounds, isWithinBounds: bounds.isWithinBounds.bind(bounds) },
        world: { getAllObjects: () => [] }, getLimboObjects: () => [passenger],
    });
    expect(passenger.inPlayfield).toBe(false);
});

test('map parts AC-20 teleport sets the mark on entry and keeps it on exit', () => {
    const { game, add, fire } = fixture();
    const tank = add('tank');
    tank.inPlayfield = false;
    const outside = tank.tile;
    game.map.isWithinBounds = (tile: any) => tile !== outside;
    fire(128);
    expect(tank.inPlayfield).toBe(true);
    tank.moveTrait.teleportUnitToTile(outside, undefined, tank.tile, false, game);
    expect(tank.inPlayfield).toBe(true);
});

test('map parts AC-20 unlimbo recomputes the mark in both directions', () => {
    const { game, create, tile } = placementFixture();
    game.map.isWithinBounds = (cell: any) => cell === tile;
    for (const inside of [true, false]) {
        const tank = create('tank', 'MTNK');
        tank.inPlayfield = !inside;
        tank.limboData = {};
        game.unlimboObject(tank, inside ? tile : tank.tile);
        expect(tank.inPlayfield).toBe(inside);
    }
});

test('map parts AC-21 a forced start can return through each of eight neighbours', () => {
    const cells = Array.from({ length: 9 }, (_, id) => ({
        id: String(id), rx: 10 + id % 3, ry: 10 + Math.floor(id / 3), z: 0,
    }));
    const tiles = {
        forEach: cells.forEach.bind(cells),
        getByMapCoords: (x: number, y: number) => cells.find(t => t.rx === x && t.ry === y),
        getNeighbourTile: TileCollection.prototype.getNeighbourTile,
    };
    const event = { subscribe() {} };
    const start = cells[4];
    const terrain = new Terrain(tiles as any, undefined, { onLocalResize: event } as any,
        { onChange: event, getBridgeOnTile: () => undefined } as any, {} as any);
    terrain.getPassableSpeed = tile => tile.id === start.id ? 0 : 1;
    const lengths = cells.filter(t => t !== start).map(end =>
        terrain.computePath(SpeedType.Track, false, start as any, false, end as any, false).length);
    expect(lengths).toEqual(Array(8).fill(2));
});

function edgePath(team?: object, outsideTarget = false, movementZone?: MovementZone, inPlayfield = true) {
    const tile = { z: 0 };
    const start = {}; // The unit stands inside, only its target lies outside.
    const map = {
        mapBounds: { isWithinBounds: () => false },
        getTileAtWaypoint: (id: number) => id === 7 ? tile : undefined,
        isWithinBounds: (t: object) => t === start,
        getObjectsOnTile: () => [],
        getGroundObjectsOnTile: () => [],
        terrain: { computePath: (...args: any[]) => args[6].allowOffMap ? [{ tile }] : [] },
    };
    const unit = { team, tile: start, moveTrait: {}, inPlayfield, rules: { movementZone, speedType: SpeedType.Track },
        isInfantry: () => false, isVehicle: () => true };
    const task = new MoveTask({ map } as any, tile as any, false);
    if (!outsideTarget) return task['computeGroundPath'](unit as any).path.length;
    task['computePath'](unit as any, {} as any);
    return task['path']!.length;
}

test('map parts AC-21 a running team drives to an outside waypoint', () => {
    expect(edgePath({ isRunning: true, cursor: 0,
        type: { script: { lines: [{ action: 3, argument: 7 }] } } })).toBe(1);
});

test('map parts AC-21 accept the outside tile as the move target', () => {
    expect(edgePath({ isRunning: true, cursor: 0,
        type: { script: { lines: [{ action: 3, argument: 7 }] } } }, true)).toBe(1);
});

test('map parts AC-21 Fly follows the outside waypoint on line 3', () => {
    expect(edgePath({ isRunning: true, cursor: 0,
        type: { script: { lines: [{ action: 3, argument: 7 }] } } }, true, MovementZone.Fly)).toBe(2);
});

test('map parts AC-22 Fly needs a script to target an outside cell even before entry', () => {
    expect(edgePath(undefined, true, MovementZone.Fly, false)).toBe(0);
});

test('map parts AC-22 the same cell stops a drive without a team', () => {
    expect(edgePath()).toBe(0);
});

test('map parts AC-18 bot scans the new sectors and building space', () => {
    const { bounds, resize } = resizeScene();
    const tiles = {
        getMapSize: () => ({ width: 32, height: 32 }),
        getByMapCoords: () => undefined,
        getInRectangle: () => [40, 230].map((dy, i) => ({ rx: 8, ry: 8 + 16 * i, dx: 20, dy, z: 0 })),
    };
    const mapApi = new MapApi({ map: { tiles, mapBounds: bounds, startingLocations: [] } } as any);
    const bot = new MatchAwarenessImpl({ mapApi } as any, { startLocation: { x: 8, y: 8 } } as any, null, {} as any, () => {});
    const sectors = bot.getSectorCache();
    const space = bot.getBuildSpaceCache();
    resize(4, 104, 54, 33);
    expect(bot.getSectorCache() !== sectors && bot.getBuildSpaceCache() !== space).toBe(true);
});
