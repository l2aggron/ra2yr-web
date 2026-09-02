import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';

const { computeShadowMapSize } = await import('@/engine/renderable/WorldScene');
const { ShadowQuality } = await import('@/engine/renderable/entity/unit/ShadowQuality');
const { MapSurface } = await import('@/engine/renderable/entity/map/MapSurface');

// Task yr-vehicle-shadows-desktop.
//
// AC-1: the shadow map used to be min(1024 * multiplier, coarsePointer ? 1024 :
// 8192), so any non-touch device asked for an 8192-square depth target -- the
// size the code's own comment called unshippable.
//
// The receiver bug: the merged ground quad carried only a position attribute,
// which makes three's <shadowmap_vertex> normalize the zero vector and poison
// vDirectionalShadowCoord with NaN. Vehicles are the only casters, so the whole
// dynamic-shadow feature went dark.

describe('computeShadowMapSize (AC-1)', () => {
    test('a desktop pointer never asks for more than the desktop budget', () => {
        for (const quality of [ShadowQuality.Low, ShadowQuality.Medium, ShadowQuality.High]) {
            const size = computeShadowMapSize(quality, { coarsePointer: false, maxTextureSize: 16384 });
            expect(size).toBeLessThanOrEqual(4096);
        }
        expect(computeShadowMapSize(ShadowQuality.High, { coarsePointer: false, maxTextureSize: 16384 })).toBe(4096);
    });

    test('quality still ranks below the budget', () => {
        const opts = { coarsePointer: false, maxTextureSize: 16384 };
        expect(computeShadowMapSize(ShadowQuality.Low, opts)).toBe(2048);
        expect(computeShadowMapSize(ShadowQuality.Medium, opts)).toBe(4096);
    });

    test('a coarse pointer keeps the 1024 clamp at every quality', () => {
        for (const quality of [ShadowQuality.Low, ShadowQuality.Medium, ShadowQuality.High]) {
            expect(computeShadowMapSize(quality, { coarsePointer: true, maxTextureSize: 16384 })).toBe(1024);
        }
    });

    test('the driver limit wins when it is lower than the budget', () => {
        expect(computeShadowMapSize(ShadowQuality.High, { coarsePointer: false, maxTextureSize: 2048 })).toBe(2048);
        expect(computeShadowMapSize(ShadowQuality.Medium, { coarsePointer: true, maxTextureSize: 512 })).toBe(512);
    });

    test('Off has no map size', () => {
        expect(() => computeShadowMapSize(ShadowQuality.Off, { coarsePointer: false, maxTextureSize: 16384 }))
            .toThrow('Unsupported shadow quality');
    });
});

describe('MapSurface shadow receiver (AC-2)', () => {
    test('the merged ground quad carries normals, so the shadow coord is finite', () => {
        const tiles = [
            { rx: 1, ry: 1, z: 0, rampType: 0 },
            { rx: 2, ry: 1, z: 0, rampType: 0 },
        ];
        const surface = new MapSurface({ tiles: { forEach: (fn: any) => tiles.forEach(fn) } } as any, {} as any);
        surface.create3DObject();
        const mesh = surface.get3DObject() as THREE.Mesh;
        const normals = mesh.geometry.getAttribute('normal');
        expect(normals).toBeDefined();
        expect(normals.count).toBe(mesh.geometry.getAttribute('position').count);
        // Every normal is finite and unit length; a zero-length one is what made
        // normalize() return NaN in the vertex shader.
        for (let i = 0; i < normals.count; i++) {
            const n = new THREE.Vector3().fromBufferAttribute(normals, i);
            expect(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z)).toBe(true);
            expect(n.length()).toBeGreaterThan(0.9);
        }
    });
});
