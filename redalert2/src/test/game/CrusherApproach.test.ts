import { expect, test } from 'bun:test';
// HarvesterTrait first breaks the MoveTask import cycle (same trick as the other MoveTask tests).
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TerrainType } from '@/engine/type/TerrainType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { LandType } from '@/game/type/LandType';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Terrain } from '@/game/map/Terrain';
import { TileOccupation } from '@/game/map/TileOccupation';
import { TileCollection } from '@/game/map/TileCollection';
import { GameObject } from '@/game/gameobject/GameObject';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { MoveTargetTask } from '@/game/gameobject/task/move/MoveTargetTask';
import { MoveInWeaponRangeTask } from '@/game/gameobject/task/move/MoveInWeaponRangeTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { Target } from '@/game/Target';
import { Vector3 } from '@/game/math/Vector3';
import { AUTO_CRUSH_TARGET } from '@/game/gameobject/unit/crush';

// Small clear map and constant-speed locomotor as in CrushMotion.test.
const ini = new IniFile(`
[E1]
Name=GI
Primary=M60
Secondary=Para
Strength=125
Armor=none
Speed=4
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=Infantry
Crushable=yes

[HTNK]
Name=Rhino Heavy Tank
Primary=120mm
Strength=400
Armor=heavy
Speed=6
Crusher=yes
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Destroyer

[BFRT]
Name=Battle Fortress
Strength=600
Speed=4
Crusher=yes
OmniCrusher=yes
MovementZone=CrusherAll
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
`);
function weapon(range: number): any {
    return {
        range,
        minRange: 0,
        rules: { cellRangefinding: false, limboLaunch: false, spawner: false, drainWeapon: false },
        projectileRules: {
            arcing: false, vertical: false, subjectToElevation: false, isAntiAir: false,
            subjectToWalls: true, subjectToCliffs: true, iniRot: 0,
        },
        warhead: { rules: { ivanBomb: false, wall: true } },
        getBurstsFired: () => 0,
    };
}

const noopEvent = { subscribe: () => {}, unsubscribe: () => {} };
let nextId = 1;

/** A width x height map of clear ground, with the real TileOccupation and Terrain on it. */
function makeWorld(width: number, height: number) {
    const tiles: any[] = [];
    const tilesByRxy: any[] = new Array(width * height);
    for (let ry = 0; ry < height; ry++) {
        for (let rx = 0; rx < width; rx++) {
            const tile = {
                rx, ry, dx: rx - ry + height, dy: rx + ry, z: 0, rampType: 0, id: rx + '_' + ry,
                landType: LandType.Clear, onBridgeLandType: undefined, terrainType: TerrainType.Clear,
            };
            tiles.push(tile);
            tilesByRxy[rx + ry * width] = tile;
        }
    }
    const collection: any = Object.create(TileCollection.prototype);
    collection.tiles = tiles;
    collection.tilesByRxy = tilesByRxy;
    collection.rSize = { width, height };
    const occupation = new TileOccupation(collection);
    const mapBounds = {
        isWithinBounds: (t: any) => !!t && t.rx >= 0 && t.ry >= 0 && t.rx < width && t.ry < height,
        onLocalResize: noopEvent,
    };
    const landRules = { getLandRules: () => ({ getSpeedModifier: () => 1 }) };
    const terrain = new Terrain(collection, 'temperate' as any, mapBounds as any, occupation as any, landRules as any);
    const game: any = {
        currentTick: 0,
        generateRandomInt: (min: number) => min,
        map: {
            tiles: collection,
            mapBounds,
            tileOccupation: occupation,
            terrain,
            technosByTile: { updateObject: () => {} },
            getObjectsOnTile: (t: any) => occupation.getObjectsOnTile(t),
            getGroundObjectsOnTile: (t: any) => occupation.getGroundObjectsOnTile(t),
            isWithinBounds: (t: any) => mapBounds.isWithinBounds(t),
            getTheaterType: () => 'temperate',
        },
        rules: { ...landRules, combatDamage: { crush: 460 }, missionControl: () => ({ scatter: true, rate: 0.016 }), iq: { scatter: 2 }, elevationModel: { getBonus: () => 0 } },
        alliances: { haveSharedIntel: (a: any, b: any) => a === b },
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        events: { dispatch: () => {} },
        traits: { filter: () => [] },
        crateGeneratorTrait: { pickupCrate: () => {}, peekInsideCrate: () => undefined },
    };
    const tileAt = (rx: number, ry: number) => tilesByRxy[rx + ry * width];
    return { game, terrain, occupation, tileAt };
}

type World = ReturnType<typeof makeWorld>;

/** A foot unit on tile (rx, ry). `subCell` 0 is the cell centre (a vehicle), 2..4 are the infantry spots. */
function spawn(world: World, rules: any, kind: 'vehicle' | 'infantry', owner: object, rx: number, ry: number, subCell = 0): any {
    const position = new ObjectPosition(world.game.map.tiles, world.occupation as any);
    const obj: any = {
        id: nextId++,
        name: rules.name,
        rules,
        owner,
        isSpawned: true,
        isDestroyed: false,
        position,
        onBridge: false,
        zone: ZoneType.Ground,
        direction: 270,
        stance: StanceType.None,
        isPanicked: false,
        art: { crawls: false },
        invulnerableTrait: { isActive: () => false },
        warpedOutTrait: { isInvulnerable: () => false },
        applyRockingSpeed: () => {},
        crusher: rules.crusher,
        crateBonuses: { speed: 1 },
        healthTrait: { health: 100 },
        traits: { filter: () => [] },
        get tile() { return position.tile; },
        get tileElevation() { return position.tileElevation; },
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true,
        isVehicle: () => kind === 'vehicle',
        isInfantry: () => kind === 'infantry',
        isAircraft: () => false,
        isBuilding: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isTechno: () => true,
        isSmudge: () => false,
    };
    // MoveInWeaponRangeTask tells a target object from a target cell by `instanceof GameObject`.
    Object.setPrototypeOf(obj, GameObject.prototype);
    position.tile = world.tileAt(rx, ry);
    position.subCell = subCell;
    obj.moveTrait = new MoveTrait(obj, world.occupation as any);
    obj.unitOrderTrait = new UnitOrderTrait(obj);
    world.occupation.occupyTileRange(obj.tile, obj);
    return obj;
}

const SPEED_LEPTONS = 24;
function straightLocomotor() {
    return {
        ignoresTerrain: false,
        allowOutOfBounds: false,
        onNewWaypoint: () => undefined,
        tick(unit: any, waypoint: { x: number; y: number }) {
            const pos = unit.position.worldPosition;
            const dx = waypoint.x - pos.x;
            const dz = waypoint.y - pos.z;
            const dist = Math.hypot(dx, dz);
            const step = dist <= SPEED_LEPTONS ? 1 : SPEED_LEPTONS / dist;
            const distance = new Vector3(dx * step, 0, dz * step);
            unit.moveTrait.velocity.set(distance.x, 0, distance.z);
            return { distance, done: dist <= SPEED_LEPTONS };
        },
    };
}

function battle(omni = false, human = false, distance = omni ? 5 : 1, tank = omni, passive = false, leashTiles?: number) {
    const world = makeWorld(14, 7);
    const { game, occupation } = world;
    const rules = (name: string) => new TechnoRules(name === 'E1' ? ObjectType.Infantry : ObjectType.Vehicle, ini.getSection(name) as any, 0, {});
    const unit = spawn(world, rules(omni ? 'BFRT' : 'HTNK'), 'vehicle', { isAi: !human }, 2, 3);
    const target = spawn(world, rules(tank ? 'HTNK' : 'E1'), tank ? 'vehicle' : 'infantry', {}, 2 + distance, 3);
    game.isValidTarget = (obj: any) => obj.isSpawned;
    game.destroyObject = (obj: any, killer: any) => {
        obj.killer = killer;
        obj.isDestroyed = true;
        obj.isSpawned = false;
        occupation.unoccupyTileRange(obj.tile, obj);
    };
    unit.moveTrait.locomotor = straightLocomotor();
    const shots: number[] = [];
    const gun = weapon(omni ? 3 : 5);
    gun.hasBurstsLeft = () => false;
    gun.fire = () => shots.push(unit.tile.rx);
    unit.attackTrait = {
        setCurrentTarget: () => {}, selectWeaponVersus: () => gun,
        isDisabled: () => false, isOnCooldown: () => false,
    };
    const attack = new AttackTask(game, new Target(target, target.tile, occupation), gun, { passive, leashTiles });
    unit.unitOrderTrait.addTask(attack);
    const drive = () => attack.children.find(child => child instanceof MoveTargetTask);
    function tick(count = 1) {
        for (let i = 0; i < count; i++) {
            game.currentTick++;
            unit.unitOrderTrait[NotifyTick.onTick](unit, 1);
        }
    }
    function crushed() {
        tick(120);
        expect(unit.tile.id).toBe(target.tile.id);
        expect(target.isDestroyed).toBe(true);
        expect(target.killer?.crush).toBe(true);
        expect(target.killer.obj === unit).toBe(true);
        expect(attack.status).toBe(TaskStatus.Finished);
    }
    function stays(rx = 2) {
        tick();
        expect(!drive() || drive()?.isCancelling()).toBe(true);
        tick(119);
        expect(unit.tile.rx).toBe(rx);
        expect(target.isDestroyed).toBe(false);
        expect(shots.length).toBeGreaterThan(0);
        expect(drive()).toBeUndefined();
    }
    const addVehicle = (owner: object, rx: number) => spawn(world, rules('HTNK'), 'vehicle', owner, rx, 3);
    return { game, addVehicle, attack, unit, target, drive, shots, tick, crushed, stays };
}

test('AC-1 AI Rhino drives onto a nearby GI without a hit', () => battle().crushed());

test('AC-2 strict Crush boundary', () => {
    const b = battle(false, false, 2);
    b.game.rules.combatDamage.crush = 512;
    b.stays();
});

test('AC-3 human Rhino holds range', () => battle(false, true).stays());
test('AC-4 ordered human Fortress crushes a distant Rhino', () => battle(true, true).crushed());
test('AC-5 human Fortress stops at gun range after its own scan', () => battle(true, true, 5, true, true).stays(4));

test('AC-6 Fortress fires during the drive and never marks it as auto-crush', () => {
    const b = battle(true, true);
    b.tick(5);
    expect(b.drive()?.blocking).toBe(false);
    expect(b.drive()?.[AUTO_CRUSH_TARGET]).toBeUndefined();
    expect(b.shots).toHaveLength(0);
    b.crushed();
    expect(b.shots.some(x => x >= 4 && x < 7)).toBe(true);
});

test('AC-7 AI Rhino stops at weapon range against another tank', () => battle(false, false, 8, true).stays(5));

for (const reason of ['ally', 'deployed GI', 'resistant vehicle', 'building']) {
    test('AC-7 stays at range against ' + reason, () => {
        const omni = reason === 'resistant vehicle' || reason === 'building';
        const b = battle(omni, false, 1);
        if (reason === 'ally') b.target.owner = b.unit.owner;
        if (reason === 'deployed GI') {
            b.target.rules.deployedCrushable = false;
            b.target.deployerTrait = { isDeployedUncrushable: () => true };
        }
        if (reason === 'resistant vehicle') b.target.rules.omniCrushResistant = true;
        if (reason === 'building') {
            b.target.isBuilding = () => true;
            b.target.centerTile = b.target.tile;
        }
        b.stays();
    });
}

test('AC-7 Iron Curtain during a drive restores the ordinary attack', () => {
    const b = battle(true, true);
    b.tick(5);
    expect(!!b.drive()).toBe(true);
    b.target.invulnerableTrait.isActive = () => true;
    b.stays(4);
});

test('AC-4 a target that becomes crushable under fire in range starts the drive', () => {
    const b = battle(true, true, 2);
    b.target.invulnerableTrait.isActive = () => true;
    b.stays();
    b.target.invulnerableTrait.isActive = () => false;
    b.crushed();
});

test('AC-4 a blocked Fortress drives again once the friendly tank before the target leaves', () => {
    const b = battle(true, true);
    const friend = b.addVehicle(b.unit.owner, 6);
    b.tick(200);
    expect(b.target.isDestroyed).toBe(false);
    expect(b.unit.tile.rx).toBe(5);
    expect(b.shots.length).toBeGreaterThan(10);
    b.game.destroyObject(friend);
    b.crushed();
});

test('AC-6 the gun does not wait for a cancelled drive to finish its cell', () => {
    const b = battle(true, true);
    b.tick(28);
    const before = b.shots.length;
    expect(b.drive()?.isRunning()).toBe(true);
    b.drive()!.cancel();
    b.tick();
    expect(b.drive()?.isCancelling()).toBe(true);
    expect(b.shots.length).toBe(before + 1);
});

test('AC-8 a lift that ends the attack ends its drive', () => {
    const b = battle(true, true);
    b.tick(35);
    expect(b.shots.length).toBeGreaterThan(0);
    b.unit.attackTrait.isDisabled = () => true;
    b.unit.moveTrait.setDisabled(true);
    b.tick(5);
    b.unit.attackTrait.isDisabled = () => false;
    b.unit.moveTrait.setDisabled(false);
    b.tick(120);
    expect(b.unit.tile.rx).toBeLessThan(7);
    expect(b.target.isDestroyed).toBe(false);
    expect(b.unit.unitOrderTrait.hasTasks()).toBe(false);
});

test('AC-8 the guard leash ends a drive out of range', () => {
    const b = battle(true, false, 10, true, true, 3);
    b.tick(300);
    expect(b.unit.tile.rx).toBeLessThan(8);
    expect(b.target.isDestroyed).toBe(false);
    expect(b.unit.unitOrderTrait.hasTasks()).toBe(false);
});

test('AC-8 cancellation before the first step never starts the drive', () => {
    const b = battle(true, true);
    b.tick();
    const move = b.drive()!;
    expect(move.status).toBe(TaskStatus.NotStarted);
    b.attack.cancel();
    b.tick();
    expect(move.status).toBe(TaskStatus.Cancelled);
    expect(b.unit.moveTrait.currentWaypoint).toBeUndefined();
});

for (const cause of ['cancel', 'death']) {
    test('AC-8 ends a drive on ' + cause, () => {
        const b = battle(true, true);
        b.tick(5);
        expect(!!b.drive()).toBe(true);
        if (cause === 'cancel') b.attack.cancel();
        else b.game.destroyObject(b.target);
        b.tick(100);
        expect(b.drive()).toBeUndefined();
        expect(b.unit.tile.rx).toBeLessThan(7);
        expect(b.unit.unitOrderTrait.hasTasks()).toBe(false);
    });
}

test('AC-4 a Fortress replaces an existing range approach', () => {
    const b = battle(true, true);
    b.target.invulnerableTrait.isActive = () => true;
    b.tick(5);
    expect(b.attack.children[0] instanceof MoveInWeaponRangeTask).toBe(true);
    b.target.invulnerableTrait.isActive = () => false;
    b.crushed();
});

test('AC-6 a drive that keeps failing is retried once per Attack pass and the gun keeps firing', () => {
    const b = battle();
    let attempts = 0;
    for (let i = 0; i < 60; i++) {
        b.tick();
        const move = b.drive();
        if (move?.isRunning()) {
            attempts++;
            move.forceCancel(b.unit);
        }
    }
    // [Attack] Rate=.016 is 14 ticks. Each cut-off drive creeps 24 leptons; the run ends before the cell edge.
    expect(attempts).toBe(Math.ceil(60 / 14));
    expect(b.target.isDestroyed).toBe(false);
    expect(b.shots.length).toBeGreaterThan(5);
    expect(b.attack.isRunning()).toBe(true);
});

test('AC-1 a Rhino with a destination waits for its approach to finish', () => {
    const b = battle(false, false, 8);
    b.tick(3);
    b.game.rules.combatDamage.crush = 3000;
    b.tick();
    expect(b.attack.children[0] instanceof MoveInWeaponRangeTask).toBe(true);
    expect(b.attack.children.length).toBe(1);
    b.crushed();
});

// The same clear strip east of the factory as CrushMatrix.test's built wall.
test('all04dmd AC-4 ordered Fortress crushes a Rhino with stock rules and locomotion', async () => {
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } = await import('@/test/support/headlessGame');
    const { DeathType } = await import('@/game/gameobject/common/DeathType');
    const name = 'all04dmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), name);
    const site = mapFile.structures.find(b => b.owner === 'YuriCountry' && b.name === 'YAWEAP')!;
    site.name = 'GAPOWR';
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'crusher-approach', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    const place = (type: string, house: string, dy: number) => {
        const unit: any = game.createUnitForPlayer(game.rules.getObject(type, ObjectType.Vehicle), game.getPlayerByName(house));
        game.spawnObject(unit, game.map.tiles.getByMapCoords(site.rx + 3, site.ry + dy)!);
        return unit;
    };
    // Yuri's defences on this map would mind-control the Fortress on the first tick.
    game.rules.getObject('BFRT', ObjectType.Vehicle).immuneToPsionics = true;
    const fort = place('BFRT', mapFile.basic.player, 0);
    const rhino = place('HTNK', 'YuriCountry', 1);
    rhino.attackTrait.setDisabled(true);
    rhino.moveTrait.setDisabled(true);
    const cell = rhino.tile;
    const target = game.createTarget(rhino, cell);
    const gun = fort.attackTrait.selectWeaponVersus(fort, target, game, false);
    expect(!!gun).toBe(true);
    fort.unitOrderTrait.addTask(new AttackTask(game, target, gun));
    for (let i = 0; i < 120 && !rhino.isDestroyed; i++) game.update();
    expect(fort.tile === cell).toBe(true);
    expect(rhino.isDestroyed).toBe(true);
    expect(rhino.deathType).toBe(DeathType.Crush);
}, 120000);
