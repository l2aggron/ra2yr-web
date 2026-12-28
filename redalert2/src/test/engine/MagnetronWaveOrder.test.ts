import { expect, test } from 'bun:test';
import * as THREE from 'three';
import { RenderableManager } from '@/engine/RenderableManager';
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;
const { DamageSmokeFx } = await import('@/engine/renderable/fx/DamageSmokeFx');
import { MAGNETIC_WAVE_Z_BIAS } from '@/engine/renderable/fx/MagneticWaveFx';
import { MagnetronWaveRegistry, magnetronWaves } from '@/engine/renderable/fx/MagnetronWave';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { LocomotorType } from '@/game/type/LocomotorType';
import { Coords } from '@/game/Coords';

function wave(registry: MagnetronWaveRegistry, key: number) {
    const near = new THREE.Vector3(400, 1000, key - 400);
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
        expect(early.mesh.renderOrder).toBe(6);
        expect(order - 0.125).toBeGreaterThan(early.mesh.renderOrder);
        expect(order).toBeLessThan(late.mesh.renderOrder);
        early.near.z++;
        early.fx.update(0);
        expect(early.mesh.renderOrder).toBe(6);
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

test('AC-8 disposing the match renderable manager releases its live band', () => {
    const event = { unsubscribe() {} };
    const manager = new RenderableManager({ onObjectSpawned: event, onObjectRemoved: event } as any,
        { add() {}, remove() {}, onCameraUpdate: event } as any, {} as any, {} as any);
    const { fx } = wave(magnetronWaves, 999);
    try {
        manager.addEffect(fx);
        manager.dispose();
        expect((magnetronWaves as any).live.size).toBe(0);
    } finally {
        fx.dispose();
    }
});

test('AC-9 moving within a gap keeps the batch order and crossing bands swap ranks', () => {
    const registry = new MagnetronWaveRegistry();
    const a = wave(registry, 900);
    const b = wave(registry, 1200);
    const body = unit(LocomotorType.Jumpjet, 100);
    const order = registry.drawSlot(body);
    body.position.worldPosition.x += 50;
    expect(registry.drawSlot(body)).toBe(order);
    expect(order).toBe(6.5);
    a.near.z += 400;
    a.fx.update(0);
    b.fx.update(0);
    expect(a.fx.get3DObject()!.children.map(mesh => mesh.renderOrder)).toEqual([7, 7]);
    expect(b.mesh.renderOrder).toBe(6);
    expect(registry.drawSlot(body)).toBeUndefined();
    body.position.worldPosition.y = 500;
    expect(registry.drawSlot(body)).toBe(7.5);
});

test('AC-10 only a preceding wave above the body can change its material and order', () => {
    const registry = new MagnetronWaveRegistry();
    const a = wave(registry, 900);
    const b = wave(registry, 1200);
    const body = unit(LocomotorType.Jumpjet, 100);
    const mesh = new THREE.Mesh();
    const builder = { build: () => mesh, setForceTransparent: (v: boolean) => mesh.material.transparent = v };
    a.near.y = 100 - MAGNETIC_WAVE_Z_BIAS;
    registry.updateBodyOrder(body, undefined, [builder]);
    expect(mesh.material.transparent).toBe(false);
    expect(mesh.renderOrder).toBe(0);
    b.near.y = 0;
    body.position.worldPosition.y = 500;
    expect(registry.drawSlot(body)).toBeUndefined();
    b.near.y = 600;
    expect(registry.drawSlot(body)).toBe(7.5);
});

test('AC-1/3 fractional heights round to whole leptons at ground and cruise', () => {
    const registry = new MagnetronWaveRegistry();
    wave(registry, 2000);
    expect(registry.drawSlot(unit(LocomotorType.Aircraft, 0.4))).toBeUndefined();
    expect(registry.drawSlot(unit(LocomotorType.Jumpjet, 499.6))).toBe(6.5);
});

test('AC-11 damage smoke follows the hull in the same frame in either update order', () => {
    const body = unit(LocomotorType.Jumpjet, 100);
    const hull = new THREE.Mesh();
    const shp = { numImages: 4, height: 10, width: 10 };
    const art = { getBool: () => false, getNumber: (_: string, value: number) => value, getNumberArray: () => [] };
    Object.assign(body.rules, { damageSmokeOffset: new THREE.Vector3() });
    // Avoid canvas conversion in Bun, but build the actual particle group.
    const cache = DamageSmokeFx['textureCache'];
    cache.set(shp, new THREE.Texture());
    const smoke = new DamageSmokeFx(body, { art }, shp, {}, { value: 1 });
    const builder = { build: () => hull, setForceTransparent() {} };
    const update = () => magnetronWaves.updateBodyOrder(body, undefined, [builder]);
    const { fx } = wave(magnetronWaves, 900);
    try {
        smoke.create3DObject();
        const mesh = smoke.get3DObject()!;
        smoke.update(1);
        update();
        expect(mesh.renderOrder).toBeGreaterThan(hull.renderOrder);
        expect(mesh.renderOrder).toBeLessThan(7);
        fx.dispose();
        update();
        smoke.update(2);
        expect(mesh.renderOrder).toBe(0);
    } finally {
        fx.dispose();
        smoke.dispose();
        cache.get(shp)?.dispose();
        cache.delete(shp);
    }
});
