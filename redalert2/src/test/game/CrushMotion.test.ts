import { describe, expect, spyOn, test } from 'bun:test';
// HarvesterTrait first breaks the MoveTask import cycle (same trick as the other MoveTask tests).
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TerrainType } from '@/engine/type/TerrainType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { OverlayRules } from '@/game/rules/OverlayRules';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';
import { MovementZone } from '@/game/type/MovementZone';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { DeathType } from '@/game/gameobject/common/DeathType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Terrain } from '@/game/map/Terrain';
import { TileOccupation } from '@/game/map/TileOccupation';
import { TileCollection } from '@/game/map/TileCollection';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { MoveState, MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { CrewedTrait } from '@/game/gameobject/trait/CrewedTrait';
import { SpawnDebrisTrait } from '@/game/gameobject/trait/SpawnDebrisTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { SequenceReader } from '@/game/art/SequenceReader';
import { MapApi } from '@/game/api/MapApi';
import { Vector3 } from '@/game/math/Vector3';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { crushKiller, isCrushableBy, scattersFromCrushWarning } from '@/game/gameobject/unit/crush';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import type { Mission } from '@/game/type/Mission';

// Task yr-crush-matrix-omnicrusher, work order 2026-11-22 (AC-8..AC-12,
// AC-14, AC-15, AC-17, AC-18). These drive the real MoveTask over a real
// Terrain + TileOccupation, so the crush is reached the way a move order
// reaches it: the collision gate, the per-tick path check, the warn pass and
// MoveTrait.handleTileChange in that order. Retail references:
// UnitClass::IsCellOccupied 0x73F0A0 (out/UnitClass_EvaluateTarget_0x73F0A0.c)
// for the gate, CellClass::IsClearToMove 0x4834A0 for walls,
// UnitClass::TryCrushCell 0x7416A0 for the crush and the warn pass.

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini. */
const RULES_INI = `
[BFRT]
Name=Battle Fortress
Strength=600
Armor=heavy
Speed=4
Crusher=yes
OmniCrusher=yes;gs can crush things not normally crushable
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=CrusherAll;gs OmniCrush handles crushing tanks and such, this handles walls
OmniCrushResistant=yes; so Crusher can crush Crushable, OmniCrusher trumps Crushable=no, and then OmniCrushResistant trumps OmniCrusher

[HTNK]
Name=Rhino Heavy Tank
Strength=400
Armor=heavy
Speed=6
Crusher=yes
CrushSound=TankCrush
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Destroyer

[GGI]
Name=Guardian GI
CrushSound=InfantrySquish
Strength=100
Armor=none
Speed=3
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=Infantry
Deployer=yes
Crushable=yes
DeployedCrushable=no

[E1]
Name=GI
CrushSound=InfantrySquish
Strength=125
Armor=none
Speed=4
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=Infantry
Deployer=yes
Crushable=yes

[IVAN]
Name=Crazy Ivan    ;locked
Strength=125
Primary=IvanBomber
Explodes=yes
Armor=none
CrushSound=InfantrySquish
Speed=4
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=Infantry

[DTRUCK]
Name=Demolitions Truck
Primary=Demobomb
Strength=150
Armor=light
Speed=5 ;changed on 11/29 from 6 to 5
Crusher=no
Crewed=no
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Normal
MaxDebris=2
DebrisTypes=TIRE
DeathWeapon=Demobomb
Explodes=yes

[TRUCKA]
Name=Truck
Strength=200
Armor=light
Speed=4
Crusher=no
Crewed=yes
CrushSound=TankCrush
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Normal
MaxDebris=2
DebrisTypes=TIRE

[CIV1]
Name=Civilian
Strength=50
Armor=none
CrushSound=InfantrySquish
Speed=4
Fraidycat=yes
Civilian=yes
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=Infantry

[GHOST]
Name=SEAL
CrushSound=InfantrySquish
Crushable=yes
Strength=125
Armor=flak
Speed=5
Cost=1000
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=AmphibiousDestroyer ; I am the only one with this zone, because it is now tied with being an infantry (part of seal stuck on tree bug)
VeteranAbilities=STRONGER,FIREPOWER,ROF,SIGHT,SCATTER,FASTER
EliteAbilities=SELF_HEAL,STRONGER,FIREPOWER,ROF,FASTER

[CAKRMW]
Name=Kremlen Walls
Strength=300
Armor=wood
CrushSound=WallCrushKremlin
Crushable=no
Wall=yes
`;

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/artmd.ini. */
const GGI_SEQUENCE_INI = `
[GuardianGISequence]
Ready=0,1,1
Deploy=300,15,0
Deployed=315,1,1
Undeploy=180,2,2
`;

const ini = new IniFile(RULES_INI);
const technoRules = (name: string, type: ObjectType) => new TechnoRules(type, ini.getSection(name) as any, 0, {});
const BATTLE_FORTRESS = technoRules('BFRT', ObjectType.Vehicle);
const RHINO = technoRules('HTNK', ObjectType.Vehicle);
const GUARDIAN_GI = technoRules('GGI', ObjectType.Infantry);
const GI = technoRules('E1', ObjectType.Infantry);
const CRAZY_IVAN = technoRules('IVAN', ObjectType.Infantry);
const DEMO_TRUCK = technoRules('DTRUCK', ObjectType.Vehicle);
const TRUCK = technoRules('TRUCKA', ObjectType.Vehicle);
const CIVILIAN = technoRules('CIV1', ObjectType.Infantry);
// [GHOST], the Navy SEAL: SCATTER in VeteranAbilities and trainable. The dogs
// (DOG, ADOG, YDOG, YADOG) list SCATTER too but state Trainable=no, so this
// engine gives them no VeteranTrait (ObjectFactory) and they never reach it.
const NAVY_SEAL = technoRules('GHOST', ObjectType.Infantry);
const KREMLIN_WALL = new OverlayRules(ObjectType.Overlay, ini.getSection('CAKRMW') as any, 0, {});
const GGI_SEQUENCES = new SequenceReader().readIni(new IniFile(GGI_SEQUENCE_INI).getSection('GuardianGISequence') as any);

const noopEvent = { subscribe: () => {}, unsubscribe: () => {} };
let nextId = 1;

const missionControls = readMissionControls(new IniFile(RULES_INI));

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
    const landRules = { getLandRules: (landType: LandType) => ({ getSpeedModifier: () => (landType === LandType.Wall ? 0 : 1) }) };
    const terrain = new Terrain(collection, 'temperate' as any, mapBounds as any, occupation as any, landRules as any);
    const destroyed: any[] = [];
    const killers: any[] = [];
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
        // The mission table read off RULES_INI, which states no mission
        // section: every mission keeps the constructor's Scatter=yes, as the
        // stock [Move] does (5.4w; MissionScatter.test covers the no list).
        rules: {
            ...landRules,
            combatDamage: { playerScatter: false },
            iq: { maxIqLevels: 5, scatter: 2 },
            missionControl: (mission: Mission) => missionControls[mission],
        },
        alliances: { haveSharedIntel: (a: any, b: any) => a === b },
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        isAlliedWithObject: (a: any, b: any) => a.owner === b.owner,
        events: { dispatch: () => {} },
        traits: { filter: () => [] },
        crateGeneratorTrait: { pickupCrate: () => {}, peekInsideCrate: () => undefined },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        /** Game.destroyObject's order: flag, the victim's NotifyDestroy traits, then off the map. */
        destroyObject(obj: any, killer: any) {
            obj.isDestroyed = true;
            obj.traits.filter(NotifyDestroy).forEach((trait: any) => trait[NotifyDestroy.onDestroy](obj, game, killer, false));
            destroyed.push(obj);
            killers.push(killer);
            occupation.unoccupyTileRange(obj.tile, obj);
            obj.isSpawned = false;
        },
    };
    const tileAt = (rx: number, ry: number) => tilesByRxy[rx + ry * width];
    return { game, terrain, occupation, tileAt, destroyed, killers };
}

type World = ReturnType<typeof makeWorld>;

/** The warned cell's list as MoveTask hands it to scatterAhead: everything on the victim's tile and level. */
const cellOf = (world: World, victim: any) =>
    world.game.map.getGroundObjectsOnTile(victim.tile).filter((obj: any) => obj.onBridge === victim.onBridge);

function traitList(traits: any[]) {
    return {
        filter: (iface: any) => traits.filter((t) => Object.values(iface).some((sym: any) => typeof t[sym] === 'function')),
    };
}

interface UnitOptions {
    /** A house name, or a house object where the test reads isAi/isNeutral. */
    owner?: any;
    stance?: StanceType;
    ironCurtained?: boolean;
    deployedUncrushable?: boolean;
    traits?: any[];
}

function spawnUnit(world: World, rules: any, kind: 'vehicle' | 'infantry', rx: number, ry: number, options: UnitOptions = {}) {
    const position = new ObjectPosition(world.game.map.tiles, world.occupation as any);
    const obj: any = {
        id: nextId++,
        name: rules.name,
        rules,
        owner: options.owner ?? 'enemy',
        isSpawned: true,
        isDestroyed: false,
        deathType: undefined as DeathType | undefined,
        infDeathType: undefined,
        position,
        onBridge: false,
        zone: ZoneType.Ground,
        direction: 0,
        stance: options.stance ?? StanceType.None,
        crusher: !!rules.crusher,
        crateBonuses: { speed: 1 },
        healthTrait: { health: 100 },
        traits: traitList(options.traits ?? []),
        invulnerableTrait: { isActive: () => !!options.ironCurtained },
        deployerTrait: { isDeployedUncrushable: () => !!options.deployedUncrushable },
        rocking: undefined as { facing: number; speed: number; angle: number } | undefined,
        rockingWrites: [] as { facing: number; speed: number }[],
        /** Vehicle.applyRockingSpeed (Vehicle.ts:225-243), minus the integrator. */
        applyRockingSpeed(facing: number, speed: number) {
            const live = this.rocking;
            const delta = live ? ((facing - live.facing) % 360 + 360) % 360 : -1;
            if (live && delta === 0) live.speed = speed;
            else if (live && delta === 180 && live.angle !== 0) live.speed = -speed;
            else this.rocking = { facing, speed, angle: 0 };
            this.rockingWrites.push({ facing: this.rocking!.facing, speed: this.rocking!.speed });
        },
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

function spawnOverlay(world: World, rules: any, rx: number, ry: number) {
    const obj: any = {
        id: nextId++,
        name: rules.name,
        rules,
        owner: 'neutral',
        isSpawned: true,
        isDestroyed: false,
        tile: world.tileAt(rx, ry),
        traits: traitList([]),
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => false,
        isVehicle: () => false,
        isInfantry: () => false,
        isAircraft: () => false,
        isBuilding: () => false,
        isOverlay: () => true,
        isTerrain: () => false,
        isTechno: () => false,
        isSmudge: () => false,
        isBridge: () => false,
        isHighBridge: () => false,
        isTiberium: () => false,
        isBridgePlaceholder: () => false,
    };
    world.occupation.occupyTileRange(obj.tile, obj);
    return obj;
}

/** Straight-line stand-in for the drive locomotor: 32 leptons a tick toward the waypoint. */
const SPEED_LEPTONS = 32;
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

/**
 * Orders `mover` to (rx, ry) and ticks its UnitOrderTrait - TaskRunner ->
 * MoveTask.onStart/onTick - for up to `maxTicks`. Returns the tiles it stood on
 * and how many paths the planner computed.
 */
function drive(world: World, mover: any, rx: number, ry: number, maxTicks = 300, options?: any) {
    let pathComputations = 0;
    const computePath = world.terrain.computePath.bind(world.terrain);
    (world.terrain as any).computePath = (...args: any[]) => {
        pathComputations++;
        return (computePath as any)(...args);
    };
    mover.moveTrait.locomotor = straightLocomotor();
    const task = new MoveTask(world.game, world.tileAt(rx, ry), false, options);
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
    return { visited, pathComputations, ticks, finished: task.status === TaskStatus.Finished };
}

describe('the collision gate asks the crush predicate (AC-8, AC-9)', () => {
    test('AC-8: a Battle Fortress drives into an enemy Rhino in its way and crushes it', () => {
        // A one-cell corridor: there is no way round the Rhino.
        const world = makeWorld(12, 1);
        const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 1, 0, { owner: 'me' });
        const rhino = spawnUnit(world, RHINO, 'vehicle', 5, 0);
        const run = drive(world, bfrt, 9, 0);
        expect(run.visited).toContain('5_0');
        expect(bfrt.tile.id).toBe('9_0');
        expect(run.finished).toBe(true);
        expect(rhino.isDestroyed).toBe(true);
        expect(rhino.deathType).toBe(DeathType.Crush);
        expect(world.killers).toEqual([crushKiller(bfrt)]);
    });

    test('AC-9: a Rhino never enters the tile of a deployed Guardian GI or of an iron-curtained GI', () => {
        for (const victimOptions of [
            { rules: GUARDIAN_GI, options: { stance: StanceType.Deployed, deployedUncrushable: true } },
            { rules: GI, options: { ironCurtained: true } },
        ]) {
            const world = makeWorld(12, 1);
            const rhino = spawnUnit(world, RHINO, 'vehicle', 1, 0, { owner: 'me' });
            const victim = spawnUnit(world, victimOptions.rules, 'infantry', 5, 0, victimOptions.options);
            const run = drive(world, rhino, 9, 0);
            expect(run.visited).not.toContain('5_0');
            expect(victim.isDestroyed).toBe(false);
        }
    });

    test('AC-9: the same Rhino still drives over a standing, crushable enemy GI', () => {
        const world = makeWorld(12, 1);
        const rhino = spawnUnit(world, RHINO, 'vehicle', 1, 0, { owner: 'me' });
        const gi = spawnUnit(world, GI, 'infantry', 5, 0);
        drive(world, rhino, 9, 0);
        expect(rhino.tile.id).toBe('9_0');
        expect(gi.isDestroyed).toBe(true);
    });
});

describe('a CrusherAll mover over a Kremlin wall line (AC-10, AC-18)', () => {
    function walledWorld() {
        const world = makeWorld(10, 5);
        const walls = [0, 1, 2, 3, 4].map((ry) => spawnOverlay(world, KREMLIN_WALL, 5, ry));
        return { world, walls };
    }

    test('AC-10: the Battle Fortress reaches the far side over the wall without a replan loop', () => {
        const { world, walls } = walledWorld();
        const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 2, 2, { owner: 'me' });
        const run = drive(world, bfrt, 8, 2);
        expect(run.finished).toBe(true);
        expect(bfrt.tile.id).toBe('8_2');
        expect(run.visited.some((id) => id.startsWith('5_'))).toBe(true);
        expect(walls.filter((w) => w.isDestroyed)).toHaveLength(1);
        expect(run.pathComputations).toBe(1);
    });

    function builtWalls(owner: string, rows: number[]) {
        const world = makeWorld(10, 5);
        const walls = rows.map((ry) => Object.assign(spawnOverlay(world, KREMLIN_WALL, 5, ry), {
            owner, isOverlay: () => false, isBuilding: () => true,
        }));
        return { world, walls };
    }

    test('5.9k AC-8: a Fortress takes the gap in its own wall and goes straight through an enemy one', () => {
        for (const [owner, fallen, row] of [['me', 0, '5_4'], ['enemy', 1, '5_2']] as const) {
            const { world, walls } = builtWalls(owner, [0, 1, 2, 3]);
            const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 2, 2, { owner: 'me' });
            const run = drive(world, bfrt, 8, 2);
            expect(run.finished).toBe(true);
            expect(bfrt.tile.id).toBe('8_2');
            expect(run.visited.filter((id) => id.startsWith('5_'))).toEqual([row]);
            expect(walls.filter((w) => w.isDestroyed)).toHaveLength(fallen);
            expect(run.pathComputations).toBe(1);
        }
    });

    test('5.9k AC-8: a Fortress shut in by its own wall ends its move on its side, under every order tolerance', () => {
        // MoveOrder passes [General] CloseEnough = 2.25 cells.
        for (const options of [undefined, { closeEnoughTiles: 2.25 }]) {
            for (const target of [6, 8]) {
                const { world, walls } = builtWalls('me', [0, 1, 2, 3, 4]);
                const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 2, 2, { owner: 'me' });
                const run = drive(world, bfrt, target, 2, 2000, options);
                expect(run.finished).toBe(true);
                expect(bfrt.tile.rx).toBe(4);
                expect(walls.some((w) => w.isDestroyed)).toBe(false);
                expect(run.pathComputations).toBeLessThanOrEqual(3);
            }
        }
    });

    test('5.9k AC-8: the wall of a house that the mover treats as an ally is closed, the reverse edge does not count', () => {
        for (const [from, to, fallen] of [['me', 'friend', 0], ['friend', 'me', 1]] as const) {
            const { world, walls } = builtWalls('friend', [0, 1, 2, 3]);
            world.game.isAlliedWithObject = (a: any, b: any) => a.owner === b.owner || (a.owner === from && b.owner === to);
            const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 2, 2, { owner: 'me' });
            expect(drive(world, bfrt, 8, 2).finished).toBe(true);
            expect(walls.filter((w) => w.isDestroyed)).toHaveLength(fallen);
        }
    });

    // The move task's and the planner's queries. DriveLocomotor.ts:113 asks for
    // the speed of the tile it stands on with skipBlockerCheck=true, where
    // Terrain.getPassableSpeed never reads the CrusherAll bit (it only feeds
    // isBlockerObject), so that query has nothing to carry.
    test('AC-10: every blocker-checking passability query of the move task and the planner carries the CrusherAll bit', () => {
        const { world } = walledWorld();
        const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 2, 2, { owner: 'me' });
        const spy = spyOn(world.terrain, 'getPassableSpeed');
        const computePathSpy = spyOn(world.terrain, 'computePath');
        drive(world, bfrt, 8, 2);
        expect(spy.mock.calls.length).toBeGreaterThan(0);
        expect(spy.mock.calls.every((call: any[]) => call[6] === true)).toBe(true);
        expect(computePathSpy.mock.calls.every((call: any[]) => call[6]?.crushesAllWalls === true)).toBe(true);
    });

    test('AC-10: a Rhino ordered the same way never enters a wall tile', () => {
        const { world, walls } = walledWorld();
        const rhino = spawnUnit(world, RHINO, 'vehicle', 2, 2, { owner: 'me' });
        const run = drive(world, rhino, 8, 2);
        expect(run.visited.some((id) => id.startsWith('5_'))).toBe(false);
        expect(walls.every((w) => !w.isDestroyed)).toBe(true);
    });

    test("AC-10: the bot's findPath crosses the wall line only for a CrusherAll mover", () => {
        const { world } = walledWorld();
        const mapApi = new MapApi(world.game);
        const start = { tile: world.tileAt(2, 2), onBridge: false };
        const end = { tile: world.tileAt(8, 2), onBridge: false };
        const crusherPath = mapApi.findPath(SpeedType.Track, start, end, { movementZone: MovementZone.CrusherAll });
        expect(crusherPath[0].tile).toBe(end.tile);
        expect(crusherPath.some((node: any) => node.tile.rx === 5)).toBe(true);
        const rhinoPath = mapApi.findPath(SpeedType.Track, start, end, { movementZone: MovementZone.Destroyer, bestEffort: false });
        expect(rhinoPath.some((node: any) => node.tile.rx === 5)).toBe(false);
    });

    test('AC-18: nose-up -0.05 on the approach (TiltsWhenCrushes), then +0.02 on the crush (ungated)', () => {
        const { world } = walledWorld();
        const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 2, 2, { owner: 'me' });
        drive(world, bfrt, 8, 2);
        // DriveLocomotionClass_ProcessCollision_0x4B0F20.c:514-519: +0x334 = -0.05
        // (0xbd4ccccd), a facing-180 rock here; 0x739EC0.c:505: += 0.02.
        expect(bfrt.rockingWrites[0]).toEqual({ facing: 180, speed: 0.05 });
        const crush = bfrt.rockingWrites[bfrt.rockingWrites.length - 1];
        expect(crush.facing).toBe(180);
        expect(crush.speed).toBeCloseTo(0.03, 10);

        const stiffIni = new IniFile(RULES_INI.replace('[BFRT]\n', '[BFRT]\nTiltsWhenCrushes=no\n'));
        const stiffRules = new TechnoRules(ObjectType.Vehicle, stiffIni.getSection('BFRT') as any, 0, {});
        expect(stiffRules.tiltsWhenCrushes).toBe(false);
        const second = walledWorld();
        const stiff = spawnUnit(second.world, stiffRules, 'vehicle', 2, 2, { owner: 'me' });
        // yr-crush-slowdown AC-1: the approach pass raises the crush flag without the tilt key.
        const flags: boolean[] = [];
        const destroyWall = second.world.game.destroyObject.bind(second.world.game);
        second.world.game.destroyObject = (obj: any, killer: any) => { flags.push(flagSeen); destroyWall(obj, killer); };
        let flagSeen = false;
        let flag = false;
        Object.defineProperty(stiff, 'crushFlag', { get: () => flag, set: (v: boolean) => { flag = v; flagSeen ||= v; } });
        drive(second.world, stiff, 8, 2);
        expect(flags[0]).toBe(true);
        expect(flag).toBe(false);
        expect(stiff.rockingWrites).toEqual([{ facing: 0, speed: 0.02 }]);
    });
});

/**
 * A running task the order queue cannot restart: it is not one of the classes
 * UnitOrderTrait.canResume lists (ExitFactoryTask's convention), even though it
 * has a duplicate() of its own - an engineer walking to capture, an Ivan
 * planting, an infantryman entering a garrison.
 */
class HoldTask extends Task {
    duplicate(): HoldTask {
        return new HoldTask();
    }
    onTick(): boolean {
        return false;
    }
}

function running<T extends Task>(task: T): T {
    task.status = TaskStatus.Running;
    return task;
}

// The victims here belong to a computer house: at IQ 5 they pass
// CellClass::ScatterContent's filter (5.3o), so InfantryClass::Scatter decides.
const COMPUTER = { isAi: true, isNeutral: false, iq: 5 };
// A second computer house for the crusher, so the victims are its enemies.
const COMPUTER_CRUSHER = { isAi: true, isNeutral: false, iq: 5 };

describe('the warn pass scatters busy infantry too (AC-17)', () => {
    test('AC-17: every enemy infantryman ahead gets one scatter, busy or idle', () => {
        const world = makeWorld(15, 1);
        const rhino = spawnUnit(world, RHINO, 'vehicle', 1, 0, { owner: COMPUTER_CRUSHER });
        const idle = spawnUnit(world, GI, 'infantry', 4, 0, { owner: COMPUTER });
        // A move order the queue can restart: cancelled (it finishes its step),
        // then the scatter, then a fresh copy of the same order.
        const walking = spawnUnit(world, GI, 'infantry', 5, 0, { owner: COMPUTER });
        const walkTask = running(new MoveTask(world.game, world.tileAt(5, 0), false));
        walking.unitOrderTrait.addTask(walkTask);
        // A task the queue cannot restart, a task not started yet and a task that
        // may not be cancelled: the scatter goes in front, the task waits behind it.
        const busy = spawnUnit(world, GI, 'infantry', 6, 0, { owner: COMPUTER });
        const holdTask = running(new HoldTask());
        busy.unitOrderTrait.addTask(holdTask);
        const queued = spawnUnit(world, GI, 'infantry', 7, 0, { owner: COMPUTER });
        const queuedTask = new MoveTask(world.game, world.tileAt(7, 0), false);
        queued.unitOrderTrait.addTask(queuedTask);
        const cheering = spawnUnit(world, GI, 'infantry', 8, 0, { owner: COMPUTER });
        const cheerTask = running(new HoldTask().setCancellable(false));
        cheering.unitOrderTrait.addTask(cheerTask);
        const alreadyScattering = spawnUnit(world, GI, 'infantry', 9, 0, { owner: COMPUTER });
        alreadyScattering.unitOrderTrait.addTask(new ScatterTask(world.game));
        // Last in line: an infantryman of the crusher's own house, warned like
        // the rest, then a blocker the Rhino stops at.
        const own = spawnUnit(world, GI, 'infantry', 11, 0, { owner: COMPUTER_CRUSHER });
        // The first tile ahead is not warned: the Rhino has no velocity yet.
        // The infantry are never ticked here: what the warn pass queued stays put.
        drive(world, rhino, 13, 0);

        const kinds = (unit: any) => unit.unitOrderTrait.getTasks().map((t: any) => t.constructor);
        expect(kinds(idle)).toEqual([ScatterTask]);

        expect(kinds(walking)).toEqual([MoveTask, ScatterTask, MoveTask]);
        const walkingTasks = walking.unitOrderTrait.getTasks();
        expect(walkingTasks[0]).toBe(walkTask);
        expect(walkTask.status).toBe(TaskStatus.Cancelling);
        expect(walkingTasks[2]).not.toBe(walkTask);

        expect(kinds(busy)).toEqual([ScatterTask, HoldTask]);
        expect(busy.unitOrderTrait.getTasks()[1]).toBe(holdTask);
        expect(holdTask.status).toBe(TaskStatus.Running);
        expect(kinds(queued)).toEqual([ScatterTask, MoveTask]);
        expect(queuedTask.status).toBe(TaskStatus.NotStarted);
        expect(kinds(cheering)).toEqual([ScatterTask, HoldTask]);
        expect(cheerTask.status).toBe(TaskStatus.Running);

        expect(alreadyScattering.unitOrderTrait.getTasks().filter((t: any) => t instanceof ScatterTask)).toHaveLength(1);
        // CellClass::ScatterContent (0x481670) runs no alliance test, so the
        // own-house infantryman is warned too (yr-crush-retail-gaps AC-6). The
        // Rhino may still push it aside (MoveAsideTask), the ordinary
        // friendly-blocker path.
        expect(own.unitOrderTrait.getTasks().some((t: any) => t instanceof ScatterTask)).toBe(true);
    });

    test('AC-17: a busy infantryman whose task cannot be restarted steps off at once and takes the task back after', () => {
        const world = makeWorld(8, 3);
        const victim = spawnUnit(world, GI, 'infantry', 3, 1, { owner: COMPUTER });
        victim.moveTrait.locomotor = straightLocomotor();
        const holdTask = running(new HoldTask());
        victim.unitOrderTrait.addTask(holdTask);
        const warner = new MoveTask(world.game, world.tileAt(6, 1), false);
        (warner as any).scatterAhead(victim, cellOf(world, victim));

        const scatter = victim.unitOrderTrait.getCurrentTask();
        expect(scatter).toBeInstanceOf(ScatterTask);
        let ticks = 0;
        while (ticks++ < 100 && victim.unitOrderTrait.getCurrentTask() !== holdTask) {
            world.game.currentTick = ticks;
            victim.unitOrderTrait[NotifyTick.onTick](victim, 1);
        }
        expect(victim.unitOrderTrait.getCurrentTask()).toBe(holdTask);
        expect(victim.tile).not.toBe(world.tileAt(3, 1));
        expect(holdTask.status).toBe(TaskStatus.Running);
    });

    test('AC-17: an infantryman in mid-step behind a task that cannot be restarted is left to finish the step', () => {
        // A moving Fraidycat=yes infantryman of an AI house passes retail's
        // InfantryClass::Scatter (0x51D0D0) test, so the warn would scatter it;
        // behind a task that cannot be restarted it is still left to finish its
        // step: MoveTask.onStart refuses a second move while a waypoint is live
        // ("Nested move tasks are not supported"), and the crusher warns again
        // on its next planning tick.
        const world = makeWorld(8, 3);
        const victim = spawnUnit(world, CIVILIAN, 'infantry', 3, 1, { owner: COMPUTER });
        const holdTask = running(new HoldTask());
        victim.unitOrderTrait.addTask(holdTask);
        (victim.moveTrait as any).moveState = MoveState.Moving;
        expect(scattersFromCrushWarning(victim, false, world.game.rules)).toBe(true);
        (new MoveTask(world.game, world.tileAt(6, 1), false) as any).scatterAhead(victim, cellOf(world, victim));
        expect(victim.unitOrderTrait.getTasks().map((t: any) => t.constructor)).toEqual([HoldTask]);
        expect(victim.unitOrderTrait.getTasks()[0]).toBe(holdTask);
    });

    test('AC-17: the warn scatter carries no threat coordinate, as retail passes an empty one', () => {
        // UnitClass_TryCrushCell_0x7416A0.c:94-101: ScatterContent(&DAT_00b1cfe8,
        // 1, 0, alt) - a zeroed global coordinate, so InfantryClass::Scatter
        // (0x51D0D0) takes its empty-coordinate branch and picks a cell with no
        // reference to the crusher. A later tile of the crusher's lane is an
        // eligible pick there too.
        const world = makeWorld(8, 3);
        const victim = spawnUnit(world, GI, 'infantry', 3, 1, { owner: COMPUTER });
        (new MoveTask(world.game, world.tileAt(6, 1), false) as any).scatterAhead(victim, cellOf(world, victim));
        const scatter: any = victim.unitOrderTrait.getCurrentTask();
        expect(scatter).toBeInstanceOf(ScatterTask);
        expect(scatter.target).toBeUndefined();
        expect(scatter.options?.excludedTiles).toBeUndefined();
    });
});

// Task yr-crush-retail-gaps, zone Z1 (AC-1..AC-6). Retail
// UnitClass::TryCrushCell (0x7416A0) warns with ScatterContent(empty coord,
// ignoreMission=1, 0); CellClass::ScatterContent (0x481670) runs no alliance
// test, and InfantryClass::Scatter (0x51D0D0, gamemd.exe.c:239714-239763)
// decides each occupant: a human house's deployed infantryman stays, a moving
// one needs Fraidycat=yes (and, for a human house, the SCATTER veteran
// ability or PlayerScatter=yes), a standing one always goes.
describe('the warn follows InfantryClass::Scatter (yr-crush-retail-gaps AC-1..AC-6)', () => {
    // House IQ as a skirmish sets it (5.3o): a computer house MaxIQLevels = 5,
    // a human and the neutral house 0.
    const aiHouse = () => ({ isAi: true, isNeutral: false, iq: 5 });
    const humanHouse = () => ({ isAi: false, isNeutral: false, iq: 0 });
    const neutralHouse = () => ({ isAi: false, isNeutral: true, iq: 0 });
    const kinds = (unit: any) => unit.unitOrderTrait.getTasks().map((t: any) => t.constructor);
    const scatters = (unit: any) => unit.unitOrderTrait.getTasks().filter((t: any) => t instanceof ScatterTask).length;
    const warn = (world: World, victim: any) =>
        (new MoveTask(world.game, world.tileAt(7, 1), false) as any).scatterAhead(victim, cellOf(world, victim));
    /** An infantryman walking under a running move order: its locomotor is moving. */
    function walker(world: World, rules: any, owner: any) {
        const victim = spawnUnit(world, rules, 'infantry', 3, 1, { owner });
        victim.unitOrderTrait.addTask(running(new MoveTask(world.game, world.tileAt(3, 2), false)));
        victim.moveTrait.moveState = MoveState.Moving;
        return victim;
    }

    test('AC-1: a moving infantryman that is not Fraidycat gets no scatter, whatever its house', () => {
        expect(GI.fraidycat).toBe(false);
        for (const owner of [aiHouse(), humanHouse(), neutralHouse()]) {
            const world = makeWorld(8, 3);
            const victim = walker(world, GI, owner);
            warn(world, victim);
            expect(kinds(victim)).toEqual([MoveTask]);
            expect(victim.unitOrderTrait.getTasks()[0].status).toBe(TaskStatus.Running);
        }
    });

    test('AC-2: a moving Fraidycat infantryman of an AI house, or of a neutral house the filter lets through, gets one scatter', () => {
        expect(CIVILIAN.fraidycat).toBe(true);
        // A neutral house at IQ 5 (bermuda's [Neutral] IQ=5) passes the
        // ScatterContent filter, and InfantryClass::Scatter lets a non-human
        // house's Fraidycat go.
        for (const owner of [aiHouse(), { ...neutralHouse(), iq: 5 }]) {
            const world = makeWorld(8, 3);
            const victim = walker(world, CIVILIAN, owner);
            warn(world, victim);
            warn(world, victim);
            expect(kinds(victim)).toEqual([MoveTask, ScatterTask, MoveTask]);
            expect(scatters(victim)).toBe(1);
        }
        // 5.3o: the neutral house at IQ 0, this engine's value ([Neutral]
        // IQ=0 on 46 of the 53 stock skirmish maps), fails the filter first.
        const world = makeWorld(8, 3);
        const civilian = walker(world, CIVILIAN, neutralHouse());
        warn(world, civilian);
        expect(kinds(civilian)).toEqual([MoveTask]);
    });

    test('AC-3: a moving Fraidycat infantryman of a human house without SCATTER gets none (PlayerScatter=no)', () => {
        const world = makeWorld(8, 3);
        const victim = walker(world, CIVILIAN, humanHouse());
        warn(world, victim);
        expect(kinds(victim)).toEqual([MoveTask]);

        // Controls: the SCATTER veteran ability, or PlayerScatter=yes, lets it go.
        const veteranWorld = makeWorld(8, 3);
        const veteran = walker(veteranWorld, CIVILIAN, humanHouse());
        veteran.veteranTrait = { hasVeteranAbility: (ability: VeteranAbility) => ability === VeteranAbility.SCATTER };
        warn(veteranWorld, veteran);
        expect(scatters(veteran)).toBe(1);

        const playerScatterWorld = makeWorld(8, 3);
        playerScatterWorld.game.rules.combatDamage.playerScatter = true;
        const free = walker(playerScatterWorld, CIVILIAN, humanHouse());
        warn(playerScatterWorld, free);
        expect(scatters(free)).toBe(1);
    });

    test('AC-4: a deployed Guardian GI of a human house gets no scatter; an AI one gets one', () => {
        const world = makeWorld(8, 3);
        const human = spawnUnit(world, GUARDIAN_GI, 'infantry', 3, 1, { owner: humanHouse(), stance: StanceType.Deployed });
        warn(world, human);
        expect(scatters(human)).toBe(0);

        const aiWorld = makeWorld(8, 3);
        const ai = spawnUnit(aiWorld, GUARDIAN_GI, 'infantry', 3, 1, { owner: aiHouse(), stance: StanceType.Deployed });
        warn(aiWorld, ai);
        expect(kinds(ai)).toEqual([ScatterTask]);
    });

    // 5.3o: this test asserted a human house; the ScatterContent filter now
    // stops a human house's rookie first (5.3o AC-4), so the standing branch
    // of InfantryClass::Scatter is shown on a computer house.
    test('AC-5: a standing infantryman of a computer house gets one scatter, Fraidycat or not', () => {
        for (const rules of [GI, CIVILIAN]) {
            const world = makeWorld(8, 3);
            const victim = spawnUnit(world, rules, 'infantry', 3, 1, { owner: aiHouse() });
            victim.unitOrderTrait.addTask(running(new HoldTask()));
            warn(world, victim);
            expect(kinds(victim)).toEqual([ScatterTask, HoldTask]);
        }
    });

    // 5.3o: the houses are computer houses, which pass the ScatterContent
    // filter on IQ; a human house's rookie is not sent (5.3o AC-4).
    test('AC-6: the warn pass scatters a standing own-house and a standing allied infantryman', () => {
        const me = aiHouse();
        const ally = aiHouse();
        for (const owner of [me, ally]) {
            const world = makeWorld(12, 1);
            world.game.areFriendly = (a: any, b: any) =>
                a.owner === b.owner || [a.owner, b.owner].every((o) => o === me || o === ally);
            const rhino = spawnUnit(world, RHINO, 'vehicle', 1, 0, { owner: me });
            const friend = spawnUnit(world, GI, 'infantry', 5, 0, { owner });
            drive(world, rhino, 9, 0, 60);
            expect(scatters(friend)).toBe(1);
            expect(friend.isDestroyed).toBe(false);
        }
    });
});

/**
 * A real VeteranTrait at `level` (one promotion threshold per level), and
 * Techno.veteranLevel read through it, as Techno.ts defines the getter.
 */
function promote(unit: any, level: VeteranLevel) {
    const trait = new VeteranTrait(unit, { veteranRatio: 3, veteranCap: VeteranLevel.Elite } as any);
    trait.setRelativeXP(level);
    unit.veteranTrait = trait;
    Object.defineProperty(unit, 'veteranLevel', { get: () => (trait as any).veteranLevel });
    expect(unit.veteranLevel).toBe(level);
    return unit;
}

// Task 5.3o yr-veteran-scatter-ability (AC-4..AC-9). Retail
// UnitClass::TryCrushCell (0x7416A0) warns with ScatterContent(empty coord,
// 1, 0, alt) (out/UnitClass_TryCrushCell_0x7416A0.c:94). With a4 == 0,
// CellClass::ScatterContent (0x481670) calls an occupant's Scatter only WHEN an
// elite techno is in the cell, PlayerScatter=yes, the occupant has SCATTER, or
// its house IQ >= [IQ] Scatter (kflow/wiki/audit-scatter-content-callers.md §1).
// Stock: a skirmish computer house is IQ 5, a human house IQ 0, Scatter=2.
describe('the crush warn asks the ScatterContent cell filter first (5.3o AC-4..AC-9)', () => {
    const human = () => ({ isAi: false, isNeutral: false, iq: 0 });
    const bot = (iq = 5) => ({ isAi: true, isNeutral: false, iq });
    const kinds = (unit: any) => unit.unitOrderTrait.getTasks().map((t: any) => t.constructor);
    const scatters = (unit: any) => unit.unitOrderTrait.getTasks().filter((t: any) => t instanceof ScatterTask).length;
    const warn = (world: World, victim: any) =>
        (new MoveTask(world.game, world.tileAt(7, 1), false) as any).scatterAhead(victim, cellOf(world, victim));

    test('AC-4: a standing infantryman of a human house gets no ScatterTask, idle or busy, Fraidycat or not', () => {
        for (const rules of [GI, CIVILIAN]) {
            const world = makeWorld(8, 3);
            const idle = spawnUnit(world, rules, 'infantry', 3, 1, { owner: human() });
            warn(world, idle);
            expect(kinds(idle)).toEqual([]);
            const busy = spawnUnit(world, rules, 'infantry', 4, 1, { owner: human() });
            const hold = running(new HoldTask());
            busy.unitOrderTrait.addTask(hold);
            warn(world, busy);
            expect(kinds(busy)).toEqual([HoldTask]);
            expect(hold.status).toBe(TaskStatus.Running);
        }
    });

    test('AC-4: an AI Rhino, rookie or elite, crushes a standing human GI in its lane without warning it off', () => {
        // The elite run: the crusher stands outside the cell it warns, so its
        // own rank does not open the filter (only the cell's list is walked).
        for (const level of [VeteranLevel.None, VeteranLevel.Elite]) {
            const world = makeWorld(12, 1);
            const rhino = promote(spawnUnit(world, RHINO, 'vehicle', 1, 0, { owner: bot() }), level);
            const gi = spawnUnit(world, GI, 'infantry', 5, 0, { owner: human() });
            drive(world, rhino, 9, 0);
            expect(scatters(gi)).toBe(0);
            expect(gi.isDestroyed).toBe(true);
            expect(world.killers).toEqual([crushKiller(rhino)]);
        }
    });

    test('AC-5: a human-owned veteran Navy SEAL (SCATTER) gets one; a rookie SEAL and a veteran GI get none', () => {
        expect(NAVY_SEAL.veteranAbilities.has(VeteranAbility.SCATTER)).toBe(true);
        expect(NAVY_SEAL.fraidycat).toBe(false);
        expect(GI.veteranAbilities.has(VeteranAbility.SCATTER)).toBe(false);
        const world = makeWorld(8, 3);
        const veteranSeal = promote(spawnUnit(world, NAVY_SEAL, 'infantry', 2, 1, { owner: human() }), VeteranLevel.Veteran);
        const rookieSeal = promote(spawnUnit(world, NAVY_SEAL, 'infantry', 3, 1, { owner: human() }), VeteranLevel.None);
        const veteranGi = promote(spawnUnit(world, GI, 'infantry', 4, 1, { owner: human() }), VeteranLevel.Veteran);
        for (const victim of [veteranSeal, rookieSeal, veteranGi]) warn(world, victim);
        expect(kinds(veteranSeal)).toEqual([ScatterTask]);
        expect(scatters(rookieSeal)).toBe(0);
        expect(scatters(veteranGi)).toBe(0);
        // HasAbility (gamemd.exe.asm:1345400-1345450) grants an elite unit its
        // veteran SCATTER too; [GHOST] EliteAbilities does not list it.
        const eliteSeal = promote(spawnUnit(world, NAVY_SEAL, 'infantry', 5, 1, { owner: human() }), VeteranLevel.Elite);
        expect(eliteSeal.veteranTrait.hasVeteranAbility(VeteranAbility.SCATTER)).toBe(true);
    });

    test('AC-6: a rookie human GI sharing its cell with an elite techno gets one; with a veteran neighbour none', () => {
        const world = makeWorld(8, 3);
        const rookie = spawnUnit(world, GI, 'infantry', 3, 1, { owner: human() });
        const elite = promote(spawnUnit(world, GI, 'infantry', 3, 1, { owner: human() }), VeteranLevel.Elite);
        warn(world, rookie);
        warn(world, elite);
        expect(kinds(rookie)).toEqual([ScatterTask]);
        expect(kinds(elite)).toEqual([ScatterTask]);

        // The list walk runs no owner test: an elite of another house opens the cell too.
        const mixed = makeWorld(8, 3);
        const mine = spawnUnit(mixed, GI, 'infantry', 3, 1, { owner: human() });
        promote(spawnUnit(mixed, GI, 'infantry', 3, 1, { owner: bot() }), VeteranLevel.Elite);
        warn(mixed, mine);
        expect(scatters(mine)).toBe(1);

        // Control: a veteran neighbour is not elite (VeterancyStruct >= 2.0).
        const control = makeWorld(8, 3);
        const lone = spawnUnit(control, GI, 'infantry', 3, 1, { owner: human() });
        promote(spawnUnit(control, GI, 'infantry', 3, 1, { owner: human() }), VeteranLevel.Veteran);
        warn(control, lone);
        expect(scatters(lone)).toBe(0);
    });

    test('AC-6: an elite techno that only reserved the warned cell does not open it', () => {
        // ScatterContent walks the objects in the cell; TileOccupation also
        // lists a mover that has only reserved the tile on its path.
        const world = makeWorld(12, 2);
        const rhino = spawnUnit(world, RHINO, 'vehicle', 1, 0, { owner: bot() });
        const gi = spawnUnit(world, GI, 'infantry', 5, 0, { owner: human() });
        const passer = promote(spawnUnit(world, GI, 'infantry', 5, 1, { owner: bot() }), VeteranLevel.Elite);
        world.occupation.occupySingleTile(world.tileAt(5, 0), passer);
        expect(world.occupation.getGroundObjectsOnTile(world.tileAt(5, 0))).toContain(passer);
        drive(world, rhino, 9, 0);
        expect(scatters(gi)).toBe(0);
        expect(gi.isDestroyed).toBe(true);

        // Control: the same elite standing in the cell opens it.
        const inCell = makeWorld(12, 2);
        const rhino2 = spawnUnit(inCell, RHINO, 'vehicle', 1, 0, { owner: bot() });
        const gi2 = spawnUnit(inCell, GI, 'infantry', 5, 0, { owner: human() });
        promote(spawnUnit(inCell, GI, 'infantry', 5, 0, { owner: bot() }), VeteranLevel.Elite);
        drive(inCell, rhino2, 9, 0, 60);
        expect(scatters(gi2)).toBeGreaterThan(0);
    });

    test('AC-7: a computer house at IQ 5 sends its standing rifleman; below [IQ] Scatter it stays', () => {
        const world = makeWorld(8, 3);
        const smart = spawnUnit(world, GI, 'infantry', 3, 1, { owner: bot(5) });
        const dull = spawnUnit(world, GI, 'infantry', 4, 1, { owner: bot(1) });
        warn(world, smart);
        warn(world, dull);
        expect(kinds(smart)).toEqual([ScatterTask]);
        expect(scatters(dull)).toBe(0);

        // The threshold is the rules' [IQ] Scatter, not a constant.
        const strict = makeWorld(8, 3);
        strict.game.rules.iq.scatter = 6;
        const capped = spawnUnit(strict, GI, 'infantry', 3, 1, { owner: bot(5) });
        warn(strict, capped);
        expect(scatters(capped)).toBe(0);
    });

    test('AC-8: PlayerScatter=yes sends a standing rifleman of a human house', () => {
        const world = makeWorld(8, 3);
        world.game.rules.combatDamage.playerScatter = true;
        const victim = spawnUnit(world, GI, 'infantry', 3, 1, { owner: human() });
        warn(world, victim);
        expect(kinds(victim)).toEqual([ScatterTask]);
    });

    test('AC-9: past the filter, InfantryClass::Scatter still decides', () => {
        // A walking veteran SEAL passes the filter on SCATTER, but the moving
        // branch of 0x51D0D0 needs Fraidycat=yes, which [GHOST] does not state.
        const world = makeWorld(8, 3);
        const seal = promote(spawnUnit(world, NAVY_SEAL, 'infantry', 3, 1, { owner: human() }), VeteranLevel.Veteran);
        seal.unitOrderTrait.addTask(running(new MoveTask(world.game, world.tileAt(3, 2), false)));
        seal.moveTrait.moveState = MoveState.Moving;
        warn(world, seal);
        expect(kinds(seal)).toEqual([MoveTask]);

        // A deployed Guardian GI of a human house passes the filter on an elite
        // neighbour, and 0x51D0D0 keeps it in its deployed sequence.
        const deployedWorld = makeWorld(8, 3);
        const ggi = spawnUnit(deployedWorld, GUARDIAN_GI, 'infantry', 3, 1, { owner: human(), stance: StanceType.Deployed });
        promote(spawnUnit(deployedWorld, GI, 'infantry', 3, 1, { owner: human() }), VeteranLevel.Elite);
        warn(deployedWorld, ggi);
        expect(scatters(ggi)).toBe(0);

        // A walking Fraidycat of a human house passes the filter on an elite
        // neighbour; without SCATTER and with PlayerScatter=no, the moving
        // branch of 0x51D0D0 keeps it walking.
        const civWorld = makeWorld(8, 3);
        const civilian = spawnUnit(civWorld, CIVILIAN, 'infantry', 3, 1, { owner: human() });
        civilian.unitOrderTrait.addTask(running(new MoveTask(civWorld.game, civWorld.tileAt(3, 2), false)));
        civilian.moveTrait.moveState = MoveState.Moving;
        promote(spawnUnit(civWorld, GI, 'infantry', 3, 1, { owner: human() }), VeteranLevel.Elite);
        expect(CIVILIAN.fraidycat).toBe(true);
        warn(civWorld, civilian);
        expect(kinds(civilian)).toEqual([MoveTask]);
    });
});

// Task yr-crush-retail-gaps, zone Z1 (AC-12, AC-13).
// DriveLocomotionClass_ProcessCollision_0x4B0F20.c:522-528: entering a cell
// whose CellClass::GetUnit(0) (0x47EBA0) is set, a MovementZone=CrusherAll
// (+0x5B4 == 12) mover with TiltsWhenCrushes (+0xD2B) writes +0x334 = -0.05.
describe('the CrusherAll vehicle-approach tilt (yr-crush-retail-gaps AC-12, AC-13)', () => {
    /** Drives `crusher` over an enemy Rhino; returns the rocking writes made before the crush. */
    function overARhino(crusherRules: any) {
        const world = makeWorld(12, 1);
        const crusher = spawnUnit(world, crusherRules, 'vehicle', 1, 0, { owner: 'me' });
        const rhino = spawnUnit(world, RHINO, 'vehicle', 5, 0);
        let writesBeforeCrush: any[] | undefined;
        let flagBeforeCrush: boolean | undefined;
        const destroyObject = world.game.destroyObject.bind(world.game);
        world.game.destroyObject = (obj: any, killer: any) => {
            if (obj === rhino) {
                writesBeforeCrush = [...crusher.rockingWrites];
                flagBeforeCrush = !!crusher.crushFlag;
            }
            destroyObject(obj, killer);
        };
        drive(world, crusher, 9, 0);
        expect(rhino.isDestroyed).toBe(true);
        // yr-crush-slowdown AC-1, AC-4, AC-5: only CrusherAll raises the flag, with or without the tilt.
        const crushesAll = crusherRules.movementZone === MovementZone.CrusherAll;
        expect([flagBeforeCrush, !!crusher.crushFlag]).toEqual([crushesAll, crushesAll]);
        return writesBeforeCrush!;
    }

    test('AC-12: a CrusherAll, TiltsWhenCrushes Battle Fortress tilts nose-up -0.05 before it crushes a Rhino', () => {
        expect(BATTLE_FORTRESS.movementZone).toBe(MovementZone.CrusherAll);
        expect(BATTLE_FORTRESS.tiltsWhenCrushes).toBe(true);
        const writes = overARhino(BATTLE_FORTRESS);
        expect(writes.length).toBeGreaterThan(0);
        // -0.05 forwards is a facing-180 rock of speed 0.05 (writeForwardsTilt).
        for (const write of writes) {
            expect(write).toEqual({ facing: 180, speed: 0.05 });
        }

        const stiffIni = new IniFile(RULES_INI.replace('[BFRT]\n', '[BFRT]\nTiltsWhenCrushes=no\n'));
        const stiff = new TechnoRules(ObjectType.Vehicle, stiffIni.getSection('BFRT') as any, 0, {});
        expect(stiff.tiltsWhenCrushes).toBe(false);
        expect(overARhino(stiff)).toEqual([]);
    });

    test('AC-13: an OmniCrusher that is not CrusherAll crushes the Rhino with no approach tilt', () => {
        const destroyerIni = new IniFile(RULES_INI.replace('MovementZone=CrusherAll', 'MovementZone=Destroyer'));
        const destroyer = new TechnoRules(ObjectType.Vehicle, destroyerIni.getSection('BFRT') as any, 0, {});
        expect(destroyer.movementZone).toBe(MovementZone.Destroyer);
        expect(destroyer.omniCrusher).toBe(true);
        expect(destroyer.tiltsWhenCrushes).toBe(true);
        expect(overARhino(destroyer)).toEqual([]);
    });

    test('AC-13: a Battle Fortress trailing a moving vehicle it cannot crush does not tilt', () => {
        // Retail reaches GetUnit(0) (ProcessCollision.c:522-528) only on
        // entering a cell to crush its occupant: UnitClass::IsCellOccupied
        // (0x73F0A0) keeps a techno the crusher cannot crush as a blocker. Here
        // the convoy rule of the obstacle pass (a leader moving the same way at
        // the same speed or faster) lets the Battle Fortress plan into the
        // leader's tile; the leader is never ticked, so it stays in that tile.
        const leaders = [
            { rules: RHINO, owner: 'me' }, // friendly: IsCrushable's alliance test
            { rules: BATTLE_FORTRESS, owner: 'enemy' }, // OmniCrushResistant=yes
        ];
        for (const { rules, owner } of leaders) {
            const world = makeWorld(12, 1);
            const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 1, 0, { owner: 'me' });
            const leader = spawnUnit(world, rules, 'vehicle', 4, 0, { owner });
            expect(isCrushableBy(leader, bfrt, world.game)).toBe(false);
            leader.moveTrait.moveState = MoveState.Moving;
            leader.moveTrait.velocity.set(SPEED_LEPTONS * 4, 0, 0);
            leader.moveTrait.currentWaypoint = { tile: world.tileAt(10, 0), onBridge: undefined };
            const { visited } = drive(world, bfrt, 10, 0, 40);
            // The fortress planned into the leader's tile, so the tilt filter
            // was reached (not a wait behind the leader).
            expect(visited).toContain('4_0');
            expect(leader.isDestroyed).toBe(false);
            expect(bfrt.rockingWrites).toEqual([]);
        }
    });
});

describe('a crush death skips the damage path (AC-11, AC-12)', () => {
    function deathWeaponTrait() {
        const trait: any = Object.create(ArmedTrait.prototype);
        trait.fired = 0;
        trait.deathWeapon = { fire: () => { trait.fired++; } };
        return trait;
    }
    const weaponKill = (obj: any) => ({
        player: obj.owner, obj,
        weapon: { warhead: { rules: { temporal: false } }, rules: { suicide: false } },
    });

    test('AC-11: a crushed Crazy Ivan and a crushed Demolition Truck do not fire their death weapon', () => {
        expect(CRAZY_IVAN.crushable).toBe(true);
        expect(DEMO_TRUCK.crushable).toBe(false);
        const world = makeWorld(14, 1);
        const rhino = spawnUnit(world, RHINO, 'vehicle', 1, 0, { owner: 'me' });
        const ivanBomb = deathWeaponTrait();
        const ivan = spawnUnit(world, CRAZY_IVAN, 'infantry', 4, 0, { traits: [ivanBomb] });
        drive(world, rhino, 6, 0);
        expect(ivan.isDestroyed).toBe(true);
        expect(ivanBomb.fired).toBe(0);

        const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 7, 0, { owner: 'me' });
        const demobomb = deathWeaponTrait();
        const truck = spawnUnit(world, DEMO_TRUCK, 'vehicle', 10, 0, { traits: [demobomb] });
        drive(world, bfrt, 12, 0);
        expect(truck.isDestroyed).toBe(true);
        expect(demobomb.fired).toBe(0);

        // The same trait still fires on a weapon kill: the gate is the crush, not the trait.
        const control = deathWeaponTrait();
        const shot = spawnUnit(makeWorld(2, 1), DEMO_TRUCK, 'vehicle', 0, 0, { traits: [control] });
        control[NotifyDestroy.onDestroy](shot, world.game, weaponKill(rhino));
        expect(control.fired).toBe(1);
    });

    test('AC-12: a crushed crewed truck spawns no crew and no debris', () => {
        expect(TRUCK.crewed).toBe(true);
        const spawnSurvivors = spyOn(CrewedTrait.prototype as any, 'spawnSurvivors').mockImplementation(() => {});
        const handleDestroy = spyOn(SpawnDebrisTrait.prototype as any, 'handleDestroy').mockImplementation(() => {});
        try {
            const world = makeWorld(12, 1);
            const bfrt = spawnUnit(world, BATTLE_FORTRESS, 'vehicle', 1, 0, { owner: 'me' });
            const truck = spawnUnit(world, TRUCK, 'vehicle', 5, 0, { traits: [new CrewedTrait(), new SpawnDebrisTrait()] });
            drive(world, bfrt, 9, 0);
            expect(truck.isDestroyed).toBe(true);
            expect(spawnSurvivors).not.toHaveBeenCalled();
            expect(handleDestroy).not.toHaveBeenCalled();

            // Control: a weapon kill of the same truck does both.
            const other = makeWorld(2, 1);
            const shot = spawnUnit(other, TRUCK, 'vehicle', 0, 0, { traits: [new CrewedTrait(), new SpawnDebrisTrait()] });
            other.game.destroyObject(shot, weaponKill(bfrt));
            expect(spawnSurvivors).toHaveBeenCalledTimes(1);
            expect(handleDestroy).toHaveBeenCalledTimes(1);
        }
        finally {
            spawnSurvivors.mockRestore();
            handleDestroy.mockRestore();
        }
    });
});

describe('the deployed-uncrushable flag follows the sequences (AC-14, AC-15)', () => {
    function guardianGi() {
        const ggi: any = {
            rules: GUARDIAN_GI,
            owner: 'enemy',
            stance: StanceType.None,
            art: { fireUp: 0, sequences: GGI_SEQUENCES },
            isInfantry: () => true,
            isVehicle: () => false,
            isTechno: () => true,
            isBuilding: () => false,
            invulnerableTrait: { isActive: () => false },
        };
        ggi.deployerTrait = new DeployerTrait(ggi);
        return ggi;
    }
    const rhino = { rules: RHINO, owner: 'me' };
    const game = { areFriendly: (a: any, b: any) => a.owner === b.owner };
    const tick = (ggi: any) => ggi.deployerTrait[NotifyTick.onTick](ggi, {} as any);

    test('AC-14: crushable for the whole Deploy sequence (15 frames), uncrushable once it ends', () => {
        expect(GGI_SEQUENCES.get(GGI_SEQUENCES.keys().next().value!)).toBeDefined();
        const ggi = guardianGi();
        ggi.deployerTrait.setDeployed(true);
        expect(ggi.stance).toBe(StanceType.Deployed);
        for (let frame = 1; frame < 15; frame++) {
            expect(isCrushableBy(ggi, rhino, game)).toBe(true);
            tick(ggi);
        }
        expect(isCrushableBy(ggi, rhino, game)).toBe(true);
        tick(ggi);
        expect(isCrushableBy(ggi, rhino, game)).toBe(false);
    });

    test('AC-15: still uncrushable for the whole Undeploy sequence (2 frames), crushable once it ends', () => {
        const ggi = guardianGi();
        ggi.deployerTrait.setDeployed(true);
        for (let i = 0; i < 15; i++) tick(ggi);
        expect(isCrushableBy(ggi, rhino, game)).toBe(false);
        ggi.deployerTrait.setDeployed(false);
        expect(ggi.stance).toBe(StanceType.None);
        expect(isCrushableBy(ggi, rhino, game)).toBe(false);
        tick(ggi);
        expect(isCrushableBy(ggi, rhino, game)).toBe(false);
        tick(ggi);
        expect(isCrushableBy(ggi, rhino, game)).toBe(true);
    });

    test('AC-14: a DeployedCrushable=yes infantry never raises the flag', () => {
        const gi: any = { ...guardianGi(), rules: GI };
        gi.deployerTrait = new DeployerTrait(gi);
        gi.deployerTrait.setDeployed(true);
        for (let i = 0; i < 20; i++) tick(gi);
        expect(gi.deployerTrait.isDeployedUncrushable()).toBe(false);
        expect(isCrushableBy(gi, rhino, game)).toBe(true);
    });
});
