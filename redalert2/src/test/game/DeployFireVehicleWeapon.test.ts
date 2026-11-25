import { describe, expect, test } from 'bun:test';
// Weapon / trait modules sit in an import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { LandTargeting } from '@/game/type/LandTargeting';
import { LandType } from '@/game/type/LandType';
import { ArmorType } from '@/game/type/ArmorType';

// Task yr-deployfire-vehicle-weapon (5.4u). Retail UnitClass::SelectWeapon
// 0x746CD0 takes the DeployFireWeapon branch only for a DEPLOYED unit with
// DeployFire; an undeployed vehicle goes through the ordinary chooser
// (TechnoClass::SelectWeapon 0x6F3330). Infantry have their own function
// (InfantryClass::SelectWeapon 0x5218E0) and keep the old exclusion.
// kflow/specs/deploy.md SPEC-DEP-6.
//
// Real: AttackTrait.getAvailableWeapons / selectDefaultWeapon / selectWeaponVersus,
// WeaponRules, WarheadRules, ProjectileRules and WeaponTargeting parsed from
// verbatim stock rulesmd.ini. Faked: the firer and the target objects.

/** Stock rulesmd.ini (kflow/sources/gamemd-decompile/cache/rulesmd.ini), the Siege Chopper chain. The weapon,
 * warhead and projectile sections are verbatim minus comments. The [SCHP] lines only document the unit:
 * makeFirer hard-codes DeployFire and DeployFireWeapon. */
const STOCK = `[SCHP]
Primary=BlackHawkCannon
Secondary=160mm
Armor=light
DeployFire=yes

[BlackHawkCannon]
Damage=35
ROF=40
Range=6
Projectile=QuadShell
Speed=100
Warhead=SA
Report=BlackOpsAttack
Anim=MGUN-N,MGUN-NE,MGUN-E,MGUN-SE,MGUN-S,MGUN-SW,MGUN-W,MGUN-NW
OmniFire=yes

[160mm]
Damage=90
ROF=100
Range=12
MinimumRange=0
Projectile=Ballistic
Speed=10
Warhead=SCHOPWH
Report=SeigeChopperAttackDeployed
Anim=GUNFIRE
Lobber=no

[SA]
Verses=100%,80%,80%,50%,25%,25%,75%,50%,25%,100%,100%
InfDeath=1
AnimList=PIFFPIFF,PIFFPIFF
Bullets=yes
ProneDamage=70%

[SCHOPWH]
CellSpread=1
PercentAtMax=.25
Wall=yes
Wood=yes
Verses=100%,80%,60%,80%,50%,50%,100%,100%,60%,100%,100%
Conventional=yes
Rocker=yes
InfDeath=2
AnimList=XGRYSML1,XGRYSML2,EXPLOSML,XGRYMED1,XGRYMED2,EXPLOMED,EXPLOLRG
Deform=15%
DeformThreshhold=120
Tiberium=yes
Bright=yes
ProneDamage=50%

[QuadShell]
Inviso=yes
Image=none
AA=yes
AG=yes
SubjectToElevation=no
SubjectToCliffs=no
SubjectToWalls=no

[Ballistic]
Image=120MM
Arcing=true
SubjectToCliffs=no
SubjectToElevation=yes
SubjectToWalls=no
`;

/** A Primary that does 0% to Heavy armor and a Secondary that does 100%; both ground only. */
const SYNTH = `[Pri]
Damage=10
Projectile=Bullet
Warhead=PriWH

[Sec]
Damage=50
Projectile=Bullet
Warhead=SecWH

[PriWH]
Verses=100%,100%,100%,100%,100%,0%,100%,100%,100%,100%,100%

[SecWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%

[Bullet]
AG=yes
`;

function weaponFactory(source: string, firer: () => any) {
    const ini = new IniFile(source);
    const section = (name: string) => {
        const s = ini.getSection(name);
        if (!s) {
            throw new Error(`No [${name}] in the ini excerpt`);
        }
        return s;
    };
    return (name: string, type: WeaponType) => {
        const rules = new WeaponRules(section(name));
        const warhead = { rules: new WarheadRules(section(rules.warhead)) };
        const projectile = new ProjectileRules(ObjectType.Projectile, section(rules.projectile), 0, {});
        const targeting = new WeaponTargeting(type, projectile as any, rules as any, warhead.rules as any, firer(), { prism: { type: 'GAPRIS' } } as any);
        return { rules, warhead, targeting };
    };
}

interface FirerOpts {
    source: string;
    primary: string;
    secondary: string;
    infantry?: boolean;
    deployed?: boolean;
    deployFireWeapon: 0 | 1;
    areaFireSecondary?: boolean;
}

function makeFirer(o: FirerOpts) {
    const firer: any = {
        name: 'FIRER',
        owner: { name: 'soviet', country: { side: 0 } },
        zone: ZoneType.Ground,
        rules: { deployFire: true, landTargeting: LandTargeting.LandOk, navalTargeting: 0 },
        isInfantry: () => !!o.infantry,
        isVehicle: () => !o.infantry,
        isBuilding: () => false,
        isAircraft: () => false,
        isUnit: () => true,
        isTechno: () => true,
        deployerTrait: { isDeployed: () => !!o.deployed },
    };
    const make = weaponFactory(o.source, () => firer);
    firer.primaryWeapon = make(o.primary, WeaponType.Primary);
    firer.secondaryWeapon = make(o.secondary, WeaponType.Secondary);
    if (o.areaFireSecondary) {
        firer.secondaryWeapon.rules.areaFire = true;
    }
    firer.armedTrait = { getDeployFireWeapon: () => (o.deployFireWeapon === 1 ? firer.secondaryWeapon : firer.primaryWeapon) };
    return firer;
}

function victim(armor: ArmorType, zone: ZoneType = ZoneType.Ground, aircraft = false): any {
    return {
        name: 'VICTIM',
        owner: { name: 'allies' },
        zone,
        tileElevation: 0,
        tile: undefined,
        rules: { armor },
        isUnit: () => true,
        isInfantry: () => false,
        isVehicle: () => !aircraft,
        isAircraft: () => aircraft,
        isBuilding: () => false,
        isTechno: () => true,
        isOverlay: () => false,
    };
}

const attackTrait = new AttackTrait({} as any, { calculateTilesForGameObject: (tile: any) => [tile] } as any);
const enemies: any = { areFriendly: () => false, alliances: { haveSharedIntel: () => false } };
const clear: any = { landType: LandType.Clear };
const synth = (extra: Partial<FirerOpts> = {}) =>
    makeFirer({ source: SYNTH, primary: 'Pri', secondary: 'Sec', deployFireWeapon: 1, ...extra });
// The choosing half of selectWeaponVersus: getAvailableWeapons + selectWeaponFromList, with a LandType
// standing in for the Target's tile. selectWeaponVersus's own force-fire/overlay narrowing is not exercised.
const select = (firer: any, target: any) => attackTrait.selectWeaponFromList(
    firer, target, clear, attackTrait.getAvailableWeapons(firer, false, false), enemies, false, false, false);

describe('AC-1: an undeployed DeployFire vehicle lists both weapons', () => {
    test('Primary and Secondary are both available', () => {
        const v = synth();
        expect(attackTrait.getAvailableWeapons(v, false, false)).toEqual([v.primaryWeapon, v.secondaryWeapon]);
    });
});

describe('AC-2: an undeployed DeployFire vehicle falls to the Secondary when the Primary does 0%', () => {
    test('Heavy armor: Primary 0%, so the Secondary is chosen', () => {
        const v = synth();
        expect(select(v, victim(ArmorType.Heavy))).toBe(v.secondaryWeapon);
    });
});

describe('AC-3: both weapons can hit, the Primary is chosen', () => {
    test('Light armor: both weapons hit, Primary wins', () => {
        const v = synth();
        expect(select(v, victim(ArmorType.Light))).toBe(v.primaryWeapon);
    });
});

describe('AC-4: DeployFireWeapon=0 undeployed vehicle defaults to the Primary', () => {
    test('selectDefaultWeapon returns the Primary', () => {
        const v = synth({ deployFireWeapon: 0 });
        expect(attackTrait.selectDefaultWeapon(v)).toBe(v.primaryWeapon);
    });
});

describe('AC-5: a deployed DeployFire vehicle has only its non-AreaFire DeployFireWeapon', () => {
    test('deployed with DeployFireWeapon=1 lists the Secondary only', () => {
        const v = synth({ deployed: true });
        expect(attackTrait.getAvailableWeapons(v, false, false)).toEqual([v.secondaryWeapon]);
        expect(attackTrait.selectDefaultWeapon(v)).toBe(v.secondaryWeapon);
    });
    test('an AreaFire deploy weapon leaves nothing', () => {
        const v = synth({ deployed: true, areaFireSecondary: true });
        expect(attackTrait.getAvailableWeapons(v, false, false)).toEqual([]);
        expect(attackTrait.selectDefaultWeapon(v)).toBeUndefined();
    });
});

describe('AC-6: an undeployed DeployFire infantryman keeps the old exclusion', () => {
    test('only the weapon that is not the DeployFireWeapon is available', () => {
        const gi = synth({ infantry: true });
        expect(attackTrait.getAvailableWeapons(gi, false, false)).toEqual([gi.primaryWeapon]);
        expect(attackTrait.selectDefaultWeapon(gi)).toBe(gi.primaryWeapon);
    });
});

describe('AC-7, AC-8: stock [SCHP] undeployed fires BlackHawkCannon', () => {
    const schp = () => makeFirer({ source: STOCK, primary: 'BlackHawkCannon', secondary: '160mm', deployFireWeapon: 1 });

    test('AC-7: against a ground target of every armor type', () => {
        const v = schp();
        for (const armor of [ArmorType.None, ArmorType.Flak, ArmorType.Plate, ArmorType.Light, ArmorType.Medium,
            ArmorType.Heavy, ArmorType.Wood, ArmorType.Steel, ArmorType.Concrete, ArmorType.Special_1, ArmorType.Special_2]) {
            expect(select(v, victim(armor))?.rules.name).toBe('BlackHawkCannon');
        }
    });

    test('AC-8: against an airborne aircraft', () => {
        const v = schp();
        expect(select(v, victim(ArmorType.Light, ZoneType.Air, true))?.rules.name).toBe('BlackHawkCannon');
    });
});
