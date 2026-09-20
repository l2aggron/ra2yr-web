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
const makeBuilder = (shpFile: any, scale: number) => {
    const builder: any = new ShpBuilder(
        shpFile,
        new Palette(new Array(768).fill(0)),
        new THREE.OrthographicCamera(-1, 1, 1, -1),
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
