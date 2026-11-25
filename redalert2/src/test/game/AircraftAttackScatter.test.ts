import { describe, expect, test } from 'bun:test';
// Weapon and AttackTask sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first settles it.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync } from 'node:fs';
import { TerrainType } from '@/engine/type/TerrainType';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Vector3 } from '@/game/math/Vector3';
import { Target } from '@/game/Target';
import { LandType } from '@/game/type/LandType';
import { TileCollection } from '@/game/map/TileCollection';
import { TileOccupation } from '@/game/map/TileOccupation';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { AirstrikeTrait } from '@/game/gameobject/trait/AirstrikeTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';

// Task 5.3x yr-aircraft-attack-scatter (AC-1..AC-11).
// Retail AircraftClass::Mission_Attack 0x417FE0 calls CellClass::ScatterContent
// 0x481670 on the target's cell after every Fire, filter on, ground list only
// (gamemd.exe.asm:44472, :44701, :44824, :44924, :45027, :45118). The filter is
// 5.3o's (kflow/wiki/audit-scatter-content-callers.md §1): an elite techno in
// the cell, PlayerScatter, the SCATTER ability, or a house IQ >= [IQ] Scatter.

// A computer house: IQ = MaxIQLevels 5, above stock [IQ] Scatter=2.
const COMPUTER = { isAi: true, isNeutral: false, iq: 5, removeOwnedObject() { } };
// A human house starts at IQ 0.
const HUMAN = { isAi: false, isNeutral: false, iq: 0, removeOwnedObject() { } };

const RIFLEMAN = { name: 'E1', fraidycat: false };
const SEAL = { name: 'GHOST', fraidycat: false };
const TANK = { name: 'HTNK' };
const WIDTH = 10;
const HEIGHT = 10;

let nextId = 1;

function makeWorld() {
    const tiles: any[] = [];
    const tilesByRxy: any[] = new Array(WIDTH * HEIGHT);
    for (let ry = 0; ry < HEIGHT; ry++) {
        for (let rx = 0; rx < WIDTH; rx++) {
            const tile = {
                rx, ry, dx: rx - ry + HEIGHT, dy: rx + ry, z: 0, rampType: 0, id: rx + '_' + ry,
                landType: LandType.Clear, onBridgeLandType: undefined, terrainType: TerrainType.Clear,
            };
            tiles.push(tile);
            tilesByRxy[rx + ry * WIDTH] = tile;
        }
    }
    const collection: any = Object.create(TileCollection.prototype);
    collection.tiles = tiles;
    collection.tilesByRxy = tilesByRxy;
    collection.rSize = { width: WIDTH, height: HEIGHT };
    collection.getByMapCoords = (x: number, y: number) =>
        x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT ? undefined : tilesByRxy[x + y * WIDTH];
    const occupation = new TileOccupation(collection);
    const fakeProjectile = {
        isAircraft: () => false, tileElevation: 0,
        position: {
            tile: tilesByRxy[0], tileElevation: 0, worldPosition: new Vector3(128, 0, 128),
            moveToLeptons() { }, moveByLeptons() { }, moveByLeptons3() { },
        },
    };
    const projectiles: any[] = [];
    const game: any = {
        currentTick: 100,
        events: { dispatch() { } },
        generateRandomInt: (min: number) => min,
        rules: { combatDamage: { playerScatter: false }, iq: { maxIqLevels: 5, scatter: 2 } },
        map: {
            tiles: collection,
            tileOccupation: occupation,
            isWithinHardBounds: () => true,
            getGroundObjectsOnTile: (t: any) => occupation.getGroundObjectsOnTile(t),
        },
        createProjectile: () => { projectiles.push(game.currentTick); return fakeProjectile; },
        createTarget: (obj: any, tile: any) => new Target(obj, tile, occupation),
        spawnObject() { },
    };
    const tileAt = (rx: number, ry: number) => tilesByRxy[rx + ry * WIDTH];
    return { game, occupation, tileAt, projectiles };
}

type World = ReturnType<typeof makeWorld>;

interface UnitOptions {
    owner?: any;
    level?: VeteranLevel;
    abilities?: VeteranAbility[];
    onBridge?: boolean;
}

function spawnUnit(world: World, rules: any, kind: 'vehicle' | 'infantry', rx: number, ry: number, options: UnitOptions = {}) {
    const position = new ObjectPosition(world.game.map.tiles, world.occupation as any);
    const abilities = options.abilities ?? [];
    const obj: any = {
        id: nextId++,
        name: rules.name,
        rules,
        owner: options.owner ?? COMPUTER,
        isSpawned: true,
        isDestroyed: false,
        position,
        onBridge: !!options.onBridge,
        zone: ZoneType.Ground,
        direction: 0,
        veteranLevel: options.level ?? VeteranLevel.None,
        veteranTrait: { hasVeteranAbility: (ability: VeteranAbility) => abilities.includes(ability) },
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
    position.tile = world.tileAt(rx, ry);
    position.subCell = 0;
    obj.moveTrait = new MoveTrait(obj, world.occupation as any);
    obj.unitOrderTrait = new UnitOrderTrait(obj);
    world.occupation.occupyTileRange(obj.tile, obj);
    return obj;
}

/** A firer with a real Weapon; `aircraft` decides which side of the gate it is on. */
function armedFirer(world: World, aircraft: boolean, type: WeaponType = WeaponType.Primary) {
    const firer: any = {
        id: nextId++, name: aircraft ? 'BPLN' : 'HTNK', owner: HUMAN,
        isDestroyed: false,
        lastFireTick: -100,
        rules: { burst: 1, distributedFire: false, radialFireSegments: 0, fighter: false },
        art: { turretOffset: 0 },
        direction: 0, turretTrait: { facing: 0 },
        crateBonuses: { firepower: 1 },
        position: { worldPosition: new Vector3(256, 0, 256), getMapPosition: () => ({ x: 256, y: 256 }) },
        isUnit: () => true, isVehicle: () => !aircraft, isAircraft: () => aircraft, isInfantry: () => false,
        isBuilding: () => false, isTechno: () => true,
        getFoundationCenterOffset: () => ({ x: 0, y: 0 }),
    };
    const rules: any = { name: 'Maverick3', damage: 50, rof: 10, range: 6, burst: 2, iniSpeed: 0 };
    const weapon = new Weapon(type, firer, rules, { rules: {} } as any, { name: 'AirToGroundMissile', iniRot: 0 } as any, new FlhCoords([0, 0, 0]), {} as any);
    firer.primaryWeapon = weapon;
    return { firer, weapon };
}

function fireAt(world: World, victim: any, aircraft = true) {
    const { weapon } = armedFirer(world, aircraft);
    weapon.fire(new Target(victim, victim.tile, world.occupation), world.game);
}

const scatters = (unit: any) => unit.unitOrderTrait.getTasks().filter((t: any) => t instanceof ScatterTask);
const kinds = (unit: any) => unit.unitOrderTrait.getTasks().map((t: any) => t.constructor);

class HoldTask extends Task {
    duplicate(): HoldTask {
        return new HoldTask();
    }
    onTick(): boolean {
        return false;
    }
}

test('a crashing aircraft death weapon scatters nobody (retail calls ScatterContent from Mission_Attack only)', () => {
    const world = makeWorld();
    const rifleman = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4);
    const { weapon } = armedFirer(world, true, WeaponType.DeathWeapon);
    weapon.fire(new Target(rifleman, rifleman.tile, world.occupation), world.game);
    expect(world.projectiles).toHaveLength(1);
    expect(scatters(rifleman)).toHaveLength(0);
});

describe('an aircraft shot runs the target cell through ScatterContent (AC-1..AC-4)', () => {
    test('AC-1: a computer house\'s standing rifleman in the target cell gets a ScatterTask', () => {
        const world = makeWorld();
        const rifleman = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4);
        fireAt(world, rifleman);
        expect(world.projectiles).toHaveLength(1);
        expect(kinds(rifleman)).toEqual([ScatterTask]);
    });

    test('AC-1: a second shot at the same cell does not stack a second scatter', () => {
        const world = makeWorld();
        const rifleman = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4);
        const { weapon } = armedFirer(world, true);
        const target = new Target(rifleman, rifleman.tile, world.occupation);
        weapon.fire(target, world.game);
        weapon.expireCooldown();
        weapon.fire(target, world.game);
        expect(world.projectiles).toHaveLength(2);
        expect(scatters(rifleman)).toHaveLength(1);
    });

    test('AC-2: a human house\'s rookie rifleman with no elite techno in the cell stays', () => {
        const world = makeWorld();
        const rifleman = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4, { owner: HUMAN });
        fireAt(world, rifleman);
        expect(world.projectiles).toHaveLength(1);
        expect(rifleman.unitOrderTrait.getTasks()).toEqual([]);
    });

    test('AC-3: a human house\'s veteran GHOST with the SCATTER ability gets a ScatterTask', () => {
        const world = makeWorld();
        const seal = spawnUnit(world, SEAL, 'infantry', 4, 4, {
            owner: HUMAN, level: VeteranLevel.Veteran, abilities: [VeteranAbility.SCATTER],
        });
        fireAt(world, seal);
        expect(kinds(seal)).toEqual([ScatterTask]);
    });

    test('AC-4: an elite techno in the target cell opens it for a human house\'s rookie', () => {
        const world = makeWorld();
        const rookie = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4, { owner: HUMAN });
        spawnUnit(world, TANK, 'vehicle', 4, 4, { owner: HUMAN, level: VeteranLevel.Elite });
        fireAt(world, rookie);
        expect(kinds(rookie)).toEqual([ScatterTask]);
        // A rookie in the next cell is not in the walked list.
        const world2 = makeWorld();
        const lone = spawnUnit(world2, RIFLEMAN, 'infantry', 4, 4, { owner: HUMAN });
        spawnUnit(world2, TANK, 'vehicle', 5, 4, { owner: HUMAN, level: VeteranLevel.Elite });
        fireAt(world2, lone);
        expect(lone.unitOrderTrait.getTasks()).toEqual([]);
    });
});

describe('vehicles in the target cell keep the old no-task gate (AC-5, AC-6)', () => {
    test('AC-5: an idle computer-house vehicle gets a ScatterTask', () => {
        const world = makeWorld();
        const tank = spawnUnit(world, TANK, 'vehicle', 4, 4);
        fireAt(world, tank);
        expect(kinds(tank)).toEqual([ScatterTask]);
    });

    test('AC-6: a vehicle with a task gets no ScatterTask', () => {
        const world = makeWorld();
        const tank = spawnUnit(world, TANK, 'vehicle', 4, 4);
        const hold = new HoldTask();
        tank.unitOrderTrait.addTask(hold);
        fireAt(world, tank);
        expect(tank.unitOrderTrait.getTasks()).toEqual([hold]);
        // An elite one with a task stays too: the elite cell opens the filter,
        // the vehicle's own gate still holds.
        const world2 = makeWorld();
        const elite = spawnUnit(world2, TANK, 'vehicle', 4, 4, { level: VeteranLevel.Elite });
        const hold2 = new HoldTask();
        elite.unitOrderTrait.addTask(hold2);
        fireAt(world2, elite);
        expect(elite.unitOrderTrait.getTasks()).toEqual([hold2]);
    });
});

describe('a busy infantryman scatters ahead of its order (AC-7)', () => {
    test('AC-7: a computer rifleman running an AttackTask gets the scatter before the restarted attack', () => {
        const world = makeWorld();
        const rifleman = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4);
        const enemy = spawnUnit(world, RIFLEMAN, 'infantry', 7, 7, { owner: HUMAN });
        const attack = new AttackTask(world.game, new Target(enemy, enemy.tile, world.occupation), undefined);
        attack.status = TaskStatus.Running;
        rifleman.unitOrderTrait.addTask(attack);
        fireAt(world, rifleman);
        expect(kinds(rifleman)).toEqual([AttackTask, ScatterTask, AttackTask]);
        const tasks = rifleman.unitOrderTrait.getTasks();
        expect(tasks[0]).toBe(attack);
        expect(attack.status).toBe(TaskStatus.Cancelling);
        expect(tasks[2]).not.toBe(attack);
    });
});

describe('the ground list only, never the bridge deck (AC-8)', () => {
    test('AC-8: a target on the deck leaves the deck\'s occupants alone; the cell under it is walked', () => {
        const world = makeWorld();
        const onDeck = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4, { onBridge: true });
        const underneath = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4);
        fireAt(world, onDeck);
        expect(world.projectiles).toHaveLength(1);
        expect(onDeck.unitOrderTrait.getTasks()).toEqual([]);
        expect(kinds(underneath)).toEqual([ScatterTask]);
    });
});

describe('only an aircraft shot runs the filter (AC-9)', () => {
    test('AC-9: a ground vehicle\'s shot at a computer rifleman adds no ScatterTask', () => {
        const world = makeWorld();
        const rifleman = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4);
        fireAt(world, rifleman, false);
        expect(world.projectiles).toHaveLength(1);
        expect(rifleman.unitOrderTrait.getTasks()).toEqual([]);
    });
});

describe('an airstrike drop goes through the same filter (AC-10)', () => {
    test('AC-10: AirstrikeTrait.dropBombs fires the plane\'s weapon and the target cell scatters', () => {
        const world = makeWorld();
        const { firer } = armedFirer(world, true);
        // Boris marks buildings; a computer rifleman in the marked cell is the
        // observable occupant of the cell the plane fires at.
        const rifleman = spawnUnit(world, RIFLEMAN, 'infantry', 4, 4);
        (new AirstrikeTrait() as any).dropBombs({ obj: firer }, rifleman, world.game);
        expect(world.projectiles).toHaveLength(1);
        expect(kinds(rifleman)).toEqual([ScatterTask]);
    });
});

describe('Projectile no longer scatters an elite vehicle itself (AC-11)', () => {
    test('AC-11: Projectile.ts holds no ScatterTask reference', () => {
        const source = readFileSync(new URL('../../game/gameobject/Projectile.ts', import.meta.url), 'utf-8');
        expect(source).not.toContain('ScatterTask');
    });
});
