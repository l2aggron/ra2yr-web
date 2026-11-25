import { describe, expect, test } from 'bun:test';
// Weapon / OpenToppedTrait sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { OpenToppedTrait, Gunner } from '@/game/gameobject/trait/OpenToppedTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { IniFile } from '@/data/IniFile';

// Task yr-open-transport-weapon: retail TechnoClass::SelectWeapon 0x6F3330 and
// InfantryClass::SelectWeapon 0x5218E0 both pick a riding passenger's gun off
// TechnoTypeClass+0xD50 (OpenTransportWeapon), not DeployFireWeapon. -1 (the
// retail default) skips that branch: TechnoClass::SelectWeapon falls through to
// its ordinary chooser, and the infantry override returns weapon 0 (Primary)
// outright rather than the deploy-fire weapon. kflow/specs/open-topped.md
// SPEC-OT-19/20.

function infantryRules(ini: string, section: string, index: number): TechnoRules {
    return new TechnoRules(ObjectType.Infantry, new IniFile(ini).getSection(section), index, {});
}

describe('AC-1, AC-2: OpenTransportWeapon parses, default -1', () => {
    test('a declared index is exposed verbatim; an undeclared type falls back to -1', () => {
        // Retail [E1]: Occupier aside, OpenTransportWeapon=1 picks Para (its Secondary) in a Battle Fortress.
        const e1 = infantryRules('[E1]\nPrimary=M60\nSecondary=Para\nOpenTransportWeapon=1\n', 'E1', 0);
        expect(e1.openTransportWeapon).toBe(1);
        const conscript = infantryRules('[E2]\nPrimary=M1Carbine\n', 'E2', 1);
        expect(conscript.openTransportWeapon).toBe(-1);
    });
});

/** A gunner weapon stub that records which passenger weapon it was built from, exercising the real (unmocked) gunnerWeaponOf/canFireFromInside. */
class TestOpenToppedTrait extends OpenToppedTrait {
    public created: (string | undefined)[] = [];
    protected createGunnerWeapon(p: any) {
        const name = this.gunnerWeaponOf(p)?.rules.name;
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

const m60 = { rules: { name: 'M60', fireInTransport: true }, warhead: { rules: {} } };
const para = { rules: { name: 'Para', fireInTransport: true }, warhead: { rules: {} } };
const missileLauncher = { rules: { name: 'MissileLauncher', fireInTransport: true }, warhead: { rules: {} } };

function passenger(id: number, openTransportWeapon: number, opts: { deployFire?: boolean; secondary?: any } = {}) {
    return {
        id, isInfantry: () => true,
        rules: { deployFire: !!opts.deployFire, openTransportWeapon },
        primaryWeapon: m60,
        secondaryWeapon: opts.secondary,
        armedTrait: { getDeployFireWeapon: () => (opts.secondary ?? m60) },
    };
}

describe('AC-3: OpenTransportWeapon=1 picks the passenger\'s Secondary', () => {
    test('a non-deploy-fire passenger with OpenTransportWeapon=1 gets a Para gunner, not its Primary', () => {
        // DeployFire=false here: the old selection (keyed on DeployFire alone)
        // would return the Primary, so a real index read is what makes this pass.
        const trooper = passenger(1, 1, { deployFire: false, secondary: para });
        const s = scenario([trooper]);
        s.tick();
        expect(s.trait.created).toEqual(['Para']);
        expect(s.trait.getGunners()[0].weapon.rules.name).toBe('Para');
    });
});

describe('AC-4: OpenTransportWeapon=0 picks the passenger\'s Primary', () => {
    test('a deploy-fire-capable passenger explicitly indexed to 0 still gets its Primary, not its deploy weapon', () => {
        const ggi = passenger(2, 0, { deployFire: true, secondary: missileLauncher });
        const s = scenario([ggi]);
        s.tick();
        expect(s.trait.created).toEqual(['M60']);
    });
});

describe('AC-5: OpenTransportWeapon=-1, not DeployFire, falls through to Primary', () => {
    test('a plain rifleman with no key and no deploy weapon fires its Primary', () => {
        const conscript = passenger(3, -1, { deployFire: false });
        const s = scenario([conscript]);
        s.tick();
        expect(s.trait.created).toEqual(['M60']);
    });
});

describe('AC-6: OpenTransportWeapon=-1 AND DeployFire=yes still falls through to Primary, not the deploy weapon', () => {
    test('a Yuri-clone-shaped passenger (DeployFire=yes, no OpenTransportWeapon) fires its Primary, never its deploy weapon', () => {
        // SPEC-OT-20: retail's InfantryClass::SelectWeapon returns weapon 0 (Primary)
        // for the ride whenever OpenTransportWeapon == -1, whatever DeployFire says;
        // DeployFireWeapon only applies on the deployed animation sequences.
        const psiWave = { rules: { name: 'PsiWave', fireInTransport: true }, warhead: { rules: {} } };
        const yuri = passenger(4, -1, { deployFire: true, secondary: psiWave });
        const s = scenario([yuri]);
        s.tick();
        expect(s.trait.created).toEqual(['M60']);
        expect(s.trait.getGunners()[0].weapon.rules.name).not.toBe('PsiWave');
    });
});

describe('an out-of-range index (WeaponCount/gattling types, out of scope) still resolves to Secondary', () => {
    test('OpenTransportWeapon=2 mirrors ArmedTrait.getDeployFireWeapon: any non-zero index is the Secondary', () => {
        const gattling = passenger(7, 2, { deployFire: false, secondary: para });
        const s = scenario([gattling]);
        s.tick();
        expect(s.trait.created).toEqual(['Para']);
    });
});

describe('AC-7: OpenTransportWeapon naming a slot the passenger does not carry creates no gunner', () => {
    test('OpenTransportWeapon=1 with no Secondary leaves the passenger unarmed inside the transport', () => {
        const noSecondary = passenger(5, 1, { deployFire: false, secondary: undefined });
        const armed = passenger(6, -1, { deployFire: false });
        const s = scenario([noSecondary, armed]);
        s.tick();
        expect(s.trait.getGunners().map((g) => g.passenger.id)).toEqual([6]);
        expect(s.trait.created).toEqual(['M60']);
    });
});

describe('AC-8: undeployed and NOT inside a transport, DeployFire=yes still resolves to Primary', () => {
    test('selectDefaultWeapon for an undeployed deploy-fire infantry ignores OpenTransportWeapon and returns Primary', () => {
        const attackTrait = new AttackTrait({} as any, { calculateTilesForGameObject: (tile: any) => [tile] } as any);
        const secondary = { rules: { name: 'Para' } };
        const gi: any = {
            isInfantry: () => true, isVehicle: () => false, isBuilding: () => false,
            rules: { deployFire: true, openTransportWeapon: 1 },
            deployerTrait: { isDeployed: () => false },
            primaryWeapon: m60,
            secondaryWeapon: secondary,
            armedTrait: { getDeployFireWeapon: () => secondary },
        };
        expect(attackTrait.selectDefaultWeapon(gi)).toBe(m60);
    });
});
