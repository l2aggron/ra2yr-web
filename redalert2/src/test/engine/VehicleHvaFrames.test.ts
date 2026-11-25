import { describe, expect, mock, test } from 'bun:test';
import * as THREE from 'three';

mock.module('@/engine/gfx/TextureUtils', () => ({
    TextureUtils: { textureFromPalette: () => new THREE.Texture() },
}));

const { driveHvaBuilders } = await import('@/engine/renderable/entity/Vehicle');
const { GattlingTrait } = await import('@/game/gameobject/trait/GattlingTrait');

// Task yr-gattling-barrel-hva-ungated. Retail UnitClass::DrawAsVXL 0x73B4A0
// draws a gattling's turret at TechnoClass+0x148 mod frames and its barrel at
// frame 0 (gamemd.exe.c:681127-681137, :681371, :681403); the body is not
// driven by the counter. A non-gattling unit keeps the wall-clock playback.

const rotors = new Set<string>();

function spy() {
    const calls: Array<{ kind: 'clock' | 'frame'; value: number; exclude?: Set<string> }> = [];
    return {
        calls,
        updateHvaAnimation: (t: number, exclude?: Set<string>) => calls.push({ kind: 'clock', value: t, exclude }),
        applyHvaFrame: (f: number, exclude?: Set<string>) => calls.push({ kind: 'frame', value: f, exclude }),
    };
}

function makeVehicle(withGattling: boolean, counter: number) {
    const trait: any = new GattlingTrait();
    (trait as any).barrelCounter = counter;
    const body = spy(), turret = spy(), barrel = spy(), other = spy();
    const vehicle: any = {
        gameObject: { traits: { find: (T: any) => (withGattling && T === GattlingTrait ? trait : undefined) } },
        bodyVxlBuilder: body,
        turretVxlBuilders: [turret],
        barrelVxlBuilders: [barrel],
        vxlBuilders: [body, turret, barrel, other],
        rotorSectionNames: rotors,
    };
    return { vehicle, body, turret, barrel, other };
}

describe('Vehicle HVA frame source', () => {
    test('AC-6: gattling turret builders get the barrel counter as their frame', () => {
        const { vehicle, turret } = makeVehicle(true, 37);
        driveHvaBuilders(vehicle, 99999);
        expect(turret.calls).toEqual([{ kind: 'frame', value: 37, exclude: rotors }]);
    });
    test('AC-7: gattling barrel builders get frame 0', () => {
        const { vehicle, barrel } = makeVehicle(true, 37);
        driveHvaBuilders(vehicle, 99999);
        expect(barrel.calls).toEqual([{ kind: 'frame', value: 0, exclude: rotors }]);
    });
    test('AC-8: gattling body and other builders keep the wall clock', () => {
        const { vehicle, body, other } = makeVehicle(true, 37);
        driveHvaBuilders(vehicle, 99999);
        expect(body.calls).toEqual([{ kind: 'clock', value: 99999, exclude: rotors }]);
        expect(other.calls).toEqual([{ kind: 'clock', value: 99999, exclude: rotors }]);
    });
    test('AC-9: a vehicle without a GattlingTrait keeps the wall clock on every builder', () => {
        const { vehicle, body, turret, barrel, other } = makeVehicle(false, 37);
        driveHvaBuilders(vehicle, 99999);
        for (const b of [body, turret, barrel, other]) {
            expect(b.calls).toEqual([{ kind: 'clock', value: 99999, exclude: rotors }]);
        }
    });
});
