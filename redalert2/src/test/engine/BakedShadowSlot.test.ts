import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { IsoCoords } from '@/engine/IsoCoords';

// Task yr-under-bridge-baked-shadows (yr-port 5.5by, SPEC-SHDW-28).
//
// A sprite's baked shadow used to sit in three's transparent list, which draws
// after the whole opaque list, the high-bridge deck included. The chain here is
// the real ShpRenderable -> ShadowRenderable -> ShpBuilder.

const { TextureUtils } = await import('@/engine/gfx/TextureUtils');
(TextureUtils as any).textureFromPalBitmap = () => new THREE.Texture();

const { ShpRenderable } = await import('@/engine/renderable/ShpRenderable');
const { WorldScene } = await import('@/engine/renderable/WorldScene');
const { Palette } = await import('@/data/Palette');
const { HIGH_BRIDGE_RENDER_ORDER, SHADOW_SLOT_OFFSET, setBucketRenderOrder } =
    await import('@/engine/renderable/entity/unit/bridgeRenderOrder');
const { WebGLRenderList } = await import('three/src/renderers/webgl/WebGLRenderLists.js' as any);

IsoCoords.init({ x: 0, y: 0 });
const camera = WorldScene.createCamera({ width: 1024, height: 768 });
const palette = new Palette(new Array(768).fill(0).map((_, i) => i % 256));

function makeShp() {
    const image = { x: 2, y: 2, width: 8, height: 8, imageData: new Uint8Array(64).fill(1) };
    return { numImages: 4, width: 16, height: 16, filename: 'caster.shp', getImage: () => image };
}

function build(batched: boolean, { shp = makeShp(), overDecks = false } = {}) {
    const renderable = ShpRenderable.factory(shp, palette, camera, { x: 0, y: 0 }, true);
    renderable.setBatched(batched);
    if (batched) renderable.setBatchPalettes([palette]);
    if (overDecks) renderable.drawShadowOverDecks();
    renderable.create3DObject();
    return {
        renderable,
        root: renderable.get3DObject()!,
        body: renderable.getShapeMesh() as THREE.Mesh,
        shadow: renderable.getShadowMesh() as THREE.Mesh,
    };
}

function sprite(renderOrder: number): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
    mesh.renderOrder = renderOrder;
    return mesh;
}

function sequence(meshes: THREE.Mesh[]): THREE.Object3D[] {
    const list = WebGLRenderList();
    list.init();
    [...meshes].reverse().forEach((mesh, i) => list.push(mesh, mesh.geometry, mesh.material, 0, -i, null));
    list.sort();
    list.finish();
    return [...list.opaque, ...list.transmissive, ...list.transparent].map((item: any) => item.object);
}

for (const batched of [false, true]) {
    describe(`a sprite's baked shadow draws in its caster's slot, batched=${batched}`, () => {
        test('AC-1 after the body and the ground receiver, before the high-bridge deck', () => {
            const { body, shadow } = build(batched);
            const deck = sprite(HIGH_BRIDGE_RENDER_ORDER);
            const receiver = sprite(SHADOW_SLOT_OFFSET);
            expect(sequence([deck, shadow, receiver, body])).toEqual([body, receiver, shadow, deck]);
        });

        test('AC-2 it still blends at 0.5 and writes depth', () => {
            const { shadow } = build(batched);
            const material = shadow.material as THREE.Material;
            expect(material.blending).toBe(THREE.CustomBlending);
            expect(material.blendSrc).toBe(THREE.SrcAlphaFactor);
            expect(material.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
            expect(material.depthWrite).toBe(true);
            expect((shadow as any).opacity ?? material.opacity).toBe(0.5);
        });

        test('AC-3 on a deck the caster and its shadow draw over the deck, and drop back under it', () => {
            const { root, body, shadow } = build(batched);
            const deck = sprite(HIGH_BRIDGE_RENDER_ORDER);
            setBucketRenderOrder(root, 2);
            expect(sequence([shadow, body, deck])).toEqual([deck, body, shadow]);
            setBucketRenderOrder(root, 0);
            expect(sequence([shadow, body, deck])).toEqual([body, shadow, deck]);
        });

        test('AC-4 the body material keeps its own state', () => {
            const { body, shadow } = build(batched);
            const material = body.material as THREE.Material;
            expect(material).not.toBe(shadow.material);
            expect(material.transparent).toBe(false);
            expect(material.blending).toBe(THREE.NormalBlending);
        });

        test('AC-5 a projectile keeps its shadow over the deck', () => {
            const { shadow } = build(batched, { overDecks: true });
            const deck = sprite(HIGH_BRIDGE_RENDER_ORDER);
            expect(sequence([shadow, deck])).toEqual([deck, shadow]);
        });
    });
}

test('AC-2 casters of one SHP share the shadow material, and a new caster after the last one is set up again', () => {
    const shp = makeShp();
    const first = build(true, { shp });
    const second = build(true, { shp });
    expect(second.shadow.material).toBe(first.shadow.material);
    first.renderable.dispose();
    second.renderable.dispose();
    const third = build(true, { shp });
    expect((third.shadow.material as THREE.Material).transparent).toBe(false);
    expect((third.shadow.material as THREE.Material).blending).toBe(THREE.CustomBlending);
});
