import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { Traits } from '@/game/Traits';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { Warhead } from '@/game/Warhead';
import { Projectile } from '@/game/gameobject/Projectile';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { ArmorType } from '@/game/type/ArmorType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

// Task yr-tank-bunker-modifiers. Retail applies all three [CombatDamage]
// Bunker* modifiers to the dug-in vehicle (Fire @0x6FE40B, GetROF @0x6FD1B1,
// the in-range test @0x6F72A2) and swaps the hit between bunker and tank on
// PenetratesBunker (ReceiveDamage @0x701B67).

/**
 * Verbatim excerpts of `kflow/sources/gamemd-decompile/cache/rulesmd.ini`,
 * section headers unchanged. `AnimList` is left out of the two warheads so the
 * detonation below stays about damage routing and spawns no smudges.
 */
const RULES = new IniFile(
    '[CombatDamage]\n' +
    'BunkerDamageMultiplier=1.3;1.5\n' +
    'BunkerROFMultiplier=1.3;1.5\n' +
    'BunkerWeaponRangeBonus=2;unlike the UC range entry, this is an actual bonus since there are no other shooters to worry about\n' +
    '[120mm]\n' +
    'Damage=90\n' +
    'ROF=65\n' +
    'Range=5.75\n' +
    'Projectile=Cannon\n' +
    'Speed=40\n' +
    'Warhead=AP\n' +
    '[DiskWH]\n' +
    'Wall=no\n' +
    'Verses=100%,100%,100%,50%,50%,50%,100%,100%,100%,100%,100%\n' +
    'InfDeath=7\n' +
    'PenetratesBunker=yes;If shot at a bunkered tank, no means the bunker gets the damage, yes means the unit does\n' +
    '[SA]\n' +
    'Verses=100%,80%,80%,50%,25%,25%,75%,50%,25%,100%,100%\n' +
    'InfDeath=1\n' +
    'Bullets=yes\n' +
    'ProneDamage=70%\n',
);

const combatDamage = new CombatDamageRules().readIni(RULES.getSection('CombatDamage'));

describe('AC-1: the three [CombatDamage] Bunker keys', () => {
    test('parse off retail values, trailing comments and all', () => {
        // ReadDouble's float32 of 1.3, stored by fstp dword at Rules+0xF4C/+0xF50 (asm 1069618-1069627).
        expect(combatDamage.bunkerDamageMultiplier).toBe(Math.fround(1.3));
        expect(combatDamage.bunkerROFMultiplier).toBe(Math.fround(1.3));
        expect(combatDamage.bunkerWeaponRangeBonus).toBe(2);
    });

    test('AC-6: PenetratesBunker parses per warhead', () => {
        expect(new WarheadRules(RULES.getSection('DiskWH') as any).penetratesBunker).toBe(true);
        expect(new WarheadRules(RULES.getSection('SA') as any).penetratesBunker).toBe(false);
    });
});

const cannonRules = new WeaponRules(RULES.getSection('120mm') as any);

/**
 * A `120mm` on a bare gameObject. `bunkered` applies what
 * `TankBunkerTrait.store` applies to the weapons it hands the bunker.
 */
function cannon({ bunkered }: { bunkered: boolean }) {
    const weapon: any = Object.create(Weapon.prototype);
    weapon.type = WeaponType.Primary;
    weapon.rules = cannonRules;
    weapon.rangeBonus = 0;
    weapon.gameObject = {
        owner: { rofMultiplier: 1, firepowerMultiplier: 1 }, // a stock [Normal] house (SPEC-DIFF-5/6)
        isBuilding: () => true,
        isVehicle: () => false,
        isUnit: () => false,
        garrisonTrait: undefined,
        veteranTrait: undefined,
        primaryWeapon: undefined,
        openToppedTrait: undefined,
        overpoweredTrait: undefined,
    };
    if (bunkered) {
        weapon.rangeBonus = combatDamage.bunkerWeaponRangeBonus;
        weapon.bunkerRofMultiplier = combatDamage.bunkerROFMultiplier;
    }
    return weapon;
}

describe('AC-3 / AC-5: BunkerROFMultiplier divides the cooldown', () => {
    test('AC-3: ROF=65 becomes 50 frames while bunkered, 65 once released', () => {
        expect(cannon({ bunkered: false }).rof).toBe(65);
        expect(cannon({ bunkered: true }).rof).toBe(50);
    });

    test('AC-5: a multiplier of exactly 0 leaves the delay alone', () => {
        const weapon = cannon({ bunkered: true });
        weapon.bunkerRofMultiplier = 0;
        expect(weapon.rof).toBe(65);
    });

    test('a negative multiplier really does yield a negative delay', () => {
        // Retail's guard here is `!= 0`, not `> 0` like the occupy branch above
        // it, so the asymmetry is reproduced rather than tidied away.
        const weapon = cannon({ bunkered: true });
        // The rules reader stores the key as float32 (CombatDamageRules), and
        // GetROF divides under chop: 65 / fround(-1.3) = -50.0000018 -> -50.
        weapon.bunkerRofMultiplier = Math.fround(-1.3);
        expect(weapon.rof).toBe(-50);
    });
});

describe('AC-4: BunkerWeaponRangeBonus adds whole cells to the in-range test', () => {
    test('Range=5.75 becomes 7.75 while bunkered, 5.75 once released', () => {
        // RangeHelper.computeWeaponRangeVsTarget feeds this getter straight into
        // isInRange3, so a target at 7.5 cells is in range and one at 8 is not.
        expect(cannon({ bunkered: false }).range).toBe(5.75);
        expect(cannon({ bunkered: true }).range).toBe(7.75);
        expect(7.5).toBeLessThanOrEqual(cannon({ bunkered: true }).range);
        expect(8).toBeGreaterThan(cannon({ bunkered: true }).range);
    });
});

describe('AC-2: BunkerDamageMultiplier multiplies every shot the bunker fires', () => {
    function firingScenario({ occupied }: { occupied: boolean }) {
        const weapon: any = Object.create(Weapon.prototype);
        weapon.type = WeaponType.Primary;
        weapon.rules = cannonRules;
        weapon.warhead = new Warhead(new WarheadRules(RULES.getSection('SA') as any));
        weapon.projectileRules = { name: 'Cannon', iniRot: 0 };
        weapon.flh = { clone: () => ({ lateral: 0, forward: 0, vertical: 0 }) };
        weapon.burstsLeft = 0;
        weapon.lateralMuzzleMult = 1;
        weapon.gameObject = {
            isAircraft: () => false, isUnit: () => false, isBuilding: () => true,
            isInfantry: () => false, isVehicle: () => false,
            tankBunkerTrait: { isOccupied: () => occupied },
            owner: { rofMultiplier: 1, firepowerMultiplier: 1 }, // a stock [Normal] house (SPEC-DIFF-5/6)
            crateBonuses: { firepower: 1 }, art: { turretOffset: 0 }, rules: {}, direction: 0,
            position: { getMapPosition: () => ({ x: 0, y: 0 }), tileElevation: 0, worldPosition: { x: 0, y: 0, z: 0 } },
            tile: {}, tileElevation: 0,
        };
        const projectile: any = {
            isAircraft: () => false,
            position: {
                moveToLeptons: () => undefined,
                worldPosition: { clone: () => ({ add: () => ({}) }) },
                moveByLeptons3: () => undefined,
                tile: {},
            },
            tileElevation: 0,
        };
        const engine: any = {
            createProjectile: () => projectile,
            map: { isWithinHardBounds: () => false },
            events: { dispatch: () => undefined },
            generateRandomInt: () => 0,
            rules: { combatDamage },
        };
        weapon.fire({ obj: undefined, tile: {} }, engine, 1);

        // What Projectile does with the multiplier the shot carried.
        const shot: any = Object.create(Projectile.prototype);
        shot.fromWeapon = weapon;
        shot.veteranDamageMult = 1;
        shot.fromObject = { isDestroyed: false, veteranTrait: undefined };
        shot.baseDamageMultiplier = projectile.baseDamageMultiplier;
        return { projectile, baseDamage: shot.computeBaseDamage(engine) };
    }

    test('a bunkered Rhino fires 90 for 116, an unmanned bunker for 90', () => {
        const bunkered = firingScenario({ occupied: true });
        expect(bunkered.projectile.baseDamageMultiplier).toBe(Math.fround(1.3));
        // Retail TechnoClass::Fire, block loc_6FE40B (asm 1322183-1322198): fild 90, fmul dword [Rules+0xF4C], RoundToInt.
        // The dword is float32(1.3) = 1.2999999523..., so 90 x it = 116.99999571 (exact, 31
        // bits) and the truncation gives 116, not the 117 of the double 1.3.
        expect(Math.trunc(bunkered.baseDamage)).toBe(116);

        const plain = firingScenario({ occupied: false });
        expect(plain.projectile.baseDamageMultiplier).toBe(1);
        expect(Math.trunc(plain.baseDamage)).toBe(90);
    });
});

describe('AC-6: PenetratesBunker routes the hit', () => {
    function techno(name: string, armor: ArmorType, hitPoints: number, isBuilding: boolean) {
        const obj: any = {
            name, isDestroyed: false, isCrashing: false, isDisposed: false, isSpawned: true,
            zone: ZoneType.Ground, tileElevation: 0, overlayId: undefined,
            rules: {
                armor, immune: false, warpable: true, invisibleInGame: false,
                immuneToRadiation: false, fraidycat: false, insignificant: false, wall: false,
            },
            owner: { isCombatant: () => true },
            traits: new Traits(),
            warpedOutTrait: { isInvulnerable: () => false },
            invulnerableTrait: { isActive: () => false },
            unitOrderTrait: { hasTasks: () => true },
            crateBonuses: { armor: 1, firepower: 1 },
            isTechno: () => true, isOverlay: () => false, isTerrain: () => false,
            isBridge: () => false, isAircraft: () => false, isInfantry: () => false,
            isBuilding: () => isBuilding, isUnit: () => !isBuilding, isVehicle: () => !isBuilding,
            moveTrait: { reservedPathNodes: [] },
            onAttack: () => undefined,
        };
        obj.healthTrait = new HealthTrait(hitPoints, obj, 0.5, 0.25);
        return obj;
    }

    /** [NATBNK] Strength=1000 Armor=steel holding an [HTNK] Strength=400 Armor=heavy. */
    function detonateOn(warheadSection: string) {
        const tile: any = { rx: 4, ry: 4, z: 0, rampType: 0 };
        const bunker = techno('NATBNK', ArmorType.Steel, 1000, true);
        const tank = techno('HTNK', ArmorType.Heavy, 400, false);
        bunker.tankBunkerTrait = { isOccupied: () => true, getUnit: () => tank };
        // The occupant is limboed - it is not on the tile and never enters the
        // sweep on its own; only the swap can reach it.
        tank.isSpawned = false;

        const gameWorld: any = {
            map: {
                tiles: { getByMapCoords: () => tile, getPlaceholderTile: () => tile },
                mapBounds: { isWithinBounds: () => true },
                tileOccupation: { getBridgeOnTile: () => undefined },
                getObjectsOnTile: () => [bunker],
            },
            alliances: { areAllied: () => false },
            traits: new Traits(),
            events: { dispatch: () => undefined },
            rules: { audioVisual: {}, combatDamage: { maxDamage: 10000, c4Warhead: '', splashList: [] } },
            gameOpts: { destroyableBridges: true },
            generateRandomInt: () => 0,
            destroyObject: () => undefined,
            mapRadiationTrait: { createRadSite: () => undefined },
        };
        const warhead = new Warhead(new WarheadRules(RULES.getSection(warheadSection) as any));
        warhead.detonate(
            gameWorld, 90, tile, 0, { x: 0, y: 0, z: 0 } as any, ZoneType.Ground,
            undefined, { obj: bunker }, undefined, false, undefined,
        );
        return { bunker, tank };
    }

    test('PenetratesBunker=yes damages the tank and leaves the bunker untouched', () => {
        const { bunker, tank } = detonateOn('DiskWH');
        // [DiskWH] Verses vs heavy is 50%: 90 -> 45.
        expect(tank.healthTrait.getHitPoints()).toBe(400 - 45);
        expect(bunker.healthTrait.getHitPoints()).toBe(1000);
    });

    test('a plain warhead damages the bunker and cannot touch the tank', () => {
        const { bunker, tank } = detonateOn('SA');
        // [SA] Verses vs steel is 50%: 90 -> 45.
        expect(bunker.healthTrait.getHitPoints()).toBe(1000 - 45);
        expect(tank.healthTrait.getHitPoints()).toBe(400);
    });
});
