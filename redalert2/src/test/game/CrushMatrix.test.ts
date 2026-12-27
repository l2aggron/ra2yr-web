import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { OverlayRules } from '@/game/rules/OverlayRules';
import { MovementZone } from '@/game/type/MovementZone';
import { SpeedType } from '@/game/type/SpeedType';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { DeathType } from '@/game/gameobject/common/DeathType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectArt } from '@/game/art/ObjectArt';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ConstructionWorker } from '@/game/ConstructionWorker';
import { Terrain } from '@/game/map/Terrain';
import { Vehicle } from '@/game/gameobject/Vehicle';
import { DriveLocomotor } from '@/game/gameobject/locomotor/DriveLocomotor';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { EventType } from '@/game/event/EventType';
import { CRUSH_RANGE_LEPTONS_SQ, WALL_CRUSH_TILT_SPEED, crushKiller, tiltOnCrushApproach, tiltOnWallApproach, isCrushKill, tileCenterLeptons } from '@/game/gameobject/unit/crush';
import { Coords } from '@/game/Coords';
import { Vector2 } from '@/game/math/Vector2';
import { Game } from '@/game/Game';
import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';

// Task yr-crush-matrix-omnicrusher / hypothesis-crush-matrix: retail's crush is
// ObjectClass::IsCrushable (gamemd.exe 0x5F6CD0), two branches sharing an
// alliance and an iron-curtain test - OmniCrusher ignores Crushable and the
// deployed flag but never reaches a building and is vetoed by
// OmniCrushResistant - driven by UnitClass::TryCrushCell (0x7416A0), which
// gates on Crusher=, skips a victim 128 leptons away and destroys the rest
// outright, with no damage and no warhead. Walls are cell overlays on a
// separate path keyed off MovementZone (CellClass::IsClearToMove 0x4834A0).

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini. */
const RULES_INI = `
[BFRT]
Name=Battle Fortress
Accelerates=false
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

[AMCV]
Name=Allied Construction Vehicle
Strength=1000
Armor=heavy
Speed=4
Crusher=yes
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Normal
OmniCrushResistant=yes; so Crusher can crush Crushable, OmniCrusher trumps Crushable=no, and then OmniCrushResistant trumps OmniCrusher

[SMIN]
Name=Slave Miner
Strength=2000
Armor=medium
Speed=3
Crusher=yes
CrushSound=TankCrush
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1} ;drive locomotor
MovementZone=Crusher
OmniCrushResistant=yes; so Crusher can crush Crushable, OmniCrusher trumps Crushable=no, and then OmniCrushResistant trumps OmniCrusher

[SMCV]
Name=Soviet Construction Vehicle
Strength=1000
Armor=heavy
Speed=4
Crusher=yes
CrushSound=TankCrush
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Normal
OmniCrushResistant=yes; so Crusher can crush Crushable, OmniCrusher trumps Crushable=no, and then OmniCrushResistant trumps OmniCrusher

[PCV]
Name=Yuri Construction Vehicle
Strength=1000
Armor=heavy
Speed=4
Crusher=yes
CrushSound=TankCrush
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Normal
OmniCrushResistant=yes; so Crusher can crush Crushable, OmniCrusher trumps Crushable=no, and then OmniCrushResistant trumps OmniCrusher

[DNOA]
Name=Animal T-Rex
Strength=300 ;200
Armor=Plate
Speed=8
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=Infantry
Crushable=no
OmniCrushResistant=yes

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

[GAPOWR]
Name=Allied Power Plant
Strength=750
Armor=wood

[GAWALL]
GuardRange=3
Wall=yes
Crushable=no

[GASAND]
Name=Sandbags
Strength=100
Armor=wood
CrushSound=WallCrushSandbag
Crushable=yes
Wall=yes

[CAKRMW]
Name=Kremlen Walls
Strength=300
Armor=wood
CrushSound=WallCrushKremlin
Crushable=no
Wall=yes
`;

const ini = new IniFile(RULES_INI);
const technoRules = (name: string, type: ObjectType) =>
    new TechnoRules(type, ini.getSection(name) as any, 0, {});
const overlayRules = (name: string) =>
    new OverlayRules(ObjectType.Overlay, ini.getSection(name) as any, 0, {});

const RHINO = technoRules('HTNK', ObjectType.Vehicle);
const BATTLE_FORTRESS = technoRules('BFRT', ObjectType.Vehicle);
const GUARDIAN_GI = technoRules('GGI', ObjectType.Infantry);
const CONSCRIPT = technoRules('E1', ObjectType.Infantry);
const ALLIED_MCV = technoRules('AMCV', ObjectType.Vehicle);
const SLAVE_MINER = technoRules('SMIN', ObjectType.Vehicle);
const SANDBAGS = overlayRules('GASAND');
const KREMLIN_WALL = overlayRules('CAKRMW');

const TILE = { rx: 10, ry: 20, z: 0, landType: 0, id: '10_20' };
const CENTER = tileCenterLeptons(TILE);

let nextId = 1;

interface ActorOptions {
    crushFlag?: boolean;
    owner?: string;
    stance?: StanceType;
    ironCurtained?: boolean;
    offset?: { x: number; y: number };
    /** DeployerTrait's deployed-uncrushable flag (retail TechnoClass+0x2A4). */
    deployedUncrushable?: boolean;
    /** Held or dropped by a Magnetron (MagnetizedTrait active). */
    magnetized?: boolean;
    /** A rock already in flight, in Vehicle.rocking's shape. */
    rocking?: { facing: number; speed: number; angle: number };
}

function actor(rules: any, kind: 'vehicle' | 'infantry' | 'building' | 'overlay', options: ActorOptions = {}) {
    const offset = options.offset ?? { x: 0, y: 0 };
    return {
        id: nextId++,
        crushFlag: options.crushFlag ?? false,
        name: rules.name,
        rules,
        owner: options.owner ?? 'enemy',
        tile: TILE,
        onBridge: false,
        zone: ZoneType.Ground,
        stance: options.stance ?? StanceType.None,
        isDestroyed: false,
        deathType: undefined as DeathType | undefined,
        infDeathType: undefined as any,
        position: { worldPosition: { x: CENTER.x + offset.x, y: 0, z: CENTER.y + offset.y }, tileElevation: 0 },
        invulnerableTrait: { isActive: () => !!options.ironCurtained },
        deployerTrait: { isDeployedUncrushable: () => !!options.deployedUncrushable },
        magnetizedTrait: { isActive: () => !!options.magnetized },
        crusher: !!rules.crusher,
        crateBonuses: { speed: 1 },
        healthTrait: { health: 100 },
        traits: { filter: () => [] },
        rocking: options.rocking ? { ...options.rocking } : undefined as { facing: number; speed: number; angle: number } | undefined,
        /**
         * Vehicle.applyRockingSpeed (Vehicle.ts:225-243) minus the integrator:
         * the same facing keeps the rock and replaces its speed, the opposite
         * facing reverses the speed of a rock that is off level, anything else
         * starts a fresh rock at level.
         */
        applyRockingSpeed(facing: number, speed: number) {
            const live = (this as any).rocking;
            const delta = live ? ((facing - live.facing) % 360 + 360) % 360 : -1;
            if (live && delta === 0) live.speed = speed;
            else if (live && delta === 180 && live.angle !== 0) live.speed = -speed;
            else (this as any).rocking = { facing, speed, angle: 0 };
        },
        isUnit: () => kind === 'vehicle' || kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isInfantry: () => kind === 'infantry',
        isAircraft: () => false,
        isBuilding: () => kind === 'building',
        isOverlay: () => kind === 'overlay',
        isTerrain: () => false,
        isTechno: () => kind !== 'overlay',
        isSmudge: () => false,
        isBridge: () => false,
        isHighBridge: () => false,
        isTiberium: () => false,
        isBridgePlaceholder: () => false,
    };
}

/**
 * Drives the real MoveTrait.handleTileChange - retail's UpdatePosition ->
 * TryCrushCell(warn=0) - over a tile holding `victims`, and reports which of
 * them the crusher destroyed.
 */
function crushPass(crusherRules: any, victims: any[], crusherOptions: ActorOptions = {}) {
    const crusher: any = actor(crusherRules, 'vehicle', { owner: 'me', ...crusherOptions });
    const destroyed: any[] = [];
    const killers: any[] = [];
    const game: any = {
        currentTick: 1,
        map: {
            tileOccupation: {
                unoccupyTileRange: () => {},
                occupyTileRange: () => {},
                getBridgeOnTile: () => undefined,
                getGroundObjectsOnTile: () => victims,
            },
            technosByTile: { updateObject: () => {} },
            getGroundObjectsOnTile: () => victims,
        },
        rules: { getLandRules: () => ({ getSpeedModifier: () => 1 }) },
        events: { dispatch: () => {} },
        traits: { filter: () => [] },
        crateGeneratorTrait: { pickupCrate: () => {} },
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        destroyObject: (obj: any, killer: any) => { obj.isDestroyed = true; destroyed.push(obj); killers.push(killer); },
    };
    const trait = new MoveTrait(crusher, game.map.tileOccupation);
    crusher.moveTrait = trait;
    trait.handleTileChange(TILE, undefined, false, game);
    return { crusher, destroyed, killers };
}

test('AC-1: CrusherAll marks wall and vehicle approaches independently of tilt', () => {
    for (const approach of [tiltOnWallApproach, tiltOnCrushApproach]) {
        for (const tiltsWhenCrushes of [false, true]) {
            const unit = actor({ ...BATTLE_FORTRESS, tiltsWhenCrushes }, 'vehicle');
            approach(unit);
            expect(unit.crushFlag).toBe(true);
            expect(!!unit.rocking).toBe(tiltsWhenCrushes);
        }
    }
});

test('AC-3: crushing a wall clears the flag', () => {
    const pass = crushPass(BATTLE_FORTRESS, [actor(SANDBAGS, 'overlay')], { crushFlag: true });
    expect(pass.destroyed).toHaveLength(1);
    expect(pass.crusher.crushFlag).toBe(false);
});

test('AC-4: crushing a vehicle leaves the approach flag set', () => {
    const unit = actor(BATTLE_FORTRESS, 'vehicle');
    tiltOnCrushApproach(unit);
    const pass = crushPass(BATTLE_FORTRESS, [actor(RHINO, 'vehicle')], { crushFlag: unit.crushFlag });
    expect(pass.destroyed).toHaveLength(1);
    expect(pass.crusher.crushFlag).toBe(true);
});

test('AC-5: an Apocalypse Tank does not set the flag on a wall approach', () => {
    const apoc = new Vehicle('APOC', { crusher: true, movementZone: MovementZone.Destroyer, tiltsWhenCrushes: true } as any, {} as any);
    tiltOnWallApproach(apoc);
    expect(apoc.crushFlag).toBe(false);
    expect(apoc.rocking?.speed).toBe(0.05);
});

test('AC-6: only an accelerating crusher slows to 0.2', () => {
    const fraction = (accelerates: boolean, from = 1) => {
        const drive = new DriveLocomotor({ currentTick: 1 }) as any;
        const rules = { ...BATTLE_FORTRESS, accelerates, speedByte: 1, deaccelerationFactor: 0.01, accelerationFactor: 0.03 };
        drive.speedFraction = from;
        drive.stepSpeedFraction({ rules, crushFlag: true }, undefined, true);
        return drive.speedFraction;
    };
    expect(fraction(BATTLE_FORTRESS.accelerates)).toBe(1);
    // The cap takes effect in one frame from either side, with no acceleration step.
    expect([fraction(true), fraction(true, 0)]).toEqual([0.2, 0.2]);
    // Inside SlowdownDistance too, where the slowdown alone would hold 0.3.
    const drive = new DriveLocomotor({ currentTick: 1 }) as any;
    const near = { rules: { ...BATTLE_FORTRESS, accelerates: true, speedByte: 1, deaccelerationFactor: 1, accelerationFactor: 0.03, slowdownDistance: 500 },
        crushFlag: true, position: { getMapPosition: () => new Vector2() } };
    drive.speedFraction = 1;
    drive.stepSpeedFraction(near, new Vector2(100, 0), false);
    expect(drive.speedFraction).toBe(0.2);
});

const noopSubscribe = { subscribe: () => {} };

function terrainWith(objects: any[]) {
    return new Terrain(
        { forEach: () => {} } as any,
        'temperate' as any,
        { isWithinBounds: () => true, onLocalResize: noopSubscribe } as any,
        {
            onChange: noopSubscribe,
            getObjectsOnTile: () => objects,
            getGroundObjectsOnTile: () => objects,
        } as any,
        { getLandRules: () => ({ getSpeedModifier: () => 1 }) } as any,
    );
}

describe('crush rules parsing (AC-6)', () => {
    test('AC-6: OmniCrusher, OmniCrushResistant and DeployedCrushable parse with retail defaults', () => {
        expect(BATTLE_FORTRESS.crusher).toBe(true);
        expect(BATTLE_FORTRESS.omniCrusher).toBe(true);
        expect(BATTLE_FORTRESS.movementZone).toBe(MovementZone.CrusherAll);
        // The Battle Fortress is OmniCrushResistant itself: no other one crushes it.
        expect(BATTLE_FORTRESS.omniCrushResistant).toBe(true);
        // Rhino: an ordinary crusher, neither key set.
        expect(RHINO.crusher).toBe(true);
        expect(RHINO.omniCrusher).toBe(false);
        expect(RHINO.omniCrushResistant).toBe(false);
        expect(RHINO.movementZone).toBe(MovementZone.Destroyer);
        // Guardian GI: crushable standing, uncrushable deployed.
        expect(GUARDIAN_GI.crushable).toBe(true);
        expect(GUARDIAN_GI.deployedCrushable).toBe(false);
        expect(GUARDIAN_GI.crushSound).toBe('InfantrySquish');
        // Infantry default to Crushable=yes and DeployedCrushable=yes.
        expect(CONSCRIPT.crushable).toBe(true);
        expect(CONSCRIPT.deployedCrushable).toBe(true);
        // A vehicle defaults to Crushable=no.
        expect(RHINO.crushable).toBe(false);
        // TiltsWhenCrushes defaults to yes; no stock type turns it off.
        expect(RHINO.tiltsWhenCrushes).toBe(true);
        expect(BATTLE_FORTRESS.tiltsWhenCrushes).toBe(true);
    });

    test('AC-6: the six OmniCrushResistant=yes stock types, and nobody else', () => {
        const resistant = ['BFRT', 'AMCV', 'SMCV', 'PCV', 'SMIN'].map((n) => technoRules(n, ObjectType.Vehicle));
        resistant.push(technoRules('DNOA', ObjectType.Infantry));
        for (const rules of resistant) {
            expect(rules.omniCrushResistant).toBe(true);
        }
        expect(RHINO.omniCrushResistant).toBe(false);
        expect(GUARDIAN_GI.omniCrushResistant).toBe(false);
        // The T-Rex is Crushable=no on top of it, so nothing at all runs it over.
        expect(technoRules('DNOA', ObjectType.Infantry).crushable).toBe(false);
    });

    test('AC-6/AC-7: the wall overlays keep Wall and Crushable apart', () => {
        expect(SANDBAGS.wall).toBe(true);
        expect(SANDBAGS.crushable).toBe(true);
        expect(KREMLIN_WALL.wall).toBe(true);
        expect(KREMLIN_WALL.crushable).toBe(false);
    });
});

describe('an ordinary Crusher=yes tank', () => {
    test('AC-3: crushes enemy infantry, but not a vehicle and not a deployed Guardian GI', () => {
        const conscript = actor(CONSCRIPT, 'infantry');
        const tank = actor(RHINO, 'vehicle');
        const standingGgi = actor(GUARDIAN_GI, 'infantry');
        const deployedGgi = actor(GUARDIAN_GI, 'infantry', { stance: StanceType.Deployed, deployedUncrushable: true });
        const { destroyed } = crushPass(RHINO, [conscript, tank, standingGgi, deployedGgi]);
        expect(destroyed).toEqual([conscript, standingGgi]);
        expect(conscript.deathType).toBe(DeathType.Crush);
        expect(tank.isDestroyed).toBe(false);
        expect(deployedGgi.isDestroyed).toBe(false);
    });

    test('AC-3: an allied or own-house victim is never crushed', () => {
        const mine = actor(CONSCRIPT, 'infantry', { owner: 'me' });
        const theirs = actor(CONSCRIPT, 'infantry', { owner: 'enemy' });
        const { destroyed } = crushPass(RHINO, [mine, theirs]);
        expect(destroyed).toEqual([theirs]);
    });

    test('AC-16: a falling victim is skipped - a paradropping one and one a Magnetron dropped', () => {
        // UnitClass_TryCrushCell_0x7416A0.c:55 skips IsFallingDown (+0x8D).
        const paradropping = actor(CONSCRIPT, 'infantry', { stance: StanceType.Paradrop });
        const dropped = actor(CONSCRIPT, 'infantry', { magnetized: true });
        const droppedTank = actor(RHINO, 'vehicle', { magnetized: true });
        const standing = actor(CONSCRIPT, 'infantry');
        expect(crushPass(RHINO, [paradropping, dropped, standing]).destroyed).toEqual([standing]);
        expect(crushPass(BATTLE_FORTRESS, [droppedTank]).destroyed).toEqual([]);
    });

    test('AC-5: an iron-curtained victim is not crushed, by either branch', () => {
        const curtained = actor(CONSCRIPT, 'infantry', { ironCurtained: true });
        expect(crushPass(RHINO, [curtained]).destroyed).toEqual([]);
        expect(crushPass(BATTLE_FORTRESS, [curtained]).destroyed).toEqual([]);
    });
});

describe('the Battle Fortress (OmniCrusher=yes)', () => {
    test('AC-1: crushes an enemy vehicle that is Crushable=no', () => {
        const rhino = actor(RHINO, 'vehicle');
        const { destroyed } = crushPass(BATTLE_FORTRESS, [rhino]);
        expect(destroyed).toEqual([rhino]);
        expect(rhino.deathType).toBe(DeathType.Crush);
    });

    test('AC-2: an OmniCrushResistant=yes vehicle survives it', () => {
        const mcv = actor(ALLIED_MCV, 'vehicle');
        const miner = actor(SLAVE_MINER, 'vehicle');
        expect(crushPass(BATTLE_FORTRESS, [mcv, miner]).destroyed).toEqual([]);
    });

    test('AC-4: a deployed DeployedCrushable=no infantry is crushed anyway', () => {
        const deployedGgi = actor(GUARDIAN_GI, 'infantry', { stance: StanceType.Deployed, deployedUncrushable: true });
        expect(crushPass(BATTLE_FORTRESS, [deployedGgi]).destroyed).toEqual([deployedGgi]);
    });

    test('AC-1: it never crushes a building', () => {
        // A power plant is Crushable=no, so only the OmniCrusher branch could
        // reach it, and that branch refuses a building outright.
        const building = actor(technoRules('GAPOWR', ObjectType.Building), 'building');
        expect(building.rules.crushable).toBe(false);
        expect(crushPass(BATTLE_FORTRESS, [building]).destroyed).toEqual([]);
    });
});

describe('the 128-lepton gate (AC-1)', () => {
    test('a victim on the tile but beyond half a cell from its centre survives this pass', () => {
        // The five infantry sub-cells sit 0 or 64 leptons off each axis from the
        // centre - 90 leptons away - so every one of them is inside the gate.
        const subCell = Coords.LEPTONS_PER_TILE / 4;
        const nearCorner = actor(CONSCRIPT, 'infantry', { offset: { x: subCell, y: subCell } });
        const leaving = actor(CONSCRIPT, 'infantry', { offset: { x: 120, y: 120 } });
        const { destroyed } = crushPass(RHINO, [nearCorner, leaving]);
        expect(destroyed).toEqual([nearCorner]);
        expect(leaving.isDestroyed).toBe(false);
        // The gate itself is retail's DistSq2D < 0x4000.
        expect(CRUSH_RANGE_LEPTONS_SQ).toBe(0x4000);
        expect(2 * subCell * subCell).toBeLessThan(CRUSH_RANGE_LEPTONS_SQ);
        expect(2 * 120 * 120).toBeGreaterThan(CRUSH_RANGE_LEPTONS_SQ);
    });

    test('the gate does not apply to a wall overlay, which is cell data', () => {
        const wall = actor(SANDBAGS, 'overlay', { offset: { x: 120, y: 120 } });
        expect(crushPass(RHINO, [wall]).destroyed).toEqual([wall]);
    });
});

describe('built walls', () => {
    const task = Object.assign(Object.create(MoveTask.prototype), { game: { isAlliedWithObject: (a: any, b: any) => a.owner === b.owner } });
    function section(name = 'GAWALL', owner = 'me') {
        const rules = technoRules(name, ObjectType.Building);
        const art = new IniFile('[' + name + ']\nFoundation=1x1\nToOverlay=CAKRMW\n');
        return {
            ...actor(rules, 'building', { owner, ironCurtained: true, offset: { x: 120, y: 120 } }),
            buildStatus: BuildStatus.BuildUp,
            art: new ObjectArt(ObjectType.Building, rules as any, art.getSection(name) as any),
        };
    }

    test('AC-1: the graph admits a Fortress during build-up', () => {
        const terrain: any = terrainWith([section()]);
        expect(terrain.getPassableSpeed(TILE, SpeedType.Track, false, false, [], false, true)).toBe(1);
    });

    test('AC-1: the next waypoint permits driving over a built wall', () => {
        expect(task.canDriveOver(actor(BATTLE_FORTRESS, 'vehicle', { owner: 'me' }), section('GAWALL', 'enemy'))).toBe(true);
    });

    test('AC-8: a friendly wall is closed to a Fortress, a friendly Crushable=yes one is not', () => {
        const fortress = actor(BATTLE_FORTRESS, 'vehicle', { owner: 'me' });
        expect(task.canDriveOver(fortress, section())).toBe(false);
        expect(task.canDriveOver(fortress, section('GASAND'))).toBe(true);
    });

    test('AC-2: a Rhino must go around concrete', () => {
        const wall = section();
        const terrain: any = terrainWith([wall]);
        const tank = actor(RHINO, 'vehicle');
        expect(terrain.getPassableSpeed(TILE, SpeedType.Track, false, false, [], false, false)).toBe(0);
        expect(terrain.findObstacles({ tile: TILE }, tank)).toEqual([{ obj: wall, static: true }]);
        expect(task.canDriveOver(tank, wall)).toBe(false);
        expect(crushPass(RHINO, [wall]).destroyed).toHaveLength(0);
    });

    test('AC-3: an allied protected section beyond the range gate falls on entry', () => {
        const wall = section();
        expect(crushPass(BATTLE_FORTRESS, [wall]).destroyed).toHaveLength(1);
    });

    test('AC-3: a Rhino can cross and crush built GASAND', () => {
        const wall = section('GASAND');
        const terrain: any = terrainWith([wall]);
        expect(terrain.findObstacles({ tile: TILE }, actor(RHINO, 'vehicle'))[0]?.static).toBe(false);
        expect(crushPass(RHINO, [wall]).destroyed[0]).toBe(wall);
    });

    test('AC-3: a freshly filled section falls on entry', () => {
        const end = section();
        const row = [-1, 0, 1].map(dx => ({ ...TILE, rx: TILE.rx + dx, rampType: 0 }));
        const objects = (tile: typeof row[number]) => tile === row[2] ? [end] : [];
        const worker = Object.assign(Object.create(ConstructionWorker.prototype), {
            player: end.owner,
            rules: { getBuilding: () => end.rules, getLandRules: () => ({ buildable: true }) },
            map: {
                tiles: { getByMapCoords: (x: number, y: number) => row.find(t => t.rx === x && t.ry === y) },
                isWithinBounds: () => true, getObjectsOnTile: objects, getGroundObjectsOnTile: objects,
            },
            game: {
                mapShroudTrait: { getPlayerShroud: () => undefined },
                createObject: () => section(), changeObjectOwner: () => {},
                spawnObject: (wall: typeof end, tile: typeof TILE) => { wall.tile = tile; },
            },
        });
        const [, middle] = worker.placeAt('GAWALL', row[0], true, 0);
        expect(middle.tile).toBe(row[1]);
        expect(middle.buildStatus).toBe(BuildStatus.BuildUp);
        const terrain: any = terrainWith([middle]);
        const obstacles = terrain.findObstacles({ tile: row[1] }, actor(BATTLE_FORTRESS, 'vehicle'));
        expect(obstacles.map((o: any) => o.static)).toEqual([false]);
        expect(crushPass(BATTLE_FORTRESS, [middle]).destroyed).toHaveLength(1);
    });

    test('AC-4: entry offsets the approach tilt and clears the flag', () => {
        const { crusher } = crushPass(BATTLE_FORTRESS, [section()], {
            rocking: { facing: 180, speed: 0.05, angle: 0.1 }, crushFlag: true,
        });
        expect(crusher.rocking.speed).toBeCloseTo(0.03, 10);
        expect(crusher.crushFlag).toBe(false);
    });

    test('AC-5: a killerless crush plays the ToOverlay sound', () => {
        const played: string[] = [];
        const game = { rules: { getOverlay: overlayRules } };
        const handler: any = new SoundHandler(game as any, { playEffect: (s: string) => played.push(s) } as any,
            undefined as any, undefined as any, undefined as any, undefined as any, undefined as any, undefined as any);
        handler.handleObjectDestroySound({ target: { ...section(), deathType: DeathType.Crush } });
        expect(played).toEqual(['WallCrushKremlin']);
    });

    test('AC-6: an enemy wall dies without a killer', () => {
        const wall = section('GAWALL', 'enemy');
        const { killers } = crushPass(BATTLE_FORTRESS, [wall]);
        expect(killers).toHaveLength(1);
        expect(killers[0]).toBeUndefined();
        expect(wall.deathType).toBe(DeathType.Crush);
    });
});

test('all04dmd built GAWALL AC-5/6: stock overlay name, no crush credit, no loss (Insignificant)', async () => {
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } = await import('@/test/support/headlessGame');
    const name = 'all04dmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(locateGameRes().dir!), name);
    const site = mapFile.structures.find(b => b.owner === 'YuriCountry' && b.name === 'YAWEAP')!;
    site.name = 'GAPOWR'; // Leave the east side of the factory footprint clear.
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'built-wall', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    const player = game.getPlayerByName(mapFile.basic.player);
    const enemy = game.getPlayerByName('YuriCountry');
    const tile = (dy: number) => game.map.tiles.getByMapCoords(site.rx + 3, site.ry + dy)!;
    const fortress: any = game.createUnitForPlayer(game.rules.getObject('BFRT', ObjectType.Vehicle), player);
    game.spawnObject(fortress, tile(0));
    const place = (dy: number) => {
        const wall: any = game.createObject(ObjectType.Building, 'GAWALL');
        game.changeObjectOwner(wall, enemy);
        game.spawnObject(wall, tile(dy));
        return wall;
    };
    const losses = () => enemy.getUnitsLost(ObjectType.Building);
    const wall = place(1);
    expect(wall.art.toOverlay).toBe('GAWALL');

    const credit = () => [player.score, player.getUnitsKilled(), fortress.veteranLevel, fortress.veteranTrait?.xp];
    const oldCredit = credit();
    const oldLoss = losses();
    fortress.position.tile = tile(1);
    fortress.moveTrait.handleTileChange(tile(0), undefined, false, game);
    expect(wall.isDestroyed).toBe(true);
    expect(wall.deathType).toBe(DeathType.Crush);
    expect(losses()).toBe(oldLoss);
    expect(credit()).toEqual(oldCredit);
}, 120000);

describe('walls (AC-7)', () => {
    test('AC-7: a CrusherAll mover flattens a Wall=yes Crushable=no overlay; an ordinary crusher does not', () => {
        const kremlin = actor(KREMLIN_WALL, 'overlay');
        expect(crushPass(BATTLE_FORTRESS, [kremlin]).destroyed).toEqual([kremlin]);
        expect(crushPass(RHINO, [actor(KREMLIN_WALL, 'overlay')]).destroyed).toEqual([]);
        // Both flatten a Crushable=yes wall.
        expect(crushPass(RHINO, [actor(SANDBAGS, 'overlay')]).destroyed).toHaveLength(1);
    });

    test('AC-7: the wall tile is passable to a CrusherAll mover and blocked for a Rhino', () => {
        const kremlin = actor(KREMLIN_WALL, 'overlay');
        const terrain: any = terrainWith([kremlin]);
        const bfrt = actor(BATTLE_FORTRESS, 'vehicle', { owner: 'me' });
        const rhino = actor(RHINO, 'vehicle', { owner: 'me' });
        // isBlockerObject is what the passability graph asks; the graph key
        // carries the CrusherAll bit, so the two movers get different answers.
        expect(terrain.isBlockerObject(kremlin, TILE, false, SpeedType.Track, false, true)).toBe(false);
        expect(terrain.isBlockerObject(kremlin, TILE, false, SpeedType.Track, false, false)).toBe(true);
        expect(terrain.getPassableSpeed(TILE, SpeedType.Track, false, false, [], false, true)).toBe(1);
        expect(terrain.getPassableSpeed(TILE, SpeedType.Track, false, false, [], false, false)).toBe(0);
        // findObstacles reads the mover's own MovementZone.
        expect(terrain.findObstacles({ tile: TILE }, bfrt)).toEqual([{ obj: kremlin, static: false }]);
        expect(terrain.findObstacles({ tile: TILE }, rhino)).toEqual([{ obj: kremlin, static: true }]);
    });

    test('AC-7: a Crushable=yes wall stays passable to every tracked crusher', () => {
        const sandbags = actor(SANDBAGS, 'overlay');
        const terrain: any = terrainWith([sandbags]);
        expect(terrain.isBlockerObject(sandbags, TILE, false, SpeedType.Track, false, false)).toBe(false);
        expect(terrain.isBlockerObject(sandbags, TILE, false, SpeedType.Foot, true, false)).toBe(true);
    });

    test('AC-18: the wall crush adds 0.02 to the forwards tilt and reads no TiltsWhenCrushes', () => {
        // UnitClass_FUN739ec0_0x739EC0.c:505 - `in_ECX[0xcd] += 0.02`, +0x334
        // RockingForwardsPerFrame, with no read of +0xD2B on that path.
        expect(WALL_CRUSH_TILT_SPEED).toBe(0.02);
        const tilting = crushPass(RHINO, [actor(SANDBAGS, 'overlay')]);
        expect(tilting.crusher.rocking).toEqual({ facing: 0, speed: 0.02, angle: 0 });
        const stiffIni = new IniFile('[HTNK]\nCrusher=yes\nMovementZone=Destroyer\nTiltsWhenCrushes=no\n');
        const stiff = new TechnoRules(ObjectType.Vehicle, stiffIni.getSection('HTNK') as any, 0, {});
        expect(stiff.tiltsWhenCrushes).toBe(false);
        expect(crushPass(stiff, [actor(SANDBAGS, 'overlay')]).crusher.rocking).toEqual({ facing: 0, speed: 0.02, angle: 0 });
        // `+=`: the nose-up rock of the approach (-0.05, a facing-180 rock here)
        // is kept and offset, not restarted.
        const climbing = crushPass(RHINO, [actor(SANDBAGS, 'overlay')], { rocking: { facing: 180, speed: 0.05, angle: 0.1 } });
        expect(climbing.crusher.rocking.facing).toBe(180);
        expect(climbing.crusher.rocking.speed).toBeCloseTo(0.03, 10);
        // A crushed techno rocks nothing on this path.
        expect(crushPass(RHINO, [actor(CONSCRIPT, 'infantry')]).crusher.rocking).toBeUndefined();
    });

    test('AC-18: the nose-up write on a rear-up rock restarts the rock about the nose pivot', () => {
        // A facing-0 rock lifts the rear; -0.05 (nose up,
        // DriveLocomotionClass_ProcessCollision_0x4B0F20.c:514-519) written as a
        // negative speed on that pivot would swing the rear back to level, where
        // Vehicle.tickRocking ends the rock, and the nose would never rise.
        const rearUp = actor(RHINO, 'vehicle', { rocking: { facing: 0, speed: 0.03, angle: 0.2 } });
        tiltOnWallApproach(rearUp as any);
        expect(rearUp.rocking).toEqual({ facing: 180, speed: 0.05, angle: 0 });
        // The same nose-up write on a nose-up rock keeps it and replaces its speed.
        const noseUp = actor(RHINO, 'vehicle', { rocking: { facing: 180, speed: 0.01, angle: 0.2 } });
        tiltOnWallApproach(noseUp as any);
        expect(noseUp.rocking).toEqual({ facing: 180, speed: 0.05, angle: 0.2 });
    });
});

describe('the crush event itself', () => {
    test('the victim is destroyed outright, with no damage event and Crush as the death type', () => {
        const conscript = actor(CONSCRIPT, 'infantry');
        const damage: any[] = [];
        (conscript as any).healthTrait = {
            health: 100,
            inflictDamage: (...args: any[]) => damage.push(args),
        };
        const { destroyed } = crushPass(RHINO, [conscript]);
        expect(destroyed).toEqual([conscript]);
        expect(conscript.deathType).toBe(DeathType.Crush);
        expect(damage).toEqual([]);
        expect(conscript.healthTrait.health).toBe(100);
    });

    test("the victim's CrushSound plays at the crusher's position, and no DieSound", () => {
        const played: { sound: string; position: any }[] = [];
        const worldSound = { playEffect: (sound: string, position: any) => played.push({ sound, position }) };
        const handler: any = new SoundHandler({} as any, worldSound as any, { play: () => undefined } as any,
            undefined as any, undefined as any, undefined as any, undefined as any, undefined as any);
        const crusherPosition = { x: 1, y: 2, z: 3 };
        handler.handleObjectDestroySound({
            type: EventType.ObjectDestroy,
            target: {
                isTechno: () => true, isBuilding: () => false, isUnit: () => true,
                deathType: DeathType.Crush,
                rules: { dieSound: 'GuardianGIDie', crushSound: 'InfantrySquish', spawned: false },
                owner: {}, position: { worldPosition: { x: 9, y: 9, z: 9 } },
            },
            attackerInfo: crushKiller({ owner: {}, position: { worldPosition: crusherPosition } }),
        });
        expect(played).toEqual([{ sound: 'InfantrySquish', position: crusherPosition }]);
    });

    test('AC-13: a Chronosphere landing kill keeps its DieSound, at the victim', () => {
        // ChronoSphereEffect sets DeathType.Crush on the infantry it lands on
        // (to drop the death sequence) and kills with { player, obj: teleported }.
        const played: { sound: string; position: any }[] = [];
        const worldSound = { playEffect: (sound: string, position: any) => played.push({ sound, position }) };
        const handler: any = new SoundHandler({} as any, worldSound as any, { play: () => undefined } as any,
            undefined as any, undefined as any, undefined as any, undefined as any, undefined as any);
        const victimPosition = { x: 9, y: 9, z: 9 };
        handler.handleObjectDestroySound({
            type: EventType.ObjectDestroy,
            target: {
                isTechno: () => true, isBuilding: () => false, isUnit: () => true,
                deathType: DeathType.Crush,
                rules: { dieSound: 'GuardianGIDie', crushSound: 'InfantrySquish', spawned: false },
                owner: {}, position: { worldPosition: victimPosition },
            },
            attackerInfo: { player: {}, obj: { position: { worldPosition: { x: 1, y: 2, z: 3 } } } },
        });
        expect(played).toEqual([{ sound: 'GuardianGIDie', position: victimPosition }]);
    });

    test('the crush pass hands destroyObject the crush killer info', () => {
        const conscript = actor(CONSCRIPT, 'infantry');
        const { crusher, killers } = crushPass(RHINO, [conscript]);
        expect(killers).toEqual([{ player: 'me', obj: crusher, crush: true }]);
        expect(isCrushKill(killers[0])).toBe(true);
    });
});

// Task yr-crush-retail-gaps item 3: a crush calls UnInit on the transport, and
// ObjectClass::UnInit -> 0x707CB0(0) destroys every passenger (and the
// passengers' passengers) through RegisterDestruction(killer=0) + UnInit - no
// unload, no kill credit, no death animation, no DieSound.
describe('a crushed transport and its passengers (AC-9, AC-10, AC-11)', () => {
    /** Real Game.destroyObject over stub objects; the transport's own trait is the real one. */
    function transportScene() {
        const crusherOwner = { killed: 0, score: 0, addUnitsKilled(_t: any, n: number) { this.killed += n; } };
        const crusherPlayer: any = crusherOwner;
        const crusher = { owner: crusherPlayer, position: { worldPosition: { x: 5, y: 5, z: 5 } }, traits: { filter: () => [] } };
        const unloaded: any[] = [];
        const destroyedBy = new Map<any, any>();
        const sounds: string[] = [];
        const destroySymbol = Object.getOwnPropertySymbols(TransportTrait.prototype).find((sym) => sym.description === "onDestroy")!;
        const stubObject = (name: string, kind: 'vehicle' | 'infantry') => {
            const victimOwner: any = { isCombatant: () => true, isNeutral: false, addUnitsLost() {}, removeOwnedObject() {}, addOwnedObject() { unloaded.push(name); } };
            const obj: any = {
                name, isDestroyed: false, isSpawned: kind === 'vehicle' && name === 'transport', type: ObjectType.Vehicle,
                owner: victimOwner, rules: { points: 10, size: 1, speedType: SpeedType.Foot }, tile: TILE, zone: ZoneType.Ground, onBridge: false,
                position: { tileElevation: 0, tile: TILE },
                limboData: name === 'transport' ? undefined : { inTransport: true },
                armedTrait: { deathWeapon: { name: 'boom' } },
                isTechno: () => true, isBuilding: () => false, isInfantry: () => kind === 'infantry', isUnit: () => true,
                // GameObject.onDestroy: the object's own traits get (obj, game, killer, silent).
                onDestroy(this: any, g: any, killer: any, silent: boolean) { this.transportTrait?.[destroySymbol](this, g, killer, silent); },
                dispose() {},
                unitOrderTrait: { addTask() {} },
                transportTrait: undefined as TransportTrait | undefined,
            };
            return obj;
        };
        const transport = stubObject('transport', 'vehicle');
        transport.rules = { ...transport.rules, passengers: 5, sizeLimit: 1 };
        transport.armedTrait = undefined;
        const first = stubObject('gi-1', 'infantry');
        const second = stubObject('gi-2', 'infantry');
        const nestedCarrier = stubObject('nested-carrier', 'vehicle');
        nestedCarrier.armedTrait = undefined;
        const nestedPassenger = stubObject('nested-gi', 'infantry');
        transport.transportTrait = new TransportTrait(transport);
        nestedCarrier.transportTrait = new TransportTrait(nestedCarrier);
        nestedCarrier.transportTrait.units = [nestedPassenger];
        transport.transportTrait.units = [first, second, nestedCarrier];
        const trait = transport.transportTrait;
        const game: any = Object.create(Game.prototype);
        Object.assign(game, {
            // Game.destroyObject walks it for bullets whose owner leaves (1.9h); none fly here.
            updatableObjects: new Set(),
            alliances: { areAllied: () => false },
            // destroyObject scores the victim's purchase value for the killer (5.5cx).
            sellTrait: { computePurchaseValue: (rules: any) => rules.cost ?? 0 },
            traits: { filter: () => [] },
            events: {
                dispatch: (event: any) => {
                    if (event.type !== EventType.ObjectDestroy) return;
                    // What the sound handler keys on: the event's attackerInfo and the target's limbo state.
                    const handler: any = new SoundHandler({} as any, { playEffect: (sound: string) => sounds.push(sound) } as any,
                        { play: () => undefined } as any, undefined as any, undefined as any, undefined as any, undefined as any, undefined as any);
                    event.target.rules = { ...event.target.rules, dieSound: 'GIDie', crushSound: 'Squish', spawned: false };
                    event.target.position.worldPosition = { x: 0, y: 0, z: 0 };
                    handler.handleObjectDestroySound(event);
                    destroyedBy.set(event.target, event.attackerInfo);
                },
            },
            unspawnObject() {},
            unlimboObject() {},
            map: { terrain: { getPassableSpeed: () => 1 }, getTileZone: () => ZoneType.Ground, tileOccupation: {} },
            world: { removeObject() {} },
        });
        return { game, transport, passengers: [first, second], nested: [nestedCarrier, nestedPassenger], crusherPlayer, crusher, unloaded, destroyedBy, sounds, trait };
    }

    function crush(scene: ReturnType<typeof transportScene>) {
        scene.game.destroyObject(scene.transport, crushKiller(scene.crusher as any));
    }

    test('AC-9: a crush destroys each passenger of the transport, nested ones included, and unloads none', () => {
        const scene = transportScene();
        crush(scene);
        for (const passenger of [...scene.passengers, ...scene.nested]) {
            expect(passenger.isDestroyed).toBe(true);
        }
        expect(scene.unloaded).toEqual([]);
        expect(scene.trait.units).toEqual([]);
    });

    test("AC-10: the crusher owner's kill count rises by exactly 1, for the transport alone", () => {
        const scene = transportScene();
        crush(scene);
        expect(scene.passengers.every((p) => p.isDestroyed)).toBe(true);
        expect(scene.crusherPlayer.killed).toBe(1);
        for (const passenger of [...scene.passengers, ...scene.nested]) {
            expect(scene.destroyedBy.get(passenger)).toBeUndefined();
        }
    });

    test('AC-11: no passenger plays a DieSound or a CrushSound; the transport itself plays its CrushSound', () => {
        const scene = transportScene();
        crush(scene);
        expect(scene.passengers.every((p) => p.isDestroyed)).toBe(true);
        expect(scene.sounds).toEqual(['Squish']);
    });

    test('AC-11 control: a passenger destroyed in its transport with no killer by another path keeps its DieSound', () => {
        // The defeat sweep (Game.ts, the loser's objects in transports), a
        // trigger's DestroyObject and the Hospital all destroy a passenger with
        // no killer while it is still inside; only the crush's UnInit is silent.
        const scene = transportScene();
        const [passenger] = scene.passengers;
        scene.game.destroyObject(passenger, undefined, true);
        expect(passenger.isDestroyed).toBe(true);
        expect(scene.sounds).toEqual(['GIDie']);
    });

    test('control: a weapon kill of the transport still unloads the passengers', () => {
        const scene = transportScene();
        scene.game.destroyObject(scene.transport, { player: scene.crusherPlayer, obj: scene.crusher });
        expect(scene.passengers.every((p) => !p.isDestroyed)).toBe(true);
        expect(scene.unloaded).toContain('gi-1');
        expect(scene.unloaded).toContain('gi-2');
    });
});
