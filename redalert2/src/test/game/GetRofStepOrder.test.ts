import { describe, expect, test } from 'bun:test';
// Weapon sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';

// Task yr-getrof-step-order (queue row 5.4zr), SPEC-DIFF-15..18.
// Retail TechnoClass::GetROF 0x6FCFA0, last shot of a burst:
//   1. trunc(ROF x house ROF multiplier)                 asm:1320210-1320224
//   2. trunc(x Rules.VeteranROF) when promoted           asm:1320225-1320269
//   3. idiv by the occupant count, trunc(/ OccupyROFMultiplier)  asm:1320273-1320304
//   4. trunc(/ BunkerROFMultiplier) in a Tank Bunker     asm:1320308-1320325
// IsSonic returns the raw ROF before step 1 (asm:1320135-1320137).
// The control word is 0xE7F (chop, 53-bit), hypothesis-fpu-chop-mode.

/** Stock rulesmd.ini values: VeteranROF=0.6 (line 20, a double), the two
 * float32 [CombatDamage] keys OccupyROFMultiplier=1.2, BunkerROFMultiplier=1.3. */
const VETERAN_ROF = 0.6;
const OCCUPY_ROF = Math.fround(1.2);
const BUNKER_ROF = Math.fround(1.3);

const house = { rofMultiplier: 1, firepowerMultiplier: 1 };
const promoted = { getVeteranRofMultiplier: () => VETERAN_ROF };

function weapon(rof: number, gameObject: any, opts: { isSonic?: boolean; bunker?: boolean } = {}) {
    const w: any = Object.create(Weapon.prototype);
    w.type = WeaponType.Primary;
    w.rules = { rof, isSonic: !!opts.isSonic };
    w.rangeBonus = 0;
    w.gameObject = { owner: house, ...gameObject };
    if (opts.bunker) {
        w.bunkerRofMultiplier = BUNKER_ROF;
    }
    return w;
}

/** A Tank Bunker building holding `tank`; the building itself has no promotion. */
function bunker(tank: any) {
    return { isBuilding: () => true, veteranTrait: undefined, tankBunkerTrait: { getUnit: () => ({ owner: house, ...tank }) } };
}

function garrison(occupants: number) {
    const trait: any = Object.create(GarrisonTrait.prototype);
    trait.units = new Array(occupants).fill({});
    trait.combatDamage = { occupyRofMultiplier: OCCUPY_ROF };
    trait.canOccupyFire = () => occupants > 0;
    return trait;
}

describe('AC-1: the promotion truncates under chop', () => {
    test('an elite 120mm (ROF 65) reloads in 38 frames, not 39', () => {
        // 65 x 0.59999999999999997780 = 38.99999999999999855..., chopped to a
        // double stays under 39, and RoundToInt truncates it to 38. A plain JS
        // product rounds to 39, which the old code returned.
        expect(weapon(65, { veteranTrait: promoted }).rof).toBe(38);
    });
    test('an unpromoted 120mm keeps 65', () => {
        expect(weapon(65, { veteranTrait: undefined }).rof).toBe(65);
    });
});

describe('AC-2: the bunker division comes last, after the promotion', () => {
    test('an elite tank in a Tank Bunker reloads in 29 frames', () => {
        // 65 -> promotion 38 -> 38 / 1.2999999523 = 29.23 -> 29. The old code
        // read no promotion on the bunker building and gave 50.
        expect(weapon(65, bunker({ veteranTrait: promoted }), { bunker: true }).rof).toBe(29);
    });
    test('an unpromoted tank in a Tank Bunker still gets 50 (SPEC-DIFF-18)', () => {
        expect(weapon(65, bunker({ veteranTrait: undefined }), { bunker: true }).rof).toBe(50);
    });
});

describe('AC-3: the bunker weapon takes the dug-in tank\'s promotion', () => {
    test('the tank\'s promotion counts though the weapon sits on the building', () => {
        // The building carries no veteranTrait. Before this task the bunker
        // weapon took no promotion at all and returned 50.
        const w = weapon(65, bunker({ veteranTrait: promoted }), { bunker: true });
        expect(w.gameObject.veteranTrait).toBeUndefined();
        expect(w.rof).toBe(29);
    });
});

describe('AC-4: the occupy divisions come after the truncated promotion', () => {
    test('a promoted garrison with ROF 50 and two occupants reloads in 11 frames', () => {
        // 50 x 0.6 chops to 29.999... -> 29; idiv 2 -> 14; 14 / 1.2000000477
        // = 11.67 -> 11. The old code (30 -> 15 -> 12) gave 12.
        expect(weapon(50, { veteranTrait: promoted, garrisonTrait: garrison(2) }).rof).toBe(11);
    });
});

describe('AC-5: IsSonic returns the raw ROF before every step', () => {
    test('a promoted sonic weapon in a Tank Bunker keeps ROF 120', () => {
        // Old code: 120 / 1.3f -> 92 (it read no promotion off the building).
        expect(weapon(120, bunker({ veteranTrait: promoted }), { isSonic: true, bunker: true }).rof).toBe(120);
    });
    test('a promoted sonic garrison weapon keeps ROF 120', () => {
        expect(weapon(120, { veteranTrait: promoted, garrisonTrait: garrison(2) }, { isSonic: true }).rof).toBe(120);
    });
});
