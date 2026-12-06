import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { ArmorType } from '@/game/type/ArmorType';
import { VhpScan } from '@/game/type/VhpScan';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

// Task 5.6h yr-retaliate-dead-target-crash. A unit's currentTarget is cleared
// by its attack task on the next tick, so a hit that lands after the target
// died (and was disposed) in the same tick finds a dead object there. Retail
// has no such window: a destroyed object is announced to every holder of a
// pointer to it (AnnounceExpiredPointer), so the Target reads as 0 and the
// hit is answered. Live crash: bot-full-game tick 5588, TypeError reading
// 'rules' of ArmedTrait.gameObject (set to undefined by dispose).

const LEPTONS = 256;
const AI = { name: 'AI', isNeutral: false, isAi: true, hasThreatNode: true };
const FOE = { name: 'Foe', isNeutral: false, isAi: false, hasThreatNode: true };
const GENERAL = { threat: { dumb: {}, enemyHouseThreatBonus: 0 } };

const weapon: any = {
    range: 5, minRange: 0,
    rules: { range: 5, neverUse: false, drainWeapon: false, cellRangefinding: false },
    projectileRules: { isAntiAir: false },
    warhead: { rules: { temporal: false, verses: new Map([[ArmorType.Light, 1]]) } },
    targeting: { canTarget: () => true },
};

const tileOccupation: any = { calculateTilesForGameObject: (tile: any) => [tile], getBridgeOnTile: () => undefined };

function techno(owner: any, rx: number, extra: any = {}): any {
    return {
        name: 'E1', owner, tile: { rx, ry: 0, z: 0 },
        position: { tileElevation: 0, worldPosition: { x: rx * LEPTONS, y: 0, z: 0, distanceTo(o: any) { return Math.hypot(this.x - o.x, this.y - o.y); } } },
        zone: ZoneType.Ground, onBridge: false, isSpawned: true, traits: { filter: () => [] },
        rules: {
            canRetaliate: true, civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: 0,
            harvester: false, armor: ArmorType.Light, vhpScan: VhpScan.None, distributedFire: false,
            deployFire: false, guardRange: 0, airRangeBonus: 0, detectDisguise: false,
            threatCoefficients: { myEffectiveness: 0, targetEffectiveness: 0, targetSpecialThreat: 0, targetStrength: 0, targetDistance: 0 },
        },
        healthTrait: { health: 100, maxHitPoints: 100, getHitPoints: () => 100, getProjectedHitPoints: () => 100 },
        unitOrderTrait: { getTasks: () => [] },
        primaryWeapon: weapon,
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isBuilding: () => false, isInfantry: () => true, isVehicle: () => false,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
        ...extra,
    };
}

const world: any = {
    areFriendly: (a: any, b: any) => a.owner === b.owner,
    // Game.isValidTarget: an object no longer spawned is no target.
    isValidTarget: (o: any) => !o || o.isSpawned,
    rules: { general: GENERAL, elevationModel: { getBonus: () => 0, bonusCap: 0 }, missionControl: () => ({ retaliate: true }) },
    map: { technosByTile: { queryRange: () => [] } },
};

/** An infantryman destroyed and disposed: ArmedTrait.dispose left its gameObject undefined. */
const disposedTarget = () => techno(AI, 3, {
    isSpawned: false,
    armedTrait: { gameObject: undefined as any, getDeployFireWeapon() { return this.gameObject.rules; } },
});
// deployFire sends getAvailableWeapons into armedTrait, as the live stack does.
const deadInfantry = () => {
    const d = disposedTarget();
    d.rules.deployFire = true;
    d.attackTrait = new AttackTrait({} as any, tileOccupation);
    return d;
};

function victimHolding(dead: any) {
    const victim = techno(AI, 0);
    victim.attackTrait = new AttackTrait({} as any, tileOccupation);
    victim.attackTrait.setCurrentTarget(victim, { obj: dead }, world);
    return victim;
}

describe('AC-1: a hit after the current target was disposed does not throw', () => {
    test('shouldRetaliate reads a disposed current target as no target', () => {
        const attacker = techno(FOE, 2);
        const victim = victimHolding(deadInfantry());
        expect(() => victim.attackTrait.shouldRetaliate(victim, world, 10, attacker, weapon.warhead)).not.toThrow();
    });
});

describe('AC-2: the unit answers the attacker', () => {
    test('shouldRetaliate holds for a live attacker when the held target is dead', () => {
        const attacker = techno(FOE, 2);
        const victim = victimHolding(deadInfantry());
        expect(victim.attackTrait.shouldRetaliate(victim, world, 10, attacker, weapon.warhead)).toBe(true);
    });
});
