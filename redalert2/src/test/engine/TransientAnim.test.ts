import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { MissingImageError } from '@/engine/ImageFinder';
import { TransientAnim } from '@/engine/renderable/entity/TransientAnim';
import { AnimationState } from '@/engine/Animation';
import { IsoCoords } from '@/engine/IsoCoords';

// MapSpriteTranslation projects through IsoCoords, which throws until an origin
// is set (GameLoader.ts:140 does it in the game).
IsoCoords.init({ x: 0, y: 0 });

// Task yr-dominator-animation-missing, AC-6.
//
// `Anim.createMainObject` catches ImageFinder.MissingImageError, warns and
// returns undefined -- leaving `this.animation` undefined, so `isAnimFinished()`
// compared `undefined === STOPPED` and was false forever and
// `TransientAnim.update` never reached its `remove()`. An imageless anim then
// sat in the renderable container for the rest of the match: invisible,
// permanent, and silent past the one warning. Measured on the live probe: with
// `createMainObject` forced to return undefined for PDFXCLD, the container's
// count for that anim stayed at 1 for the full 8 s window.

const MISSING = 'No image file found for artName="PDFXCLD" (file=pdfxcld.shp)';

const objectArt = () => ({
    paletteType: 'anim',
    customPaletteName: undefined,
    translucent: false,
    translucency: 0,
    flat: false,
    art: { getBool: () => false, getNumber: (_: string, fallback: number) => fallback, getNumberArray: () => [] },
    getDrawOffset: () => ({ x: 0, y: 0 }),
    imageName: 'PDFXCLD',
    useTheaterExtension: false,
});

const palette = { clone() { return this; }, remap() { } };
const theater = { getPalette: () => palette };

/** Build a TransientAnim over an ImageFinder that behaves as `find` says. */
function makeAnim(find: () => any) {
    const removed: any[] = [];
    const container = { remove: (anim: any) => removed.push(anim) };
    const anim = new TransientAnim(
        'PDFXCLD', objectArt(), { x: 0, y: 0 },
        { findByObjectArt: find } as any, theater, new THREE.Camera(),
        { value: false }, { value: 1 }, /* useSpriteBatching */ true,
        container, /* worldSound */ undefined,
    );
    return { anim, removed, container };
}

/** Capture what console.warn was handed while `body` ran. */
function withWarnings<T>(body: () => T): { result: T; warnings: string[] } {
    const warnings: string[] = [];
    const original = console.warn;
    console.warn = (...args: any[]) => { warnings.push(args.map(String).join(' ')); };
    try {
        return { result: body(), warnings };
    } finally {
        console.warn = original;
    }
}

describe('TransientAnim with no image', () => {
    test('an anim whose SHP is missing is finished, so the next update removes it from the container', () => {
        const { anim, removed } = makeAnim(() => { throw new MissingImageError(MISSING); });

        const { warnings } = withWarnings(() => anim.create3DObject());

        expect(anim.getShpFile()).toBeUndefined();
        expect(anim.isAnimFinished()).toBe(true);
        expect(removed).toEqual([]);
        anim.update(16);
        expect(removed).toEqual([anim]);
        // The warning has to name the animation: `MissingImageError`'s own
        // message carries the art name, but the file it came from does not say
        // which renderable asked, and the Dominator's two anims differ only there.
        expect(warnings.length).toBe(1);
        expect(warnings[0]).toContain('PDFXCLD');
        expect(warnings[0]).toContain(MISSING);
    });

    test('a non-MissingImageError still propagates', () => {
        const { anim } = makeAnim(() => { throw new TypeError('mix not mounted'); });
        expect(() => anim.create3DObject()).toThrow('mix not mounted');
    });

    test('finished is the failed lookup, not the constructor: a fresh anim is not finished', () => {
        // The control for the fix: "no image" must not become "every anim is
        // finished". Nothing has been looked up before `create3DObject`, so
        // nothing may be removed. The imaged path -- an anim that plays and only
        // then removes itself -- is asserted live by the dominator-strike
        // scenario (AC-5 and its transient-removal check); building real SHP
        // geometry here would need a GL texture atlas.
        const { anim, removed } = makeAnim(() => { throw new MissingImageError(MISSING); });
        expect(anim.isAnimFinished()).toBe(false);
        anim.update(16);
        expect(removed).toEqual([]);

        withWarnings(() => anim.create3DObject());
        expect(anim.isAnimFinished()).toBe(true);
    });
});

// A guard on the enum the fix reasons about: `undefined === STOPPED` was the bug.
test('AnimationState.STOPPED is not undefined', () => {
    expect(AnimationState.STOPPED).toBeDefined();
});
