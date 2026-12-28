import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { MagnetronWaveRegistry } from '@/engine/renderable/fx/MagnetronWave';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { LocomotorType } from '@/game/type/LocomotorType';
import { Coords } from '@/game/Coords';

function wave(registry: MagnetronWaveRegistry, key: number) {
    const near = new THREE.Vector3(400, 0, key - 400);
    const target = { obj: { isVehicle: () => true }, getWorldCoords: () => near };
    const firer = { isSpawned: true, attackTrait: { currentTarget: target } };
    const fx = registry.acquire(firer, target, new THREE.Vector3(), { value: 1 })!;
    fx.create3DObject();
    return { fx, near, mesh: fx.get3DObject()!.children[0] };
}

function unit(locomotor: LocomotorType, height: number, lifted = false) {
    return {
        rules: { locomotor, jumpjetHeight: 500 },
        magnetizedTrait: { isActive: () => lifted },
        tile: { rx: 1, ry: 2, z: 0 },
        position: { worldPosition: new THREE.Vector3(300, height, 700) },
    };
}

test('AC-1 Fly clears every wave only above the ground or deck', () => {
    const registry = new MagnetronWaveRegistry();
    const { mesh } = wave(registry, 150000);
    const deck = { getBridgeOnTile: () => ({ tileElevation: 4 }) };
    const plane = unit(LocomotorType.Aircraft, Coords.tileHeightToWorld(4));
    expect(registry.drawSlot(plane, deck)).toBeUndefined();
    plane.position.worldPosition.y++;
    expect(registry.drawSlot(plane, deck)!).toBeGreaterThan(mesh.renderOrder);
    expect(registry.drawSlot(plane, deck)!).toBeLessThan(999995);
});

test('AC-1 a grounded plane on a ramp stays in the ordinary bucket', () => {
    const registry = new MagnetronWaveRegistry();
    wave(registry, 999);
    const plane = unit(LocomotorType.Aircraft, Coords.tileHeightToWorld(0.5));
    plane.position.worldPosition.set(384, plane.position.worldPosition.y, 640);
    expect(registry.drawSlot({ ...plane, tile: { ...plane.tile, rampType: 1 } })).toBeUndefined();
});

test('AC-2 a moving victim still ties its wave when units update first', () => {
    const registry = new MagnetronWaveRegistry();
    const { near } = wave(registry, 999);
    near.z++;
    expect(registry.drawSlot(unit(LocomotorType.Jumpjet, 100))).toBeUndefined();
});

for (const lifted of [false, true]) {
    const type = lifted ? LocomotorType.Vehicle : LocomotorType.Jumpjet;
    test('AC-2 interleaves a climbing ' + LocomotorType[type] + ' between moving waves', () => {
        const registry = new MagnetronWaveRegistry();
        const early = wave(registry, 999);
        const late = wave(registry, 1001);
        const body = unit(type, 499, lifted);
        const order = registry.drawSlot(body)!;
        expect(early.fx.get3DObject()!.renderOrder).toBe(0);
        expect(early.mesh.renderOrder).toBe(6 + 999 / 4);
        expect(order - 0.125).toBeGreaterThan(early.mesh.renderOrder);
        expect(order).toBeLessThan(late.mesh.renderOrder);
        early.near.z++;
        early.fx.update(0);
        expect(early.mesh.renderOrder).toBe(order);
        expect(registry.drawSlot(body)).toBeUndefined();
    });

    test('AC-3 ' + LocomotorType[type] + ' reaches Top at Height', () => {
        const registry = new MagnetronWaveRegistry();
        const { mesh } = wave(registry, 2000);
        expect(registry.drawSlot(unit(type, 500, lifted))!).toBeGreaterThan(mesh.renderOrder);
    });
}

test('AC-4/5/6 a faded sprite keeps its shadow slot and returns to the current bridge bucket', () => {
    const registry = new MagnetronWaveRegistry();
    const body = unit(LocomotorType.Jumpjet, 500);
    const mesh = new THREE.Mesh();
    const shadow = new THREE.Mesh();
    shadow.renderOrder = 0.75;
    const builder = {
        build: () => mesh,
        setForceTransparent: (force: boolean) => mesh.material.transparent = force || mesh.material.opacity < 1,
        setOpacity: (value: number) => mesh.material.opacity = value,
    };
    const sprite = new ShpRenderable(builder as any, {
        create3DObject() {}, get3DObject: () => shadow,
    } as any);
    sprite.create3DObject();
    mesh.renderOrder = 3;
    const update = (changed = false) => registry.updateBodyOrder(body, undefined, [], sprite, 2, changed);
    update();
    expect(mesh.renderOrder).toBe(3);
    expect(mesh.material.transparent).toBe(false);
    const { fx, mesh: band } = wave(registry, 2000);
    update();
    sprite.setOpacity(0.5);
    mesh.renderOrder = 2;
    update(true);
    expect(mesh.renderOrder).toBeGreaterThan(band.renderOrder);
    expect(shadow.renderOrder).toBe(0.75);
    fx.dispose();
    update();
    expect(mesh.renderOrder).toBe(2);
    expect(mesh.material).toMatchObject({ opacity: 0.5, transparent: true });
});
