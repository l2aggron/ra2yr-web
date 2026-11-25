import { describe, expect, test } from 'bun:test';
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
import { MoveResult, MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { MoveInWeaponRangeTask } from '@/game/gameobject/task/move/MoveInWeaponRangeTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';

// Task yr-brute-close-range (AC-1..AC-5). `CloseRange=yes` is
// TechnoTypeClass+0x695, and its readers that move a unit are all in
// FootClass::Approach_Target 0x4D5690:
// - 0x4D5D41: with the cell centres at most 384 leptons apart the unit asks
//   CellClass::FindInfantrySubposition 0x481180 for a spot in its OWN cell and
//   walks straight to it WHEN the spot is nearer the target's cell centre than
//   the unit's cell centre is;
// - 0x4D60A5: a candidate stop cell is judged from that function's spot, not
//   from the cell centre;
// - 0x4D623F: the candidate is good WHEN IsCloseEnough 0x6F7220 holds there,
//   or WHEN the spot is less than 307.2 leptons from the target.
// These tests drive the real MoveInWeaponRangeTask and FootLocomotor over a
// real Terrain and TileOccupation, the way AttackTask starts an approach.

/** Verbatim lines of kflow/sources/gamemd-decompile/cache/rulesmd.ini. */
const RULES_INI = `
[BRUTE]
Name=Yuri Brute
Primary=Punch
Secondary=Smash
Crushable=no
Strength=200 ;180 ;250
Armor=plate
Speed=6
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=InfantryDestroyer
Unnatural=yes
CloseRange=yes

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
`;

const ini = new IniFile(RULES_INI);
const technoRules = (name: string, type: ObjectType) => new TechnoRules(type, ini.getSection(name) as any, 0, {});
const BRUTE = technoRules('BRUTE', ObjectType.Infantry);
const GI = technoRules('E1', ObjectType.Infantry);
const RHINO = technoRules('HTNK', ObjectType.Vehicle);

const LEPTONS = 256;
// rulesmd.ini:23711 [Punch] Range=1.4, the Brute's weapon against infantry.
const PUNCH_RANGE = 1.4;
// rulesmd.ini:23722 [Smash] Range=1.1, its weapon against vehicles.
const SMASH_RANGE = 1.1;
const CLOSE_RANGE_ACCEPT_LEPTONS = 307.2;

/** The fields of a weapon the approach reads; both Brute weapons fire Projectile=InvisibleLow. */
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
    // TileCollection's own lookup wraps a negative rx onto the row above; a
    // real map never asks off its border, this small test map does.
    collection.getByMapCoords = (x: number, y: number) =>
        x < 0 || y < 0 || x >= width || y >= height ? undefined : tilesByRxy[x + y * width];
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
        rules: { ...landRules, elevationModel: { getBonus: () => 0 } },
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
function spawn(world: World, rules: any, kind: 'vehicle' | 'infantry', owner: string, rx: number, ry: number, subCell = 0): any {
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
        direction: 0,
        stance: StanceType.None,
        isPanicked: false,
        art: { crawls: false },
        crusher: false,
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

/** Flat distance between two objects in leptons, the measure of 0x4D623F. */
function leptonsBetween(a: any, b: any): number {
    const from = a.position.worldPosition;
    const to = b.position.worldPosition;
    return Math.hypot(from.x - to.x, from.z - to.z);
}

/**
 * Starts the approach AttackTask starts (AttackTask.ts: `new
 * MoveInWeaponRangeTask(game, target, bridge, weapon)`) and ticks the mover's
 * order queue until the approach is over.
 */
function approach(world: World, mover: any, target: any, range: number, maxTicks = 600) {
    const task = new MoveInWeaponRangeTask(world.game, target, false as any, weapon(range));
    mover.unitOrderTrait.addTask(task);
    const visited: string[] = [mover.tile.id];
    let ticks = 0;
    while (ticks < maxTicks && mover.unitOrderTrait.hasTasks()) {
        world.game.currentTick = ++ticks;
        mover.unitOrderTrait[NotifyTick.onTick](mover, 1);
        if (visited[visited.length - 1] !== mover.tile.id) {
            visited.push(mover.tile.id);
        }
    }
    return {
        visited,
        ticks,
        finished: task.status === TaskStatus.Finished,
        result: mover.moveTrait.lastMoveResult as MoveResult | undefined,
        tile: mover.tile.id as string,
        subCell: mover.position.subCell as number,
        leptons: leptonsBetween(mover, target),
    };
}

describe('AC-1: the rules parser reads CloseRange', () => {
    test('[BRUTE] CloseRange=yes (rulesmd.ini:5144) sets closeRange', () => {
        expect(BRUTE.closeRange).toBe(true);
    });

    test('[E1] has no CloseRange key, so closeRange is false (retail default 0, ctor 0x71111C)', () => {
        expect(GI.closeRange).toBe(false);
    });
});

describe('AC-2 / AC-2b: beside its target a close-range infantry steps inside its own tile (0x4D5D41)', () => {
    // A Rhino on (5,5) stands on the cell centre, lepton (1408,1408). The
    // Brute's tile (6,5) has its centre 256 leptons away (<= 384). Its three
    // spots are 326 (spot 2), 202 (spot 3) and 326 (spot 4) leptons from the
    // tank; only spot 3 is nearer than the 256 between the cell centres, and
    // only spot 3 is inside Smash's 281.6.
    const beside = () => {
        const world = makeWorld(12, 12);
        const rhino = spawn(world, RHINO, 'vehicle', 'enemy', 5, 5);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 6, 5, 2);
        return { world, rhino, brute };
    };

    test('AC-2: the approach ends on the tile it started on', () => {
        const { world, rhino, brute } = beside();
        const run = approach(world, brute, rhino, SMASH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.visited).toEqual(['6_5']);
        expect(run.result).toBe(MoveResult.Success);
    });

    test('AC-2b: it stands on its own free sub-cell nearest the target, in weapon range', () => {
        const { world, rhino, brute } = beside();
        expect(leptonsBetween(brute, rhino)).toBeGreaterThan(SMASH_RANGE * LEPTONS);
        const run = approach(world, brute, rhino, SMASH_RANGE);
        expect(run.subCell).toBe(3);
        expect(Math.round(run.leptons)).toBe(202);
        expect(run.leptons).toBeLessThanOrEqual(SMASH_RANGE * LEPTONS);
    });

    test('AC-2: with spot 3 taken no free sub-cell is nearer, so it takes no step there and walks to a tile the weapon reaches from', () => {
        const { world, rhino, brute } = beside();
        spawn(world, GI, 'infantry', 'me', 6, 5, 3);
        const run = approach(world, brute, rhino, SMASH_RANGE);
        // Spot 4 is the only free one and is 326 leptons out: not nearer than
        // the 256 between the cell centres, and not under 307.2 either.
        expect(run.finished).toBe(true);
        expect(run.tile).not.toBe('6_5');
        expect(run.leptons).toBeLessThanOrEqual(SMASH_RANGE * LEPTONS);
    });

    // From (6,6) the three spots are 373, 373 and 452 leptons from the tank
    // and the cell centres are 362 apart: none is nearer, none is a stop spot.
    test('AC-2: on the diagonal no own sub-cell is nearer the tank, so the Brute leaves the tile', () => {
        const world = makeWorld(12, 12);
        const rhino = spawn(world, RHINO, 'vehicle', 'enemy', 5, 5);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 6, 6, 2);
        const run = approach(world, brute, rhino, SMASH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.tile).not.toBe('6_6');
        expect(run.leptons).toBeLessThanOrEqual(SMASH_RANGE * LEPTONS);
    });

    // A GI on spot 2 of (5,5), lepton (1472,1344). The Brute on spot 2 of the
    // diagonal tile (4,4) is 362 leptons from it, outside Punch's 358.4. The
    // GI's coordinates name spot 2; in the Brute's own cell that spot is the
    // one it stands on, so FindInfantrySubposition answers from its fallback
    // row (0x81CC84): spot 4, lepton (1216,1216), 271 from the target's cell
    // centre against 362 between the centres, and 286 from the GI.
    test('AC-2 / AC-2b: an infantry target on the diagonal - the own spot counts as taken and the step goes to spot 4', () => {
        const world = makeWorld(12, 12);
        const gi = spawn(world, GI, 'infantry', 'enemy', 5, 5, 2);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 4, 4, 2);
        expect(Math.round(leptonsBetween(brute, gi))).toBe(362);
        const run = approach(world, brute, gi, PUNCH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.visited).toEqual(['4_4']);
        expect(run.subCell).toBe(4);
        expect(Math.round(run.leptons)).toBe(286);
    });

    // The GI stands on spot 4 of (5,5), lepton (1472,1472); the Brute on spot
    // 2 of (4,4) is 461 leptons out. Spot 4 of its own cell is free and 271
    // from the target's cell centre, so it steps there - and is then 362 from
    // the GI: past Punch's 358.4 and past 307.2. The step still ends the
    // approach, as 0x4D5F62 does (the flag that sends retail straight to its
    // exit); the attack that asked for the approach decides what follows.
    test('AC-2: the step ends the approach on the own tile where the weapon still does not reach', () => {
        const world = makeWorld(12, 12);
        const gi = spawn(world, GI, 'infantry', 'enemy', 5, 5, 4);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 4, 4, 2);
        const run = approach(world, brute, gi, PUNCH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.result).toBe(MoveResult.Success);
        expect(run.visited).toEqual(['4_4']);
        expect(run.subCell).toBe(4);
        expect(Math.round(run.leptons)).toBe(362);
        expect(run.leptons).toBeGreaterThan(PUNCH_RANGE * LEPTONS);
    });
});

describe('AC-3: a stop spot under 307.2 leptons ends the approach where the weapon does not reach (0x4D623F)', () => {
    // The approach takes its weapon from the caller. Smash against a GI gives
    // the band between Smash's 281.6 and 307.2 at rest; a vehicle on its cell
    // centre has no neighbouring spot in that band (202, 271, 326, 373, 452).
    // The GI stands on spot 2 of (5,5). On (6,5) spot 2 is taken by a
    // bystander, so the fallback row gives spot 4: 286 leptons from the GI.
    test('the Brute stops on (6,5), 286 leptons out, and does not walk on into weapon range', () => {
        const world = makeWorld(12, 12);
        const gi = spawn(world, GI, 'infantry', 'enemy', 5, 5, 2);
        spawn(world, GI, 'infantry', 'me', 6, 5, 2);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 9, 5, 4);
        const run = approach(world, brute, gi, SMASH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.tile).toBe('6_5');
        expect(run.subCell).toBe(4);
        expect(Math.round(run.leptons)).toBe(286);
        expect(run.leptons).toBeGreaterThan(SMASH_RANGE * LEPTONS);
        expect(run.leptons).toBeLessThan(CLOSE_RANGE_ACCEPT_LEPTONS);
    });
});

describe('AC-4: stopping in a new tile, a close-range infantry takes the sub-cell that tile was judged by (0x4D60A5)', () => {
    // The Brute carries spot 2 along the row towards a Rhino on (5,5). On
    // (6,5) spot 2 is 326 leptons out, past Smash's 281.6. The tile's stop
    // spot for a target on its cell centre is the free spot nearest it: spot
    // 3, 202 leptons out.
    test('a vehicle target: it stops on (6,5) and steps to spot 3', () => {
        const world = makeWorld(12, 12);
        const rhino = spawn(world, RHINO, 'vehicle', 'enemy', 5, 5);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 9, 5, 2);
        const run = approach(world, brute, rhino, SMASH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.tile).toBe('6_5');
        expect(run.subCell).toBe(3);
        expect(Math.round(run.leptons)).toBe(202);
    });

    // A target off its cell centre names its own spot (0x481180 reads the low
    // byte of each coordinate): a GI on spot 2 sends the Brute to spot 2 of
    // (6,5), 256 leptons out, though spot 3 is nearer (181).
    test('an infantry target: the stop spot is the one the target stands on in its own cell', () => {
        const world = makeWorld(12, 12);
        const gi = spawn(world, GI, 'infantry', 'enemy', 5, 5, 2);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 9, 5, 4);
        const run = approach(world, brute, gi, SMASH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.tile).toBe('6_5');
        expect(run.subCell).toBe(2);
        expect(Math.round(run.leptons)).toBe(256);
    });

    // Approach_Target leaves at its top WHEN IsCloseEnough already holds from
    // where the unit stands (v156, gamemd.exe.c:178588): no stop spot is asked for.
    test('in weapon range on the sub-cell it arrives on, it keeps that sub-cell', () => {
        const world = makeWorld(12, 12);
        const gi = spawn(world, GI, 'infantry', 'enemy', 5, 5, 2);
        const brute = spawn(world, BRUTE, 'infantry', 'me', 9, 5, 3);
        const run = approach(world, brute, gi, SMASH_RANGE);
        expect(run.finished).toBe(true);
        expect(run.tile).toBe('6_5');
        expect(run.subCell).toBe(3);
        expect(Math.round(run.leptons)).toBe(181);
    });
});

describe('AC-5: an infantry without CloseRange approaches as before', () => {
    // Each outcome below was recorded with this file run on the tree before
    // the change (branch point 01582476), then pinned.
    const outcome = (run: ReturnType<typeof approach>) =>
        ({ tile: run.tile, subCell: run.subCell, finished: run.finished, result: run.result });

    // The AC-2 layout: the Brute steps to spot 3 of (6,5); the GI walks round to (5,6).
    test('a GI beside the tank takes no step inside its tile', () => {
        const world = makeWorld(12, 12);
        const rhino = spawn(world, RHINO, 'vehicle', 'enemy', 5, 5);
        const gi = spawn(world, GI, 'infantry', 'me', 6, 5, 2);
        const run = approach(world, gi, rhino, SMASH_RANGE);
        expect(outcome(run)).toEqual({ tile: '5_6', subCell: 2, finished: true, result: MoveResult.Success });
    });

    // The AC-3 and AC-4 layout: the Brute stops on (6,5); the GI is judged
    // only from the sub-cell it carries and walks on into the target's tile.
    test('a GI walking up to an infantry target keeps its carried sub-cell', () => {
        const world = makeWorld(12, 12);
        const target = spawn(world, GI, 'infantry', 'enemy', 5, 5, 2);
        const gi = spawn(world, GI, 'infantry', 'me', 9, 5, 4);
        const run = approach(world, gi, target, SMASH_RANGE);
        expect(outcome(run)).toEqual({ tile: '5_5', subCell: 4, finished: true, result: MoveResult.Success });
    });

    // The AC-4 layout: the Brute stops on (6,5) and steps to spot 3.
    test('a GI walking up to the tank keeps its carried sub-cell', () => {
        const world = makeWorld(12, 12);
        const rhino = spawn(world, RHINO, 'vehicle', 'enemy', 5, 5);
        const gi = spawn(world, GI, 'infantry', 'me', 9, 5, 2);
        const run = approach(world, gi, rhino, SMASH_RANGE);
        expect(outcome(run)).toEqual({ tile: '5_6', subCell: 2, finished: true, result: MoveResult.Success });
    });
});
