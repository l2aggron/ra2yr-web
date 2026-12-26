import { afterEach, describe, expect, spyOn, test } from 'bun:test';
// GameObject sits in an import cycle with the trait registry; loading a trait
// first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { Game } from '@/game/Game';
import { Coords } from '@/game/Coords';
import { Target } from '@/game/Target';
import { Warhead } from '@/game/Warhead';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { Projectile } from '@/game/gameobject/Projectile';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { ArmorType } from '@/game/type/ArmorType';
import { LandType } from '@/game/type/LandType';
import { isHousePath } from '@/game/trigger/condition/DestroyCounterPath';

// Task destroyer-info-producers (1.9f, AC-1..AC-7). Retail BulletClass::Detonate 0x4690B0
// hands DamageArea the bullet's Owner (+0xB0) as the source techno and Owner->Owner (+0x21C),
// read at detonation, as the source house (c:84305-84315). A shrapnel child takes the parent
// bullet's Owner (0x46A310 c:84823-84830) and so does an airburst child (0x4690B0
// c:84491-84581). The port names that techno `destroyer` on the attacker info; `obj` (the
// veterancy scorer) stays empty on a sub-bullet.
//
// Real: Game.prototype.createProjectile / createLooseProjectile, Projectile (onSpawn,
// detonate, createSubProjectile), ObjectPosition, Target, CollisionHelper, Warhead.detonate,
// isHousePath. Faked: the Game around them, as in AirburstEndToEnd.test.ts - a flat 12x12
// grid, a spawnObject that calls the real onSpawn, an afterTick queue drained by hand.

/**
 * [V3Airburst] .. [V3HE] and [ChaosAttack] .. [PsychGasCreate] verbatim from retail rulesmd.ini
 * (the Range comment of [ChaosAttack] dropped)
 * (kflow/sources/gamemd-decompile/cache/rulesmd.ini). The four Test* sections are test data,
 * not retail: a shrapnel bullet whose fragments carry shrapnel of their own, so a child of a
 * child exists.
 */
const RULESMD = `[V3Airburst]
Damage=25 ; just a little extra
Range=.55
Projectile=V3AirburstP
Warhead=V3HE

[V3Cluster]
Damage=80
ROF=80
Projectile=ClusterBits
Range=6
Speed=20
Warhead=V3HE

[V3AirburstP] ;this is transition between unit rocket and little missiles
Proximity=yes
Dropping=yes
Cluster=9
Image=none
Airburst=yes
AirburstWeapon=V3Cluster
Ranged=yes
AA=no
ROT=4

[ClusterBits]
Arm=2
Shadow=no
Proximity=yes
Ranged=yes
Image=DRAGON
ROT=60

[V3HE]\t; SJM: This is not used on V3ROCKET.
CellSpread=.9
PercentAtMax=1
Wall=yes
Wood=yes
Verses=100%,100%,100%,30%,5%,5%,85%,50%,30%,100%,0%
Conventional=yes
Rocker=no
InfDeath=2
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG,TWLT070
Tiberium=yes
Sparky=no

[ChaosAttack]
Damage=600
ROF=30
Range=3
Projectile=InvisibleLow
Speed=30
Warhead=PsychGasCreate

[InvisibleLow]
Inviso=yes
Image=none
SubjectToCliffs=yes
SubjectToElevation=yes
SubjectToWalls=yes

[PsychGasCreate]
CellSpread=3
PercentAtMax=1
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,100%
InfDeath=1
AnimList=CDGAS
Psychedelic=yes

[TestShrapGun]
Damage=10
Range=5
Speed=20
Projectile=TestShrapP
Warhead=V3HE

[TestShrapP]
ShrapnelWeapon=TestFrag
ShrapnelCount=2
Image=none

[TestFrag]
Damage=5
Range=3
Speed=20
Projectile=TestFragP
Warhead=V3HE

[TestFragP]
ShrapnelWeapon=TestFrag
ShrapnelCount=1
Image=none
`;

const ini = new IniFile(RULESMD);
const section = (name: string) => {
    const s = ini.getSection(name);
    if (!s) {
        throw new Error(`No [${name}] in the rulesmd excerpt`);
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

const house = (name: string) => ({ name, isCombatant: () => true });

/** A vehicle on `tile` owned by `owner`, with a health trait that takes every hit. */
function makeVehicle(name: string, tile: any, owner: any) {
    return {
        id: 0,
        name,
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
        position: {
            worldPosition: Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, 0),
            tileElevation: 0,
        },
        rules: {
            armor: ArmorType.None,
            warpable: true, immune: false, immuneToRadiation: false,
            immuneToPsionics: false, immuneToPsionicWeapons: false,
            immuneToPoison: false, invisibleInGame: false, fraidycat: false,
            insignificant: false, typeImmune: false, wall: false,
        },
        crateBonuses: { armor: 1 },
        healthTrait: {
            health: 100,
            getHitPoints: () => 1000,
            projectDamage: () => undefined,
            inflictDamage: () => undefined,
            healBy: () => undefined,
        },
        moveTrait: { reservedPathNodes: [], isIdle: () => true, velocity: { length: () => 0 } },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { hasTasks: () => true, addTask: () => undefined },
        onAttack: () => undefined,
        applyRocking: () => undefined,
        isTechno: () => true,
        isUnit: () => true,
        isVehicle: () => true,
        isInfantry: () => false,
        isAircraft: () => false,
        isBuilding: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isBridge: () => false,
    };
}

/** The world around the projectiles: a victim on cell (6,6), the shooter far off on (0,0). */
function makeWorld() {
    const tiles = makeTiles();
    const allies = house('Americans');
    const victim: any = makeVehicle('VICTIM', tiles.getByMapCoords(6, 6), house('Russians'));
    const shooter: any = makeVehicle('SHOOTER', tiles.getByMapCoords(0, 0), allies);
    shooter.id = 900;
    const occupants = [victim];
    const objectsOn = (tile: any) => occupants.filter((o) => o.tile === tile);
    const tileOccupation = {
        getObjectsOnTile: objectsOn,
        getObjectsOnTileByLayer: objectsOn,
        getBridgeOnTile: () => undefined,
        getBridgeOverlayOnTile: () => undefined,
    };
    const live = new Set<any>();
    const spawned: any[] = [];
    let afterTick: { run(): void }[] = [];
    let nextId = 1;
    const weaponRules = new Map<string, WeaponRules>();
    const projectileRules = new Map<string, ProjectileRules>();
    const warheadRules = new Map<string, WarheadRules>();
    const game: any = {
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
            isWithinHardBounds: () => true,
            tileOccupation,
            getObjectsOnTile: objectsOn,
            getGroundObjectsOnTile: objectsOn,
        },
        alliances: { areAllied: () => false },
        gameOpts: { destroyableBridges: true },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        mapRadiationTrait: { createRadSite: () => undefined },
        generateRandomInt: (min: number) => min,
        generateRandom: () => 0,
        isValidTarget: () => true,
        createObject: (type: ObjectType, name: string) => {
            const projectile: any = Projectile.factory(name, game.rules.getProjectile(name), {}, tileOccupation as any);
            projectile.id = nextId++;
            projectile.position = new ObjectPosition(tiles as any, tileOccupation as any);
            return projectile;
        },
        createProjectile(projectileName: string, fromObject: any, weapon: any, target: any, isShrapnel: boolean) {
            return (Game.prototype as any).createProjectile.call(this, projectileName, fromObject, weapon, target, isShrapnel);
        },
        createLooseProjectile(weaponName: string, fromPlayer: any, target: any) {
            return (Game.prototype as any).createLooseProjectile.call(this, weaponName, fromPlayer, target);
        },
        createTarget: (obj: any, tile: any) => new Target(obj, tile, tileOccupation),
        spawnObject: (obj: any, tile: any) => {
            obj.position.tile = tile;
            live.add(obj);
            spawned.push(obj);
            obj.onSpawn(game);
        },
        destroyObject: (obj: any) => {
            obj.isDestroyed = true;
            obj.isSpawned = false;
            live.delete(obj);
        },
        unspawnObject: (obj: any) => {
            obj.isSpawned = false;
            live.delete(obj);
        },
        afterTick: (action: { run(): void }) => { afterTick.push(action); },
    };
    const drainAfterTick = () => {
        const queue = afterTick;
        afterTick = [];
        queue.forEach((action) => action.run());
    };
    return { game, victim, shooter, allies, occupants, spawned, drainAfterTick };
}

type World = ReturnType<typeof makeWorld>;

/** Places `projectile` over the victim cell and spawns it. */
function launch(world: World, projectile: any): any {
    projectile.position.moveToTileCoords(6.5, 6.5);
    projectile.position.tileElevation = 0;
    world.game.spawnObject(projectile, projectile.position.tile);
    world.drainAfterTick();
    return projectile;
}

/** A bullet of `weaponName` fired by the shooter at the victim, through Game.createProjectile. */
function fire(world: World, weaponName: string): any {
    const target = world.game.createTarget(world.victim, world.victim.tile);
    const loose = world.game.createLooseProjectile(weaponName, world.shooter.owner, target);
    return launch(world, world.game.createProjectile(loose.name, world.shooter, loose.fromWeapon, target, false));
}

let detonateSpy: ReturnType<typeof spyOn> | undefined;
afterEach(() => {
    detonateSpy?.mockRestore();
    detonateSpy = undefined;
});

/**
 * Detonates `projectile` and returns the attacker info of every Warhead.detonate call it
 * made, plus the sub-bullets it spawned. The afterTick queue is left undrained on purpose: a
 * sub-bullet spawned next to its target runs its first update from there and detonates on
 * its own, and each test detonates every sub-bullet by hand, one at a time.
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

describe('destroyer-info-producers: sub-bullets name the parent\'s shooter (1.9f)', () => {
    test('1.9f AC-1 / AC-4 a shrapnel child of a bullet fired by U names U as destroyer and has no obj', () => {
        const world = makeWorld();
        const parent = fire(world, 'TestShrapGun');
        const main = blast(world, parent);
        expect(main.infos).toHaveLength(1);
        // The main bullet's own blast: obj is the shooter, no separate destroyer (AC-13 shape).
        expect(main.infos[0].obj).toBe(world.shooter);
        expect(main.infos[0].destroyer).toBeUndefined();
        const shrapnel = main.children.filter((p: any) => p.name === 'TestFragP');
        expect(shrapnel).toHaveLength(2);
        for (const child of shrapnel) {
            const { infos } = blast(world, child);
            expect(infos).toHaveLength(1);
            expect(infos[0].destroyer).toBe(world.shooter);
            expect(infos[0].obj).toBeUndefined();
            expect(infos[0].player).toBe(world.allies);
            // Retail's techno path (source techno owned by the source house).
            expect(isHousePath(infos[0])).toBe(false);
        }
    });

    test('1.9f AC-2 / AC-4 an AirburstWeapon child names the parent\'s shooter as destroyer', () => {
        const world = makeWorld();
        const parent = fire(world, 'V3Airburst');
        expect(parent.rules.airburst).toBe(true);
        const main = blast(world, parent);
        const subs = main.children.filter((p: any) => p.name === 'ClusterBits');
        expect(subs).toHaveLength(9);
        for (const sub of subs) {
            const { infos } = blast(world, sub);
            expect(infos.length).toBeGreaterThan(0);
            for (const info of infos) {
                expect(info.destroyer).toBe(world.shooter);
                expect(info.obj).toBeUndefined();
                expect(isHousePath(info)).toBe(false);
            }
        }
    });

    test('1.9f AC-3 a child of a child carries the same destroyer', () => {
        const world = makeWorld();
        const [child] = blast(world, fire(world, 'TestShrapGun')).children;
        const grandchildren = blast(world, child).children;
        expect(grandchildren).toHaveLength(1);
        const { infos } = blast(world, grandchildren[0]);
        expect(infos).toHaveLength(1);
        expect(infos[0].destroyer).toBe(world.shooter);
        expect(infos[0].obj).toBeUndefined();
    });
});

describe('destroyer-info-producers: the house is the shooter\'s owner at detonation (1.9f)', () => {
    test('1.9f AC-5 a bullet whose shooter changed owner in flight blasts for the new owner', () => {
        const world = makeWorld();
        const parent = fire(world, 'TestShrapGun');
        const yuri = house('YuriCountry');
        world.shooter.owner = yuri;
        const { infos } = blast(world, parent);
        expect(infos[0].player).toBe(yuri);
        expect(infos[0].obj).toBe(world.shooter);
        expect(isHousePath(infos[0])).toBe(false);
    });

    test('1.9f AC-6 a sub-bullet blasts for the parent shooter\'s current owner', () => {
        const world = makeWorld();
        const [child] = blast(world, fire(world, 'TestShrapGun')).children;
        const yuri = house('YuriCountry');
        world.shooter.owner = yuri;
        const { infos } = blast(world, child);
        expect(infos[0].player).toBe(yuri);
        expect(infos[0].destroyer).toBe(world.shooter);
    });

    test('1.9f AC-5b a psychedelic shot whose shooter changed owner in flight spares the new owner\'s units, not the old one\'s', () => {
        // Retail reaches Psychedelic through ReceiveDamage with the DamageArea house, which is
        // Owner->Owner read at detonation (0x4690B0 c:84305-84308), the same as AC-5.
        const world = makeWorld();
        const yuri = house('YuriCountry');
        world.victim.owner = yuri;
        const oldSide: any = makeVehicle('OLDSIDE', world.game.map.tiles.getByMapCoords(7, 6), world.allies);
        world.occupants.push(oldSide);
        const berserked: string[] = [];
        for (const unit of [world.victim, oldSide]) {
            unit.berserkTrait = { refresh: () => berserked.push(unit.name) };
        }
        // An Inviso bullet detonates on its first update, so it is built and placed but not
        // spawned: the owner change lands between the shot and the one detonation.
        const target = world.game.createTarget(world.victim, world.victim.tile);
        const loose = world.game.createLooseProjectile('ChaosAttack', world.shooter.owner, target);
        const bullet = world.game.createProjectile(loose.name, world.shooter, loose.fromWeapon, target, false);
        expect(bullet.rules.inviso).toBe(true);
        bullet.position.moveToTileCoords(6.5, 6.5);
        bullet.position.tileElevation = 0;
        world.shooter.owner = yuri;
        blast(world, bullet);
        expect(berserked).toEqual(['OLDSIDE']);
    });

    test('1.9f AC-7 a loose projectile with no shooter keeps its fromPlayer, and so do its children', () => {
        const world = makeWorld();
        const target = world.game.createTarget(world.victim, world.victim.tile);
        const loose = launch(world, world.game.createLooseProjectile('TestShrapGun', world.allies, target));
        const main = blast(world, loose);
        expect(main.infos[0].player).toBe(world.allies);
        expect(main.infos[0].obj).toBeUndefined();
        expect(main.infos[0].destroyer).toBeUndefined();
        const { infos } = blast(world, main.children[0]);
        expect(infos[0].player).toBe(world.allies);
        expect(infos[0].obj).toBeUndefined();
        expect(infos[0].destroyer).toBeUndefined();
    });
});
