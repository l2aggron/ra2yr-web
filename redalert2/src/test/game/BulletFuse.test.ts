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
import { Weapon } from '@/game/Weapon';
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

[HeatSeeker]
Arm=2
Shadow=no
Proximity=yes
Ranged=yes
Image=DRAGON
ROT=8
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=no

[JUMP]
Image=DRONP ;Hmm...Requires an Image entry to get at Rotates=.  Violates the same name default rule
AA=no
Arm=2
ROT=8 ;requires to use Rotates
Shadow=no
Proximity=yes
Ranged=yes
FirersPalette=yes ; Borrows the convertClass from the firing unit - gets house color too
SubjectToCliffs=no
SubjectToElevation=no
SubjectToWalls=yes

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
    const randomIntCalls: [number, number][] = [];
    return {
        randomIntCalls,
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
        afterTick: (action: { run(): void }) => { /* the caller decides when, see runAfterTick */ afterTickQueue.push(action); },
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
        generateRandomInt: (min: number, max: number) => {
            randomIntCalls.push([min, max]);
            return queue.length ? queue.shift()! : min;
        },
        generateRandom: () => 0,
    };
}

let afterTickQueue: { run(): void }[] = [];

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

describe('an arcing shell with no horizontal distance to fly (SPEC-PROJ-24)', () => {
    test('bursts at the aim point, above or level with the muzzle, never at a NaN height', () => {
        for (const height of [0, 256]) {
            const start = new Vector3(28800, 100, 31872);
            const p = fakeProjectile({ arcing: true }, { start, aimPoint: new Vector3(28800, 100 + height, 31872) });
            let burst: Vector3 | undefined;
            p.detonate = () => { burst = p.position.worldPosition.clone(); };
            p.update(fakeGame({ gravity: 6 }));
            expect(burst).toEqual(new Vector3(28800, 100 + height, 31872));
        }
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
        // The fuse records the target's point at launch, so the target is there.
        p.target = { obj: undefined, tile: fakeTile(3, 0), getWorldCoords: () => targetPoint.clone() };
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
        // leptons past it, inside the 64-lepton hit radius, and the Hit puts
        // it on the target (BulletClass::Update 0x4666E0, AC-8).
        expect(flyPast({ iniRot: 0, ranged: true, arm: 2 })).toEqual({ x: 768, tick: 8 });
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
    function blasts(rules: Record<string, any>, randomInts: number[] = [], game = fakeGame({ randomInts })) {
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

    test('Cluster=3 detonates three times, each repeat 256-512 leptons from the first', () => {
        // generateRandomInt is fed (distance, bearing) per hop.
        const game = fakeGame({ randomInts: [0x200, 0, 0x200, 0] });
        const points = blasts({ cluster: 3 }, [], game);
        expect(points).toHaveLength(3);
        // AC-12: each hop draws its distance from generateRandomInt(0x100, 0x200)
        // (BulletClass::Explode 0x468D80) and then a bearing from (0, 360); the
        // queued values above would pass any bounds, so the bounds are asserted.
        expect(game.randomIntCalls).toEqual([[0x100, 0x200], [0, 360], [0x100, 0x200], [0, 360]]);
        for (let i = 1; i < points.length; i++) {
            const hop = points[i].clone().sub(points[0]).length();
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
    test('eight compass neighbours plus one on the bullet own cell, at speed 50', () => {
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
        // The ninth goes to the cell of the detonation; the other eight to its neighbours.
        expect(spawned[8].target).not.toBe(p.target);
        expect(spawned[8].target.tile).toEqual(p.tile);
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

describe('a fused bullet is put on the live target (AC-8..AC-11)', () => {
    // Retail BulletClass::Update 0x4666E0 (BulletClass_Update_0x4666E0.c:682-714)
    // moves a fused bullet onto Target before Explode; the fuse point itself is
    // the target's position at launch (BulletClass::MoveTo 0x468670).

    /** One tile object per cell, so `detonationTile === targetObj.tile` can hold. */
    function tileRegistry() {
        const tiles = new Map<string, any>();
        return (world: Vector3) => {
            const rx = Math.floor(world.x / Coords.LEPTONS_PER_TILE);
            const ry = Math.floor(world.z / Coords.LEPTONS_PER_TILE);
            const key = `${rx},${ry}`;
            if (!tiles.has(key)) {
                tiles.set(key, fakeTile(rx, ry));
            }
            return tiles.get(key);
        };
    }

    /** A spawned ground vehicle whose tile follows its world position. */
    function vehicleAt(start: Vector3, tileAt: (world: Vector3) => any): any {
        const world = start.clone();
        return {
            isUnit: () => true,
            isVehicle: () => true,
            isInfantry: () => false,
            isAircraft: () => false,
            isDestroyed: false,
            isCrashing: false,
            isSpawned: true,
            position: { worldPosition: world },
            get tile() { return tileAt(world); },
        };
    }

    /** Points the bullet's tile at the registry, so it shares tile objects with the vehicle. */
    function useRegistry(p: any, tileAt: (world: Vector3) => any) {
        Object.defineProperty(p.position, 'tile', { get: () => tileAt(p.position.worldPosition) });
    }

    /** Rotating the flight vector leaves float noise in the 1e-13 range. */
    function expectAt(actual: Vector3 | undefined, expected: Vector3 | number[]) {
        expect(actual).toBeDefined();
        const [x, y, z] = Array.isArray(expected) ? expected : [expected.x, expected.y, expected.z];
        expect(actual!.x).toBeCloseTo(x, 6);
        expect(actual!.y).toBeCloseTo(y, 6);
        expect(actual!.z).toBeCloseTo(z, 6);
    }

    /**
     * A homing bullet launched down +x at a vehicle 384 leptons out that drives
     * away at `drive` leptons a tick. The fuse records the launch-time point,
     * as onSpawn does; the bullet accelerates 3 leptons a tick per tick and
     * passes through that point (Hit on tick 15 at x = 360, the vehicle 300
     * leptons further on). `collideOnTick` makes the obstacle check report a
     * collision on that tick only.
     */
    function chase(rules: Record<string, any>, drive = 20, collideOnTick?: { tick: number; collision: { type: CollisionType; target?: any } }) {
        const tileAt = tileRegistry();
        const launchPoint = new Vector3(384, 0, 0);
        const vehicle = vehicleAt(launchPoint, tileAt);
        const p = fakeProjectile(rules, { maxSpeed: 60 });
        useRegistry(p, tileAt);
        p.target = { obj: vehicle, tile: tileAt(launchPoint), getWorldCoords: () => vehicle.position.worldPosition };
        // Launched pointing at the target, so the flight is a straight line.
        p.homingMoveDir = new Vector3(1, 0, 0);
        p.fuse = new BulletFuse(p.position.worldPosition, launchPoint, rules.arm);
        let checks = 0;
        p.collisionHelper.checkCollisions = () => (++checks === collideOnTick?.tick ? collideOnTick.collision : { type: CollisionType.None });
        let detonatedAt: Vector3 | undefined;
        let detonatedWith: CollisionType | undefined;
        p.detonate = (_game: any, collisionType: CollisionType) => {
            detonatedAt ??= p.position.worldPosition.clone();
            detonatedWith ??= collisionType;
        };
        const game = fakeGame();
        let tick = 0;
        while (tick < 30 && !detonatedAt) {
            tick++;
            vehicle.position.worldPosition.x += drive;
            p.update(game);
        }
        return { detonatedAt, detonatedWith, tick, vehicle: vehicle.position.worldPosition.clone(), launchPoint };
    }

    test('AC-8: [HeatSeeker] at a vehicle that drove off detonates on the vehicle, not at the launch point', () => {
        const { detonatedAt, vehicle, launchPoint } = chase({ ...projectileRules('HeatSeeker') });
        expect(detonatedAt).toBeDefined();
        // By the fuse tick the vehicle is more than a cell past the launch point.
        expect(vehicle.distanceTo(launchPoint)).toBeGreaterThan(Coords.LEPTONS_PER_TILE);
        expectAt(detonatedAt, vehicle);
    });

    test('AC-9: in flight a Missed verdict detonates where the fuse fired, a Hit in the same scene does not', () => {
        // Arm=17 opens the fuse one tick after the bullet passed the launch
        // point (x = 459, 75 leptons past), so it can only report the receding
        // miss on the next tick (x = 513). Arm=2 gets the Hit on tick 15.
        const hit = chase({ ...projectileRules('HeatSeeker') });
        const miss = chase({ ...projectileRules('HeatSeeker'), arm: 17 });
        expectAt(hit.detonatedAt, hit.vehicle);
        expectAt(miss.detonatedAt, [513, 0, 0]);
        expect(miss.detonatedAt!.distanceTo(miss.vehicle)).toBeGreaterThan(128);
    });

    test('AC-9: only a Hit moves the bullet; Missed and Flying leave it, however close', () => {
        const target = new Vector3(1000, 0, 1000);
        function fused(verdict: FuseVerdict, offset: Vector3) {
            const p = fakeProjectile({ ...projectileRules('HeatSeeker') }, { start: target.clone().add(offset) });
            p.target = { obj: undefined, tile: fakeTile(3, 3), getWorldCoords: () => target.clone() };
            const moved = p.moveOntoFusedTarget(fakeGame(), verdict);
            expectAt(p.position.worldPosition, moved ? target : target.clone().add(offset));
            return moved;
        }
        expect(fused(FuseVerdict.Missed, new Vector3(10, 0, 0))).toBe(false);
        expect(fused(FuseVerdict.Flying, new Vector3(10, 0, 0))).toBe(false);
        expect(fused(FuseVerdict.Hit, new Vector3(5000, 0, 0))).toBe(true);
    });

    test('AC-10: Airburst=yes or Inaccurate=yes leaves the fused bullet where the fuse fired', () => {
        const plain = chase({ ...projectileRules('HeatSeeker') });
        expectAt(plain.detonatedAt, plain.vehicle);
        for (const key of ['airburst', 'inaccurate']) {
            const { detonatedAt, launchPoint } = chase({ ...projectileRules('HeatSeeker'), [key]: true });
            // Still inside the 64-lepton hit radius of the launch point.
            expectAt(detonatedAt, [360, 0, 0]);
            expect(detonatedAt!.distanceTo(launchPoint)).toBeLessThan(64);
        }
    });

    /** A wall object standing off the bullet's line, where the wall snap would put it. */
    const wallAt = (x: number, z: number) => ({ isBuilding: () => false, position: { worldPosition: new Vector3(x, 0, z) } });

    test('AC-8: a homing Hit on the tick it also hits a wall or the ground still ends on the live target', () => {
        // Retail BulletClass_Update_0x4666E0.c:676 sends a collided bullet into
        // the move block, and the move (:713-714) follows the collision's own
        // SetLocation (:643/:650), so the move wins.
        for (const collision of [
            { type: CollisionType.Wall, target: wallAt(370, 50) },
            { type: CollisionType.Ground },
        ]) {
            const run = chase({ ...projectileRules('HeatSeeker') }, 20, { tick: 15, collision });
            expect(run.tick).toBe(15);
            expectAt(run.detonatedAt, run.vehicle);
            // The blast is on the target, so the stale collision is dropped.
            expect(run.detonatedWith).toBe(CollisionType.None);
        }
    });

    test('AC-8: a non-homing Ranged Hit on the tick it also hits a wall or the ground still ends on the live target', () => {
        for (const collision of [
            { type: CollisionType.Wall, target: wallAt(900, 0) },
            { type: CollisionType.Ground },
        ]) {
            // The flyPast scene: 100 leptons a tick at an aim point 6 tiles out,
            // the fuse point 3 tiles out; the Hit comes on tick 8 at x = 800.
            // The target drives off sideways at 20 leptons a tick.
            const targetPoint = new Vector3(3 * Coords.LEPTONS_PER_TILE, 0, 0);
            const vehicle = vehicleAt(targetPoint, tileRegistry());
            const p = fakeProjectile({ iniRot: 0, ranged: true, arm: 2 }, { aimPoint: new Vector3(6 * Coords.LEPTONS_PER_TILE, 0, 0), maxSpeed: 100 });
            p.target = { obj: vehicle, tile: fakeTile(3, 0), getWorldCoords: () => vehicle.position.worldPosition };
            p.fuse = new BulletFuse(new Vector3(0, 0, 0), targetPoint, 2);
            let checks = 0;
            p.collisionHelper.checkCollisions = () => (++checks === 8 ? collision : { type: CollisionType.None });
            let detonatedAt: Vector3 | undefined;
            let detonatedWith: CollisionType | undefined;
            p.detonate = (_game: any, collisionType: CollisionType) => {
                detonatedAt ??= p.position.worldPosition.clone();
                detonatedWith ??= collisionType;
            };
            const game = fakeGame();
            for (let tick = 0; tick < 12 && !detonatedAt; tick++) {
                vehicle.position.worldPosition.z += 20;
                p.update(game);
            }
            expect(checks).toBe(8);
            expectAt(detonatedAt, [768, 0, 160]);
            expect(detonatedWith).toBe(CollisionType.None);
        }
    });

    test('AC-11: a Terror Drone ([JUMP]) fused against a vehicle that drove on infests it', () => {
        const tileAt = tileRegistry();
        // The vehicle starts in cell (0,0) and drives 10 leptons a tick into
        // cell (1,0); the drone's fuse fires on tick 7 at x = 184, still in
        // cell (0,0), while the vehicle stands at x = 300.
        const launchPoint = new Vector3(230, 0, 128);
        const vehicle = vehicleAt(launchPoint, tileAt);
        const infested: any[] = [];
        vehicle.parasiteableTrait = { infest: (drone: any) => infested.push(drone) };
        const p = fakeProjectile({ ...projectileRules('JUMP') }, { start: new Vector3(100, 0, 128), maxSpeed: 30 });
        useRegistry(p, tileAt);
        p.target = { obj: vehicle, tile: tileAt(launchPoint), getWorldCoords: () => vehicle.position.worldPosition };
        p.homingMoveDir = new Vector3(1, 0, 0);
        const drone = { isUnit: () => true, isDestroyed: false, isAircraft: () => false };
        p._fromObject = drone;
        // [DroneJump]: Damage=50, Speed=30, Warhead=Parasite, LimboLaunch=yes.
        // detonate insists on a real Weapon for the infest call.
        const weapon = Object.create(Weapon.prototype);
        Object.defineProperties(weapon, {
            type: { value: WeaponType.Primary },
            rules: { value: { damage: 50, limboLaunch: true, isSonic: false } },
            speed: { value: 30 },
            damage: { value: 50 },
            warhead: { value: { rules: { parasite: true }, canDamage: () => true, computeDamage: (d: number) => d } },
        });
        p.fromWeapon = weapon;
        p.fuse = new BulletFuse(p.position.worldPosition, launchPoint, p.rules.arm);
        let detonationTile: any;
        const realDetonate = p.detonate.bind(p);
        p.detonate = (game: any, collisionType: CollisionType) => {
            detonationTile ??= p.tile;
            realDetonate(game, collisionType);
        };
        const game = fakeGame();
        for (let tick = 0; tick < 10 && !detonationTile; tick++) {
            vehicle.position.worldPosition.x += 10;
            p.update(game);
        }
        expect(p.rules.iniRot).toBe(8);
        expect(p.rules.arm).toBe(2);
        expect(detonationTile).toBe(vehicle.tile);
        expect(infested).toEqual([drone]);
    });
});
