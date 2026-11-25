import { describe, expect, mock, test } from 'bun:test';

const created: { delay: number; anim: any }[] = [];
mock.module('@/engine/renderable/fx/TrailerSmokeFx', () => ({
    TrailerSmokeFx: class {
        constructor(_pos: any, delay: number, anim: any) {
            created.push({ delay, anim });
        }
        finishAndRemove() {}
    },
}));
const { TrailerSmokePlugin } = await import('@/engine/renderable/entity/plugin/TrailerSmokePlugin');

// Task yr-cruise-missile-launch-cosmetics. V3TRAIL runs only after the hand-over
// (RocketLocomotionClass::IsInFlight @0x661F90) and restarts every 3 frames.
function setup(inFlight: boolean) {
    created.length = 0;
    const pos = { equals: () => false, clone: () => pos };
    const missile: any = {
        rules: { missileSpawn: true },
        art: { spawnDelay: 2 },
        position: { worldPosition: pos },
        isAircraft: () => true,
        isProjectile: () => false,
        isDebris: () => false,
        missileSpawnTrait: { flying: inFlight, isInFlight() { return this.flying; } },
    };
    const art = { getAnimation: (name: string) => ({ name, paletteType: 0 }) };
    const plugin = new TrailerSmokePlugin(missile, art, { getPalette: () => ({}) }, { findByObjectArt: () => ({}) }, { value: 6 });
    plugin.onCreate({ addEffect: () => {} });
    return { missile, plugin };
}

describe('TrailerSmokePlugin on a spawned missile', () => {
    test('AC-2: no V3TRAIL while the missile is not in flight, even though its position changed', () => {
        const { plugin } = setup(false);
        plugin.update(0);
        plugin.update(1);
        expect(created.length).toBe(0);
    });

    test('AC-3: one V3TRAIL with delay 3 on the first update after the hand-over', () => {
        const { missile, plugin } = setup(false);
        plugin.update(0);
        missile.missileSpawnTrait.flying = true;
        plugin.update(1);
        plugin.update(2);
        expect(created.length).toBe(1);
        expect(created[0].delay).toBe(3);
        expect(created[0].anim.name).toBe('V3TRAIL');
    });
});
