import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { AirSpawnTrait } from '@/game/gameobject/trait/AirSpawnTrait';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { Weapon } from '@/game/Weapon';
import { EventType } from '@/game/event/EventType';
import { MissileSpawnTrait } from '@/game/gameobject/trait/MissileSpawnTrait';

/** Stock AuxSound1 of the three missile types (rulesmd.ini). */
const STOCK_AUX_SOUND: Record<string, string> = { CMISL: 'BoomerAttack1', V3ROCKET: 'V3Attack', DMISL: 'DreadnoughtAttack' };

// Task yr-boomer-cruise-missile. RulesClass holds three inline RocketStructs
// (V3Rocket +0x4B0, DMisl +0x4E4, CMisl +0x518) and every site that needs one
// repeats the same three-way chain on the missile's own AircraftTypeClass, with
// DMisl last as the fallback (RocketLocomotionClass::Process @0x6622C0:57-66,
// Move_To @0x6632E0:9-16, Explode @0x663030:24-45). State 6 - the vertical lift
// - is entered by the cruise missile alone.

/** rulesmd.ini:157-169, 172-184 and 187-199, verbatim. */
const GENERAL_MISSILE_KEYS = `V3RocketPauseFrames=0    ; How many frames the rocket pauses on the launcher before tilting
V3RocketTiltFrames=60    ; How many frames it takes for the V3 rocket to tilt to firing position
V3RocketPitchInitial=0.21; Starting pitch of the rocket before tilting up (0=horizontal,1=vertical)
V3RocketPitchFinal=0.5   ; Ending pitch of the rocket after tilting up; now it fires
V3RocketTurnRate=0.05    ; Pitch maneuverability of rocket in air.  Adjust by trial and error.
V3RocketRaiseRate=1		;GEF How much the missile will raise each turn on the launcher (for Cruise Missile only)
V3RocketAcceleration=0.4 ; This much is added to the rocket's velocity each frame during launch
V3RocketAltitude=768     ; Cruising altitude in leptons: at this height rocket BEGINS leveling off
V3RocketDamage=200       ; Exploding V3 does this much damage (at center of explosion, presumably).
V3RocketEliteDamage=400       ; Exploding V3 does this much damage (at center of explosion, presumably).
V3RocketBodyLength=256   ; The body of the rocket is this many leptons long
V3RocketLazyCurve=yes    ; The rocket's path is a big, lazy curve.  V3 yes.  DMisl no.
V3RocketType=V3ROCKET
DMislPauseFrames=20   ; How many frames the rocket pauses on the launcher before tilting
DMislTiltFrames=60    ; How many frames it takes for the missile to tilt to firing position
DMislPitchInitial=0   ; Starting pitch of the missile before tilting up (0=horizontal,1=vertical)
DMislPitchFinal=0.5   ; Ending pitch of the missile after tilting up; now it fires
DMislTurnRate=0.08    ; Pitch maneuverability of missile in air.  Adjust by trial and error.
DMislRaiseRate=1		;GEF How much the missile will raise each turn on the launcher (for Cruise Missile only)
DMislAcceleration=0.8 ; This much is added to the missile's velocity each frame during launch
DMislAltitude=768     ; Cruising altitude in leptons: at this height missile BEGINS leveling off
DMislDamage=300       ; Exploding DMisl does this much damage (at center of explosion, presumably).
DMislEliteDamage=600       ; Exploding DMisl does this much damage (at center of explosion, presumably).
DMislBodyLength=128   ; The body of the rocket is this many leptons long
DMislLazyCurve=no     ; The rocket's path is a big, lazy curve.  V3 yes.  DMisl no.
DMislType=DMISL
CMislPauseFrames=20   ; How many frames the rocket pauses on the launcher before tilting
CMislTiltFrames=100    ; How many frames it takes for the missile to tilt (or lift) to firing position
CMislPitchInitial=1   ; Starting pitch of the missile before tilting up (0=horizontal,1=vertical)
CMislPitchFinal=1.0   ; Ending pitch of the missile after tilting up; now it fires
CMislTurnRate=0.10    ; Pitch maneuverability of missile in air.  Adjust by trial and error.
CMislRaiseRate=1		;GEF How much the missile will raise each turn on the launcher (for Cruise Missile only)
CMislAcceleration=1.0 ; This much is added to the missile's velocity each frame during launch
CMislAltitude=768     ; Cruising altitude in leptons: at this height missile BEGINS leveling off
CMislDamage=200       ; Exploding CMisl does this much damage (at center of explosion, presumably).
CMislEliteDamage=250       ; Exploding CMisl does this much damage (at center of explosion, presumably).
CMislBodyLength=128   ; The body of the rocket is this many leptons long
CMislLazyCurve=no     ; The rocket's path is a big, lazy curve.  V3 yes.  DMisl no. CMisl no.
CMislType=CMISL`;

/** rulesmd.ini:819-824, verbatim. */
const COMBAT_DAMAGE_WARHEADS = `V3Warhead=V3WH       ; this is the warhead on a V3 Rocket
DMislWarhead=DMISLWH ; this is the warhead on a DredMissile
V3EliteWarhead=V3EWH       ; this is the warhead on a V3 Rocket when the launcher is elite
DMislEliteWarhead=DMISLEWH ; this is the warhead on a DredMissile when the launcher is elite
CMislWarhead=CMISLWH ; this is the warhead on a DredMissile
CMislEliteWarhead=CMISLEWH ; this is the warhead on a DredMissile when the launcher is elite`;

/** The [General] keys GeneralRules refuses to default. */
const GENERAL_REQUIRED = [
    'ParadropPlane=PDPLANE',
    'PrerequisitePower=GAPOWR',
    'PrerequisiteFactory=GAWEAP',
    'PrerequisiteBarracks=GAPILE',
    'PrerequisiteRadar=GAAIRC',
    'PrerequisiteTech=GATECH',
    'PrerequisiteProc=GAREFN',
].join('\n');

function readRules() {
    const ini = new IniFile('[General]\n' + GENERAL_REQUIRED + '\n' + GENERAL_MISSILE_KEYS + '\n' +
        '[CombatDamage]\n' + COMBAT_DAMAGE_WARHEADS + '\n');
    const general = new GeneralRules();
    general.readIni(ini.getSection('General') as any);
    const combatDamage = new CombatDamageRules().readIni(ini.getSection('CombatDamage') as any);
    return { ini, general, combatDamage };
}

/**
 * A spawned missile: only what AirSpawnTrait touches. `position.worldPosition.y`
 * is the engine's vertical axis, and vertical leptons go into it one for one
 * (ObjectPosition.moveByLeptons3, MissileLocomotor's cruise altitude).
 */
function fakeMissile(name: string) {
    const worldPosition = { x: 0, y: 512, z: 0, clone() { return { x: this.x, y: this.y, z: this.z }; } };
    const tasks: any[] = [];
    return {
        name,
        tasks,
        isDestroyed: false,
        pitch: 0,
        direction: 0,
        ammo: 1,
        limboData: undefined as any,
        tile: { rx: 3, ry: 4, z: 0 },
        rules: { missileSpawn: true, auxSound1: STOCK_AUX_SOUND[name] as string | undefined },
        position: {
            worldPosition,
            setAbsoluteElevationWorld(elevation: number) {
                worldPosition.y = elevation;
            },
        },
        unitOrderTrait: { addTask: (task: any) => tasks.push(task) },
        missileSpawnTrait: Object.assign(new MissileSpawnTrait(), {
            damage: undefined as number | undefined,
            warhead: undefined as any,
            launcher: undefined as any,
            setDamage(damage: number) { this.damage = damage; return this; },
            setWarhead(warhead: any) { this.warhead = warhead; return this; },
            setLauncher(launcher: any) { this.launcher = launcher; return this; },
        }),
    };
}

type FakeMissile = ReturnType<typeof fakeMissile>;

function fakeWorld(general: GeneralRules, combatDamage: CombatDamageRules, aircraftType: any) {
    const requestedWarheads: string[] = [];
    const dispatched: any[] = [];
    return {
        requestedWarheads,
        dispatched,
        events: { dispatch: (event: any) => dispatched.push(event) },
        rules: {
            general,
            combatDamage,
            getObject: () => aircraftType,
            getWarhead: (name: string) => {
                requestedWarheads.push(name);
                return { name };
            },
        },
        createUnitForPlayer: () => fakeMissile(aircraftType.name),
        map: { getTileZone: () => 0 },
        unspawnObject: () => {},
    };
}

/** [BSUB] Spawns=CMISL SpawnsNumber=2, or the V3/Dreadnought shape of the same. */
function fakeLauncher(spawns: string, isElite: boolean) {
    return {
        rules: { spawns, spawnsNumber: 2, spawnRegenRate: 0, spawnReloadRate: 0 },
        owner: { name: 'YuriCountry' },
        veteranTrait: { isElite: () => isElite },
    };
}

function fakeTarget() {
    const tile = { rx: 5, ry: 5, z: 0 };
    return {
        tile,
        obj: undefined,
        getBridge: () => undefined,
        getWorldCoords: () => ({ clone: () => ({ x: 0, y: 0, z: 0 }) }),
    };
}

function fireSecondary(missileType: string, isElite: boolean = false, mutate?: (general: GeneralRules) => void) {
    const { general, combatDamage } = readRules();
    mutate?.(general);
    const aircraftType = { name: missileType, missileSpawn: true };
    const world = fakeWorld(general, combatDamage, aircraftType);
    const launcher = fakeLauncher(missileType, isElite);
    const trait = new AirSpawnTrait();
    (trait as any)[NotifySpawn.onSpawn](launcher, world);
    const missile: FakeMissile = trait.prepareLaunch(launcher, fakeTarget(), world);
    return { trait, world, launcher, missile, general, combatDamage };
}

function tick(trait: AirSpawnTrait, launcher: any, world: any, count: number) {
    for (let i = 0; i < count; i++) {
        (trait as any)[NotifyTick.onTick](launcher, world);
    }
}

describe('the CMisl rocket struct (AC-1)', () => {
    test('the CMisl* [General] keys parse, RaiseRate included, and the warhead pair sits in [CombatDamage]', () => {
        const { ini, general, combatDamage } = readRules();

        expect(general.cMisl.pauseFrames).toBe(20);
        expect(general.cMisl.tiltFrames).toBe(100);
        expect(general.cMisl.pitchInitial).toBe(1);
        expect(general.cMisl.pitchFinal).toBe(1);
        expect(general.cMisl.turnRate).toBeCloseTo(0.1);
        expect(general.cMisl.raiseRate).toBe(1);
        expect(general.cMisl.acceleration).toBe(1);
        expect(general.cMisl.altitude).toBe(768);
        expect(general.cMisl.damage).toBe(200);
        expect(general.cMisl.eliteDamage).toBe(250);
        expect(general.cMisl.bodyLength).toBe(128);
        expect(general.cMisl.lazyCurve).toBe(false);
        expect(general.cMisl.type).toBe('CMISL');

        // The same 13 keys under the other two prefixes, RaiseRate included -
        // neither struct read it before.
        expect(general.v3Rocket.type).toBe('V3ROCKET');
        expect(general.v3Rocket.raiseRate).toBe(1);
        expect(general.v3Rocket.lazyCurve).toBe(true);
        expect(general.dMisl.type).toBe('DMISL');
        expect(general.dMisl.raiseRate).toBe(1);
        expect(general.dMisl.tiltFrames).toBe(60);

        expect(combatDamage.cMislWarhead).toBe('CMISLWH');
        expect(combatDamage.cMislEliteWarhead).toBe('CMISLEWH');
        // Right section, both ways round: retail reads the flight keys from
        // [General] and the warhead pair from [CombatDamage].
        expect(ini.getSection('General')!.getString('CMislWarhead')).toBe('');
        expect(ini.getSection('CombatDamage')!.getString('CMislTiltFrames')).toBe('');
    });
});

describe('picking a rocket struct (AC-2, AC-3)', () => {
    test('CMislType selects the CMisl struct', () => {
        const { general } = readRules();
        expect(general.getMissileRules('CMISL')).toBe(general.cMisl);
        expect(general.getMissileRules('V3ROCKET')).toBe(general.v3Rocket);
        expect(general.getMissileRules('DMISL')).toBe(general.dMisl);
    });

    test('an unknown missile type falls back to DMisl instead of throwing', () => {
        const { general } = readRules();
        expect(general.getMissileRules('NOSUCH')).toBe(general.dMisl);
    });
});

describe('the Boomer secondary (AC-4, AC-6)', () => {
    test('a Spawns=CMISL launcher fires without an error and gets a missile', () => {
        const { trait, missile, launcher, world } = fireSecondary('CMISL');
        expect(missile).toBeDefined();
        expect(missile.name).toBe('CMISL');
        expect(trait.isLaunchingMissiles()).toBe(true);
        expect(() => tick(trait, launcher, world, 1)).not.toThrow();
    });

    test('a non-elite Boomer detonates CMislWarhead for CMislDamage', () => {
        const { world, missile, launcher } = fireSecondary('CMISL');
        expect(world.requestedWarheads).toEqual(['CMISLWH']);
        expect(missile.missileSpawnTrait.warhead.rules.name).toBe('CMISLWH');
        expect(missile.missileSpawnTrait.damage).toBe(200);
        // SpawnerIsElite is the launcher's veterancy, not the missile's.
        expect(missile.missileSpawnTrait.launcher).toBe(launcher);
    });

    test('an elite Boomer detonates CMislEliteWarhead for CMislEliteDamage', () => {
        const { world, missile } = fireSecondary('CMISL', true);
        expect(world.requestedWarheads).toEqual(['CMISLEWH']);
        expect(missile.missileSpawnTrait.warhead.rules.name).toBe('CMISLEWH');
        expect(missile.missileSpawnTrait.damage).toBe(250);
    });

    test('the Warhead=Special of [CruiseLauncher] resolves to CMislWarhead', () => {
        const { general, combatDamage } = readRules();
        const rulesEngine: any = {
            general,
            combatDamage,
            // [CMISL] carries no Primary=, so reaching the spawned-unit lookup
            // at all is the second crash path this branch closes.
            getObject: () => { throw new Error('the CMisl branch must answer before the Primary lookup'); },
            getWeapon: () => { throw new Error('the CMisl branch must answer before the Primary lookup'); },
        };
        const warheadName = Weapon.findSpecialWarheadName({ spawner: true, name: 'CruiseLauncher' } as any, { rules: { spawns: 'CMISL' } } as any, rulesEngine);
        expect(warheadName).toBe('CMISLWH');
    });
});

describe('the vertical lift, state 6 (AC-5)', () => {
    test('a CMISL rises CMislRaiseRate a frame for CMislTiltFrames - 1 frames and never tilts', () => {
        const { trait, launcher, world, missile } = fireSecondary('CMISL');
        const startY = missile.position.worldPosition.y;
        // CMislPitchInitial=1 is already vertical, so there is nothing to tilt.
        expect(missile.pitch).toBe(90);

        // The 20 frames of CMislPauseFrames run out on tick 20. That tick only
        // enters state 6 (c:508469-508482); the first raise is on tick 21.
        tick(trait, launcher, world, 20);
        expect(missile.position.worldPosition.y).toBe(startY);
        tick(trait, launcher, world, 1);
        expect(missile.position.worldPosition.y).toBe(startY + 1);

        // State 6 raises on elapsed 1..99 (ticks 21..119).
        tick(trait, launcher, world, 98);
        expect(missile.position.worldPosition.y).toBe(startY + 99);
        expect(missile.pitch).toBe(90);
        expect(trait.isLaunchingMissiles()).toBe(true);
        expect(missile.tasks.length).toBe(0);

        // Elapsed 100 (tick 120) raises no more and hands the missile over (c:508884-508895).
        tick(trait, launcher, world, 1);
        expect(missile.position.worldPosition.y).toBe(startY + 99);
        expect(missile.tasks.length).toBe(1);
        expect(trait.isLaunchingMissiles()).toBe(false);
    });

    test('a V3 rocket tilts over the same frames and never rises', () => {
        const { trait, launcher, world, missile } = fireSecondary('V3ROCKET');
        const startY = missile.position.worldPosition.y;
        expect(missile.pitch).toBeCloseTo(90 * 0.21);

        // V3RocketPauseFrames=0, so the tilt starts on the first frame:
        // 90 * (0.5 - 0.21) / 60 degrees a frame.
        tick(trait, launcher, world, 10);
        expect(missile.pitch).toBeCloseTo(90 * 0.21 + (10 * (90 * (0.5 - 0.21))) / 60);
        expect(missile.position.worldPosition.y).toBe(startY);
    });
});

/** Ticks one at a time and records (launch tick number, event) for every V3TAKOFF dispatched on it. */
function puffTicks(trait: AirSpawnTrait, launcher: any, world: any, count: number) {
    const puffs: { tick: number; event: any }[] = [];
    for (let t = 1; t <= count; t++) {
        const before = world.dispatched.length;
        tick(trait, launcher, world, 1);
        for (const event of world.dispatched.slice(before)) {
            if (event.type === EventType.TriggerAnim && event.name === 'V3TAKOFF') {
                puffs.push({ tick: t, event });
            }
        }
    }
    return puffs;
}

// Task yr-missile-takeoff-puffs. RocketLocomotionClass::Process @0x6622C0 runs
// the TrailerTimer block (anim "V3TAKOFF", then the timer set to 24) at the top
// of states 1 and 6 for the cruise missile only, and once at the end of the
// tilt (state 2) for V3 and DMisl.
describe('V3TAKOFF puffs (AC-1..AC-6)', () => {
    test('AC-1, AC-2, AC-3: a CMISL puffs on launch ticks 1,25,49,73,97 and never after the hand-over', () => {
        const { trait, launcher, world, missile } = fireSecondary('CMISL');
        const puffs = puffTicks(trait, launcher, world, 120);
        expect(puffs.map((p) => p.tick)).toEqual([1, 25, 49, 73, 97]);
        // Tick 120 handed the missile over; a long tail adds no puff.
        expect(missile.tasks.length).toBe(1);
        expect(puffTicks(trait, launcher, world, 60).length).toBe(0);
    });

    test('AC-4: the puff carries the missile position from before that tick raises', () => {
        const { trait, launcher, world, missile } = fireSecondary('CMISL');
        const startY = missile.position.worldPosition.y;
        // The lift raises from tick 21; the tick-25 puff fires before that tick's
        // own raise, so it sees the 4 raises of ticks 21..24.
        const puffs = puffTicks(trait, launcher, world, 25);
        expect(puffs[0].event.worldPos.y).toBe(startY);
        expect(puffs[1].tick).toBe(25);
        expect(puffs[1].event.worldPos.y).toBe(startY + 4);
        expect(missile.position.worldPosition.y).toBe(startY + 5);
    });

    // AC-5 and AC-6 at once: the only puff falls on the tick the move task is
    // added, so every pause and tilt tick before it is silent.
    for (const type of ['V3ROCKET', 'DMISL']) {
        test(`AC-5/AC-6: ${type} puffs once, exactly on the tick it adds the move task`, () => {
            const { trait, launcher, world, missile } = fireSecondary(type);
            let handOverTick = 0;
            const puffs: number[] = [];
            for (let t = 1; t <= 200 && handOverTick === 0; t++) {
                const before = world.dispatched.length;
                tick(trait, launcher, world, 1);
                if (world.dispatched.slice(before).some((e: any) => e.name === 'V3TAKOFF')) puffs.push(t);
                if (missile.tasks.length > 0) handOverTick = t;
            }
            expect(handOverTick).toBeGreaterThan(1);
            expect(puffs).toEqual([handOverTick]);
        });
    }
});

function soundTicks(trait: AirSpawnTrait, launcher: any, world: any, count: number) {
    const sounds: { tick: number; id: string }[] = [];
    for (let t = 1; t <= count; t++) {
        const before = world.dispatched.length;
        tick(trait, launcher, world, 1);
        for (const event of world.dispatched.slice(before)) {
            if (event.type === EventType.TriggerSoundFx) sounds.push({ tick: t, id: event.soundId });
        }
    }
    return sounds;
}

// Task yr-cruise-missile-launch-cosmetics (yr-port 5.4ze).
describe('hand-over, AuxSound1 and pause 0 (AC-1, AC-4..AC-11)', () => {
    test('AC-1: a CMISL is marked in flight on tick 120, not on tick 119', () => {
        const { trait, launcher, world, missile } = fireSecondary('CMISL');
        tick(trait, launcher, world, 119);
        expect(missile.missileSpawnTrait.isInFlight()).toBe(false);
        tick(trait, launcher, world, 1);
        expect(missile.missileSpawnTrait.isInFlight()).toBe(true);
    });

    test('AC-4: the cruise missile plays BoomerAttack1 once, on its hand-over tick', () => {
        const { trait, launcher, world } = fireSecondary('CMISL');
        expect(soundTicks(trait, launcher, world, 150)).toEqual([{ tick: 120, id: 'BoomerAttack1' }]);
    });

    for (const [type, id, handOver] of [['V3ROCKET', 'V3Attack', 60], ['DMISL', 'DreadnoughtAttack', 80]] as const) {
        test(`AC-5, AC-6, AC-11: ${type} plays ${id} once, on hand-over tick ${handOver}`, () => {
            const { trait, launcher, world, missile } = fireSecondary(type);
            expect(soundTicks(trait, launcher, world, handOver - 1)).toEqual([]);
            expect(missile.tasks.length).toBe(0);
            expect(soundTicks(trait, launcher, world, 1)).toEqual([{ tick: 1, id }]);
            expect(missile.tasks.length).toBe(1);
            expect(missile.missileSpawnTrait.isInFlight()).toBe(true);
        });
    }

    test('AC-7: a missile type without AuxSound1 plays nothing at hand-over', () => {
        const { trait, launcher, world, missile } = fireSecondary('CMISL');
        missile.rules.auxSound1 = undefined;
        expect(soundTicks(trait, launcher, world, 150)).toEqual([]);
        expect(missile.tasks.length).toBe(1);
    });

    test('AC-8, AC-9, AC-10: CMislPauseFrames=0 tilts for CMislTiltFrames, no lift, one puff, hand-over on tick 100', () => {
        const { trait, launcher, world, missile } = fireSecondary('CMISL', false, (g) => { g.cMisl.pauseFrames = 0; });
        const startY = missile.position.worldPosition.y;
        const puffs: number[] = [];
        let handOver = 0;
        for (let t = 1; t <= 150; t++) {
            const before = world.dispatched.length;
            tick(trait, launcher, world, 1);
            expect(missile.position.worldPosition.y).toBe(startY);
            if (world.dispatched.slice(before).some((e: any) => e.name === 'V3TAKOFF')) puffs.push(t);
            if (missile.tasks.length > 0 && handOver === 0) handOver = t;
        }
        expect(handOver).toBe(100);
        expect(puffs).toEqual([100]);
    });

    test('AC-11: the hand-over tick does not depend on float pitch sums', () => {
        // An increment that does not sum to the final pitch exactly in float.
        const { trait, launcher, world, missile } = fireSecondary('V3ROCKET', false, (g) => { g.v3Rocket.tiltFrames = 7; g.v3Rocket.pitchInitial = 0.1; });
        tick(trait, launcher, world, 6);
        expect(missile.tasks.length).toBe(0);
        tick(trait, launcher, world, 1);
        expect(missile.tasks.length).toBe(1);
        expect(missile.pitch).toBeCloseTo(45);
    });

    // Retail hands over at Move_To frame + pause + tilt frames for every pause,
    // 0 included (c:508469-508482, c:508544/508572, c:508884/508895).
    for (const [type, handOver] of [['V3ROCKET', 60], ['DMISL', 80], ['CMISL', 120]] as const) {
        test(`AC-11: ${type} hands over on tick ${handOver} = PauseFrames + TiltFrames`, () => {
            const { trait, launcher, world, missile } = fireSecondary(type);
            tick(trait, launcher, world, handOver - 1);
            expect(missile.tasks.length).toBe(0);
            tick(trait, launcher, world, 1);
            expect(missile.tasks.length).toBe(1);
        });
    }

    test('AC-11: the pause-expiry tick does not step the tilt', () => {
        const { trait, launcher, world, missile } = fireSecondary('DMISL');
        const initial = missile.pitch;
        tick(trait, launcher, world, 20);
        expect(missile.pitch).toBe(initial);
        tick(trait, launcher, world, 1);
        expect(missile.pitch).toBeCloseTo((90 * 0.5) / 60);
    });
});
