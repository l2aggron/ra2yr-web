import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Anim } from '@/engine/renderable/entity/Anim';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { ShadowRenderable } from '@/engine/renderable/ShadowRenderable';
import { AnimProps } from '@/engine/AnimProps';
import { IsoCoords } from '@/engine/IsoCoords';

// MapSpriteTranslation projects through IsoCoords, which throws until an origin
// is set (GameLoader.ts:140 does it in the game; see TransientAnim.test.ts).
IsoCoords.init({ x: 0, y: 0 });

// Task yr-anim-shadow-key-halves-frames.
//
// `Anim.createMainObject` never passed `hasShadow` into `ShpRenderable.factory`
// (Anim.ts: `ShpRenderable.factory(shpFile, this.palette, this.camera, offset)`),
// so a standalone anim whose art declares `Shadow=yes` (e.g. [SCHPDEPL], the
// deploy anim of the Siege Chopper, rulesmd.ini:10934) never got the shadow
// half of its SHP drawn as a shadow at all - retail's second blit in
// AnimClass::Render (0x422CA0, gamemd.exe.c:31443-31462) has no counterpart
// here. `ShpRenderable`/`ShadowRenderable` already do the right thing once
// asked (frame = numImages/2 + currentFrame, no height offset); this file pins
// that Anim actually asks.
//
// Real `ShpBuilder.build()` needs a palette texture and dies headless in
// `CanvasUtils.canvasFromRgbaImageData` ("document is not defined" - confirmed
// against this repo's own ShpRenderable.factory before writing these tests, the
// same wall BuildingShadowDepth.test.ts documents). `ShpRenderable.factory` is
// therefore swapped for a fake that records what it was called with and builds
// stand-in meshes, but still delegates the shadow *frame number* to the real
// `ShadowRenderable.computeShadowFrameNo` so the frame math itself stays real.

const palette = { clone() { return this; }, remap() { } };
const theater = { getPalette: () => palette };

/** IniSection-shaped `art` stub: only the keys under test are ever non-default. */
function fakeArt(overrides: Record<string, any> = {}) {
    return {
        getBool: (key: string) => overrides[key] ?? false,
        getNumber: (key: string, fallback: number) => overrides[key] ?? fallback,
        getNumberArray: (_key: string) => [],
    };
}

function objectArt(shadowOverrides: Record<string, any> = {}) {
    return {
        paletteType: 'anim',
        customPaletteName: undefined,
        translucent: false,
        translucency: 0,
        flat: false,
        art: fakeArt(shadowOverrides),
        getDrawOffset: () => ({ x: 0, y: 0 }),
    };
}

/** A minimal SHP: `numImages` is all the shadow-half math reads. */
function makeShpFile(numImages: number) {
    return {
        numImages,
        width: 10,
        height: 10,
        getImage: (_frameNo: number) => ({
            x: 0, y: 0, width: 4, height: 4, imageData: new Uint8Array(16).fill(1),
        }),
    };
}

type FactoryCall = { hasShadow: boolean; shadowHeightTileAdjust: number };

/** A fake main object built by `ShpRenderable.factory` under this stub. */
interface FakeMainObject {
    create3DObject(): void;
    setFrame(frame: number): void;
    get3DObject(): THREE.Object3D | undefined;
    getShapeMesh(): THREE.Object3D | undefined;
    getShadowMesh(): (THREE.Object3D & { shadowFrame?: number }) | undefined;
}

/**
 * Replaces the static `ShpRenderable.factory` (the same class object `Anim.ts`
 * imports) for the duration of one test, and restores it afterwards.
 */
function installFakeShpRenderableFactory(): { calls: FactoryCall[]; restore: () => void } {
    const calls: FactoryCall[] = [];
    const original = ShpRenderable.factory;
    (ShpRenderable as any).factory = (
        shpFile: any, _palette: any, camera: any, offset: any,
        hasShadow: boolean = false, shadowHeightTileAdjust: number = 0,
    ): FakeMainObject => {
        calls.push({ hasShadow, shadowHeightTileAdjust });
        const shadowRenderable = hasShadow
            ? new ShadowRenderable(shpFile, camera, offset, shadowHeightTileAdjust)
            : undefined;
        let shapeMesh: THREE.Object3D | undefined;
        let shadowMesh: (THREE.Object3D & { shadowFrame?: number }) | undefined;
        let currentFrame = 0;
        return {
            setFlat() { },
            setExtraLight() { },
            setBatched() { },
            setBatchPalettes() { },
            setForceTransparent() { },
            setOpacity() { },
            setFrame(frame: number) {
                currentFrame = frame;
                if (shadowMesh && shadowRenderable) {
                    shadowMesh.shadowFrame = shadowRenderable.computeShadowFrameNo(frame);
                }
            },
            create3DObject() {
                shapeMesh = new THREE.Object3D();
                if (shadowRenderable) {
                    shadowMesh = new THREE.Object3D() as any;
                    shadowMesh!.shadowFrame = shadowRenderable.computeShadowFrameNo(currentFrame);
                }
            },
            get3DObject: () => shapeMesh,
            getShapeMesh: () => shapeMesh,
            getShadowMesh: () => shadowMesh,
        } as any;
    };
    return { calls, restore: () => { (ShpRenderable as any).factory = original; } };
}

function makeAnim(shpFile: any, shadowOverrides: Record<string, any> = {}): any {
    const imageFinder = { findByObjectArt: () => shpFile };
    return new Anim(
        'NAME', objectArt(shadowOverrides), { x: 0, y: 0 },
        imageFinder as any, theater, new THREE.Camera(),
        { value: false }, { value: 1 } as any, /* useSpriteBatching */ true,
    );
}

describe('AC-1 a Shadow=yes anim gets a shadow half built alongside its colour mesh', () => {
    test('createMainObject passes hasShadow=true to ShpRenderable.factory, and the built object has a shadow mesh', () => {
        const shpFile = makeShpFile(22); // schpdepl.shp shape: 11 colour + 11 shadow frames
        const { calls, restore } = installFakeShpRenderableFactory();
        try {
            const anim = makeAnim(shpFile, { Shadow: true });
            anim.create3DObject();

            expect(calls.length).toBe(1);
            expect(calls[0].hasShadow).toBe(true);
            expect(anim.mainObj.getShapeMesh()).toBeDefined();
            expect(anim.mainObj.getShadowMesh()).toBeDefined();
        } finally {
            restore();
        }
    });

    test('the real ShpRenderable.factory builds a shadowRenderable when hasShadow=true', () => {
        // No build() call here (see the header comment on the headless canvas wall),
        // so this hits the real factory, not the fake above - it pins the contract
        // the fake stands in for, in case the factory ever stops honouring arg 5.
        const renderable = ShpRenderable.factory(makeShpFile(22), palette, new THREE.Camera(), { x: 0, y: 0 }, true) as any;
        expect(renderable.shadowRenderable).toBeDefined();
    });
});

describe('AC-2 the shadow mesh tracks numImages/2 + the current colour frame', () => {
    test('a 22-frame shadowed SHP: colour frame 3 maps to shadow frame 14', () => {
        const shpFile = makeShpFile(22);
        const { restore } = installFakeShpRenderableFactory();
        try {
            const anim = makeAnim(shpFile, { Shadow: true });
            anim.create3DObject();

            anim.mainObj.setFrame(3);

            expect(anim.mainObj.getShadowMesh().shadowFrame).toBe(14);
        } finally {
            restore();
        }
    });

    test('a differently sized shadowed SHP moves the split point too', () => {
        const shpFile = makeShpFile(40); // 20 colour + 20 shadow frames
        const { restore } = installFakeShpRenderableFactory();
        try {
            const anim = makeAnim(shpFile, { Shadow: true });
            anim.create3DObject();

            anim.mainObj.setFrame(7);

            expect(anim.mainObj.getShadowMesh().shadowFrame).toBe(27);
        } finally {
            restore();
        }
    });

    test('an odd frame count floors the split instead of yielding a fractional frame', () => {
        // No stock Shadow=yes SHP is odd-sized (all 69 measured are even), but
        // ShadowRenderable must not hand ShpFile.getImage a non-integer index.
        const shadowRenderable = new ShadowRenderable(makeShpFile(23), new THREE.Camera(), { x: 0, y: 0 });
        expect(shadowRenderable.computeShadowFrameNo(3)).toBe(14);
    });
});

describe('AC-3 the shadow is built with no ground-height projection', () => {
    test('shadowHeightTileAdjust stays 0, the ShpRenderable.factory default', () => {
        const shpFile = makeShpFile(22);
        const { calls, restore } = installFakeShpRenderableFactory();
        try {
            const anim = makeAnim(shpFile, { Shadow: true });
            anim.create3DObject();

            // The height guard only means something once a shadow half is
            // actually requested; pin both together so a factory call that
            // silently drops `hasShadow` cannot pass this test by accident.
            expect(calls[0].hasShadow).toBe(true);
            expect(calls[0].shadowHeightTileAdjust).toBe(0);
        } finally {
            restore();
        }
    });
});

describe('AC-4 Shadow=yes with no End= halves the played frame count', () => {
    test('a 22-frame SHP (schpdepl.shp) plays 11 frames, end=10', () => {
        const props = new AnimProps(fakeArt({ Shadow: true }) as any, makeShpFile(22) as any);
        expect(props.frameCount).toBe(11);
        expect(props.end).toBe(10);
    });
});

describe('AC-5 an explicit End= is not halved', () => {
    test('[GACSPH_F]-shaped art: Shadow=yes, End=11 plays through frame 11 regardless of SHP size', () => {
        const props = new AnimProps(fakeArt({ Shadow: true, End: 11 }) as any, makeShpFile(40) as any);
        expect(props.end).toBe(11);
    });

    // Review round 2, minor 2: the sibling split in ShadowRenderable was floored in
    // round 1 and this one was not, so an odd-frame Shadow=yes SHP (no stock case -
    // all 69 measured are even - but reachable from a mod) fed a fractional
    // frameCount straight into Animation. Retail truncates: the SHP loader does
    // `cdq; sub eax,edx; sar eax,1` (gamemd.exe 0x426B50).
    test('an odd-frame Shadow=yes SHP truncates rather than going fractional', () => {
        const props = new AnimProps(fakeArt({ Shadow: true }) as any, makeShpFile(23) as any);
        expect(props.frameCount).toBe(11);
        expect(Number.isInteger(props.frameCount)).toBe(true);
        expect(props.end).toBe(10);
    });

    test('[NAMISL_F]-shaped art: Shadow=yes, End=15', () => {
        const props = new AnimProps(fakeArt({ Shadow: true, End: 15 }) as any, makeShpFile(60) as any);
        expect(props.end).toBe(15);
    });
});

describe('AC-6 Shadow=no (or undeclared) plays every frame as colour', () => {
    test('[GENDEATH]-shaped art: Shadow=no on a 60-frame SHP plays all 60 frames', () => {
        const props = new AnimProps(fakeArt({ Shadow: false }) as any, makeShpFile(60) as any);
        expect(props.frameCount).toBe(60);
        expect(props.end).toBe(59);
    });

    test('an art section that never declares Shadow behaves the same as Shadow=no', () => {
        const props = new AnimProps(fakeArt({}) as any, makeShpFile(60) as any);
        expect(props.frameCount).toBe(60);
        expect(props.end).toBe(59);
    });
});

describe('AC-7 Shadow=no (or undeclared) builds no shadow mesh at all', () => {
    test('Shadow=no explicit: hasShadow=false and no shadow mesh', () => {
        const shpFile = makeShpFile(60);
        const { calls, restore } = installFakeShpRenderableFactory();
        try {
            const anim = makeAnim(shpFile, { Shadow: false });
            anim.create3DObject();

            expect(calls[0].hasShadow).toBe(false);
            expect(anim.mainObj.getShapeMesh()).toBeDefined();
            expect(anim.mainObj.getShadowMesh()).toBeUndefined();
        } finally {
            restore();
        }
    });

    test('the real ShpRenderable.factory builds no shadowRenderable when hasShadow=false', () => {
        const renderable = ShpRenderable.factory(makeShpFile(60), palette, new THREE.Camera(), { x: 0, y: 0 }, false) as any;
        expect(renderable.shadowRenderable).toBeUndefined();
    });

    // Review round 2, minor 1: every assertion above rides the fake, whose own
    // setFrame calls computeShadowFrameNo directly - so production's forwarding
    // (ShpRenderable.setFrame -> shadowRenderable.setBaseFrame) could be deleted
    // and this file would stay green. Nothing else in the suite references
    // setBaseFrame. No canvas is needed to pin it.
    test('ShpRenderable.setFrame forwards the colour frame to its shadowRenderable', () => {
        const seen: number[] = [];
        const builder: any = {
            frame: -1,
            getFrame() { return this.frame; },
            setFrame(f: number) { this.frame = f; },
        };
        const shadow: any = {
            setBaseFrame: (f: number) => seen.push(f),
            setBatched() { }, setSize() { }, setFrameOffset() { },
        };
        const renderable = new ShpRenderable(builder, shadow);

        renderable.setFrame(3);
        expect(seen).toEqual([3]);

        // and it is the base frame, not the shadow frame: the numImages/2 offset
        // is ShadowRenderable's own job, pinned separately at the AC-2 test above.
    });

    test('Shadow key entirely absent from the art section: same as Shadow=no', () => {
        const shpFile = makeShpFile(40);
        const { calls, restore } = installFakeShpRenderableFactory();
        try {
            const anim = makeAnim(shpFile, {});
            anim.create3DObject();

            expect(calls[0].hasShadow).toBe(false);
            expect(anim.mainObj.getShadowMesh()).toBeUndefined();
        } finally {
            restore();
        }
    });
});
