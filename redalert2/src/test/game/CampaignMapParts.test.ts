import { expect, spyOn, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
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

function fixture() {
    const objects: any[] = [], events: any[] = [], updates: string[] = [];
    const house = { name: 'Base', country: { id: 3 }, getOwnedObjects: () => objects.filter(o => o.owner === house), powerTrait: {
        updateFrom: (obj: any, mode: string) => updates.push(mode + obj.rules.power),
    } };
    const other = { name: 'Army', country: { id: 4 }, getOwnedObjects: () => objects.filter(o => o.owner === other) };
    const tile = (rx: number, ry: number) => ({ rx, ry });
    const map = {
        tiles: { getByMapCoords: tile }, getTags: () => [],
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
    return { game, house, other, objects, events, updates, add, fire };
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
