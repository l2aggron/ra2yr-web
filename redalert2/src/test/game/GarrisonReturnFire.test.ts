import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { MissionControlRules } from '@/game/rules/MissionControlRules';
import { RangeHelper } from '@/game/gameobject/unit/RangeHelper';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ArmorType } from '@/game/type/ArmorType';
import { VhpScan } from '@/game/type/VhpScan';
import { SideType } from '@/game/SideType';
import { Coords } from '@/game/Coords';

// Task yr-garrison-return-fire: an occupied building must reach whatever reaches it.

// No bridge anywhere in these scenarios; RangeHelper asks every cell.
const tileOccupation: any = {
    calculateTilesForGameObject: (tile: any) => [tile],
    getBridgeOnTile: () => undefined,
};

const worldPos = (x: number) => ({
    x, y: 0, z: 0,
    distanceTo(other: any) {
        return Math.abs(this.x - other.x);
    },
});

const gameRules: any = { elevationModel: { getBonus: () => 0, bonusCap: 0 } };

/** Retail [UCPsychicJab] Range=6 / [PsychicJab] Range=4.5, both plain bullets. */
function weapon(name: string, range: number) {
    return {
        range, minRange: 0,
        rules: { name, neverUse: false, drainWeapon: false, cellRangefinding: false, limboLaunch: false },
        warhead: { rules: { verses: new Map([[ArmorType.None, 1], [ArmorType.Concrete, 1]]), temporal: false, ivanBomb: false } },
        projectileRules: { arcing: false, vertical: false, subjectToElevation: false, isAntiAir: false },
        targeting: { canTarget: () => true },
    };
}

/** A garrisoned civilian building. CAWA2A and most garrisonables are 4x4 (artmd.ini). */
function garrison(foundation: { width: number; height: number }, occupyWeapon: any) {
    const tasks: any[] = [];
    return {
        name: 'CAWA2A', id: 1,
        tile: { rx: 0, ry: 0, z: 0 }, position: { tileElevation: 0, worldPosition: worldPos(0) },
        sight: 6, guardMode: false, guardArea: undefined,
        owner: { isAi: false, isNeutral: false, isCombatant: () => true, country: { side: SideType.Nod } },
        rules: {
            canRetaliate: true, canPassiveAquire: true, opportunityFire: false, insignificant: true,
            civilian: false, threatPosed: 0, specialThreatValue: 0, harvester: false, needsEngineer: false,
            armor: ArmorType.Concrete, vhpScan: VhpScan.None, distributedFire: false, guardRange: 0,
            detectDisguise: false, deployFire: false, movementZone: undefined, airRangeBonus: 0,
        },
        armedTrait: { primaryWeapon: occupyWeapon, secondaryWeapon: undefined, computeGuardScanRange: () => 6 },
        primaryWeapon: occupyWeapon, secondaryWeapon: undefined,
        healthTrait: { health: 100, getProjectedHitPoints: () => 100 },
        garrisonTrait: { units: [{}, {}], isOccupied: () => true, canOccupyFire: () => true },
        isUnit: () => false, isBuilding: () => true, isInfantry: () => false, isVehicle: () => false,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
        getFoundation: () => foundation,
        unitOrderTrait: {
            hasTasks: () => tasks.length > 0, getTasks: () => tasks, getCurrentTask: () => tasks[0],
            addTask: (task: any) => tasks.push(task),
        },
        tasks,
    } as any;
}

/** The enemy Initiate standing outside, firing [PsychicJab] at the building. */
function attacker(tilesAway: number) {
    return {
        name: 'INIT', id: 2,
        tile: { rx: Math.round(tilesAway), ry: 0, z: 0 },
        position: { tileElevation: 0, worldPosition: worldPos(tilesAway * Coords.LEPTONS_PER_TILE) },
        owner: { isAi: true, isNeutral: false, isCombatant: () => true },
        rules: {
            threatPosed: 5, specialThreatValue: 0, harvester: false, insignificant: false, civilian: false,
            armor: ArmorType.None, missileSpawn: false, movementZone: undefined, airRangeBonus: 0,
        },
        healthTrait: { health: 100, getProjectedHitPoints: () => 100 },
        isUnit: () => true, isBuilding: () => false, isInfantry: () => true, isVehicle: () => false,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
        getFoundation: () => ({ width: 1, height: 1 }),
    } as any;
}

describe('AC-1 a building reaches whatever reaches it', () => {
    const rangeHelper = new RangeHelper(tileOccupation);
    const occupy = weapon('UCPsychicJab', 6);
    const jab = weapon('PsychicJab', 4.5);

    test('a 4x4 garrison out-ranges the Initiate shooting at it, as the retail weapon ranges intend', () => {
        // Retail: [PsychicJab] Range=4.5 (the unit's own) vs [UCPsychicJab] Range=6
        // (the same unit's OccupyWeapon) — an occupy weapon is deliberately longer,
        // so a garrison always answers its attacker. The engine measures both
        // directions centre-to-centre and only widened the range when the TARGET
        // was a building, so a 4x4 garrison was outranged by 4.5 + 2 vs 6 + 0.
        const building = garrison({ width: 4, height: 4 }, occupy);
        const init = attacker(6.4);
        expect(rangeHelper.isInWeaponRange(init, building, jab, gameRules)).toBe(true);
        expect(rangeHelper.isInWeaponRange(building, init, occupy, gameRules)).toBe(true);
    });

    test('the allowance is the same on both sides of the same pair', () => {
        const building = garrison({ width: 4, height: 4 }, occupy);
        const init = attacker(8);
        const outward = rangeHelper.computeWeaponRangeVsTarget(building, init, occupy, gameRules);
        const inward = rangeHelper.computeWeaponRangeVsTarget(init, building, occupy, gameRules);
        expect(outward.range).toBe(inward.range);
    });

    test('a 1x1 shooter gets no allowance, so ordinary base defences are unchanged', () => {
        const pillbox = garrison({ width: 1, height: 1 }, occupy);
        const init = attacker(6.4);
        expect(rangeHelper.computeWeaponRangeVsTarget(pillbox, init, occupy, gameRules).range).toBe(6);
        expect(rangeHelper.isInWeaponRange(pillbox, init, occupy, gameRules)).toBe(false);
    });
});

describe('AC-2 the garrison answers fire', () => {
    const occupy = weapon('UCPsychicJab', 6);
    const world = (): any => ({
        areFriendly: () => false,
        isValidTarget: () => true,
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        map: { tileOccupation, tiles: {} },
        rules: {
            // The constructor's mission controls: every mission Retaliate=yes (5.4zf).
            missionControl: () => new MissionControlRules(),
            elevationModel: { getBonus: () => 0, bonusCap: 0 },
            general: { threatPerOccupant: 10, normalTargetingDelay: 0, guardAreaTargetingDelay: 0, paradrop: { paradropPlane: 'PDPLANE' } },
        },
    });

    test('a damaged garrison sets retaliateTarget and queues the shot on the next tick', () => {
        const trait = new AttackTrait({} as any, tileOccupation);
        const building = garrison({ width: 4, height: 4 }, occupy);
        const init = attacker(3);
        trait[NotifyDamage.onDamage](building, world(), 63, { obj: init, weapon: { warhead: { rules: {} } } });
        expect((trait as any).retaliateTarget).toBe(init);
        trait[NotifyTick.onTick](building, world());
        expect(building.tasks).toHaveLength(1);
    });
});
