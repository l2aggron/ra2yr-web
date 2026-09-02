import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync } from 'fs';
import { BulletFuse, FuseVerdict } from '@/game/gameobject/BulletFuse';
import { Projectile } from '@/game/gameobject/Projectile';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { Coords } from '@/game/Coords';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { Traits } from '@/game/Traits';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { WeaponType } from '@/game/WeaponType';

// Task yr-bullet-fuse-keys. Retail reads the proximity fuse off `Arm` plus the
// two hardcoded radii in BulletData::Advance 0x4E11F0, gated on `Ranged` for a
// non-homing bullet (BulletClass::Update 0x4666E0). `Proximity=`, `Bouncy=` are
// parsed into BulletTypeClass and never read; `Splits=` is not a Westwood key.

/**
 * Verbatim `[Projectiles]` sections of retail rulesmd.ini
 * (kflow/sources/gamemd-decompile/cache/rulesmd.ini), tabs, inline comments and
 * commented-out keys included.
 */
const RULESMD = `[Ballistic]
Image=120MM
Arcing=true
SubjectToCliffs=no
SubjectToElevation=yes
SubjectToWalls=no

[AAHeatSeeker]
Arm=2
Shadow=no
Proximity=yes
Ranged=yes
AA=yes
AG=no
;AN=no
Image=DRAGON
ROT=80 ;10
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=no

[Torpedo]
Arm=2
Shadow=no
;Proximity=yes
Ranged=yes
Image=SUBT
ROT=12 ;4
AA=no
;AN=yes
AG=yes
;AS=yes
Level=yes

[ChemMissile]
Arm=2
VeryHigh=yes
Cluster=8
;Shadow=no
Proximity=yes
Ranged=yes
AA=no
Image=MISLCHEM
ROT=4
Color=DarkGreen
IgnoresFirestorm=yes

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

[Lobbed]
Image=DISCUS
Bouncy=yes
Arcing=yes
Floater=yes
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=no

[FlakProj]\t\t; AA bullet for Flak Cannon and Flak Track.
Image=none
Inviso=yes
AA=yes
AG=no
;AN=no
Shadow=no
Ranged=yes\t\t; Not homing, but ranged -- check fuse, explode if near target coords
Inaccurate=yes\t; Bullets do not snap onto targets when "close enough".
FlakScatter=yes ; This weapon scatters its shots.
SubjectToCliffs=no
SubjectToElevation=yes
SubjectToWalls=no

[Null]
Inviso=yes
Arm=9999999
Image=none

[MedusaProjectile]
Arm=1
High=yes
Shadow=no
AA=yes
AG=no
;AN=no
Image=MEDUSA
CourseLockDuration=15
ROT=20
Scalable=yes
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=no
`;

function projectileRules(name: string, ini: IniFile = new IniFile(RULESMD)): ProjectileRules {
    const section = ini.getSection(name);
    if (!section) {
        throw new Error(`No [${name}] in the rulesmd excerpt`);
    }
    return new ProjectileRules(ObjectType.Projectile, section, 0, {});
}

describe('the fuse keys parse off retail rulesmd (AC-1)', () => {
    test('[Ballistic], the 155mm/160mm artillery projectile, carries none of them and takes every default', () => {
        const rules = projectileRules('Ballistic');
        expect(rules.arm).toBe(0);
        expect(rules.ranged).toBe(false);
        // BulletTypeClass ctor 0x46BBC0: Cluster 1, Elasticity 0.75.
        expect(rules.cluster).toBe(1);
        expect(rules.elasticity).toBe(0.75);
        expect(rules.airburst).toBe(false);
        expect(rules.airburstWeapon).toBeUndefined();
        expect(rules.floater).toBe(false);
        expect(rules.veryHigh).toBe(false);
        expect(rules.dropping).toBe(false);
        expect(rules.degenerates).toBe(false);
    });

    test('[AAHeatSeeker] and [Torpedo] arm in 2 frames and fuse on Ranged', () => {
        for (const name of ['AAHeatSeeker', 'Torpedo']) {
            const rules = projectileRules(name);
            expect(rules.arm).toBe(2);
            expect(rules.ranged).toBe(true);
            expect(rules.cluster).toBe(1);
        }
        // [Null]'s Arm=9999999 is how retail parks a projectile that must never fuse.
        expect(projectileRules('Null').arm).toBe(9999999);
        expect(projectileRules('MedusaProjectile').arm).toBe(1);
    });

    test('[ChemMissile] is VeryHigh with Cluster=8, [V3AirburstP] is an airburst', () => {
        const chem = projectileRules('ChemMissile');
        expect(chem.veryHigh).toBe(true);
        expect(chem.cluster).toBe(8);
        expect(chem.arm).toBe(2);

        const v3 = projectileRules('V3AirburstP');
        expect(v3.airburst).toBe(true);
        expect(v3.airburstWeapon).toBe('V3Cluster');
        expect(v3.dropping).toBe(true);
        expect(v3.cluster).toBe(9);
        expect(v3.ranged).toBe(true);
    });

    test('[Lobbed] floats; [FlakProj] is the non-homing Ranged bullet', () => {
        const lobbed = projectileRules('Lobbed');
        expect(lobbed.floater).toBe(true);
        expect(lobbed.arcing).toBe(true);

        const flak = projectileRules('FlakProj');
        expect(flak.ranged).toBe(true);
        expect(flak.iniRot).toBe(0);
        expect(flak.arm).toBe(0);
    });
});

describe('Proximity, Bouncy and Splits stay unread (AC-7)', () => {
    test('no engine source names them', () => {
        for (const file of [
            'src/game/rules/ProjectileRules.ts',
            'src/game/gameobject/BulletFuse.ts',
            'src/game/gameobject/Projectile.ts',
        ]) {
            const source = readFileSync(file, 'utf8');
            // Naming them in prose is fine; reading them as a key or a field is not.
            expect(source).not.toMatch(/get(Bool|Number|String)\(\s*["'](Proximity|Bouncy|Splits)/i);
            expect(source).not.toMatch(/[.[]\s*["']?(proximity|bouncy|splits)\b/i);
        }
    });

    test('flipping [AAHeatSeeker] Proximity=yes to no changes nothing the engine reads', () => {
        const parsedFields = (rules: ProjectileRules) => {
            const { ini, generalRules, ...fields } = rules as any;
            return fields;
        };
        const withKey = projectileRules('AAHeatSeeker');
        const withoutKey = projectileRules('AAHeatSeeker', new IniFile(RULESMD.replace('Proximity=yes\nRanged=yes\nAA=yes', 'Proximity=no\nRanged=yes\nAA=yes')));
        expect(parsedFields(withoutKey)).toEqual(parsedFields(withKey));
        expect((withKey as any).proximity).toBeUndefined();
        expect((projectileRules('Lobbed') as any).bouncy).toBeUndefined();
    });
});

describe('the arming delay and the two hardcoded radii (AC-4)', () => {
    const origin = new Vector3(0, 0, 0);
    const target = new Vector3(2000, 0, 0);

    test('Arm=10 keeps the fuse shut for nine ticks even sitting on the target', () => {
        const fuse = new BulletFuse(origin, target, 10);
        const onTarget = target.clone();
        for (let tick = 1; tick < 10; tick++) {
            expect(fuse.advance(onTarget)).toBe(FuseVerdict.Flying);
        }
        // The first armed tick, and it is inside 64 leptons.
        expect(fuse.advance(onTarget)).toBe(FuseVerdict.Hit);
    });

    test('the hit radius is 64 leptons, not 32 and not 128', () => {
        // BulletData::Advance halves the distance before comparing it to 0x20.
        expect(BulletFuse.HIT_RADIUS).toBe(0x20);
        const inside = new BulletFuse(origin, target, 0);
        expect(inside.advance(target.clone().add(new Vector3(63, 0, 0)))).toBe(FuseVerdict.Hit);
        const outside = new BulletFuse(origin, target, 0);
        expect(outside.advance(target.clone().add(new Vector3(65, 0, 0)))).toBe(FuseVerdict.Flying);
    });

    test('a bullet that closes to inside 512 leptons and then recedes reports a miss', () => {
        expect(BulletFuse.MISS_RADIUS).toBe(0x100);
        const fuse = new BulletFuse(origin, target, 0);
        // 400 leptons short, halved to 200: inside the miss radius, outside the hit one.
        expect(fuse.advance(new Vector3(1600, 0, 0))).toBe(FuseVerdict.Flying);
        // 450 leptons past it, halved to 225: still inside 512 and now receding.
        expect(fuse.advance(new Vector3(2450, 0, 0))).toBe(FuseVerdict.Missed);
    });

    test('a bullet still closing keeps flying', () => {
        const fuse = new BulletFuse(origin, target, 0);
        expect(fuse.advance(new Vector3(1000, 0, 0))).toBe(FuseVerdict.Flying);
        expect(fuse.advance(new Vector3(1500, 0, 0))).toBe(FuseVerdict.Flying);
        expect(fuse.advance(new Vector3(1800, 0, 0))).toBe(FuseVerdict.Flying);
    });
});

/** A minimal ObjectPosition stand-in over a single world-space Vector3. */
function fakePosition(x = 0, y = 0, z = 0) {
    const world = new Vector3(x, y, z);
    const self: any = {
        get tileElevation() { return Coords.worldToTileHeight(world.y); },
        set tileElevation(elevation: number) { world.y = Coords.tileHeightToWorld(elevation); },
        get worldPosition() { return world; },
        get tile() { return fakeTile(Math.floor(world.x / Coords.LEPTONS_PER_TILE), Math.floor(world.z / Coords.LEPTONS_PER_TILE)); },
        getMapPosition: () => new Vector2(world.x, world.z),
        moveByLeptons3: (delta: Vector3) => { world.add(delta); },
        moveByLeptons: (dx: number, dy: number) => { world.x += dx; world.z += dy; },
        moveToLeptons: (leptons: { x: number; y: number }) => { world.x = leptons.x; world.z = leptons.y; },
        clone: () => fakePosition(world.x, world.y, world.z),
    };
    return self;
}

function fakeTile(rx: number, ry: number) {
    return { rx, ry, z: 0 };
}

function fakeGame(overrides: { gravity?: number; randomInts?: number[] } = {}) {
    const queue = [...(overrides.randomInts ?? [])];
    return {
        rules: {
            audioVisual: { gravity: overrides.gravity ?? 6 },
            general: { prism: { type: undefined } },
        },
        map: {
            isWithinHardBounds: () => true,
            mapBounds: { isWithinHardBounds: () => true },
            tiles: { getByMapCoords: (rx: number, ry: number) => fakeTile(rx, ry) },
            getGroundObjectsOnTile: () => [],
        },
        destroyed: [] as any[],
        spawned: [] as any[],
        afterTick: (fn: () => void) => { /* the caller decides when, see runAfterTick */ afterTickQueue.push(fn); },
        destroyObject: (obj: any) => { (obj as any).isSpawned = false; },
        spawnObject: (obj: any) => { },
        createTarget: (obj: any, tile: any) => ({ obj, tile, getWorldCoords: () => new Vector3((tile.rx + 0.5) * Coords.LEPTONS_PER_TILE, 0, (tile.ry + 0.5) * Coords.LEPTONS_PER_TILE) }),
        createLooseProjectile: (weaponName: string, player: any, target: any) => ({
            name: weaponName,
            target,
            fromWeapon: { speed: 20 },
            position: fakePosition(),
            veteranDamageMult: 1,
            isShrapnel: false,
        }),
        generateRandomInt: (min: number, max: number) => queue.length ? queue.shift()! : min,
        generateRandom: () => 0,
    };
}

let afterTickQueue: (() => void)[] = [];

/**
 * A Projectile with only the fields the flight and detonation paths touch,
 * built the way RetailFidelityRound2 builds one.
 */
function fakeProjectile(rules: Partial<ProjectileRules> & Record<string, any>, options: {
    aimPoint?: Vector3;
    maxSpeed?: number;
    start?: Vector3;
    target?: any;
} = {}) {
    const start = options.start ?? new Vector3(0, 0, 0);
    const p: any = Object.create(Projectile.prototype);
    p.rules = { acceleration: 3, arcing: false, airburst: false, cluster: 1, courseLockDuration: 0, dropping: false, elasticity: 0.75, floater: false, iniRot: 0, level: false, ranged: false, rot: 0, shrapnelCount: 0, vertical: false, veryHigh: false, ...rules };
    p.traits = new Traits();
    p.cachedTraits = { tick: [] };
    p.state = 0;
    p.detonationTimer = 0;
    p.collisionType = CollisionType.None;
    p.direction = 0;
    p.isShrapnel = false;
    p.isNuke = false;
    p.baseDamageMultiplier = 1;
    p.veteranDamageMult = 1;
    p.snapToTarget = false;
    p.targetLockLost = false;
    p.limboTravelTicks = 0;
    p.homingTravelDistance = 0;
    p.homingTravelTicks = 0;
    p.velocity = new Vector3();
    p.sonicVisitedObjects = new Map();
    p.collisionHelper = {
        checkCollisions: () => ({ type: CollisionType.None }),
        computeDetonationZone: () => 0,
    };
    p.position = fakePosition(start.x, start.y, start.z);
    p.initialSelfPosition = start.clone();
    p.initialTileDistToTarget = 5;
    p.aimPoint = options.aimPoint ?? new Vector3(5 * Coords.LEPTONS_PER_TILE, 0, 0);
    p.maxSpeed = options.maxSpeed ?? 30;
    p.fromPlayer = { name: 'allies' };
    p.fromObject = undefined;
    p.target = options.target ?? {
        obj: undefined,
        tile: fakeTile(5, 0),
        getWorldCoords: () => (options.aimPoint ?? new Vector3(5 * Coords.LEPTONS_PER_TILE, 0, 0)).clone(),
    };
    p.fromWeapon = {
        type: WeaponType.Primary,
        rules: { damage: 50, limboLaunch: false, isSonic: false },
        speed: options.maxSpeed ?? 30,
        warhead: { rules: {}, computeDamage: (d: number) => d },
    };
    return p;
}

describe('Floater halves the gravity the arc is flown at (AC-2)', () => {
    test('the gravity helper halves it, and only for Floater', () => {
        const game = fakeGame({ gravity: 6 });
        expect((fakeProjectile({}) as any).getGravity(game)).toBe(6);
        expect((fakeProjectile({ floater: true }) as any).getGravity(game)).toBe(3);
    });

    test('two identical arcs: the Floater shell rises exactly half as far on the first tick', () => {
        const game = fakeGame({ gravity: 6 });
        const plain = fakeProjectile({ arcing: true });
        const floater = fakeProjectile({ arcing: true, floater: true });
        plain.update(game);
        floater.update(game);
        const plainRise = plain.position.worldPosition.y;
        expect(plainRise).toBeGreaterThan(0);
        expect(floater.position.worldPosition.y).toBeCloseTo(plainRise / 2, 6);
    });
});

describe('the fuse in flight: Ranged gates it, Dropping ignores it (AC-4, AC-5)', () => {
    /** Ticks a straight-line bullet until it detonates or the budget runs out. */
    function flyPast(rules: Record<string, any>) {
        const game = fakeGame();
        // The aim point is 3 tiles out; the bullet is aimed 6 tiles out, so it
        // sails straight through the recorded target point.
        const aim = new Vector3(6 * Coords.LEPTONS_PER_TILE, 0, 0);
        const targetPoint = new Vector3(3 * Coords.LEPTONS_PER_TILE, 0, 0);
        const p = fakeProjectile(rules, { aimPoint: aim, maxSpeed: 100 });
        p.fuse = new BulletFuse(new Vector3(0, 0, 0), targetPoint, rules.arm ?? 0);
        let detonatedAt: { x: number; tick: number } | undefined;
        let tick = 0;
        p.detonate = (_game: any) => { detonatedAt ??= { x: p.position.worldPosition.x, tick }; };
        while (tick < 12 && detonatedAt === undefined) {
            tick++;
            p.update(game);
        }
        return detonatedAt;
    }

    test('AC-5: a non-homing bullet without Ranged flies past the target point', () => {
        // ROT=0, no Ranged: retail forces the verdict to 0 and never fuses.
        expect(flyPast({ iniRot: 0, ranged: false })).toBeUndefined();
    });

    test('AC-5: the same bullet with Ranged=yes goes off at the target point', () => {
        const at = flyPast({ iniRot: 0, ranged: true });
        expect(at).toBeDefined();
        // Within the 64-lepton hit radius of the 3-tile mark, not at the 6-tile aim point.
        expect(Math.abs(at!.x - 3 * Coords.LEPTONS_PER_TILE)).toBeLessThan(64);
    });

    test('a homing bullet fuses without Ranged', () => {
        expect(flyPast({ iniRot: 4, ranged: false })).toBeDefined();
    });

    test('AC-4: the arming delay holds the fuse shut past the hit radius', () => {
        // 100 leptons a tick, target point 768 out: tick 8 puts the bullet 32
        // leptons past it, inside the 64-lepton hit radius.
        expect(flyPast({ iniRot: 0, ranged: true, arm: 2 })).toEqual({ x: 800, tick: 8 });
        // Arm=9 is still shut on tick 8; by the time it opens, the bullet is
        // past the point and can only report the receding miss.
        const late = flyPast({ iniRot: 0, ranged: true, arm: 9 });
        expect(late!.tick).toBeGreaterThan(8);
        expect(Math.abs(late!.x - 3 * Coords.LEPTONS_PER_TILE)).toBeGreaterThan(64);
    });

    test('Dropping=yes flies on through every verdict', () => {
        expect(flyPast({ iniRot: 4, ranged: true, dropping: true })).toBeUndefined();
    });
});

describe('an aircraft target arms the fuse at once (AC-6)', () => {
    function spawnAgainst(targetObj: any, arm: number) {
        afterTickQueue = [];
        const game = fakeGame();
        const aim = new Vector3(5 * Coords.LEPTONS_PER_TILE, 0, 0);
        const p = fakeProjectile({ arcing: true, arm }, { aimPoint: aim });
        p.target = { obj: targetObj, tile: fakeTile(5, 0), getWorldCoords: () => aim.clone() };
        p.onSpawn(game);
        return p.fuse as BulletFuse;
    }

    test('Arm=30 against an aircraft is armed on tick 1; against a tank it is not', () => {
        const aircraft = { isAircraft: () => true };
        const tank = { isAircraft: () => false, healthTrait: { projectDamage: () => undefined } };
        const onTarget = new Vector3(5 * Coords.LEPTONS_PER_TILE, 0, 0);
        expect(spawnAgainst(aircraft, 30).advance(onTarget)).toBe(FuseVerdict.Hit);
        expect(spawnAgainst(tank, 30).advance(onTarget)).toBe(FuseVerdict.Flying);
    });
});

describe('Cluster repeats the detonation (AC-3)', () => {
    /** Detonates a bullet once and returns where each blast landed. */
    function blasts(rules: Record<string, any>, randomInts: number[] = []) {
        const game = fakeGame({ randomInts });
        const p = fakeProjectile(rules);
        const points: Vector3[] = [];
        p.fromWeapon.warhead = {
            rules: {},
            computeDamage: (d: number) => d,
            detonate: (_g: any, _dmg: number, _tile: any, _elev: number, pos: Vector3) => { points.push(pos.clone()); },
        };
        p.detonate(game, CollisionType.None);
        return points;
    }

    test('Cluster absent means exactly one detonation', () => {
        expect(blasts({})).toHaveLength(1);
    });

    test('Cluster=3 detonates three times, each 256-512 leptons from the last', () => {
        // generateRandomInt is fed (distance, bearing) per hop.
        const points = blasts({ cluster: 3 }, [0x100, 0, 0x200, 90]);
        expect(points).toHaveLength(3);
        for (let i = 1; i < points.length; i++) {
            const hop = points[i].clone().sub(points[i - 1]).length();
            expect(hop).toBeGreaterThanOrEqual(0x100);
            expect(hop).toBeLessThanOrEqual(0x200);
        }
    });

    test('Cluster=0 is a bullet that never goes off', () => {
        expect(blasts({ cluster: 0 })).toHaveLength(0);
    });

    test('Airburst wins over Cluster: [V3AirburstP] Cluster=9 detonates once', () => {
        const v3 = projectileRules('V3AirburstP');
        expect(v3.cluster).toBe(9);
        expect(blasts({ cluster: v3.cluster, airburst: true })).toHaveLength(1);
    });
});

describe('Airburst drops nine sub-bullets (AC-1 wiring)', () => {
    test('eight compass neighbours plus one on the bullet own target, at speed 50', () => {
        const game = fakeGame();
        const spawned: any[] = [];
        const p = fakeProjectile({ airburst: true, airburstWeapon: 'V3Cluster', cluster: 9 });
        p.fromWeapon.warhead = { rules: {}, computeDamage: (d: number) => d, detonate: () => undefined };
        (game as any).spawnObject = (obj: any) => spawned.push(obj);
        p.detonate(game, CollisionType.None);

        expect(spawned).toHaveLength(9);
        expect(spawned.every((s) => s.name === 'V3Cluster')).toBe(true);
        expect(spawned.every((s) => s.fromWeapon.speed === Projectile.AIRBURST_SPEED)).toBe(true);
        expect(Projectile.AIRBURST_SPEED).toBe(50);
        // The ninth carries the parent's own target; the other eight the neighbours.
        expect(spawned[8].target).toBe(p.target);
        const neighbours = spawned.slice(0, 8).map((s) => `${s.target.tile.rx},${s.target.tile.ry}`);
        expect(new Set(neighbours).size).toBe(8);
    });

    test('a bullet without Airburst drops none', () => {
        const game = fakeGame();
        const spawned: any[] = [];
        const p = fakeProjectile({ airburstWeapon: 'V3Cluster' });
        p.fromWeapon.warhead = { rules: {}, computeDamage: (d: number) => d, detonate: () => undefined };
        (game as any).spawnObject = (obj: any) => spawned.push(obj);
        p.detonate(game, CollisionType.None);
        expect(spawned).toHaveLength(0);
    });
});

describe('VeryHigh raises the homing cruise altitude (AC-1 wiring)', () => {
    /** Flies a slow homing bullet at a far target and reports the elevation it settles at. */
    function climb(rules: Record<string, any>, tilesOut: number, ticks = 1) {
        const game = fakeGame();
        const aim = new Vector3(tilesOut * Coords.LEPTONS_PER_TILE, 0, 0);
        // 1 lepton a tick, so the bullet climbs without closing the distance.
        const p = fakeProjectile({ iniRot: 20, rot: 28, ...rules }, { aimPoint: aim, maxSpeed: 1 });
        p.target = { obj: undefined, tile: fakeTile(tilesOut, 0), getWorldCoords: () => aim.clone() };
        p.initialTileDistToTarget = tilesOut;
        p.tileOccupation = { getBridgeOnTile: () => undefined };
        p.detonate = () => undefined;
        for (let i = 0; i < ticks; i++) {
            p.update(game);
        }
        return p.position.tileElevation;
    }

    test('a plain missile levels off at 5 levels, a VeryHigh one at 10', () => {
        // Retail 0x5B20F0: levels = (Airburst || VeryHigh) ? 10 : min(cells, 5).
        expect(climb({}, 40, 200)).toBeCloseTo(5, 6);
        expect(climb({ veryHigh: true }, 40, 200)).toBeCloseTo(Projectile.VERY_HIGH_ELEVATION, 6);
        expect(climb({ airburst: true }, 40, 200)).toBeCloseTo(Projectile.VERY_HIGH_ELEVATION, 6);
    });

    test('inside 6 cells a VeryHigh missile does not climb at all', () => {
        // Retail 0x5B20F0 raises the climb threshold from 3 cells to 6.
        expect(climb({ veryHigh: true }, 4)).toBe(0);
        expect(climb({}, 4)).toBeGreaterThan(0);
    });
});
