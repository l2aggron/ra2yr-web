import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

// three.meshline is a UMD bundle that takes THREE from `window` or the global scope.
(globalThis as any).THREE ??= THREE;
(globalThis as any).window ??= globalThis;
const { RadBeamFx } = await import('@/engine/renderable/fx/RadBeamFx');

/** The numbers of the beam's position attribute, at its start and after it has swelled. */
function positions(target: THREE.Vector3): number[] {
    const camera = new THREE.OrthographicCamera(-10, 10, 10, -10);
    const fx = new RadBeamFx(camera, new THREE.Vector3(5, 6, 7), target, new THREE.Color(0, 1, 0), 1, 1);
    fx.create3DObject();
    const read = () => Array.from(fx.get3DObject()!.geometry.getAttribute('position').array);
    const first = read();
    fx.update(1000);
    fx.update(1500);
    return [...first, ...read()];
}

describe('RadBeamFx', () => {
    // A Desolator that fires at its own cell draws a beam from a point to the same point.
    for (const [name, target] of [
        ['of no length', new THREE.Vector3(5, 6, 7)],
        ['shorter than one step', new THREE.Vector3(6, 6, 7)],
        ['of three cells', new THREE.Vector3(773, 6, 7)],
    ] as const) {
        test(`a beam ${name} has at least two points and no NaN`, () => {
            const values = positions(target);
            expect(values.length).toBeGreaterThanOrEqual(24);
            expect(values.every(Number.isFinite)).toBe(true);
        });
    }
});
