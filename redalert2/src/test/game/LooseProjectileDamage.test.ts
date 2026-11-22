import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game } from '@/game/Game';
import { Projectile } from '@/game/gameobject/Projectile';

// Shrapnel, airburst/cluster sub-projectiles and the nuke payload are built by
// Game.createLooseProjectile. Projectile.computeBaseDamage reads weapon.damage
// (the occupy-aware getter), so the loose weapon object must carry it.
describe('Game.createLooseProjectile carries the weapon damage', () => {
    test('a loose projectile for Damage=N yields a finite base damage N', () => {
        const weaponRules = { damage: 40, projectile: 'Proj', warhead: 'HE' };
        const rules = {
            getWeapon: () => weaponRules,
            getProjectile: () => ({ arcing: false, rot: 0, inviso: false }),
            getWarhead: () => ({}),
        };
        const projectile: any = Object.create(Projectile.prototype);
        projectile.baseDamageMultiplier = 1;
        projectile.veteranDamageMult = 1;
        const fakeGame = { rules, createObject: () => projectile };
        const p: any = (Game.prototype as any).createLooseProjectile.call(fakeGame, 'Wpn', {}, {});
        expect(p.fromWeapon.damage).toBe(40);
        expect(p.computeBaseDamage(fakeGame)).toBe(40);
    });
});
