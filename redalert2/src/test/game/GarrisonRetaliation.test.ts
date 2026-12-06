import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { VhpScan } from '@/game/type/VhpScan';
import { IniFile } from '@/data/IniFile';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import { Mission } from '@/game/type/Mission';

// Task yr-garrison-retaliation: an occupied building is a threat, and a busy unit still shoots back.

const tileOccupation: any = { calculateTilesForGameObject: (tile: any) => [tile], getBridgeOnTile: () => undefined };

// Only the special-threat term is live, so a candidate's threat coefficient is
// decided by SpecialThreatValue alone and the comparison is readable. Retail
// ThreatCoefficients @0x70CD10 reads the five weights from the shooter's own
// type (TechnoTypeClass+0x2C8..+0x2E8) while its house carries the threat-node
// flag (HouseClass+0x1FB), so they sit on the shooter's rules, not in [General].
const threatCoefficients: any = {
    targetEffectiveness: 0,
    targetSpecialThreat: 1,
    myEffectiveness: 0,
    targetStrength: 0,
    targetDistance: 0,
};

/** The world position of tile (rx, 0)'s centre; world x and z span the map plane. */
const worldPos = (rx: number) => ({
    x: rx * 256 + 128, y: 0, z: 128,
    distanceTo(other: any) {
        return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z);
    },
});

/** Verbatim from kflow/sources/gamemd-decompile/cache/rulesmd.ini; every other mission keeps the constructor's Retaliate=yes. */
const MISSIONS = readMissionControls(new IniFile(`
[Harvest]
Retaliate=no
Recruitable=no
Scatter=no
Rate=.016
`) as any);

const world = (overrides: any = {}): any => ({
    areFriendly: () => false,
    isValidTarget: () => true,
    createTarget: (obj: any, tile: any) => ({ obj, tile }),
    rules: {
        missionControl: (mission: Mission) => MISSIONS[mission],
        general: {
            threatPerOccupant: 10,
            paradrop: { paradropPlane: 'PDPLANE' },
        },
    },
    ...overrides,
});

describe('AC-1 an occupied building carries a threat value', () => {
    const trait = new AttackTrait({} as any, tileOccupation);
    // CAWA2A and every other garrisonable: Insignificant=yes, no ThreatPosed.
    const garrisonable = (occupants: number): any => ({
        name: 'CAWA2A',
        owner: { isNeutral: false },
        rules: { civilian: false, insignificant: true, threatPosed: 0, specialThreatValue: 0, harvester: false },
        isBuilding: () => true,
        garrisonTrait: { units: new Array(occupants).fill({}) },
    });

    test('the threat value is occupants x ThreatPerOccupant, retail GetThreatValue @0x708B40', () => {
        expect(trait.getThreatValue(garrisonable(2), world())).toBe(20);
        expect(trait.getThreatValue(garrisonable(0), world())).toBe(0);
    });

    test('a manned tank bunker is worth its linked unit\'s ThreatPosed', () => {
        const bunker: any = {
            name: 'YABNKR',
            owner: { isNeutral: false },
            rules: { civilian: false, insignificant: false, threatPosed: 0, specialThreatValue: 0, harvester: false },
            isBuilding: () => true,
            tankBunkerTrait: { getUnit: () => ({ rules: { threatPosed: 30 } }) },
        };
        expect(trait.getThreatValue(bunker, world())).toBe(30);
        bunker.tankBunkerTrait = { getUnit: () => undefined };
        expect(trait.getThreatValue(bunker, world())).toBe(0);
    });

    test('occupants make the building acquirable despite Insignificant; an empty one stays invisible', () => {
        expect(trait.canPassiveAcquire(garrisonable(1), world())).toBe(true);
        expect(trait.canPassiveAcquire(garrisonable(0), world())).toBe(false);
    });
});

// A harvester on its ore: a GatherOreTask is always queued, and it does not
// prevent opportunity fire. `mission` is the one its first task reports
// (Task.getMission): Harvest for the GatherOreTask, another to stand for a
// unit busy with an order whose mission states Retaliate=yes.
function harvesterScenario(ownerIsAi: boolean, mission: Mission = Mission.Harvest) {
    const gatherTask: any = { preventOpportunityFire: false, isAttackMove: false, getMission: () => mission };
    const added: any[] = [];
    const weapon = {
        range: 5,
        minRange: 0,
        rules: { neverUse: false, drainWeapon: false, cellRangefinding: false, range: 5 },
        warhead: { rules: { verses: new Map(), temporal: false } },
        targeting: { canTarget: () => true },
    };
    const harvester: any = {
        name: 'HARV',
        tile: { rx: 0, ry: 0, z: 0 },
        // RangeHelper reads tiles through tileOccupation only for positioned objects;
        // retaliation measures the 3D distance between the two world positions.
        position: { tileElevation: 0, worldPosition: worldPos(0) },
        sight: 6,
        owner: { isAi: ownerIsAi, isNeutral: false, isCombatant: () => true, hasThreatNode: true },
        rules: {
            threatCoefficients,
            canRetaliate: true, canPassiveAquire: true, opportunityFire: true, harvester: true,
            armor: undefined, vhpScan: VhpScan.None, distributedFire: false, movementZone: undefined,
            detectDisguise: false, deployFire: false, airstrikeTeamType: undefined, needsEngineer: false,
        },
        primaryWeapon: weapon,
        secondaryWeapon: undefined,
        isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
        unitOrderTrait: {
            hasTasks: () => true,
            getTasks: () => [gatherTask],
            getCurrentTask: () => gatherTask,
            addTask: (task: any) => { added.push(task); },
        },
    };
    return { harvester, gatherTask, added };
}

function garrison(specialThreatValue: number, rx: number) {
    return {
        name: 'CAWA2A',
        tile: { rx, ry: 0, z: 0 },
        position: { tileElevation: 0, worldPosition: worldPos(rx) },
        owner: { isNeutral: false },
        rules: {
            civilian: false, insignificant: true, threatPosed: 0, specialThreatValue,
            harvester: false, missileSpawn: false, armor: undefined,
        },
        healthTrait: { health: 100, maxHitPoints: 100, getHitPoints: () => 100 },
        isBuilding: () => true, isInfantry: () => false, isVehicle: () => false,
        isAircraft: () => false, isTechno: () => false, isOverlay: () => false,
    } as any;
}

// Task 5.4zf flipped AC-2 for the harvester: retail ValidateAttackTarget
// 0x7087C0 tests the current mission's Retaliate= for every house
// (gamemd.exe.asm:1338133-1338137), and stock [Harvest] states Retaliate=no.
describe('AC-2 a harvester on its ore does not retaliate; a unit busy with a Retaliate=yes task does', () => {
    test('5.4zf: a damaged harvester with a GatherOreTask queued ([Harvest] Retaliate=no) sets no retaliateTarget', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        const { harvester } = harvesterScenario(false);
        const attacker = garrison(0, 3);
        trait[NotifyDamage.onDamage](harvester, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
        expect((trait as any).retaliateTarget).toBeUndefined();
        expect(trait.isAnsweringHit()).toBe(false);
    });

    test('a damaged unit busy with a Move-mission task sets retaliateTarget', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        const { harvester } = harvesterScenario(false, Mission.Move);
        const attacker = garrison(0, 3);
        trait[NotifyDamage.onDamage](harvester, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
        expect((trait as any).retaliateTarget).toBe(attacker);
    });

    test('the retaliation of a unit busy with a Move-mission task fires as opportunity fire, leaving the task queued', () => {
        class TestAttackTrait extends AttackTrait {
            public createAttackTask(...args: any[]): any {
                return { marker: 'attack', args, cancel: () => undefined };
            }
        }
        const trait = new TestAttackTrait({} as any, tileOccupation);
        const { harvester, gatherTask, added } = harvesterScenario(false, Mission.Move);
        const attacker = garrison(0, 3);
        trait[NotifyDamage.onDamage](harvester, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
        trait[NotifyTick.onTick](harvester, world());
        expect((trait as any).opportunityFireTask?.marker).toBe('attack');
        expect(added).toEqual([]);
        expect(harvester.unitOrderTrait.getTasks()).toEqual([gatherTask]);
    });
});

describe('AC-3 switching away from a target the unit already holds', () => {
    const damage = (trait: AttackTrait, harvester: any, attacker: any) =>
        trait[NotifyDamage.onDamage](harvester, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });

    test('an AI house switches when the attacker outweighs the current target', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        const { harvester } = harvesterScenario(true, Mission.Move);
        (trait as any).currentTarget = { obj: garrison(0, 5) };
        const attacker = garrison(100, 3);
        damage(trait, harvester, attacker);
        expect((trait as any).retaliateTarget).toBe(attacker);
    });

    test('an AI house keeps the current target when the attacker is worth less', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        const { harvester } = harvesterScenario(true, Mission.Move);
        (trait as any).currentTarget = { obj: garrison(100, 5) };
        damage(trait, harvester, garrison(0, 3));
        expect((trait as any).retaliateTarget).toBeUndefined();
    });

    test('a human-controlled house never drops the target it already has', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        const { harvester } = harvesterScenario(false, Mission.Move);
        (trait as any).currentTarget = { obj: garrison(0, 5) };
        damage(trait, harvester, garrison(100, 3));
        expect((trait as any).retaliateTarget).toBeUndefined();
    });
});

describe('[General]ThreatPerOccupant parses with the retail default', () => {
    // GeneralRules.readIni refuses a section without these; they are irrelevant here.
    const required = 'ParadropPlane=PDPLANE\nPrerequisitePower=GAPOWR\nPrerequisiteFactory=GAWEAP\n' +
        'PrerequisiteBarracks=GAPILE\nPrerequisiteRadar=GADEPT\nPrerequisiteTech=GATECH\nPrerequisiteProc=GAREFN\n';
    const parse = (ini: string) => {
        const rules = new GeneralRules();
        rules.readIni(new IniFile('[General]\n' + required + ini).getSection('General'));
        return rules;
    };
    test('reads the key, defaulting to the hardcoded 5', () => {
        expect(parse('ThreatPerOccupant=10\n').threatPerOccupant).toBe(10);
        expect(parse('').threatPerOccupant).toBe(5);
    });
});
