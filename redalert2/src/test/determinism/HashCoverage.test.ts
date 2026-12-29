// Hash coverage (yr-port 8.2c-1, task hash-coverage; SPEC-NET-HASHCOV-1..5).
//
// The lockstep hash is only as good as the state it folds: a peer that drifts in a
// field no `getHash` reads desyncs late or never, and the 8.2b report cannot name
// the field. This file pins three things.
//   - The encoding helper `pushHashDouble` (AC-1, AC-2): `fnv32a` folds each term
//     through ToInt32, so a fraction must go in as its eight bytes.
//   - The coverage scan (AC-3): every class under the three trait directories has
//     a `getHash`, or an `EXEMPT` entry that says why not.
//   - The per-field table (AC-4..AC-18): for each of the twelve traits of 8.2c-1,
//     two equal instances hash equal, and changing one listed field changes both
//     the hash and the `debugGetState` value at that field's key.
//   - Row 8.2c-2 (task hash-coverage-rest, SPEC-NET-HASHCOV-6): the same table for the rest of
//     the stateful traits ("8.2c-2 AC-2..AC-4"), and the weapon name in an ArmedTrait slot.
//   - Row 8.2c-3 (task hash-coverage-objects, SPEC-NET-HASHCOV-7): the same table for the state
//     outside traits (the owner, the object classes, the player and its production), "8.2c-3 AC-…".
//   - Row 8.2c-4 (task hash-coverage-game, SPEC-NET-HASHCOV-8, -9): the state of the game outside
//     objects and players (the countdown, the afterTick queue, the triggers with their conditions
//     and variables), the objects in limbo, and the coverage scan over the trigger conditions,
//     "8.2c-4 AC-…".
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import * as mathModule from '@/util/math';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { TurretTrait } from '@/game/gameobject/trait/TurretTrait';
import { AmmoTrait } from '@/game/gameobject/trait/AmmoTrait';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { ReturnToMinerTask } from '@/game/gameobject/task/harvester/ReturnToMinerTask';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { TurnTask } from '@/game/gameobject/task/TurnTask';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { SuperWeaponsTrait } from '@/game/player/trait/SuperWeaponsTrait';
import { HoverMotion } from '@/game/gameobject/locomotor/HoverLocomotor';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { Vector2 } from '@/game/math/Vector2';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Vector3 } from '@/game/math/Vector3';
import { OrderType } from '@/game/order/OrderType';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { SuperWeaponStatus } from '@/game/SuperWeapon';
import { GattlingTrait } from '@/game/gameobject/trait/GattlingTrait';
import { FactoryTrait, FactoryStatus, FactoryDoorStage } from '@/game/gameobject/trait/FactoryTrait';
import { FactoryType } from '@/game/rules/TechnoRules';
import { CloakableTrait, CloakState } from '@/game/gameobject/trait/CloakableTrait';
import { DisguiseTrait } from '@/game/gameobject/trait/DisguiseTrait';
import { AutoRepairTrait } from '@/game/gameobject/trait/AutoRepairTrait';
import { BerserkTrait } from '@/game/gameobject/trait/BerserkTrait';
import { WarpedOutTrait } from '@/game/gameobject/trait/WarpedOutTrait';
import { InvulnerableTrait } from '@/game/gameobject/trait/InvulnerableTrait';
import { TemporalTrait } from '@/game/gameobject/trait/TemporalTrait';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { C4ChargeTrait } from '@/game/gameobject/trait/C4ChargeTrait';
import { TntChargeTrait } from '@/game/gameobject/trait/TntChargeTrait';
import { DelayedKillTrait } from '@/game/gameobject/trait/DelayedKillTrait';
import { HospitalTrait } from '@/game/gameobject/trait/HospitalTrait';
import { UnitRepairTrait, RepairStatus } from '@/game/gameobject/trait/UnitRepairTrait';
import { UnitReloadTrait } from '@/game/gameobject/trait/UnitReloadTrait';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { RallyTrait } from '@/game/gameobject/trait/RallyTrait';
import { OilDerrickTrait } from '@/game/gameobject/trait/OilDerrickTrait';
import { PoweredTrait } from '@/game/gameobject/trait/PoweredTrait';
import { OverpoweredTrait } from '@/game/gameobject/trait/OverpoweredTrait';
import { RobotControlTrait } from '@/game/gameobject/trait/RobotControlTrait';
import { SlaveMinerTrait } from '@/game/gameobject/trait/SlaveMinerTrait';
import { AirSpawnTrait } from '@/game/gameobject/trait/AirSpawnTrait';
import { MissileSpawnTrait } from '@/game/gameobject/trait/MissileSpawnTrait';
import { SpawnLinkTrait } from '@/game/gameobject/trait/SpawnLinkTrait';
import { AirstrikeTrait } from '@/game/gameobject/trait/AirstrikeTrait';
import { TiberiumTreeTrait } from '@/game/gameobject/trait/TiberiumTreeTrait';
import { TiberiumTrait } from '@/game/gameobject/trait/TiberiumTrait';
import { CrashableTrait } from '@/game/gameobject/trait/CrashableTrait';
import { HoverBobTrait } from '@/game/gameobject/trait/HoverBobTrait';
import { IdleActionTrait } from '@/game/gameobject/trait/IdleActionTrait';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { BridgeTrait } from '@/game/gameobject/trait/BridgeTrait';
import { GapGeneratorTrait } from '@/game/gameobject/trait/GapGeneratorTrait';
import { GunnerTrait } from '@/game/gameobject/trait/GunnerTrait';
import { UnlandableTrait } from '@/game/gameobject/trait/UnlandableTrait';
import { RadarTrait as PlayerRadarTrait } from '@/game/player/trait/RadarTrait';
import { SharedDetectDisguiseTrait as PlayerSharedDetectDisguiseTrait } from '@/game/player/trait/SharedDetectDisguiseTrait';
import { MapRadiationTrait } from '@/game/trait/MapRadiationTrait';
import { CrateGeneratorTrait } from '@/game/trait/CrateGeneratorTrait';
import { SuperWeaponsTrait as GameSuperWeaponsTrait } from '@/game/trait/SuperWeaponsTrait';
import { GasCloudTrait } from '@/game/trait/GasCloudTrait';
import { AnimToInfantryTrait } from '@/game/trait/AnimToInfantryTrait';
import { StalemateDetectTrait } from '@/game/trait/StalemateDetectTrait';
import { RadarTrait as GameRadarTrait } from '@/game/trait/RadarTrait';
import { SharedDetectCloakTrait } from '@/game/trait/SharedDetectCloakTrait';
import { SharedDetectDisguiseTrait as GameSharedDetectDisguiseTrait } from '@/game/trait/SharedDetectDisguiseTrait';
import { MapLightingTrait } from '@/game/trait/MapLightingTrait';
import { MapShroudTrait } from '@/game/trait/MapShroudTrait';
import { MapShroud } from '@/game/map/MapShroud';
import { GasParticle } from '@/game/gas/GasParticle';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { DrainableTrait } from '@/game/gameobject/trait/DrainableTrait';
import { PrismTrait, PrismStage } from '@/game/gameobject/trait/PrismTrait';
import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';
import { OpenToppedTrait } from '@/game/gameobject/trait/OpenToppedTrait';
import { PowerTrait as PlayerPowerTrait, PowerLevel } from '@/game/player/trait/PowerTrait';
import { Projectile, ProjectileState } from '@/game/gameobject/Projectile';
import { BulletFuse } from '@/game/gameobject/BulletFuse';
import { Building } from '@/game/gameobject/Building';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { Infantry } from '@/game/gameobject/Infantry';
import { Vehicle } from '@/game/gameobject/Vehicle';
import { Aircraft } from '@/game/gameobject/Aircraft';
import { Debris } from '@/game/gameobject/Debris';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { Player } from '@/game/Player';
import { CloakSensorMap } from '@/game/player/CloakSensorMap';
import { Production } from '@/game/player/production/Production';
import { ProductionQueue, QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { SideType } from '@/game/SideType';
import { foldGameParts, foldObjectParts, foldPlayerParts } from '@/game/HashParts';
import { Game } from '@/game/Game';
import { EventType } from '@/game/event/EventType';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { TankBunkerTrait } from '@/game/gameobject/trait/TankBunkerTrait';
import { GateStatus, GateTrait } from '@/game/gameobject/trait/GateTrait';
import { Mission } from '@/game/type/Mission';
import { ElapsedTimeCondition } from '@/game/trigger/condition/ElapsedTimeCondition';
import { RandomDelayCondition } from '@/game/trigger/condition/RandomDelayCondition';
import { DestroyedBuildingsCondition } from '@/game/trigger/condition/DestroyedBuildingsCondition';
import { DestroyedUnitsCondition } from '@/game/trigger/condition/DestroyedUnitsCondition';
import { DestroyedAllCondition } from '@/game/trigger/condition/DestroyedAllCondition';
import { DestroyedAllBuildingsCondition } from '@/game/trigger/condition/DestroyedAllBuildingsCondition';
import { DestroyedAllUnitsCondition } from '@/game/trigger/condition/DestroyedAllUnitsCondition';
import { DestroyedAllUnitsLandCondition } from '@/game/trigger/condition/DestroyedAllUnitsLandCondition';
import { DestroyedAllUnitsNavalCondition } from '@/game/trigger/condition/DestroyedAllUnitsNavalCondition';
import { BuildObjectTypeCondition } from '@/game/trigger/condition/BuildObjectTypeCondition';
import { ObjectType } from '@/engine/type/ObjectType';
import { AmbientLightCondition } from '@/game/trigger/condition/AmbientLightCondition';
import { EnteredByCondition } from '@/game/trigger/condition/EnteredByCondition';
import { CrossHorizLineCondition } from '@/game/trigger/condition/CrossHorizLineCondition';
import { CrossVertLineCondition } from '@/game/trigger/condition/CrossVertLineCondition';
import { ZoneEntryCondition } from '@/game/trigger/condition/ZoneEntryCondition';

// ---------------------------------------------------------------------------
// AC-1, AC-2: the double encoding

type PushHashDouble = (out: number[], value: number | undefined) => void;

/** The helper, or a failure that says it is missing (a named import would fail the whole file at link time). */
function pushHashDouble(): PushHashDouble {
    const helper = (mathModule as Record<string, unknown>).pushHashDouble;
    if (typeof helper !== 'function') {
        throw new Error('pushHashDouble is not exported from @/util/math');
    }
    return helper as PushHashDouble;
}

function encode(value: number | undefined): number[] {
    const out: number[] = [];
    pushHashDouble()(out, value);
    return out;
}

/** The little-endian bytes of the canonical quiet NaN 0x7FF8000000000000. */
const CANONICAL_NAN = [0, 0, 0, 0, 0, 0, 0xf8, 0x7f];

describe('pushHashDouble', () => {
    test('AC-1: every NaN and undefined write the same 8 bytes, the canonical quiet NaN', () => {
        // A NaN with a payload: the sign bit set and a low mantissa bit set.
        const payloadNaN = new DataView(new ArrayBuffer(8));
        payloadNaN.setUint32(0, 0x00000001, true);
        payloadNaN.setUint32(4, 0xfff80000, true);
        const odd = payloadNaN.getFloat64(0, true);
        expect(Number.isNaN(odd)).toBe(true);
        expect(encode(NaN)).toEqual(CANONICAL_NAN);
        expect(encode(0 / 0)).toEqual(CANONICAL_NAN);
        expect(encode(odd)).toEqual(CANONICAL_NAN);
        expect(encode(undefined)).toEqual(CANONICAL_NAN);
    });

    test('AC-2: 0 and 0.25 write different bytes, and fnv32a over them differs', () => {
        expect(encode(0)).toHaveLength(8);
        expect(encode(0)).not.toEqual(encode(0.25));
        expect(mathModule.fnv32a(encode(0))).not.toBe(mathModule.fnv32a(encode(0.25)));
        // The reason the helper exists: a bare fraction folds as its ToInt32.
        expect(mathModule.fnv32a([0.25])).toBe(mathModule.fnv32a([0]));
    });

    test('appends after what the array already holds', () => {
        const out = [7];
        pushHashDouble()(out, 1);
        expect(out).toEqual([7, ...new Uint8Array(new Float64Array([1]).buffer)]);
    });
});

// ---------------------------------------------------------------------------
// AC-3: the coverage scan

/**
 * Classes under the trait directories that have no `getHash`, keyed by the path under
 * `src/game` and the class name, each with the reason. A class here that gains a
 * `getHash`, or stops existing, fails the scan as a stale entry.
 */
const EXEMPT: Record<string, string> = {
    'gameobject/trait/StartHarvesterTask': 'not a trait: Game hashes the afterTick kind and harvester id',
    'trait/ResizeAircraftQueue': 'not a trait: Game hashes the afterTick kind with no subject',
    // The last step of a queued task, kept beside the trait that queues it.
    'gameobject/trait/DetonateMissile': 'not a trait: references of one CallbackTask step, fixed when it is queued',
    'gameobject/trait/FinishAirstrike': 'not a trait: references of one CallbackTask step, fixed when it is queued',
    'gameobject/trait/FinishGuardReturn': 'not a trait: references of one CallbackTask step, fixed when it is queued',
    'gameobject/trait/CrashDockedUnit': 'not a trait: references of one CallbackTask step, fixed when it is queued',
    'gameobject/trait/BeginFactoryExit': 'not a trait: references of one CallbackTask step, fixed when it is queued',
    'gameobject/trait/ResetGuard': 'not a trait: references of one CallbackTask step, fixed when it is queued',
    'gameobject/trait/FinishFlight': 'not a trait: references of one CallbackTask step, fixed when it is queued',
    // No instance state at all.
    'gameobject/trait/AgentTrait': 'no instance state',
    'gameobject/trait/CrewedTrait': 'no instance state',
    'gameobject/trait/FreeUnitTrait': 'no instance state',
    'gameobject/trait/HelipadTrait': 'no instance state',
    'gameobject/trait/SelfHealingTrait': 'no instance state',
    'gameobject/trait/SensorsTrait': 'no instance state',
    'gameobject/trait/SpawnDebrisTrait': 'no instance state',
    'trait/HouseSelfHealTrait': 'no instance state',
    'trait/PowerTrait': 'no instance state',
    // Derived state: recomputed from the map on every write, never accumulated.
    'gameobject/trait/TilterTrait': 'derived from the tile ramp: tilt is recomputed from tile.rampType on spawn and on every tile change',
    // Rules or references only, nothing the simulation writes.
    'gameobject/trait/AirportBoundTrait': 'rules only: the airport names',
    'gameobject/trait/AutoCrushTrait': 'a lazily built RangeHelper only, which holds the tile occupation reference and no state of its own',
    'gameobject/trait/SuperWeaponTrait': 'rules only: the super weapon name',
    'trait/SellTrait': 'references to the game and the rules only',
    // Row 8.2c-2 read these and found no simulation state (task hash-coverage-rest).
    'gameobject/trait/PsychicDetectorTrait': 'render only: detectionLines feed PsychicDetectPlugin; nextScan only schedules that scan, which draws no random number and writes nothing else',
    'gameobject/trait/WallTrait': 'derived and render only: wallType is recomputed from the adjacent walls on spawn and unspawn and read by the renderer; linkedDamageHandled is false outside one damage call',
    'gameobject/trait/CabHutTrait': 'a lazy cache only: closestBridge is found once from the map and the hut tile, neither of which changes',
    'trait/ProductionTrait': 'speedCheat is a local UI toggle the simulation ignores in network games; availableObjectRules is built once from the rules in the constructor and never written; the queues live on Player.production, which Player.getHash folds through Production.getHash (SPEC-NET-HASHCOV-7)',
};

/** The three trait directories, relative to `src/game`. */
const TRAIT_DIRS = ['gameobject/trait', 'player/trait', 'trait'];
const GAME_DIR = path.join(import.meta.dir, '..', '..', 'game');

interface ScannedClass {
    /** `<dir under src/game>/<ClassName>`. */
    key: string;
    cls: Function;
}

interface CoverageFindings {
    /** No `getHash` and no `EXEMPT` entry. */
    missing: string[];
    /** An `EXEMPT` entry with an empty reason. */
    unreasoned: string[];
    /** An `EXEMPT` entry for a class that has a `getHash` or was not found. */
    stale: string[];
}

const isClass = (value: unknown): value is Function =>
    typeof value === 'function' && /^class[\s{]/.test(Function.prototype.toString.call(value));

/** The coverage rule (SPEC-NET-HASHCOV-4) over a list of classes; pure, so AC-3 can feed it a synthetic class. */
function scanCoverage(classes: ScannedClass[], exempt: Record<string, string>): CoverageFindings {
    const findings: CoverageFindings = { missing: [], unreasoned: [], stale: [] };
    const seen = new Set<string>();
    for (const { key, cls } of classes) {
        seen.add(key);
        const hashed = typeof cls.prototype?.getHash === 'function';
        const reason = exempt[key];
        if (hashed) {
            if (reason !== undefined) findings.stale.push(key);
        } else if (reason === undefined) {
            findings.missing.push(key);
        } else if (!reason.trim()) {
            findings.unreasoned.push(key);
        }
    }
    for (const key of Object.keys(exempt)) {
        if (!seen.has(key)) findings.stale.push(key);
    }
    return findings;
}

/** Subdirectories the scan skips by name: `interface/` holds the Notify* symbols, not traits. */
const SKIPPED_SUBDIRS = new Set(['interface']);

/** Every `.ts` module under `dir` (relative to `src/game`), recursively, minus `SKIPPED_SUBDIRS`; sorted. */
function traitModules(dir: string): string[] {
    const modules: string[] = [];
    const entries = readdirSync(path.join(GAME_DIR, dir), { withFileTypes: true })
        .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        if (entry.isDirectory()) {
            if (!SKIPPED_SUBDIRS.has(entry.name)) modules.push(...traitModules(`${dir}/${entry.name}`));
        } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
            modules.push(`${dir}/${entry.name}`);
        }
    }
    return modules;
}

/**
 * Every exported class of every module under the three trait directories, recursively.
 * The scan sees exported classes only: a class a module keeps private is not checked.
 */
async function collectTraitClasses(): Promise<ScannedClass[]> {
    const classes: ScannedClass[] = [];
    for (const dir of TRAIT_DIRS) {
        for (const file of traitModules(dir)) {
            const module = await import(path.join(GAME_DIR, file));
            const moduleDir = path.posix.dirname(file);
            for (const value of Object.values(module)) {
                if (isClass(value)) classes.push({ key: `${moduleDir}/${value.name}`, cls: value });
            }
        }
    }
    return classes;
}

describe('hash coverage scan', () => {
    test('AC-3: a class with no getHash and no EXEMPT reason fails the scan, by name', () => {
        class SyntheticNoHashTrait {}
        class SyntheticHashedTrait {
            getHash(): number {
                return 0;
            }
        }
        const classes = [
            { key: 'synthetic/SyntheticNoHashTrait', cls: SyntheticNoHashTrait },
            { key: 'synthetic/SyntheticHashedTrait', cls: SyntheticHashedTrait },
        ];
        expect(scanCoverage(classes, {})).toEqual({ missing: ['synthetic/SyntheticNoHashTrait'], unreasoned: [], stale: [] });
        expect(scanCoverage(classes, { 'synthetic/SyntheticNoHashTrait': ' ' }).unreasoned).toEqual(['synthetic/SyntheticNoHashTrait']);
        expect(scanCoverage(classes, { 'synthetic/SyntheticNoHashTrait': 'no instance state' }))
            .toEqual({ missing: [], unreasoned: [], stale: [] });
        expect(scanCoverage(classes, { 'synthetic/SyntheticHashedTrait': 'stale' }).stale).toEqual(['synthetic/SyntheticHashedTrait']);
    });

    test('AC-3: every class under the trait directories has a getHash or a reasoned EXEMPT entry', async () => {
        const classes = await collectTraitClasses();
        expect(classes.length).toBeGreaterThan(80);
        expect(scanCoverage(classes, EXEMPT)).toEqual({ missing: [], unreasoned: [], stale: [] });
    }, 30_000);
});

// ---------------------------------------------------------------------------
// AC-4..AC-18: the per-field table

/** A world object as a trait folds it: by id only (SPEC-NET-HASHCOV-1). */
const ref = (id: number) => ({ id });
const set = (target: object, fields: Record<string, unknown>) => Object.assign(target, fields);
const bump = (target: any, field: string, by = 1) => {
    target[field] += by;
};
const flip = (target: any, field: string) => {
    target[field] = !target[field];
};
/** The change a double field takes: a quarter, which ToInt32 would fold away. */
const DBL = 0.25;

interface FieldCase {
    /** The field as the inventory table names it. */
    field: string;
    /** Dotted path into `debugGetState()` where the change must show (AC-17). */
    stateKey: string;
    mutate(trait: any): void;
}

interface TraitCase {
    ac: string;
    name: string;
    make(): any;
    fields: FieldCase[];
}

function makeWeapon(): Weapon {
    const weapon = new Weapon(
        WeaponType.Primary,
        { rules: { distributedFire: false } } as any,
        { name: 'HashTestGun' } as any,
        {} as any,
        {} as any,
        new FlhCoords(),
        {} as any,
    );
    return set(weapon, {
        cooldownTicks: 7,
        burstsLeft: 2,
        burstIndex: 1,
        useBurstDelay: true,
        lateralMuzzleMult: -1,
        distributedFireAngle: 12.5,
    }) as Weapon;
}

const weaponField = (slot: 'primary' | 'secondary', field: string, mutate: (weapon: any) => void): FieldCase => ({
    field: `${slot} Weapon.${field}`,
    stateKey: `${slot}.${field}`,
    mutate: (trait) => mutate(slot === 'primary' ? trait.primaryWeapon : trait.secondaryWeapon),
});

// ceiling: a length or size case adds or removes an entry, so it changes the hash with or without
// the length term; no case pins a length term alone ([5] + [6,7] and [5,6] + [7] would fold alike
// without it). Upgrade path: a case whose entry terms match and whose length term differs.
const TABLE: TraitCase[] = [
    {
        ac: 'AC-4',
        name: 'ArmedTrait',
        make: () => {
            const trait = new ArmedTrait({ veteranLevel: 0, rules: {}, art: {}, explodes: false } as any, {} as any);
            trait.primaryWeapon = makeWeapon();
            trait.secondaryWeapon = makeWeapon();
            return set(trait, { specialWeaponIndex: 1 });
        },
        fields: [
            weaponField('primary', 'cooldownTicks', (w) => bump(w, 'cooldownTicks')),
            weaponField('primary', 'burstsLeft', (w) => bump(w, 'burstsLeft')),
            weaponField('primary', 'burstIndex', (w) => bump(w, 'burstIndex')),
            weaponField('primary', 'useBurstDelay', (w) => flip(w, 'useBurstDelay')),
            weaponField('primary', 'lateralMuzzleMult', (w) => bump(w, 'lateralMuzzleMult', DBL)),
            weaponField('primary', 'distributedFireAngle', (w) => bump(w, 'distributedFireAngle', DBL)),
            weaponField('secondary', 'cooldownTicks', (w) => bump(w, 'cooldownTicks')),
            weaponField('secondary', 'distributedFireAngle', (w) => bump(w, 'distributedFireAngle', DBL)),
            // 8.2c-2: the weapon type in the slot, which GattlingTrait swaps per stage.
            weaponField('primary', 'name', (w) => (w.rules = { ...w.rules, name: 'HashTestGunStage2' })),
            weaponField('secondary', 'name', (w) => (w.rules = { ...w.rules, name: 'HashTestGunStage2' })),
            { field: 'specialWeaponIndex', stateKey: 'specialWeaponIndex', mutate: (t) => bump(t, 'specialWeaponIndex') },
            { field: 'primary (absent)', stateKey: 'primary', mutate: (t) => (t.primaryWeapon = undefined) },
            { field: 'secondary (absent)', stateKey: 'secondary', mutate: (t) => (t.secondaryWeapon = undefined) },
        ],
    },
    {
        ac: 'AC-5',
        name: 'AttackTrait',
        make: () => set(new AttackTrait({} as any, {} as any), {
            disableMask: 0,
            attackState: 2,
            currentTarget: { obj: ref(11), tile: { rx: 5, ry: 6 } },
            passiveScanCooldownTicks: 3,
            retaliateTarget: ref(12),
            crushOverrideTarget: ref(13),
            overrideAttacker: ref(14),
            distributedFireHistory: new Map([[ref(15), 40], [ref(16), 50]]),
        }),
        fields: [
            { field: 'disableMask', stateKey: 'disableMask', mutate: (t) => bump(t, 'disableMask', 2) },
            { field: 'attackState', stateKey: 'attackState', mutate: (t) => bump(t, 'attackState') },
            { field: 'currentTarget.obj.id', stateKey: 'currentTargetObj', mutate: (t) => (t.currentTarget = { obj: ref(99), tile: { rx: 5, ry: 6 } }) },
            { field: 'currentTarget (cell target)', stateKey: 'currentTargetObj', mutate: (t) => (t.currentTarget = { obj: undefined, tile: { rx: 5, ry: 6 } }) },
            { field: 'currentTarget.tile.rx', stateKey: 'currentTargetRx', mutate: (t) => (t.currentTarget = { obj: ref(11), tile: { rx: 4, ry: 6 } }) },
            { field: 'currentTarget.tile.ry', stateKey: 'currentTargetRy', mutate: (t) => (t.currentTarget = { obj: ref(11), tile: { rx: 5, ry: 7 } }) },
            { field: 'passiveScanCooldownTicks', stateKey: 'passiveScanCooldownTicks', mutate: (t) => bump(t, 'passiveScanCooldownTicks') },
            { field: 'retaliateTarget.id', stateKey: 'retaliateTarget', mutate: (t) => (t.retaliateTarget = ref(98)) },
            { field: 'crushOverrideTarget.id', stateKey: 'crushOverrideTarget', mutate: (t) => (t.crushOverrideTarget = undefined) },
            { field: 'overrideAttacker.id', stateKey: 'overrideAttacker', mutate: (t) => (t.overrideAttacker = ref(97)) },
            { field: 'distributedFireHistory size', stateKey: 'distributedFireHistory', mutate: (t) => t.distributedFireHistory.set(ref(17), 50) },
            { field: 'distributedFireHistory value', stateKey: 'distributedFireHistory', mutate: (t) => t.distributedFireHistory.set([...t.distributedFireHistory.keys()][0], 39) },
            {
                field: 'distributedFireHistory key id',
                stateKey: 'distributedFireHistory',
                mutate: (t) => (t.distributedFireHistory = new Map([[ref(96), 40], [ref(16), 50]])),
            },
        ],
    },
    {
        ac: 'AC-6',
        name: 'MoveTrait',
        make: () => {
            const hover = new HoverMotion(1024, 0);
            set(hover, { speedFraction: 0.5, stepTick: 10 });
            return set(new MoveTrait({ direction: 64 } as any, {} as any), {
                disableMask: 0,
                moveState: 3,
                collisionState: 0,
                velocity: new Vector3(1.5, 0, -2),
                reservedPathNodes: [{ tile: { rx: 1, ry: 2 } }, { tile: { rx: 2, ry: 2 } }],
                jumpjetWobblePhase: 0.5,
                hoverMotion: hover,
                lastTeleportTick: 100,
            });
        },
        fields: [
            { field: 'disableMask', stateKey: 'disableMask', mutate: (t) => bump(t, 'disableMask', 2) },
            { field: 'moveState', stateKey: 'moveState', mutate: (t) => bump(t, 'moveState', -1) },
            { field: 'collisionState', stateKey: 'collisionState', mutate: (t) => bump(t, 'collisionState') },
            { field: 'velocity.x', stateKey: 'velocityX', mutate: (t) => bump(t.velocity, 'x', DBL) },
            { field: 'velocity.y', stateKey: 'velocityY', mutate: (t) => bump(t.velocity, 'y', DBL) },
            { field: 'velocity.z', stateKey: 'velocityZ', mutate: (t) => bump(t.velocity, 'z', DBL) },
            { field: 'gameObject.direction', stateKey: 'direction', mutate: (t) => bump(t.gameObject, 'direction', DBL) },
            { field: 'reservedPathNodes length', stateKey: 'reservedPathNodes', mutate: (t) => t.reservedPathNodes.push({ tile: { rx: 3, ry: 2 } }) },
            { field: 'reservedPathNodes tile rx', stateKey: 'reservedPathNodes', mutate: (t) => (t.reservedPathNodes[1] = { tile: { rx: 3, ry: 2 } }) },
            { field: 'reservedPathNodes tile ry', stateKey: 'reservedPathNodes', mutate: (t) => (t.reservedPathNodes[1] = { tile: { rx: 2, ry: 3 } }) },
            { field: 'jumpjetWobblePhase', stateKey: 'jumpjetWobblePhase', mutate: (t) => bump(t, 'jumpjetWobblePhase', DBL) },
            { field: 'hoverMotion (absent)', stateKey: 'hoverMotion', mutate: (t) => (t.hoverMotion = undefined) },
            { field: 'hoverMotion.speedFraction', stateKey: 'hoverSpeedFraction', mutate: (t) => bump(t.hoverMotion, 'speedFraction', DBL) },
            { field: 'hoverMotion.stepTick', stateKey: 'hoverStepTick', mutate: (t) => bump(t.hoverMotion, 'stepTick') },
            { field: 'lastTeleportTick', stateKey: 'lastTeleportTick', mutate: (t) => (t.lastTeleportTick = undefined) },
        ],
    },
    {
        ac: 'AC-7',
        name: 'TurretTrait',
        make: () => set(new TurretTrait(), { facing: 10, desiredFacing: 20 }),
        fields: [
            { field: 'facing', stateKey: 'facing', mutate: (t) => bump(t, 'facing', DBL) },
            { field: 'desiredFacing', stateKey: 'desiredFacing', mutate: (t) => bump(t, 'desiredFacing', DBL) },
        ],
    },
    {
        ac: 'AC-8',
        name: 'AmmoTrait',
        make: () => new AmmoTrait(5, 3),
        fields: [
            { field: 'ammo', stateKey: 'ammo', mutate: (t) => (t.ammo = t.ammo - 1) },
            { field: 'maxAmmo', stateKey: 'maxAmmo', mutate: (t) => bump(t, 'maxAmmo') },
        ],
    },
    {
        ac: 'AC-9',
        name: 'VeteranTrait',
        make: () => set(new VeteranTrait({ rules: { cost: 100 } } as any, { veteranRatio: 3, veteranCap: 2 } as any), { veteranLevel: 1, xp: 50 }),
        fields: [
            { field: 'veteranLevel', stateKey: 'veteranLevel', mutate: (t) => bump(t, 'veteranLevel') },
            { field: 'xp', stateKey: 'xp', mutate: (t) => bump(t, 'xp', DBL) },
            { field: 'poisoned', stateKey: 'poisoned', mutate: (t) => flip(t, 'poisoned') },
        ],
    },
    {
        ac: 'AC-10',
        name: 'UnitOrderTrait',
        make: () => {
            const orders = [{ orderType: OrderType.Move }, { orderType: OrderType.Guard }];
            const chase = set(new ReturnToMinerTask({}), { status: TaskStatus.Running, targetTile: { rx: 5, ry: 7 } });
            const parent = { status: TaskStatus.NotStarted, children: [new TurnTask(90)] };
            return set(new UnitOrderTrait({} as any), {
                orders,
                queuedOrders: new Set([orders[1]]),
                tasks: [chase, parent],
                waypointPath: { waypoints: [{}, {}] },
            });
        },
        fields: [
            { field: 'paralyzedUntil', stateKey: 'paralyzedUntil', mutate: (t) => t.paralyzedUntil = 42 },
            { field: 'orders length', stateKey: 'orders', mutate: (t) => t.orders.push({ orderType: OrderType.Move }) },
            { field: 'orders orderType', stateKey: 'orders', mutate: (t) => (t.orders[0].orderType = OrderType.Attack) },
            { field: 'queuedOrders size', stateKey: 'queuedOrders', mutate: (t) => t.queuedOrders.add(t.orders[0]) },
            { field: 'ReturnToMinerTask rx', stateKey: 'taskFields', mutate: (t) => bump(t.tasks[0].targetTile, 'rx') },
            { field: 'ReturnToMinerTask ry', stateKey: 'taskFields', mutate: (t) => bump(t.tasks[0].targetTile, 'ry') },
            { field: 'child TurnTask left', stateKey: 'taskFields', mutate: (t) => bump(t.tasks[1].children[0], 'left') },
            { field: 'tasks length', stateKey: 'tasks', mutate: (t) => t.tasks.pop() },
            { field: 'tasks status', stateKey: 'tasks', mutate: (t) => (t.tasks[1].status = TaskStatus.Running) },
            { field: 'waypointPath (absent)', stateKey: 'waypoints', mutate: (t) => (t.waypointPath = undefined) },
            { field: 'waypointPath waypoints length', stateKey: 'waypoints', mutate: (t) => t.waypointPath.waypoints.push({}) },
        ],
    },
    {
        ac: 'AC-11',
        name: 'HealthTrait',
        make: () => {
            const trait = new HealthTrait(200, {} as any, 0.5, 0.25);
            trait.setHitPoints(150);
            return set(trait, { projectedHitPoints: 130 });
        },
        fields: [
            { field: 'hitPoints', stateKey: 'hitPoints', mutate: (t) => t.setHitPoints(149) },
            { field: 'maxHitPoints', stateKey: 'maxHitPoints', mutate: (t) => bump(t, 'maxHitPoints') },
            { field: 'projectedHitPoints', stateKey: 'projectedHitPoints', mutate: (t) => bump(t, 'projectedHitPoints', -1) },
            // projectDamage subtracts the raw computeDamage result, so the projection can hold a fraction.
            { field: 'projectedHitPoints (fraction)', stateKey: 'projectedHitPoints', mutate: (t) => bump(t, 'projectedHitPoints', DBL) },
        ],
    },
    {
        ac: 'AC-12',
        name: 'HarvesterTrait',
        make: () => set(new HarvesterTrait(28), {
            ore: 3,
            gems: 2,
            status: 3,
            lastGatherExplicit: true,
            autoGatherOnNextIdle: false,
            ticksSinceLastRefineryCheck: 4,
            ticksSinceLastOreCheck: 5,
            lookingForOreSiteSince: 77,
            lastOreSite: { rx: 9, ry: 10 },
        }),
        fields: [
            { field: 'ore', stateKey: 'ore', mutate: (t) => bump(t, 'ore') },
            { field: 'gems', stateKey: 'gems', mutate: (t) => bump(t, 'gems') },
            { field: 'status', stateKey: 'status', mutate: (t) => bump(t, 'status') },
            { field: 'lastGatherExplicit', stateKey: 'lastGatherExplicit', mutate: (t) => flip(t, 'lastGatherExplicit') },
            { field: 'autoGatherOnNextIdle', stateKey: 'autoGatherOnNextIdle', mutate: (t) => flip(t, 'autoGatherOnNextIdle') },
            { field: 'ticksSinceLastRefineryCheck', stateKey: 'ticksSinceLastRefineryCheck', mutate: (t) => bump(t, 'ticksSinceLastRefineryCheck') },
            { field: 'ticksSinceLastOreCheck', stateKey: 'ticksSinceLastOreCheck', mutate: (t) => bump(t, 'ticksSinceLastOreCheck') },
            { field: 'lookingForOreSiteSince', stateKey: 'lookingForOreSiteSince', mutate: (t) => (t.lookingForOreSiteSince = undefined) },
            { field: 'lastOreSite.rx', stateKey: 'lastOreSiteRx', mutate: (t) => (t.lastOreSite = { rx: 8, ry: 10 }) },
            { field: 'lastOreSite.ry', stateKey: 'lastOreSiteRy', mutate: (t) => (t.lastOreSite = { rx: 9, ry: 11 }) },
        ],
    },
    {
        ac: 'AC-13',
        name: 'MindControllableTrait',
        make: () => set(new MindControllableTrait({} as any), { controller: ref(21), permanent: false, prevOwner: { name: 'House' } }),
        fields: [
            { field: 'controller.id', stateKey: 'controller', mutate: (t) => (t.controller = ref(22)) },
            { field: 'permanent', stateKey: 'permanent', mutate: (t) => flip(t, 'permanent') },
            { field: 'prevOwner (presence)', stateKey: 'prevOwner', mutate: (t) => (t.prevOwner = undefined) },
        ],
    },
    {
        ac: 'AC-14',
        name: 'MindControllerTrait',
        make: () => set(new MindControllerTrait({} as any, 3, true), { overloadTimer: 12, targets: [ref(31), ref(32)], diedOfOverload: false }),
        fields: [
            { field: 'overloadTimer', stateKey: 'overloadTimer', mutate: (t) => bump(t, 'overloadTimer', -1) },
            { field: 'targets length', stateKey: 'targets', mutate: (t) => t.targets.push(ref(33)) },
            { field: 'targets id', stateKey: 'targets', mutate: (t) => (t.targets[1] = ref(34)) },
            { field: 'diedOfOverload', stateKey: 'diedOfOverload', mutate: (t) => flip(t, 'diedOfOverload') },
        ],
    },
    {
        ac: 'AC-15',
        name: 'SuperWeaponsTrait',
        make: () => {
            const trait = new SuperWeaponsTrait();
            trait.add({ name: 'NukeSpecial', status: SuperWeaponStatus.Charging, chargeTicks: 300, rechargeTicks: 9000, isGift: false, oneTimeOnly: false });
            trait.add({ name: 'LightningStormSpecial', status: SuperWeaponStatus.Ready, chargeTicks: 0, rechargeTicks: 9000, isGift: true, oneTimeOnly: false });
            return trait;
        },
        fields: [
            { field: 'size', stateKey: 'count', mutate: (t) => t.remove('LightningStormSpecial') },
            {
                field: 'key',
                stateKey: 'superWeapons',
                mutate: (t) => {
                    const storm = t.get('LightningStormSpecial');
                    t.remove('LightningStormSpecial');
                    t.superWeapons.set('IronCurtainSpecial', storm);
                },
            },
            { field: 'status', stateKey: 'superWeapons', mutate: (t) => (t.get('NukeSpecial').status = SuperWeaponStatus.Paused) },
            { field: 'chargeTicks', stateKey: 'superWeapons', mutate: (t) => bump(t.get('NukeSpecial'), 'chargeTicks', -1) },
            { field: 'rechargeTicks', stateKey: 'superWeapons', mutate: (t) => bump(t.get('NukeSpecial'), 'rechargeTicks') },
            { field: 'isGift', stateKey: 'superWeapons', mutate: (t) => flip(t.get('NukeSpecial'), 'isGift') },
            { field: 'oneTimeOnly', stateKey: 'superWeapons', mutate: (t) => flip(t.get('LightningStormSpecial'), 'oneTimeOnly') },
        ],
    },
];

/** `getHash` of a trait, or a failure naming the trait that has none. */
function hashOf(name: string, trait: any): number {
    if (typeof trait.getHash !== 'function') {
        throw new Error(`${name} has no getHash`);
    }
    return trait.getHash();
}

function stateOf(name: string, trait: any): any {
    if (typeof trait.debugGetState !== 'function') {
        throw new Error(`${name} has no debugGetState`);
    }
    return trait.debugGetState();
}

/** The value at a dotted path, serialised so arrays and records compare by content. */
function stateAt(state: any, key: string): string {
    const value = key.split('.').reduce((node, part) => (node == null ? undefined : node[part]), state);
    return JSON.stringify(value === undefined ? '<absent>' : value);
}

describe('hash coverage: the twelve traits of 8.2c-1, field by field', () => {
    test('AC-16: two freshly built equal instances hash equal, and getHash is repeatable', () => {
        for (const row of TABLE) {
            const a = row.make();
            const b = row.make();
            expect({ trait: row.name, equal: hashOf(row.name, a) === hashOf(row.name, b) }).toEqual({ trait: row.name, equal: true });
            expect({ trait: row.name, again: hashOf(row.name, a) }).toEqual({ trait: row.name, again: hashOf(row.name, b) });
            expect({ trait: row.name, state: stateOf(row.name, a) }).toEqual({ trait: row.name, state: stateOf(row.name, b) });
        }
    });

    for (const row of TABLE) {
        for (const field of row.fields) {
            test(`${row.ac}: ${row.name}.${field.field} changes the hash`, () => {
                const a = row.make();
                const b = row.make();
                field.mutate(b);
                expect(hashOf(row.name, b)).not.toBe(hashOf(row.name, a));
            });
        }
    }

    test('AC-17: a listed field change shows in debugGetState at that field\'s key', () => {
        for (const row of TABLE) {
            for (const field of row.fields) {
                const a = row.make();
                const b = row.make();
                field.mutate(b);
                const before = stateAt(stateOf(row.name, a), field.stateKey);
                const after = stateAt(stateOf(row.name, b), field.stateKey);
                expect({ trait: row.name, field: field.field, key: field.stateKey, differs: before !== after, present: before !== '"<absent>"' })
                    .toEqual({ trait: row.name, field: field.field, key: field.stateKey, differs: true, present: true });
            }
        }
    });

    test('AC-17: debugGetState holds JSON values only, so the desync report carries it unchanged', () => {
        for (const row of TABLE) {
            const state = stateOf(row.name, row.make());
            expect({ trait: row.name, json: JSON.parse(JSON.stringify(state)) }).toEqual({ trait: row.name, json: state });
        }
    });

    test('AC-18: HarvesterTrait hashes ore=1,gems=0 and ore=0,gems=100 differently', () => {
        const oneOre = set(new HarvesterTrait(200), { ore: 1, gems: 0 });
        const hundredGems = set(new HarvesterTrait(200), { ore: 0, gems: 100 });
        expect(hashOf('HarvesterTrait', oneOre)).not.toBe(hashOf('HarvesterTrait', hundredGems));
    });
});

// ---------------------------------------------------------------------------
// Row 8.2c-2 (task hash-coverage-rest): the rest of the stateful traits.
// AC-2 one case per hashed field, AC-3 fresh equal instances, AC-4 debugGetState at the key.

/** A house as a trait folds it: by name, the identity `getHashParts` uses (SPEC-NET-HASHCOV-1). */
const house = (name: string) => ({ name });
const tile = (rx: number, ry: number) => ({ rx, ry });

function makeShroud(): MapShroud {
    const map = { getMapSize: () => ({ width: 4, height: 4 }), getMaxTileHeight: () => 0, getAll: () => [], getByMapCoords: () => undefined };
    const shroud = new MapShroud().fromTiles(map as any);
    (shroud as any).tiles[3] = 2;
    (shroud as any).temporaryReveals.set({ sx: 1, sy: 2 }, 70);
    return shroud;
}

function makeGasParticle(id: number): GasParticle {
    return new GasParticle(id, { name: 'GASPART', image: 'GASPART', maxDC: 3, startStateAI: 1 } as any, tile(5, 6), { x: 10.5, y: 20 }, { x: 0.5, y: -1 }, 1.5, 40);
}

/**
 * A passenger in limbo as TransportTrait folds it: by its own getHash (the passengers-in-limbo
 * exception of SPEC-NET-HASHCOV-1), and by its debugGetState.
 */
const passenger = (id: number, hash: number) => ({ id, getHash: () => hash, debugGetState: () => ({ id, hash }) });

const TABLE_REST: TraitCase[] = [
    {
        ac: 'AC-2',
        name: 'GattlingTrait',
        make: () => set(new GattlingTrait(), { value: 30, stage: 1, framesSincePass: 2, nextPassTick: 50 }),
        fields: [
            { field: 'value', stateKey: 'value', mutate: (t) => bump(t, 'value') },
            { field: 'stage', stateKey: 'stage', mutate: (t) => bump(t, 'stage') },
            { field: 'framesSincePass', stateKey: 'framesSincePass', mutate: (t) => bump(t, 'framesSincePass') },
            { field: 'nextPassTick', stateKey: 'nextPassTick', mutate: (t) => (t.nextPassTick = null) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'FactoryTrait',
        make: () => set(new FactoryTrait(FactoryType.UnitType), {
            status: FactoryStatus.Delivering,
            deliveringUnit: ref(5),
            buildingProductionTicks: 3,
            deliveryRally: { rallyPoint: tile(1, 2), rallyNode: { tile: tile(3, 4), onBridge: ref(6) } },
            exitRetryTicks: 90,
            doorStage: FactoryDoorStage.Release,
            nextDoorPollTick: 100,
            doorTimerEndTick: 120,
            doorHold: { isReleased: () => false },
        }),
        fields: [
            { field: 'status', stateKey: 'status', mutate: (t) => (t.status = FactoryStatus.Idle) },
            { field: 'deliveringUnit.id', stateKey: 'deliveringUnit', mutate: (t) => (t.deliveringUnit = ref(7)) },
            { field: 'buildingProductionTicks', stateKey: 'buildingProductionTicks', mutate: (t) => (t.buildingProductionTicks = undefined) },
            { field: 'deliveryRally (absent)', stateKey: 'deliveryRally', mutate: (t) => (t.deliveryRally = undefined) },
            { field: 'deliveryRally.rallyPoint.rx', stateKey: 'rallyPointRx', mutate: (t) => (t.deliveryRally.rallyPoint = tile(9, 2)) },
            { field: 'deliveryRally.rallyPoint.ry', stateKey: 'rallyPointRy', mutate: (t) => (t.deliveryRally.rallyPoint = tile(1, 9)) },
            { field: 'deliveryRally.rallyNode.tile.rx', stateKey: 'rallyNodeRx', mutate: (t) => (t.deliveryRally.rallyNode.tile = tile(9, 4)) },
            { field: 'deliveryRally.rallyNode.tile.ry', stateKey: 'rallyNodeRy', mutate: (t) => (t.deliveryRally.rallyNode.tile = tile(3, 9)) },
            { field: 'deliveryRally.rallyNode (absent)', stateKey: 'rallyNodeRx', mutate: (t) => (t.deliveryRally.rallyNode = undefined) },
            { field: 'deliveryRally.rallyNode.onBridge.id', stateKey: 'rallyNodeOnBridge', mutate: (t) => (t.deliveryRally.rallyNode.onBridge = undefined) },
            { field: 'exitRetryTicks', stateKey: 'exitRetryTicks', mutate: (t) => bump(t, 'exitRetryTicks', -1) },
            { field: 'doorStage', stateKey: 'doorStage', mutate: (t) => (t.doorStage = undefined) },
            { field: 'nextDoorPollTick', stateKey: 'nextDoorPollTick', mutate: (t) => bump(t, 'nextDoorPollTick') },
            { field: 'doorTimerEndTick', stateKey: 'doorTimerEndTick', mutate: (t) => bump(t, 'doorTimerEndTick') },
            { field: 'doorHold (absent)', stateKey: 'doorHold', mutate: (t) => (t.doorHold = undefined) },
            { field: 'doorHold released', stateKey: 'doorHold', mutate: (t) => (t.doorHold = { isReleased: () => true }) },
        ],
    },
    {
        // Task gate-open-close (yr-port 3.5b AC-23, SPEC-GATE-13): the Mission_Open state, the
        // door and the gate timer. xeb5 has no Gate=yes building, so the skirmish pin cannot see it.
        ac: 'AC-2',
        name: 'GateTrait',
        make: () => set(new GateTrait(), {
            mission: Mission.Open,
            status: GateStatus.HoldOpen,
            doorMoving: true,
            doorOpen: true,
            doorStart: 40,
            doorTimeLeft: 39,
            doorDuration: 39,
            timerStart: 41,
            timerTimeLeft: 180,
            timerDuration: 180,
            nextPollTick: 55,
        }),
        fields: [
            { field: 'mission', stateKey: 'mission', mutate: (t) => (t.mission = Mission.Guard) },
            { field: 'status', stateKey: 'status', mutate: (t) => (t.status = GateStatus.StartClose) },
            { field: 'doorMoving', stateKey: 'doorMoving', mutate: (t) => flip(t, 'doorMoving') },
            { field: 'doorOpen', stateKey: 'doorOpen', mutate: (t) => flip(t, 'doorOpen') },
            { field: 'doorStart', stateKey: 'doorStart', mutate: (t) => bump(t, 'doorStart') },
            { field: 'doorTimeLeft', stateKey: 'doorTimeLeft', mutate: (t) => bump(t, 'doorTimeLeft', -1) },
            { field: 'doorDuration', stateKey: 'doorDuration', mutate: (t) => bump(t, 'doorDuration') },
            { field: 'timerStart', stateKey: 'timerStart', mutate: (t) => bump(t, 'timerStart') },
            { field: 'timerTimeLeft', stateKey: 'timerTimeLeft', mutate: (t) => bump(t, 'timerTimeLeft', -1) },
            { field: 'timerDuration', stateKey: 'timerDuration', mutate: (t) => bump(t, 'timerDuration') },
            { field: 'nextPollTick', stateKey: 'nextPollTick', mutate: (t) => bump(t, 'nextPollTick') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'CloakableTrait',
        make: () => set(new CloakableTrait({} as any, 0.5, 5), {
            state: CloakState.Cloaking,
            stage: { value: 2, step: 1, rate: 3, timerStart: 10, timerDuration: 3 },
            delayStart: 7,
            delayDuration: 450,
        }),
        fields: [
            { field: 'state', stateKey: 'state', mutate: (t) => (t.state = CloakState.Cloaked) },
            { field: 'stage.value', stateKey: 'stageValue', mutate: (t) => bump(t.stage, 'value') },
            { field: 'stage.step', stateKey: 'stageStep', mutate: (t) => bump(t.stage, 'step', -2) },
            { field: 'stage.rate', stateKey: 'stageRate', mutate: (t) => bump(t.stage, 'rate') },
            { field: 'stage.timerStart', stateKey: 'stageTimerStart', mutate: (t) => bump(t.stage, 'timerStart') },
            { field: 'stage.timerDuration', stateKey: 'stageTimerDuration', mutate: (t) => bump(t.stage, 'timerDuration') },
            { field: 'delayStart', stateKey: 'delayStart', mutate: (t) => (t.delayStart = undefined) },
            { field: 'delayDuration', stateKey: 'delayDuration', mutate: (t) => bump(t, 'delayDuration') },
            { field: 'cloakableByte', stateKey: 'cloakableByte', mutate: (t) => (t.cloakableByte = true) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'DisguiseTrait',
        make: () => set(new DisguiseTrait(), { isActive: true, holdOffStartTick: 200, holdOffTime: 80, disguisedAs: { rules: { name: 'E1' }, owner: house('Americans') } }),
        fields: [
            { field: 'isActive', stateKey: 'isActive', mutate: (t) => flip(t, 'isActive') },
            // 5.5n R1-1: InfantryBlinkTimer (+0x1E0) as a CDTimer, start frame and length.
            { field: 'holdOffStartTick', stateKey: 'holdOffStartTick', mutate: (t) => bump(t, 'holdOffStartTick') },
            { field: 'holdOffTime', stateKey: 'holdOffTime', mutate: (t) => bump(t, 'holdOffTime') },
            { field: 'disguisedAs.rules.name', stateKey: 'disguisedAs', mutate: (t) => (t.disguisedAs = { rules: { name: 'E2' }, owner: house('Americans') }) },
            { field: 'disguisedAs (absent)', stateKey: 'disguisedAs', mutate: (t) => (t.disguisedAs = undefined) },
            { field: 'disguisedAs.owner.name', stateKey: 'disguisedAsOwner', mutate: (t) => (t.disguisedAs = { rules: { name: 'E1' }, owner: undefined }) },
        ],
    },
    {
        // yr-port 5.5n: the Mirage fake-blink timer (retail DisguiseBlinkTimer +0x1EC) and
        // DisguiseCreationFrame (+0x1DC) are synced state: the scan's roll reads the timer.
        ac: '5.5n AC-9',
        name: 'DisguiseTrait',
        make: () => set(new DisguiseTrait(), { isActive: true, fakeBlinkStartTick: 300, fakeBlinkTime: 15, disguisedAtTick: 120, disguisedAs: { rules: { name: 'TREE01' }, owner: undefined } }),
        fields: [
            { field: 'fakeBlinkStartTick', stateKey: 'fakeBlinkStartTick', mutate: (t) => bump(t, 'fakeBlinkStartTick') },
            { field: 'fakeBlinkTime', stateKey: 'fakeBlinkTime', mutate: (t) => bump(t, 'fakeBlinkTime') },
            { field: 'disguisedAtTick', stateKey: 'disguisedAtTick', mutate: (t) => bump(t, 'disguisedAtTick') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'AutoRepairTrait',
        make: () => set(new AutoRepairTrait(false), { disabled: false, cooldownTicks: 10.5, healLeftover: 0.5 }),
        fields: [
            { field: 'disabled', stateKey: 'disabled', mutate: (t) => flip(t, 'disabled') },
            { field: 'cooldownTicks', stateKey: 'cooldownTicks', mutate: (t) => bump(t, 'cooldownTicks', DBL) },
            { field: 'healLeftover', stateKey: 'healLeftover', mutate: (t) => bump(t, 'healLeftover', DBL) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'BerserkTrait',
        make: () => set(new BerserkTrait({} as any), { remainingTicks: 30, huntTask: {} }),
        fields: [
            { field: 'remainingTicks', stateKey: 'remainingTicks', mutate: (t) => bump(t, 'remainingTicks', -1) },
            { field: 'huntTask (presence)', stateKey: 'huntTask', mutate: (t) => (t.huntTask = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'WarpedOutTrait',
        make: () => set(new WarpedOutTrait({} as any), { remainingTicks: 0, invulnerable: true }),
        fields: [
            { field: 'remainingTicks', stateKey: 'remainingTicks', mutate: (t) => bump(t, 'remainingTicks') },
            // An indefinite warp is POSITIVE_INFINITY, whose ToInt32 is 0: it must not fold as 0.
            { field: 'remainingTicks (infinite)', stateKey: 'remainingTicks', mutate: (t) => (t.remainingTicks = Number.POSITIVE_INFINITY) },
            { field: 'invulnerable', stateKey: 'invulnerable', mutate: (t) => flip(t, 'invulnerable') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'InvulnerableTrait',
        make: () => {
            const trait = new InvulnerableTrait();
            trait.setActiveFor(100, 5, false);
            return set(trait, { tintStage: 3, tintTicks: 4 });
        },
        fields: [
            { field: 'timer.activeTicks', stateKey: 'timer.activeTicks', mutate: (t) => bump(t.timer, 'activeTicks', -1) },
            { field: 'timer.activeFor', stateKey: 'timer.activeFor', mutate: (t) => bump(t.timer, 'activeFor') },
            { field: 'timer.activeSince', stateKey: 'timer.activeSince', mutate: (t) => (t.timer.activeSince = undefined) },
            { field: 'tintStage', stateKey: 'tintStage', mutate: (t) => bump(t, 'tintStage') },
            { field: 'tintTicks', stateKey: 'tintTicks', mutate: (t) => bump(t, 'tintTicks') },
            { field: 'forceShielded', stateKey: 'forceShielded', mutate: (t) => flip(t, 'forceShielded') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'TemporalTrait',
        make: () => set(new TemporalTrait({} as any), {
            attackers: new Set([ref(1), ref(2)]),
            currentTarget: ref(3),
            currentWeapon: { name: 'NeutronRifle' },
            eraseTicks: 500,
        }),
        fields: [
            { field: 'attackers size', stateKey: 'attackers', mutate: (t) => t.attackers.add(ref(4)) },
            { field: 'attackers id', stateKey: 'attackers', mutate: (t) => (t.attackers = new Set([ref(1), ref(9)])) },
            { field: 'currentTarget.id', stateKey: 'currentTarget', mutate: (t) => (t.currentTarget = undefined) },
            { field: 'currentWeapon.name', stateKey: 'currentWeapon', mutate: (t) => (t.currentWeapon = { name: 'ChronoRifle' }) },
            { field: 'eraseTicks', stateKey: 'eraseTicks', mutate: (t) => bump(t, 'eraseTicks', -1) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'ParasiteableTrait',
        make: () => set(new ParasiteableTrait({} as any), { parasite: ref(4), parasiteWeapon: { name: 'SquidGrab' }, damageTickCooldown: 5 }),
        fields: [
            { field: 'parasite.id', stateKey: 'parasite', mutate: (t) => (t.parasite = ref(8)) },
            { field: 'parasiteWeapon.name', stateKey: 'parasiteWeapon', mutate: (t) => (t.parasiteWeapon = { name: 'TerrorBite' }) },
            { field: 'damageTickCooldown', stateKey: 'damageTickCooldown', mutate: (t) => bump(t, 'damageTickCooldown', -1) },
            { field: 'beingBoarded', stateKey: 'beingBoarded', mutate: (t) => flip(t, 'beingBoarded') },
        ],
    },
    ...(['C4ChargeTrait', 'TntChargeTrait', 'DelayedKillTrait'] as const).map((name): TraitCase => ({
        ac: 'AC-2',
        name,
        make: () => {
            const trait: any = name === 'C4ChargeTrait' ? new C4ChargeTrait() : name === 'TntChargeTrait' ? new TntChargeTrait() : new DelayedKillTrait();
            trait.timer.setActiveFor(30, 10);
            return set(trait, { attackerInfo: { obj: ref(7), player: house('Russians') } });
        },
        fields: [
            { field: 'timer.activeTicks', stateKey: 'timer.activeTicks', mutate: (t) => bump(t.timer, 'activeTicks', -1) },
            { field: 'timer.activeFor', stateKey: 'timer.activeFor', mutate: (t) => bump(t.timer, 'activeFor') },
            { field: 'timer.activeSince', stateKey: 'timer.activeSince', mutate: (t) => bump(t.timer, 'activeSince') },
            { field: 'attackerInfo.obj.id', stateKey: 'attacker', mutate: (t) => (t.attackerInfo = { obj: ref(8), player: house('Russians') }) },
        ],
    })),
    {
        ac: 'AC-2',
        name: 'HospitalTrait',
        make: () => set(new HospitalTrait(), { healQueue: [ref(1), ref(2)], unit: ref(1), healTicks: 50 }),
        fields: [
            { field: 'healQueue length', stateKey: 'healQueue', mutate: (t) => t.healQueue.pop() },
            { field: 'healQueue id', stateKey: 'healQueue', mutate: (t) => (t.healQueue[1] = ref(3)) },
            { field: 'unit.id', stateKey: 'unit', mutate: (t) => (t.unit = undefined) },
            { field: 'healTicks', stateKey: 'healTicks', mutate: (t) => bump(t, 'healTicks', -1) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'UnitRepairTrait',
        make: () => set(new UnitRepairTrait(), { status: RepairStatus.Repairing, cooldownTicks: 12.5, lastRepairTickSuccessful: true }),
        fields: [
            { field: 'status', stateKey: 'status', mutate: (t) => (t.status = RepairStatus.Idle) },
            { field: 'cooldownTicks', stateKey: 'cooldownTicks', mutate: (t) => bump(t, 'cooldownTicks', DBL) },
            { field: 'lastRepairTickSuccessful', stateKey: 'lastRepairTickSuccessful', mutate: (t) => flip(t, 'lastRepairTickSuccessful') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'UnitReloadTrait',
        make: () => set(new UnitReloadTrait(), { cooldownTicks: 13.5 }),
        fields: [
            { field: 'cooldownTicks', stateKey: 'cooldownTicks', mutate: (t) => bump(t, 'cooldownTicks', DBL) },
            { field: 'cooldownTicks (absent)', stateKey: 'cooldownTicks', mutate: (t) => (t.cooldownTicks = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'DockableTrait',
        make: () => set(new DockableTrait(), { dock: ref(1), reservedDock: ref(2) }),
        fields: [
            { field: 'dock.id', stateKey: 'dock', mutate: (t) => (t.dock = undefined) },
            { field: 'reservedDock.id', stateKey: 'reservedDock', mutate: (t) => (t.reservedDock = ref(3)) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'RallyTrait',
        make: () => set(new RallyTrait(), { rallyPoint: tile(3, 4) }),
        fields: [
            { field: 'rallyPoint.rx', stateKey: 'rallyPointRx', mutate: (t) => (t.rallyPoint = tile(5, 4)) },
            { field: 'rallyPoint.ry', stateKey: 'rallyPointRy', mutate: (t) => (t.rallyPoint = tile(3, 5)) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'OilDerrickTrait',
        make: () => set(new OilDerrickTrait(), { isActive: true, produceCashCooldown: 100 }),
        fields: [
            { field: 'isActive', stateKey: 'isActive', mutate: (t) => flip(t, 'isActive') },
            { field: 'produceCashCooldown', stateKey: 'produceCashCooldown', mutate: (t) => bump(t, 'produceCashCooldown', -1) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'PoweredTrait',
        make: () => new PoweredTrait({} as any),
        fields: [{ field: 'turnedOn', stateKey: 'turnedOn', mutate: (t) => t.setTurnedOn(false) }],
    },
    {
        ac: 'AC-2',
        name: 'OverpoweredTrait',
        make: () => set(new OverpoweredTrait({} as any), { chargers: new Set([ref(1), ref(2)]) }),
        fields: [
            { field: 'chargers size', stateKey: 'chargers', mutate: (t) => t.chargers.add(ref(3)) },
            { field: 'chargers id', stateKey: 'chargers', mutate: (t) => (t.chargers = new Set([ref(1), ref(4)])) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'RobotControlTrait',
        make: () => set(new RobotControlTrait({} as any), { offline: false }),
        fields: [
            { field: 'offline', stateKey: 'offline', mutate: (t) => flip(t, 'offline') },
            { field: 'shutdownDeferred', stateKey: 'shutdownDeferred', mutate: (t) => flip(t, 'shutdownDeferred') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'SlaveMinerTrait',
        make: () => set(new SlaveMinerTrait(), { slaves: new Set([ref(1), ref(2)]), aboard: 2, respawnTimers: [10, 20], idleTicks: 3, relocating: false, travelState: 1, nextTravelPass: 40 }),
        fields: [
            { field: 'slaves size', stateKey: 'slaves', mutate: (t) => t.slaves.add(ref(3)) },
            { field: 'slaves id', stateKey: 'slaves', mutate: (t) => (t.slaves = new Set([ref(1), ref(4)])) },
            { field: 'firstDeployment', stateKey: 'firstDeployment', mutate: (t) => flip(t, 'firstDeployment') },
            { field: 'aboard', stateKey: 'aboard', mutate: (t) => bump(t, 'aboard') },
            { field: 'respawnTimers length', stateKey: 'respawnTimers', mutate: (t) => t.respawnTimers.pop() },
            { field: 'respawnTimers value', stateKey: 'respawnTimers', mutate: (t) => (t.respawnTimers[1] = 19) },
            { field: 'idleTicks', stateKey: 'idleTicks', mutate: (t) => bump(t, 'idleTicks') },
            { field: 'relocating', stateKey: 'relocating', mutate: (t) => flip(t, 'relocating') },
            { field: 'travelState', stateKey: 'travelState', mutate: (t) => (t.travelState = undefined) },
            { field: 'nextTravelPass', stateKey: 'nextTravelPass', mutate: (t) => bump(t, 'nextTravelPass') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'AirSpawnTrait',
        make: () => set(new AirSpawnTrait(), {
            spawns: [ref(1), ref(2)],
            storage: [ref(2)],
            missileLaunches: [{
                missile: ref(10),
                targetTile: tile(5, 6),
                targetBridge: undefined,
                targetWorldPos: { x: 100.5, y: 0, z: 200 },
                target: { obj: ref(11), tile: tile(5, 6) },
                warhead: { rules: { name: 'V3WH' } },
                damage: 300,
                pauseFrames: 3,
                takeoffPuffTicks: 2,
                lifts: true,
                phaseElapsed: 4,
            }],
            nextRegenTicks: [5, 6],
            nextReloadTicks: 7,
        }),
        fields: [
            { field: 'spawns length', stateKey: 'spawns', mutate: (t) => t.spawns.pop() },
            { field: 'spawns id', stateKey: 'spawns', mutate: (t) => (t.spawns[1] = ref(3)) },
            { field: 'storage length', stateKey: 'storage', mutate: (t) => t.storage.push(ref(1)) },
            { field: 'storage id', stateKey: 'storage', mutate: (t) => (t.storage[0] = ref(1)) },
            { field: 'missileLaunches length', stateKey: 'missileLaunches', mutate: (t) => t.missileLaunches.pop() },
            { field: 'missileLaunch missile.id', stateKey: 'missileLaunches.0.missile', mutate: (t) => (t.missileLaunches[0].missile = ref(12)) },
            { field: 'missileLaunch targetTile.rx', stateKey: 'missileLaunches.0.targetRx', mutate: (t) => (t.missileLaunches[0].targetTile = tile(4, 6)) },
            { field: 'missileLaunch targetTile.ry', stateKey: 'missileLaunches.0.targetRy', mutate: (t) => (t.missileLaunches[0].targetTile = tile(5, 4)) },
            { field: 'missileLaunch targetBridge.id', stateKey: 'missileLaunches.0.targetBridge', mutate: (t) => (t.missileLaunches[0].targetBridge = ref(13)) },
            { field: 'missileLaunch targetWorldPos.x', stateKey: 'missileLaunches.0.targetX', mutate: (t) => bump(t.missileLaunches[0].targetWorldPos, 'x', DBL) },
            { field: 'missileLaunch targetWorldPos.y', stateKey: 'missileLaunches.0.targetY', mutate: (t) => bump(t.missileLaunches[0].targetWorldPos, 'y', DBL) },
            { field: 'missileLaunch targetWorldPos.z', stateKey: 'missileLaunches.0.targetZ', mutate: (t) => bump(t.missileLaunches[0].targetWorldPos, 'z', DBL) },
            { field: 'missileLaunch target.obj.id', stateKey: 'missileLaunches.0.targetObj', mutate: (t) => (t.missileLaunches[0].target = { obj: undefined, tile: tile(5, 6) }) },
            { field: 'missileLaunch warhead name', stateKey: 'missileLaunches.0.warhead', mutate: (t) => (t.missileLaunches[0].warhead = { rules: { name: 'CMislWH' } }) },
            { field: 'missileLaunch damage', stateKey: 'missileLaunches.0.damage', mutate: (t) => bump(t.missileLaunches[0], 'damage') },
            { field: 'missileLaunch pauseFrames', stateKey: 'missileLaunches.0.pauseFrames', mutate: (t) => (t.missileLaunches[0].pauseFrames = undefined) },
            { field: 'missileLaunch takeoffPuffTicks', stateKey: 'missileLaunches.0.takeoffPuffTicks', mutate: (t) => bump(t.missileLaunches[0], 'takeoffPuffTicks') },
            { field: 'missileLaunch lifts', stateKey: 'missileLaunches.0.lifts', mutate: (t) => flip(t.missileLaunches[0], 'lifts') },
            { field: 'missileLaunch phaseElapsed', stateKey: 'missileLaunches.0.phaseElapsed', mutate: (t) => bump(t.missileLaunches[0], 'phaseElapsed') },
            { field: 'nextRegenTicks length', stateKey: 'nextRegenTicks', mutate: (t) => t.nextRegenTicks.pop() },
            { field: 'nextRegenTicks value', stateKey: 'nextRegenTicks', mutate: (t) => (t.nextRegenTicks[0] = 4) },
            { field: 'nextReloadTicks', stateKey: 'nextReloadTicks', mutate: (t) => (t.nextReloadTicks = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'MissileSpawnTrait',
        make: () => set(new MissileSpawnTrait(), { warhead: { rules: { name: 'V3WH' } }, damage: 300, launcher: ref(3), inFlight: false }),
        fields: [
            { field: 'warhead name', stateKey: 'warhead', mutate: (t) => (t.warhead = undefined) },
            { field: 'damage', stateKey: 'damage', mutate: (t) => bump(t, 'damage') },
            { field: 'launcher.id', stateKey: 'launcher', mutate: (t) => (t.launcher = ref(4)) },
            { field: 'inFlight', stateKey: 'inFlight', mutate: (t) => t.markInFlight() },
        ],
    },
    {
        ac: 'AC-2',
        name: 'SpawnLinkTrait',
        make: () => set(new SpawnLinkTrait(), { parent: ref(3) }),
        fields: [{ field: 'parent.id', stateKey: 'parent', mutate: (t) => (t.parent = undefined) }],
    },
    {
        ac: 'AC-2',
        name: 'AirstrikeTrait',
        make: () => set(new AirstrikeTrait(), {
            onMission: true,
            teamDissolveFrame: 10,
            target: ref(20),
            planeRules: { name: 'BPLN' },
            planes: [{
                obj: ref(21), ammo: 0, spendTick: 21, leaveTick: 31, retreating: false, flight: {},
                lane: { fromTile: tile(1, 2), toTile: tile(3, 4), targetTile: tile(5, 6) },
            }],
            retreatSide: 2,
        }),
        fields: [
            { field: 'onMission', stateKey: 'onMission', mutate: (t) => flip(t, 'onMission') },
            { field: 'teamDissolveFrame', stateKey: 'teamDissolveFrame', mutate: (t) => (t.teamDissolveFrame = undefined) },
            { field: 'target.id', stateKey: 'target', mutate: (t) => (t.target = ref(22)) },
            { field: 'planeRules.name', stateKey: 'planeRules', mutate: (t) => (t.planeRules = undefined) },
            { field: 'planes length', stateKey: 'planes', mutate: (t) => t.planes.pop() },
            { field: 'plane obj.id', stateKey: 'planes.0.obj', mutate: (t) => (t.planes[0].obj = ref(23)) },
            { field: 'plane ammo', stateKey: 'planes.0.ammo', mutate: (t) => bump(t.planes[0], 'ammo', -1) },
            { field: 'plane spendTick', stateKey: 'planes.0.spendTick', mutate: (t) => bump(t.planes[0], 'spendTick') },
            { field: 'plane leaveTick', stateKey: 'planes.0.leaveTick', mutate: (t) => bump(t.planes[0], 'leaveTick') },
            { field: 'plane retreating', stateKey: 'planes.0.retreating', mutate: (t) => flip(t.planes[0], 'retreating') },
            { field: 'plane flight (presence)', stateKey: 'planes.0.flight', mutate: (t) => (t.planes[0].flight = undefined) },
            { field: 'plane lane (absent)', stateKey: 'planes.0.laneFromRx', mutate: (t) => (t.planes[0].lane = undefined) },
            { field: 'plane lane.fromTile.rx', stateKey: 'planes.0.laneFromRx', mutate: (t) => (t.planes[0].lane.fromTile = tile(9, 2)) },
            { field: 'plane lane.fromTile.ry', stateKey: 'planes.0.laneFromRy', mutate: (t) => (t.planes[0].lane.fromTile = tile(1, 9)) },
            { field: 'plane lane.toTile.rx', stateKey: 'planes.0.laneToRx', mutate: (t) => (t.planes[0].lane.toTile = tile(9, 4)) },
            { field: 'plane lane.toTile.ry', stateKey: 'planes.0.laneToRy', mutate: (t) => (t.planes[0].lane.toTile = tile(3, 9)) },
            { field: 'plane lane.targetTile.rx', stateKey: 'planes.0.laneTargetRx', mutate: (t) => (t.planes[0].lane.targetTile = tile(9, 6)) },
            { field: 'plane lane.targetTile.ry', stateKey: 'planes.0.laneTargetRy', mutate: (t) => (t.planes[0].lane.targetTile = tile(5, 9)) },
            { field: 'retreatSide', stateKey: 'retreatSide', mutate: (t) => (t.retreatSide = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'TiberiumTreeTrait',
        make: () => set(new TiberiumTreeTrait({ animationProbability: 0.01 }), { ticksSinceLastSpawn: 5 }),
        fields: [{ field: 'ticksSinceLastSpawn', stateKey: 'ticksSinceLastSpawn', mutate: (t) => bump(t, 'ticksSinceLastSpawn') }],
    },
    {
        ac: 'AC-2',
        name: 'TiberiumTrait',
        make: () => new TiberiumTrait({ value: 4 } as any),
        fields: [{ field: 'gameObject.value (the bail count)', stateKey: 'value', mutate: (t) => t.removeBails(1) }],
    },
    {
        ac: 'AC-2',
        name: 'CrashableTrait',
        make: () => set(new CrashableTrait({} as any), { crashingEvtSent: true, crashState: { rollDelta: 3, pitchDelta: 4 }, attackerInfo: { obj: ref(5) } }),
        fields: [
            { field: 'crashingEvtSent', stateKey: 'crashingEvtSent', mutate: (t) => flip(t, 'crashingEvtSent') },
            { field: 'crashState.rollDelta', stateKey: 'rollDelta', mutate: (t) => (t.crashState.rollDelta = undefined) },
            { field: 'crashState.pitchDelta', stateKey: 'pitchDelta', mutate: (t) => bump(t.crashState, 'pitchDelta') },
            { field: 'attackerInfo.obj.id', stateKey: 'attacker', mutate: (t) => (t.attackerInfo = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'HoverBobTrait',
        make: () => set(new HoverBobTrait(), { vz: 1.5, lastFloor: 100, spinning: true, spin: 25 }),
        fields: [
            { field: 'vz', stateKey: 'vz', mutate: (t) => bump(t, 'vz', DBL) },
            { field: 'spinning', stateKey: 'spinning', mutate: (t) => flip(t, 'spinning') },
            { field: 'spin', stateKey: 'spin', mutate: (t) => bump(t, 'spin', -1) },
            { field: 'lastFloor', stateKey: 'lastFloor', mutate: (t) => (t.lastFloor = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'IdleActionTrait',
        make: () => set(new IdleActionTrait(), { cooldownTicks: 30, idle: true }),
        fields: [
            { field: 'cooldownTicks', stateKey: 'cooldownTicks', mutate: (t) => bump(t, 'cooldownTicks', -1) },
            { field: 'cooldownTicks (infinite)', stateKey: 'cooldownTicks', mutate: (t) => (t.cooldownTicks = Number.POSITIVE_INFINITY) },
            { field: 'idle', stateKey: 'idle', mutate: (t) => flip(t, 'idle') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'DockTrait',
        make: () => set(new DockTrait({} as any, {} as any, 2, []), { unitsByDockNumber: [ref(1), undefined], reservedDocks: [undefined, ref(2)] }),
        fields: [
            { field: 'unitsByDockNumber id', stateKey: 'unitsByDockNumber', mutate: (t) => (t.unitsByDockNumber[1] = ref(3)) },
            { field: 'unitsByDockNumber length', stateKey: 'unitsByDockNumber', mutate: (t) => t.unitsByDockNumber.push(undefined) },
            { field: 'reservedDocks id', stateKey: 'reservedDocks', mutate: (t) => (t.reservedDocks[1] = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'MapRadiationTrait',
        make: () => set(new MapRadiationTrait({}, {} as any), {
            radSites: new Map([[tile(1, 2), { radLevel: 100, spread: 3, duration: 100, timeLeft: 93, levelTimer: 8 }]]),
            radLevelByTile: new Map([[tile(1, 2), 50], [tile(2, 2), 30]]),
        }),
        fields: [
            { field: 'radSites size', stateKey: 'radSites', mutate: (t) => t.radSites.set(tile(7, 7), { ...[...t.radSites.values()][0] }) },
            { field: 'radSites tile', stateKey: 'radSites', mutate: (t) => (t.radSites = new Map([[tile(1, 3), { radLevel: 100, spread: 3, duration: 100, timeLeft: 93, levelTimer: 8 }]])) },
            { field: 'radSites radLevel', stateKey: 'radSites', mutate: (t) => bump([...t.radSites.values()][0], 'radLevel', -1) },
            { field: 'radSites spread', stateKey: 'radSites', mutate: (t) => bump([...t.radSites.values()][0], 'spread', -1) },
            { field: 'radSites duration', stateKey: 'radSites', mutate: (t) => bump([...t.radSites.values()][0], 'duration', -1) },
            { field: 'radSites timeLeft', stateKey: 'radSites', mutate: (t) => bump([...t.radSites.values()][0], 'timeLeft', -1) },
            { field: 'radSites levelTimer', stateKey: 'radSites', mutate: (t) => bump([...t.radSites.values()][0], 'levelTimer', -1) },
            { field: 'radLevelByTile size', stateKey: 'radLevelByTile', mutate: (t) => t.radLevelByTile.set(tile(3, 3), 1) },
            { field: 'radLevelByTile tile', stateKey: 'radLevelByTile', mutate: (t) => (t.radLevelByTile = new Map([[tile(1, 2), 50], [tile(2, 3), 30]])) },
            { field: 'radLevelByTile level', stateKey: 'radLevelByTile', mutate: (t) => t.radLevelByTile.set([...t.radLevelByTile.keys()][1], 30 + DBL) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'CrateGeneratorTrait',
        make: () => set(new CrateGeneratorTrait(true), { crates: [{ obj: ref(1), powerup: { type: 2, data: 0.5 }, ticksLeft: 100.5 }] }),
        fields: [
            { field: 'crates length', stateKey: 'crates', mutate: (t) => t.crates.pop() },
            { field: 'crate obj.id', stateKey: 'crates.0.obj', mutate: (t) => (t.crates[0].obj = ref(2)) },
            { field: 'crate powerup.type', stateKey: 'crates.0.powerupType', mutate: (t) => (t.crates[0].powerup = { type: 3, data: 0.5 }) },
            { field: 'crate powerup.data', stateKey: 'crates.0.powerupData', mutate: (t) => (t.crates[0].powerup = { type: 2, data: 0.75 }) },
            { field: 'crate ticksLeft', stateKey: 'crates.0.ticksLeft', mutate: (t) => bump(t.crates[0], 'ticksLeft', DBL) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'g/SuperWeaponsTrait',
        make: () => set(new GameSuperWeaponsTrait(), { effects: [{ type: 1, owner: house('Russians'), tile: tile(5, 6), status: 1 }] }),
        fields: [
            { field: 'effects length', stateKey: 'effects', mutate: (t) => t.effects.pop() },
            { field: 'effect type', stateKey: 'effects.0.type', mutate: (t) => bump(t.effects[0], 'type') },
            { field: 'effect owner.name', stateKey: 'effects.0.owner', mutate: (t) => (t.effects[0].owner = house('Americans')) },
            { field: 'effect tile.rx', stateKey: 'effects.0.tileRx', mutate: (t) => (t.effects[0].tile = tile(4, 6)) },
            { field: 'effect tile.ry', stateKey: 'effects.0.tileRy', mutate: (t) => (t.effects[0].tile = tile(5, 4)) },
            { field: 'effect status', stateKey: 'effects.0.status', mutate: (t) => bump(t.effects[0], 'status') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'GasCloudTrait',
        make: () => {
            const trait = new GasCloudTrait(house('Neutral'));
            set(trait.system, { particles: [makeGasParticle(0), makeGasParticle(1)], nextId: 2 });
            return set(trait, {
                tracked: [{ anim: { spawnsParticle: { name: 'GASPART', image: 'GASPART' }, numParticles: 2, middleOffsetTicks: 20, tile: tile(5, 6), location: { x: 0, y: 0 } }, middleTick: 30, emitted: false }],
            });
        },
        fields: [
            { field: 'system.nextId', stateKey: 'nextId', mutate: (t) => bump(t.system, 'nextId') },
            { field: 'system.particles length', stateKey: 'particles', mutate: (t) => t.system.particles.pop() },
            { field: 'particle id', stateKey: 'particles.1.id', mutate: (t) => (t.system.particles[1] = makeGasParticle(5)) },
            { field: 'particle type.name', stateKey: 'particles.0.type', mutate: (t) => set(t.system.particles[0], { type: { name: 'OTHER', image: 'GASPART', maxDC: 3, startStateAI: 1 } }) },
            { field: 'particle tile.rx', stateKey: 'particles.0.tileRx', mutate: (t) => set(t.system.particles[0], { tile: tile(4, 6) }) },
            { field: 'particle tile.ry', stateKey: 'particles.0.tileRy', mutate: (t) => set(t.system.particles[0], { tile: tile(5, 4) }) },
            { field: 'particle location.x', stateKey: 'particles.0.x', mutate: (t) => bump(t.system.particles[0].location, 'x', DBL) },
            { field: 'particle location.y', stateKey: 'particles.0.y', mutate: (t) => bump(t.system.particles[0].location, 'y', DBL) },
            { field: 'particle velocity.x', stateKey: 'particles.0.vx', mutate: (t) => bump(t.system.particles[0].velocity, 'x', DBL) },
            { field: 'particle velocity.y', stateKey: 'particles.0.vy', mutate: (t) => bump(t.system.particles[0].velocity, 'y', DBL) },
            { field: 'particle speed', stateKey: 'particles.0.speed', mutate: (t) => bump(t.system.particles[0], 'speed', DBL) },
            { field: 'particle remainingEC', stateKey: 'particles.0.remainingEC', mutate: (t) => bump(t.system.particles[0], 'remainingEC', -1) },
            { field: 'particle state', stateKey: 'particles.0.state', mutate: (t) => bump(t.system.particles[0], 'state') },
            { field: 'particle expired', stateKey: 'particles.0.expired', mutate: (t) => flip(t.system.particles[0], 'expired') },
            { field: 'particle remainingDC', stateKey: 'particles.0.remainingDC', mutate: (t) => bump(t.system.particles[0], 'remainingDC', -1) },
            { field: 'tracked length', stateKey: 'tracked', mutate: (t) => t.tracked.pop() },
            { field: 'tracked spawnsParticle.name', stateKey: 'tracked.0.particleType', mutate: (t) => (t.tracked[0].anim = { ...t.tracked[0].anim, spawnsParticle: { name: 'OTHER', image: 'GASPART' } }) },
            { field: 'tracked numParticles', stateKey: 'tracked.0.numParticles', mutate: (t) => bump(t.tracked[0].anim, 'numParticles') },
            { field: 'tracked middleOffsetTicks', stateKey: 'tracked.0.middleOffsetTicks', mutate: (t) => bump(t.tracked[0].anim, 'middleOffsetTicks') },
            { field: 'tracked tile.rx', stateKey: 'tracked.0.tileRx', mutate: (t) => (t.tracked[0].anim.tile = tile(4, 6)) },
            { field: 'tracked tile.ry', stateKey: 'tracked.0.tileRy', mutate: (t) => (t.tracked[0].anim.tile = tile(5, 4)) },
            { field: 'tracked middleTick', stateKey: 'tracked.0.middleTick', mutate: (t) => bump(t.tracked[0], 'middleTick') },
            { field: 'tracked emitted', stateKey: 'tracked.0.emitted', mutate: (t) => flip(t.tracked[0], 'emitted') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'AnimToInfantryTrait',
        make: () => set(new AnimToInfantryTrait(), {
            pending: [{ animName: 'GENDEATH', tile: tile(5, 6), onBridge: false, reservedOnDeck: false, owner: house('Yuri'), ticksLeft: 12, product: ref(9), productOwner: house('Yuri') }],
        }),
        fields: [
            { field: 'pending length', stateKey: 'pending', mutate: (t) => t.pending.pop() },
            { field: 'pending animName', stateKey: 'pending.0.animName', mutate: (t) => (t.pending[0].animName = 'OTHER') },
            { field: 'pending tile.rx', stateKey: 'pending.0.tileRx', mutate: (t) => (t.pending[0].tile = tile(4, 6)) },
            { field: 'pending tile.ry', stateKey: 'pending.0.tileRy', mutate: (t) => (t.pending[0].tile = tile(5, 4)) },
            { field: 'pending onBridge', stateKey: 'pending.0.onBridge', mutate: (t) => flip(t.pending[0], 'onBridge') },
            { field: 'pending reservedOnDeck', stateKey: 'pending.0.reservedOnDeck', mutate: (t) => flip(t.pending[0], 'reservedOnDeck') },
            { field: 'pending owner.name', stateKey: 'pending.0.owner', mutate: (t) => (t.pending[0].owner = house('Russians')) },
            { field: 'pending ticksLeft', stateKey: 'pending.0.ticksLeft', mutate: (t) => bump(t.pending[0], 'ticksLeft', -1) },
            { field: 'pending product.id', stateKey: 'pending.0.product', mutate: (t) => (t.pending[0].product = undefined) },
            { field: 'pending productOwner.name', stateKey: 'pending.0.productOwner', mutate: (t) => (t.pending[0].productOwner = house('Russians')) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'StalemateDetectTrait',
        make: () => set(new StalemateDetectTrait(), { stale: false, countdownTicks: 100, allPlayersCredits: new Map([[house('A'), 500], [house('B'), 700]]) }),
        fields: [
            { field: 'stale', stateKey: 'stale', mutate: (t) => flip(t, 'stale') },
            { field: 'countdownTicks', stateKey: 'countdownTicks', mutate: (t) => bump(t, 'countdownTicks', -1) },
            { field: 'allPlayersCredits size', stateKey: 'allPlayersCredits', mutate: (t) => t.allPlayersCredits.set(house('C'), 0) },
            { field: 'allPlayersCredits player name', stateKey: 'allPlayersCredits', mutate: (t) => (t.allPlayersCredits = new Map([[house('A'), 500], [house('D'), 700]])) },
            { field: 'allPlayersCredits credits', stateKey: 'allPlayersCredits', mutate: (t) => t.allPlayersCredits.set([...t.allPlayersCredits.keys()][1], 699) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'g/RadarTrait',
        make: () => set(new GameRadarTrait(), { activeLightningStrikes: new Map([[house('A'), 1]]) }),
        fields: [
            { field: 'activeLightningStrikes size', stateKey: 'activeLightningStrikes', mutate: (t) => t.activeLightningStrikes.set(house('B'), 1) },
            { field: 'activeLightningStrikes player name', stateKey: 'activeLightningStrikes', mutate: (t) => (t.activeLightningStrikes = new Map([[house('C'), 1]])) },
            { field: 'activeLightningStrikes count', stateKey: 'activeLightningStrikes', mutate: (t) => t.activeLightningStrikes.set([...t.activeLightningStrikes.keys()][0], 2) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'SharedDetectCloakTrait',
        make: () => set(new SharedDetectCloakTrait(), {
            detectors: new Map([[ref(1), { owner: house('A'), tile: tile(2, 3), radius: 8 }]]),
        }),
        fields: [
            { field: 'size', stateKey: 'detectors', mutate: t => t.detectors.clear() },
            { field: 'id', stateKey: 'detectors', mutate: t => ([...t.detectors.keys()][0].id++) },
            { field: 'owner', stateKey: 'detectors', mutate: t => ([...t.detectors.values()][0].owner = house('B')) },
            { field: 'cell', stateKey: 'detectors', mutate: t => ([...t.detectors.values()][0].tile = tile(2, 4)) },
            { field: 'radius', stateKey: 'detectors', mutate: t => ([...t.detectors.values()][0].radius++) },
        ],
    },
    ...([
        ['g/SharedDetectDisguiseTrait', () => new GameSharedDetectDisguiseTrait(), 'detectors'],
        ['p/SharedDetectDisguiseTrait', () => new PlayerSharedDetectDisguiseTrait(), 'objects'],
    ] as const).map(([name, construct, key]): TraitCase => ({
        ac: 'AC-2',
        name,
        make: () => set(construct(), { [key]: new Set([ref(1), ref(2)]) }),
        fields: [
            { field: `${key} size`, stateKey: key, mutate: (t) => t[key].add(ref(3)) },
            { field: `${key} id`, stateKey: key, mutate: (t) => (t[key] = new Set([ref(1), ref(4)])) },
        ],
    })),
    {
        ac: 'AC-2',
        name: 'BridgeTrait',
        make: () => new BridgeTrait({} as any),
        fields: [{ field: 'dominoHandled', stateKey: 'dominoHandled', mutate: (t) => flip(t, 'dominoHandled') }],
    },
    {
        ac: 'AC-2',
        name: 'GapGeneratorTrait',
        make: () => set(new GapGeneratorTrait(10), { refreshTicks: 30 }),
        fields: [{ field: 'refreshTicks', stateKey: 'refreshTicks', mutate: (t) => bump(t, 'refreshTicks', -1) }],
    },
    {
        ac: 'AC-2',
        name: 'GunnerTrait',
        make: () => new GunnerTrait(),
        fields: [{ field: 'lastHadGunner', stateKey: 'lastHadGunner', mutate: (t) => flip(t, 'lastHadGunner') }],
    },
    {
        ac: 'AC-2',
        name: 'UnlandableTrait',
        make: () => new UnlandableTrait(),
        fields: [{ field: 'enabled', stateKey: 'enabled', mutate: (t) => t.setEnabled(false) }],
    },
    {
        ac: 'AC-2',
        name: 'p/RadarTrait',
        make: () => set(new PlayerRadarTrait(), { disabled: false, activeEvents: [{ startTick: 10, tile: tile(5, 6), type: 1 }] }),
        fields: [
            { field: 'disabled', stateKey: 'disabled', mutate: (t) => t.setDisabled(true) },
            { field: 'activeEvents length', stateKey: 'activeEvents', mutate: (t) => t.activeEvents.pop() },
            { field: 'activeEvent startTick', stateKey: 'activeEvents', mutate: (t) => bump(t.activeEvents[0], 'startTick') },
            { field: 'activeEvent tile.rx', stateKey: 'activeEvents', mutate: (t) => (t.activeEvents[0].tile = tile(4, 6)) },
            { field: 'activeEvent tile.ry', stateKey: 'activeEvents', mutate: (t) => (t.activeEvents[0].tile = tile(5, 4)) },
            { field: 'activeEvent type', stateKey: 'activeEvents', mutate: (t) => bump(t.activeEvents[0], 'type') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'MapLightingTrait',
        make: () => {
            const trait = new MapLightingTrait({ ambientChangeRate: 0.5, ambientChangeStep: 0.25 });
            trait.getAmbient().ambient = 1.5;
            return set(trait, { targetAmbient: 0.75, ambientUpdateTicks: 10 });
        },
        fields: [
            { field: 'ambientChangeRate', stateKey: 'ambientChangeRate', mutate: (t) => bump(t, 'ambientChangeRate', DBL) },
            { field: 'ambientChangeStep', stateKey: 'ambientChangeStep', mutate: (t) => bump(t, 'ambientChangeStep', DBL) },
            { field: 'targetAmbient', stateKey: 'targetAmbient', mutate: (t) => bump(t, 'targetAmbient', DBL) },
            { field: 'targetAmbient (absent)', stateKey: 'targetAmbient', mutate: (t) => (t.targetAmbient = undefined) },
            { field: 'ambientUpdateTicks', stateKey: 'ambientUpdateTicks', mutate: (t) => (t.ambientUpdateTicks = undefined) },
            { field: 'mapLighting.ambient', stateKey: 'ambient', mutate: (t) => bump(t.getAmbient(), 'ambient', DBL) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'MapShroudTrait',
        make: () => set(new MapShroudTrait({} as any, {} as any), {
            isCampaign: false,
            revealedToAll: new Set([ref(1)]),
            gapGenerators: new Set([ref(2)]),
            spySatActive: new Set([house('A')]),
            shroudByPlayer: new Map([[house('A'), makeShroud()], [house('B'), makeShroud()]]),
        }),
        fields: [
            { field: 'isCampaign', stateKey: 'isCampaign', mutate: (t) => flip(t, 'isCampaign') },
            { field: 'revealedToAll size', stateKey: 'revealedToAll', mutate: (t) => t.revealedToAll.add(ref(3)) },
            { field: 'revealedToAll id', stateKey: 'revealedToAll', mutate: (t) => (t.revealedToAll = new Set([ref(4)])) },
            { field: 'gapGenerators size', stateKey: 'gapGenerators', mutate: (t) => t.gapGenerators.clear() },
            { field: 'gapGenerators id', stateKey: 'gapGenerators', mutate: (t) => (t.gapGenerators = new Set([ref(5)])) },
            { field: 'spySatActive', stateKey: 'spySatActive', mutate: (t) => t.spySatActive.add(house('B')) },
            { field: 'shroudByPlayer size', stateKey: 'shrouds', mutate: (t) => t.shroudByPlayer.set(house('C'), makeShroud()) },
            { field: 'shroudByPlayer player name', stateKey: 'shrouds', mutate: (t) => (t.shroudByPlayer = new Map([[house('A'), makeShroud()], [house('D'), makeShroud()]])) },
            { field: 'shroud tile', stateKey: 'shrouds', mutate: (t) => ([...t.shroudByPlayer.values()][1].tiles[4] = 1) },
            {
                field: 'shroud temporaryReveals ticks',
                stateKey: 'shrouds',
                mutate: (t) => {
                    const reveals: Map<any, number> = [...t.shroudByPlayer.values()][1].temporaryReveals;
                    reveals.forEach((ticks, coords) => reveals.set(coords, ticks - 1));
                },
            },
            { field: 'shroud temporaryReveals coords', stateKey: 'shrouds', mutate: (t) => ([...t.shroudByPlayer.values()][1].temporaryReveals = new Map([[{ sx: 1, sy: 3 }, 70]])) },
        ],
    },
    // Row 8.2c-2, the seven traits of 8.2c-1's "extend" list: every field read again.
    {
        ac: 'AC-2',
        name: 'DeployerTrait',
        make: () => set(new DeployerTrait({} as any), {
            deployed: true,
            pendingLanding: false,
            deploying: false,
            undeploying: false,
            transitionTicksRemaining: 4,
            deployedUncrushable: true,
            uncrushableTicksRemaining: 3,
            undeployDelay: 30,
            undeployDelayArmed: false,
            transitionDispatched: false,
            deployFireState: 1,
            deployFireDelay: 15,
            fireUpDelay: 2,
            deployWeapon: makeWeapon(),
        }),
        fields: [
            { field: 'deployed', stateKey: 'deployed', mutate: (t) => flip(t, 'deployed') },
            { field: 'pendingLanding', stateKey: 'pendingLanding', mutate: (t) => flip(t, 'pendingLanding') },
            { field: 'deploying', stateKey: 'deploying', mutate: (t) => flip(t, 'deploying') },
            { field: 'undeploying', stateKey: 'undeploying', mutate: (t) => flip(t, 'undeploying') },
            { field: 'transitionTicksRemaining', stateKey: 'transitionTicksRemaining', mutate: (t) => bump(t, 'transitionTicksRemaining') },
            { field: 'deployedUncrushable', stateKey: 'deployedUncrushable', mutate: (t) => flip(t, 'deployedUncrushable') },
            { field: 'uncrushableTicksRemaining', stateKey: 'uncrushableTicksRemaining', mutate: (t) => bump(t, 'uncrushableTicksRemaining') },
            { field: 'undeployDelay', stateKey: 'undeployDelay', mutate: (t) => (t.undeployDelay = undefined) },
            { field: 'undeployDelayArmed', stateKey: 'undeployDelayArmed', mutate: (t) => flip(t, 'undeployDelayArmed') },
            { field: 'transitionDispatched', stateKey: 'transitionDispatched', mutate: (t) => flip(t, 'transitionDispatched') },
            { field: 'deployFireState', stateKey: 'deployFireState', mutate: (t) => bump(t, 'deployFireState') },
            { field: 'deployFireDelay', stateKey: 'deployFireDelay', mutate: (t) => bump(t, 'deployFireDelay') },
            { field: 'fireUpDelay', stateKey: 'fireUpDelay', mutate: (t) => bump(t, 'fireUpDelay') },
            { field: 'deployWeapon name', stateKey: 'deployWeapon', mutate: (t) => (t.deployWeapon.rules = { ...t.deployWeapon.rules, name: 'HashTestGunStage2' }) },
            { field: 'deployWeapon (absent)', stateKey: 'deployWeapon', mutate: (t) => (t.deployWeapon = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'MagnetizedTrait',
        make: () => set(new MagnetizedTrait(), {
            active: true,
            falling: false,
            lifter: ref(5),
            crashRate: 5,
            beamWeapon: makeWeapon(),
            destination: new Vector2(1024.5, 2048),
            victim: ref(6),
        }),
        fields: [
            { field: 'active', stateKey: 'active', mutate: (t) => flip(t, 'active') },
            { field: 'falling', stateKey: 'falling', mutate: (t) => flip(t, 'falling') },
            { field: 'lifter', stateKey: 'lifter', mutate: (t) => (t.lifter = ref(7)) },
            { field: 'crashRate', stateKey: 'crashRate', mutate: (t) => bump(t, 'crashRate', DBL) },
            { field: 'beamWeapon name', stateKey: 'beamWeapon', mutate: (t) => (t.beamWeapon.rules = { ...t.beamWeapon.rules, name: 'HashTestGunStage2' }) },
            { field: 'destination x', stateKey: 'destinationX', mutate: (t) => (t.destination.x += DBL) },
            { field: 'destination y', stateKey: 'destinationY', mutate: (t) => (t.destination.y += DBL) },
            { field: 'destination (absent)', stateKey: 'destination', mutate: (t) => (t.destination = undefined) },
            { field: 'victim', stateKey: 'victim', mutate: (t) => (t.victim = ref(8)) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'DrainableTrait',
        make: () => set(new DrainableTrait({} as any), { drainer: ref(5), powerDrained: false }),
        fields: [
            { field: 'drainer', stateKey: 'drainer', mutate: (t) => (t.drainer = undefined) },
            { field: 'powerDrained', stateKey: 'powerDrained', mutate: (t) => flip(t, 'powerDrained') },
        ],
    },
    {
        ac: 'AC-2',
        name: 'PrismTrait',
        make: () => set(new PrismTrait(), {
            stage: PrismStage.Master,
            countdown: 12,
            supportingCount: 2,
            armedSlot: WeaponType.Primary,
            master: ref(5),
            lastTick: 40,
            chargedUnit: {},
            chargeOwner: {},
        }),
        fields: [
            { field: 'stage', stateKey: 'stage', mutate: (t) => (t.stage = PrismStage.Slave) },
            { field: 'countdown', stateKey: 'countdown', mutate: (t) => bump(t, 'countdown') },
            { field: 'supportingCount', stateKey: 'supportingCount', mutate: (t) => bump(t, 'supportingCount') },
            { field: 'armedSlot', stateKey: 'armedSlot', mutate: (t) => (t.armedSlot = WeaponType.Secondary) },
            { field: 'master', stateKey: 'master', mutate: (t) => (t.master = ref(6)) },
            { field: 'lastTick', stateKey: 'lastTick', mutate: (t) => bump(t, 'lastTick') },
            { field: 'chargedUnit (bound)', stateKey: 'chargeBound', mutate: (t) => (t.chargedUnit = undefined) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'TransportTrait',
        make: () => set(new TransportTrait({} as any), { units: [passenger(5, 50), passenger(6, 60)], loadQueue: [ref(7), ref(8)] }),
        fields: [
            { field: 'units length', stateKey: 'units', mutate: (t) => t.units.pop() },
            { field: 'units entry (the passenger hash, limbo)', stateKey: 'units', mutate: (t) => (t.units[1] = passenger(6, 61)) },
            { field: 'loadQueue length', stateKey: 'loadQueue', mutate: (t) => t.loadQueue.pop() },
            { field: 'loadQueue id', stateKey: 'loadQueue', mutate: (t) => (t.loadQueue[0] = ref(9)) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'OpenToppedTrait',
        make: () => set(new OpenToppedTrait(), {
            gunners: [
                { passenger: ref(5), weapon: makeWeapon(), target: ref(9) },
                { passenger: ref(6), weapon: makeWeapon(), target: undefined },
            ],
        }),
        fields: [
            { field: 'gunners length', stateKey: 'gunners', mutate: (t) => t.gunners.pop() },
            { field: 'gunner passenger', stateKey: 'gunners', mutate: (t) => (t.gunners[0].passenger = ref(7)) },
            { field: 'gunner weapon name', stateKey: 'gunners', mutate: (t) => (t.gunners[1].weapon.rules = { ...t.gunners[1].weapon.rules, name: 'HashTestGunStage2' }) },
            { field: 'gunner weapon cooldownTicks', stateKey: 'gunners', mutate: (t) => bump(t.gunners[1].weapon, 'cooldownTicks') },
            { field: 'gunner weapon burstsLeft', stateKey: 'gunners', mutate: (t) => bump(t.gunners[0].weapon, 'burstsLeft') },
            { field: 'gunner target', stateKey: 'gunners', mutate: (t) => (t.gunners[1].target = ref(10)) },
        ],
    },
    {
        ac: 'AC-2',
        name: 'PowerTrait (player)',
        make: () => {
            const trait = new PlayerPowerTrait({} as any) as any;
            set(trait, { power: 100, rawPower: 150, drain: 80, level: PowerLevel.Normal, blackoutFrames: 0 });
            trait.drainedBuildings.add(ref(5));
            trait.contributionByObject.set(ref(5), { output: 50, drain: 0 });
            trait.contributionByObject.set(ref(6), { output: 100, drain: 80 });
            return trait;
        },
        fields: [
            { field: 'power', stateKey: 'power', mutate: (t) => bump(t, 'power') },
            { field: 'rawPower', stateKey: 'rawPower', mutate: (t) => bump(t, 'rawPower') },
            { field: 'drain', stateKey: 'drain', mutate: (t) => bump(t, 'drain') },
            { field: 'level', stateKey: 'level', mutate: (t) => (t.level = PowerLevel.Low) },
            { field: 'blackoutFrames', stateKey: 'blackoutFrames', mutate: (t) => bump(t, 'blackoutFrames') },
            { field: 'drainedBuildings id', stateKey: 'drainedBuildings', mutate: (t) => (t.drainedBuildings = new Set([ref(6)])) },
            { field: 'contributionByObject size', stateKey: 'contributions', mutate: (t) => t.contributionByObject.set(ref(7), { output: 0, drain: 10 }) },
            { field: 'contribution object', stateKey: 'contributions', mutate: (t) => (t.contributionByObject = new Map([[ref(5), { output: 50, drain: 0 }], [ref(8), { output: 100, drain: 80 }]])) },
            { field: 'contribution output', stateKey: 'contributions', mutate: (t) => (t.contributionByObject.get([...t.contributionByObject.keys()][1]).output += 1) },
            { field: 'contribution drain', stateKey: 'contributions', mutate: (t) => (t.contributionByObject.get([...t.contributionByObject.keys()][0]).drain += 1) },
        ],
    },
];

describe('hash coverage: the rest of the stateful traits (8.2c-2), field by field', () => {
    test('8.2c-2 AC-3: two freshly built equal instances hash equal, and getHash is repeatable', () => {
        for (const row of TABLE_REST) {
            const a = row.make();
            const b = row.make();
            expect({ trait: row.name, equal: hashOf(row.name, a) === hashOf(row.name, b) }).toEqual({ trait: row.name, equal: true });
            expect({ trait: row.name, again: hashOf(row.name, a) }).toEqual({ trait: row.name, again: hashOf(row.name, b) });
            expect({ trait: row.name, state: stateOf(row.name, a) }).toEqual({ trait: row.name, state: stateOf(row.name, b) });
        }
    });

    for (const row of TABLE_REST) {
        for (const field of row.fields) {
            test(`8.2c-2 ${row.ac}: ${row.name}.${field.field} changes the hash`, () => {
                const a = row.make();
                const b = row.make();
                field.mutate(b);
                expect(hashOf(row.name, b)).not.toBe(hashOf(row.name, a));
            });
        }
    }

    test('8.2c-2 AC-4: a listed field change shows in debugGetState at that field\'s key', () => {
        for (const row of TABLE_REST) {
            for (const field of row.fields) {
                const a = row.make();
                const b = row.make();
                field.mutate(b);
                const before = stateAt(stateOf(row.name, a), field.stateKey);
                const after = stateAt(stateOf(row.name, b), field.stateKey);
                expect({ trait: row.name, field: field.field, key: field.stateKey, differs: before !== after, present: before !== '"<absent>"' })
                    .toEqual({ trait: row.name, field: field.field, key: field.stateKey, differs: true, present: true });
            }
        }
    });

    test('8.2c-2 AC-4: debugGetState holds JSON values only, also with an infinite timer', () => {
        const infinite: Array<[string, any]> = [
            ['WarpedOutTrait', set(new WarpedOutTrait({} as any), { remainingTicks: Number.POSITIVE_INFINITY })],
            ['IdleActionTrait', new IdleActionTrait()],
        ];
        for (const [name, trait] of [...TABLE_REST.map((row) => [row.name, row.make()] as [string, any]), ...infinite]) {
            const state = stateOf(name, trait);
            expect({ trait: name, json: JSON.parse(JSON.stringify(state)) }).toEqual({ trait: name, json: state });
        }
    });

    test('8.2c-2: an indefinite warp hashes apart from no warp (POSITIVE_INFINITY folds as 0 through ToInt32)', () => {
        const none = set(new WarpedOutTrait({} as any), { remainingTicks: 0 });
        const forever = set(new WarpedOutTrait({} as any), { remainingTicks: Number.POSITIVE_INFINITY });
        expect(hashOf('WarpedOutTrait', forever)).not.toBe(hashOf('WarpedOutTrait', none));
    });

    test('8.2c-2: pushHashString writes the length, then the code units; undefined writes -1', () => {
        const pushHashString = (mathModule as Record<string, any>).pushHashString;
        expect(typeof pushHashString).toBe('function');
        const out: number[] = [7];
        pushHashString(out, 'AB');
        pushHashString(out, '');
        pushHashString(out, undefined);
        expect(out).toEqual([7, 2, 65, 66, 0, -1]);
    });
});

// ---------------------------------------------------------------------------
// Row 8.2c-3 (task hash-coverage-objects, SPEC-NET-HASHCOV-7): the state outside traits.
// AC-1..AC-5 one case per folded field (an object, a player or a trait), AC-6 the parts fold to
// getHash, AC-7 fresh equal instances, AC-8 a UI-only field stays out, AC-9 the house of a trait.

/** A world object as the hash sees it: an id, a position, an owner by name. */
function placed<T extends object>(obj: T, owner?: string): T {
    return set(obj, {
        id: 5,
        position: { worldPosition: new Vector3(100, 20.5, 300) },
        ...(owner === undefined ? {} : { owner: house(owner) }),
    }) as T;
}

/** The Techno fields every techno row starts from (Techno.ts), fresh per instance. */
const technoFields = () => ({
    baseDefenseUntil: 200,
    transportReturnCell: tile(10, 12),
    guardMode: true,
    guardArea: { tile: tile(3, 4), onBridge: false },
    purchaseValue: 800,
    lastFireTick: 90,
    suppressionTimer: { startTick: 10, timeLeft: 20.5 },
    airstrikeMark: { source: {}, color: [1, 2, 3], tintStage: 1, tintTicks: 4, timerTicks: 100 },
});

const technoCases: FieldCase[] = [
    { field: 'baseDefenseUntil', stateKey: 'fields.baseDefenseUntil', mutate: (t) => (t.baseDefenseUntil = 245) },
    { field: 'transportReturnCell rx', stateKey: 'fields.transportReturnCell', mutate: (t) => (t.transportReturnCell = tile(11, 12)) },
    { field: 'transportReturnCell ry', stateKey: 'fields.transportReturnCell', mutate: (t) => (t.transportReturnCell = tile(10, 13)) },
    { field: 'transportReturnCell (absent)', stateKey: 'fields.transportReturnCell', mutate: (t) => (t.transportReturnCell = undefined) },
    { field: 'owner name', stateKey: 'owner', mutate: (t) => (t.owner = house('Russians')) },
    { field: 'owner (absent)', stateKey: 'owner', mutate: (t) => (t.owner = undefined) },
    { field: 'guardMode', stateKey: 'fields.guardMode', mutate: (t) => flip(t, 'guardMode') },
    { field: 'guardArea (absent)', stateKey: 'fields.guardArea', mutate: (t) => (t.guardArea = undefined) },
    { field: 'guardArea tile rx', stateKey: 'fields.guardArea', mutate: (t) => (t.guardArea = { tile: tile(4, 4), onBridge: false }) },
    { field: 'guardArea tile ry', stateKey: 'fields.guardArea', mutate: (t) => (t.guardArea = { tile: tile(3, 5), onBridge: false }) },
    { field: 'guardArea onBridge', stateKey: 'fields.guardArea', mutate: (t) => (t.guardArea = { tile: tile(3, 4), onBridge: true }) },
    { field: 'purchaseValue', stateKey: 'fields.purchaseValue', mutate: (t) => bump(t, 'purchaseValue') },
    { field: 'lastFireTick', stateKey: 'fields.lastFireTick', mutate: (t) => bump(t, 'lastFireTick') },
    { field: 'suppressionTimer (absent)', stateKey: 'fields.suppressionTimer', mutate: (t) => (t.suppressionTimer = undefined) },
    { field: 'suppressionTimer.startTick', stateKey: 'fields.suppressionTimer', mutate: (t) => bump(t.suppressionTimer, 'startTick') },
    { field: 'suppressionTimer.timeLeft', stateKey: 'fields.suppressionTimer', mutate: (t) => bump(t.suppressionTimer, 'timeLeft', DBL) },
    { field: 'airstrikeMark (absent)', stateKey: 'fields.airstrikeMark', mutate: (t) => (t.airstrikeMark = undefined) },
    { field: 'airstrikeMark.tintStage', stateKey: 'fields.airstrikeMark', mutate: (t) => bump(t.airstrikeMark, 'tintStage') },
    { field: 'airstrikeMark.tintTicks', stateKey: 'fields.airstrikeMark', mutate: (t) => bump(t.airstrikeMark, 'tintTicks') },
    { field: 'airstrikeMark.timerTicks', stateKey: 'fields.airstrikeMark', mutate: (t) => bump(t.airstrikeMark, 'timerTicks', -1) },
];

/** The fields that Infantry, Vehicle and Aircraft share: bridge, zone and the crate bonuses. */
const unitCases: FieldCase[] = [
    { field: 'onBridge', stateKey: 'fields.onBridge', mutate: (t) => flip(t, 'onBridge') },
    { field: 'zone', stateKey: 'fields.zone', mutate: (t) => (t.zone = ZoneType.Water) },
    { field: 'crateBonuses.firepower', stateKey: 'fields.crateFirepower', mutate: (t) => bump(t.crateBonuses, 'firepower', DBL) },
    { field: 'crateBonuses.armor', stateKey: 'fields.crateArmor', mutate: (t) => bump(t.crateBonuses, 'armor', DBL) },
    { field: 'crateBonuses.speed', stateKey: 'fields.crateSpeed', mutate: (t) => bump(t.crateBonuses, 'speed', DBL) },
];

function makeProjectile(): any {
    const projectile: any = placed(new Projectile('HashTestBullet', {} as any, {} as any, {} as any));
    return set(projectile, {
        state: ProjectileState.Travel,
        detonationTimer: 3,
        collisionType: 0,
        direction: 10.5,
        zone: ZoneType.Air,
        isShrapnel: false,
        isNuke: false,
        baseDamageMultiplier: 1,
        veteranDamageMult: 1.5,
        snapToTarget: false,
        targetLockLost: false,
        limboTravelTicks: 2,
        homingTravelDistance: 100.5,
        homingTravelTicks: 4,
        velocity: new Vector3(1, 2, 3),
        fuse: new BulletFuse(new Vector3(0, 0, 0), new Vector3(100, 0, 0), 2),
        sonicVisitedObjects: new Map([[ref(41), new Set([tile(1, 2), tile(2, 2)])]]),
        initialSelfPosition: new Vector3(5, 6, 7),
        target: { obj: ref(42), tile: tile(3, 4) },
        fromWeapon: { rules: { name: 'HashTestGun' } },
        // The backing field: the `fromObject` setter writes veteranDamageMult.
        _fromObject: ref(43),
        // 1.9f: a sub-bullet's parent shooter (retail +0xB0 on a child bullet).
        inheritedOwner: ref(48),
        // 1.9h: the shooter left (died or went into limbo) while the bullet flew.
        ownerExpired: false,
        fromPlayer: house('Americans'),
        maxSpeed: 40,
        initialTileDistToTarget: 6.5,
        homingMoveDir: new Vector3(0, 0, 1),
        aimPoint: new Vector3(9, 9, 9),
        overshootTiles: 1.5,
        lastTargetLockPosition: new Vector3(8, 8, 8),
        speed: 30,
    });
}

const projectileField = (field: string, mutate: (t: any) => void, stateKey = field): FieldCase => ({ field, stateKey: `fields.${stateKey}`, mutate });

function makeBuilding(): any {
    const building: any = placed(new Building('HashTestPower', { cost: 800 } as any, {} as any), 'Americans');
    return set(building, { ...technoFields(), _buildStatus: BuildStatus.Ready, direction: 64, secretProduction: { name: 'HashTestTank' } });
}

function makeProduction(player: Player): Production {
    const production = new Production(player, 10, {}, {}, []);
    production.addQueue(QueueType.Structures, new ProductionQueue(QueueType.Structures, 1, 1));
    const infantry = new ProductionQueue(QueueType.Infantry, 5, 5);
    production.addQueue(QueueType.Infantry, infantry);
    infantry.push({ name: 'E1' }, 2, 200);
    set(infantry.getFirst()!, { creditsSpent: 100, creditsSpentLeftover: 0.5, progress: 0.5 });
    (production as any).buildSpeedModifier = 1;
    production.setPrimaryFactory({ id: 51, rules: { factory: FactoryType.InfantryType } }, {});
    production.incrementFactoryCount(FactoryType.InfantryType);
    production.addVeteranType(FactoryType.UnitType);
    production.addStolenTech(SideType.GDI);
    return production;
}

function makePlayer(): any {
    const player: any = new Player('Americans');
    player.cloakSensors = new CloakSensorMap({
        getMapSize: () => ({ width: 64 }), getByMapCoords: (x, y) => tile(x, y),
    });
    player.credits = 1000;
    set(player, { defeated: false, resigned: false, dropped: false, score: 10, cheerCooldownTicks: 5 });
    player.limitedUnitsBuiltByName.set('HashTestLimited', 1);
    player.production = makeProduction(player);
    return player;
}

const infantryQueue = (t: any) => t.production.getQueue(QueueType.Infantry);
const infantryItem = (t: any) => infantryQueue(t).getFirst();
const productionCase = (field: string, stateKey: string, mutate: (t: any) => void): FieldCase => ({ field: `production ${field}`, stateKey: `production.${stateKey}`, mutate });

const TABLE_OBJECTS: TraitCase[] = [
    {
        ac: 'AC-4',
        name: 'Projectile',
        make: makeProjectile,
        fields: [
            projectileField('state', (t) => (t.state = ProjectileState.Impact)),
            projectileField('detonationTimer', (t) => bump(t, 'detonationTimer', 0.25)),
            projectileField('collisionType', (t) => bump(t, 'collisionType')),
            projectileField('direction', (t) => bump(t, 'direction', DBL)),
            projectileField('zone', (t) => (t.zone = ZoneType.Ground)),
            projectileField('isShrapnel', (t) => flip(t, 'isShrapnel')),
            projectileField('isNuke', (t) => flip(t, 'isNuke')),
            projectileField('baseDamageMultiplier', (t) => bump(t, 'baseDamageMultiplier', DBL)),
            projectileField('veteranDamageMult', (t) => bump(t, 'veteranDamageMult', DBL)),
            projectileField('snapToTarget', (t) => flip(t, 'snapToTarget')),
            projectileField('targetLockLost', (t) => flip(t, 'targetLockLost')),
            projectileField('limboTravelTicks', (t) => bump(t, 'limboTravelTicks')),
            projectileField('homingTravelDistance', (t) => bump(t, 'homingTravelDistance', DBL)),
            projectileField('homingTravelTicks', (t) => bump(t, 'homingTravelTicks')),
            projectileField('velocity.x', (t) => bump(t.velocity, 'x', DBL), 'velocity'),
            projectileField('velocity.y', (t) => bump(t.velocity, 'y', DBL), 'velocity'),
            projectileField('velocity.z', (t) => bump(t.velocity, 'z', DBL), 'velocity'),
            projectileField('fuse (absent)', (t) => (t.fuse = undefined), 'fuse'),
            projectileField('fuse.ticks', (t) => bump(t.fuse, 'ticks'), 'fuse'),
            projectileField('fuse.distance', (t) => bump(t.fuse, 'distance'), 'fuse'),
            projectileField('fuse.location.x', (t) => bump(t.fuse.location, 'x', DBL), 'fuse'),
            projectileField('fuse.location.z', (t) => bump(t.fuse.location, 'z', DBL), 'fuse'),
            projectileField('sonicVisitedObjects size', (t) => t.sonicVisitedObjects.set(ref(44), new Set()), 'sonicVisitedObjects'),
            projectileField('sonicVisitedObjects key id', (t) => (t.sonicVisitedObjects = new Map([[ref(45), new Set([tile(1, 2), tile(2, 2)])]])), 'sonicVisitedObjects'),
            projectileField('sonicVisitedObjects tile', (t) => (t.sonicVisitedObjects = new Map([[ref(41), new Set([tile(1, 2), tile(2, 3)])]])), 'sonicVisitedObjects'),
            projectileField('sonicVisitedObjects set size', (t) => [...t.sonicVisitedObjects.values()][0].add(tile(9, 9)), 'sonicVisitedObjects'),
            projectileField('initialSelfPosition (absent)', (t) => (t.initialSelfPosition = undefined), 'initialSelfPosition'),
            projectileField('initialSelfPosition.y', (t) => bump(t.initialSelfPosition, 'y', DBL), 'initialSelfPosition'),
            projectileField('target.obj.id', (t) => (t.target = { obj: ref(46), tile: tile(3, 4) }), 'targetObj'),
            projectileField('target (cell target)', (t) => (t.target = { obj: undefined, tile: tile(3, 4) }), 'targetObj'),
            projectileField('target.tile.rx', (t) => (t.target = { obj: ref(42), tile: tile(2, 4) }), 'targetRx'),
            projectileField('target.tile.ry', (t) => (t.target = { obj: ref(42), tile: tile(3, 5) }), 'targetRy'),
            projectileField('fromWeapon.rules.name', (t) => (t.fromWeapon = { rules: { name: 'HashTestGun2' } }), 'fromWeapon'),
            projectileField('fromObject id', (t) => (t._fromObject = ref(47)), 'fromObject'),
            projectileField('inheritedOwner id (1.9f AC-14)', (t) => (t.inheritedOwner = ref(49)), 'inheritedOwner'),
            projectileField('inheritedOwner (absent) (1.9f AC-14)', (t) => (t.inheritedOwner = undefined), 'inheritedOwner'),
            projectileField('ownerExpired (1.9h AC-17)', (t) => flip(t, 'ownerExpired'), 'ownerExpired'),
            projectileField('fromPlayer name', (t) => (t.fromPlayer = house('Russians')), 'fromPlayer'),
            projectileField('maxSpeed', (t) => bump(t, 'maxSpeed', DBL)),
            projectileField('maxSpeed (absent)', (t) => (t.maxSpeed = undefined), 'maxSpeed'),
            projectileField('initialTileDistToTarget', (t) => bump(t, 'initialTileDistToTarget', DBL)),
            projectileField('homingMoveDir.x', (t) => bump(t.homingMoveDir, 'x', DBL), 'homingMoveDir'),
            projectileField('homingMoveDir (absent)', (t) => (t.homingMoveDir = undefined), 'homingMoveDir'),
            projectileField('aimPoint.z', (t) => bump(t.aimPoint, 'z', DBL), 'aimPoint'),
            projectileField('overshootTiles', (t) => bump(t, 'overshootTiles', DBL)),
            projectileField('lastTargetLockPosition.y', (t) => bump(t.lastTargetLockPosition, 'y', DBL), 'lastTargetLockPosition'),
            projectileField('speed', (t) => bump(t, 'speed', DBL)),
        ],
    },
    {
        ac: 'AC-1/AC-4',
        name: 'Building',
        make: makeBuilding,
        fields: [
            ...technoCases,
            { field: '_buildStatus', stateKey: 'fields.buildStatus', mutate: (t) => (t._buildStatus = BuildStatus.BuildDown) },
            { field: 'direction', stateKey: 'fields.direction', mutate: (t) => bump(t, 'direction', DBL) },
            { field: 'secretProduction name', stateKey: 'fields.secretProduction', mutate: (t) => (t.secretProduction = { name: 'HashTestTank2' }) },
            { field: 'secretProduction (absent)', stateKey: 'fields.secretProduction', mutate: (t) => (t.secretProduction = undefined) },
        ],
    },
    {
        ac: 'AC-4',
        name: 'Infantry',
        make: () => set(placed(new Infantry('HashTestGI', { cost: 200 } as any, {} as any), 'Americans'), { ...technoFields(), _stance: StanceType.Guard, onBridge: false, zone: ZoneType.Ground }),
        fields: [
            { field: '_stance', stateKey: 'fields.stance', mutate: (t) => (t._stance = StanceType.Deployed) },
            ...unitCases,
            ...technoCases.filter((c) => c.field === 'guardMode'),
        ],
    },
    {
        ac: 'AC-4',
        name: 'Vehicle',
        make: () => set(placed(new Vehicle('HashTestTank', { cost: 900, naval: false } as any, {} as any), 'Americans'), { ...technoFields() }),
        fields: [...unitCases, ...technoCases.filter((c) => c.field === 'lastFireTick')],
    },
    {
        ac: 'AC-4',
        name: 'Aircraft',
        make: () => set(placed(new Aircraft('HashTestPlane', { cost: 1200 } as any, {} as any), 'Americans'), { ...technoFields(), pitch: 10 }),
        fields: [
            ...unitCases,
            { field: 'pitch', stateKey: 'fields.pitch', mutate: (t) => bump(t, 'pitch', DBL) },
        ],
    },
    {
        ac: 'AC-4',
        name: 'Debris',
        make: () => set(placed(new Debris('HashTestDebris', {} as any, {} as any, {} as any)), { age: 3, direction: 90, xySpeed: 2.5, zSpeed: -1.5, zone: ZoneType.Air }),
        fields: [
            { field: 'age', stateKey: 'fields.age', mutate: (t) => bump(t, 'age') },
            { field: 'direction', stateKey: 'fields.direction', mutate: (t) => bump(t, 'direction', DBL) },
            { field: 'xySpeed', stateKey: 'fields.xySpeed', mutate: (t) => bump(t, 'xySpeed', DBL) },
            { field: 'zSpeed', stateKey: 'fields.zSpeed', mutate: (t) => bump(t, 'zSpeed', DBL) },
            { field: 'zone', stateKey: 'fields.zone', mutate: (t) => (t.zone = ZoneType.Water) },
        ],
    },
    {
        ac: 'AC-2/AC-3',
        name: 'Player',
        make: makePlayer,
        fields: [
            { field: 'cloakSensors', stateKey: 'fields.cloakSensors', mutate: t => t.cloakSensors.remove(tile(2, 3), 1) },
            { field: 'credits (fraction)', stateKey: 'credits', mutate: (t) => (t.credits += DBL) },
            { field: 'defeated', stateKey: 'fields.defeated', mutate: (t) => flip(t, 'defeated') },
            { field: 'resigned', stateKey: 'fields.resigned', mutate: (t) => flip(t, 'resigned') },
            { field: 'dropped', stateKey: 'fields.dropped', mutate: (t) => flip(t, 'dropped') },
            { field: 'score', stateKey: 'fields.score', mutate: (t) => bump(t, 'score') },
            { field: 'baseEdge', stateKey: 'fields.baseEdge', mutate: t => bump(t, 'baseEdge') },
            { field: 'cheerCooldownTicks', stateKey: 'fields.cheerCooldownTicks', mutate: (t) => bump(t, 'cheerCooldownTicks', -1) },
            { field: 'limitedUnitsBuiltByName size', stateKey: 'fields.limitedUnitsBuiltByName', mutate: (t) => t.limitedUnitsBuiltByName.set('HashTestLimited2', 1) },
            { field: 'limitedUnitsBuiltByName count', stateKey: 'fields.limitedUnitsBuiltByName', mutate: (t) => t.limitedUnitsBuiltByName.set('HashTestLimited', 2) },
            { field: 'limitedUnitsBuiltByName name', stateKey: 'fields.limitedUnitsBuiltByName', mutate: (t) => (t.limitedUnitsBuiltByName = new Map([['HashTestLimitex', 1]])) },
            { field: 'production (absent)', stateKey: 'production', mutate: (t) => (t.production = undefined) },
            productionCase('buildSpeedModifier', 'buildSpeedModifier', (t) => (t.production.buildSpeedModifier += DBL)),
            productionCase('queues size', 'queues', (t) => t.production.addQueue(QueueType.Ships, new ProductionQueue(QueueType.Ships, 5, 5))),
            productionCase('queue status', 'queues.1.status', (t) => (infantryQueue(t)._status = QueueStatus.OnHold)),
            productionCase('queue maxSize', 'queues.1.maxSize', (t) => bump(infantryQueue(t), '_maxSize')),
            productionCase('queue currentSize', 'queues.1.currentSize', (t) => bump(infantryQueue(t), 'size')),
            productionCase('queue items length', 'queues.1.items', (t) => infantryQueue(t).push({ name: 'E2' }, 1, 300)),
            productionCase('item rules.name', 'queues.1.items.0.name', (t) => (infantryItem(t).rules = { name: 'E3' })),
            productionCase('item quantity', 'queues.1.items.0.quantity', (t) => bump(infantryItem(t), 'quantity')),
            productionCase('item creditsEach', 'queues.1.items.0.creditsEach', (t) => bump(infantryItem(t), 'creditsEach', DBL)),
            productionCase('item creditsSpent', 'queues.1.items.0.creditsSpent', (t) => bump(infantryItem(t), 'creditsSpent', DBL)),
            productionCase('item creditsSpentLeftover', 'queues.1.items.0.creditsSpentLeftover', (t) => bump(infantryItem(t), 'creditsSpentLeftover', DBL)),
            productionCase('item progress', 'queues.1.items.0.progress', (t) => bump(infantryItem(t), 'progress', DBL)),
            productionCase('primaryFactories size', 'primaryFactories', (t) => t.production.setPrimaryFactory({ id: 52, rules: { factory: FactoryType.UnitType } }, {})),
            productionCase('primaryFactories building id', 'primaryFactories', (t) => t.production.setPrimaryFactory({ id: 53, rules: { factory: FactoryType.InfantryType } }, {})),
            productionCase('factoryCounts size', 'factoryCounts', (t) => t.production.incrementFactoryCount(FactoryType.UnitType)),
            productionCase('factoryCounts count', 'factoryCounts', (t) => t.production.incrementFactoryCount(FactoryType.InfantryType)),
            productionCase('veteranTypes', 'veteranTypes', (t) => t.production.addVeteranType(FactoryType.InfantryType)),
            productionCase('stolenTech', 'stolenTech', (t) => t.production.addStolenTech(SideType.Nod)),
        ],
    },
    {
        ac: 'AC-9',
        name: 'MindControllableTrait',
        make: () => set(new MindControllableTrait({} as any), { controller: ref(21), permanent: false, prevOwner: house('Americans') }),
        fields: [{ field: 'prevOwner house', stateKey: 'prevOwner', mutate: (t) => (t.prevOwner = house('Russians')) }],
    },
    ...(['C4ChargeTrait', 'TntChargeTrait', 'DelayedKillTrait'] as const).map((name): TraitCase => ({
        ac: 'AC-9',
        name,
        make: () => {
            const trait: any = name === 'C4ChargeTrait' ? new C4ChargeTrait() : name === 'TntChargeTrait' ? new TntChargeTrait() : new DelayedKillTrait();
            trait.timer.setActiveFor(30, 10);
            return set(trait, { attackerInfo: { obj: ref(7), player: house('Russians'), weapon: { rules: { name: 'HashTestBomb' } } } });
        },
        fields: [
            { field: 'attackerInfo.player name', stateKey: 'attackerPlayer', mutate: (t) => (t.attackerInfo = { ...t.attackerInfo, player: house('Americans') }) },
            { field: 'attackerInfo.player (absent)', stateKey: 'attackerPlayer', mutate: (t) => (t.attackerInfo = { ...t.attackerInfo, player: undefined }) },
            { field: 'attackerInfo.weapon name', stateKey: 'attackerWeapon', mutate: (t) => (t.attackerInfo = { ...t.attackerInfo, weapon: { rules: { name: 'HashTestBomb2' } } }) },
        ],
    })),
    // 1.9f destroyer-info-producers AC-14: the attacker info's destroyer techno, read by the
    // loss-counter path when the held kill goes off.
    {
        ac: '1.9f AC-14',
        name: 'CrashableTrait',
        make: () => set(new CrashableTrait({} as any), { crashingEvtSent: true, crashState: { rollDelta: 3, pitchDelta: 4 }, attackerInfo: { obj: ref(5), destroyer: ref(6) } }),
        fields: [
            { field: 'attackerInfo.destroyer id', stateKey: 'attackerDestroyer', mutate: (t) => (t.attackerInfo = { ...t.attackerInfo, destroyer: ref(9) }) },
            { field: 'attackerInfo.destroyer (absent)', stateKey: 'attackerDestroyer', mutate: (t) => (t.attackerInfo = { ...t.attackerInfo, destroyer: undefined }) },
        ],
    },
    {
        ac: '1.9f AC-14',
        name: 'DelayedKillTrait',
        make: () => {
            const trait: any = new DelayedKillTrait();
            trait.timer.setActiveFor(30, 10);
            return set(trait, { attackerInfo: { obj: ref(7), player: house('Russians'), destroyer: ref(6) } });
        },
        fields: [
            { field: 'attackerInfo.destroyer id', stateKey: 'attackerDestroyer', mutate: (t) => (t.attackerInfo = { ...t.attackerInfo, destroyer: ref(9) }) },
            { field: 'attackerInfo.destroyer (absent)', stateKey: 'attackerDestroyer', mutate: (t) => (t.attackerInfo = { ...t.attackerInfo, destroyer: undefined }) },
        ],
    },
];

describe('hash coverage: the state outside traits (8.2c-3), field by field', () => {
    test('8.2c-3 AC-7: two freshly built equal instances hash equal, and getHash is repeatable', () => {
        for (const row of TABLE_OBJECTS) {
            const a = row.make();
            const b = row.make();
            expect({ row: row.name, equal: hashOf(row.name, a) === hashOf(row.name, b) }).toEqual({ row: row.name, equal: true });
            expect({ row: row.name, again: hashOf(row.name, a) }).toEqual({ row: row.name, again: hashOf(row.name, b) });
            expect({ row: row.name, state: stateOf(row.name, a) }).toEqual({ row: row.name, state: stateOf(row.name, b) });
        }
    });

    for (const row of TABLE_OBJECTS) {
        for (const field of row.fields) {
            test(`8.2c-3 ${row.ac}: ${row.name}.${field.field} changes the hash`, () => {
                const a = row.make();
                const b = row.make();
                field.mutate(b);
                expect(hashOf(row.name, b)).not.toBe(hashOf(row.name, a));
            });
        }
    }

    test('8.2c-3 AC-5: a listed field change shows in debugGetState at that field\'s key', () => {
        for (const row of TABLE_OBJECTS) {
            for (const field of row.fields) {
                const a = row.make();
                const b = row.make();
                field.mutate(b);
                const before = stateAt(stateOf(row.name, a), field.stateKey);
                const after = stateAt(stateOf(row.name, b), field.stateKey);
                expect({ row: row.name, field: field.field, key: field.stateKey, differs: before !== after, present: before !== '"<absent>"' })
                    .toEqual({ row: row.name, field: field.field, key: field.stateKey, differs: true, present: true });
            }
        }
    });

    test('8.2c-3 AC-5: debugGetState holds JSON values only', () => {
        for (const row of TABLE_OBJECTS) {
            const state = stateOf(row.name, row.make());
            expect({ row: row.name, json: JSON.parse(JSON.stringify(state)) }).toEqual({ row: row.name, json: state });
        }
    });

    test('8.2c-3 AC-1: an owner change to another house changes the object hash', () => {
        const a = makeBuilding();
        const b = makeBuilding();
        b.owner = house('Russians');
        expect(b.getHash()).not.toBe(a.getHash());
        expect(b.getHashParts().owner).toBe('Russians');
    });

    test('8.2c-3 AC-6: the fold of getHashParts() equals getHash() for each class and for a player', () => {
        for (const row of TABLE_OBJECTS) {
            const value = row.make();
            if (!(value instanceof Player) && typeof value.getHashParts !== 'function') continue; // a trait row
            for (const mutate of [() => {}, ...row.fields.map((field) => field.mutate)]) {
                const obj = row.make();
                mutate(obj);
                const fold = obj instanceof Player ? foldPlayerParts(obj.getHashParts()) : foldObjectParts(obj.getHashParts());
                expect({ row: row.name, fold }).toEqual({ row: row.name, fold: obj.getHash() });
            }
        }
        const observer = new Player('Observer');
        expect(foldPlayerParts(observer.getHashParts())).toBe(observer.getHash());
        expect(observer.getHashParts().production).toBe(-1);
    });

    test('8.2c-3 AC-8: Building.showWeaponRange (UI) leaves the hash and the state equal', () => {
        const a = makeBuilding();
        const b = makeBuilding();
        b.showWeaponRange = !a.showWeaponRange;
        expect(b.getHash()).toBe(a.getHash());
        expect(b.debugGetState()).toEqual(a.debugGetState());
    });

    test('8.2c-3: the projectile hash reads _fromObject and leaves veteranDamageMult alone', () => {
        const projectile = makeProjectile();
        projectile._fromObject = { id: 43, isDestroyed: false, veteranTrait: { getVeteranDamageMultiplier: () => 9 } };
        projectile.getHash();
        projectile.getHashParts();
        projectile.debugGetState();
        expect(projectile.veteranDamageMult).toBe(1.5);
    });
});

// ---------------------------------------------------------------------------
// Row 8.2c-4 (task hash-coverage-game): the state of the game outside objects and players, and the
// objects in limbo. AC-1/AC-2 one case per folded field, AC-3 the debug state at that field's key,
// AC-4 a limbo object, AC-5 the per-peer fields stay out, AC-6 the parts fold to getHash, AC-7 fresh
// equal games, AC-8 the hash draws no random number, AC-14 the scan over the trigger conditions.
// Row 1.4b-1 (task trigger-walk) AC-19, AC-20: the one timer of each instance (start, duration)
// replaces the per-condition counters of ElapsedTime and RandomDelay.

/** A map event as a condition reads it: `params[1]` holds the value. */
const triggerEvent = (eventIndex: number, value: number | string = 10) => ({ triggerId: '01000000', eventIndex, params: [0, String(value)] });
const hashTrigger = { id: '01000000', name: 'Hash test trigger', houseName: 'Americans' };

/**
 * One instance of each of the ten condition classes that held state before 1.4b-1, in this order (indices below); ElapsedTime
 * and RandomDelay now read the trigger timer and fold nothing. Then the three entry conditions (events 1/59, 25, 26), which
 * store the house of their last hold since 1.4b-2b-2a (retail TEvent+0x54, c:657568), and the zone entry 24 (1.4b-2b-2b).
 * Row 1.4b-2c-1: the DestroyedAll* conditions (4-8) hold no state now (they read the value house's counters), events 15 and 16
 * (2, 3) fold the loss count of `house` that they read, and the four BuildObjectType conditions (14-17, events 19-22) fold
 * its last-built index; `house` is their trigger house.
 */
function makeConditions(house: Player): any[] {
    const conditions = [
        new ElapsedTimeCondition(triggerEvent(0), hashTrigger),
        new RandomDelayCondition(triggerEvent(1), hashTrigger),
        new DestroyedBuildingsCondition(triggerEvent(2), hashTrigger),
        new DestroyedUnitsCondition(triggerEvent(3), hashTrigger),
        new DestroyedAllCondition(triggerEvent(4), hashTrigger),
        new DestroyedAllBuildingsCondition(triggerEvent(5), hashTrigger),
        new DestroyedAllUnitsCondition(triggerEvent(6), hashTrigger),
        new DestroyedAllUnitsLandCondition(triggerEvent(7), hashTrigger),
        new DestroyedAllUnitsNavalCondition(triggerEvent(8), hashTrigger),
        new AmbientLightCondition(triggerEvent(9, 50), hashTrigger, 'below'),
        new EnteredByCondition(triggerEvent(10, -1), hashTrigger),
        new CrossHorizLineCondition(triggerEvent(11, -1), hashTrigger),
        new CrossVertLineCondition(triggerEvent(12, -1), hashTrigger),
        new ZoneEntryCondition(triggerEvent(13, -1), hashTrigger),
        new BuildObjectTypeCondition(triggerEvent(14, 3), hashTrigger, ObjectType.Building),
        new BuildObjectTypeCondition(triggerEvent(15, 3), hashTrigger, ObjectType.Vehicle),
        new BuildObjectTypeCondition(triggerEvent(16, 3), hashTrigger, ObjectType.Infantry),
        new BuildObjectTypeCondition(triggerEvent(17, 3), hashTrigger, ObjectType.Aircraft),
    ];
    for (const index of [2, 3, 14, 15, 16, 17]) {
        conditions[index].init({ getAllPlayers: () => [house] }, house);
    }
    return conditions;
}

/**
 * Two trigger instances (ids that read as numbers, so a debug object keyed by id would reorder
 * them), one global and one local variable, and one pending event, inserted the way
 * UpstreamTakeTriggers.test.ts inserts an instance.
 */
function addTriggers(manager: any, house: Player): void {
    const targets = [ref(40), tile(6, 7)];
    const conditions = makeConditions(house);
    conditions[9].previousAmbient = 0.5;
    manager.triggerInstances.set('01000000', {
        trigger: { id: '01000000', actions: [], tag: { id: '01000002', repeatType: 1 } },
        conditions, targets, attached: new Set(targets), disabled: false, difficultyAllowed: true, finished: false,
        timer: { start: 12, duration: 150 }, mask: 0,
    });
    manager.triggerInstances.set('01000001', {
        trigger: { id: '01000001', actions: [], tag: { id: '01000003', repeatType: 0 } },
        conditions: [new ElapsedTimeCondition(triggerEvent(0), hashTrigger)], targets: [], attached: new Set(), disabled: true, difficultyAllowed: true, finished: false,
        timer: { start: 0, duration: 150 }, mask: 0,
    });
    manager.toggleGlobalVariable('3', true);
    manager.toggleLocalVariable('1', true);
    manager.pendingGameEvents.push({ type: EventType.ObjectDestroy });
}

/** A hospital patient: an infantryman in limbo, out of the world, with its HealthTrait. */
function makePatient(): any {
    const patient: any = set(placed(new Infantry('HashTestGI', { cost: 200 } as any, {} as any)), { ...technoFields(), _stance: StanceType.Guard, onBridge: false, zone: ZoneType.Ground });
    patient.id = 61;
    patient.addTrait(new HealthTrait(125, patient, 0.5, 0.25));
    patient.limboData = { selected: false };
    return patient;
}

/** A dug-in tank: in limbo with keepRendered, so it stays in the world and is hashed there only. */
function makeBunkeredTank(): any {
    const tank: any = set(placed(new Vehicle('HashTestTank', { cost: 900, naval: false } as any, {} as any)), { ...technoFields() });
    tank.id = 62;
    tank.limboData = { selected: false, keepRendered: true, inTankBunker: true };
    return tank;
}

/**
 * A Game with stub collaborators: one player owning a patient in limbo and a bunkered tank,
 * a world holding the tank, two trigger instances, and one queued afterTick entry.
 */
function makeGame(): any {
    const player: any = new Player('Americans');
    const patient = makePatient();
    const tank = makeBunkeredTank();
    player.addOwnedObject(patient);
    player.addOwnedObject(tank);
    const players = [player];
    const game: any = new Game(
        { getAllObjects: () => [tank] }, {}, {}, {}, {}, 'hash-coverage-game', 1_765_670_400_000,
        { gameSpeed: 6, humanPlayers: [], aiPlayers: [] }, 1, { getAll: () => players }, {},
        { getHash: () => 7, debugGetState: () => [] }, { value: 9 }, {}, {},
    );
    game.pendingDepartures = [{ player: 1, deadline: 1200, votes: [{ voter: 2, recipient: 3 }] }];
    addTriggers(game.triggers, player);
    game.afterTick({ run() {} }, 'hash-test-kind', ref(40));
    return game;
}

for (const field of ['attached', 'mask', 'pending change']) {
    test('1.4b-3 AC-24 team tag ' + field, () => {
        const game = makeGame();
        const manager = game.triggers;
        const instance = { ...instanceOf(game), attached: new Set(instanceOf(game).attached) };
        manager.teamTags = [{ tag: instance.trigger.tag, instances: [instance] }];
        const before = game.getHash();
        if (field === 'attached') instance.attached.clear();
        if (field === 'mask') instance.mask ^= 1;
        if (field === 'pending change') manager.tagChanged({ id: 12 }, undefined, instance.trigger.tag);
        expect(game.getHash()).not.toBe(before);
    });
}

const patientOf = (game: any) => game.playerList.getAll()[0].getOwnedObjects(true).find((obj: any) => obj.id === 61);
const instanceOf = (game: any, id = '01000000') => game.triggers.triggerInstances.get(id);
const conditionOf = (game: any, index: number) => instanceOf(game).conditions[index];
const afterTickEntry = (game: any) => game.afterTickCallbacks[0];

interface GameFieldCase {
    field: string;
    stateKey: string;
    mutate(game: any): void;
}

const conditionCase = (index: number, name: string, field: string, mutate: (condition: any) => void): GameFieldCase => ({
    field: `${name}.${field}`,
    stateKey: `triggers.instances.0.conditions.${index}.${field}`,
    mutate: (game) => mutate(conditionOf(game, index)),
});

/**
 * Row 1.4b-2c-1 AC-19: the house values that events 15, 16 and 19-22 read at the walk (the whole-game loss counts,
 * retail house+21640 and +21556; the last-built indexes, +620/+628/+624/+632). Player.getHash leaves them out, so the
 * conditions fold what they read (SPEC-NET-HASHCOV-8).
 */
const HOUSE_READ_CASES: GameFieldCase[] = [
    conditionCase(2, 'DestroyedBuildingsCondition', 'count', (c) => c.player.addUnitsLost(ObjectType.Building, 1)),
    conditionCase(3, 'DestroyedUnitsCondition', 'count', (c) => c.player.addUnitsLost(ObjectType.Aircraft, 1)),
    ...([[14, ObjectType.Building, 'building'], [15, ObjectType.Vehicle, 'vehicle'], [16, ObjectType.Infantry, 'infantry'],
        [17, ObjectType.Aircraft, 'aircraft']] as const).map(([index, type, label]) => ({
        ...conditionCase(index, 'BuildObjectTypeCondition', 'justBuilt',
            (c) => c.player.addUnitsBuilt({ type, index: 5, name: 'HashTestBuilt', buildLimit: 0 }, 1)),
        field: `BuildObjectTypeCondition.justBuilt (${label})`,
    })),
];

const GAME_CASES: Record<'AC-1' | 'AC-2', GameFieldCase[]> = {
    'AC-1': [
        { field: 'AC-16 pendingDepartures', stateKey: 'game.pendingDepartures', mutate: (g) => g.pendingDepartures.push({ player: 4, deadline: 1201, votes: [] }) },
        { field: 'AC-16 pendingDepartures.0.player', stateKey: 'game.pendingDepartures.0.player', mutate: (g) => g.pendingDepartures[0].player++ },
        { field: 'AC-16 pendingDepartures.0.deadline', stateKey: 'game.pendingDepartures.0.deadline', mutate: (g) => g.pendingDepartures[0].deadline++ },
        { field: 'AC-16 pendingDepartures.0.votes', stateKey: 'game.pendingDepartures.0.votes', mutate: (g) => g.pendingDepartures[0].votes.push({ voter: 3, recipient: 2 }) },
        { field: 'AC-16 pendingDepartures.0.votes.0.voter', stateKey: 'game.pendingDepartures.0.votes.0.voter', mutate: (g) => g.pendingDepartures[0].votes[0].voter++ },
        { field: 'AC-16 pendingDepartures.0.votes.0.recipient', stateKey: 'game.pendingDepartures.0.votes.0.recipient', mutate: (g) => g.pendingDepartures[0].votes[0].recipient++ },
        { field: 'countdown ticks', stateKey: 'game.countdownTimer.ticks', mutate: (g) => g.countdownTimer.setSeconds(5) },
        { field: 'countdown running', stateKey: 'game.countdownTimer.running', mutate: (g) => g.countdownTimer.start() },
        { field: 'afterTick queue length', stateKey: 'game.afterTick', mutate: (g) => g.afterTick({ run() {} }, 'hash-test-kind', ref(40)) },
        { field: 'afterTick entry kind', stateKey: 'game.afterTick.0.kind', mutate: (g) => (afterTickEntry(g).kind = 'hash-test-other') },
        { field: 'afterTick entry subject', stateKey: 'game.afterTick.0.subject', mutate: (g) => (afterTickEntry(g).subjectId = 41) },
        { field: 'afterTick entry subject (absent)', stateKey: 'game.afterTick.0.subject', mutate: (g) => (afterTickEntry(g).subjectId = -1) },
    ],
    'AC-2': [
        { field: 'instance disabled', stateKey: 'triggers.instances.0.disabled', mutate: (g) => flip(instanceOf(g), 'disabled') },
        { field: 'instance finished', stateKey: 'triggers.instances.0.finished', mutate: (g) => flip(instanceOf(g), 'finished') },
        // 1.4b-2b-1 trigger-object-raise AC-25: the objects that still hold the tag (retail Tag+0x2C and Object+0x34), which a raise detaches.
        { field: 'instance attached', stateKey: 'triggers.instances.0.attached', mutate: (g) => instanceOf(g).attached.delete(instanceOf(g).targets[0]) },
        // 1.4b-2b-2a trigger-cell-raise AC-25: a cell that holds the tag (retail Cell+0x3C), which the cell detach 0x485250(0) drops.
        { field: 'instance attached (cell)', stateKey: 'triggers.instances.0.attached', mutate: (g) => instanceOf(g).attached.delete(instanceOf(g).targets[1]) },
        // 1.4 trigger-houses AC-17: the house of the last entry event (retail Trigger+0x2C), read by action house 8997.
        { field: 'instance eventHouse', stateKey: 'triggers.instances.0.eventHouse', mutate: (g) => (instanceOf(g).eventHouse = g.getAllPlayers()[0]) },
        // 1.4b-1 trigger-walk AC-19, AC-20: the trigger's one timer (retail Trigger+0x34, +0x3C), read by events 13 and 51.
        { field: 'instance timer start', stateKey: 'triggers.instances.0.timer.start', mutate: (g) => (instanceOf(g).timer = { ...instanceOf(g).timer, start: 13 }) },
        { field: 'instance timer duration', stateKey: 'triggers.instances.0.timer.duration', mutate: (g) => (instanceOf(g).timer = { ...instanceOf(g).timer, duration: 165 }) },
        // 1.4b-2a trigger-raise AC-21: the fired mask (retail Trigger+0x40), one bit per event in walk order.
        { field: 'instance mask', stateKey: 'triggers.instances.0.mask', mutate: (g) => (instanceOf(g).mask = 0b10) },
        { field: 'second instance timer start', stateKey: 'triggers.instances.1.timer.start', mutate: (g) => (instanceOf(g, '01000001').timer = { start: 1, duration: 150 }) },
        { field: 'second instance disabled', stateKey: 'triggers.instances.1.disabled', mutate: (g) => flip(instanceOf(g, '01000001'), 'disabled') },
        // 1.4b-2c-1: events 15, 16 and 19-22 read house values that Player.getHash leaves out (HOUSE_READ_CASES).
        // The DestroyedAll* latches are gone: those conditions write no field (the AC-14 scan below).
        ...HOUSE_READ_CASES,
        conditionCase(9, 'AmbientLightCondition', 'previousAmbient', (c) => bump(c, 'previousAmbient', DBL)),
        conditionCase(9, 'AmbientLightCondition', 'previousAmbient', (c) => (c.previousAmbient = undefined)),
        // 1.4b-2b-2a trigger-cell-raise AC-24, 1.4b-2b-2b trigger-zone-bridge AC-25: the condition entry house (TEvent+0x54),
        // given to the trigger at every hold.
        ...([[10, 'EnteredBy'], [11, 'CrossHorizLine'], [12, 'CrossVertLine'], [13, 'ZoneEntry']] as const).map(([index, name]) => ({
            ...conditionCase(index, `${name}Condition`, 'storedHouse', (c) => (c.storedHouse = { name: 'entering house' })),
            field: `condition entry house (${name}Condition.storedHouse)`,
        })),
        { field: 'global variable value', stateKey: 'triggers.globalVariables', mutate: (g) => g.triggers.toggleGlobalVariable('3', false) },
        // A set to false on an unset slot stores nothing (SPEC-TRIG-24), so the added global is set true.
        { field: 'global variable added', stateKey: 'triggers.globalVariables', mutate: (g) => g.triggers.toggleGlobalVariable('4', true) },
        { field: 'local variable value', stateKey: 'triggers.localVariables', mutate: (g) => g.triggers.toggleLocalVariable('1', false) },
        { field: 'pending event type', stateKey: 'triggers.pendingEvents', mutate: (g) => (g.triggers.pendingGameEvents[0] = { type: EventType.CratePickup }) },
        { field: 'pending event added', stateKey: 'triggers.pendingEvents', mutate: (g) => g.triggers.pendingGameEvents.push({ type: EventType.ObjectDestroy }) },
    ],
};

describe('hash coverage: the game state outside objects and players (8.2c-4), field by field', () => {
    for (const [ac, cases] of Object.entries(GAME_CASES)) {
        for (const field of cases) {
            test(`8.2c-4 ${ac}: Game ${field.field} changes the hash`, () => {
                const a = makeGame();
                const b = makeGame();
                field.mutate(b);
                expect(b.getHash()).not.toBe(a.getHash());
            });
        }
    }

    test('1.4b-2c-1 AC-19: a loss count or a last-built index that a trigger event reads changes the hash; the player hash alone does not', () => {
        for (const field of HOUSE_READ_CASES) {
            const a = makeGame();
            const b = makeGame();
            field.mutate(b);
            const player = (g: any) => g.playerList.getAll()[0].getHash();
            expect({ field: field.field, game: b.getHash() !== a.getHash(), player: player(b) !== player(a) })
                .toEqual({ field: field.field, game: true, player: false });
        }
    });

    test('8.2c-4 AC-3: a listed field change shows in debugGetState at that field\'s key', () => {
        for (const field of [...GAME_CASES['AC-1'], ...GAME_CASES['AC-2']]) {
            const a = makeGame();
            const b = makeGame();
            field.mutate(b);
            const before = stateAt(a.debugGetState(), field.stateKey);
            const after = stateAt(b.debugGetState(), field.stateKey);
            expect({ field: field.field, key: field.stateKey, differs: before !== after, present: before !== '"<absent>"' })
                .toEqual({ field: field.field, key: field.stateKey, differs: true, present: true });
        }
    });

    test('8.2c-4 AC-3: the game debugGetState holds JSON values only, triggers as arrays in Map order', () => {
        const state = makeGame().debugGetState();
        expect(JSON.parse(JSON.stringify(state))).toEqual(state);
        expect(Array.isArray(state.triggers?.instances)).toBe(true);
        expect(state.triggers.instances.map((instance: any) => instance.id)).toEqual(['01000000', '01000001']);
    });

    test('8.2c-4 AC-4: the hit points of a hospital patient in limbo change the hash', () => {
        const a = makeGame();
        const b = makeGame();
        const health = patientOf(b).traits.get(HealthTrait);
        health.setHitPoints(health.getHitPoints() - 25);
        expect(b.getHash()).not.toBe(a.getHash());
        expect(stateAt(b.debugGetState(), 'limbo.0.traits.HealthTrait.hitPoints')).toBe('100');
    });

    test('8.2c-4 AC-4: the limbo member holds the patient once and leaves out the kept-rendered tank, which the world holds', () => {
        const game = makeGame();
        const parts = game.getHashParts();
        expect(parts.limbo?.map((obj: any) => obj.id)).toEqual([61]);
        expect(parts.objects.map((obj: any) => obj.id)).toEqual([62]);
        expect(game.debugGetState().limbo?.map((obj: any) => obj.id)).toEqual([61]);
    });

    test('8.2c-4 AC-5: localResult, savourEndTick, resultFlagTick and countdownTimer.text leave the hash equal', () => {
        const a = makeGame();
        for (const mutate of [
            (g: any) => (g.localResult = 'win'),
            (g: any) => (g.savourEndTick = 300),
            (g: any) => (g.resultFlagTick = 200),
            (g: any) => (g.countdownTimer.text = 'HashTestLabel'),
        ]) {
            const b = makeGame();
            mutate(b);
            expect(b.getHash()).toBe(a.getHash());
        }
    });

    test('8.2c-4 AC-6: the fold of getHashParts() equals getHash() with triggers, a limbo object and afterTick entries', () => {
        const cases = [() => {}, ...GAME_CASES['AC-1'].map((c) => c.mutate), ...GAME_CASES['AC-2'].map((c) => c.mutate)];
        for (const mutate of cases) {
            const game = makeGame();
            mutate(game);
            const parts = game.getHashParts();
            expect({ game: typeof parts.game, triggers: typeof parts.triggers, limbo: parts.limbo?.length })
                .toEqual({ game: 'number', triggers: 'number', limbo: 1 });
            expect(foldGameParts(parts)).toBe(game.getHash());
        }
    });

    test('8.2c-4 AC-7: two freshly built equal games with triggers hash equal, and getHash is repeatable', () => {
        const a = makeGame();
        const b = makeGame();
        expect(b.getHash()).toBe(a.getHash());
        expect(a.getHash()).toBe(a.getHash());
        expect(b.debugGetState()).toEqual(a.debugGetState());
    });

    test('8.2c-4 AC-8: getHash, getHashParts and debugGetState leave the generator and the timers untouched', () => {
        const game = makeGame();
        const lastRandom = game.prng.getLastRandom();
        const timer = { ...instanceOf(game).timer };
        game.getHash();
        game.getHashParts();
        game.debugGetState();
        expect(game.prng.getLastRandom()).toBe(lastRandom);
        expect(instanceOf(game).timer).toEqual(timer);
    });

    test('8.2c-4 step 4: GarrisonTrait.debugGetState shows the firing occupant index', () => {
        const a: any = new GarrisonTrait({} as any, 0.5, 5, {} as any);
        const b: any = new GarrisonTrait({} as any, 0.5, 5, {} as any);
        b.firingOccupantIndex = 2;
        expect(b.getHash()).not.toBe(a.getHash());
        expect(stateAt(b.debugGetState(), 'firingOccupantIndex')).not.toBe(stateAt(a.debugGetState(), 'firingOccupantIndex'));
        expect(stateAt(a.debugGetState(), 'firingOccupantIndex')).toBe('0');
    });

    test('8.2c-4 step 4: TankBunkerTrait.debugGetState shows the state of the dug-in unit', () => {
        const a: any = new TankBunkerTrait({} as any);
        const b: any = new TankBunkerTrait({} as any);
        a.unit = makeBunkeredTank();
        b.unit = makeBunkeredTank();
        b.unit.guardMode = !b.unit.guardMode;
        expect(b.getHash()).not.toBe(a.getHash());
        expect(stateAt(b.debugGetState(), 'unit.fields.guardMode')).not.toBe(stateAt(a.debugGetState(), 'unit.fields.guardMode'));
        expect(stateAt(a.debugGetState(), 'unit.id')).toBe('62');
    });
});

// The coverage scan over the trigger conditions (AC-14): a condition class that writes a field
// outside its constructor and `init` is state the triggers hash must read, so it needs its own
// `getHashFields`, or a CONDITION_EXEMPT entry that says why not.

const CONDITION_DIR = 'trigger/condition';
/** Condition classes that write a field outside setup and still need no `getHashFields`, with the reason. */
const CONDITION_EXEMPT: Record<string, string> = {};

/** Setup members: what they write is fixed by the map and the game at the start, never by play. */
const SETUP_MEMBER = /^(constructor|init)\s*\(/;
/** `this.x =`, `this.x op=`, `this.x++`, `this.x--`, `++this.x`, `--this.x`; not `==`, `===`, `<=`, `>=`. */
const FIELD_WRITE = /\bthis\.([A-Za-z_$][\w$]*)\s*(?:(?:\*\*|<<|>>>|>>|&&|\|\||\?\?|[-+*/%&|^])?=(?!=)|\+\+|--)|(?:\+\+|--)\s*this\.([A-Za-z_$][\w$]*)/g;

/**
 * The fields a class writes in its members other than `constructor` and `init`, sorted. Reads the
 * class source (`Function.prototype.toString`) and splits the body into members by brace depth.
 * ceiling: a brace inside a string literal miscounts the depth; no condition holds one. State kept
 * in a collection (`this.seen.add(…)`, `this.list.push(…)`) or a nested field (`this.x.y = …`) is
 * not a FIELD_WRITE and passes the scan; no condition writes one outside its constructor. Upgrade
 * path: the TypeScript parser over the module file.
 */
function fieldsWrittenOutsideSetup(cls: Function): string[] {
    const source = Function.prototype.toString.call(cls);
    const bodyStart = source.indexOf('{');
    const written = new Set<string>();
    let depth = 0;
    let headerStart = bodyStart + 1;
    let header = '';
    let memberBodyStart = -1;
    for (let i = bodyStart; i < source.length; i++) {
        const char = source[i];
        if (char === '{') {
            depth++;
            if (depth === 2) {
                header = source.slice(headerStart, i).trim();
                memberBodyStart = i;
            }
        } else if (char === '}') {
            depth--;
            if (depth === 1) {
                if (!SETUP_MEMBER.test(header)) {
                    for (const match of source.slice(memberBodyStart, i).matchAll(FIELD_WRITE)) {
                        written.add(match[1] ?? match[2]);
                    }
                }
                headerStart = i + 1;
            }
        } else if (char === ';' && depth === 1) {
            headerStart = i + 1;
        }
    }
    return [...written].sort();
}

/** The condition rule (SPEC-NET-HASHCOV-4 over the trigger conditions); pure, so AC-14 can feed it synthetic classes. */
function scanConditionCoverage(classes: ScannedClass[], exempt: Record<string, string>): CoverageFindings {
    const findings: CoverageFindings = { missing: [], unreasoned: [], stale: [] };
    const seen = new Set<string>();
    for (const { key, cls } of classes) {
        seen.add(key);
        const written = fieldsWrittenOutsideSetup(cls);
        const needsHash = written.length > 0 && !Object.hasOwn(cls.prototype, 'getHashFields');
        const reason = exempt[key];
        if (!needsHash) {
            if (reason !== undefined) findings.stale.push(key);
        } else if (reason === undefined) {
            findings.missing.push(`${key} writes ${written.join(', ')}`);
        } else if (!reason.trim()) {
            findings.unreasoned.push(key);
        }
    }
    for (const key of Object.keys(exempt)) {
        if (!seen.has(key)) findings.stale.push(key);
    }
    return findings;
}

async function collectConditionClasses(): Promise<ScannedClass[]> {
    const classes: ScannedClass[] = [];
    for (const file of traitModules(CONDITION_DIR)) {
        const module = await import(path.join(GAME_DIR, file));
        for (const value of Object.values(module)) {
            if (isClass(value)) classes.push({ key: `${CONDITION_DIR}/${value.name}`, cls: value });
        }
    }
    return classes;
}

describe('hash coverage scan: the trigger conditions (8.2c-4)', () => {
    test('8.2c-4 AC-14: a condition that writes a field outside its constructor and init with no getHashFields fails the scan, by name', () => {
        class SyntheticCountCondition {
            count = 0;
            threshold: number;
            player: unknown;
            constructor() {
                this.threshold = 3;
            }
            init(game: unknown) {
                this.player = game;
            }
            check() {
                if (this.count >= this.threshold) return true;
                this.count++;
                return false;
            }
        }
        class SyntheticResetCondition {
            ticks = 0;
            check() {
                return this.ticks === 0;
            }
            reset() {
                this.ticks = 0;
            }
        }
        class SyntheticHashedCondition {
            count = 0;
            check() {
                this.count += 1;
                return this.count > 2;
            }
            getHashFields(out: number[]) {
                out.push(this.count);
            }
        }
        class SyntheticSetupOnlyCondition {
            threshold = 0;
            target: unknown;
            constructor() {
                this.threshold = 5;
            }
            init(game: unknown) {
                this.target = game;
            }
            check() {
                return this.threshold <= 5 && this.threshold !== 0;
            }
        }
        const classes = [
            { key: 'synthetic/SyntheticCountCondition', cls: SyntheticCountCondition },
            { key: 'synthetic/SyntheticResetCondition', cls: SyntheticResetCondition },
            { key: 'synthetic/SyntheticHashedCondition', cls: SyntheticHashedCondition },
            { key: 'synthetic/SyntheticSetupOnlyCondition', cls: SyntheticSetupOnlyCondition },
        ];
        expect(scanConditionCoverage(classes, {})).toEqual({
            missing: ['synthetic/SyntheticCountCondition writes count', 'synthetic/SyntheticResetCondition writes ticks'],
            unreasoned: [],
            stale: [],
        });
        expect(scanConditionCoverage(classes, { 'synthetic/SyntheticResetCondition': 'reason' }).missing)
            .toEqual(['synthetic/SyntheticCountCondition writes count']);
        expect(scanConditionCoverage(classes, { 'synthetic/SyntheticSetupOnlyCondition': 'stale' }).stale)
            .toEqual(['synthetic/SyntheticSetupOnlyCondition']);
    });

    test('8.2c-4 AC-14: the scan sees the writes of the real conditions, setup excluded', async () => {
        const classes = await collectConditionClasses();
        const written = (name: string) => fieldsWrittenOutsideSetup(classes.find((c) => c.key === `${CONDITION_DIR}/${name}`)!.cls);
        expect(written('AmbientLightCondition')).toEqual(['previousAmbient']);
        // 1.4b-2c-1 trigger-house-levels: events 9, 10, 11, 55, 56 read the value house's counters and 15, 16, 19-22 the
        // trigger house's values at the walk (SPEC-TRIG-119, -120, -54); none keeps a count or a latch of its own.
        for (const name of ['DestroyedBuildingsCondition', 'DestroyedUnitsCondition', 'DestroyedAllCondition', 'DestroyedAllBuildingsCondition',
            'DestroyedAllUnitsCondition', 'DestroyedAllUnitsLandCondition', 'DestroyedAllUnitsNavalCondition', 'BuildObjectTypeCondition']) {
            expect({ name, written: written(name) }).toEqual({ name, written: [] });
        }
        // 1.4b-1 trigger-walk: events 13 and 51 read the trigger's one timer and keep no state of their own.
        expect(written('ElapsedTimeCondition')).toEqual([]);
        expect(written('RandomDelayCondition')).toEqual([]);
        expect(written('LowPowerCondition')).toEqual([]);
        expect(written('ComesNearWaypointCondition')).toEqual([]);
    }, 30_000);

    test('8.2c-4 AC-14: every condition class that writes a field outside setup has its own getHashFields or a reasoned entry', async () => {
        const classes = await collectConditionClasses();
        expect(classes.length).toBeGreaterThan(30);
        expect(scanConditionCoverage(classes, CONDITION_EXEMPT)).toEqual({ missing: [], unreasoned: [], stale: [] });
    }, 30_000);
});
