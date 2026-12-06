import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';

// SPEC-VET-22: a death weapon takes no VeteranCombat; the primary weapon still does (SPEC-VET-13).
const FIREPOWER_MULT = 1.5;

function shooter(modifier: number): any {
    return {
        isDestroyed: false,
        rules: { deathWeaponDamageModifier: modifier },
        veteranTrait: { getVeteranDamageMultiplier: () => FIREPOWER_MULT },
    };
}

function weapon(type: WeaponType, damage: number): any {
    return { type, damage, warhead: { rules: {} } };
}

function projectileFor(type: WeaponType, damage: number, modifier: number): any {
    const p: any = Object.create(Projectile.prototype);
    p.baseDamageMultiplier = 1;
    p.veteranDamageMult = 1;
    p.fromWeapon = weapon(type, damage);
    p.fromObject = shooter(modifier); // real setter: decides the veteran multiplier
    return p;
}

describe('death weapon takes no veterancy', () => {
    test('AC-1 death weapon damage is trunc(Damage x DeathWeaponDamageModifier) without VeteranCombat', () => {
        const p = projectileFor(WeaponType.DeathWeapon, 100, 2);
        expect(p.computeBaseDamage({})).toBe(200);
    });

    test('AC-2 primary weapon damage of the same techno still includes VeteranCombat', () => {
        const p = projectileFor(WeaponType.Primary, 100, 2);
        expect(p.computeBaseDamage({})).toBe(100 * FIREPOWER_MULT);
    });

    test('AC-3 a fractional death weapon damage is truncated toward zero', () => {
        const p = projectileFor(WeaponType.DeathWeapon, 101, 1.5);
        expect(p.computeBaseDamage({})).toBe(151);
    });

    test('AC-4 sub-projectiles of a death weapon projectile carry a veteran multiplier of 1', () => {
        const p = projectileFor(WeaponType.DeathWeapon, 100, 1);
        const sub: any = {
            veteranDamageMult: 1,
            fromWeapon: {},
            position: { moveToLeptons() {}, getMapPosition: () => ({}), tile: {}, tileElevation: 0 },
        };
        p.position = { getMapPosition: () => ({}), tileElevation: 0 };
        const game: any = { createLooseProjectile: () => sub, spawnObject() {} };
        p.createSubProjectile(game, {}, 'Shrapnel');
        expect(sub.veteranDamageMult).toBe(1);
    });
});
