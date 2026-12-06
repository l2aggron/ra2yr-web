import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MissionControlRules } from '@/game/rules/MissionControlRules';
import { Rules } from '@/game/rules/Rules';
import { Mission, MISSION_INI_NAMES } from '@/game/type/Mission';

// Task 5.3za yr-gattling-guard-pass-batches (AC-1, AC-2). Retail
// MissionClass::LoadFromINI (asm:754582; Rate and AARate at :754730-754763)
// reads Rate with the current value as its default and AARate with 0 as its
// default, and an AARate of 0 takes Rate. The MissionControlClass constructor
// (asm:754543, mislabelled MissionClass__FindName) sets both to .016.

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:30491-30494. */
const GUARD_INI = `
; Sit around and engage any enemy that wanders within weapon range.
[Guard]
Rate=.030
AARate=.016
`;

const section = (ini: string) => new IniFile(ini).getSection('Guard') as any;

describe('MissionControlRules reads [Guard] (AC-1, AC-2)', () => {
    test('AC-1: stock [Guard] gives rate .030 and aaRate .016', () => {
        const guard = new MissionControlRules().readIni(section(GUARD_INI));
        // MissionClass::LoadFromINI stores both by fstp qword (asm 754736, 754754) after
        // ReadDouble's float32 of the text (SPEC-RULES-20).
        expect(guard.rate).toBe(Math.fround(0.03));
        expect(guard.aaRate).toBe(Math.fround(0.016));
    });
    test('AC-1: a tuned AARate is read as written', () => {
        expect(new MissionControlRules().readIni(section('[Guard]\nRate=.030\nAARate=.032\n')).aaRate).toBe(Math.fround(0.032));
    });
    test('AC-2: an absent AARate takes Rate', () => {
        expect(new MissionControlRules().readIni(section('[Guard]\nRate=.050\n')).aaRate).toBe(Math.fround(0.05));
    });
    test('AC-2: an AARate of 0 takes Rate', () => {
        expect(new MissionControlRules().readIni(section('[Guard]\nRate=.050\nAARate=0\n')).aaRate).toBe(Math.fround(0.05));
    });
    test('AC-2: with no keys at all both stay at the constructor .016', () => {
        const guard = new MissionControlRules().readIni(section('[Guard]\nRetaliate=yes\n'));
        expect(guard.rate).toBe(0.016);
        expect(guard.aaRate).toBe(0.016);
    });
});

/** As VeteranScatter.test: every other section reader of Rules.init stubbed. */
function rulesWithOnlyMissions(ini: string): Rules {
    const proto = Rules.prototype as any;
    const readers = Object.getOwnPropertyNames(proto)
        .filter((name) => /^(read|build)/.test(name) && name !== 'readMissionControls' && typeof proto[name] === 'function');
    const saved = readers.map((name) => [name, proto[name]] as const);
    for (const name of readers) proto[name] = () => {};
    try {
        return new Rules(new IniFile(ini));
    } finally {
        for (const [name, fn] of saved) proto[name] = fn;
    }
}

describe('Rules reads [Guard] into rules.guardMission (AC-1)', () => {
    test('AC-1: a Rules built off the stock [Guard] section carries aaRate .016 and rate .030', () => {
        const rules = rulesWithOnlyMissions(GUARD_INI.replace('AARate=.016', 'AARate=.024'));
        expect((rules as any).guardMission.aaRate).toBe(Math.fround(0.024));
        expect((rules as any).guardMission.rate).toBe(Math.fround(0.03));
    });
    test('AC-2: a Rules built off an ini with no [Guard] keeps .016', () => {
        const rules = rulesWithOnlyMissions('[General]\nName=x\n');
        expect((rules as any).guardMission.aaRate).toBe(0.016);
    });
});

// Task 5.4w yr-crush-mission-scatter (AC-1..AC-4). Retail MissionControlClass
// +0x9 `Scatter`: the constructor (asm:754543-754561) sets 1, and
// MissionClass::LoadFromINI (asm:754711-754717) reads the key with the current
// value as its default. InfantryClass::Scatter 0x51D0D0 reads it through
// GetMissionControl 0x5B3A00.

/**
 * Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:
 * 30445-30565, every mission section the stock file states.
 */
const STOCK_MISSIONS_INI = `
; Unit sits still and plays dead.
[Sleep]
Recruitable=no
Zombie=yes
Retaliate=no
Scatter=no
Rate=1

; Unit doesn't fire and is not considered a threat.
[Harmless]
Recruitable=no
NoThreat=yes
Retaliate=no
Rate=.5

; Just like guard mode, but cannot move.
[Sticky]
Recruitable=no
Paralyzed=yes
Scatter=no
Rate=.016

; Special attack mission used by team logic.
[Attack]
Rate=.016
AARate=.016
Scatter=no ; Keep computer from scattering when shot by something it can't do something to

; Move to destination.
[Move]
Rate=.016

; Patrol a series of waypoints
[Patrol]
Rate=.016

; Special move to destination after all other queued moves occur.
[QMove]
Rate=.016

; Run away (possibly leave the map).
[Retreat]
Recruitable=no
Retaliate=no
Rate=.1

; Sit around and engage any enemy that wanders within weapon range.
[Guard]
Rate=.030
AARate=.016

; Enter building or transport for loading purposes.
[Enter]
Retaliate=no
Recruitable=no
Rate=.016

[Eaten]
Retaliate=no
Recruitable=no
Rate=.016

; Engineer entry logic.
[Capture]
Retaliate=no
Recruitable=no
Scatter=no
Rate=.016

; Handle harvest ore - dump at refinery loop.
[Harvest]
Retaliate=no
Recruitable=no
Scatter=no
Rate=.016

; Guard the general area where the unit starts at.
[Area Guard]
Recruitable=yes
Rate=.040
AARate=.032

; <unused>
[Return]

; Stop moving and firing at the first available opportunity.
[Stop]

; <unused>
[Ambush]

; Scan for and attack any enemies whereever they may be.
[Hunt]
Recruitable=no
Retaliate=no
Rate=.016

; While dropping off cargo (e.g., APC unloading passengers).
[Unload]
Recruitable=no
Retaliate=no
Scatter=no
Rate=.016

; Tanya running to place bomb in building.
[Sabotage]
Recruitable=no
Rate=.016

; Buildings use this when building up after initial placement.
[Construction]
Recruitable=no
Retaliate=no
Scatter=no

; Buildings use this when deconstruction after being sold.
[Selling]
Recruitable=no
NoThreat=yes
Retaliate=no
Scatter=no
`;

describe('MissionControlRules reads Scatter (5.4w AC-1..AC-4)', () => {
    test('AC-1: an absent Scatter key stays yes', () => {
        const move = new MissionControlRules().readIni(new IniFile('[Move]\nRate=.016\n').getSection('Move') as any);
        expect(move.scatter).toBe(true);
        expect(new MissionControlRules().scatter).toBe(true);
    });
    test('AC-2: the stock [Attack] line reads no', () => {
        const attack = new MissionControlRules().readIni(new IniFile(STOCK_MISSIONS_INI).getSection('Attack') as any);
        expect(attack.scatter).toBe(false);
        expect(attack.rate).toBe(Math.fround(0.016));
    });
    test('AC-3: stock Scatter=no list', () => {
        const rules = rulesWithOnlyMissions(STOCK_MISSIONS_INI);
        const refusing = MISSION_INI_NAMES
            .map((_, mission) => mission as Mission)
            .filter((mission) => !rules.missionControl(mission).scatter);
        expect(refusing).toEqual([
            Mission.Sleep,
            Mission.Attack,
            Mission.Sticky,
            Mission.Capture,
            Mission.Harvest,
            Mission.Unload,
            Mission.Construction,
            Mission.Selling,
        ]);
        expect(MISSION_INI_NAMES).toHaveLength(32);
        expect(MISSION_INI_NAMES[Mission.AreaGuard]).toBe('Area Guard');
        expect(MISSION_INI_NAMES[Mission.SpyplaneOverfly]).toBe('Spyplane Overfly');
    });
    test('AC-4: rules.guardMission stays the [Guard] entry with rate .030', () => {
        const rules = rulesWithOnlyMissions(STOCK_MISSIONS_INI);
        expect(rules.guardMission).toBe(rules.missionControl(Mission.Guard));
        expect(rules.guardMission.rate).toBe(Math.fround(0.03));
        expect(rules.guardMission.aaRate).toBe(Math.fround(0.016));
        expect(rules.missionControl(Mission.AreaGuard).aaRate).toBe(Math.fround(0.032));
    });
});

// Task 5.4zf yr-auto-crush-per-hit (AC-1, AC-2). Retail MissionControlClass
// +0x8 `Retaliate`: the constructor 0x5B3700 (asm:754543-754561, mislabelled
// MissionClass__FindName) sets 1 (`mov [eax+8], cl` with cl = 1), and
// MissionClass::LoadFromINI (asm:754695-754699) reads the key with the current
// value as its default. TechnoClass::ValidateAttackTarget 0x7087C0 tests the
// byte for every house (asm loc_708867, gamemd.exe.asm:1338133-1338137).
describe('MissionControlRules reads Retaliate (5.4zf AC-1, AC-2)', () => {
    test('AC-1: the constructor value and an absent Retaliate key are yes', () => {
        expect(new MissionControlRules().retaliate).toBe(true);
        const move = new MissionControlRules().readIni(new IniFile('[Move]\nRate=.016\n').getSection('Move') as any);
        expect(move.retaliate).toBe(true);
    });
    test('AC-1: Retaliate=no and Retaliate=yes are read as written', () => {
        expect(new MissionControlRules().readIni(new IniFile('[Guard]\nRetaliate=no\n').getSection('Guard') as any).retaliate).toBe(false);
        expect(new MissionControlRules().readIni(new IniFile('[Guard]\nRetaliate=yes\n').getSection('Guard') as any).retaliate).toBe(true);
    });
    test('AC-2: stock [Harvest], [Hunt] and [Sleep] read retaliate no', () => {
        const rules = rulesWithOnlyMissions(STOCK_MISSIONS_INI);
        expect(rules.missionControl(Mission.Harvest).retaliate).toBe(false);
        expect(rules.missionControl(Mission.Hunt).retaliate).toBe(false);
        expect(rules.missionControl(Mission.Sleep).retaliate).toBe(false);
    });
    test('AC-2: the stock Retaliate=no list, every other mission yes', () => {
        const rules = rulesWithOnlyMissions(STOCK_MISSIONS_INI);
        const refusing = MISSION_INI_NAMES
            .map((_, mission) => mission as Mission)
            .filter((mission) => !rules.missionControl(mission).retaliate);
        expect(refusing).toEqual([
            Mission.Sleep,
            Mission.Retreat,
            Mission.Enter,
            Mission.Capture,
            Mission.Eaten,
            Mission.Harvest,
            Mission.Hunt,
            Mission.Unload,
            Mission.Construction,
            Mission.Selling,
            Mission.Harmless,
        ]);
    });
});
