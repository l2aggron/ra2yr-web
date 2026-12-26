import { afterEach, describe, expect, spyOn, test } from 'bun:test';
// GameObject sits in an import cycle with the trait registry; loading a trait
// first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { Game } from '@/game/Game';
import { Coords } from '@/game/Coords';
import { Player } from '@/game/Player';
import { Target } from '@/game/Target';
import { Traits } from '@/game/Traits';
import { Warhead } from '@/game/Warhead';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { Projectile } from '@/game/gameobject/Projectile';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { ArmorType } from '@/game/type/ArmorType';
import { LandType } from '@/game/type/LandType';

// Task ownerless-bullet-score (1.9h, AC-1..AC-15). Retail ObjectClass's constructor puts every
// object, bullets included, into one array (c:417413-417422); AnnounceExpiredPointer 0x7258D0
// walks it for each object that leaves (c:664103-664116), and BulletClass::PointerExpired
// 0x4684E0 nulls the bullet's Owner (+0xB0) when the leaver is that Owner (c:83357-83359). An
// object leaves on death (ReceiveDamage -> Disappear 0x5F5280, c:419003 -> c:418802) and on
// Limbo (0x5F4D30 always calls Disappear(1), c:418541). +0xB0 is written only by the
// constructor and Init (c:82093), so an unloaded shooter does not get its bullets back. With
// no Owner, Detonate passes a null source and a null house to DamageArea (c:84305-84308):
// RegisterDestruction(null) (c:418997) scores nobody, gives no kill and no experience
// (c:636174-636225, c:636264, c:636281), while the victim's loss counters still rise under
// !DontScore (c:636259, c:636280).
//
// Real: Game.prototype (destroyObject, limboObject, unlimboObject, createProjectile,
// createLooseProjectile, areFriendly and the bullet-owner walk), Projectile (onSpawn,
// detonate, createSubProjectile), Warhead (detonate, inflictDamage, killTarget), Weapon.fire,
// registerKillCredit, VeteranTrait, Player. Faked: the world around them, as in
// DestroyerInfoProducers.test.ts - a flat 12x12 grid, spawn and unspawn without a renderer,
// and afterTick work that never runs.

/**
 * Test data, not retail: one plain gun, one AffectsAllies=no gun, one heal gun, one
 * LimboLaunch gun and one shrapnel gun whose fragments carry no shrapnel of their own.
 * Task 1.9g adds a shrapnel gun whose one fragment (TestShrapFrag, damage 1) throws two
 * fragments of its own, and an airburst gun whose nine sub-bullets are TestFrag (damage 5).
 * The Verses list has the eleven armour slots at 100% so every hit lands in full.
 */
const RULESMD = `[TestGun]
Damage=10
Range=5
Speed=20
Projectile=TestP
Warhead=TestHE

[TestNoAllyGun]
Damage=10
Range=5
Speed=20
Projectile=TestP
Warhead=TestNoAllyHE

[TestHealGun]
Damage=-50
Range=5
Speed=20
Projectile=TestP
Warhead=TestHealWH

[TestLimboGun]
Damage=10
Range=5
Speed=20
LimboLaunch=yes
Projectile=TestP
Warhead=TestHE

[TestShrapGun]
Damage=10
Range=5
Speed=20
Projectile=TestShrapP
Warhead=TestHE

[TestFrag]
Damage=5
Range=3
Speed=20
Projectile=TestP
Warhead=TestHE

[TestShrapShrapGun]
Damage=10
Range=5
Speed=20
Projectile=TestShrap2P
Warhead=TestHE

[TestShrapFrag]
Damage=1
Range=3
Speed=20
Projectile=TestShrapP
Warhead=TestHE

[TestAirburstGun]
Damage=10
Range=5
Speed=20
Projectile=TestAirburstP
Warhead=TestHE

[TestP]
Image=none

[TestShrap2P]
ShrapnelWeapon=TestShrapFrag
ShrapnelCount=1
Image=none

[TestAirburstP]
Airburst=yes
AirburstWeapon=TestFrag
Image=none

[TestShrapP]
ShrapnelWeapon=TestFrag
ShrapnelCount=2
Image=none

[TestHE]
CellSpread=.9
PercentAtMax=1
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%

[TestNoAllyHE]
CellSpread=.9
PercentAtMax=1
AffectsAllies=no
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%

[TestHealWH]
CellSpread=.9
PercentAtMax=1
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
`;

const ini = new IniFile(RULESMD);
const section = (name: string) => {
    const s = ini.getSection(name);
    if (!s) {
        throw new Error(`No [${name}] in the test rules`);
    }
    return s;
};

const MAP_SIZE = 12;

function makeTiles() {
    const tiles = new Map<string, any>();
    const getByMapCoords = (rx: number, ry: number) => {
        if (rx < 0 || ry < 0 || rx >= MAP_SIZE || ry >= MAP_SIZE) {
            return undefined;
        }
        const key = `${rx},${ry}`;
        if (!tiles.has(key)) {
            tiles.set(key, { rx, ry, z: 0, rampType: 0, landType: LandType.Clear });
        }
        return tiles.get(key);
    };
    return {
        getByMapCoords,
        getPlaceholderTile: (rx: number, ry: number) => ({ rx, ry, z: 0, rampType: 0, landType: LandType.Clear }),
    };
}

/** Promotion needs cost x 3 = 3000 points, so one 500-cost kill adds xp and promotes nobody. */
const veteranRules: any = {
    veteranRatio: 3,
    veteranCap: VeteranLevel.Elite,
    veteranSpeed: 1,
    veteranArmor: 1,
    veteranCombat: 1,
    veteranROF: 1,
    veteranSight: 1,
};

let nextObjectId = 100;

/** A vehicle on `tile` owned by `owner`, with `hitPoints` and a health trait that records every hit and heal. */
function makeVehicle(name: string, tile: any, owner: any, hitPoints: number, cost = 500) {
    const hits: number[] = [];
    const heals: { amount: number; source: any }[] = [];
    let hp = hitPoints;
    const obj: any = {
        id: nextObjectId++,
        name,
        type: ObjectType.Vehicle,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        direction: 0,
        zone: ZoneType.Ground,
        onBridge: false,
        tile,
        tileElevation: 0,
        owner,
        veteranLevel: VeteranLevel.None,
        position: {
            tile,
            worldPosition: Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, 0),
            tileElevation: 0,
            getMapPosition: () => ({ x: (tile.rx + 0.5) * Coords.LEPTONS_PER_TILE, y: (tile.ry + 0.5) * Coords.LEPTONS_PER_TILE }),
        },
        rules: {
            cost,
            armor: ArmorType.None,
            warpable: true, immune: false, immuneToRadiation: false,
            immuneToPsionics: false, immuneToPsionicWeapons: false,
            immuneToPoison: false, invisibleInGame: false, fraidycat: false,
            insignificant: false, typeImmune: false, wall: false, dontScore: false,
            deathWeaponDamageModifier: 1, burst: 1, distributedFire: false, radialFireSegments: 0,
            veteranAbilities: new Set(), eliteAbilities: new Set(),
        },
        art: { turretOffset: 0 },
        traits: new Traits(),
        crateBonuses: { armor: 1, firepower: 1 },
        hits,
        heals,
        healthTrait: {
            health: 100,
            getHitPoints: () => hp,
            projectDamage: () => undefined,
            inflictDamage(amount: number) {
                hits.push(amount);
                hp = Math.max(0, hp - amount);
                this.health = hp ? 100 * hp / hitPoints : 0;
            },
            healBy: (amount: number, source: any) => heals.push({ amount, source }),
        },
        moveTrait: { reservedPathNodes: [], isIdle: () => true, velocity: { length: () => 0 } },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { hasTasks: () => true, addTask: () => undefined, isIdle: () => false },
        onAttack: () => undefined,
        onDestroy: () => undefined,
        dispose: () => undefined,
        applyRocking: () => undefined,
        resetGuardModeToIdle: () => undefined,
        isTechno: () => true,
        isUnit: () => true,
        isVehicle: () => true,
        isInfantry: () => false,
        isAircraft: () => false,
        isBuilding: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isBridge: () => false,
        isProjectile: () => false,
    };
    return obj;
}

/** A shooter with a live VeteranTrait, as ObjectFactory builds a Trainable one. */
function makeShooter(tile: any, owner: any) {
    const shooter = makeVehicle('SHOOTER', tile, owner, 1000, 1000);
    shooter.veteranTrait = new VeteranTrait(shooter, veteranRules);
    shooter.traits.add(shooter.veteranTrait);
    return shooter;
}

/**
 * The world: the shooter's house Americans, its ally Alliance, the enemy Russians. A victim
 * of Russians on cell (6,6) with `victimHitPoints`, the shooter far off on (0,0).
 */
function makeWorld(victimHitPoints = 5) {
    const tiles = makeTiles();
    const americans: any = new Player('Americans');
    const alliance: any = new Player('Alliance');
    const russians: any = new Player('Russians');
    const allied = (a: any, b: any) => (a === americans && b === alliance) || (a === alliance && b === americans);
    const victim: any = makeVehicle('VICTIM', tiles.getByMapCoords(6, 6), russians, victimHitPoints);
    const shooter: any = makeShooter(tiles.getByMapCoords(0, 0), americans);
    const occupants: any[] = [victim];
    const objectsOn = (tile: any) => occupants.filter((o) => o.tile === tile && !o.isDestroyed);
    const tileOccupation = {
        getObjectsOnTile: objectsOn,
        getObjectsOnTileByLayer: objectsOn,
        getBridgeOnTile: () => undefined,
        getBridgeOverlayOnTile: () => undefined,
    };
    const live = new Set<any>([shooter, victim]);
    const spawned: any[] = [];
    let nextId = 1;
    const weaponRules = new Map<string, WeaponRules>();
    const projectileRules = new Map<string, ProjectileRules>();
    const warheadRules = new Map<string, WarheadRules>();
    // The real Game methods run on this object; only the world around them is faked.
    const game: any = Object.create(Game.prototype);
    Object.assign(game, {
        currentTick: 0,
        updatableObjects: live,
        rules: {
            getWeapon: (name: string) => weaponRules.get(name) ?? weaponRules.set(name, new WeaponRules(section(name))).get(name),
            getProjectile: (name: string) => projectileRules.get(name) ?? projectileRules.set(name, new ProjectileRules(ObjectType.Projectile, section(name), 0, {})).get(name),
            getWarhead: (name: string) => warheadRules.get(name) ?? warheadRules.set(name, new WarheadRules(section(name))).get(name),
            audioVisual: { gravity: 6, weaponNullifyAnim: 'IRONFX' },
            combatDamage: { maxDamage: 10000, splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead' },
            general: { prism: { type: undefined } },
        },
        art: { hasObject: () => false },
        map: {
            tiles,
            mapBounds: { isWithinBounds: () => true, isWithinHardBounds: () => true },
            isWithinBounds: () => true,
            isWithinHardBounds: () => true,
            tileOccupation,
            getObjectsOnTile: objectsOn,
            getGroundObjectsOnTile: objectsOn,
        },
        alliances: { areAllied: allied, isAlliedWith: allied },
        sellTrait: { computePurchaseValue: (rules: any) => rules.cost },
        gameOpts: { destroyableBridges: true },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        mapRadiationTrait: { createRadSite: () => undefined },
        mapShroudTrait: { getPlayerShroud: () => null },
        generateRandomInt: (min: number) => min,
        generateRandom: () => 0,
        isValidTarget: () => true,
        getUnitSelection: () => ({
            isSelected: () => false,
            getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
            addToSelection: () => undefined,
            addUnitsToGroup: () => undefined,
        }),
        createObject: (type: ObjectType, name: string) => {
            const projectile: any = Projectile.factory(name, game.rules.getProjectile(name), {}, tileOccupation as any);
            projectile.id = nextId++;
            projectile.position = new ObjectPosition(tiles as any, tileOccupation as any);
            return projectile;
        },
        createTarget: (obj: any, tile: any) => new Target(obj, tile, tileOccupation),
        spawnObject: (obj: any, tile: any) => {
            obj.position.tile = tile;
            live.add(obj);
            spawned.push(obj);
            obj.onSpawn(game);
        },
        doSpawnObject: (obj: any, tile: any) => {
            obj.tile = tile;
            obj.isSpawned = true;
            live.add(obj);
        },
        doUnspawnObject: (obj: any) => {
            obj.isSpawned = false;
            live.delete(obj);
        },
        unspawnObject: (obj: any) => {
            obj.isSpawned = false;
            live.delete(obj);
        },
        // A projectile's own end (Projectile.detonate) skips the techno bookkeeping; every
        // techno goes through the real Game.destroyObject.
        destroyObject(obj: any, killer?: any, silent?: boolean, skipEvents?: boolean) {
            if (obj instanceof Projectile) {
                obj.isDestroyed = true;
                (obj as any).isSpawned = false;
                live.delete(obj);
                return;
            }
            return Game.prototype.destroyObject.call(game, obj, killer, silent, skipEvents);
        },
        // Never drained: see launch().
        afterTick: () => undefined,
    });
    return { game, tiles, victim, shooter, americans, alliance, russians, occupants, live, spawned };
}

type World = ReturnType<typeof makeWorld>;

/**
 * Places `projectile` over the victim cell and spawns it. Its afterTick work never runs:
 * a bullet over its target would run its first update from there and detonate at
 * once, and each test detonates every bullet by hand, after the event in flight.
 */
function launch(world: World, projectile: any): any {
    projectile.position.moveToTileCoords(6.5, 6.5);
    projectile.position.tileElevation = 0;
    world.game.spawnObject(projectile, projectile.position.tile);
    return projectile;
}

/** A bullet of `weaponName` fired by `shooter` at the victim, through Game.createProjectile. */
function fire(world: World, weaponName: string, shooter: any = world.shooter, weaponType = WeaponType.Primary): any {
    const target = world.game.createTarget(world.victim, world.victim.tile);
    const loose = world.game.createLooseProjectile(weaponName, shooter.owner, target);
    const weapon = { ...loose.fromWeapon, type: weaponType };
    return launch(world, world.game.createProjectile(loose.name, shooter, weapon, target, false));
}

/** The shooter boards a transport: the real Game.limboObject. */
const board = (world: World) => world.game.limboObject(world.shooter, { selected: false, controlGroup: undefined });
/** The shooter leaves the transport: the real Game.unlimboObject. */
const unload = (world: World) => world.game.unlimboObject(world.shooter, world.tiles.getByMapCoords(1, 1));

let detonateSpy: ReturnType<typeof spyOn> | undefined;
afterEach(() => {
    detonateSpy?.mockRestore();
    detonateSpy = undefined;
});

/**
 * Detonates `projectile` and returns the attacker info of every Warhead.detonate call it
 * made, plus the sub-bullets it spawned (their afterTick work never runs, so each
 * sub-bullet waits for its own blast() call).
 */
function blast(world: World, projectile: any): { infos: any[]; children: any[] } {
    detonateSpy ??= spyOn(Warhead.prototype, 'detonate');
    const callsBefore = detonateSpy.mock.calls.length;
    const spawnedBefore = world.spawned.length;
    projectile.detonate(world.game);
    return {
        infos: detonateSpy.mock.calls.slice(callsBefore).map((args: any[]) => args[8]),
        children: world.spawned.slice(spawnedBefore),
    };
}

const xpOf = (techno: any) => techno.veteranTrait.debugGetState().xp;

describe('ownerless-bullet-score: the harness credits a live shooter (control)', () => {
    test('1.9h control: a bullet of a live shooter that kills scores, counts and promotes', () => {
        const world = makeWorld();
        const { infos } = blast(world, fire(world, 'TestGun'));
        expect(infos[0].player).toBe(world.americans);
        expect(infos[0].obj).toBe(world.shooter);
        expect(world.victim.isDestroyed).toBe(true);
        expect(world.americans.score).toBe(500);
        expect(world.americans.getUnitsKilled(ObjectType.Vehicle)).toBe(1);
        expect(world.russians.getUnitsLost(ObjectType.Vehicle)).toBe(1);
        expect(xpOf(world.shooter)).toBe(500);
    });
});

describe('ownerless-bullet-score: death and limbo expire the bullet owner (1.9h)', () => {
    test('1.9h AC-1 / AC-2 the shooter dies in flight: the blast has no house and no source techno', () => {
        const world = makeWorld();
        const bullet = fire(world, 'TestGun');
        world.game.destroyObject(world.shooter);
        expect(world.shooter.isDestroyed).toBe(true);
        expect(bullet.bulletOwner).toBeUndefined();
        const { infos } = blast(world, bullet);
        expect(infos).toHaveLength(1);
        expect(infos[0].player).toBeUndefined();
        expect(infos[0].obj).toBeUndefined();
        expect(infos[0].destroyer).toBeUndefined();
    });

    test('1.9h AC-3 the shooter boards a transport in flight: the blast has no house', () => {
        const world = makeWorld();
        const bullet = fire(world, 'TestGun');
        board(world);
        const { infos } = blast(world, bullet);
        expect(infos[0].player).toBeUndefined();
        expect(infos[0].obj).toBeUndefined();
    });

    test('1.9h AC-4 the shooter is unloaded before its bullet lands: the blast still has no house', () => {
        const world = makeWorld();
        const bullet = fire(world, 'TestGun');
        board(world);
        unload(world);
        expect(world.shooter.isSpawned).toBe(true);
        const { infos } = blast(world, bullet);
        expect(infos[0].player).toBeUndefined();
        expect(infos[0].obj).toBeUndefined();
    });

    test('1.9h a bullet of another shooter keeps its owner when one shooter dies', () => {
        const world = makeWorld();
        const other = makeShooter(world.tiles.getByMapCoords(0, 1), world.americans);
        world.live.add(other);
        const bullet = fire(world, 'TestGun', other);
        world.game.destroyObject(world.shooter);
        expect(bullet.bulletOwner).toBe(other);
        const { infos } = blast(world, bullet);
        expect(infos[0].player).toBe(world.americans);
        expect(infos[0].obj).toBe(other);
    });
});

describe('ownerless-bullet-score: a kill by an ownerless bullet scores nobody (1.9h)', () => {
    test('1.9h AC-5 / AC-6 / AC-7 the dead shooter\'s house gains no score and no kill; the victim\'s house counts the loss', () => {
        const world = makeWorld();
        const bullet = fire(world, 'TestGun');
        world.game.destroyObject(world.shooter);
        blast(world, bullet);
        expect(world.victim.isDestroyed).toBe(true);
        expect(world.americans.score).toBe(0);
        expect(world.americans.getUnitsKilled(ObjectType.Vehicle)).toBe(0);
        expect(world.russians.getUnitsLost(ObjectType.Vehicle)).toBe(1);
    });

    test('1.9h AC-5 / AC-6 the same holds for a shooter in a transport', () => {
        const world = makeWorld();
        const bullet = fire(world, 'TestGun');
        board(world);
        blast(world, bullet);
        expect(world.victim.isDestroyed).toBe(true);
        expect(world.americans.score).toBe(0);
        expect(world.americans.getUnitsKilled(ObjectType.Vehicle)).toBe(0);
        expect(world.russians.getUnitsLost(ObjectType.Vehicle)).toBe(1);
    });

    test('1.9h AC-8 a shooter in a transport gains no veterancy from its bullet\'s kill', () => {
        const world = makeWorld();
        const bullet = fire(world, 'TestGun');
        board(world);
        blast(world, bullet);
        expect(world.victim.isDestroyed).toBe(true);
        expect(xpOf(world.shooter)).toBe(0);
    });

    test('1.9h AC-8 an unloaded shooter gains no veterancy from a bullet fired before it boarded', () => {
        const world = makeWorld();
        const bullet = fire(world, 'TestGun');
        board(world);
        unload(world);
        blast(world, bullet);
        expect(world.victim.isDestroyed).toBe(true);
        expect(xpOf(world.shooter)).toBe(0);
    });
});

describe('ownerless-bullet-score: AffectsAllies spares no house (1.9h)', () => {
    test('1.9h AC-9 an AffectsAllies=no blast of an ownerless bullet damages the former owner\'s own and allied units', () => {
        const world = makeWorld(1000);
        const cell = world.victim.tile;
        const mate = makeVehicle('MATE', cell, world.americans, 1000);
        const friend = makeVehicle('FRIEND', cell, world.alliance, 1000);
        world.occupants.push(mate, friend);
        const bullet = fire(world, 'TestNoAllyGun');
        world.game.destroyObject(world.shooter);
        blast(world, bullet);
        expect(mate.hits).toEqual([10]);
        expect(friend.hits).toEqual([10]);
        expect(world.victim.hits).toEqual([10]);
    });

    test('1.9h AC-9 control: with a live owner the same blast spares the owner\'s own and allied units', () => {
        const world = makeWorld(1000);
        const cell = world.victim.tile;
        const mate = makeVehicle('MATE', cell, world.americans, 1000);
        const friend = makeVehicle('FRIEND', cell, world.alliance, 1000);
        world.occupants.push(mate, friend);
        blast(world, fire(world, 'TestNoAllyGun'));
        expect(mate.hits).toEqual([]);
        expect(friend.hits).toEqual([]);
        expect(world.victim.hits).toEqual([10]);
    });
});

describe('ownerless-bullet-score: sub-bullets inherit the expired owner (1.9h)', () => {
    test('1.9h AC-10 / AC-11 a shrapnel child of a bullet whose shooter died carries no owner and blasts for no house', () => {
        const world = makeWorld(1000);
        const bullet = fire(world, 'TestShrapGun');
        world.game.destroyObject(world.shooter);
        const main = blast(world, bullet);
        expect(main.children).toHaveLength(2);
        for (const child of main.children) {
            expect(child.bulletOwner).toBeUndefined();
            const { infos } = blast(world, child);
            expect(infos).toHaveLength(1);
            expect(infos[0].player).toBeUndefined();
            expect(infos[0].obj).toBeUndefined();
            expect(infos[0].destroyer).toBeUndefined();
        }
    });

    test('1.9h AC-10 a child already in flight loses the owner when the parent\'s shooter dies', () => {
        const world = makeWorld(1000);
        const main = blast(world, fire(world, 'TestShrapGun'));
        expect(main.children.length).toBeGreaterThan(0);
        const child = main.children[0];
        expect(child.bulletOwner).toBe(world.shooter);
        world.game.destroyObject(world.shooter);
        expect(child.bulletOwner).toBeUndefined();
        const { infos } = blast(world, child);
        expect(infos[0].player).toBeUndefined();
        expect(infos[0].destroyer).toBeUndefined();
    });
});

describe('ownerless-bullet-score: shots that keep their owner (1.9h)', () => {
    test('1.9h AC-13 a LimboLaunch shot keeps the unit that fired it as bulletOwner', () => {
        const world = makeWorld();
        // A bullet the unit fired earlier is in flight when the LimboLaunch shot limbos it.
        const earlier = fire(world, 'TestGun');
        const rules = world.game.rules.getWeapon('TestLimboGun');
        expect(rules.limboLaunch).toBe(true);
        const weapon = new Weapon(WeaponType.Primary, world.shooter, rules,
            new Warhead(world.game.rules.getWarhead(rules.warhead)),
            world.game.rules.getProjectile(rules.projectile), new FlhCoords([0, 0, 0]), {} as any);
        const before = new Set(world.live);
        // The LimboLaunch bullet is placed without its onSpawn: only who owns it is in question.
        world.game.spawnObject = (obj: any, tile: any) => {
            obj.position.tile = tile;
            world.live.add(obj);
        };
        weapon.fire(world.game.createTarget(world.victim, world.victim.tile), world.game);
        const shots = [...world.live].filter((o) => o instanceof Projectile && !before.has(o));
        expect(shots).toHaveLength(1);
        expect(world.shooter.limboData).toBeDefined();
        expect(shots[0].bulletOwner).toBe(world.shooter);
        // The limbo itself still expired the earlier bullet.
        expect(earlier.bulletOwner).toBeUndefined();
    });

    test('1.9h AC-14 a death weapon fired while its unit is destroyed blasts for the dead unit\'s owner', () => {
        const world = makeWorld(1000);
        let deathShot: any;
        // The port fires the death weapon from the destroy itself (ArmedTrait's NotifyDestroy,
        // reached through obj.onDestroy), after the owner walk.
        world.shooter.onDestroy = () => {
            deathShot = fire(world, 'TestGun', world.shooter, WeaponType.DeathWeapon);
        };
        world.game.destroyObject(world.shooter);
        expect(deathShot).toBeDefined();
        expect(deathShot.bulletOwner).toBe(world.shooter);
        const { infos } = blast(world, deathShot);
        expect(infos[0].player).toBe(world.americans);
        expect(infos[0].obj).toBe(world.shooter);
    });

    test('1.9h AC-15 a heal bullet whose shooter expired heals without throwing, with no healer', () => {
        const world = makeWorld(1000);
        const bullet = fire(world, 'TestHealGun');
        world.game.destroyObject(world.shooter);
        expect(() => blast(world, bullet)).not.toThrow();
        expect(world.victim.heals).toEqual([{ amount: 50, source: undefined }]);
    });
});

// Task sub-bullet-kill-credit (1.9g, AC-1..AC-7, AC-12). A shrapnel or airburst child takes
// the parent's Owner (+0xB0, 0x46A310 c:84823-84830; airburst c:84502-84514, c:84547-84553),
// and its Detonate passes that Owner to DamageArea (c:84305-84315). RegisterDestruction
// 0x702D40 credits the experience from the same pointer as a direct kill (c:636174,
// c:636197-636203): there is no bullet test. The port's sub-bullet blast keeps `obj` empty
// and names the Owner as `destroyer`, and Game.destroyObject scores `obj ?? destroyer`.
// Victim of 12 hit points, cost 500; shooter cost 1000, VeteranRatio 3: one kill adds 500
// points, 500 / (1000 x 3) = 1/6 of a rank.
// AC-5, AC-6, AC-7 and AC-12 are guards: they were green before the change and pin what it must not break.

/**
 * Blasts `projectiles` one at a time, then the children each blast spawned, until none is
 * left, and returns the attacker info of every Warhead.detonate call in that order.
 */
function blastAll(world: World, projectiles: any[]): any[] {
    const infos: any[] = [];
    const queue = [...projectiles];
    while (queue.length) {
        const next = blast(world, queue.shift());
        infos.push(...next.infos);
        queue.push(...next.children);
    }
    return infos;
}

describe('1.9g sub-bullet kill credit', () => {
    test('1.9g AC-1 a shrapnel fragment that kills gives the parent\'s shooter the direct-kill XP', () => {
        const world = makeWorld(12);
        const main = blast(world, fire(world, 'TestShrapGun'));
        expect(world.victim.hits).toEqual([10]);
        expect(world.victim.isDestroyed).toBe(false);
        expect(main.children).toHaveLength(2);
        const first = blast(world, main.children[0]);
        expect(world.victim.hits).toEqual([10, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        // The fragment's blast: no veterancy scorer of its own, the parent's shooter as destroyer.
        expect(first.infos[0].obj).toBeUndefined();
        expect(first.infos[0].destroyer).toBe(world.shooter);
        expect(xpOf(world.shooter)).toBe(500);
        expect(xpOf(world.shooter) / (world.shooter.rules.cost * veteranRules.veteranRatio)).toBe(1 / 6);
        expect(world.shooter.veteranTrait.debugGetState().veteranLevel).toBe(VeteranLevel.None);
    });

    test('1.9g AC-2 an airburst sub-bullet that kills gives the parent\'s shooter the direct-kill XP', () => {
        const world = makeWorld(12);
        const main = blast(world, fire(world, 'TestAirburstGun'));
        expect(world.victim.hits).toEqual([10]);
        expect(main.children).toHaveLength(9);
        const first = blast(world, main.children[0]);
        expect(world.victim.hits).toEqual([10, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        expect(first.infos[0].obj).toBeUndefined();
        expect(first.infos[0].destroyer).toBe(world.shooter);
        expect(xpOf(world.shooter)).toBe(500);
    });

    test('1.9g AC-3 a fragment of a fragment that kills gives the original shooter the direct-kill XP', () => {
        const world = makeWorld(12);
        const main = blast(world, fire(world, 'TestShrapShrapGun'));
        expect(main.children).toHaveLength(1);
        const child = blast(world, main.children[0]);
        expect(world.victim.hits).toEqual([10, 1]);
        expect(world.victim.isDestroyed).toBe(false);
        expect(child.children).toHaveLength(2);
        const grandchild = blast(world, child.children[0]);
        expect(world.victim.hits).toEqual([10, 1, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        expect(grandchild.infos[0].obj).toBeUndefined();
        expect(grandchild.infos[0].destroyer).toBe(world.shooter);
        expect(xpOf(world.shooter)).toBe(500);
    });

    test('1.9g AC-4 a fragment that kills a veteran victim gives the same XP as a direct kill of it', () => {
        const direct = makeWorld(5);
        direct.victim.veteranLevel = VeteranLevel.Veteran;
        blast(direct, fire(direct, 'TestGun'));
        expect(direct.victim.isDestroyed).toBe(true);
        // 500 x 2 for a veteran victim (c:636178-636202).
        expect(xpOf(direct.shooter)).toBe(1000);

        const world = makeWorld(12);
        world.victim.veteranLevel = VeteranLevel.Veteran;
        blastAll(world, [fire(world, 'TestShrapGun')]);
        expect(world.victim.hits).toEqual([10, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        expect(xpOf(world.shooter)).toBe(1000);
    });

    test('1.9g AC-5 (guard: green before the change) a fragment made after the shooter went into limbo gives the unloaded shooter no XP', () => {
        const world = makeWorld(12);
        const bullet = fire(world, 'TestShrapGun');
        board(world);
        unload(world);
        expect(world.shooter.isSpawned).toBe(true);
        const main = blast(world, bullet);
        expect(main.children).toHaveLength(2);
        const infos = blastAll(world, main.children);
        expect(world.victim.hits).toEqual([10, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        expect(infos[0].obj).toBeUndefined();
        expect(infos[0].destroyer).toBeUndefined();
        expect(xpOf(world.shooter)).toBe(0);
    });

    test('1.9g AC-6 (guard: green before the change) a fragment in flight when the shooter went into limbo gives the unloaded shooter no XP', () => {
        const world = makeWorld(12);
        const main = blast(world, fire(world, 'TestShrapGun'));
        expect(main.children).toHaveLength(2);
        expect(main.children[0].bulletOwner).toBe(world.shooter);
        board(world);
        unload(world);
        expect(world.shooter.isSpawned).toBe(true);
        const infos = blastAll(world, main.children);
        expect(world.victim.hits).toEqual([10, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        expect(infos[0].destroyer).toBeUndefined();
        expect(xpOf(world.shooter)).toBe(0);
    });

    test('1.9g AC-7 (guard: green before the change) a fragment that kills a unit allied to the shooter leaves the shooter\'s XP unchanged', () => {
        const world = makeWorld(12);
        world.victim.owner = world.alliance;
        const infos = blastAll(world, [fire(world, 'TestShrapGun')]);
        expect(world.victim.hits).toEqual([10, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        expect(infos[1].destroyer).toBe(world.shooter);
        expect(xpOf(world.shooter)).toBe(0);
        expect(world.americans.score).toBe(0);
    });

    test('1.9g AC-12 (guard: green before the change) a fragment that kills raises the shooter\'s house score by the victim\'s value once', () => {
        const world = makeWorld(12);
        blastAll(world, [fire(world, 'TestShrapGun')]);
        expect(world.victim.hits).toEqual([10, 5]);
        expect(world.victim.isDestroyed).toBe(true);
        expect(world.americans.score).toBe(500);
        expect(world.americans.getUnitsKilled(ObjectType.Vehicle)).toBe(1);
        expect(world.russians.getUnitsLost(ObjectType.Vehicle)).toBe(1);
    });
});
