import { describe, expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { Traits } from '@/game/Traits';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { NotifyTargetDestroy } from '@/game/trait/interface/NotifyTargetDestroy';

// Task yr-veteran-threshold: retail VeterancyStruct::Add @0x74FF50 adds
// score / (ownCost * VeteranRatio); veteran from 1.0 (@0x74FF90), elite from 2.0 (@0x750010).

const veteranRules: any = { veteranRatio: 3, veteranCap: VeteranLevel.Elite };

function killer(cost: number): { obj: any; trait: VeteranTrait } {
    const obj: any = {
        rules: { cost, veteranAbilities: new Set(), eliteAbilities: new Set() },
        traits: new Traits(),
        isDestroyed: false,
        isInfantry: () => false,
        unitOrderTrait: { isIdle: () => false },
    };
    const trait = new VeteranTrait(obj, veteranRules);
    return { obj, trait };
}
const world: any = { rules: { general: { cloakDelay: 0 } }, events: { dispatch: () => undefined }, areFriendly: () => false, addObjectTrait: () => undefined };

describe('VeteranTrait threshold (SPEC-VET-11)', () => {
    test('AC-1: a score of exactly cost x VeteranRatio makes a veteran', () => {
        const { obj, trait } = killer(100);
        trait.addKillScore(300, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.Veteran);
    });
    test('AC-2: one point below stays rookie', () => {
        const { obj, trait } = killer(100);
        trait.addKillScore(299, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
    });
    test('AC-3: twice the threshold makes an elite', () => {
        const { obj, trait } = killer(100);
        trait.addKillScore(600, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.Elite);
    });
    test('AC-4: a zero-cost type goes straight to the cap on a positive score, without throwing', () => {
        const { obj, trait } = killer(0);
        expect(() => trait.addKillScore(1, obj, world)).not.toThrow();
        expect(trait.veteranLevel).toBe(VeteranLevel.Elite);
    });
    test('AC-4: a zero score on a zero-cost type poisons it rookie for good (retail 0/0 = NaN)', () => {
        const { obj, trait } = killer(0);
        trait.addKillScore(0, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
        trait.addKillScore(1, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
    });
    test('AC-4: a crate does not promote a poisoned zero-cost type (CollectCrate 0x481A00 rank tests fail on NaN)', () => {
        const { obj, trait } = killer(0);
        trait.addKillScore(0, obj, world);
        trait.promote(1, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
    });

    test('AC-4: an elite zero-cost type that scores 0 drops to rookie and stays there', () => {
        const { obj, trait } = killer(0);
        trait.addKillScore(1, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.Elite);
        trait.addKillScore(0, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
        trait.addKillScore(1000, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
    });
    test('AC-4: a friendly kill reaches the score as 0 and poisons a zero-cost killer', () => {
        const { obj, trait } = killer(0);
        const friendly = { ...world, areFriendly: () => true };
        const victim: any = { rules: { cost: 500 }, veteranLevel: VeteranLevel.None, isTechno: () => true };
        (trait as any)[NotifyTargetDestroy.onDestroy](obj, victim, undefined, friendly);
        trait.addKillScore(1, obj, world);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
    });
    test('a friendly kill leaves a costed killer untouched', () => {
        const { obj, trait } = killer(100);
        trait.addKillScore(299, obj, world);
        const friendly = { ...world, areFriendly: () => true };
        const victim: any = { rules: { cost: 500 }, veteranLevel: VeteranLevel.None, isTechno: () => true };
        (trait as any)[NotifyTargetDestroy.onDestroy](obj, victim, undefined, friendly);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
        expect((trait as any).xp).toBe(299);
    });
    test('setRelativeXP on a zero-cost type clamps a negative map value to rookie', () => {
        const { trait } = killer(0);
        trait.setRelativeXP(-1);
        expect(trait.veteranLevel).toBe(VeteranLevel.None);
    });
});
