import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { EntityIntersectHelper } from '@/engine/util/EntityIntersectHelper';
import { Game } from '@/game/Game';
import { GameEventBus } from '@/game/GameEventBus';
import { Building } from '@/game/gameobject/Building';
import { PoweredTrait } from '@/game/gameobject/trait/PoweredTrait';
import { PowerTrait } from '@/game/player/trait/PowerTrait';
import { Minimap } from '@/gui/screen/game/component/Minimap';
import { MinimapModel } from '@/engine/renderable/entity/map/MinimapModel';
import { EventType } from '@/game/event/EventType';
import { Color, Object3D } from 'three';
import { Player } from '@/game/Player';
import { SharedDetectCloakTrait } from '@/game/trait/SharedDetectCloakTrait';
import { NotifySpawn } from '@/game/trait/interface/NotifySpawn';
import { NotifyTileChange } from '@/game/trait/interface/NotifyTileChange';
import { NotifyOwnerChange } from '@/game/trait/interface/NotifyOwnerChange';
import { NotifyUnspawn } from '@/game/trait/interface/NotifyUnspawn';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { CloakableTrait, CloakState } from '@/game/gameobject/trait/CloakableTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ObjectCloakPlugin } from '@/engine/renderable/entity/plugin/ObjectCloakPlugin';
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectType } from '@/engine/type/ObjectType';
import { evaluateCandidate } from '@/game/team/greatestThreat';
import { LandType } from '@/game/type/LandType';
import { CloakSensorMap } from '@/game/player/CloakSensorMap';
import { locateGameRes } from '@/test/support/headlessGame';

const at = (rx: number, ry = 30) => ({ rx, ry });
const tiles = {
    getMapSize: () => ({ width: 64 }),
    getByMapCoords: (x: number, y: number) => x >= 0 && y >= 0 && x < 64 && y < 64 ? at(x, y) : undefined,
    getAllNeighbourTiles: () => [at(31, 31)],
};

function fixture() {
    const trait = new SharedDetectCloakTrait();
    const a = new Player('A'), b = new Player('B'), enemy = new Player('E');
    const houses = [a, b, enemy];
    const nearby: any[] = [], radar: any[] = [], events: any[] = [];
    const game: any = {
        currentTick: 0, localPlayer: a, getAllPlayers: () => houses,
        rules: { audioVisual: { conditionRed: 0.25 } },
        events: { dispatch: (e: any) => events.push(e) },
        map: { tiles, isWithinBounds: () => true, tileOccupation: { getObjectsOnTile: () => nearby } },
        alliances: { isAlliedWith: () => false, haveSharedIntel: (h: Player, o: Player) => h === o, getAllies: () => [b] },
        areFriendly: (x: any, y: any) => x.owner === y.owner, isAlliedWithObject: Game.prototype.isAlliedWithObject,
        traits: { get: () => ({ addEventForPlayer: (_: any, p: Player) => radar.push(p.name) }) },
    };
    const unit = (owner: Player, x: number) => ({
        isSpawned: true, id: x, owner, tile: at(x), rules: { sensorsSight: 8, cloakingSpeed: 1, navalTargeting: 0, landTargeting: 0 },
        isTechno: () => true, isBuilding: () => false, isVehicle: () => true, isUnit: () => true,
        isInfantry: () => false, isAircraft: () => false, zone: ZoneType.Ground, healthTrait: { health: 100 },
    });
    const squid: any = unit(enemy, 30);
    const cloak = squid.cloakableTrait = new CloakableTrait(squid, 0, 9, true);
    function hide() {
        cloak.cloak(game);
        for (let i = 0; i < 5; i++) {
            game.currentTick++;
            cloak[NotifyTick.onTick](squid, game);
        }
    }
    return { a, b, enemy, houses, trait, squid, cloak, hide, unit, game, nearby, radar, events };
}

for (const forward of [true, false]) {
    test(`small AC-6 one-way ally from ${forward ? 'detector' : 'target'}`, () => {
        const { a, enemy, trait, squid, cloak, hide, unit, game, nearby, radar } = fixture();
        game.alliances.isAlliedWith = (x: Player, y: Player) =>
            forward ? x === a && y === enemy : x === enemy && y === a;
        hide();
        nearby.push({ ...unit(a, 31), sensorsTrait: {} });
        trait[NotifyTileChange.onTileChange](squid, game, at(29));
        expect(cloak.isCloaked()).toBe(forward);
        expect(radar).toEqual(forward ? [] : ['A', 'B']);
    });
}

test('small AC-5 crate death removes the disc before the remaining tile callbacks', () => {
    const { a, game, unit, trait } = fixture();
    const map = sensors(a);
    const dest = unit(a, 25);
    trait[NotifySpawn.onSpawn](dest, game);
    expect(map.senses(dest.tile)).toBe(true);
    dest.tile = at(40);
    dest.isSpawned = false;
    trait[NotifyUnspawn.onUnspawn](dest, game);
    expect(map.debugGetState()).toEqual([]);
    expect(trait.debugGetState().detectors).toEqual([]);
    Object.defineProperty(dest, 'cloakableTrait', { get() { throw Error('disposed trait'); } });
    trait[NotifyTileChange.onTileChange](dest, game, at(25));
    expect(map.debugGetState()).toEqual([]);
});

test('small AC-6 only entering beside a hostile sensor breaks cloak and alerts allies once', () => {
    const { a, enemy, trait, squid, cloak, hide, unit, game, nearby, radar, events } = fixture();
    hide();
    nearby.push({ ...unit(enemy, 31), sensorsTrait: {} }, unit(a, 31));
    const enter = () => trait[NotifyTileChange.onTileChange](squid, game, at(29));
    enter();
    nearby.push(...[1, 2].map(() => ({ ...unit(a, 31), sensorsTrait: {} })));
    game.map.isWithinBounds = () => false;
    enter();
    expect(cloak.isCloaked()).toBe(true);
    game.map.isWithinBounds = () => true;
    enter();
    expect(cloak.getCloakState()).toBe(CloakState.Uncloaking);
    expect(events.at(-1).audible).toBe(true);
    expect(radar).toEqual(['A', 'B']);
});

test('small AC-1/2/3 greatest threat follows the moving DEST disc without surfacing SQD', () => {
    const { a, trait, unit, game, hide, squid, cloak, radar } = fixture();
    sensors(a);
    game.isValidTarget = () => true;
    game.createTarget = (obj: any) => ({ obj });
    game.rules.missionControl = () => ({ noThreat: false });
    squid.type = ObjectType.Vehicle;
    squid.healthTrait.getHitPoints = () => 100;
    const dest: any = {
        ...unit(a, 25), sensorsTrait: {},
        attackTrait: {
            isFireIllegal: () => false,
            chosenWeapon: () => ({ warhead: { rules: { verses: { get: () => 1 } } } }),
            vhpThreatScore: () => 10,
        },
    };
    hide();
    trait[NotifySpawn.onSpawn](dest, game);
    const score = () => evaluateCandidate(dest, squid, 0x10, 2, undefined, false, game);
    expect(score()).toBe(10);
    dest.tile = at(42);
    trait[NotifyTileChange.onTileChange](dest, game, at(25));
    expect(score()).toBeUndefined();
    expect(cloak.isCloaked()).toBe(true);
    expect(radar).toEqual([]);
});

test('small AC-2/3/8 weapon and view follow only their own sensor on a stationary squid', () => {
    const { a, b, game, squid, hide, unit } = fixture();
    hide();
    const mesh = { visible: true };
    const plugin = new ObjectCloakPlugin(squid, a, game.alliances, { get3DObject: () => mesh });
    const weapon = new WeaponTargeting(WeaponType.Primary, { isAntiGround: true, isAntiAir: false },
        { damage: 50 }, {}, unit(a, 25) as any, { prism: { type: 'ATESLA' } });
    for (const viewer of [b, a, b]) {
        (a as any).cloakSensors = { senses: () => viewer === a };
        (b as any).cloakSensors = { senses: () => viewer === b };
        plugin.update(0);
        expect(weapon.canTarget(squid, undefined, game)).toBe(viewer === a);
        expect(mesh.visible).toBe(viewer === a);
    }
});

test('small AC-7 cloak drops unsensed attacks even for an ally with shared intel', () => {
    const { a, houses, game, squid, hide, unit } = fixture();
    game.alliances.haveSharedIntel = () => true;
    const dropped: string[] = [];
    for (const house of houses) {
        (house as any).cloakSensors = { senses: () => house === a };
        house.addOwnedObject({ ...unit(house, 25), attackTrait: {
            currentTarget: { obj: squid }, dropTarget: () => dropped.push(house.name),
            setCurrentTarget: () => {},
        } } as any);
    }
    hide();
    expect(dropped).toEqual(['B']);
});

function sensors(player: Player) {
    return player.cloakSensors = new CloakSensorMap(tiles);
}

test('small AC-4 strict disc, clipping, sparse signed hash independent of insertion', () => {
    const { a, b } = fixture();
    const x = sensors(a), y = sensors(b);
    x.add(at(0, 0), 5);
    expect(x.senses(at(3, 4))).toBe(false);
    expect(x.senses(at(3, 3))).toBe(true);
    expect(x.debugGetState().length).toBe(22);
    x.remove(at(0, 0), 5);
    expect(x.debugGetState()).toEqual([]);
    x.remove(at(5), 2);
    expect(a.getHash()).not.toBe(b.getHash());
    x.add(at(40), 3);
    y.add(at(40), 3);
    y.remove(at(5), 2);
    expect(a.getHash()).toBe(b.getHash());
    expect(x.debugGetState()).toEqual(y.debugGetState());
});

test('small AC-5 moving, captured and unspawned SensorsSight without Sensors', () => {
    const { a, b, trait, game, unit } = fixture();
    const x = sensors(a), y = sensors(b);
    const dest = unit(a, 25);
    trait[NotifySpawn.onSpawn](dest, game);
    expect(x.senses(at(30))).toBe(true);
    dest.tile = at(45);
    trait[NotifyTileChange.onTileChange](dest, game, at(25));
    expect(x.senses(at(30))).toBe(false);
    expect(x.senses(at(45))).toBe(true);
    dest.owner = b;
    trait[NotifyOwnerChange.onChange](dest, a, game);
    expect(x.debugGetState()).toEqual([]);
    expect(y.senses(at(45))).toBe(true);
    trait[NotifyUnspawn.onUnspawn](dest, game);
    expect(y.debugGetState()).toEqual([]);
});

function arrayFixture() {
    const { a, trait, game } = fixture();
    const map = sensors(a);
    a.powerTrait = new PowerTrait(a);
    game.traits = { filter: () => [], get: (key: unknown) => key === SharedDetectCloakTrait ? trait : undefined };
    const make = (name: string) => {
        const rules = name === 'NAPSIS'
            ? { sensorArray: true, sensorsSight: 15, cloakRadiusInCells: 20, power: -100 }
            : { power: 150 };
        const obj = new Building(name, rules as any, { foundation: { width: 2, height: 2 } });
        obj.poweredTrait = new PoweredTrait(obj);
        return Object.assign(obj, {
            healthTrait: { health: 100, getMaxHitPoints: () => 100, getHitPoints: () => 100, setInitialHitPoints: () => {} },
        });
    };
    const spawn = (obj: any, tile: any) => {
        obj.owner = a;
        obj.position = { tile };
        obj.isSpawned = true;
        a.powerTrait.updateFrom(obj, 'add', game);
        trait[NotifySpawn.onSpawn](obj, game);
    };
    return { a, game, map, make, spawn };
}

for (const powered of [true, false]) {
    test(`small AC-5 BuildUp to Ready powered=${powered} adds once or never`, () => {
        const { game, map, make, spawn } = arrayFixture();
        game.currentTick = 1;
        const array = make('NAPSIS');
        spawn(array, at(29, 29));
        expect(array.buildStatus).toBe(BuildStatus.BuildUp);
        expect(map.debugGetState()).toEqual([]);
        if (powered) spawn(make('NAPOWR'), at(38));
        array.setBuildStatus(BuildStatus.Ready, game);
        array.setBuildStatus(BuildStatus.Ready, game);
        const expected = new CloakSensorMap(tiles);
        if (powered) expected.add(at(30), 15);
        expect(map.debugGetState()).toEqual(expected.debugGetState());
    });
}

for (const scenario of ['before plant', 'low power', 'switched off']) {
    test(`small AC-5 preplaced array ${scenario}`, () => {
        const { a, game, map, make, spawn } = arrayFixture();
        game.map.getTags = () => [];
        Object.assign(game, {
            isCampaign: true, startingBuildings: new Map(), playerList: { getAll: () => [a] },
            validateMapObjectRulesAndArt: () => true, changeObjectOwner: () => {}, spawnObject: spawn,
            createObject: (_type: ObjectType, name: string) => make(name),
        });
        const line = { name: 'NAPSIS', type: ObjectType.Building, ...at(29, 29), health: 256, owner: a.name,
            poweredOn: scenario !== 'switched off', isInfantry: () => false, isVehicle: () => false, isAircraft: () => false };
        const lines = [line];
        if (scenario === 'before plant') lines.push({ ...line, name: 'NAPOWR', rx: 38 });
        Game.prototype.createInitialMapTechnos.call(game, lines);
        expect(a.powerTrait.isLowPower()).toBe(scenario === 'low power');
        expect(map.senses(at(30))).toBe(scenario !== 'switched off');
    });
}

test('small AC-5 NAPSIS samples power once and subtracts 20 for its final owner', () => {
    const { a, b, trait, game, unit } = fixture();
    const x = sensors(a), y = sensors(b);
    game.currentTick = 1;
    let powered = true;
    const array = {
        ...unit(a, 29), isBuilding: () => true, buildStatus: BuildStatus.Ready,
        rules: { sensorArray: true, sensorsSight: 15, cloakRadiusInCells: 20 },
        poweredTrait: { isPoweredOn: () => powered },
        getFoundationCenterSpot: () => ({ tile: at(30) }),
    };
    trait[NotifySpawn.onSpawn](array, game);
    expect(x.senses(at(44))).toBe(true);
    expect(x.senses(at(45))).toBe(false);
    powered = false;
    array.owner = b;
    trait[NotifyOwnerChange.onChange](array, a, game);
    trait[NotifyUnspawn.onUnspawn](array, game);
    expect(x.senses(at(44))).toBe(true);
    y.add(at(30), 21);
    expect([30, 45, 49, 50].map(rx => y.senses(at(rx)))).toEqual([false, false, false, true]);
    array.owner = a;
    trait[NotifySpawn.onSpawn](array, game);
    powered = true;
    trait[NotifyUnspawn.onUnspawn](array, game);
    x.add(at(45), 8);
    expect([44, 45, 49, 50].map(rx => x.senses(at(rx)))).toEqual([true, false, false, true]);
});

function minimapFixture(initiallyHidden: boolean) {
    const { a, b, game, hide, squid, cloak } = fixture();
    const disc = sensors(a);
    game.events = new GameEventBus();
    game.rules.general = {};
    game.mapShroudTrait = { getPlayerShroud: () => undefined };
    game.map.tileOccupation = {
        onChange: { subscribe: () => {}, unsubscribe: () => {} },
        calculateTilesForGameObject: (tile: any) => [tile],
    };
    let scans = 0;
    game.world = { getAllObjects: () => { scans++; return [squid]; } };
    if (initiallyHidden) hide();
    const minimap: any = new Minimap(game, a, 0, {} as any);
    const updates: any[] = [];
    minimap.renderMinimap = () => ({ mesh: {}, texture: {}, wrapperObj: new Object3D() });
    minimap.setupListeners = () => {};
    minimap.forceRerender = () => {};
    minimap.setFitSize({ width: 64, height: 64 });
    minimap.initWorld(undefined);
    minimap.create3DObject();
    minimap.minimapRenderer = { renderIncremental: (cells: any[]) => updates.push(['draw', ...cells]) };
    let time = 0;
    function frame(changed: boolean) {
        minimap.minimapModel.updateColors = (cells: any[]) => updates.push(['colors', ...cells]);
        minimap.update(time += 40);
        expect(updates.splice(0)).toEqual(changed ? [['colors', squid.tile], ['draw', squid.tile]] : []);
    }
    return { b, game, hide, squid, cloak, disc, minimap, frame, scans: () => scans };
}

test('small AC-8 the painted mark goes from the cell of a hidden squid and from the one it has reserved', () => {
    const { hide, squid, disc, game, minimap } = minimapFixture(false);
    const cells = [at(30), at(31)];
    Object.assign(squid, { moveTrait: { reservedPathNodes: [{ tile: cells[1] }] }, isOverlay: () => false, isTerrain: () => false });
    Object.assign(squid.owner, { color: { asHex: () => 0xff0000 } });
    minimap.minimapModel = new MinimapModel(
        { ...tiles, getMapSize: () => ({ width: 64, height: 64 }), getTileRadarColor: () => new Color(0x0000ff) },
        { getObjectsOnTile: (t: any) => cells.some(c => c.rx === t.rx) ? [squid] : [] },
        undefined, game.localPlayer, game.alliances, {});
    minimap.minimapModel.updateColors(cells);
    let time = 0;
    const colors = () => {
        minimap.update(time += 40);
        return cells.map(cell => minimap.minimapModel.getTileColor(cell));
    };
    expect(colors()).toEqual(['#ff0000', '#ff0000']);
    hide();
    expect(colors()).toEqual(['#0000ff', '#0000ff']);
    disc.add(at(25), 8);
    expect(colors()).toEqual(['#ff0000', '#ff0000']);
    disc.remove(at(25), 8);
    expect(colors()).toEqual(['#0000ff', '#0000ff']);
});

test('small AC-8 minimap tracks an object that spawns Cloaked, and hears nothing after destroy', () => {
    const { squid, hide, disc, game, minimap, frame } = minimapFixture(false);
    squid.isSpawned = false;
    hide();
    frame(false);
    squid.isSpawned = true;
    game.events.dispatch({ type: EventType.ObjectSpawn, gameObject: squid });
    disc.add(at(25), 8);
    frame(true);
    minimap.disposables.dispose();
    game.events.dispatch({ type: EventType.ObjectUnspawn, gameObject: squid });
    disc.remove(at(25), 8);
    frame(true);
});

test('small AC-8 minimap follows cloak events and moving coverage on a stationary squid', () => {
    const { hide, frame, disc, cloak, game, scans } = minimapFixture(false);
    hide();
    frame(true);
    disc.add(at(25), 8);
    frame(true);
    frame(false);
    disc.remove(at(25), 8);
    frame(true);
    cloak.uncloak(game);
    frame(true);
    expect(scans()).toBe(1);
});

test('small AC-8 minimap seeds cloaked objects on world and viewer changes and drops departures', () => {
    const { b, squid, minimap, frame, disc, scans } = minimapFixture(true);
    disc.add(at(25), 8);
    frame(true);
    minimap.changeLocalPlayer(b);
    const other = sensors(b);
    other.add(at(25), 8);
    frame(true);
    squid.isSpawned = false;
    Object.defineProperty(squid, 'cloakableTrait', { get() { throw Error('disposed trait'); } });
    frame(false);
    expect(scans()).toBe(2);
});

test('small AC-8 a hidden building cannot be picked through the tile under it', () => {
    const building = { isBuilding: () => true };
    const mesh = { visible: true };
    const renderable = { gameObject: building, get3DObject: () => mesh };
    const helper = new EntityIntersectHelper(
        { getObjectsOnTile: () => [building] } as any,
        { getRenderableByGameObject: () => renderable } as any,
        {} as any, {} as any, {} as any, {} as any,
    );
    const pick = () => (helper as any).getBuildingRenderableOnTile(at(30));
    expect(pick()).toBe(renderable);
    mesh.visible = false;
    expect(pick()).toBeUndefined();
});

test('small AC-8 selection survives overlap and clears on leaving the last disc', () => {
    const { a, trait, unit, game, hide, squid } = fixture();
    sensors(a);
    const dest = unit(a, 25);
    trait[NotifySpawn.onSpawn](dest, game);
    hide();
    let selected = true;
    game.unitSelection = {
        getSelectedUnits: () => selected ? [squid] : [],
        isSelected: () => selected,
        removeFromSelection: () => { selected = false; },
    };
    for (const x of [26, 42]) {
        const old = dest.tile;
        dest.tile = at(x);
        trait[NotifyTileChange.onTileChange](dest, game, old);
        expect(selected).toBe(x === 26);
    }
});

const { dir } = locateGameRes();
test.skipIf(!dir)('sov04dmd AC-1/2/4/5 retail SQD, DEST and the NAPSIS removal ring', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const name = 'sov04dmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'cloak-sensors',
        timestamp: 1765670400000, localPlayerName: mapFile.basic.player!,
    });
    try {
        const player = game.localPlayer;
        const enemy = game.getCombatants().find((p: Player) => !game.alliances.haveSharedIntel(player, p));
        const squid = game.createUnitForPlayer(game.rules.getObject('SQD', ObjectType.Vehicle), enemy);
        const dest = game.createUnitForPlayer(game.rules.getObject('DEST', ObjectType.Vehicle), player);
        // A Cloakable object that spawns off the playfield starts Cloaked (SPEC-CLK-29).
        game.spawnObject(squid, game.map.tiles.getAll().find((t: any) =>
            t.landType === LandType.Water && !game.map.isWithinBounds(t)));
        const free = (t: any) => t && game.map.isWithinBounds(t) && t.landType === LandType.Water &&
            !game.map.tileOccupation.getObjectsOnTile(t).length;
        const offset = (t: any) => game.map.tiles.getByMapCoords(t.rx + 5, t.ry);
        const tile = game.map.tiles.getAll().find((t: any) => free(t) && free(offset(t)) &&
            !player.cloakSensors.senses(t) && game.map.tiles.getAllNeighbourTiles(t).every(free));
        expect(tile).toBeDefined();
        squid.moveTrait.teleportUnitToTile(tile, undefined, true, false, game);
        const near = offset(tile);
        game.spawnObject(dest, near);
        expect(squid.cloakableTrait.isCloaked()).toBe(true);
        expect(player.cloakSensors.senses(tile)).toBe(true);
        expect(dest.attackTrait.selectWeaponVersus(dest, game.createTarget(squid, tile), game)).toBeTruthy();
        expect(evaluateCandidate(dest, squid, 0x10, 2, undefined, false, game)).toBeDefined();
        game.unspawnObject(dest);
        expect(player.cloakSensors.senses(tile)).toBe(false);
        expect(evaluateCandidate(dest, squid, 0x10, 2, undefined, false, game)).toBeUndefined();
        const rules = game.rules.getObject('NAPSIS', ObjectType.Building);
        expect([rules.sensorArray, rules.sensorsSight, rules.cloakRadiusInCells]).toEqual([true, 15, 20]);
        const map = sensors(new Player('test'));
        const origin = at(30);
        map.add(origin, rules.sensorsSight);
        map.remove(origin, rules.cloakRadiusInCells);
        map.add(at(47), dest.rules.sensorsSight);
        expect(map.senses(at(47))).toBe(false);
        expect(map.senses(at(50))).toBe(true);
    } finally {
        game.dispose();
    }
}, 120_000);
