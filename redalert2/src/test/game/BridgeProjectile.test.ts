import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { CollisionHelper } from '@/game/gameobject/unit/CollisionHelper';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { Coords } from '@/game/Coords';
import { LandType } from '@/game/type/LandType';
import { Projectile } from '@/game/gameobject/Projectile';
import { TerrainType } from '@/engine/type/TerrainType';
import { Traits } from '@/game/Traits';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { WeaponType } from '@/game/WeaponType';

// Task yr-bridge-line-of-fire. Retail BulletClass::Update 0x4666E0 tests the
// cell the bullet left as well as the one it entered (`oldCell->Flags & 0x100 ||
// newCell->Flags & 0x100`), stops the bullet crossing the deck in either
// direction, and clamps it to `BridgeHeight + GetGroundHeight` before
// detonating. BridgeHeight = 416 leptons = BridgeLevels(4) * LevelHeight(104),
// which is our bridge overlay's tileElevation of 4 (Game.ts:252).

/** The deck elevation of a high bridge, in levels. */
const DECK = 4;

/**
 * A strip of tiles along ry=0 at ground level, with a high bridge over the
 * columns given. Tile identity is stable, which is what the bridge lookup and
 * the `unit.tile === sourceTile` tests in CollisionHelper rely on.
 */
function makeWorld(bridgeColumns: number[], groundHeights: Record<number, number> = {}) {
    const tiles = new Map<number, any>();
    const bridges = new Map<any, any>();
    const getTile = (rx: number) => {
        let tile = tiles.get(rx);
        if (!tile) {
            tile = {
                rx,
                ry: 0,
                z: groundHeights[rx] ?? 0,
                rampType: 0,
                landType: LandType.Clear,
                terrainType: TerrainType.Clear,
                onBridgeLandType: bridgeColumns.includes(rx),
            };
            tiles.set(rx, tile);
            if (bridgeColumns.includes(rx)) {
                bridges.set(tile, {
                    tile,
                    tileElevation: DECK,
                    isOverlay: () => true,
                    isBridge: () => true,
                    isTechno: () => false,
                    isHighBridge: () => true,
                    isLowBridge: () => false,
                });
            }
        }
        return tile;
    };
    // Force creation so the bridge map is populated before any lookup.
    for (const rx of bridgeColumns) {
        getTile(rx);
    }
    const tileOccupation = {
        getObjectsOnTile: (tile: any) => (bridges.has(tile) ? [bridges.get(tile)] : []),
        getBridgeOnTile: (tile: any) => bridges.get(tile),
    };
    return { getTile, bridges, tileOccupation };
}

/** A position stand-in for CollisionHelper: it reads only `tile` and `tileElevation`. */
function at(world: ReturnType<typeof makeWorld>, rx: number, elevation: number) {
    return { tile: world.getTile(rx), tileElevation: elevation };
}

/**
 * A minimal ObjectPosition over a single world-space Vector3, resolving its tile
 * out of the strip. Built the way BulletFuse.test builds one.
 */
function fakePosition(world: ReturnType<typeof makeWorld>, position: Vector3) {
    const self: any = {
        get worldPosition() { return position; },
        get tile() { return world.getTile(Math.floor(position.x / Coords.LEPTONS_PER_TILE)); },
        get tileElevation() { return Coords.worldToTileHeight(position.y) - self.tile.z; },
        set tileElevation(elevation: number) { position.y = Coords.tileHeightToWorld(elevation + self.tile.z); },
        getMapPosition: () => new Vector2(position.x, position.z),
        moveByLeptons3: (delta: Vector3) => { position.add(delta); },
        moveByLeptons: (dx: number, dy: number) => { position.x += dx; position.z += dy; },
        moveToLeptons: (leptons: { x: number; y: number }) => { position.x = leptons.x; position.z = leptons.y; },
        clone: () => fakePosition(world, position.clone()),
    };
    return self;
}

/** The world-space centre of tile `rx` at the given ABSOLUTE height in levels. */
function worldAt(rx: number, elevation: number) {
    return new Vector3((rx + 0.5) * Coords.LEPTONS_PER_TILE, Coords.tileHeightToWorld(elevation), 0.5 * Coords.LEPTONS_PER_TILE);
}

function fakeGame() {
    return {
        rules: {
            audioVisual: { gravity: 6 },
            general: { prism: { type: undefined } },
        },
        map: {
            isWithinHardBounds: () => true,
            mapBounds: { isWithinHardBounds: () => true },
            getGroundObjectsOnTile: () => [],
        },
        generateRandomInt: (min: number) => min,
        generateRandom: () => 0,
        destroyObject: () => { },
        afterTick: () => { },
    };
}

/**
 * A straight, non-homing, non-arcing bullet flying from `from` to `to` in one
 * step, wired to the real CollisionHelper over `world`. Returns the projectile
 * plus what the detonation saw.
 */
function flyOneStep(world: ReturnType<typeof makeWorld>, from: Vector3, to: Vector3) {
    const p: any = Object.create(Projectile.prototype);
    p.rules = { acceleration: 3, arcing: false, airburst: false, cluster: 1, courseLockDuration: 0, dropping: false, elasticity: 0.75, floater: false, iniRot: 0, level: false, ranged: false, rot: 0, shrapnelCount: 0, vertical: false, veryHigh: false };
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
    p.velocity = new Vector3();
    p.sonicVisitedObjects = new Map();
    p.tileOccupation = world.tileOccupation;
    p.collisionHelper = new CollisionHelper(world.tileOccupation);
    p.position = fakePosition(world, from.clone());
    p.initialSelfPosition = from.clone();
    p.initialTileDistToTarget = 5;
    p.aimPoint = to.clone();
    // One step long enough to swallow the whole flight, so the crossing happens
    // inside a single update the way a fast shell's does.
    p.maxSpeed = 4000;
    p.fromPlayer = { name: 'allies' };
    p.fromObject = undefined;
    p.target = { obj: undefined, tile: world.getTile(Math.floor(to.x / Coords.LEPTONS_PER_TILE)), getWorldCoords: () => to.clone() };
    p.fromWeapon = {
        type: WeaponType.Primary,
        rules: { damage: 50, limboLaunch: false, isSonic: false },
        speed: 4000,
        warhead: { rules: {}, computeDamage: (d: number) => d },
    };

    const detonation: { type?: CollisionType; elevation?: number } = {};
    p.detonate = (_game: any, type: CollisionType) => {
        detonation.type = type;
        detonation.elevation = Coords.worldToTileHeight(p.position.worldPosition.y);
    };
    p.update(fakeGame());
    return detonation;
}

describe('the deck crossing test (AC-12, AC-13, AC-14)', () => {
    const world = makeWorld([3, 4]);
    const helper = new CollisionHelper(world.tileOccupation);
    // checkObstacles calls checkCollisions(newPosition, oldPosition, …).
    const cross = (from: { rx: number; elevation: number }, to: { rx: number; elevation: number }) =>
        helper.checkCollisions(at(world, to.rx, to.elevation), at(world, from.rx, from.elevation), {});

    test('a bullet crossing the deck detonates on it', () => {
        // Downward: 6 levels over the bridge cell down to 2, through the deck.
        expect(cross({ rx: 3, elevation: 6 }, { rx: 3, elevation: 2 }).type).toBe(CollisionType.OnBridge);
        const down = flyOneStep(world, worldAt(3, 6), worldAt(3, 2));
        expect(down.type).toBe(CollisionType.OnBridge);
        expect(down.elevation).toBeCloseTo(DECK, 6);

        // Upward: from under the deck out through it. Retail stops this one too.
        expect(cross({ rx: 3, elevation: 1 }, { rx: 3, elevation: 8 }).type).toBe(CollisionType.UnderBridge);
        const up = flyOneStep(world, worldAt(3, 1), worldAt(3, 8));
        expect(up.type).toBe(CollisionType.UnderBridge);
        expect(up.elevation).toBeCloseTo(DECK, 6);
    });

    test('a step that leaves a bridge cell still meets the deck', () => {
        // The step starts over the bridge above the deck and ends over a cell
        // with no bridge below it. Retail's `oldCell || newCell` catches it.
        expect(cross({ rx: 4, elevation: 6 }, { rx: 5, elevation: 2 }).type).toBe(CollisionType.OnBridge);
        expect(cross({ rx: 4, elevation: 1 }, { rx: 5, elevation: 6 }).type).toBe(CollisionType.UnderBridge);

        const shot = flyOneStep(world, worldAt(3, 6), worldAt(5, 2));
        expect(shot.type).toBe(CollisionType.OnBridge);
        expect(shot.elevation).toBeCloseTo(DECK, 6);
    });

    test('a level shot under the bridge is not stopped', () => {
        // Wholly below the deck, across both bridge cells.
        expect(cross({ rx: 2, elevation: 2 }, { rx: 3, elevation: 2 }).type).toBe(CollisionType.None);
        expect(cross({ rx: 3, elevation: 2 }, { rx: 4, elevation: 2 }).type).toBe(CollisionType.None);
        // Climbing to one level under the deck is still under it.
        expect(cross({ rx: 3, elevation: 2 }, { rx: 4, elevation: 3 }).type).toBe(CollisionType.None);
        // And wholly above it, in both directions.
        expect(cross({ rx: 3, elevation: 8 }, { rx: 4, elevation: 5 }).type).toBe(CollisionType.None);

        const shot = flyOneStep(world, worldAt(2, 2), worldAt(5, 2));
        expect(shot.type).toBe(CollisionType.None);
        expect(shot.elevation).toBeCloseTo(2, 6);
    });
});

describe('the deck height comes from the cell the bullet entered (AC-13)', () => {
    // Retail builds the deck plane out of the NEW coord:
    // `BridgeHeight + Cell::GetGroundHeight(v161)` (gamemd.exe.c:82610), even
    // when the bridge flag came from the cell the bullet left
    // (`oldCell->Flags & 0x100 || newCell->Flags & 0x100`). The two differ
    // wherever a bridge cell sits beside a ramp, which is where bridges sit.
    const world = makeWorld([3], { 4: 2 });
    const helper = new CollisionHelper(world.tileOccupation);
    // checkObstacles calls checkCollisions(newPosition, oldPosition, ...).
    const cross = (from: { rx: number; elevation: number }, to: { rx: number; elevation: number }) =>
        helper.checkCollisions(at(world, to.rx, to.elevation - (world.getTile(to.rx).z)), at(world, from.rx, from.elevation - (world.getTile(from.rx).z)), {});

    test('a step onto a two-level ramp meets the deck at ramp height', () => {
        // Leaves the bridge cell at height 5, enters the ramp cell (ground 2)
        // at height 7. The deck over the ramp cell stands at 2 + 4 = 6, so the
        // step crosses it from below; measured off the bridge cell's own ground
        // it would stand at 4 and the shot would sail through.
        expect(cross({ rx: 3, elevation: 5 }, { rx: 4, elevation: 7 }).type).toBe(CollisionType.UnderBridge);
    });

    test('the bullet is clamped to that same deck plane', () => {
        const shot = flyOneStep(world, worldAt(3, 5), worldAt(4, 7));
        expect(shot.type).toBe(CollisionType.UnderBridge);
        expect(shot.elevation).toBeCloseTo(6, 6);
    });
});

describe('the crossing test is symmetric and strict (AC-13)', () => {
    // Retail: `v162 > v61 && v165 < v61` and its mirror (gamemd.exe.c:82611-
    // 82622) - the same strict comparison on both sides. The pre-task code
    // carried a non-retail level of slack on the upward side
    // (`bridgeHeight - 1 <= sourceHeight`), which detonated a shot from below
    // against the underside of a deck it never reached. Kept, and pinned here.
    const world = makeWorld([3]);
    const helper = new CollisionHelper(world.tileOccupation);
    const cross = (from: { rx: number; elevation: number }, to: { rx: number; elevation: number }) =>
        helper.checkCollisions(at(world, to.rx, to.elevation), at(world, from.rx, from.elevation), {});

    test('a climb that ends one level under the deck flies on', () => {
        expect(cross({ rx: 3, elevation: 2 }, { rx: 3, elevation: 3 }).type).toBe(CollisionType.None);
    });

    test('a climb that reaches the deck plane is stopped', () => {
        expect(cross({ rx: 3, elevation: 2 }, { rx: 3, elevation: DECK }).type).toBe(CollisionType.UnderBridge);
    });
});
