import { describe, expect, test } from 'bun:test';
import { PowerTrait } from '@/game/player/trait/PowerTrait';

// Task yr-disc-drain-power-anim. Retail HouseClass::UpdatePower @0x508C30 sets
// IsBeingDrained (+0x577B) only for a building that is being drained AND whose
// GetPowerOutput @0x44E7B0 is above 0 on that recount. A drained plant that
// produces nothing (switched off, or no hit points) leaves the house flag down.

const world: any = { traits: { filter: () => [] }, events: { dispatch: () => {} } };

function plant(power: number, options: { on?: boolean; hp?: number } = {}) {
    const state = { on: options.on ?? true };
    const object: any = {
        rules: { power },
        healthTrait: { getHitPoints: () => options.hp ?? 100, getMaxHitPoints: () => 100 },
        poweredTrait: { isTurnedOn: () => state.on },
    };
    return { object, state };
}

describe('the house drain flag follows the drained building\'s output', () => {
    test('a drained producer with output raises the flag and masks the output', () => {
        const trait = new PowerTrait({});
        const { object } = plant(200);
        trait.updateFrom(object, 'add', world);
        trait.setDrained(object, true, world);
        expect(trait.isDrained()).toBe(true);
        expect(trait.debugGetState().power).toBe(0);
    });

    test('a drained plant that is switched off does not raise it', () => {
        const trait = new PowerTrait({});
        const { object } = plant(200, { on: false });
        trait.updateFrom(object, 'add', world);
        trait.setDrained(object, true, world);
        expect(trait.isDrained()).toBe(false);
    });

    test('the flag comes up when the drained plant is switched back on, and drops when it goes off', () => {
        const trait = new PowerTrait({});
        const { object, state } = plant(200, { on: false });
        const other = plant(100).object;
        trait.updateFrom(object, 'add', world);
        trait.updateFrom(other, 'add', world);
        trait.setDrained(object, true, world);
        state.on = true;
        trait.updateFrom(object, 'update', world);
        expect(trait.isDrained()).toBe(true);
        expect(trait.debugGetState().power).toBe(0);
        state.on = false;
        trait.updateFrom(object, 'update', world);
        expect(trait.isDrained()).toBe(false);
        expect(trait.debugGetState().power).toBe(100);
    });

    test('a drained plant with no hit points does not raise it', () => {
        const trait = new PowerTrait({});
        const { object } = plant(200, { hp: 0 });
        trait.updateFrom(object, 'add', world);
        trait.setDrained(object, true, world);
        expect(trait.isDrained()).toBe(false);
        expect(trait.isLowPower()).toBe(false);
    });
});
