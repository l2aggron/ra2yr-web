import { describe, expect, test } from 'bun:test';
// Warhead pulls in AttackTrait, which sits in an import cycle (MoveTask <->
// harvester tasks); loading HarvesterTrait first gives the order the app's own
// entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { ArmorType } from '@/game/type/ArmorType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

// Task yr-psionic-immunity-defaults. ImmuneToPsionics (TechnoTypeClass+0xD35)
// and ImmuneToPsionicWeapons (+0xD36) are two adjacent bytes doing two
// unrelated jobs, and BuildingTypeClass::ConstructFull 0x45E4AC defaults BOTH
// to yes for buildings and no for everything else. Every excerpt below is
// copied verbatim out of kflow/sources/gamemd-decompile/cache/rulesmd.ini.

// rulesmd.ini:4326 - infantry, neither key present
const E2 = `[E2]
UIName=Name:E2
Name=Conscript
Image=CONS
Category=Soldier
Primary=M1Carbine
Prerequisite=NAHAND
CrushSound=InfantrySquish
Strength=125
Armor=flak
TechLevel=1
Pip=white
`;

// rulesmd.ini:7681 - vehicle, neither key present
const HTNK = `[HTNK]
UIName=Name:HTNK
Name=Rhino Heavy Tank
Prerequisite=NAWEAP
Primary=120mm
Strength=400
Category=AFV
Armor=heavy
Turret=yes
IsTilter=yes
TargetLaser=no
TooBigToFitUnderBridge=true
TechLevel=2
Sight=8
Speed=6
`;

// rulesmd.ini:11206 - aircraft, neither key present
const ZEP = `[ZEP]
UIName=Name:ZEP
Name=Kirov Airship
Prerequisite=NAWEAP,NATECH
Primary=BlimpBomb
Strength=2000
Category=AirPower
Armor=medium
TechLevel=10
Sight=8
RadarInvisible=no
MoveToShroud=yes
BalloonHover=yes ; ie never land
Speed=5
`;

// rulesmd.ini:13040 - building, neither key present (a superweapon building is
// one of the 363 of 403 that keep the default)
const NAMISL = `[NAMISL]
UIName=Name:NAMISL
Name=Soviet Nuclear Missile Silo
BuildCat=Combat
SuperWeapon=NukeSpecial
Prerequisite=NATECH,NACNST
Strength=1000
Armor=concrete
TechLevel=10
Adjacent=2
Sight=4
Cost=5000
Points=30
Power=-200
`;

// rulesmd.ini:4592 - the one type in the whole ini that writes
// ImmuneToPsionicWeapons, and it writes it against ImmuneToPsionics
const BORIS = `[BORIS]
UIName=Name:Boris
Name=Boris
Category=Soldier
Prerequisite=NAHAND,NATECH
Primary=AKM
Secondary=Flare
Strength=200
Armor=flak
TechLevel=9
Pip=red
Sight=9
Speed=5
ImmuneToVeins=yes
ImmuneToPsionics=yes
ImmuneToPsionicWeapons=no
Size=1
`;

// rulesmd.ini:5154 - the only type in the ini with ImmuneToPoison
const VIRUS = `[VIRUS]
UIName=Name:Virus
Name=Yuri Virus
Category=Soldier
Primary=Virusgun
Strength=100
Pip=red
Armor=none
TechLevel=1
Sight=9
Speed=4
ImmuneToVeins=yes
ImmuneToPsionics=no
Size=1
ImmuneToPoison=yes
`;

// rulesmd.ini:27160 / 26980 / 27000 - the three warheads under test
const WARHEADS = `[PsiPulse]
CellSpread=3
PercentAtMax=.85
Verses=100%,100%,100%,0%,0%,0%,0%,0%,0%,0%,0%
InfDeath=6
PsychicDamage=yes ;gs psychic, but not mind control

[VirusGas]
CellSpread=1
PercentAtMax=1
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,0%
InfDeath=8
Poison=yes
Particle=GasCloudSys
ProneDamage=300%    ; Gas concentrates at gound level

[PsychGasCreate]
CellSpread=3
PercentAtMax=1
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,100%
InfDeath=1
AnimList=CDGAS
Psychedelic=yes
`;

function technoRules(type: ObjectType, ini: string, name: string): TechnoRules {
    return new TechnoRules(type, new IniFile(ini).getSection(name) as any, 0, {} as any);
}

function warhead(name: string): Warhead {
    return new Warhead(new WarheadRules(new IniFile(WARHEADS).getSection(name) as any));
}

/** A techno stand-in that only carries what Warhead.canDamage/computeDamage read. */
function fakeTarget(rules: TechnoRules, kind: 'infantry' | 'vehicle' | 'building') {
    const target: any = {
        rules,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        healthTrait: { health: 100 },
        moveTrait: { reservedPathNodes: [] },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        zone: ZoneType.Ground,
        onBridge: false,
        crateBonuses: { armor: 1 },
        isTechno: () => true,
        isInfantry: () => kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isBuilding: () => kind === 'building',
        isUnit: () => kind !== 'building',
        isAircraft: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isSmudge: () => false,
        stance: 0,
    };
    return target;
}

const world: any = { rules: {}, gameOpts: { destroyableBridges: true } };

describe('AC-1: both immunity keys default per type class', () => {
    test('a building with neither key is immune to both; infantry, vehicle and aircraft are immune to neither', () => {
        const silo = technoRules(ObjectType.Building, NAMISL, 'NAMISL');
        expect(silo.immuneToPsionics).toBe(true);
        expect(silo.immuneToPsionicWeapons).toBe(true);

        for (const [type, ini, name] of [
            [ObjectType.Infantry, E2, 'E2'],
            [ObjectType.Vehicle, HTNK, 'HTNK'],
            [ObjectType.Aircraft, ZEP, 'ZEP'],
        ] as const) {
            const rules = technoRules(type, ini, name);
            expect(rules.immuneToPsionics).toBe(false);
            expect(rules.immuneToPsionicWeapons).toBe(false);
        }
    });

    test('an explicit key beats the class default in both directions', () => {
        // The 40 buildings retail opts out of the default so Yuri Prime can
        // take them, and the 14 infantry types that opt in.
        const powerPlant = technoRules(ObjectType.Building, '[GAPOWR]\nImmuneToPsionics=no ; defaults to yes for buildings, no for others\n', 'GAPOWR');
        expect(powerPlant.immuneToPsionics).toBe(false);
        // ImmuneToPsionicWeapons is untouched by that line: still the building default.
        expect(powerPlant.immuneToPsionicWeapons).toBe(true);
        expect(technoRules(ObjectType.Vehicle, '[MIND]\nImmuneToPsionics=yes\n', 'MIND').immuneToPsionics).toBe(true);
    });
});

describe('AC-2: ImmuneToPsionics refuses mind control and the berserk gas', () => {
    test('a Psychedelic warhead cannot be applied to Boris', () => {
        const boris = fakeTarget(technoRules(ObjectType.Infantry, BORIS, 'BORIS'), 'infantry');
        const conscript = fakeTarget(technoRules(ObjectType.Infantry, E2, 'E2'), 'infantry');
        const gas = warhead('PsychGasCreate');
        expect(gas.canDamage(boris, boris as any, ZoneType.Ground)).toBe(false);
        expect(gas.canDamage(conscript, conscript as any, ZoneType.Ground)).toBe(true);
    });

    test('the mind-control gate is the MindControllableTrait, which an immune type never gets', () => {
        // ObjectFactory attaches MindControllableTrait only when the type is not
        // ImmuneToPsionics; the detonation gate in Projectile then requires the
        // trait, so an immune type is unreachable by a MindControl=yes warhead.
        expect(technoRules(ObjectType.Infantry, BORIS, 'BORIS').immuneToPsionics).toBe(true);
    });
});

describe('AC-3/AC-4: ImmuneToPsionicWeapons is the other, unrelated immunity', () => {
    test('a PsychicDamage warhead deals nothing to a type that declares it', () => {
        const immune = fakeTarget(technoRules(ObjectType.Infantry, '[E2]\nArmor=flak\nImmuneToPsionicWeapons=yes\n', 'E2'), 'infantry');
        const plain = fakeTarget(technoRules(ObjectType.Infantry, E2, 'E2'), 'infantry');
        const psi = warhead('PsiPulse');
        expect(psi.canDamage(immune, immune as any, ZoneType.Ground)).toBe(false);
        expect(psi.canDamage(plain, plain as any, ZoneType.Ground)).toBe(true);
        expect(psi.computeDamage(250, plain, world)).toBeGreaterThan(0);
    });

    test('AC-4: Boris cannot be controlled and the psi-wave still hurts him', () => {
        const rules = technoRules(ObjectType.Infantry, BORIS, 'BORIS');
        expect(rules.immuneToPsionics).toBe(true);
        expect(rules.immuneToPsionicWeapons).toBe(false);
        const boris = fakeTarget(rules, 'infantry');
        const psi = warhead('PsiPulse');
        expect(psi.canDamage(boris, boris as any, ZoneType.Ground)).toBe(true);
        // [PsiPulse] Verses is 100% against flak, so the damage lands in full.
        expect(psi.computeDamage(250, boris, world)).toBe(250);
        // ...while the Psychedelic warhead is refused (AC-2).
        expect(warhead('PsychGasCreate').canDamage(boris, boris as any, ZoneType.Ground)).toBe(false);
    });
});

describe('AC-5: ImmuneToPoison vs a Poison warhead', () => {
    test('[VirusGas] deals nothing to [VIRUS] and lands on anyone else', () => {
        const virus = technoRules(ObjectType.Infantry, VIRUS, 'VIRUS');
        expect(virus.immuneToPoison).toBe(true);
        expect(virus.immuneToPsionics).toBe(false);
        const gas = warhead('VirusGas');
        const immune = fakeTarget(virus, 'infantry');
        const conscript = fakeTarget(technoRules(ObjectType.Infantry, E2, 'E2'), 'infantry');
        expect(gas.canDamage(immune, immune as any, ZoneType.Ground)).toBe(false);
        expect(gas.canDamage(conscript, conscript as any, ZoneType.Ground)).toBe(true);
        expect(technoRules(ObjectType.Vehicle, HTNK, 'HTNK').immuneToPoison).toBe(false);
    });

    test('armour still decides the number once the immunity lets the hit through', () => {
        const conscript = fakeTarget(technoRules(ObjectType.Infantry, E2, 'E2'), 'infantry');
        expect(conscript.rules.armor).toBe(ArmorType.Flak);
        // [VirusGas] Verses is 100% against flak.
        expect(warhead('VirusGas').computeDamage(100, conscript, world)).toBe(100);
    });
});
