import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { DrainableTrait } from '@/game/gameobject/trait/DrainableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { OpenToppedTrait, Gunner } from '@/game/gameobject/trait/OpenToppedTrait';
import { Projectile } from '@/game/gameobject/Projectile';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { IniFile } from '@/data/IniFile';

// Task yr-retail-fidelity-round2: disc targeting while draining, BF special passengers.

const noTraits = { filter: () => [] };

describe('disc weapon choice while draining (AC-1, AC-2)', () => {
    const attackTrait = new AttackTrait({} as any, {} as any);
    const game: any = { areFriendly: () => false };
    const weapon = (name: string, drainWeapon: boolean) => ({
        rules: { name, drainWeapon }, warhead: { rules: { verses: new Map() } }, projectileRules: { isAntiAir: false },
        targeting: { canTarget: () => true },
    });
    const laser = weapon('DiskLaser', false);
    const drain = weapon('DiskDrain', true);
    // Stock [DISK]: the chooser picks a slot of Primary=DiskLaser, Secondary=DiskDrain.
    const slots = { primaryWeapon: laser, secondaryWeapon: drain };
    const building = () => ({
        isBuilding: () => true, isInfantry: () => false, isVehicle: () => false, isAircraft: () => false, isTechno: () => true,
        isUnit: () => false, isOverlay: () => false,
        rules: { drainable: true, armor: undefined }, owner: {},
    });
    test('AC-1 (round4): the laser, not the drain weapon, versus the building being drained', () => {
        // Retail TechnoClass::SelectWeapon @0x6F3330 reads no DrainTarget: with a
        // link up it simply stops picking the drain weapon and returns the
        // primary, so an explicit order on the drained building fires the laser.
        // What keeps the disc off it unasked is threat, not a special case —
        // canPassiveAcquire wants ThreatPosed > 1 and the buildings anyone drains
        // (power plants, refineries) carry ThreatPosed=0.
        // Verdict: kflow/wiki/hypothesis-disk-drain-targeting.md
        const drained = building();
        const disc: any = { rules: {}, owner: {}, ...slots, drainTrait: { isActive: () => true, getTarget: () => drained } };
        expect(attackTrait.selectWeaponFromList(disc, drained, {}, [laser, drain], game, false, false, false)).toBe(laser);
    });
    test('AC-1 (round4): an armed drained building is still not passively acquired unless it poses a threat', () => {
        const plant: any = { owner: { isNeutral: false }, rules: { threatPosed: 0, specialThreatValue: 0 }, isBuilding: () => true };
        const tesla: any = { owner: { isNeutral: false }, rules: { threatPosed: 40, specialThreatValue: 0 }, isBuilding: () => true };
        const rules: any = { rules: { general: { paradrop: { paradropPlane: 'PDPLANE' } } } };
        expect(attackTrait.canPassiveAcquire(plant, rules)).toBe(false);
        expect(attackTrait.canPassiveAcquire(tesla, rules)).toBe(true);
    });
    test('AC-2: the laser, never the drain weapon, versus another drainable building while draining', () => {
        const drained = building();
        const other = building();
        const disc: any = { rules: {}, owner: {}, ...slots, drainTrait: { isActive: () => true, getTarget: () => drained } };
        expect(attackTrait.selectWeaponFromList(disc, other, {}, [laser, drain], game, false, false, false)).toBe(laser);
        const idle: any = { rules: {}, owner: {}, ...slots, drainTrait: { isActive: () => false, getTarget: () => undefined } };
        expect(attackTrait.selectWeaponFromList(idle, other, {}, [laser, drain], game, false, false, false)).toBe(drain);
    });
});

describe('drain link frees the target\'s controlled units (AC-3)', () => {
    test('DrainableTrait.startDrain calls releaseAll; MindControllerTrait.releaseAll restores', () => {
        const game: any = { traits: noTraits, events: { dispatch: () => undefined }, changeObjectOwner: () => undefined };
        let released = 0;
        const tower: any = { name: 'YAPSYT', rules: { power: 0 }, owner: {}, mindControllerTrait: { releaseAll: () => { released++; } } };
        tower.drainableTrait = new DrainableTrait(tower);
        tower.drainableTrait.startDrain({ id: 1 }, game);
        expect(released).toBe(1);

        const controller = new MindControllerTrait({ name: 'MIND', isVehicle: () => true } as any, Number.POSITIVE_INFINITY);
        const restored: string[] = [];
        for (const name of ['A', 'B']) {
            controller.control({ name, isDisposed: false, mindControllableTrait: { controlBy: () => undefined, restore: () => { restored.push(name); } } } as any, game);
        }
        controller.releaseAll(game);
        expect(restored).toEqual(['A', 'B']);
        expect(controller.getTargets()).toHaveLength(0);
    });
});

describe('Projectile effect source (AC-5)', () => {
    test('resolves to the weapon\'s effect source, else the shooter', () => {
        const transport = { name: 'BFRT' };
        const yuri = { name: 'YURI' };
        const p: any = Object.create(Projectile.prototype);
        p.fromObject = transport;
        p.fromWeapon = { effectSource: yuri };
        expect(p.effectSource).toBe(yuri);
        p.fromWeapon = { effectSource: undefined };
        expect(p.effectSource).toBe(transport);
    });
});

function fakeWeapon(name: string, rof: number, warheadRules: any = {}) {
    return {
        rules: { name, rof }, warhead: { rules: warheadRules }, rangeBonus: 0, range: 5, cooldown: 0, effectSource: undefined as any,
        shots: [] as any[],
        tick() { if (this.cooldown > 0) this.cooldown--; },
        getCooldownTicks() { return this.cooldown; },
        fire(target: any) { this.shots.push(target.obj); this.cooldown = this.rules.rof; },
    };
}

class TestOpenToppedTrait extends OpenToppedTrait {
    public created: any[] = [];
    public scanned: any;
    public farAway = false;
    protected createGunnerWeapon(p: any) {
        const weapon = fakeWeapon(p.primaryWeapon.rules.name, p.primaryWeapon.rules.rof, p.primaryWeapon.warhead.rules);
        weapon.effectSource = p;
        this.created.push(weapon);
        return weapon;
    }
    protected canEngage(_t: any, _g: Gunner, target: any): boolean { return !!target && !target.isDestroyed; }
    protected findTarget(): any { return this.scanned && !this.scanned.isDestroyed ? this.scanned : undefined; }
    protected withinWarpDistance(): boolean { return !this.farAway; }
}

function temporalPassenger(id: number) {
    const trait: any = {
        target: undefined as any, releases: 0,
        getTarget() { return this.target; },
        releaseCurrentTarget() { this.releases++; this.target = undefined; },
    };
    return {
        id, isInfantry: () => true, temporalTrait: trait,
        primaryWeapon: { rules: { name: 'NeutronRifle', rof: 10 }, warhead: { rules: { temporal: true } } },
    };
}

describe('Battle Fortress special passengers', () => {
    const game: any = {
        rules: { combatDamage: { openToppedRangeBonus: 2, openToppedDamageMultiplier: 1.2, openToppedWarpDistance: 7 } },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
    };
    function scenario(passengers: any[]) {
        const transport: any = {
            id: 100, isDestroyed: false, isSpawned: true, primaryWeapon: { rules: { name: '20mmRapid' } },
            attackTrait: { isDisabled: () => false, currentTarget: undefined },
            art: { getAlternateFlh: () => ({ forward: 0, lateral: 0, vertical: 0 }) },
            transportTrait: { units: passengers },
        };
        const trait = new TestOpenToppedTrait();
        const tick = (n: number) => { for (let i = 0; i < n; i++) trait[NotifyTick.onTick](transport, game); };
        return { transport, trait, tick };
    }
    test('AC-6: Yuri clone and Chrono Legionnaire get gunners whose effect source is the passenger', () => {
        const yuri = { id: 1, isInfantry: () => true, mindControllerTrait: {}, primaryWeapon: { rules: { name: 'PsychicJab', rof: 10 }, warhead: { rules: { mindControl: true } } } };
        const legionnaire = temporalPassenger(2);
        const s = scenario([yuri, legionnaire]);
        s.tick(1);
        expect(s.trait.getArmedPassengerCount()).toBe(2);
        expect(s.trait.getGunners().map((g) => g.weapon.effectSource)).toEqual([yuri, legionnaire]);
    });
    test('AC-7: a temporal gunner fires once, holds the link, releases on death or warp distance', () => {
        const legionnaire = temporalPassenger(2);
        const s = scenario([legionnaire]);
        const target = { id: 7, tile: {}, isDestroyed: false, isDisposed: false, isSpawned: true };
        s.trait.scanned = target;
        s.tick(1);
        expect(s.trait.created[0].shots).toEqual([target]);
        legionnaire.temporalTrait.target = target; // the projectile impact would set this in the real sim
        s.tick(50);
        expect(s.trait.created[0].shots).toHaveLength(1);
        expect(legionnaire.temporalTrait.releases).toBe(0);
        s.trait.farAway = true;
        s.tick(1);
        expect(legionnaire.temporalTrait.releases).toBe(1);
        s.trait.farAway = false;
        s.tick(10);
        legionnaire.temporalTrait.target = target;
        target.isDestroyed = true;
        s.tick(1);
        expect(legionnaire.temporalTrait.releases).toBe(2);
    });
    test('AC-8: the passenger leaving releases its link', () => {
        const legionnaire = temporalPassenger(2);
        const s = scenario([legionnaire]);
        s.trait.scanned = { id: 7, tile: {}, isDestroyed: false, isDisposed: false, isSpawned: true };
        s.tick(1);
        legionnaire.temporalTrait.target = s.trait.scanned;
        s.transport.transportTrait.units = [];
        s.tick(1);
        expect(legionnaire.temporalTrait.releases).toBe(1);
        expect(s.trait.getArmedPassengerCount()).toBe(0);
    });
    test('OpenToppedWarpDistance parses with the retail default', () => {
        expect(new CombatDamageRules().readIni(new IniFile('[CombatDamage]\nOpenToppedWarpDistance=9\n').getSection('CombatDamage')).openToppedWarpDistance).toBe(9);
        expect(new CombatDamageRules().readIni(new IniFile('[CombatDamage]\n').getSection('CombatDamage')).openToppedWarpDistance).toBe(7);
    });
});
