import { describe, expect, test } from 'bun:test';
// AttackTrait and Weapon sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { huntFixture } from './huntFixture';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { FlhCoords } from '@/game/art/FlhCoords';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { VhpScan } from '@/game/type/VhpScan';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';

// Task yr-berserk-fire-gates (yr-port 5.5l).
// - TechnoClass::GetFireError 0x6FC0B0 (gamemd.exe.c:631758): a berserk shooter
//   (TechnoClass+0x298) may not fire at a techno whose type has BerserkFriendly
//   (TechnoTypeClass+0x690) - error 5, whoever owns the target.
// - TechnoClass::EvaluateTarget 0x6F7CA0 (gamemd.exe.c:628897) drops a
//   candidate whose fire error is 5, so the berserk hunt never picks it.
// - TechnoClass::FireWeapon 0x6FDD50 (out/TechnoClass_Fire_0x6FDD50.c:690-697):
//   `rof = GetROF(); if (Berzerk) rof = rof / 2;` for the full delay and the
//   in-burst delay alike.

const LEPTONS = 256;

const worldPos = (x: number, y: number) => ({
    x, y, z: 0,
    distanceTo(other: any) {
        return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z);
    },
});

const tileOccupation: any = {
    calculateTilesForGameObject: (tile: any) => [tile],
    getBridgeOnTile: () => undefined,
};

const HOUSE = { name: 'Hunter', isNeutral: false, isAi: true, hasThreatNode: true };
const ENEMY = { name: 'Enemy', isNeutral: false, isAi: false, hasThreatNode: true };

/** A techno on tile (rx, ry); `berserkFriendly` is its type's flag, `specialThreat` moves its score. */
function techno(owner: any, rx: number, ry: number, { berserkFriendly = false, specialThreat = 0 } = {}): any {
    return {
        name: berserkFriendly ? 'CAOS' : 'MTNK',
        owner,
        tile: { rx, ry, z: 0 },
        position: { tileElevation: 0, worldPosition: worldPos(rx * LEPTONS, ry * LEPTONS) },
        rules: {
            berserkFriendly,
            civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: specialThreat,
            harvester: false, armor: undefined, vhpScan: VhpScan.None, distributedFire: false, deployFire: false,
            threatCoefficients: {
                targetEffectiveness: 0,
                targetSpecialThreat: 1,
                myEffectiveness: 0,
                targetStrength: 0,
                targetDistance: -1,
            },
        },
        healthTrait: { health: 100, maxHitPoints: 100, getHitPoints: () => 100, getProjectedHitPoints: () => 100 },
        primaryWeapon: undefined,
        secondaryWeapon: undefined,
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
    };
}

/** A shooter with one weapon that takes any target, so only the berserk gate can refuse one. */
function shooter(berserk: boolean): any {
    const unit = techno(HOUSE, 0, 0);
    unit.berserkTrait = { isActive: () => berserk };
    unit.primaryWeapon = {
        range: 5,
        minRange: 0,
        rules: { neverUse: false, drainWeapon: false, cellRangefinding: false, range: 5 },
        warhead: { rules: { verses: new Map() } },
        targeting: { canTarget: () => true },
    };
    return unit;
}

function world(objects: any[]): any {
    return huntFixture({
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        isAlliedWithObject: (a: any, b: any) => a.owner === b.owner,
        isValidTarget: () => true,
        map: {
            technosByTile: {
                queryRange: (box: any) => objects.filter((o) => box.containsPoint(new Vector2(o.tile.rx, o.tile.ry))),
            },
        },
        rules: { general: { paradrop: { paradropPlane: 'PDPLANE' } } },
    }, objects[0], objects, trait());
}

const trait = () => new AttackTrait({} as any, tileOccupation);

describe('AC-1: a berserk shooter gets no weapon against a BerserkFriendly techno, whoever owns it', () => {
    for (const [label, owner] of [['enemy', ENEMY], ['own house', HOUSE]] as const) {
        test(`AC-1: ${label} Chaos Drone - selectWeaponVersus, its attack-pass re-ask and selectWeaponFromList all refuse`, () => {
            const unit = shooter(true);
            const drone = techno(owner, 2, 0, { berserkFriendly: true });
            const game = world([unit, drone]);
            const at = trait();
            expect(at.selectWeaponVersus(unit, drone, game, true)).toBeUndefined();
            expect(at.selectWeaponVersus(unit, drone, game, true, true, true)).toBeUndefined();
            expect(at.selectWeaponFromList(unit, drone, drone.tile, [unit.primaryWeapon], game, true, true, true))
                .toBeUndefined();
        });
    }

    test('AC-1: the same berserk shooter still gets its weapon against an ordinary techno', () => {
        const unit = shooter(true);
        const tank = techno(ENEMY, 2, 0);
        expect(trait().selectWeaponVersus(unit, tank, world([unit, tank]), true)).toBe(unit.primaryWeapon);
    });
});

describe('AC-2: the berserk hunt never picks a BerserkFriendly techno', () => {
    test('AC-2: a Chaos Drone with the best score is passed over for a lower-scored unit', () => {
        const unit = shooter(true);
        const drone = techno(ENEMY, 2, 0, { berserkFriendly: true, specialThreat: 1000 });
        const own = techno(HOUSE, 4, 0);
        const result = trait().findGreatestThreat(unit, world([unit, drone, own]));
        expect(result.target).toBe(own);
        expect(result.weapon).toBe(unit.primaryWeapon);
    });

    test('AC-2: a Chaos Drone as the only candidate gives no victim', () => {
        const unit = shooter(true);
        const drone = techno(HOUSE, 2, 0, { berserkFriendly: true });
        expect(trait().findGreatestThreat(unit, world([unit, drone])).target).toBeUndefined();
    });
});

describe('AC-3: a sane shooter fires at a BerserkFriendly techno as before', () => {
    test('AC-3: an enemy Chaos Drone gets the weapon, on the order and on the attack pass, and is a hunt victim', () => {
        const unit = shooter(false);
        const drone = techno(ENEMY, 2, 0, { berserkFriendly: true });
        const game = world([unit, drone]);
        const at = trait();
        expect(at.selectWeaponVersus(unit, drone, game, false)).toBe(unit.primaryWeapon);
        expect(at.selectWeaponVersus(unit, drone, game, false, false, true)).toBe(unit.primaryWeapon);
        expect(at.findGreatestThreat(unit, game).target).toBe(drone);
    });
});

// ---- the halved reload (Weapon.fire) ----

/**
 * A ground vehicle whose weapon fires straight at an off-map check: fire()
 * sets the cooldown, builds the projectile, then returns at the hard-bounds
 * test - no flight needed. `rolls` feeds generateRandomInt.
 */
function firing(opts: { berserk: boolean; rof: number; burst?: number; burstDelay?: number[]; rolls?: number[]; gunner?: boolean; diskLaser?: boolean }) {
    const draws: [number, number][] = [];
    const firer: any = {
        id: 1, name: 'HTNK',
        owner: { rofMultiplier: 1, removeOwnedObject() { } },
        isDestroyed: false,
        lastFireTick: -100,
        rules: { burst: opts.burst ?? 1, burstDelay: opts.burstDelay, distributedFire: false, radialFireSegments: 0 },
        art: { turretOffset: 0 },
        direction: 0, turretTrait: { facing: 0 },
        crateBonuses: { firepower: 1 },
        position: { worldPosition: new Vector3(1000, 0, 1000), getMapPosition: () => ({ x: 1000, y: 1000 }) },
        isUnit: () => true, isVehicle: () => true, isAircraft: () => false, isInfantry: () => false,
        isBuilding: () => false, isTechno: () => true,
    };
    const rules: any = { name: 'Test', damage: 20, rof: opts.rof, range: 6, burst: opts.burst ?? 1, diskLaser: !!opts.diskLaser };
    const weapon = new Weapon(WeaponType.Primary, firer, rules, { rules: {} } as any,
        { name: 'InvisibleLow', iniRot: 0 } as any, new FlhCoords([0, 0, 0]), {} as any);
    if (opts.gunner) {
        // An open-topped passenger's weapon: it sits on the transport, the
        // passenger (effectSource) is the one that fires in retail.
        firer.berserkTrait = { isActive: () => false };
        weapon.effectSource = {
            berserkTrait: { isActive: () => opts.berserk },
            crateBonuses: { firepower: 1 },
            isUnit: () => true,
        };
    }
    else {
        firer.berserkTrait = { isActive: () => opts.berserk };
    }
    const rolls = [...(opts.rolls ?? [])];
    const game: any = {
        currentTick: 100,
        events: { dispatch() { } },
        map: { isWithinHardBounds: () => false },
        createProjectile: () => ({ isAircraft: () => false }),
        generateRandomInt: (min: number, max: number) => {
            draws.push([min, max]);
            if (min === 0 && max === 2) return 0;
            return rolls.length ? rolls.shift()! : min;
        },
    };
    const target: any = { obj: { isTechno: () => true, owner: {} }, tile: { rx: 5, ry: 4 } };
    /** One shot; returns the cooldown it left. The previous cooldown is expired first. */
    const shot = () => {
        weapon.expireCooldown();
        weapon.fire(target, game);
        return weapon.getCooldownTicks();
    };
    return { weapon, shot, draws };
}

describe('AC-4: a berserk shooter waits trunc(rof / 2) after the last shot of a burst', () => {
    test('AC-4: ROF 51 gives 25 ticks, not 25.5 and not 26', () => {
        const f = firing({ berserk: true, rof: 51 });
        expect(f.weapon.rof).toBe(51);
        expect(f.shot()).toBe(25);
        // Every later shot halves again from the full ROF, never from the halved value.
        expect(f.shot()).toBe(25);
    });

    test('AC-4: the berserk gunner of an open-topped transport is the shooter (effectSource)', () => {
        expect(firing({ berserk: true, rof: 51, gunner: true }).shot()).toBe(25);
        expect(firing({ berserk: false, rof: 51, gunner: true }).shot()).toBe(51);
    });

    test('AC-4: a berserk DiskLaser shot keeps its full ROF (FireWeapon 0x6FDD50:334-344 has no Berzerk test)', () => {
        // fire() returns at the DiskLaser off-map test, after the cooldown is set.
        expect(firing({ berserk: true, rof: 51, diskLaser: true }).shot()).toBe(51);
    });
});

describe('AC-5: a berserk shooter halves the delay inside a burst', () => {
    test('AC-5: BurstDelay 9 and 7 become 4 and 3, the last shot 25 on ROF 51', () => {
        const f = firing({ berserk: true, rof: 51, burst: 3, burstDelay: [9, 7] });
        expect([f.shot(), f.shot(), f.shot()]).toEqual([4, 3, 25]);
    });

    test('AC-5: the random 3..5 in-burst delay rolled at 5 becomes 2', () => {
        const f = firing({ berserk: true, rof: 51, burst: 2, rolls: [5] });
        expect(f.shot()).toBe(2);
        expect(f.draws).toEqual([[3, 5]]);
        expect(f.shot()).toBe(25);
    });
});

describe('AC-6: a sane shooter keeps the full delays', () => {
    test('AC-6: ROF 51 stays 51; BurstDelay 9 and 7 stay; a rolled 5 stays 5', () => {
        expect(firing({ berserk: false, rof: 51 }).shot()).toBe(51);
        const burst = firing({ berserk: false, rof: 51, burst: 3, burstDelay: [9, 7] });
        expect([burst.shot(), burst.shot(), burst.shot()]).toEqual([9, 7, 51]);
        expect(firing({ berserk: false, rof: 51, burst: 2, rolls: [5] }).shot()).toBe(5);
    });
});

// Stock rulesmd.ini [CAOS] (rulesmd.ini:8813) carries BerserkFriendly=yes; no other stock type does.
const RULES = new IniFile(`[CAOS]
Name=Chaos Drone
Primary=ChaosAttack
BerserkFriendly=yes

[HTNK]
Name=Apocalypse
Primary=MammothTusk

[MTNK]
Name=Grizzly Battle Tank
Primary=105mm
BerserkFriendly=no
`);
const rulesOf = (name: string) =>
    new TechnoRules(ObjectType.Vehicle, RULES.getSection(name) as any, 0, {} as any);

describe('AC-7: the rules read BerserkFriendly', () => {
    test('AC-7: CAOS reads true, a type without the key and one with =no read false', () => {
        expect(rulesOf('CAOS').berserkFriendly).toBe(true);
        expect(rulesOf('HTNK').berserkFriendly).toBe(false);
        expect(rulesOf('MTNK').berserkFriendly).toBe(false);
    });
});
