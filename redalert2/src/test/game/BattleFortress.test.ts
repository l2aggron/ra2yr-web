import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { IniFile } from '@/data/IniFile';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { OpenToppedTrait, Gunner } from '@/game/gameobject/trait/OpenToppedTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';

// Task yr-battle-fortress-passengers: one gunner per passenger of an OpenTopped=yes transport.

function fakeWeapon(name: string, rof: number) {
    return {
        rules: { name, rof },
        rangeBonus: 0,
        range: 5,
        cooldown: 0,
        shots: [] as any[],
        tick() { if (this.cooldown > 0) this.cooldown--; },
        getCooldownTicks() { return this.cooldown; },
        fire(target: any, _game: any, damageMultiplier: number) { this.shots.push({ target: target.obj, damageMultiplier }); this.cooldown = this.rules.rof; },
    };
}

function passenger(id: number, weaponName: string, rof: number, rulesExtra: any = {}, warheadExtra: any = {}) {
    return {
        id, isInfantry: () => true,
        primaryWeapon: { rules: { name: weaponName, rof, ...rulesExtra }, warhead: { rules: { ...warheadExtra } } },
    };
}

/** OpenToppedTrait with the map-dependent parts (weapon factory, engage/range checks, scan) replaced. */
class TestOpenToppedTrait extends OpenToppedTrait {
    public scanned: any[] = [];
    public created: any[] = [];
    protected createGunnerWeapon(p: any, _transport: any, game: any) {
        const weapon = fakeWeapon(p.primaryWeapon.rules.name, p.primaryWeapon.rules.rof);
        weapon.rangeBonus = game.rules.combatDamage.openToppedRangeBonus;
        this.created.push(weapon);
        return weapon;
    }
    protected canEngage(_transport: any, _gunner: Gunner, target: any): boolean {
        return !!target && !target.isDestroyed;
    }
    protected findTarget(): any {
        return this.scanned.find((t) => !t.isDestroyed);
    }
}

function scenario(passengers: any[]) {
    const game: any = {
        rules: { combatDamage: { openToppedRangeBonus: 2, openToppedDamageMultiplier: 1.2 } },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
    };
    const ownGun = { rules: { name: '20mmRapid' } };
    const transport: any = {
        id: 100, isDestroyed: false, isSpawned: true,
        primaryWeapon: ownGun,
        attackTrait: { disabled: false, isDisabled() { return this.disabled; }, currentTarget: undefined as any },
        art: { getAlternateFlh: () => ({ forward: 0, lateral: 0, vertical: 0 }) },
        transportTrait: { units: passengers },
    };
    const trait = new TestOpenToppedTrait();
    const tick = (n: number) => { for (let i = 0; i < n; i++) trait[NotifyTick.onTick](transport, game); };
    return { game, transport, trait, tick, ownGun };
}

describe('open-topped rules (AC-1)', () => {
    test('FireInTransport defaults to yes; OpenToppedDamageMultiplier parses', () => {
        const ini = new IniFile('[Punch]\nDamage=100\nFireInTransport=no\n[M60]\nDamage=15\n[CombatDamage]\nOpenToppedRangeBonus=2\nOpenToppedDamageMultiplier=1.2\n');
        expect(new WeaponRules(ini.getSection('Punch') as any).fireInTransport).toBe(false);
        expect(new WeaponRules(ini.getSection('M60') as any).fireInTransport).toBe(true);
        const combat = new CombatDamageRules().readIni(ini.getSection('CombatDamage'));
        expect(combat.openToppedRangeBonus).toBe(2);
        // INIClass::ReadDouble keeps the float32 of the text (SPEC-RULES-20) and Rules__ReadCombatINI stores it by fstp dword (asm 1069644).
        expect(combat.openToppedDamageMultiplier).toBe(Math.fround(1.2));
        expect(new CombatDamageRules().readIni(new IniFile('[CombatDamage]\n').getSection('CombatDamage')).openToppedDamageMultiplier).toBe(1);
    });
});

describe('OpenToppedTrait gunners', () => {
    test('AC-2: one gunner per armed passenger; the transport keeps its own gun', () => {
        const s = scenario([passenger(1, 'M60', 10), passenger(2, 'M60', 10), passenger(3, 'Vulcan', 20)]);
        s.tick(1);
        expect(s.trait.getArmedPassengerCount()).toBe(3);
        expect(s.trait.getGunners().map((g) => g.weapon.rules.name)).toEqual(['M60', 'M60', 'Vulcan']);
        expect(s.transport.primaryWeapon).toBe(s.ownGun);
    });
    test('AC-3/AC-7: gunners fire independently on their own cooldown, with the bonuses', () => {
        const s = scenario([passenger(1, 'M60', 10), passenger(2, 'Vulcan', 20)]);
        s.trait.scanned = [{ id: 7, tile: {}, isDestroyed: false }];
        s.tick(40);
        const [m60, vulcan] = s.trait.created;
        expect(m60.shots).toHaveLength(4);
        expect(vulcan.shots).toHaveLength(2);
        expect(m60.shots[0].damageMultiplier).toBe(1.2);
        expect(m60.rangeBonus).toBe(2);
    });
    test('AC-4: the ordered target wins over the scan', () => {
        const s = scenario([passenger(1, 'M60', 10), passenger(2, 'M60', 10)]);
        const scanned = { id: 7, tile: {}, isDestroyed: false };
        const ordered = { id: 8, tile: {}, isDestroyed: false };
        s.trait.scanned = [scanned];
        s.transport.attackTrait.currentTarget = { obj: ordered };
        s.tick(1);
        for (const weapon of s.trait.created) {
            expect(weapon.shots[0].target).toBe(ordered);
        }
        // the ordered target dies: gunners fall back to their own scan
        ordered.isDestroyed = true;
        s.tick(10);
        for (const weapon of s.trait.created) {
            expect(weapon.shots[1].target).toBe(scanned);
        }
    });
    test('AC-5: FireInTransport=no, limbo-launch, spawner, vehicles and unarmed ride without firing; mind control and temporal do fire', () => {
        const s = scenario([
            passenger(1, 'Punch', 10, { fireInTransport: false }),
            passenger(2, 'PsychicJab', 10, {}, { mindControl: true }),
            passenger(3, 'Neutron', 10, {}, { temporal: true }),
            passenger(4, 'TerrorBomb', 10, { limboLaunch: true }),
            passenger(5, 'HornetLauncher', 10, { spawner: true }),
            { id: 6, isInfantry: () => false, primaryWeapon: { rules: { name: '120mm' }, warhead: { rules: {} } } },
            { id: 7, isInfantry: () => true, primaryWeapon: undefined },
        ]);
        s.tick(1);
        // Retail: Yuri and the Chrono Legionnaire fire from a Battle Fortress (round 2).
        expect(s.trait.getGunners().map((g) => g.passenger.id)).toEqual([2, 3]);
    });
    test('AC-6: a passenger leaving drops its gunner', () => {
        const p = [passenger(1, 'M60', 10), passenger(2, 'M60', 10), passenger(3, 'M60', 10)];
        const s = scenario(p);
        s.trait.scanned = [{ id: 7, tile: {}, isDestroyed: false }];
        s.tick(1);
        const leaverWeapon = s.trait.created[1];
        s.transport.transportTrait.units = [p[0], p[2]];
        s.tick(30);
        expect(s.trait.getArmedPassengerCount()).toBe(2);
        expect(s.trait.getGunners().map((g) => g.passenger.id)).toEqual([1, 3]);
        expect(leaverWeapon.shots).toHaveLength(1);
        expect(s.trait.created).toHaveLength(3);
    });
    test('AC-8: a disabled attack trait silences the gunners', () => {
        const s = scenario([passenger(1, 'M60', 10)]);
        s.trait.scanned = [{ id: 7, tile: {}, isDestroyed: false }];
        s.transport.attackTrait.disabled = true;
        s.tick(40);
        expect(s.trait.created[0].shots).toHaveLength(0);
        s.transport.attackTrait.disabled = false;
        s.tick(1);
        expect(s.trait.created[0].shots).toHaveLength(1);
    });
    test('a promoted passenger (new weapon name) gets a rebuilt gunner', () => {
        const p = passenger(1, 'M60', 10);
        const s = scenario([p]);
        s.tick(1);
        p.primaryWeapon = { rules: { name: 'M60E', rof: 8 }, warhead: { rules: {} } };
        s.tick(1);
        expect(s.trait.getGunners()[0].weapon.rules.name).toBe('M60E');
        expect(s.trait.created).toHaveLength(2);
    });
});

test('Magnetron AC-5/6 gunners ignore only the lift disable', () => {
    for (const cause of ['disabled', 'warp', 'lift']) {
        const { game, transport, trait, tick } = scenario([passenger(1, 'M60', 10)]);
        trait.scanned = [{ tile: {} }];
        transport.attackTrait = new AttackTrait({} as any, {} as any);
        transport.attackTrait.setDisabled(cause === 'disabled');
        transport.warpedOutTrait = { isActive: () => cause === 'warp' };
        transport.magnetizedTrait = new MagnetizedTrait();
        transport.magnetizedTrait.refresh(transport, game, {});
        tick(1);
        expect(transport.attackTrait.isDisabled()).toBe(true);
        expect(trait.created[0].shots).toHaveLength(cause === 'lift' ? 1 : 0);
    }
});
