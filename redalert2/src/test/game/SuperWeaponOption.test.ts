import { describe, expect, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { FactoryType, TechnoRules } from '@/game/rules/TechnoRules';
import { SuperWeaponRules } from '@/game/rules/SuperWeaponRules';
import { GeneralRules, PrereqCategory } from '@/game/rules/GeneralRules';
import { Production } from '@/game/player/production/Production';
import { SuperWeaponTrait } from '@/game/gameobject/trait/SuperWeaponTrait';
import { SuperWeaponsTrait } from '@/game/player/trait/SuperWeaponsTrait';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';

// Task yr-superweapon-checkbox-hides-labs. The lobby's Superweapons option acts
// in TWO retail places, established by decompile (see the hypothesis page
// hypothesis-superweapon-option-buildability):
//   HouseClass::CanBuild 0x4F7870          -- a BUILDING type with a
//     DisableableFromShell super weapon is unbuildable while the option is off,
//     UNLESS it is listed in [AI] BuildTech (stock: NATECH,GATECH,YATECH).
//   HouseClass::UpdateSuperWeaponsOwned 0x50AF10 -- the weapon itself is taken
//     off the owner regardless, so a battle lab builds but its Force Shield
//     never appears.
// The engine had only the first half and without the BuildTech exemption, so
// the labs -- and the whole tech tree above them -- vanished with the option off.

const RULES_INI = `[ForceShieldSpecial]
DisableableFromShell=yes
Type=ForceShield
RechargeTime=3

[PsychicRevealSpecial]
DisableableFromShell=no
Type=PsychicReveal
RechargeTime=3

[PsychicDominatorSpecial]
DisableableFromShell=yes
Type=PsychicDominator
RechargeTime=7

[YATECH]
Owner=YuriCountry
TechLevel=10
Prerequisite=YAWEAP,YACNST,RADAR
SuperWeapon=ForceShieldSpecial

[YAPPET]
Owner=YuriCountry
TechLevel=10
Prerequisite=YATECH
SuperWeapon=PsychicDominatorSpecial

[NAPSIS]
Owner=YuriCountry
TechLevel=10
Prerequisite=YACNST
SuperWeapon=PsychicRevealSpecial

[YURIPR]
Owner=YuriCountry
TechLevel=10
Prerequisite=YABRCK,TECH

[LTNK]
Owner=YuriCountry
TechLevel=5
Prerequisite=YAWEAP,PROC
`;

const ini = new IniFile(RULES_INI);

function technoRules(name: string, type: ObjectType = ObjectType.Building) {
    return new TechnoRules(type, ini.getSection(name), 0, {});
}
function superWeaponRules(name: string) {
    return new SuperWeaponRules(0).readIni(ini.getSection(name));
}

const SUPER_WEAPONS = new Map([
    ['ForceShieldSpecial', superWeaponRules('ForceShieldSpecial')],
    ['PsychicRevealSpecial', superWeaponRules('PsychicRevealSpecial')],
    ['PsychicDominatorSpecial', superWeaponRules('PsychicDominatorSpecial')],
]);

const rules = {
    general: {
        prereqCategories: new Map<PrereqCategory, string[]>([
            [PrereqCategory.Power, ['YAPOWR']],
            [PrereqCategory.Factory, ['YAWEAP']],
            [PrereqCategory.Barracks, ['YABRCK']],
            [PrereqCategory.Radar, ['NAPSIS']],
            [PrereqCategory.Tech, ['YATECH']],
            [PrereqCategory.Proc, ['YAREFN']],
        ]),
        prerequisiteProcAlternate: ['SMIN'],
    },
    // Stock rulesmd [AI] BuildTech=NATECH,GATECH,YATECH.
    ai: { buildTech: ['NATECH', 'GATECH', 'YATECH'] },
    getSuperWeapon: (name: string) => {
        const swRules = SUPER_WEAPONS.get(name);
        if (!swRules) {
            throw new Error(`Unknown super weapon "${name}"`);
        }
        return swRules;
    },
};

const ALL_OBJECTS = ['YATECH', 'YAPPET', 'NAPSIS', 'YURIPR'].map((name) => technoRules(name));

function building(name: string) {
    return {
        name,
        // YACNST is the construction yard, YAWEAP the war factory: without both
        // the availability check never reaches the prerequisites.
        factoryTrait: { type: name === 'YAWEAP' ? FactoryType.UnitType : FactoryType.BuildingType },
        rules: { owner: ['YuriCountry'], naval: false },
    };
}
function playerWith(buildings: string[], vehicles: string[] = []) {
    return {
        country: { name: 'YuriCountry' },
        isAi: false,
        buildings: new Set(buildings.map(building)),
        getOwnedObjectsByType: (type: ObjectType) => (type === ObjectType.Vehicle ? vehicles.map((name) => ({ name })) : []),
    };
}
function production(player: any, superWeapons: boolean, availableObjects = ALL_OBJECTS) {
    return new Production(player, 10, { superWeapons }, rules, availableObjects);
}

describe('AC-1: [AI] BuildTech exempts the battle labs from the option', () => {
    // The Yuri Battle Lab is the reported symptom: radar (NAPSIS) built, lab
    // never offered, so no Yuri Prime / Genetic Mutator / Mastermind.
    const player = playerWith(['YACNST', 'YAWEAP', 'NAPSIS']);

    test('a BuildTech building stays available with the option off', () => {
        expect(production(player, false).isAvailableForProduction(technoRules('YATECH'))).toBe(true);
    });
    test('and with the option on', () => {
        expect(production(player, true).isAvailableForProduction(technoRules('YATECH'))).toBe(true);
    });
    test('the prerequisites still decide: no radar, no lab', () => {
        const noRadar = playerWith(['YACNST', 'YAWEAP']);
        expect(production(noRadar, false).isAvailableForProduction(technoRules('YATECH'))).toBe(false);
    });
});

describe('AC-2: the option is honoured at the grant', () => {
    function spawn(superWeaponName: string, superWeapons: boolean) {
        const player: any = { superWeaponsTrait: new SuperWeaponsTrait() };
        const world = {
            gameOpts: { superWeapons },
            rules,
            createSuperWeapon: (name: string) => ({ name, rules: SUPER_WEAPONS.get(name)! }),
        };
        const trait = new SuperWeaponTrait(superWeaponName);
        trait[NotifySpawn.onSpawn]({ owner: player }, world);
        return player.superWeaponsTrait.getAll().map((sw: any) => sw.name);
    }

    test('option off: a DisableableFromShell=yes weapon is not granted', () => {
        expect(spawn('ForceShieldSpecial', false)).toEqual([]);
        expect(spawn('PsychicDominatorSpecial', false)).toEqual([]);
    });
    test('option off: a DisableableFromShell=no weapon is still granted', () => {
        expect(spawn('PsychicRevealSpecial', false)).toEqual(['PsychicRevealSpecial']);
    });
    test('option on: every weapon is granted', () => {
        expect(spawn('ForceShieldSpecial', true)).toEqual(['ForceShieldSpecial']);
        expect(spawn('PsychicRevealSpecial', true)).toEqual(['PsychicRevealSpecial']);
    });
});

describe('AC-4: a non-BuildTech super weapon building is banned while the option is off', () => {
    // One rule, one code path: the human sidebar and the bot both read
    // isAvailableForProduction, so neither is offered the Psychic Dominator.
    const player = playerWith(['YACNST', 'YAWEAP', 'NAPSIS', 'YATECH']);

    test('option off: the Psychic Dominator is not available', () => {
        expect(production(player, false).isAvailableForProduction(technoRules('YAPPET'))).toBe(false);
    });
    test('option on: it is available again', () => {
        expect(production(player, true).isAvailableForProduction(technoRules('YAPPET'))).toBe(true);
    });
    test('option off: a DisableableFromShell=no structure is untouched', () => {
        expect(production(playerWith(['YACNST', 'YAWEAP']), false).isAvailableForProduction(technoRules('NAPSIS'))).toBe(true);
    });
    test('the ban is building-only, as retail checks WhatAmI() == BuildingType', () => {
        // A vehicle carrying a SuperWeapon (retail has none, mods may) is not
        // reached by the CanBuild clause.
        const vehicle = technoRules('YAPPET', ObjectType.Vehicle);
        expect(production(playerWith(['YACNST', 'YAWEAP', 'YATECH']), false).isAvailableForProduction(vehicle)).toBe(true);
    });
});

describe('AC-5: PrerequisiteProcAlternate', () => {
    test('[General] PrerequisiteProcAlternate is parsed', () => {
        const generalIni = new IniFile(`[General]
PrerequisitePower=YAPOWR
PrerequisiteFactory=YAWEAP
PrerequisiteBarracks=YABRCK
PrerequisiteRadar=NAPSIS
PrerequisiteTech=YATECH
PrerequisiteProc=YAREFN
PrerequisiteProcAlternate=SMIN
`).getSection('General');
        const general = new GeneralRules();
        (general as any).readPrereqCategories(generalIni);
        expect(general.prerequisiteProcAlternate).toEqual(['SMIN']);
        expect(general.prereqCategories.get(PrereqCategory.Proc)).toEqual(['YAREFN']);
    });
    test('an undeployed Slave Miner satisfies PROC', () => {
        const packed = playerWith(['YACNST', 'YAWEAP'], ['SMIN']);
        expect(production(packed, false).isAvailableForProduction(technoRules('LTNK', ObjectType.Vehicle))).toBe(true);
    });
    test('without one, PROC is unmet', () => {
        const noMiner = playerWith(['YACNST', 'YAWEAP'], ['LTNK']);
        expect(production(noMiner, false).isAvailableForProduction(technoRules('LTNK', ObjectType.Vehicle))).toBe(false);
    });
    test('a deployed Slave Miner (a YAREFN building) satisfies PROC as before', () => {
        const deployed = playerWith(['YACNST', 'YAWEAP', 'YAREFN']);
        expect(production(deployed, false).isAvailableForProduction(technoRules('LTNK', ObjectType.Vehicle))).toBe(true);
    });
});
