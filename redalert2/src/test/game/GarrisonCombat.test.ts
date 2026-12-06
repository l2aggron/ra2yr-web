import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Traits } from '@/game/Traits';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';

// Task yr-garrison-combat-modifiers: CanOccupyFire is the master switch, the
// cooldown is divided twice, the damage is multiplied and the range is
// REPLACED. Retail: BuildingClass::CanOccupyFire @0x458DD0,
// TechnoClass::GetROF @0x6FD150, TechnoClass::Fire @0x6FE3E3,
// ComputeWeaponRangeForTarget @0x6F727A, BuildingClass::GetOccupyRangeBonus
// @0x458E00. [[hypothesis-garrison-combat-modifiers]].

/** rulesmd.ini:835-840, verbatim, under its own section header. */
const COMBAT_DAMAGE_INI = `[CombatDamage]
;***Urban Combat (UC) ver 2.0***
OccupyDamageMultiplier=1.2;gs since weapon is now tied to actual occupant, these restore the control lost
OccupyROFMultiplier=1.2;
OccupyWeaponRange=5;gs range bonus from being in a large footprint building is automatically
;added.  Can't get the range from the wepon since if two different guys are inside, once the short range
;guy gets his turn then he'll make the building stop shooting.
`;

/** rulesmd.ini:12973ff, the Soviet Battle Bunker's occupancy keys, verbatim. */
const NABNKR_INI = `[NABNKR]
UIName=Name:NABNKR
Name=Soviet Battle Bunker
Armor=steel
Cost=500
IsBaseDefense=yes
Powered=no
Sight=6
Strength=600
TechLevel=1
CanBeOccupied=yes
MaxNumberOccupants=5
CanOccupyFire=yes
`;

/** rulesmd.ini:15825ff, the one stock section that says CanOccupyFire=no. */
const CALA05_INI = `[CALA05]
Strength=200
Insignificant=yes
Armor=wood
Sight=5 ; UC base values
CanBeOccupied=no
CanOccupyFire=no
`;

const combatDamage = new CombatDamageRules().readIni(new IniFile(COMBAT_DAMAGE_INI).getSection('CombatDamage'));

/** [E2] OccupyWeapon=UCM1Carbine, [E1] OccupyWeapon=UCPara. */
function occupant(occupyWeapon: string = 'UCM1Carbine'): any {
    return { name: 'E2', rules: { occupyWeapon }, veteranLevel: VeteranLevel.None };
}

interface GarrisonOptions {
    foundation?: { width: number; height: number };
    canOccupyFire?: boolean;
    occupants?: number;
    rules?: Partial<{ occupyDamageMultiplier: number; occupyRofMultiplier: number; occupyWeaponRange: number }>;
}

function garrison({ foundation = { width: 2, height: 2 }, canOccupyFire = true, occupants = 1, rules }: GarrisonOptions = {}): any {
    const building: any = {
        name: 'NABNKR',
        rules: {
            canBeOccupied: true, canOccupyFire, primary: undefined, secondary: undefined,
            insignificant: false, civilian: false, threatPosed: 0, specialThreatValue: 0, harvester: false,
        },
        art: { foundation },
        traits: new Traits(),
        healthTrait: { health: 600 },
        veteranLevel: VeteranLevel.None,
        // A stock [Normal] house: ROF and firepower multipliers 1.0 (SPEC-DIFF-5/6).
        owner: { isNeutral: false, country: { side: SideType.Nod }, rofMultiplier: 1, firepowerMultiplier: 1 },
        explodes: false,
        getFoundation: () => foundation,
        isBuilding: () => true, isUnit: () => false, isInfantry: () => false,
        isVehicle: () => false, isAircraft: () => false, isTechno: () => true,
        addTrait: (trait: any) => building.traits.add(trait),
    };
    building.garrisonTrait = new GarrisonTrait(building, 0.25, 5, { ...combatDamage, ...rules } as any);
    building.traits.add(building.garrisonTrait);
    for (let i = 0; i < occupants; i++) {
        (building.garrisonTrait as any).units.push(occupant());
    }
    return building;
}

/** [UCM1Carbine] ROF=20 Damage=30 Range=6; [UCPsychicJab] Damage=63. */
function occupyWeapon(building: any, overrides: any = {}): Weapon {
    const rules: any = {
        name: 'UCM1Carbine', rof: 20, damage: 30, range: 6, minimumRange: 0, burst: 1,
        projectile: 'InvisibleHigh', warhead: 'SA', iniSpeed: 100, ...overrides,
    };
    return new Weapon(
        WeaponType.Primary, building, rules,
        { rules: {} } as any, { name: 'InvisibleHigh', inviso: true, iniRot: 0 } as any,
        new FlhCoords(), {} as any,
    );
}

describe('AC-1 the three [CombatDamage] keys and CanOccupyFire parse', () => {
    test('the verbatim urban-combat block gives 1.2 / 1.2 / 5', () => {
        // AC-7 of yr-readdouble-float32-keys: INIClass::ReadDouble keeps the float32 of the text (SPEC-RULES-20), and
        // Rules__ReadCombatINI stores both by fstp dword (asm 1069592, 1069601).
        expect(combatDamage.occupyDamageMultiplier).toBe(Math.fround(1.2));
        expect(combatDamage.occupyRofMultiplier).toBe(Math.fround(1.2));
        expect(combatDamage.occupyWeaponRange).toBe(5);
    });

    test('an absent block falls back to the retail RulesClass defaults', () => {
        const bare = new CombatDamageRules().readIni(new IniFile('[CombatDamage]\n').getSection('CombatDamage'));
        expect(bare.occupyDamageMultiplier).toBe(1);
        expect(bare.occupyRofMultiplier).toBe(1);
        expect(bare.occupyWeaponRange).toBe(5);
    });

    test('CanOccupyFire is read off the building type and defaults to no', () => {
        const bunker = new TechnoRules(ObjectType.Building, new IniFile(NABNKR_INI).getSection('NABNKR'), 0, {});
        expect(bunker.canBeOccupied).toBe(true);
        expect(bunker.canOccupyFire).toBe(true);

        const lab = new TechnoRules(ObjectType.Building, new IniFile(CALA05_INI).getSection('CALA05'), 1, {});
        expect(lab.canOccupyFire).toBe(false);

        // Retail's BuildingTypeClass constructor leaves the field at 0 and reads
        // the key over it, so a garrisonable that never declares it cannot fire.
        const undeclared = new TechnoRules(ObjectType.Building, new IniFile('[CALA05]\nCanBeOccupied=yes\n').getSection('CALA05'), 2, {});
        expect(undeclared.canBeOccupied).toBe(true);
        expect(undeclared.canOccupyFire).toBe(false);
    });
});

describe('AC-2 the cooldown is divided by the occupant count and then by OccupyROFMultiplier', () => {
    // Retail truncates each division separately, and OccupyROFMultiplier is a
    // float32 in the exe: 1.2f is 1.20000004768..., a shade ABOVE 1.2, so a
    // quotient that would land exactly on an integer lands just under it. That
    // is why three occupants get 4 and not the 5 an exact 1.2 would give.
    test.each([[1, 16], [2, 8], [3, 4], [5, 3]])('%i occupants turn ROF=20 into %i ticks', (occupants, expected) => {
        const weapon = occupyWeapon(garrison({ occupants }));
        expect(weapon.rof).toBe(expected);
    });

    test('an empty or non-occupy-firing building keeps the weapon ROF untouched', () => {
        expect(occupyWeapon(garrison({ occupants: 0 })).rof).toBe(20);
        expect(occupyWeapon(garrison({ occupants: 5, canOccupyFire: false })).rof).toBe(20);
    });
});

describe('AC-3 the damage of an occupy-fired shot carries OccupyDamageMultiplier', () => {
    test('UCPara Damage=30 becomes 36 and UCPsychicJab Damage=63 becomes 75', () => {
        const building = garrison();
        expect(occupyWeapon(building, { name: 'UCPara', damage: 30 }).damage).toBe(36);
        expect(occupyWeapon(building, { name: 'UCPsychicJab', damage: 63 }).damage).toBe(75);
    });

    test('the product is truncated, not rounded', () => {
        // 63 x 1.2 = 75.6; retail's F2I chops toward zero.
        expect(occupyWeapon(garrison(), { damage: 63 }).damage).toBe(75);
        expect(occupyWeapon(garrison({ canOccupyFire: false }), { damage: 63 }).damage).toBe(63);
    });
});

describe('AC-4 the weapon range is replaced, not extended', () => {
    test.each([[2, 6], [3, 6], [4, 7]])('a square foundation of %i cells fires at %i cells', (size, expected) => {
        const building = garrison({ foundation: { width: size, height: size } });
        expect(occupyWeapon(building).range).toBe(expected);
    });

    test("the weapon's own Range does not reach the range test", () => {
        const building = garrison({ foundation: { width: 4, height: 4 } });
        expect(occupyWeapon(building, { range: 6 }).range).toBe(7);
        expect(occupyWeapon(building, { range: 12 }).range).toBe(7);
        // Not occupy-firing: the weapon's Range is back in charge.
        const empty = garrison({ foundation: { width: 4, height: 4 }, occupants: 0 });
        expect(occupyWeapon(empty, { range: 12 }).range).toBe(12);
    });

    test('the footprint term is the smaller side, integer-divided', () => {
        const oblong = garrison({ foundation: { width: 6, height: 3 } });
        expect(oblong.garrisonTrait.getOccupyWeaponRange()).toBe(6);
    });
});

/** Enough of a rules engine for Weapon.factory to build one occupy weapon. */
const gameRules: any = {
    getWeapon: (name: string) => ({
        name, rof: 20, damage: 30, range: 6, minimumRange: 0, burst: 1,
        projectile: 'InvisibleHigh', warhead: 'SA', speed: 100,
    }),
    getWarhead: () => ({ name: 'SA', verses: new Map() }),
    getProjectile: (name: string) => ({ name, inviso: true, iniRot: 0, isAntiGround: true, isAntiAir: false }),
    general: { prism: { type: 'GAPRIS' } },
};

describe('AC-5 CanOccupyFire=no forbids firing even when occupied', () => {
    const game: any = { rules: gameRules, map: { tiles: {}, tileOccupation: { getBridgeOnTile: () => undefined } } };
    const attackTrait = new AttackTrait({} as any, { calculateTilesForGameObject: (tile: any) => [tile] } as any);

    test('an occupied CanOccupyFire=no building is never armed', () => {
        const building = garrison({ canOccupyFire: false, occupants: 5 });
        building.garrisonTrait.updateOccupantWeapons(game);
        expect(building.armedTrait).toBeUndefined();
        expect(building.garrisonTrait.canOccupyFire()).toBe(false);
    });

    test('the fire order is refused, whatever weapon the building carries', () => {
        // Retail BuildingClass::GetFireError @0x447F10 answers ILLEGAL first.
        const building = garrison({ canOccupyFire: false, occupants: 5 });
        building.primaryWeapon = occupyWeapon(building);
        building.secondaryWeapon = undefined;
        expect(attackTrait.getAvailableWeapons(building)).toEqual([]);
        expect(attackTrait.selectDefaultWeapon(building)).toBeUndefined();
    });

    test('the same building with CanOccupyFire=yes is armed and does fire', () => {
        const building = garrison({ canOccupyFire: true, occupants: 5 });
        building.garrisonTrait.updateOccupantWeapons(game);
        expect(building.armedTrait.primaryWeapon.name).toBe('UCM1Carbine');
        expect(building.armedTrait.secondaryWeapon).toBeUndefined();

        building.primaryWeapon = building.armedTrait.primaryWeapon;
        building.secondaryWeapon = undefined;
        expect(attackTrait.getAvailableWeapons(building)).toEqual([building.primaryWeapon]);
        expect(attackTrait.selectDefaultWeapon(building)).toBe(building.primaryWeapon);
    });

    test('an empty CanOccupyFire=yes building is refused too', () => {
        const building = garrison({ canOccupyFire: true, occupants: 0 });
        building.primaryWeapon = occupyWeapon(building);
        expect(attackTrait.getAvailableWeapons(building)).toEqual([]);
    });
});

describe('AC-6 a non-positive OccupyROFMultiplier leaves only the count division', () => {
    test('OccupyROFMultiplier=0 with two occupants halves ROF=20 and stops there', () => {
        // Retail guards the second division with `> 0.0f`; no stock rules set 0,
        // but a mod that does must not divide by zero.
        const building = garrison({ occupants: 2, rules: { occupyRofMultiplier: 0 } });
        expect(occupyWeapon(building).rof).toBe(10);
    });

    test('a negative multiplier is ignored the same way', () => {
        const building = garrison({ occupants: 2, rules: { occupyRofMultiplier: -1 } });
        expect(occupyWeapon(building).rof).toBe(10);
    });
});
