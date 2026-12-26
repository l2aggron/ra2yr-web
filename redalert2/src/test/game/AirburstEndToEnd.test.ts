import { describe, expect, test } from 'bun:test';
// GameObject sits in an import cycle with the trait registry; loading a trait
// first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { Game } from '@/game/Game';
import { Coords } from '@/game/Coords';
import { Target } from '@/game/Target';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { Projectile } from '@/game/gameobject/Projectile';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { ArmorType } from '@/game/type/ArmorType';
import { LandType } from '@/game/type/LandType';

// Task yr-bullet-fuse-keys, AC-13. Retail BulletClass::Detonate 0x4690B0 drops
// nine AirburstWeapon sub-bullets; each must carry its weapon's damage through
// the whole loose-projectile path: Game.createLooseProjectile -> spawn ->
// Projectile.onSpawn -> Projectile.update ticks -> Projectile.detonate ->
// Warhead.detonate. An earlier unit test faked createLooseProjectile with a
// weapon that had no `damage` field - the shape that hid SPEC-PROJ-18.
//
// Real: Game.prototype.createLooseProjectile, Projectile (onSpawn, update,
// detonate, createSubProjectile), ObjectPosition, Target, CollisionHelper,
// BulletFuse, Warhead.detonate, and the rules parsed from verbatim rulesmd.ini.
// Faked: the Game around them - a flat 12x12 grid of clear cells with no bridge,
// a `spawnObject` that stands in for Game.doSpawnObject (it sets the tile,
// registers the projectile and calls the real onSpawn), destroy reduced to the
// projectile bookkeeping, a run loop that ticks the live projectiles and then
// drains afterTick, and a stub victim object. createLooseProjectile, onSpawn,
// update, detonate and Warhead.detonate are the real code.

/** Verbatim retail rulesmd.ini (kflow/sources/gamemd-decompile/cache/rulesmd.ini). */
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
;Verses=100%,85%,30%,5%,30%
Conventional=yes
Rocker=no
InfDeath=2
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG,TWLT070
Tiberium=yes
Sparky=no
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

/** One tile object per cell, as the real TileCollection hands out. */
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

/** A hostile vehicle standing on `tile`, with a health trait that logs every hit. */
function makeVictim(tile: any) {
    const hits: { amount: number; weaponName?: string }[] = [];
    return {
        hits,
        name: 'VICTIM',
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        direction: 0,
        zone: ZoneType.Ground,
        onBridge: false,
        tile,
        tileElevation: 0,
        owner: { name: 'soviet', isCombatant: () => true },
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
            inflictDamage: (amount: number, weaponInfo: any) => {
                hits.push({ amount, weaponName: weaponInfo?.weapon?.rules?.name });
            },
            healBy: () => undefined,
        },
        moveTrait: { reservedPathNodes: [], isIdle: () => true },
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

/** The world around the projectiles, with `victim` placed on cell (rx, ry). */
function makeWorld(rx: number, ry: number) {
    const tiles = makeTiles();
    const victim = makeVictim(tiles.getByMapCoords(rx, ry));
    const objectsOn = (tile: any) => (tile === victim.tile ? [victim] : []);
    const tileOccupation = {
        getObjectsOnTile: objectsOn,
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
        // ObjectFactory.create for a projectile: the type's rules, an id and a real position.
        createObject: (type: ObjectType, name: string) => {
            const projectile: any = Projectile.factory(name, game.rules.getProjectile(name), {}, tileOccupation as any);
            projectile.id = nextId++;
            projectile.position = new ObjectPosition(tiles as any, tileOccupation as any);
            return projectile;
        },
        createLooseProjectile(weaponName: string, fromPlayer: any, target: any) {
            return (Game.prototype as any).createLooseProjectile.call(this, weaponName, fromPlayer, target);
        },
        createTarget: (obj: any, tile: any) => new Target(obj, tile, tileOccupation),
        // Game.doSpawnObject, reduced to what a projectile needs.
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
    const tick = () => {
        for (const obj of [...live]) {
            obj.update(game);
        }
        drainAfterTick();
    };
    return { game, victim, live, spawned, tick, drainAfterTick };
}

describe('an airburst drops nine sub-bullets that deal damage end to end (AC-13)', () => {
    test('[V3AirburstP] over cell (5,5): the [V3Cluster] sub-bullet aimed at the victim cell hits it for Damage=80', () => {
        // The victim stands on the east neighbour of the burst cell.
        const scene = makeWorld(6, 5);
        const { game, victim } = scene;
        const burstCell = game.map.tiles.getByMapCoords(5, 5);
        const eastCell = game.map.tiles.getByMapCoords(6, 5);
        expect(victim.tile).toBe(eastCell);

        const attacker = { name: 'allies' };
        const parent = game.createLooseProjectile('V3Airburst', attacker, game.createTarget(undefined, burstCell));
        expect(parent.rules.airburst).toBe(true);
        expect(parent.rules.airburstWeapon).toBe('V3Cluster');
        // Four levels over the burst cell: out of V3HE's 0.9-cell reach of the victim.
        parent.position.moveToTileCoords(5.5, 5.5);
        parent.position.tileElevation = 4;
        game.spawnObject(parent, parent.position.tile);
        scene.drainAfterTick();

        parent.detonate(game);
        scene.drainAfterTick();

        const subs = scene.spawned.filter((p: any) => p !== parent);
        expect(subs).toHaveLength(9);
        expect(subs.every((s: any) => s.name === 'ClusterBits' && s.fromWeapon.damage === 80)).toBe(true);
        expect(subs.every((s: any) => s.fromWeapon.speed === Projectile.AIRBURST_SPEED)).toBe(true);
        expect(subs.some((s: any) => s.target.tile === eastCell)).toBe(true);

        // Speed 50, accelerating 3 a tick from rest: well inside 60 ticks.
        for (let i = 0; i < 60 && scene.live.size; i++) {
            scene.tick();
        }
        expect(scene.live.size).toBe(0);
        expect(subs.every((s: any) => s.isDestroyed)).toBe(true);

        const clusterHits = victim.hits.filter((h) => h.weaponName === 'V3Cluster');
        expect(clusterHits.length).toBeGreaterThan(0);
        // ArmorType None is 100% in V3HE's Verses and PercentAtMax=1 keeps the
        // spread flat, so each hit is the weapon's whole Damage=80.
        expect(clusterHits.every((h) => h.amount === 80)).toBe(true);
    });
});
