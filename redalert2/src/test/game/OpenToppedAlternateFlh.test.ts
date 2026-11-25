import { describe, expect, test, beforeEach, afterEach, spyOn } from 'bun:test';
// Weapon / OpenToppedTrait sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { OpenToppedTrait } from '@/game/gameobject/trait/OpenToppedTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { Weapon } from '@/game/Weapon';
import { FlhCoords } from '@/game/art/FlhCoords';

// Task yr-battle-fortress-alternate-flh: retail InfantryClass::GetFLH 0x523250 takes
// i = Passengers.IndexOf(this) (1-based from the list head, 0x473500) and asks the
// transport for GetFLH(-i) (0x6F3AD0 -> AlternateFLH{i-1}). AddPassenger 0x4733A0
// puts the newest passenger at the head. kflow/specs/open-topped.md SPEC-OT-30..32.

// Stock [BFRT] artmd.ini:936-947.
const BFRT_FLH = [[45, 190, 90], [45, -190, 90], [-120, 200, 80], [-120, -200, 80], [220, 0, 130]];

let factorySpy: any;
beforeEach(() => {
    factorySpy = spyOn(Weapon, 'factory').mockImplementation(
        ((name: string, type: any, obj: any, _rules: any, flh?: FlhCoords) =>
            new Weapon(type, obj, { name } as any, { rules: {} } as any, {} as any, flh ?? new FlhCoords(), {} as any)) as any);
});
afterEach(() => factorySpy.mockRestore());

const m60 = { rules: { name: 'M60', fireInTransport: true } };
const dogBite = { rules: { name: 'DogJaw', fireInTransport: false } };

function passenger(id: number, weapon: any = m60): any {
    return {
        id, isInfantry: () => true,
        rules: { openTransportWeapon: -1 },
        primaryWeapon: weapon,
    };
}

function bfrt(units: any[], opts: { slots?: number[][]; direction?: number } = {}) {
    const slots = opts.slots ?? BFRT_FLH;
    return {
        id: 100, rules: {}, isInfantry: () => false, isAircraft: () => false, isBuilding: () => false, isVehicle: () => true, isDestroyed: false, isSpawned: true, direction: opts.direction ?? 0,
        art: {
            turretOffset: 0,
            primaryFireFlh: new FlhCoords(),
            getAlternateFlh: (i: number) => new FlhCoords(slots[i] ?? []),
        },
        attackTrait: { isDisabled: () => false, currentTarget: undefined },
        transportTrait: { units },
    };
}

class QuietTrait extends OpenToppedTrait {
    protected canEngage(): boolean { return false; }
    protected findTarget(): any { return undefined; }
}

const game: any = { rules: { combatDamage: { openToppedRangeBonus: 2, openToppedDamageMultiplier: 1, openToppedWarpDistance: 7 } } };

function flhOf(trait: OpenToppedTrait, p: any): number[] {
    const weapon = trait.getGunners().find((g) => g.passenger === p)!.weapon;
    return [weapon.flh.forward, weapon.flh.lateral, weapon.flh.vertical];
}

describe('AC-1: a gunner takes the slot of its list position, newest first', () => {
    test('five passengers: the newest (list end) gets AlternateFLH0, the oldest AlternateFLH4', () => {
        const units = [1, 2, 3, 4, 5].map((id) => passenger(id)); // oldest first, as EnterTransportTask pushes
        const t = bfrt(units);
        const trait = new QuietTrait();
        trait[NotifyTick.onTick](t, game);
        expect(flhOf(trait, units[4])).toEqual([45, 190, 90]);
        expect(flhOf(trait, units[3])).toEqual([45, -190, 90]);
        expect(flhOf(trait, units[2])).toEqual([-120, 200, 80]);
        expect(flhOf(trait, units[1])).toEqual([-120, -200, 80]);
        expect(flhOf(trait, units[0])).toEqual([220, 0, 130]);
    });
});

describe('AC-2: a further passenger shifts everyone already aboard up one slot', () => {
    test('the old newest moves from AlternateFLH0 to AlternateFLH1 without a new gunner being built', () => {
        const units = [passenger(1), passenger(2)];
        const t = bfrt(units);
        const trait = new QuietTrait();
        trait[NotifyTick.onTick](t, game);
        expect(flhOf(trait, units[1])).toEqual([45, 190, 90]);
        expect(flhOf(trait, units[0])).toEqual([45, -190, 90]);
        const weaponBefore = trait.getGunners()[0].weapon;
        units.push(passenger(3));
        trait[NotifyTick.onTick](t, game);
        expect(flhOf(trait, units[1])).toEqual([45, -190, 90]);
        expect(flhOf(trait, units[0])).toEqual([-120, 200, 80]);
        expect(flhOf(trait, units[2])).toEqual([45, 190, 90]);
        expect(trait.getGunners()[0].weapon).toBe(weaponBefore);
    });
});

describe('AC-3: the slot index counts passengers that cannot fire', () => {
    test('a dog loaded last takes slot 1; the rifleman before it fires from AlternateFLH1', () => {
        const rifle = passenger(1);
        const dog = passenger(2, dogBite);
        const t = bfrt([rifle, dog]);
        const trait = new QuietTrait();
        trait[NotifyTick.onTick](t, game);
        expect(trait.getGunners().map((g) => g.passenger)).toEqual([rifle]);
        expect(flhOf(trait, rifle)).toEqual([45, -190, 90]);
    });
});

describe('AC-4: past slot 5 the FLH is empty', () => {
    test('the sixth passenger from the head fires from (0,0,0) although the art declares AlternateFLH5', () => {
        const slots = [...BFRT_FLH, [9, 9, 9]];
        const units = [1, 2, 3, 4, 5, 6].map((id) => passenger(id));
        const t = bfrt(units, { slots });
        const trait = new QuietTrait();
        trait[NotifyTick.onTick](t, game);
        expect(flhOf(trait, units[0])).toEqual([0, 0, 0]);
        expect(flhOf(trait, units[1])).toEqual([220, 0, 130]);
    });
});

describe('AC-5: a turretless transport turns the launch offset by its body facing', () => {
    test('forward 45, lateral 190 at direction 0 and 90 are rotated, vertical stays', () => {
        const unit = passenger(1);
        const at0 = bfrt([unit], { direction: 0 });
        const trait0 = new QuietTrait();
        trait0[NotifyTick.onTick](at0, game);
        const w0 = trait0.getGunners()[0].weapon;
        const o0 = w0.getFlhOffset();
        const at90 = bfrt([unit], { direction: 90 });
        const trait90 = new QuietTrait();
        trait90[NotifyTick.onTick](at90, game);
        const o90 = trait90.getGunners()[0].weapon.getFlhOffset();
        expect(Math.hypot(o0.x, o0.z)).toBeCloseTo(Math.hypot(o90.x, o90.z), 6);
        expect(o0.y).toBe(90);
        expect(o90.y).toBe(90);
        // Quarter turn: the two horizontal vectors are perpendicular.
        expect(o0.x * o90.x + o0.z * o90.z).toBeCloseTo(0, 6);
        expect(o0.x === o90.x && o0.z === o90.z).toBe(false);
    });
});
