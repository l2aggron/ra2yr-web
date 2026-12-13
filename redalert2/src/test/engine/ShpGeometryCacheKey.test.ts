import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Palette } from '@/data/Palette';
import { Coords } from '@/game/Coords';
import { ShpBuilder } from '@/engine/renderable/builder/ShpBuilder';

// Task yr-shp-geometry-key-ignores-align-scale.
//
// getGeometryCacheKey folds in frameNo/frameOffset/shpSize/offset/flat/depth/
// depthOffset, but getSpriteGeometryOptions also bakes the resolved align
// (explicit via setAlign, or defaulted from uiAnchorCompensation) and the
// constructor's scale into the geometry it hands to SpriteUtils. Two builders
// that disagree only on one of those two currently collide on one cache key
// and silently share the wrong geometry.

const makeShp = () => ({
    numImages: 4,
    width: 6,
    height: 6,
    getImage(frameNo: number) {
        return {
            x: frameNo,
            y: 0,
            width: 4,
            height: 4,
            imageData: new Uint8Array(16).fill(frameNo + 1),
        };
    },
});

/** A builder over `shpFile` at `scale`, with its atlas prepared. */
const makeBuilder = (
    shpFile: any,
    scale: number,
    camera: THREE.Camera = new THREE.OrthographicCamera(-1, 1, 1, -1),
) => {
    const builder: any = new ShpBuilder(
        shpFile,
        new Palette(new Array(768).fill(0)),
        camera,
        scale,
    );
    builder.setSize(shpFile);
    builder.setOffset({ x: 0, y: 0 });
    builder.initTexture();
    return builder;
};

describe('ShpBuilder geometry cache key includes the resolved align and the scale', () => {
    test('AC-1 builders that resolve different explicit aligns get different cache keys', () => {
        const shpFile = makeShp();
        const a = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE);
        a.setAlign(1, -1);
        const b = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE);
        b.setAlign(0, 0);

        expect(a.getSpriteGeometryOptions(0).align).not.toEqual(b.getSpriteGeometryOptions(0).align);
        expect(a.getGeometryCacheKey(0)).not.toBe(b.getGeometryCacheKey(0));
    });

    test('AC-2 builders that differ only in scale get different cache keys', () => {
        const shpFile = makeShp();
        const a = makeBuilder(shpFile, 1);
        const b = makeBuilder(shpFile, 2);

        expect(a.getSpriteGeometryOptions(0).scale).not.toBe(b.getSpriteGeometryOptions(0).scale);
        expect(a.getGeometryCacheKey(0)).not.toBe(b.getGeometryCacheKey(0));
    });

    test('AC-3 neither builder called setAlign, but differing uiAnchorCompensation resolves different default aligns, and different cache keys', () => {
        const shpFile = makeShp();
        const a = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE);
        const b = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE);
        b.setUiAnchorCompensation(true);

        expect(a.getSpriteGeometryOptions(0).align).not.toEqual(b.getSpriteGeometryOptions(0).align);
        expect(a.getGeometryCacheKey(0)).not.toBe(b.getGeometryCacheKey(0));
    });

    test('AC-4 builders that resolve equal aligns and equal scales, and agree otherwise, share one cache key', () => {
        const shpFile = makeShp();
        const a = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE);
        // Explicit, but equal to a fresh builder's own default align.
        a.setAlign(1, -1);
        const b = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE);

        expect(a.getSpriteGeometryOptions(0).align).toEqual(b.getSpriteGeometryOptions(0).align);
        expect(a.getGeometryCacheKey(0)).toBe(b.getGeometryCacheKey(0));
    });
});

// Task yr-shp-geometry-key-ignores-camera.
//
// createSpriteGeometry bakes camera.rotation.x and camera.rotation.y into the
// vertices (cosY scale, flat scale, depth slope, the final rotation). The key
// must therefore fold in those two angles, and only those: two distinct camera
// objects with equal angles keep sharing geometry.

/** A camera shaped like WorldScene.createCamera's, at the given rotation. */
const makeIsoCamera = (alpha: number, beta: number) => {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = beta;
    camera.rotation.x = -alpha;
    return camera;
};

const isoAlpha = Coords.ISO_CAMERA_ALPHA;
const isoBeta = Coords.ISO_CAMERA_BETA;

describe('ShpBuilder geometry cache key includes the camera rotation', () => {
    test('AC-5 builders whose cameras differ only in rotation.x get different cache keys', () => {
        const shpFile = makeShp();
        const a = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, makeIsoCamera(isoAlpha, isoBeta));
        const b = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, makeIsoCamera(Math.PI / 4, isoBeta));

        expect(a.camera.rotation.y).toBe(b.camera.rotation.y);
        expect(a.camera.rotation.x).not.toBe(b.camera.rotation.x);
        expect(a.getGeometryCacheKey(0)).not.toBe(b.getGeometryCacheKey(0));
    });

    test('AC-6 builders whose cameras differ only in rotation.y get different cache keys', () => {
        const shpFile = makeShp();
        const a = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, makeIsoCamera(isoAlpha, isoBeta));
        const b = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, makeIsoCamera(isoAlpha, Math.PI / 3));

        expect(a.camera.rotation.x).toBe(b.camera.rotation.x);
        expect(a.camera.rotation.y).not.toBe(b.camera.rotation.y);
        expect(a.getGeometryCacheKey(0)).not.toBe(b.getGeometryCacheKey(0));
    });

    test('AC-7 distinct camera objects with equal rotation.x and rotation.y share one cache key', () => {
        const shpFile = makeShp();
        const camA = makeIsoCamera(isoAlpha, isoBeta);
        const camB = makeIsoCamera(isoAlpha, isoBeta);
        const a = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, camA);
        const b = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, camB);

        expect(camA).not.toBe(camB);
        expect(a.getGeometryCacheKey(0)).toBe(b.getGeometryCacheKey(0));
    });

    test('AC-8 setFrame on builders with different camera rotation gives each its own geometry with different vertices', () => {
        const shpFile = makeShp(); // fresh object, so ShpBuilder.geometryCache holds no entry for it
        const a = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, makeIsoCamera(isoAlpha, isoBeta));
        const b = makeBuilder(shpFile, Coords.ISO_WORLD_SCALE, makeIsoCamera(Math.PI / 4, Math.PI / 3));
        // Stand-in for the mesh build() would create (a real Mesh needs a GL-free
        // palette material and is not needed here): setFrame only reads/writes
        // `mesh.geometry`. Assigned after construction, whose setFrame(0) ran meshless.
        a.mesh = { geometry: undefined };
        b.mesh = { geometry: undefined };

        a.setFrame(1);
        b.setFrame(1);

        const geomA: THREE.BufferGeometry = a.mesh.geometry;
        const geomB: THREE.BufferGeometry = b.mesh.geometry;
        expect(geomA).toBeDefined();
        expect(geomB).toBeDefined();
        expect(geomA).not.toBe(geomB);
        const posA = Array.from(geomA.getAttribute('position').array as Float32Array);
        const posB = Array.from(geomB.getAttribute('position').array as Float32Array);
        expect(posA).not.toEqual(posB);
    });
});
