import { describe, expect, test } from 'bun:test';
// Weapon / OpenToppedTrait sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { OpenToppedTrait, Gunner } from '@/game/gameobject/trait/OpenToppedTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { Weapon } from '@/game/Weapon';
import { Projectile } from '@/game/gameobject/Projectile';
import { collectMindControlTargets } from '@/engine/renderable/entity/plugin/MindControlLinkPlugin';

// Task yr-bf-round3: wiki-sourced Battle Fortress details (kflow/sources/cnc-wiki-battle-fortress-excerpt.md).

const noTraits = { filter: () => [] };

class TestOpenToppedTrait extends OpenToppedTrait {
    public created: string[] = [];
    protected createGunnerWeapon(p: any) {
        const name = this.gunnerWeaponOf(p).rules.name;
        this.created.push(name);
        return { rules: { name }, effectSource: p, tick: () => undefined, getCooldownTicks: () => 1, fire: () => undefined };
    }
    protected canEngage(): boolean { return false; }
    protected findTarget(): any { return undefined; }
}

function scenario(passengers: any[]) {
    const game: any = { rules: { combatDamage: { openToppedRangeBonus: 2, openToppedDamageMultiplier: 1.2, openToppedWarpDistance: 7 } } };
    const transport: any = {
        id: 100, isDestroyed: false, isSpawned: true, primaryWeapon: { rules: { name: '20mmRapid' } },
        attackTrait: { isDisabled: () => false, currentTarget: undefined },
        transportTrait: { units: passengers },
    };
    const trait = new TestOpenToppedTrait();
    return { game, transport, trait, tick: () => trait[NotifyTick.onTick](transport, game) };
}

describe('deploy-fire weapon from inside (AC-1)', () => {
    test('GI proxies Para (its deploy weapon), a plain rifleman its primary', () => {
        const m60 = { rules: { name: 'M60', fireInTransport: true }, warhead: { rules: {} } };
        const para = { rules: { name: 'Para', fireInTransport: true }, warhead: { rules: {} } };
        const gi = { id: 1, isInfantry: () => true, rules: { deployFire: true }, primaryWeapon: m60, secondaryWeapon: para, armedTrait: { getDeployFireWeapon: () => para } };
        const conscript = { id: 2, isInfantry: () => true, rules: { deployFire: false }, primaryWeapon: { rules: { name: 'M1Carbine' }, warhead: { rules: {} } } };
        const s = scenario([gi, conscript]);
        s.tick();
        expect(s.trait.created).toEqual(['Para', 'M1Carbine']);
        // a promoted GI swaps to ParaE: the gunner is rebuilt on the deploy weapon's name
        gi.armedTrait = { getDeployFireWeapon: () => ({ rules: { name: 'ParaE', fireInTransport: true }, warhead: { rules: {} } }) };
        s.tick();
        // the rebuilt gunner re-enters at the end of the list; order is not part of the contract
        expect(new Set(s.trait.getGunners().map((g) => g.weapon.rules.name))).toEqual(new Set(['ParaE', 'M1Carbine']));
        expect(s.trait.getGunners()).toHaveLength(2);
    });
});

describe('passenger bonuses through effectSource (AC-2, AC-3)', () => {
    test('Weapon.rof uses the passenger\'s veteran multiplier, not the transport\'s', () => {
        const weapon: any = Object.create(Weapon.prototype);
        weapon.rules = { rof: 100 };
        weapon.gameObject = { isBuilding: () => false, isVehicle: () => true, veteranTrait: { getVeteranRofMultiplier: () => 0.1 } };
        expect(weapon.rof).toBe(10);
        weapon.effectSource = { veteranTrait: { getVeteranRofMultiplier: () => 0.5 } };
        expect(weapon.rof).toBe(50);
        weapon.effectSource = { veteranTrait: undefined };
        expect(weapon.rof).toBe(100);
    });
    test('Projectile.fromObject takes the veteran damage multiplier from the effect source', () => {
        const p: any = Object.create(Projectile.prototype);
        p.fromWeapon = { effectSource: { isDestroyed: false, veteranTrait: { getVeteranDamageMultiplier: () => 1.5 } } };
        p.fromObject = { isDestroyed: false, veteranTrait: { getVeteranDamageMultiplier: () => 9 } };
        expect(p.veteranDamageMult).toBe(1.5);
        const q: any = Object.create(Projectile.prototype);
        q.fromWeapon = { effectSource: undefined };
        q.fromObject = { isDestroyed: false, veteranTrait: { getVeteranDamageMultiplier: () => 9 } };
        expect(q.veteranDamageMult).toBe(9);
    });
    test('Weapon.fire applies the passenger\'s crate firepower bonus', () => {
        const weapon: any = Object.create(Weapon.prototype);
        weapon.rules = { burst: 1, rof: 10 };
        weapon.projectileRules = { name: 'Invisible', iniRot: 0 };
        weapon.flh = { clone: () => ({ lateral: 0, forward: 0, vertical: 0 }) };
        weapon.burstsLeft = 0;
        weapon.gameObject = {
            isAircraft: () => false, isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
            crateBonuses: { firepower: 1 }, art: { turretOffset: 0 }, rules: {}, direction: 0,
            position: { getMapPosition: () => ({ x: 0, y: 0 }), tileElevation: 0, worldPosition: { x: 0, y: 0, z: 0 } },
            tile: {}, tileElevation: 0,
        };
        weapon.effectSource = { isUnit: () => true, crateBonuses: { firepower: 2 } };
        const projectile: any = { isAircraft: () => false, position: { moveToLeptons: () => undefined, worldPosition: { clone: () => ({ add: () => ({}) }) }, moveByLeptons3: () => undefined, tile: {} }, tileElevation: 0 };
        const engine: any = {
            createProjectile: () => projectile,
            map: { isWithinHardBounds: () => false },
            events: { dispatch: () => undefined },
            generateRandomInt: () => 3,
        };
        weapon.fire({ obj: undefined, tile: {} }, engine, 1.2);
        expect(projectile.baseDamageMultiplier).toBeCloseTo(2.4);
    });
});

describe('mind-control links of passengers (AC-4, AC-5, AC-6)', () => {
    const game: any = { traits: noTraits, events: { dispatch: () => undefined }, changeObjectOwner: () => undefined };
    function yuri(id: number) {
        const unit: any = { id, name: 'YURI', isInfantry: () => true, rules: {}, primaryWeapon: { rules: { name: 'PsychicJab' }, warhead: { rules: { mindControl: true } } } };
        unit.mindControllerTrait = new MindControllerTrait(unit, 1);
        return unit;
    }
    function victim(name: string, restored: string[]) {
        return { name, isDisposed: false, mindControllableTrait: { controlBy: () => undefined, restore: () => { restored.push(name); } } } as any;
    }
    test('AC-4: a controller destroyed (limboed inside a dead transport) releases its units', () => {
        const restored: string[] = [];
        const y = yuri(1);
        y.mindControllerTrait.control(victim('tank', restored), game);
        y.mindControllerTrait[NotifyDestroy.onDestroy](y, game);
        expect(restored).toEqual(['tank']);
        expect(y.mindControllerTrait.getTargets()).toHaveLength(0);
    });
    test('AC-5: the transport renders its own and its passengers\' links', () => {
        const restored: string[] = [];
        const y1 = yuri(1);
        const y2 = yuri(2);
        const t1 = victim('t1', restored);
        const t2 = victim('t2', restored);
        y1.mindControllerTrait.control(t1, game);
        y2.mindControllerTrait.control(t2, game);
        const transport: any = { openToppedTrait: {}, transportTrait: { units: [y1, y2] } };
        expect(collectMindControlTargets(transport)).toEqual([t1, t2]);
        const plain: any = { mindControllerTrait: { getTargets: () => [t1] } };
        expect(collectMindControlTargets(plain)).toEqual([t1]);
        expect(collectMindControlTargets({ transportTrait: { units: [y1] } })).toEqual([]);
    });
    test('AC-6: a controlling passenger leaving keeps its links', () => {
        const restored: string[] = [];
        const y = yuri(1);
        y.mindControllerTrait.control(victim('tank', restored), game);
        const s = scenario([y]);
        s.tick();
        expect(s.trait.getArmedPassengerCount()).toBe(1);
        s.transport.transportTrait.units = [];
        s.tick();
        expect(s.trait.getArmedPassengerCount()).toBe(0);
        expect(restored).toEqual([]);
        expect(y.mindControllerTrait.getTargets()).toHaveLength(1);
    });
});
