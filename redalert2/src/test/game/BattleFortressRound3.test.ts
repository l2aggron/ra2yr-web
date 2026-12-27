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
import { TemporalTrait } from '@/game/gameobject/trait/TemporalTrait';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { NotifyTargetDestroy } from '@/game/trait/interface/NotifyTargetDestroy';
import { registerKillCredit } from '@/game/gameobject/KillCredit';
import { Traits } from '@/game/Traits';
import { IniFile } from '@/data/IniFile';
import { WeaponRules } from '@/game/rules/WeaponRules';

// Task yr-bf-round3: wiki-sourced Battle Fortress details (kflow/sources/cnc-wiki-battle-fortress-excerpt.md).
// Task yr-open-topped-erase-credit: a Chrono Legionnaire finishing an erase from
// inside a transport is promoted by it AND hands the kill credit to the transport
// (retail TemporalClass::Update + TechnoClass::RegisterDestruction).

const noTraits = { filter: () => [], find: () => undefined };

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
        art: { getAlternateFlh: () => ({ forward: 0, lateral: 0, vertical: 0 }) },
        transportTrait: { units: passengers },
    };
    const trait = new TestOpenToppedTrait();
    return { game, transport, trait, tick: () => trait[NotifyTick.onTick](transport, game) };
}

describe('deploy-fire weapon from inside (yr-open-transport-weapon AC-6)', () => {
    // Task yr-open-transport-weapon, SPEC-OT-20: DeployFireWeapon never drives the
    // open-topped gunner choice - OpenTransportWeapon does, and -1 (undeclared,
    // retail's default) falls through to the Primary, whatever DeployFire says.
    test('a GI with no OpenTransportWeapon key proxies its primary, not its deploy weapon; a plain rifleman its primary too', () => {
        const m60 = { rules: { name: 'M60', fireInTransport: true }, warhead: { rules: {} } };
        const para = { rules: { name: 'Para', fireInTransport: true }, warhead: { rules: {} } };
        const gi = { id: 1, isInfantry: () => true, rules: { deployFire: true, openTransportWeapon: -1 }, primaryWeapon: m60, secondaryWeapon: para, armedTrait: { getDeployFireWeapon: () => para } };
        const conscript = { id: 2, isInfantry: () => true, rules: { deployFire: false, openTransportWeapon: -1 }, primaryWeapon: { rules: { name: 'M1Carbine' }, warhead: { rules: {} } } };
        const s = scenario([gi, conscript]);
        s.tick();
        expect(s.trait.created).toEqual(['M60', 'M1Carbine']);
        // even a promoted GI (new deploy weapon name) stays on its unchanged primary: no rebuild
        gi.armedTrait = { getDeployFireWeapon: () => ({ rules: { name: 'ParaE', fireInTransport: true }, warhead: { rules: {} } }) };
        s.tick();
        expect(s.trait.getGunners().map((g) => g.weapon.rules.name)).toEqual(['M60', 'M1Carbine']);
        expect(s.trait.created).toEqual(['M60', 'M1Carbine']);
    });
});

describe('passenger bonuses through effectSource (AC-2, AC-3)', () => {
    test('Weapon.rof uses the passenger\'s veteran multiplier, not the transport\'s', () => {
        const weapon: any = Object.create(Weapon.prototype);
        weapon.rules = { rof: 100 };
        // A stock [Normal] house: ROF and firepower multipliers 1.0 (SPEC-DIFF-5/6).
        weapon.gameObject = { owner: { rofMultiplier: 1, firepowerMultiplier: 1 }, isBuilding: () => false, isVehicle: () => true, veteranTrait: { getVeteranRofMultiplier: () => 0.1 } };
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
            tile: {}, tileElevation: 0, owner: { rofMultiplier: 1, firepowerMultiplier: 1 },
        };
        weapon.effectSource = { isUnit: () => true, crateBonuses: { firepower: 2 } };
        const projectile: any = { isAircraft: () => false, position: { moveToLeptons: () => undefined, worldPosition: { clone: () => ({ add: () => ({}) }) }, moveByLeptons3: () => undefined, tile: {} }, tileElevation: 0 };
        const engine: any = {
            createProjectile: () => projectile,
            map: { isWithinHardBounds: () => false },
            events: { dispatch: () => undefined },
            generateRandomInt: (min: number) => min,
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
        // Each passenger's link leaves the transport from the AlternateFLH slot
        // of that passenger's seat - retail InfantryClass::GetFLH @0x523250
        // sends a limboed infantry to Transporter->GetFLH(-gunner slot), counted
        // from the newest passenger, as the shot is.
        expect(collectMindControlTargets(transport)).toEqual([
            { target: t1, flhIndex: 1 },
            { target: t2, flhIndex: 0 },
        ]);
        // The sixth place from the newest has no gun port: the line leaves the hull's own position.
        const full: any = { openToppedTrait: {}, transportTrait: { units: [y1, {}, {}, {}, {}, y2] } };
        expect(collectMindControlTargets(full)).toEqual([
            { target: t1, flhIndex: undefined },
            { target: t2, flhIndex: 0 },
        ]);
        const plain: any = { mindControllerTrait: { getTargets: () => [t1] } };
        expect(collectMindControlTargets(plain)).toEqual([{ target: t1, flhIndex: 0 }]);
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

describe('temporal erase credit (round4 AC-1, AC-2)', () => {
    // No promotion may happen here: the tests read the raw score off the trait,
    // and a promotion would subtract the threshold from it. Trainable objects
    // cost 100, so a ratio of 100 puts the threshold at 10000 - out of reach of
    // the largest score under test (an elite victim worth 1000 x 3).
    const veteranRules: any = { veteranRatio: 100, veteranCap: VeteranLevel.Elite, veteranSpeed: 1, veteranArmor: 1, veteranCombat: 1, veteranROF: 1, veteranSight: 1 };
    const abilities = () => ({ cost: 100, veteranAbilities: new Set(), eliteAbilities: new Set() });
    // VeteranTrait keeps the score in a private `xp`; the tests read it directly
    // because the trait exposes no getter and a saturated isMaxLevel() cannot
    // tell the retail number from any number at all.
    const score = (obj: any) => obj.veteranTrait.xp;

    function trainable(name: string) {
        const obj: any = {
            name, owner: { name: name + '-owner' }, rules: abilities(), traits: new Traits(),
            isDestroyed: false, isCrashing: false, veteranLevel: VeteranLevel.None,
            isTechno: () => true, isInfantry: () => name === 'legionnaire',
            unitOrderTrait: { getCurrentTask: () => undefined, isIdle: () => false },
            resetGuardModeToIdle: () => undefined,
        };
        obj.veteranTrait = new VeteranTrait(obj, veteranRules);
        // registerKillCredit walks the credited object's traits, so the trait
        // has to be reachable there and not only as a property.
        obj.traits.add(obj.veteranTrait);
        return obj;
    }

    function eraseScenario() {
        const destroyed: any[] = [];
        const world: any = {
            rules: { general: { cloakDelay: 30 } },
            events: { dispatch: () => undefined },
            areFriendly: () => false,
            addObjectTrait: (obj: any, trait: any) => obj.traits.add(trait),
            // Mirrors Game.destroyObject: record the call, then run the real
            // kill-credit routine for whoever the credit names, so the test
            // exercises the scoring instead of only the hand-off.
            destroyObject: (target: any, credit: any) => {
                destroyed.push({ target, credit });
                if (credit?.obj) {
                    registerKillCredit(credit.obj, target, credit.weapon, world);
                }
            },
        };
        const victim: any = {
            name: 'victim', rules: { cost: 1000, veteranAbilities: new Set(), eliteAbilities: new Set() },
            isDestroyed: false, isDisposed: false, isSpawned: true, veteranLevel: VeteranLevel.None,
            isTechno: () => true, traits: noTraits,
            healthTrait: { maxHitPoints: 1 },
            warpedOutTrait: { setActive: () => undefined, expire: () => undefined, isActive: () => false },
            unitOrderTrait: { getCurrentTask: () => undefined },
        };
        victim.temporalTrait = new TemporalTrait(victim);
        const legionnaire = trainable('legionnaire');
        legionnaire.temporalTrait = new TemporalTrait(legionnaire);
        const transport = trainable('fortress');
        return { world, victim, legionnaire, transport, destroyed };
    }

    // A gunner weapon: fired by the transport, its effect run by the passenger.
    const gunnerWeapon = (s: any) => ({ rules: { damage: 20 }, warhead: { rules: { temporal: true } }, gameObject: s.transport, effectSource: s.legionnaire });

    function erase(s: any, weapon: any) {
        s.legionnaire.temporalTrait.updateTarget(s.victim, weapon, s.world);
        s.victim.temporalTrait[NotifyTick.onTick](s.victim, s.world);
    }

    test('AC-1: the erasing passenger scores the victim\'s raw cost', () => {
        const s = eraseScenario();
        erase(s, gunnerWeapon(s));
        // Retail TemporalClass::Update @0x71A760: Veterancy.Add(ownCost,
        // TargetType->GetCost) - the raw cost, no open-topped test, no scaling.
        expect(score(s.legionnaire)).toBe(1000);
        expect(s.legionnaire.veteranTrait.veteranLevel).toBe(VeteranLevel.None);
    });

    test('AC-2: the same erase scores the transport as the destroyer', () => {
        const s = eraseScenario();
        erase(s, gunnerWeapon(s));
        expect(s.destroyed).toHaveLength(1);
        expect(s.destroyed[0].target).toBe(s.victim);
        expect(s.destroyed[0].credit.obj).toBe(s.transport);
        expect(s.destroyed[0].credit.player).toBe(s.transport.owner);
        expect(score(s.transport)).toBe(1000);
        expect(s.transport.veteranTrait.veteranLevel).toBe(VeteranLevel.None);
    });

    test('AC-7a: an elite victim pays the eraser 1000 and the transport 3000', () => {
        const s = eraseScenario();
        s.victim.veteranLevel = VeteranLevel.Elite;
        erase(s, gunnerWeapon(s));
        // The two roles are paid by different rules: TemporalClass::Update hands
        // over the raw cost, RegisterDestruction @0x702D40 scales it by the
        // victim's rank (cost x (level + 1)).
        expect(score(s.legionnaire)).toBe(1000);
        expect(score(s.transport)).toBe(3000);
        expect(s.legionnaire.veteranTrait.veteranLevel).toBe(VeteranLevel.None);
        expect(s.transport.veteranTrait.veteranLevel).toBe(VeteranLevel.None);
    });

    test('AC-7b: on foot the eraser fills both roles and is scored twice', () => {
        const s = eraseScenario();
        erase(s, { rules: { damage: 20 }, warhead: { rules: { temporal: true } }, gameObject: s.legionnaire });
        expect(s.destroyed[0].credit.obj).toBe(s.legionnaire);
        // 1000 direct from Veterancy.Add, 1000 again through RegisterDestruction.
        expect(score(s.legionnaire)).toBe(2000);
        expect(s.legionnaire.veteranTrait.veteranLevel).toBe(VeteranLevel.None);
    });

    test('AC-2: a temporal kill scores through the normal destroy path', () => {
        const s = eraseScenario();
        const weapon: any = { warhead: { rules: { temporal: true } } };
        s.transport.veteranTrait[NotifyTargetDestroy.onDestroy](s.transport, s.victim, weapon, s.world);
        expect(score(s.transport)).toBe(1000);
    });

    test('a parasite kill by an organic host still scores nothing', () => {
        const s = eraseScenario();
        const weapon: any = { warhead: { rules: { parasite: true } } };
        s.legionnaire.rules.organic = true;
        s.legionnaire.veteranTrait[NotifyTargetDestroy.onDestroy](s.legionnaire, s.victim, weapon, s.world);
        expect(score(s.legionnaire)).toBe(0);
    });
});

describe('the transport closes to passenger range (round4 Known gap)', () => {
    function transportWeapon(passengers: any[], ownRange: number) {
        const trait = new OpenToppedTrait();
        const transport: any = {
            openToppedTrait: trait,
            art: { getAlternateFlh: () => ({ forward: 0, lateral: 0, vertical: 0 }) },
            transportTrait: { units: passengers },
            isBuilding: () => false,
        };
        const weapon: any = Object.create(Weapon.prototype);
        weapon.rules = { range: ownRange, minimumRange: 0 };
        weapon.rangeBonus = 0;
        (weapon as any).gameObject = transport;
        return { weapon, transport, trait };
    }
    const rifleman = (range: number) => ({ primaryWeapon: { range } });

    test('the transport weapon reaches no further than its shortest passenger primary', () => {
        expect(transportWeapon([rifleman(4), rifleman(3)], 6).weapon.range).toBe(3);
        // a longer-ranged passenger does not extend the transport
        expect(transportWeapon([rifleman(9)], 6).weapon.range).toBe(6);
        // empty, or nobody armed: the transport keeps its own range
        expect(transportWeapon([], 6).weapon.range).toBe(6);
        expect(transportWeapon([{}], 6).weapon.range).toBe(6);
    });
    test('a gunner weapon keeps the passenger range it was built with', () => {
        const s = transportWeapon([rifleman(3)], 6);
        const gunner: any = Object.create(Weapon.prototype);
        gunner.rules = { range: 5, minimumRange: 0 };
        gunner.rangeBonus = 2;
        (gunner as any).gameObject = s.transport;
        gunner.effectSource = { name: 'passenger' };
        expect(gunner.range).toBe(7);
    });
    test('getShortestPassengerRange skips passengers without a primary', () => {
        const trait = new OpenToppedTrait();
        expect(trait.getShortestPassengerRange({ transportTrait: { units: [{}, rifleman(5), {}] } })).toBe(5);
        expect(trait.getShortestPassengerRange({ transportTrait: { units: [] } })).toBeUndefined();
        expect(trait.getShortestPassengerRange({})).toBeUndefined();
    });
    test('getShortestPassengerRange reads the slot the passenger actually fires with, not always the primary', () => {
        const trait = new OpenToppedTrait();
        // OpenTransportWeapon=1: this passenger fires its Secondary from inside, so the
        // approach must clamp to the Secondary's (shorter) range, not the unused Primary.
        const secondaryShooter = { rules: { openTransportWeapon: 1 }, primaryWeapon: { range: 9 }, secondaryWeapon: { range: 3 } };
        expect(trait.getShortestPassengerRange({ transportTrait: { units: [secondaryShooter] } })).toBe(3);
    });
    test('OpenToppedAnim parses (the muzzle substitute for anim-less weapons)', () => {
        const ini = new IniFile('[PsychicJab]\nDamage=10\nOpenToppedAnim=GUNFIRE\n[M60]\nDamage=15\n');
        expect(new WeaponRules(ini.getSection('PsychicJab') as any).openToppedAnim).toBe('GUNFIRE');
        expect(new WeaponRules(ini.getSection('M60') as any).openToppedAnim).toBe('');
    });
});
