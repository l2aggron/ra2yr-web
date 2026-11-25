import { describe, expect, test } from 'bun:test';
// Weapon and AttackTask sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first settles it.
import '@/game/gameobject/trait/HarvesterTrait';
import { existsSync, readFileSync } from 'node:fs';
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
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { IniFile } from '@/data/IniFile';
import { ObjectRules } from '@/game/rules/ObjectRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { ObjectType } from '@/engine/type/ObjectType';

// Task 5.3y yr-incoming-scatter (AC-1..AC-10).
// Retail InfantryClass FireTechnoAtTarget 0x5206B0 (gamemd.exe.asm:511922-512032):
// after Fire, an infantryman whose primary weapon's +0xA8 byte is below
// [CombatDamage] Incoming (Rules+0x16C0) calls CellClass::ScatterContent
// (target cell, filter on, ground list). Incoming and Speed go through
// 0x474810: atoi, clamp 0..100, trunc(v x 256 / 100), at most 255.
// WeaponTypeClass::CalculateSpeed 0x7729F0 then replaces +0xA8 for a weapon
// whose projectile has ROT 0: trunc(sqrt(|Range leptons x Gravity x 1.2|)).

const COMPUTER = { isAi: true, isNeutral: false, iq: 5, removeOwnedObject() { } };
const HUMAN = { isAi: false, isNeutral: false, iq: 0, removeOwnedObject() { } };
const RIFLEMAN = { name: 'E1', fraidycat: false };
const SEAL = { name: 'GHOST', fraidycat: false };
const WIDTH = 10;
const HEIGHT = 10;
const INCOMING = 25; // stock Incoming=10 through 0x474810
const GRAVITY = 6; // stock [AudioVisual] Gravity
// A homing projectile (ROT > 0): CalculateSpeed leaves the Speed byte as read.
const HOMING = { name: 'Homing', iniRot: 10, floater: false };
// Stock [Invisible]: no ROT key, so CalculateSpeed overwrites the byte.
const INVISIBLE = { name: 'Invisible', iniRot: 0, floater: false };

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
        rules: {
            combatDamage: { playerScatter: false, incoming: INCOMING }, iq: { maxIqLevels: 5, scatter: 2 },
            audioVisual: { gravity: GRAVITY },
        },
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

function spawnUnit(world: World, rules: any, rx: number, ry: number, options: { owner?: any; level?: VeteranLevel; abilities?: VeteranAbility[] } = {}) {
    const position = new ObjectPosition(world.game.map.tiles, world.occupation as any);
    const abilities = options.abilities ?? [];
    const obj: any = {
        id: nextId++, name: rules.name, rules,
        owner: options.owner ?? COMPUTER,
        isSpawned: true, isDestroyed: false, position, onBridge: false,
        zone: ZoneType.Ground, direction: 0,
        veteranLevel: options.level ?? VeteranLevel.None,
        veteranTrait: { hasVeteranAbility: (ability: VeteranAbility) => abilities.includes(ability) },
        get tile() { return position.tile; },
        get tileElevation() { return position.tileElevation; },
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isVehicle: () => false, isInfantry: () => true, isAircraft: () => false,
        isBuilding: () => false, isOverlay: () => false, isTerrain: () => false, isTechno: () => true,
        isSmudge: () => false,
    };
    position.tile = world.tileAt(rx, ry);
    position.subCell = 0;
    obj.moveTrait = new MoveTrait(obj, world.occupation as any);
    obj.unitOrderTrait = new UnitOrderTrait(obj);
    world.occupation.occupyTileRange(obj.tile, obj);
    return obj;
}

type Kind = 'infantry' | 'vehicle' | 'building';

function makeWeapon(firer: any, type: WeaponType, speedByte: number, name = 'Slow',
    projectile: any = HOMING, range = 6) {
    const rules: any = { name, damage: 50, rof: 10, range, burst: 1, iniSpeed: 0, speedByte };
    return new Weapon(type, firer, rules, { rules: {} } as any, projectile, new FlhCoords([0, 0, 0]), {} as any);
}

/** A firer of the given kind with the primary weapon's speed byte (and optional secondary). */
function armedFirer(kind: Kind, primarySpeed: number, secondarySpeed?: number,
    primary?: { projectile: any; range: number; name: string }) {
    const firer: any = {
        id: nextId++, name: 'FIRER', owner: HUMAN, isDestroyed: false, lastFireTick: -100,
        rules: { burst: 1, distributedFire: false, radialFireSegments: 0, fighter: false },
        art: { turretOffset: 0 }, direction: 0, turretTrait: { facing: 0 },
        crateBonuses: { firepower: 1 },
        position: { worldPosition: new Vector3(256, 0, 256), getMapPosition: () => ({ x: 256, y: 256 }) },
        isUnit: () => kind !== 'building', isVehicle: () => kind === 'vehicle', isAircraft: () => false,
        isInfantry: () => kind === 'infantry', isBuilding: () => kind === 'building', isTechno: () => true,
        getFoundationCenterOffset: () => ({ x: 0, y: 0 }),
    };
    firer.primaryWeapon = primary
        ? makeWeapon(firer, WeaponType.Primary, primarySpeed, primary.name, primary.projectile, primary.range)
        : makeWeapon(firer, WeaponType.Primary, primarySpeed);
    if (secondarySpeed !== undefined) {
        firer.secondaryWeapon = makeWeapon(firer, WeaponType.Secondary, secondarySpeed, 'Sec');
    }
    return firer;
}

function shoot(world: World, weapon: Weapon, victim: any) {
    weapon.fire(new Target(victim, victim.tile, world.occupation), world.game);
}

const scatters = (unit: any) => unit.unitOrderTrait.getTasks().filter((t: any) => t instanceof ScatterTask);

describe('the Incoming conversion 0x474810 (AC-1, AC-2)', () => {
    test('AC-1: iniSpeedToRetailByte maps 10 to 25, 100 to 255, -5 to 0, 150 to 255, 0 to 0', () => {
        expect(ObjectRules.iniSpeedToRetailByte(10)).toBe(25);
        expect(ObjectRules.iniSpeedToRetailByte(100)).toBe(255);
        expect(ObjectRules.iniSpeedToRetailByte(-5)).toBe(0);
        expect(ObjectRules.iniSpeedToRetailByte(150)).toBe(255);
        expect(ObjectRules.iniSpeedToRetailByte(0)).toBe(0);
        expect(ObjectRules.iniSpeedToRetailByte(1)).toBe(2);
    });

    test('AC-1: CombatDamageRules reads Incoming through it, an absent key as 0', () => {
        const read = (text: string) =>
            new CombatDamageRules().readIni(new IniFile(text).getSection('CombatDamage'));
        expect(read('[CombatDamage]\nIncoming=10\n').incoming).toBe(25);
        expect(read('[CombatDamage]\nIncoming=100\n').incoming).toBe(255);
        expect(read('[CombatDamage]\nIncoming=-5\n').incoming).toBe(0);
        expect(read('[CombatDamage]\nCrush=1.8\n').incoming).toBe(0);
    });

    test('AC-2: WeaponRules.speedByte holds Speed through it, an absent key as 0', () => {
        const ini = new IniFile('[Slow]\nSpeed=1\n[Fast]\nSpeed=100\n[None]\nDamage=5\n');
        expect(new WeaponRules(ini.getSection('Slow')).speedByte).toBe(2);
        expect(new WeaponRules(ini.getSection('Fast')).speedByte).toBe(255);
        expect(new WeaponRules(ini.getSection('None')).speedByte).toBe(0);
    });

    test('AC-2: CalculateSpeed 0x7729F0 replaces the byte for a ROT 0 projectile', () => {
        const ini = new IniFile('[Ivan]\nRange=1.5\n[Long]\nRange=6\nSpeed=1\n[Sentinel]\nRange=-2\n'
            + '[Invisible]\nInviso=yes\n[Float]\nFloater=yes\n[Homing]\nROT=10\n');
        const weapon = (name: string) => new WeaponRules(ini.getSection(name));
        const projectile = (name: string) => new ProjectileRules(ObjectType.Projectile, ini.getSection(name)!);
        const byte = (w: string, p: string) => ObjectRules.retailWeaponSpeedByte(weapon(w), projectile(p), GRAVITY);
        // trunc(sqrt(384 x 6 x 1.2)) = trunc(52.58)
        expect(byte('Ivan', 'Invisible')).toBe(52);
        // trunc(sqrt(1536 x 6 x 1.2)) = trunc(105.16); the Speed key is ignored
        expect(byte('Long', 'Invisible')).toBe(105);
        // Floater halves Gravity: trunc(sqrt(384 x 3 x 1.2)) = trunc(37.18)
        expect(byte('Ivan', 'Float')).toBe(37);
        // Range=-2 is -512 leptons; Math__Sqrt negates: trunc(sqrt(3686.4)) = 60
        expect(byte('Sentinel', 'Invisible')).toBe(60);
        // ROT > 0 keeps the Speed key through 0x474810
        expect(byte('Long', 'Homing')).toBe(2);
        expect(byte('Ivan', 'Homing')).toBe(0);
        // No projectile at all keeps it too
        expect(ObjectRules.retailWeaponSpeedByte(weapon('Long'), undefined, GRAVITY)).toBe(2);
    });
});

describe('an infantry shot with a slow primary scatters the target cell (AC-3..AC-9)', () => {
    test('AC-3: a slow primary shot at a computer E1 queues exactly one ScatterTask', () => {
        const world = makeWorld();
        const victim = spawnUnit(world, RIFLEMAN, 4, 4);
        const firer = armedFirer('infantry', 0);
        shoot(world, firer.primaryWeapon, victim);
        expect(world.projectiles).toHaveLength(1);
        expect(scatters(victim)).toHaveLength(1);
    });

    test('AC-4: a primary speed byte equal to Incoming scatters nothing', () => {
        const world = makeWorld();
        const victim = spawnUnit(world, RIFLEMAN, 4, 4);
        shoot(world, armedFirer('infantry', INCOMING).primaryWeapon, victim);
        expect(world.projectiles).toHaveLength(1);
        expect(scatters(victim)).toHaveLength(0);
        // One below does scatter.
        const world2 = makeWorld();
        const victim2 = spawnUnit(world2, RIFLEMAN, 4, 4);
        shoot(world2, armedFirer('infantry', INCOMING - 1).primaryWeapon, victim2);
        expect(scatters(victim2)).toHaveLength(1);
    });

    test('AC-5: a fast secondary fired with a slow primary still scatters', () => {
        const world = makeWorld();
        const victim = spawnUnit(world, RIFLEMAN, 4, 4);
        const firer = armedFirer('infantry', 0, 255);
        shoot(world, firer.secondaryWeapon, victim);
        expect(scatters(victim)).toHaveLength(1);
    });

    test('AC-5: a slow secondary fired with a fast primary scatters nothing', () => {
        const world = makeWorld();
        const victim = spawnUnit(world, RIFLEMAN, 4, 4);
        const firer = armedFirer('infantry', 255, 0);
        shoot(world, firer.secondaryWeapon, victim);
        expect(world.projectiles).toHaveLength(1);
        expect(scatters(victim)).toHaveLength(0);
    });

    test('AC-6: a human rookie E1 with no elite cellmate gets no ScatterTask', () => {
        const world = makeWorld();
        const victim = spawnUnit(world, RIFLEMAN, 4, 4, { owner: HUMAN });
        shoot(world, armedFirer('infantry', 0).primaryWeapon, victim);
        expect(world.projectiles).toHaveLength(1);
        expect(victim.unitOrderTrait.getTasks()).toEqual([]);
    });

    test('AC-7: a human veteran GHOST holding SCATTER gets a ScatterTask', () => {
        const world = makeWorld();
        const seal = spawnUnit(world, SEAL, 4, 4, {
            owner: HUMAN, level: VeteranLevel.Veteran, abilities: [VeteranAbility.SCATTER],
        });
        shoot(world, armedFirer('infantry', 0).primaryWeapon, seal);
        expect(scatters(seal)).toHaveLength(1);
    });

    test('AC-8: an infantry DeathWeapon shot runs no Incoming scatter', () => {
        const world = makeWorld();
        const victim = spawnUnit(world, RIFLEMAN, 4, 4);
        const firer = armedFirer('infantry', 0);
        const death = makeWeapon(firer, WeaponType.DeathWeapon, 0, 'Death');
        shoot(world, death, victim);
        expect(world.projectiles).toHaveLength(1);
        expect(scatters(victim)).toHaveLength(0);
    });

    test('a stock IvanBomber (Invisible projectile, ROT 0, Range 1.5, no Speed key) scatters nothing', () => {
        const world = makeWorld();
        const victim = spawnUnit(world, RIFLEMAN, 4, 4);
        const ivan = { name: 'IvanBomber', projectile: INVISIBLE, range: 1.5 };
        shoot(world, armedFirer('infantry', 0, undefined, ivan).primaryWeapon, victim);
        expect(world.projectiles).toHaveLength(1);
        expect(scatters(victim)).toHaveLength(0);
    });

    test('AC-9: a vehicle and a building with a slow weapon scatter nothing', () => {
        for (const kind of ['vehicle', 'building'] as Kind[]) {
            const world = makeWorld();
            const victim = spawnUnit(world, RIFLEMAN, 4, 4);
            shoot(world, armedFirer(kind, 0).primaryWeapon, victim);
            expect(world.projectiles).toHaveLength(1);
            expect(scatters(victim)).toHaveLength(0);
        }
    });
});

// The cache is untracked: a worktree has none, so the main tree's copy is the second place to look.
const STOCK_INI_PATHS = [
    new URL('../../../../kflow/sources/gamemd-decompile/cache/rulesmd.ini', import.meta.url),
    new URL('../../../../../../ra2yr-web/kflow/sources/gamemd-decompile/cache/rulesmd.ini', import.meta.url),
];
const STOCK_INI = STOCK_INI_PATHS.find(path => existsSync(path)) ?? STOCK_INI_PATHS[0];

describe.skipIf(!existsSync(STOCK_INI))('stock data (AC-10)', () => {
    test('AC-10: the only stock infantry whose Primary or ElitePrimary final byte is below stock Incoming is WEEDGUY', () => {
        const ini = new IniFile(readFileSync(STOCK_INI, 'utf-8'));
        const incoming = new CombatDamageRules().readIni(ini.getSection('CombatDamage')).incoming;
        expect(incoming).toBe(25);
        const gravity = ini.getSection('AudioVisual')!.getNumber('Gravity');
        expect(gravity).toBe(6);
        const bytes: Record<string, number> = {};
        const slow: string[] = [];
        for (const name of ini.getSection('InfantryTypes')!.entries.values()) {
            const unit = ini.getSection(String(name));
            if (!unit) {
                continue;
            }
            for (const key of ['Primary', 'ElitePrimary']) {
                const weaponName = unit.getString(key);
                const section = weaponName ? ini.getSection(weaponName) : undefined;
                if (!section) {
                    continue;
                }
                const weapon = new WeaponRules(section);
                const projectileSection = weapon.projectile ? ini.getSection(weapon.projectile) : undefined;
                const projectile = projectileSection ? new ProjectileRules(ObjectType.Projectile, projectileSection) : undefined;
                const byte = ObjectRules.retailWeaponSpeedByte(weapon, projectile, gravity);
                bytes[weaponName] = byte;
                if (byte < incoming && !slow.includes(String(name))) {
                    slow.push(String(name));
                }
            }
        }
        // The three suicide bombers that the Speed key alone put below Incoming.
        expect([bytes.IvanBomber, bytes.IvanBomberE, bytes.TerrorBomb]).toEqual([52, 52, 52]);
        // WEEDGUY (TechLevel=-1, a holder that registers [NukeCarrier]) is the
        // one hit: GiantNukeUp has no ROT and NukeCarrier no Range, so 0.
        // No buildable stock infantry reaches the scatter.
        expect(bytes.NukeCarrier).toBe(0);
        expect(slow.sort()).toEqual(['WEEDGUY']);
    });
});
