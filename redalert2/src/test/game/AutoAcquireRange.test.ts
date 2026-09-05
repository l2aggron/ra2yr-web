import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { ArmedTrait } from '@/game/gameobject/trait/ArmedTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { VhpScan } from '@/game/type/VhpScan';

// Task yr-auto-acquire-range: how far an idle unit scans, and how far a unit
// under fire will answer its attacker.

// No bridge anywhere in these scenarios; RangeHelper asks every cell.
const tileOccupation: any = {
    calculateTilesForGameObject: (tile: any) => [tile],
    getBridgeOnTile: () => undefined,
};

// RangeHelper measures in leptons through three.js vectors; 256 leptons per tile.
const worldPos = (x: number) => ({
    x, y: 0, z: 0,
    distanceTo(other: any) {
        return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z);
    },
});

const armed = (guardRange: number, primaryRange?: number, secondaryRange?: number): ArmedTrait => {
    const gameObject: any = {
        name: 'TEST',
        veteranLevel: VeteranLevel.None,
        explodes: false,
        art: {},
        rules: { guardRange, combatDamage: {} },
    };
    const trait = new ArmedTrait(gameObject, { guardRange, combatDamage: {} } as any);
    (trait as any).primaryWeapon = primaryRange === undefined ? undefined : { range: primaryRange };
    (trait as any).secondaryWeapon = secondaryRange === undefined ? undefined : { range: secondaryRange };
    return trait;
};

describe('AC-1 the area-guard scan radius is retail GetGuardRange(1) @0x707E60', () => {
    test('a type with no GuardRange scans twice its weapon range', () => {
        // A Grizzly: 90mm Range=5 -> 10 tiles, not the 9 the halved formula gave.
        expect(armed(0, 5).computeGuardScanRange()).toBe(10);
    });

    test('GuardRange wins outright when the type sets one, it is not maxed with the weapon range', () => {
        // Retail reads type->GuardRange and only falls back to the weapons when it is 0.
        expect(armed(3, 5).computeGuardScanRange()).toBe(6);
    });

    test('the longer of the two weapon slots is doubled, not just the selected one', () => {
        expect(armed(0, 4, 7).computeGuardScanRange()).toBe(14);
    });

    test('the doubled range is capped at 4096 leptons, which is 16 tiles', () => {
        expect(armed(0, 10).computeGuardScanRange()).toBe(16);
        expect(armed(30, 5).computeGuardScanRange()).toBe(16);
    });
});

// A unit standing still, shot from a distance, with nothing else queued.
function victimScenario(ownerIsAi: boolean, sight: number, weaponRange: number) {
    const weapon = {
        range: weaponRange,
        minRange: 0,
        rules: { neverUse: false, drainWeapon: false, cellRangefinding: false, limboLaunch: false },
        projectileRules: { arcing: false, vertical: false, subjectToElevation: false, isAntiAir: false },
        warhead: { rules: { verses: new Map(), temporal: false, ivanBomb: false } },
        targeting: { canTarget: () => true },
    };
    const victim: any = {
        name: 'MTNK',
        tile: { rx: 0, ry: 0, z: 0 },
        position: { tileElevation: 0, worldPosition: worldPos(0) },
        sight,
        owner: { isAi: ownerIsAi, isNeutral: false, isCombatant: () => true },
        rules: {
            canRetaliate: true, canPassiveAquire: true, opportunityFire: true, harvester: false,
            armor: undefined, vhpScan: VhpScan.None, distributedFire: false, movementZone: undefined,
            detectDisguise: false, deployFire: false, airstrikeTeamType: undefined, needsEngineer: false,
            airRangeBonus: 0,
        },
        primaryWeapon: weapon,
        secondaryWeapon: undefined,
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
        unitOrderTrait: {
            hasTasks: () => false,
            getTasks: () => [],
            getCurrentTask: () => undefined,
            addTask: () => undefined,
        },
    };
    return victim;
}

// Leptons per tile is 256; distance2 measures centre to centre in leptons.
const attackerAt = (tiles: number): any => ({
    name: 'MTNK',
    tile: { rx: tiles, ry: 0, z: 0 },
    position: { tileElevation: 0, worldPosition: worldPos(256 * tiles) },
    owner: { isNeutral: false, isAi: false },
    rules: {
        civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: 0,
        harvester: false, missileSpawn: false, armor: undefined, airRangeBonus: 0,
    },
    healthTrait: { health: 100 },
    getFoundation: () => ({ width: 1, height: 1 }),
    isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
    isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
});

const world = (): any => ({
    areFriendly: () => false,
    isValidTarget: () => true,
    createTarget: (obj: any, tile: any) => ({ obj, tile }),
    rules: {
        elevationModel: { getBonus: () => 0, bonusCap: 0 },
        general: {
            threatPerOccupant: 10,
            threat: {
                targetEffectivenessCoefficientDefault: 0,
                targetSpecialThreatCoefficientDefault: 1,
                myEffectivenessCoefficientDefault: 0,
                targetStrengthCoefficientDefault: 0,
                targetDistanceCoefficientDefault: 0,
            },
            paradrop: { paradropPlane: 'PDPLANE' },
        },
    },
});

const retaliatesFrom = (ownerIsAi: boolean, distance: number): boolean => {
    const trait = new AttackTrait({} as any, tileOccupation);
    const victim = victimScenario(ownerIsAi, 8, 5);
    const attacker = attackerAt(distance);
    trait[NotifyDamage.onDamage](victim, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
    return (trait as any).retaliateTarget === attacker;
};

describe('AC-2 how far a unit answers its attacker — retail ReceiveDamage @0x701900', () => {
    test('a human-controlled unit answers an attacker within Sight + 0.5 tiles', () => {
        expect(retaliatesFrom(false, 4)).toBe(true);
        expect(retaliatesFrom(false, 8)).toBe(true);
    });

    test('a human-controlled unit gives up past Sight + 0.5 tiles', () => {
        expect(retaliatesFrom(false, 9)).toBe(false);
        expect(retaliatesFrom(false, 16)).toBe(false);
    });

    test('an AI-owned unit answers from any distance — retail applies the Sight cut-off only to a house that IsControlledByHuman @0x50B730', () => {
        expect(retaliatesFrom(true, 9)).toBe(true);
        expect(retaliatesFrom(true, 16)).toBe(true);
        expect(retaliatesFrom(true, 40)).toBe(true);
    });

    test('an attacker inside weapon range is answered whatever the Sight says', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        // Sight 1 is shorter than the 5-tile weapon: retail's IsCloseEnough branch
        // still lets the shot be answered.
        const victim = victimScenario(false, 1, 5);
        const attacker = attackerAt(4);
        trait[NotifyDamage.onDamage](victim, world(), 10, { obj: attacker, weapon: { warhead: { rules: {} } } });
        expect((trait as any).retaliateTarget).toBe(attacker);
    });
});
