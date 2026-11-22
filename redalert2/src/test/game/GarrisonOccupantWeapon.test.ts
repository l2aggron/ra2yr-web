import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { Traits } from '@/game/Traits';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { IniFile } from '@/data/IniFile';
import { SideType } from '@/game/SideType';

// Task yr-garrison-firing-occupant-weapon: retail BuildingClass::GetWeapon
// @0x4526F0 resolves the shot from Occupants[FiringOccupantIndex] - that man's
// OccupyWeapon, his EliteOccupyWeapon when HE is elite, his own Primary when he
// declares neither - and ignores the weapon index.
// [[hypothesis-garrison-combat-modifiers]], [[hypothesis-occupant-kill-credit]].

/** rulesmd.ini [E1], the head of the section, verbatim. */
const E1_INI = `[E1]
UIName=Name:E1
Name=GI
Image=GI
Category=Soldier
Primary=M60
Secondary=Para
Occupier=yes ; I can Occupy UC buildings
OccupyWeapon=UCPara; The weapon I use while Occupying.  Defaults to 0 (Primary)
EliteOccupyWeapon=UCElitePara; The weapon I use while Occupying.  Defaults to 0 (Primary)
`;

/** rulesmd.ini [INIT], the head of the section, verbatim. */
const INIT_INI = `[INIT]
UIName=Name:INIT
Name=Yuri Initiate
Category=Soldier
Primary=PsychicJab
OccupyWeapon=UCPsychicJab; The weapon I use while Occupying.  Defaults to 0 (Primary)
EliteOccupyWeapon=UCElitePsychicJab; The weapon I use while Occupying.  Defaults to 0 (Primary)
Occupier=yes ; I can Occupy UC buildings
`;

// Retail ships no Occupier=yes infantry without an OccupyWeapon, but the engine
// branch exists for one - so the case is built by striking the two keys out of
// the verbatim [E1] block rather than by inventing a section.
const E1_NO_OCCUPY_INI = E1_INI.replace(/^(?:Elite)?OccupyWeapon=.*\n/gm, '');
// rulesmd.ini [E1] also declares ElitePrimary=M60E, which the head excerpt above omits.
const E1_ELITE_PRIMARY_INI = E1_NO_OCCUPY_INI.replace(/^Primary=.*\n/m, (line) => `${line}ElitePrimary=M60E\n`);
// An elite man with OccupyWeapon and ElitePrimary but no EliteOccupyWeapon.
const E1_OCCUPY_ELITE_PRIMARY_INI = E1_INI.replace(/^EliteOccupyWeapon=.*\n/m, '')
    .replace(/^Primary=.*\n/m, (line) => `${line}ElitePrimary=M60E\n`);

function infantryRules(ini: string, section: string, index: number): TechnoRules {
    return new TechnoRules(ObjectType.Infantry, new IniFile(ini).getSection(section), index, {});
}

const e1 = infantryRules(E1_INI, 'E1', 0);
const init = infantryRules(INIT_INI, 'INIT', 1);
const e1NoOccupyWeapon = infantryRules(E1_NO_OCCUPY_INI, 'E1', 2);
const e1ElitePrimary = infantryRules(E1_ELITE_PRIMARY_INI, 'E1', 5);
const e1OccupyElitePrimary = infantryRules(E1_OCCUPY_ELITE_PRIMARY_INI, 'E1', 6);

const combatDamage = new CombatDamageRules().readIni(new IniFile('[CombatDamage]\n').getSection('CombatDamage'));

/** Enough of a rules engine for Weapon.factory to build any of the occupy weapons. */
const gameRules: any = {
    getWeapon: (name: string) => ({
        name, rof: 20, damage: 30, range: 6, minimumRange: 0, burst: 1,
        projectile: 'InvisibleHigh', warhead: 'SA', speed: 100,
    }),
    getWarhead: () => ({ name: 'SA', verses: new Map() }),
    getProjectile: (name: string) => ({ name, inviso: true, iniRot: 0, isAntiGround: true, isAntiAir: false }),
    general: { prism: { type: 'GAPRIS' } },
};
const game: any = { rules: gameRules, map: { tiles: {}, tileOccupation: { getBridgeOnTile: () => undefined } } };

function occupant(rules: TechnoRules, veteranLevel: VeteranLevel = VeteranLevel.None): any {
    return { name: rules.name, rules, veteranLevel };
}

function garrison(occupants: any[], buildingRules: any = {}): any {
    const foundation = { width: 2, height: 2 };
    const building: any = {
        name: 'NABNKR',
        rules: {
            canBeOccupied: true, canOccupyFire: true, primary: undefined, secondary: undefined,
            insignificant: false, civilian: false, threatPosed: 0, specialThreatValue: 0, harvester: false,
            ...buildingRules,
        },
        art: { foundation },
        traits: new Traits(),
        healthTrait: { health: 600 },
        veteranLevel: VeteranLevel.None,
        owner: { isNeutral: false, country: { side: SideType.Nod } },
        explodes: false,
        getFoundation: () => foundation,
        isBuilding: () => true, isUnit: () => false, isInfantry: () => false,
        isVehicle: () => false, isAircraft: () => false, isTechno: () => true,
        addTrait: (trait: any) => building.traits.add(trait),
    };
    building.garrisonTrait = new GarrisonTrait(building, 0.25, 5, combatDamage as any);
    building.traits.add(building.garrisonTrait);
    (building.garrisonTrait as any).units.push(...occupants);
    building.garrisonTrait.updateOccupantWeapons(game);
    return building;
}

/** One shot: the index advances as the bullet leaves, the tick installs the next man's gun. */
function fireAndSettle(building: any): string | undefined {
    building.garrisonTrait.advanceFiringOccupant();
    building.garrisonTrait[NotifyTick.onTick](building, game);
    return building.armedTrait?.primaryWeapon?.name;
}

describe('AC-1 the weapon is the firing occupant\'s OccupyWeapon', () => {
    test('a GI and an Initiate alternate UCPara and UCPsychicJab, shot after shot', () => {
        const building = garrison([occupant(e1), occupant(init)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPara');
        expect(fireAndSettle(building)).toBe('UCPsychicJab');
        expect(fireAndSettle(building)).toBe('UCPara');
        expect(fireAndSettle(building)).toBe('UCPsychicJab');
    });

    test('the weapon follows the turn even when the first man carries one', () => {
        // The old selection took the FIRST occupant with an OccupyWeapon, so an
        // Initiate behind a GI never got to use its 63-damage jab.
        const building = garrison([occupant(e1), occupant(init)]);
        building.garrisonTrait.advanceFiringOccupant();
        expect(building.garrisonTrait.getOccupantWeaponName()).toBe('UCPsychicJab');
    });

    test('the shared cooldown survives handing the trigger over', () => {
        const building = garrison([occupant(e1), occupant(init)]);
        building.armedTrait.primaryWeapon.setCooldownTicks(9);
        expect(fireAndSettle(building)).toBe('UCPsychicJab');
        expect(building.armedTrait.primaryWeapon.getCooldownTicks()).toBe(9);
    });
});

describe('AC-2 elite-ness is the occupant\'s, not the building\'s', () => {
    test('an elite GI fires UCElitePara; a veteran one still fires UCPara', () => {
        expect(garrison([occupant(e1, VeteranLevel.Elite)]).armedTrait.primaryWeapon.name).toBe('UCElitePara');
        expect(garrison([occupant(e1, VeteranLevel.Veteran)]).armedTrait.primaryWeapon.name).toBe('UCPara');
        expect(garrison([occupant(e1, VeteranLevel.None)]).armedTrait.primaryWeapon.name).toBe('UCPara');
    });

    test('in a mixed garrison the elite flag rotates with the weapon', () => {
        const building = garrison([occupant(e1, VeteranLevel.Elite), occupant(init, VeteranLevel.None)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('UCElitePara');
        expect(fireAndSettle(building)).toBe('UCPsychicJab');
        expect(fireAndSettle(building)).toBe('UCElitePara');
    });

    test('the building\'s own veterancy never picks the elite weapon', () => {
        const building = garrison([occupant(e1, VeteranLevel.None)]);
        building.veteranLevel = VeteranLevel.Elite;
        building.garrisonTrait[NotifyTick.onTick](building, game);
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPara');
    });
});

describe('AC-3 no OccupyWeapon falls back to the occupant\'s Primary', () => {
    test('an Occupier=yes GI stripped of both occupy keys fires M60, and the building is armed', () => {
        expect(e1NoOccupyWeapon.occupier).toBe(true);
        expect(e1NoOccupyWeapon.occupyWeapon).toBeUndefined();
        expect(e1NoOccupyWeapon.primary).toBe('M60');

        const building = garrison([occupant(e1NoOccupyWeapon)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('M60');
        expect(building.garrisonTrait.canOccupyFire()).toBe(true);
    });

    test('the fallback is Primary, not Secondary; an elite man with no ElitePrimary uses it too', () => {
        expect(e1NoOccupyWeapon.secondary).toBe('Para');
        const building = garrison([occupant(e1NoOccupyWeapon, VeteranLevel.Elite)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('M60');
    });

    test('an elite man with no occupy keys fires his ElitePrimary (GetWeapon(0) as he sees it)', () => {
        expect(e1ElitePrimary.elitePrimary).toBe('M60E');
        expect(garrison([occupant(e1ElitePrimary, VeteranLevel.Elite)]).armedTrait.primaryWeapon.name).toBe('M60E');
        expect(garrison([occupant(e1ElitePrimary, VeteranLevel.Veteran)]).armedTrait.primaryWeapon.name).toBe('M60');
    });

    test('EliteOccupyWeapon absent: an elite man fires his ElitePrimary, not his OccupyWeapon', () => {
        // BuildingClass::GetWeapon @0x4526F0: elite with no EliteOccupyWeapon
        // takes occupant.GetWeapon(0), never OccupyWeapon.
        expect(e1OccupyElitePrimary.occupyWeapon).toBe('UCPara');
        expect(e1OccupyElitePrimary.eliteOccupyWeapon).toBeUndefined();
        const building = garrison([occupant(e1OccupyElitePrimary, VeteranLevel.Elite)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('M60E');
        expect(garrison([occupant(e1OccupyElitePrimary, VeteranLevel.None)]).armedTrait.primaryWeapon.name).toBe('UCPara');
    });

    test('a garrison of only such men still arms the building', () => {
        // The old find(u => u.rules.occupyWeapon) skipped them, leaving it unarmed.
        const building = garrison([occupant(e1NoOccupyWeapon), occupant(e1NoOccupyWeapon)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('M60');
    });
});

describe('AC-4 the weapon index does not change the answer', () => {
    const attackTrait = new AttackTrait({} as any, { calculateTilesForGameObject: (tile: any) => [tile] } as any);

    test('an occupy-firing building carries one weapon, so a secondary request gets the same one', () => {
        // The building declares a real Secondary: installing the occupant's gun must drop it.
        const building = garrison([occupant(init)], { secondary: 'Para' });
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPsychicJab');
        expect(building.armedTrait.secondaryWeapon).toBeUndefined();

        building.primaryWeapon = building.armedTrait.primaryWeapon;
        building.secondaryWeapon = building.armedTrait.secondaryWeapon;
        // Nod reads the secondary slot first, GDI the primary; both land on the
        // one occupy weapon.
        expect(attackTrait.getAvailableWeapons(building, true, false)).toEqual([building.primaryWeapon]);
        building.owner.country.side = SideType.GDI;
        expect(attackTrait.getAvailableWeapons(building, true, false)).toEqual([building.primaryWeapon]);
    });
});

describe('yr-open-transport-weapon AC-9: OpenTransportWeapon leaves occupy-firing alone', () => {
    // A garrisoned occupant is never "riding an open-topped transport", so
    // BuildingClass::GetWeapon @0x4526F0 (occupied firing) and
    // TechnoClass::SelectWeapon's OpenTransportWeapon branch (open-topped riding,
    // gated on InOpenToppedTransport) are disjoint code paths in retail; declaring
    // the key on an Occupier=yes infantry must not touch OccupyWeapon selection.
    const e1WithOpenTransportWeapon = infantryRules(
        E1_INI.replace(/^EliteOccupyWeapon=.*\n/m, (line) => `${line}OpenTransportWeapon=1\n`),
        'E1',
        4,
    );

    test('a GI declaring OpenTransportWeapon still fires UCPara while garrisoned', () => {
        expect(e1WithOpenTransportWeapon.openTransportWeapon).toBe(1);
        const building = garrison([occupant(e1WithOpenTransportWeapon)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPara');
    });
});

describe('AC-6 the firing index wraps at the advance, modulo the current occupant count', () => {
    test('a lone GI fires three shots, an Initiate walks in: the next shooter is the GI', () => {
        const building = garrison([occupant(e1)]);
        expect(fireAndSettle(building)).toBe('UCPara');
        expect(fireAndSettle(building)).toBe('UCPara');
        expect(fireAndSettle(building)).toBe('UCPara');
        (building.garrisonTrait as any).units.push(occupant(init));
        building.garrisonTrait.updateOccupantWeapons(game);
        expect(building.garrisonTrait.getFiringOccupant().name).toBe('E1');
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPara');
    });

    test('an empty garrison advances to index 0', () => {
        const building = garrison([]);
        building.garrisonTrait.advanceFiringOccupant();
        expect((building.garrisonTrait as any).firingOccupantIndex).toBe(0);
    });
});

describe('SPEC-GAR-17 emptying the garrison resets the firing index to 0', () => {
    test('three men fire two shots, are evacuated, three re-enter: occupant 0 shoots next', () => {
        const building = garrison([occupant(e1), occupant(init), occupant(e1)]);
        const trait: any = building.garrisonTrait;
        fireAndSettle(building);
        fireAndSettle(building);
        expect(trait.firingOccupantIndex).toBe(2);
        // The immediate-destroy path empties the list (evacuate shares the reset).
        trait[NotifyDestroy.onDestroy](building, { destroyObject: () => undefined } as any, undefined, true);
        expect(trait.isOccupied()).toBe(false);
        trait.units.push(occupant(init), occupant(e1), occupant(e1));
        building.garrisonTrait.updateOccupantWeapons(game);
        expect(trait.getFiringOccupant().name).toBe('INIT');
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPsychicJab');
    });
});

describe('AC-5 the installed weapon is recomputed when the occupant set changes', () => {
    test('evicting the man whose turn it is leaves a surviving occupant\'s weapon', () => {
        const building = garrison([occupant(e1), occupant(init)]);
        expect(fireAndSettle(building)).toBe('UCPsychicJab');

        // The Initiate is killed mid-cycle; the index must not point past the end.
        (building.garrisonTrait as any).units.splice(1, 1);
        building.garrisonTrait[NotifyTick.onTick](building, game);
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPara');
    });

    test('a new occupant joining the rotation gets his turn', () => {
        const building = garrison([occupant(e1)]);
        expect(building.armedTrait.primaryWeapon.name).toBe('UCPara');
        (building.garrisonTrait as any).units.push(occupant(init));
        building.garrisonTrait.updateOccupantWeapons(game);
        expect(fireAndSettle(building)).toBe('UCPsychicJab');
    });
});
