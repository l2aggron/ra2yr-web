import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { IsoCoords } from '@/engine/IsoCoords';

// Task yr-high-bridge-baked-shadow (yr-port 5.5ae, bridge part).
//
// Retail draws the shadow half of every overlay's SHP, high bridges included:
// `0x6D6D10` walks the visible overlay cells twice, colour first through
// `0x47F6A0`, then shadow through `0x47F510` (`gamemd.exe.c:101751-101844`),
// which blits frame `OverlayData + numFrames / 2` at the colour sprite's own
// screen point with ZRead (flags 0x4601), and on a high-bridge cell with
// `OverlayData` 9..17 moves it by (-15, +7) screen px. `Overlay.ts` forced
// `hasShadow` false for both kinds of bridge, so a high span cast nothing.
//
// These tests build the REAL Overlay -> ShpRenderable -> ShadowRenderable ->
// ShpBuilder chain, batched as the game builds it (RenderableFactory passes
// `useSpriteBatching` true), so the shared `ShpBuilder.materialCache` is in
// play. Only the palette canvas is faked: `textureFromPalBitmap` needs a DOM.

const { TextureUtils } = await import('@/engine/gfx/TextureUtils');
(TextureUtils as any).textureFromPalBitmap = () => new THREE.Texture();

const { Overlay, highBridgeShadowShift, OVERLAY_LAYER_RENDER_ORDER, HIGH_BRIDGE_SHADOW_NAME } =
    await import('@/engine/renderable/entity/Overlay');
const { WorldScene } = await import('@/engine/renderable/WorldScene');
const { Palette } = await import('@/data/Palette');
const { Coords } = await import('@/game/Coords');
const { PaletteBasicMaterial } = await import('@/engine/gfx/material/PaletteBasicMaterial');
const { HIGH_BRIDGE_RENDER_ORDER, computeBridgeRenderOrder } =
    await import('@/engine/renderable/entity/unit/bridgeRenderOrder');
const { ZoneType } = await import('@/game/gameobject/unit/ZoneType');
const { WebGLRenderList } = await import('three/src/renderers/webgl/WebGLRenderLists.js' as any);

IsoCoords.init({ x: 0, y: 0 });

const camera = WorldScene.createCamera({ width: 1024, height: 768 });
camera.updateMatrixWorld(true);
const deckPalette = new Palette(new Array(768).fill(0).map((_, i) => i % 256));

/** Frame rectangles copied from the stock `bridge.tem` (36 frames, 180x180):
 *  colour 148x91 at 16,40; shadow 150x74 at 30,61 for v 0..8 and 30,76 for 9..17. */
const NUM_IMAGES = 36;
function makeBridgeShp() {
    const half = NUM_IMAGES / 2;
    const images = Array.from({ length: NUM_IMAGES }, (_, i) => {
        const shadow = i >= half;
        const v = shadow ? i - half : i;
        const rect = shadow
            ? { x: 30, y: v >= 9 ? 76 : 61, width: 150, height: 74 }
            : { x: 16, y: 40, width: 148, height: 91 };
        return { ...rect, imageData: new Uint8Array(rect.width * rect.height).fill(shadow ? 1 : 7) };
    });
    return { numImages: NUM_IMAGES, width: 180, height: 180, filename: 'bridge.tem', getImage: (i: number) => images[i] };
}

function makeBridgeOverlay(kind: 'high' | 'low', value: number, { xBridge = false, artShadow = true } = {}) {
    const shp = makeBridgeShp();
    const gameObject = {
        id: 'ov-' + kind + '-' + value,
        name: kind === 'high' ? 'BRIDGE1' : 'LOBRDG01',
        rules: { wall: false, isRubble: false, name: 'BRIDGE1' },
        art: {},
        tile: { rx: 5, ry: 7, z: 2 },
        overlayId: kind === 'high' ? (xBridge ? 24 : 25) : 74,
        value,
        isHighBridge: () => kind === 'high',
        isLowBridge: () => kind === 'low',
        isBridge: () => true,
        isXBridge: () => xBridge,
        isTiberium: () => false,
        isBridgePlaceholder: () => false,
        getFoundation: () => (xBridge ? { width: 1, height: 3 } : { width: 3, height: 1 }),
        getUiName: () => 'Bridge',
    };
    const objectArt = { lightingType: 0, hasShadow: artShadow, flat: false, getDrawOffset: () => new THREE.Vector3() };
    gameObject.art = objectArt;
    const renderable = new Overlay(
        gameObject as any,
        { audioVisual: { conditionYellow: 0.5, bridgeExplosions: [] }, getOverlay: () => ({ name: 'LOBRDG01' }), getOverlayName: () => 'LOBRDG01' } as any,
        { getObject: () => objectArt } as any,
        { findByObjectArt: () => shp } as any,
        deckPalette as any,
        camera as any,
        { compute: () => new THREE.Vector3(1, 1, 1) } as any,
        { value: false } as any,
        new Map() as any,
        // Not the map layer: bridges are never batched into it (MapRenderable.ts:83-84).
        { shouldBeBatched: () => false, addObject: () => {}, removeObject: () => {}, hasObject: () => false, setObjectFrame: () => {}, getObjectFrameCount: () => 1 } as any,
        true,
    );
    renderable.create3DObject();
    renderable.setPosition(Coords.tile3dToWorld(5, 7, 2 + (kind === 'high' ? 4 : 0)));
    renderable.update(0);
    const root = renderable.get3DObject()!;
    root.updateMatrixWorld(true);
    const main = (renderable as any).mainRenderable;
    return {
        renderable, shp, root,
        deck: main.getShapeMesh() as THREE.Mesh,
        shadow: main.getShadowMesh() as THREE.Mesh | undefined,
        main,
    };
}

/** SHP pixels per camera-plane world unit: SpriteUtils scales a pixel by
 *  cos(beta) * ISO_WORLD_SCALE, flat or upright (flatScale * sin(alpha) = cosY). */
const pxPerWorld = 1 / (Math.cos(camera.rotation.y) * Coords.ISO_WORLD_SCALE);

/** The screen point of the SHP canvas origin a mesh is drawn from: the top-left
 *  of its projected box minus its frame's own x, y (screen px, y down). */
function shpAnchor(mesh: THREE.Mesh, frame: { x: number; y: number }) {
    mesh.geometry.computeBoundingBox();
    const position = mesh.geometry.getAttribute('position');
    let minX = Infinity;
    let maxY = -Infinity;
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        minX = Math.min(minX, v.x);
        maxY = Math.max(maxY, v.y);
    }
    return { x: minX * pxPerWorld - frame.x, y: -maxY * pxPerWorld - frame.y };
}

function drawSequence(meshes: THREE.Mesh[]): { order: THREE.Object3D[]; opaque: THREE.Object3D[] } {
    const list = WebGLRenderList();
    list.init();
    [...meshes].reverse().forEach((mesh, i) => list.push(mesh, mesh.geometry, mesh.material, 0, -i, null));
    list.sort();
    list.finish();
    return {
        order: [...list.opaque, ...list.transmissive, ...list.transparent].map((item: any) => item.object),
        opaque: list.opaque.map((item: any) => item.object),
    };
}

function shpSprite(renderOrder: number): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new PaletteBasicMaterial({ alphaTest: 0.5, transparent: false }));
    mesh.renderOrder = renderOrder;
    return mesh;
}

describe('high bridges draw their baked shadow (yr-high-bridge-baked-shadow)', () => {
    test('AC-1: a high bridge builds a shadow mesh', () => {
        const { shadow } = makeBridgeOverlay('high', 12);
        expect(shadow).toBeDefined();
        expect(shadow!.name).toBe(HIGH_BRIDGE_SHADOW_NAME);
    });

    test('AC-1: a high bridge builds its shadow even when the art says Shadow=no (retail reads no flag)', () => {
        const { shadow } = makeBridgeOverlay('high', 12, { artShadow: false });
        expect(shadow).toBeDefined();
    });

    test('AC-2: a low bridge builds no shadow mesh', () => {
        const { shadow } = makeBridgeOverlay('low', 3);
        expect(shadow).toBeUndefined();
    });

    test('AC-3: the shadow shows frame floor(numImages / 2) + v', () => {
        for (const v of [5, 9, 12, 17]) {
            const { main } = makeBridgeOverlay('high', v);
            expect(main.getFrame()).toBe(v);
            expect(main.shadowRenderable.builder.getFrame()).toBe(Math.floor(NUM_IMAGES / 2) + v);
        }
        // The colour half is all that setFrame may pick: the shadow half is not a frame.
        expect(makeBridgeOverlay('high', 12).main.frameCount).toBe(NUM_IMAGES / 2);
    });

    test('AC-4: highBridgeShadowShift is (-15, +7) for v 9..17 and (0, 0) otherwise', () => {
        for (let v = 0; v <= 20; v++) {
            const expected = v >= 9 && v <= 17 ? { x: -15, y: 7 } : { x: 0, y: 0 };
            expect(highBridgeShadowShift(v)).toEqual(expected);
        }
    });

    test('AC-4: the shadow mesh sits at its colour sprite\'s screen point plus the shift', () => {
        for (const [v, xBridge] of [[2, true], [7, true], [9, false], [12, false], [17, false]] as const) {
            const { deck, shadow, shp } = makeBridgeOverlay('high', v, { xBridge });
            const deckAnchor = shpAnchor(deck, shp.getImage(v));
            const shadowAnchor = shpAnchor(shadow!, shp.getImage(NUM_IMAGES / 2 + v));
            const shift = highBridgeShadowShift(v);
            expect(Math.abs(shadowAnchor.x - deckAnchor.x - shift.x)).toBeLessThan(1);
            expect(Math.abs(shadowAnchor.y - deckAnchor.y - shift.y)).toBeLessThan(1);
        }
    });

    test('AC-4: the shadow lies on the ground under the deck, not on the deck plane', () => {
        const { root, shadow } = makeBridgeOverlay('high', 12);
        const shadowWorld = new THREE.Vector3().setFromMatrixPosition(shadow!.matrixWorld);
        const rootWorld = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld);
        // Four tile-heights below the deck (zAdjust uses the cell's Level, not
        // Level + 4); what is left is the camera nudge and MAGIC_OFFSET / 5.
        expect(rootWorld.y - shadowWorld.y).toBeGreaterThan(Coords.tileHeightToWorld(3.5));
    });

    test('AC-5: the shadow sorts in the opaque list at -0.75, before every bucket-0 mesh and the deck', () => {
        const { deck, shadow } = makeBridgeOverlay('high', 12);
        expect(shadow!.renderOrder).toBeCloseTo(OVERLAY_LAYER_RENDER_ORDER + 0.25, 6);
        expect(shadow!.renderOrder).toBeCloseTo(-0.75, 6);
        const overlaySprite = shpSprite(-1);
        const bucket0 = shpSprite(computeBridgeRenderOrder({ onBridge: false, zone: ZoneType.Ground, drawHeight: 0 }, false));
        const { order, opaque } = drawSequence([bucket0, deck, shadow!, overlaySprite]);
        expect(opaque).toContain(shadow!);
        expect(order.indexOf(shadow!)).toBeGreaterThan(order.indexOf(overlaySprite));
        expect(order.indexOf(shadow!)).toBeLessThan(order.indexOf(bucket0));
        expect(order.indexOf(shadow!)).toBeLessThan(order.indexOf(deck));
    });

    test('AC-5: the shadow reads depth (retail ZRead 0x4000), writes none, and still blends at 0.5', () => {
        const { shadow } = makeBridgeOverlay('high', 12);
        const material = shadow!.material as THREE.Material;
        expect(material.transparent).toBe(false);
        expect(material.depthTest).toBe(true);
        expect(material.depthWrite).toBe(false);
        expect(material.blending).toBe(THREE.CustomBlending);
        expect(material.blendSrc).toBe(THREE.SrcAlphaFactor);
        expect(material.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
        expect((shadow as any).opacity ?? material.opacity).toBe(0.5);
    });

    test('the deck sprite and its material are untouched', () => {
        const { deck, shadow } = makeBridgeOverlay('high', 12);
        const material = deck.material as THREE.Material;
        expect(deck.renderOrder).toBe(HIGH_BRIDGE_RENDER_ORDER);
        expect(material).not.toBe(shadow!.material);
        expect(material.transparent).toBe(false);
        expect(material.blending).toBe(THREE.NormalBlending);
        expect(material.depthTest).toBe(false);
        expect(material.depthWrite).toBe(false);
    });

    test('the RED knob restores a transparent, depth-free shadow drawn after the deck', () => {
        const scope = globalThis as any;
        const previous = scope.__ra2debug;
        scope.__ra2debug = { groundShadowSlotOverride: 'legacy' };
        try {
            const { deck, shadow } = makeBridgeOverlay('high', 12);
            const material = shadow!.material as THREE.Material;
            expect(material.transparent).toBe(true);
            expect(material.depthTest).toBe(false);
            expect(material.depthWrite).toBe(false);
            expect(shadow!.renderOrder).toBe(HIGH_BRIDGE_RENDER_ORDER);
            const { order } = drawSequence([shadow!, deck]);
            expect(order.indexOf(shadow!)).toBeGreaterThan(order.indexOf(deck));
        } finally {
            scope.__ra2debug = previous;
        }
    });
});
