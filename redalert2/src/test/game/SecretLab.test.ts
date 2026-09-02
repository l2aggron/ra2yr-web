import { describe, expect, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { FactoryType, TechnoRules } from '@/game/rules/TechnoRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { Production } from '@/game/player/production/Production';
import { Prng } from '@/game/Prng';
import { Game } from '@/game/Game';
import { drawSecretLabProduction, getSecretLabCandidates } from '@/game/SecretLab';

// Task yr-secret-lab-and-prerequisite-override. Retail HouseClass::CanBuild
// (0x4F7870) opens with two short-circuits that jump past the prerequisite,
// tech level and factory machinery alike:
//   pType->PrerequisiteOverride (+0x654) -- own any listed building and the
//     type is buildable (SEAL off a Pentagon, CLEG off the Smithsonian, YURI
//     off the Kremlin).
//   any owned building whose GetSecretProduction() is this type -- the Secret
//     Lab bonus, dealt once at scenario start by SecretLab_PickProduction
//     (0x68C050) and never re-rolled, not even on capture.
// The ini below is a verbatim excerpt of
// kflow/sources/gamemd-decompile/cache/rulesmd.ini (line numbers in the
// comments), so the keys, the values and the sections they live in are
// retail's own.

const RULES_INI = `; --- [General], rulesmd.ini lines 10, 484-490 and 261-267 ---
[General]
PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR;gs NAAPWR
PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP
PrerequisiteBarracks=NAHAND,GAPILE,YABRCK
PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS
PrerequisiteTech=GATECH,NATECH,YATECH
PrerequisiteProc=GAREFN,NAREFN,YAREFN
PrerequisiteProcAlternate=SMIN;gs still counts under a PROC listing
;GEF
;************ Secret Lab Section ************
SecretInfantry=SNIPE,TERROR,DESO,YURI

SecretUnits=TNKD,TTNK,DTRUCK

SecretBuildings=GTGCAN

; --- the Tech Secret Lab, rulesmd.ini lines 14047-14081 verbatim ---
[CASLAB]
UIName=Name:CASLAB
Name=Tech Secret Lab
;Image=CALAB
TechLevel=-1
Strength=1000
Insignificant=yes
Nominal=yes
Sight=6
Points=5
Armor=steel
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
DebrisAnims=DBRIS4LG,DBRIS4SM,DBRIS5LG,DBRIS5SM,DBRIS6SM,DBRIS7LG,DBRIS7SM
MaxDebris=8
MinDebris=4
;DamageParticleSystems=SmallGreySSys,BigGreySmokeSys
Capturable=yes
CaptureEvaEvent= EVA_SecretLabCaptured  ;Eva (and therefore 3way split) voice to use when captured
NeedsEngineer=yes
Unsellable=yes
WorkingSound=OilDerrickLoop
LeaveRubble=yes
;GEF These three would be used to allow the designer to override the normal secret lab process and specify what unit the building allows
;This will probably be overridden for use in specific maps. Note that only one object can be given by the secret lab, if more than one is specified, only one of them will actually take effect
;SecretInfantry
;SecretUnit=
:SecretBuilding=
SecretLab=yes
RadarVisible=yes;gs put on radar even if insignificant and unowned (insignificant and owned is a UC building)

; --- [GHOST] keys, rulesmd.ini from line 4014 ---
[GHOST]
UIName=Name:GHOST
Name=SEAL
Prerequisite=GAPILE,RADAR
PrerequisiteOverride=CAWA2A,CAWA2B,CAWA2C,CAWA2D ; SJM: any Pentagon building sufficient to build SEAL
TechLevel=9
Owner=British,French,Germans,Americans,Alliance

; --- [CLEG] keys, rulesmd.ini from line 4124 ---
[CLEG]
UIName=Name:CLEG
Name=Chrono Legionnaire
Prerequisite=GAPILE,TECH
PrerequisiteOverride=CAWASH16 ; SJM: Smithsonian Institute
TechLevel=10
Owner=British,French,Germans,Americans,Alliance

; --- [YURI] keys, rulesmd.ini from line 5196 ---
[YURI] ;Bender of spoons!
UIName=Name:YuriClone
Name=Yuri Clone
Prerequisite=YABRCK,NAPSIS;GEF want the basic yuri to be a little more low level now YATECH
PrerequisiteOverride=CARUS03 ; SJM: Kremlin Palace
TechLevel=10
Owner=Russians,Confederation,Africans,Arabs,YuriCountry,British,French,Germans,Americans,Alliance
SecretHouses=YuriCountry

; --- the eight [General] secret-lab candidates, keys verbatim ---
[SNIPE]
UIName=Name:SNIPE
Name=Sniper
Prerequisite=GAPILE,RADAR
TechLevel=1
Owner=British,French,Germans,Americans,Alliance

[TERROR]
UIName=Name:TERROR
Name=Terrorist
Prerequisite=NAHAND,RADAR
TechLevel=5
Owner=Russians,Confederation,Africans,Arabs

[DESO]
UIName=Name:DESO
Name=Desolater
Prerequisite=NAHAND,RADAR
TechLevel=8
Owner=Russians,Confederation,Africans,Arabs

[TNKD]
UIName=Name:TNKD
Name=Tank Destroyer
Prerequisite=GAWEAP,RADAR
TechLevel=2
Owner=British,French,Germans,Americans,Alliance

[TTNK]
UIName=Name:TTNK
Name=Tesla Tank
Prerequisite=NAWEAP,NARADR
TechLevel=10
Owner=Russians,Confederation,Africans,Arabs

[DTRUCK]
UIName=Name:DTRUCK
Name=Demolitions Truck
Prerequisite=NAWEAP,RADAR
TechLevel=10
Owner=Russians,Confederation,Africans,Arabs

[GTGCAN]
UIName=Name:GTGCAN
Name=Allied Grand Cannon
TechLevel=7
Prerequisite=RADAR,GACNST
Owner=British,French,Germans,Americans,Alliance,Russians,Confederation,Africans,Arabs,YuriCountry
`;

const ini = new IniFile(RULES_INI);

const TYPE_OF = new Map<string, ObjectType>([
    ['CASLAB', ObjectType.Building],
    ['GTGCAN', ObjectType.Building],
    ['GHOST', ObjectType.Infantry],
    ['CLEG', ObjectType.Infantry],
    ['YURI', ObjectType.Infantry],
    ['SNIPE', ObjectType.Infantry],
    ['TERROR', ObjectType.Infantry],
    ['DESO', ObjectType.Infantry],
    ['TNKD', ObjectType.Vehicle],
    ['TTNK', ObjectType.Vehicle],
    ['DTRUCK', ObjectType.Vehicle],
]);

// One rules instance per type, as the engine's own registry hands out: retail
// compares GetSecretProduction() against the type POINTER, so identity is the
// comparison under test.
const rulesCache = new Map<string, TechnoRules>();
function technoRules(name: string): TechnoRules {
    let cached = rulesCache.get(name);
    if (!cached) {
        const type = TYPE_OF.get(name);
        if (type === undefined) {
            throw new Error(`No object type declared for "${name}"`);
        }
        cached = new TechnoRules(type, ini.getSection(name), 0, {});
        rulesCache.set(name, cached);
    }
    return cached;
}

// [General] is read one block at a time: retail's own section carries no
// ParadropPlane (an engine key), so a verbatim excerpt cannot go through the
// full readIni. Both private readers are the very ones readIni calls.
const general = new GeneralRules();
(general as any).readPrereqCategories(ini.getSection('General'));
(general as any).readSecretLabLists(ini.getSection('General'));

const rules = {
    general,
    ai: { buildTech: ['NATECH', 'GATECH', 'YATECH'] },
    hasObject: (name: string, type: ObjectType) => TYPE_OF.get(name) === type && !!ini.getSection(name),
    getObject: (name: string, type: ObjectType) => {
        if (TYPE_OF.get(name) !== type) {
            throw new Error(`Wrong type requested for "${name}"`);
        }
        return technoRules(name);
    },
    getSuperWeapon: (name: string) => {
        throw new Error(`No super weapon rules in this fixture ("${name}")`);
    },
};

const ALLIED_OWNER = ['British', 'French', 'Germans', 'Americans', 'Alliance'];
const FACTORY_OF = new Map<string, FactoryType>([
    ['GACNST', FactoryType.BuildingType],
    ['GAPILE', FactoryType.InfantryType],
    ['GAWEAP', FactoryType.UnitType],
]);

function building(name: string, secretProduction?: TechnoRules) {
    return {
        name,
        factoryTrait: FACTORY_OF.has(name) ? { type: FACTORY_OF.get(name) } : undefined,
        rules: { owner: ALLIED_OWNER, naval: false },
        secretProduction,
    };
}

function playerWith(buildings: any[], techLevel = 10) {
    const player: any = {
        country: { name: 'Americans' },
        isAi: false,
        buildings: new Set(buildings),
        getOwnedObjectsByType: () => [],
        techLevel,
    };
    player.production = new Production(player, techLevel, { superWeapons: true }, rules, [...rulesCache.values()]);
    return player;
}

function canBuild(player: any, name: string) {
    return player.production.isAvailableForProduction(technoRules(name));
}

// The eight candidates the [General] lists concatenate into, in retail's index
// order: 4 infantry, then 3 units, then 1 building.
const CANDIDATE_NAMES = ['SNIPE', 'TERROR', 'DESO', 'YURI', 'TNKD', 'TTNK', 'DTRUCK', 'GTGCAN'];

function scriptedRng(rolls: number[]) {
    const ranges: number[][] = [];
    let index = 0;
    return {
        ranges,
        next: (min: number, max: number) => {
            ranges.push([min, max]);
            if (index >= rolls.length) {
                throw new Error('scriptedRng ran out of rolls');
            }
            return rolls[index++];
        },
    };
}

function labs(count: number): { secretProduction?: TechnoRules }[] {
    return Array.from({ length: count }, () => ({}));
}

describe('AC-1: the rules parser reads the secret-lab keys', () => {
    test('[CASLAB] SecretLab=yes', () => {
        expect(technoRules('CASLAB').secretLab).toBe(true);
        // Every other building in the fixture stays out of the lab vector.
        expect(technoRules('GTGCAN').secretLab).toBe(false);
    });
    test('PrerequisiteOverride is read off the type, not [General]', () => {
        expect(technoRules('GHOST').prerequisiteOverride).toEqual(['CAWA2A', 'CAWA2B', 'CAWA2C', 'CAWA2D']);
        expect(technoRules('CLEG').prerequisiteOverride).toEqual(['CAWASH16']);
        expect(technoRules('YURI').prerequisiteOverride).toEqual(['CARUS03']);
        expect(technoRules('SNIPE').prerequisiteOverride).toEqual([]);
    });
    test('[General] carries the three candidate lists', () => {
        expect(general.secretInfantry).toEqual(['SNIPE', 'TERROR', 'DESO', 'YURI']);
        expect(general.secretUnits).toEqual(['TNKD', 'TTNK', 'DTRUCK']);
        expect(general.secretBuildings).toEqual(['GTGCAN']);
    });
    test('the excerpt parses whole, [YURI] SecretHouses and all', () => {
        // SecretHouses is unread by this engine and by the decompiled draw; it
        // is here to prove the verbatim section survives the parser.
        expect(ini.getSection('YURI')?.getString('SecretHouses')).toBe('YuriCountry');
        expect(technoRules('YURI').techLevel).toBe(10);
    });
});

describe('AC-2: PrerequisiteOverride skips Prerequisite and TechLevel', () => {
    // [GHOST] Prerequisite=GAPILE,RADAR, TechLevel=9. The house below has no
    // barracks, no radar and a tech level of 5.
    test('one Pentagon and the SEAL is buildable', () => {
        expect(canBuild(playerWith([building('CAWA2A')], 5), 'GHOST')).toBe(true);
    });
    test('any building on the list will do', () => {
        expect(canBuild(playerWith([building('CAWA2D')], 5), 'GHOST')).toBe(true);
    });
    test('without one, the prerequisites and tech level decide', () => {
        expect(canBuild(playerWith([building('GACNST')], 5), 'GHOST')).toBe(false);
    });
    test('the override is per type: a Smithsonian does not build a SEAL', () => {
        const smithsonian = playerWith([building('CAWASH16')], 5);
        expect(canBuild(smithsonian, 'GHOST')).toBe(false);
        expect(canBuild(smithsonian, 'CLEG')).toBe(true);
    });
    test('and per house: the neighbour owning the Pentagon gains nothing', () => {
        expect(canBuild(playerWith([building('CAWA2A')], 5), 'CLEG')).toBe(false);
        expect(canBuild(playerWith([building('CARUS03')], 5), 'YURI')).toBe(true);
    });
});

describe('AC-3: the scenario-start draw', () => {
    test('the three lists concatenate into one index space', () => {
        expect(getSecretLabCandidates(rules).map((r) => r.name)).toEqual(CANDIDATE_NAMES);
    });
    test('an index maps to the concatenated position, list boundaries and all', () => {
        const candidates = getSecretLabCandidates(rules);
        const rng = scriptedRng([0, 3, 4, 6, 7]);
        const drawn = labs(5);
        drawSecretLabProduction(drawn, candidates, rng.next);
        expect(drawn.map((lab) => lab.secretProduction?.name)).toEqual([
            'SNIPE', // 0 -- head of SecretInfantry
            'YURI', // 3 -- last of SecretInfantry
            'TNKD', // 4 -- first of SecretUnits
            'DTRUCK', // 6 -- last of SecretUnits
            'GTGCAN', // 7 -- the lone SecretBuildings entry
        ]);
    });
    test('only the upper bound shrinks, and the raw roll still indexes', () => {
        // Retail's de-duplication is broken: the compacted scratch array is
        // never read back (0x68C050), so two labs can draw the same bonus and
        // later labs skew toward the head of the list. Reproduced on purpose.
        const candidates = getSecretLabCandidates(rules);
        const rng = scriptedRng([2, 2, 2]);
        const drawn = labs(3);
        drawSecretLabProduction(drawn, candidates, rng.next);
        expect(drawn.map((lab) => lab.secretProduction?.name)).toEqual(['DESO', 'DESO', 'DESO']);
        expect(rng.ranges).toEqual([[0, 7], [0, 6], [0, 5]]);
    });
    test('the same seed deals the same bonuses', () => {
        const candidates = getSecretLabCandidates(rules);
        const run = () => {
            const prng = new Prng(20260902);
            const drawn = labs(3);
            drawSecretLabProduction(drawn, candidates, (min, max) => prng.generateRandomInt(min, max));
            return drawn.map((lab) => lab.secretProduction?.name);
        };
        const first = run();
        expect(run()).toEqual(first);
        for (const name of first) {
            expect(CANDIDATE_NAMES).toContain(name as string);
        }
    });
});

describe('AC-4: more labs than candidates and nobody is dealt anything', () => {
    test('9 labs against 8 candidates leaves every bonus unset', () => {
        const candidates = getSecretLabCandidates(rules);
        const rng = scriptedRng([]);
        const drawn = labs(9);
        drawSecretLabProduction(drawn, candidates, rng.next);
        expect(drawn.every((lab) => lab.secretProduction === undefined)).toBe(true);
        // The bail-out happens before the RNG is touched, so the draw stays in
        // sync across clients.
        expect(rng.ranges).toEqual([]);
    });
    test('8 labs against 8 candidates still draw', () => {
        const drawn = labs(8);
        drawSecretLabProduction(drawn, getSecretLabCandidates(rules), scriptedRng([0, 0, 0, 0, 0, 0, 0, 0]).next);
        expect(drawn.every((lab) => lab.secretProduction?.name === 'SNIPE')).toBe(true);
    });
});

describe('AC-5: owning the lab makes its bonus buildable', () => {
    // [TTNK] Prerequisite=NAWEAP,NARADR, TechLevel=10, Owner= the four Soviet
    // countries -- unreachable for an Allied house by every other route.
    test('a captured lab dealt TTNK builds it with no war factory at all', () => {
        const lab = building('CASLAB', technoRules('TTNK'));
        expect(canBuild(playerWith([lab]), 'TTNK')).toBe(true);
    });
    test('an Allied war factory alone does not', () => {
        expect(canBuild(playerWith([building('GACNST'), building('GAWEAP')]), 'TTNK')).toBe(false);
    });
    test('the lab grants its own bonus only', () => {
        const lab = building('CASLAB', technoRules('TTNK'));
        expect(canBuild(playerWith([lab]), 'DTRUCK')).toBe(false);
    });
    test('losing the lab takes the bonus away', () => {
        const lab = building('CASLAB', technoRules('TTNK'));
        const player = playerWith([lab]);
        expect(canBuild(player, 'TTNK')).toBe(true);
        player.buildings.delete(lab);
        expect(canBuild(player, 'TTNK')).toBe(false);
    });
});

describe('AC-6: capture does not re-roll the bonus', () => {
    test('the bonus travels with the building to its new owner', () => {
        const lab = building('CASLAB', technoRules('TTNK'));
        const oldOwner = playerWith([lab]);
        const newOwner = playerWith([]);
        const before = lab.secretProduction;

        // What Game.changeObjectOwner does to the two building sets; the
        // building object -- and the field retail keeps at BuildingClass+0x6F4
        // -- is the same one.
        oldOwner.buildings.delete(lab);
        newOwner.buildings.add(lab);

        expect(lab.secretProduction).toBe(before as TechnoRules);
        expect(canBuild(newOwner, 'TTNK')).toBe(true);
        expect(canBuild(oldOwner, 'TTNK')).toBe(false);
    });
});

describe('AC-3: the draw Game.init runs picks the labs out of the world', () => {
    test('every SecretLab building is dealt a bonus and nothing else is', () => {
        const lab = { isBuilding: () => true, rules: technoRules('CASLAB'), secretProduction: undefined as any };
        const grandCannon = { isBuilding: () => true, rules: technoRules('GTGCAN'), secretProduction: undefined as any };
        const tank = { isBuilding: () => false, rules: technoRules('TTNK'), secretProduction: undefined as any };
        const prng = new Prng(20260902);
        const game: any = {
            rules,
            world: { getAllObjects: () => [tank, lab, grandCannon] },
            generateRandomInt: (min: number, max: number) => prng.generateRandomInt(min, max),
        };
        Game.prototype.assignSecretLabProduction.call(game);
        expect(CANDIDATE_NAMES).toContain(lab.secretProduction?.name as string);
        expect(grandCannon.secretProduction).toBeUndefined();
        expect(tank.secretProduction).toBeUndefined();
    });
});

describe('regression: neither route, neither bypass', () => {
    test('a TechLevel=-1 building stays unbuildable', () => {
        expect(canBuild(playerWith([building('GACNST')]), 'CASLAB')).toBe(false);
    });
    test('and so does a type whose prerequisites are simply unmet', () => {
        expect(canBuild(playerWith([building('GACNST')]), 'SNIPE')).toBe(false);
    });
});
