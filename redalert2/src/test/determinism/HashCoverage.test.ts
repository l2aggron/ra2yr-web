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
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { SuperWeaponsTrait } from '@/game/player/trait/SuperWeaponsTrait';
import { HoverMotion } from '@/game/gameobject/locomotor/HoverLocomotor';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Vector3 } from '@/game/math/Vector3';
import { OrderType } from '@/game/order/OrderType';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { SuperWeaponStatus } from '@/game/SuperWeapon';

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
    // The rest of the stateful traits: row 8.2c-2 (task doc hash-coverage, the 8.2c-2 list).
    'gameobject/trait/GattlingTrait': 'pending 8.2c-2',
    'gameobject/trait/FactoryTrait': 'pending 8.2c-2',
    'gameobject/trait/CloakableTrait': 'pending 8.2c-2',
    'gameobject/trait/DisguiseTrait': 'pending 8.2c-2',
    'gameobject/trait/SubmergibleTrait': 'pending 8.2c-2',
    'gameobject/trait/AutoRepairTrait': 'pending 8.2c-2',
    'gameobject/trait/BerserkTrait': 'pending 8.2c-2',
    'gameobject/trait/WarpedOutTrait': 'pending 8.2c-2',
    'gameobject/trait/InvulnerableTrait': 'pending 8.2c-2',
    'gameobject/trait/TemporalTrait': 'pending 8.2c-2',
    'gameobject/trait/ParasiteableTrait': 'pending 8.2c-2',
    'gameobject/trait/C4ChargeTrait': 'pending 8.2c-2',
    'gameobject/trait/TntChargeTrait': 'pending 8.2c-2',
    'gameobject/trait/DelayedKillTrait': 'pending 8.2c-2',
    'gameobject/trait/HospitalTrait': 'pending 8.2c-2',
    'gameobject/trait/UnitRepairTrait': 'pending 8.2c-2',
    'gameobject/trait/UnitReloadTrait': 'pending 8.2c-2',
    'gameobject/trait/DockableTrait': 'pending 8.2c-2',
    'gameobject/trait/RallyTrait': 'pending 8.2c-2',
    'gameobject/trait/OilDerrickTrait': 'pending 8.2c-2',
    'gameobject/trait/PoweredTrait': 'pending 8.2c-2',
    'gameobject/trait/OverpoweredTrait': 'pending 8.2c-2',
    'gameobject/trait/RobotControlTrait': 'pending 8.2c-2',
    'gameobject/trait/SlaveMinerTrait': 'pending 8.2c-2',
    'gameobject/trait/AirSpawnTrait': 'pending 8.2c-2',
    'gameobject/trait/MissileSpawnTrait': 'pending 8.2c-2',
    'gameobject/trait/SpawnLinkTrait': 'pending 8.2c-2',
    'gameobject/trait/AirstrikeTrait': 'pending 8.2c-2',
    'gameobject/trait/PsychicDetectorTrait': 'pending 8.2c-2',
    'gameobject/trait/TiberiumTreeTrait': 'pending 8.2c-2',
    'gameobject/trait/TiberiumTrait': 'pending 8.2c-2',
    'gameobject/trait/WallTrait': 'pending 8.2c-2',
    'gameobject/trait/CabHutTrait': 'pending 8.2c-2',
    'gameobject/trait/CrashableTrait': 'pending 8.2c-2',
    'gameobject/trait/HoverBobTrait': 'pending 8.2c-2',
    'gameobject/trait/IdleActionTrait': 'pending 8.2c-2',
    'gameobject/trait/DockTrait': 'pending 8.2c-2',
    'trait/MapRadiationTrait': 'pending 8.2c-2',
    'trait/CrateGeneratorTrait': 'pending 8.2c-2',
    'trait/SuperWeaponsTrait': 'pending 8.2c-2',
    'trait/GasCloudTrait': 'pending 8.2c-2',
    'trait/AnimToInfantryTrait': 'pending 8.2c-2',
    'trait/StalemateDetectTrait': 'pending 8.2c-2',
    'trait/RadarTrait': 'pending 8.2c-2',
    'trait/SharedDetectCloakTrait': 'pending 8.2c-2, not on the planner list: the detectors set',
    // Stateful, and missing from the planner's 8.2c-2 list: held for the same row.
    'gameobject/trait/BridgeTrait': 'pending 8.2c-2, not on the planner list: dominoHandled (needsImageUpdate is render)',
    'gameobject/trait/GapGeneratorTrait': 'pending 8.2c-2, not on the planner list: refreshTicks',
    'gameobject/trait/GunnerTrait': 'pending 8.2c-2, not on the planner list: lastHadGunner',
    'gameobject/trait/UnlandableTrait': 'pending 8.2c-2, not on the planner list: enabled',
    'player/trait/RadarTrait': 'pending 8.2c-2, not on the planner list: disabled, activeEvents',
    'player/trait/SharedDetectDisguiseTrait': 'pending 8.2c-2, not on the planner list: the objects set',
    'trait/SharedDetectDisguiseTrait': 'pending 8.2c-2, not on the planner list: the detectors set',
    'trait/MapLightingTrait': 'pending 8.2c-2, not on the planner list: the ambient target and its timer',
    'trait/MapShroudTrait': 'pending 8.2c-2, not on the planner list: the shroud per player',
    'trait/ProductionTrait': 'pending 8.2c-2, not on the planner list: availableObjectRules, speedCheat',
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
            { field: 'specialWeaponIndex', stateKey: 'specialWeaponIndex', mutate: (t) => bump(t, 'specialWeaponIndex') },
            { field: 'primary (absent)', stateKey: 'primary', mutate: (t) => (t.primaryWeapon = undefined) },
            { field: 'secondary (absent)', stateKey: 'secondary', mutate: (t) => (t.secondaryWeapon = undefined) },
        ],
    },
    {
        ac: 'AC-5',
        name: 'AttackTrait',
        make: () => set(new AttackTrait({} as any, {} as any), {
            disabled: false,
            attackState: 2,
            currentTarget: { obj: ref(11), tile: { rx: 5, ry: 6 } },
            passiveScanCooldownTicks: 3,
            retaliateTarget: ref(12),
            crushOverrideTarget: ref(13),
            overrideAttacker: ref(14),
            distributedFireHistory: new Map([[ref(15), 40], [ref(16), 50]]),
        }),
        fields: [
            { field: 'disabled', stateKey: 'disabled', mutate: (t) => flip(t, 'disabled') },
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
                disabled: false,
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
            { field: 'disabled', stateKey: 'disabled', mutate: (t) => flip(t, 'disabled') },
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
            return set(new UnitOrderTrait({} as any), {
                orders,
                queuedOrders: new Set([orders[1]]),
                tasks: [{ status: TaskStatus.Running }, { status: TaskStatus.NotStarted }],
                waypointPath: { waypoints: [{}, {}] },
            });
        },
        fields: [
            { field: 'orders length', stateKey: 'orders', mutate: (t) => t.orders.push({ orderType: OrderType.Move }) },
            { field: 'orders orderType', stateKey: 'orders', mutate: (t) => (t.orders[0].orderType = OrderType.Attack) },
            { field: 'queuedOrders size', stateKey: 'queuedOrders', mutate: (t) => t.queuedOrders.add(t.orders[0]) },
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
