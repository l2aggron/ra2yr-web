// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { UnitRepairTrait } from '@/game/gameobject/trait/UnitRepairTrait';

/** One repair step of a tank with Strength=400 and Cost=900, at the stock RepairStep=8 and RepairPercent=15%. */
function step(credits: number, hitPoints = 100) {
    const unit: any = {
        rules: { cost: 900 },
        purchaseValue: 900,
        owner: { credits },
        healed: 0,
        healthTrait: {
            maxHitPoints: 400,
            getHitPoints: () => hitPoints,
            healBy: (n: number) => { unit.healed += n; },
        },
    };
    const world: any = { rules: { general: { repair: { repairStep: 8, repairPercent: 0.15 } } } };
    const done = (new UnitRepairTrait() as any).tickRepair(unit, world, {});
    return { done, healed: unit.healed, credits: unit.owner.credits };
}

describe('SPEC-DRON-5 the price of a depot repair step', () => {
    test('a whole step costs 900 / 50 * 15% = 2 credits', () => {
        expect(step(100)).toEqual({ done: true, healed: 8, credits: 98 });
    });
    test('an owner with less than the price gets no repair and keeps the money', () => {
        expect(step(1)).toEqual({ done: false, healed: 0, credits: 1 });
    });
    test('the last step costs the same and heals what is missing', () => {
        expect(step(100, 397)).toEqual({ done: true, healed: 3, credits: 98 });
    });
});
