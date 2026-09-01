import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { DrainTrait } from '@/game/gameobject/trait/DrainTrait';
import { DrainableTrait } from '@/game/gameobject/trait/DrainableTrait';
import { PowerTrait } from '@/game/player/trait/PowerTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { Weapon } from '@/game/Weapon';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';

// Task yr-floating-disc-drain: retail [DiskDrain] DrainWeapon=yes versus Drainable=yes buildings.

const noTraits = { filter: () => [] };

/** DrainTrait with the map-based range check replaced by a switch. */
class TestDrainTrait extends DrainTrait {
    public inRange = true;
    protected isInRange(): boolean {
        return this.inRange;
    }
}

function fakeAttackTrait() {
    return { disabled: false, isDisabled() { return this.disabled; }, setDisabled(v: boolean) { this.disabled = v; } };
}

function scenario(buildingRules: any, withAttack = false) {
    const game: any = {
        rules: { combatDamage: { drainMoneyAmount: 30, drainMoneyFrameDelay: 30 } },
        areFriendly: () => false,
        traits: noTraits,
        events: { dispatch: () => undefined },
        map: { tileOccupation: {} },
    };
    const victim: any = { name: 'victim', credits: 100 };
    victim.powerTrait = new PowerTrait(victim);
    // 200 power against 100 drain: comfortably in surplus.
    victim.powerTrait.updateFrom({ rules: { power: 200 }, healthTrait: { health: 100 } }, 'add', game);
    victim.powerTrait.updateFrom({ rules: { power: -100 } }, 'add', game);
    const owner: any = { name: 'yuri', credits: 0 };
    const disc: any = { id: 1, name: 'DISK', owner, isDestroyed: false, isSpawned: true, traits: noTraits };
    disc.drainTrait = new TestDrainTrait(disc);
    const building: any = {
        id: 2, name: 'B', rules: buildingRules, owner: victim,
        isDestroyed: false, isDisposed: false, isSpawned: true, traits: noTraits,
        attackTrait: withAttack ? fakeAttackTrait() : undefined,
    };
    building.drainableTrait = new DrainableTrait(building);
    const weapon: any = { rules: { drainWeapon: true, range: 1.5 } };
    const tick = (n: number) => { for (let i = 0; i < n; i++) disc.drainTrait[NotifyTick.onTick](disc, game); };
    return { game, victim, owner, disc, building, weapon, tick, trait: disc.drainTrait as TestDrainTrait };
}

describe('drain rules (AC-1)', () => {
    test('DrainWeapon, Drainable and the [CombatDamage] keys parse', () => {
        const ini = new IniFile('[DiskDrain]\nDamage=1\nRange=1.5\nDrainWeapon=yes\nWarhead=AntiB\nProjectile=InvisibleVertical\n[GAPOWR]\nCost=800\nPower=200\nDrainable=yes\n[CombatDamage]\nDrainMoneyFrameDelay=30\nDrainMoneyAmount=30\nDrainAnimationType=DISKRAY\n');
        const weapon = new WeaponRules(ini.getSection('DiskDrain') as any);
        expect(weapon.drainWeapon).toBe(true);
        const building = new TechnoRules(ObjectType.Building, ini.getSection('GAPOWR'), 0, {});
        expect(building.drainable).toBe(true);
        const plain = new TechnoRules(ObjectType.Building, new IniFile('[GACNST]\nCost=3000\n').getSection('GACNST'), 1, {});
        expect(plain.drainable).toBe(false);
        const combat = new CombatDamageRules().readIni(ini.getSection('CombatDamage'));
        expect(combat.drainMoneyFrameDelay).toBe(30);
        expect(combat.drainMoneyAmount).toBe(30);
        expect(combat.drainAnimationType).toBe('DISKRAY');
    });
});

describe('Weapon.fire with a drain weapon (AC-2)', () => {
    test('links instead of spawning a projectile', () => {
        const s = scenario({ refinery: true, power: 0 });
        const weapon: any = Object.create(Weapon.prototype);
        weapon.rules = { drainWeapon: true };
        weapon.gameObject = s.disc;
        let projectiles = 0;
        const engine: any = { ...s.game, createProjectile: () => { projectiles++; return {}; } };
        weapon.fire({ obj: s.building }, engine);
        expect(projectiles).toBe(0);
        expect(s.trait.getTarget()).toBe(s.building);
        expect(s.building.drainableTrait.getDrainer()).toBe(s.disc);
    });
});

describe('DrainTrait effects', () => {
    test('AC-3: a drained refinery streams credits to the drainer, never below zero', () => {
        const s = scenario({ refinery: true, power: 0 });
        s.trait.startDrain(s.building, s.weapon, s.game);
        s.tick(29);
        expect(s.victim.credits).toBe(100);
        s.tick(1);
        expect(s.victim.credits).toBe(70);
        expect(s.owner.credits).toBe(30);
        s.tick(60);
        expect(s.victim.credits).toBe(10);
        expect(s.owner.credits).toBe(90);
        s.tick(30);
        expect(s.victim.credits).toBe(0);
        expect(s.owner.credits).toBe(100);
        s.tick(300);
        expect(s.victim.credits).toBe(0);
        expect(s.owner.credits).toBe(100);
    });
    test('AC-4: a drained power building forces the victim Low despite surplus', () => {
        const s = scenario({ refinery: false, power: 200 });
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
        s.trait.startDrain(s.building, s.weapon, s.game);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        expect(s.victim.powerTrait.isDrained()).toBe(true);
        s.trait.release(s.game);
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
        expect(s.building.drainableTrait.isDrained()).toBe(false);
    });
    test('AC-5: a drained defense cannot fire until released', () => {
        const s = scenario({ refinery: false, power: 0, isBaseDefense: true }, true);
        s.trait.startDrain(s.building, s.weapon, s.game);
        expect(s.building.attackTrait.isDisabled()).toBe(true);
        s.trait.release(s.game);
        expect(s.building.attackTrait.isDisabled()).toBe(false);
    });
    test('AC-6: out of range, destroyed target, or friendly target releases the link', () => {
        const far = scenario({ refinery: true, power: 0 });
        far.trait.startDrain(far.building, far.weapon, far.game);
        far.trait.inRange = false;
        far.tick(1);
        expect(far.trait.getTarget()).toBeUndefined();
        expect(far.building.drainableTrait.isDrained()).toBe(false);

        const dead = scenario({ refinery: false, power: 200 });
        dead.trait.startDrain(dead.building, dead.weapon, dead.game);
        dead.building.isDestroyed = true;
        dead.tick(1);
        expect(dead.trait.getTarget()).toBeUndefined();
        expect(dead.victim.powerTrait.isLowPower()).toBe(false);

        const ally = scenario({ refinery: false, power: 0, isBaseDefense: true }, true);
        ally.trait.startDrain(ally.building, ally.weapon, ally.game);
        ally.game.areFriendly = () => true;
        ally.tick(1);
        expect(ally.trait.getTarget()).toBeUndefined();
        expect(ally.building.attackTrait.isDisabled()).toBe(false);
    });
    test('AC-7: the drainer dying undoes the victim effects', () => {
        const s = scenario({ refinery: false, power: 200, isBaseDefense: true }, true);
        s.trait.startDrain(s.building, s.weapon, s.game);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        s.trait[NotifyDestroy.onDestroy](s.disc, s.game);
        expect(s.trait.getTarget()).toBeUndefined();
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
        expect(s.building.attackTrait.isDisabled()).toBe(false);
        expect(s.building.drainableTrait.isDrained()).toBe(false);
    });
    test('one drainer per building; the building dying releases its drainer', () => {
        const s = scenario({ refinery: true, power: 0 });
        s.trait.startDrain(s.building, s.weapon, s.game);
        const second: any = { id: 3, owner: s.owner, isDestroyed: false, isSpawned: true };
        second.drainTrait = new TestDrainTrait(second);
        second.drainTrait.startDrain(s.building, s.weapon, s.game);
        expect(second.drainTrait.getTarget()).toBeUndefined();
        s.building.drainableTrait[NotifyDestroy.onDestroy](s.building, s.game);
        expect(s.trait.getTarget()).toBeUndefined();
        expect(s.trait.getHash()).toBe(0);
    });
});

describe('AttackTrait weapon choice (AC-8)', () => {
    const attackTrait = new AttackTrait({} as any, {} as any);
    const game: any = { areFriendly: () => false };
    const disc: any = { rules: {}, owner: {} };
    const weapon = (name: string, drainWeapon: boolean) => ({
        rules: { name, drainWeapon },
        warhead: { rules: {} },
        targeting: { canTarget: () => true },
    });
    const laser = weapon('DiskLaser', false);
    const drain = weapon('DiskDrain', true);
    const building = (drainable: boolean) => ({
        isBuilding: () => true, isInfantry: () => false, isVehicle: () => false, isAircraft: () => false, isTechno: () => true,
        rules: { drainable, armor: undefined }, owner: {},
    });
    test('prefers the drain weapon versus a hostile drainable building', () => {
        expect(attackTrait.selectWeaponFromList(disc, building(true), {}, [laser, drain], game, false, false, false)).toBe(drain);
    });
    test('never picks the drain weapon versus a non-drainable target', () => {
        expect(attackTrait.selectWeaponFromList(disc, building(false), {}, [drain, laser], game, false, false, false)).toBe(laser);
        expect(attackTrait.selectWeaponFromList(disc, building(false), {}, [drain], game, false, false, false)).toBeUndefined();
    });
    test('never picks the drain weapon versus a friendly drainable building', () => {
        const friendly: any = { areFriendly: () => true };
        expect(attackTrait.selectWeaponFromList(disc, building(true), {}, [drain, laser], friendly, false, false, false)).toBe(laser);
    });
});
