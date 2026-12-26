import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { IniSection } from '@/data/IniSection';
import { Palette } from '@/data/Palette';
import { IsoCoords } from '@/engine/IsoCoords';
import { ObjectType } from '@/engine/type/ObjectType';
import { Coords } from '@/game/Coords';
import { OverlayRules } from '@/game/rules/OverlayRules';
import { ObjectArt } from '@/game/art/ObjectArt';
import { wallTypes } from '@/game/map/wallTypes';

const { TextureUtils } = await import('@/engine/gfx/TextureUtils');
(TextureUtils as any).textureFromPalBitmap = () => new THREE.Texture();
const { MapRenderable } = await import('@/engine/renderable/entity/map/MapRenderable');
const { Overlay } = await import('@/engine/renderable/entity/Overlay');
const { WorldScene } = await import('@/engine/renderable/WorldScene');
const { HIGH_BRIDGE_RENDER_ORDER } = await import('@/engine/renderable/entity/unit/bridgeRenderOrder');
IsoCoords.init({ x: 0, y: 0 });
const camera = WorldScene.createCamera({ width: 1024, height: 768 });
camera.updateMatrixWorld(true);

function overlay(name: string, entries: Record<string, string>) {
    const section = new IniSection(name);
    for (const [key, value] of Object.entries(entries)) section.set(key, value);
    const rules = new OverlayRules(ObjectType.Overlay, section);
    const art = new ObjectArt(ObjectType.Overlay, rules as any, new IniSection(name) as any);
    return { name, rules, art };
}
const wall = overlay('GAWALL', { Wall: 'yes' });
const fence = overlay('FENCE01', { DrawFlat: 'false' });
const rock = overlay('SROCK01', { DrawFlat: 'false', IsARock: 'yes' });
const crate = overlay('CRATE', { DrawFlat: 'false', Crate: 'yes' });
const ore = overlay('TIB01', { Tiberium: 'yes' });
const bridge = overlay('BRIDGE1', {});
const stock = [wall, fence, rock, crate, ore, bridge];

const palette = new Palette(new Array(768).fill(0));
const shp = {
    filename: 'overlay.tem', width: 16, height: 16, numImages: 64,
    getImage: () => ({ x: 0, y: 0, width: 16, height: 16, imageData: new Uint8Array(256).fill(7) }),
};
const finder = { findByObjectArt: () => shp };
const lighting = { compute: () => new THREE.Vector3(1, 1, 1) };
function layers() {
    const onChange = { subscribe() {}, unsubscribe() {} };
    const map = new MapRenderable(
        { tileOccupation: { onChange }, mapBounds: { onLocalResize: onChange }, tiles: { getAll: () => [] } },
        undefined, { onChange }, lighting, { getPalette: () => palette },
        { overlayRules: stock.map(o => o.rules), terrainRules: [], smudgeRules: [],
            getOverlayId: (name: string) => name === 'BRIDGE1' ? 24 : 0 },
        { hasObject: () => true, getObject: (name: string) => stock.find(o => o.name === name)!.art },
        finder, camera, {}, {}, undefined, true,
    );
    map.overlayLayer.create3DObject();
    map.standingOverlayLayer.create3DObject();
    return map;
}
function draw(source: typeof wall, layer?: any) {
    const obj = {
        ...source, position: { worldPosition: new THREE.Vector3() }, overlayId: 0, value: 0,
        wallTrait: source.rules.wall, healthTrait: { health: 100 },
        getFoundation: () => ({ width: 1, height: 1 }),
        isBridge: () => false, isBridgePlaceholder: () => false, isHighBridge: () => false,
        isLowBridge: () => false, isXBridge: () => false, isTiberium: () => source.rules.tiberium,
    };
    const view = new Overlay(obj as any, { audioVisual: { conditionYellow: 0.5 } } as any,
        {} as any, finder, palette, camera, lighting, { value: false }, new Map(), layer, false);
    view.create3DObject();
    view.update(0);
    return { obj, view };
}

describe('standing overlays', () => {
    test('AC-1 stock and override precedence (SPEC-MISC-9)', () => {
        expect([...stock, overlay('W', { Wall: 'yes', DrawFlat: 'yes' }),
            overlay('T', { Tiberium: 'yes', DrawFlat: 'no' })].map(o => o.art.flat))
            .toEqual([false, false, false, false, true, true, false, true]);
        expect(bridge.rules.drawFlat).toBe(true);
        expect(fence.rules.drawFlat).toBe(false);
    });

    test('AC-2 AC-3 AC-8 only standing sprites and their shadows write depth below the deck', () => {
        const map = layers();
        expect(stock.map(o => map.overlayLayer.shouldBeBatched(o))).toEqual([false, false, false, false, true, false]);
        const standing = map.standingOverlayLayer;
        expect(stock.map(o => standing.shouldBeBatched(o))).toEqual([true, true, true, true, false, false]);
        expect(map.smudgeLayer.meshRenderOrder).toBeLessThan(standing.meshRenderOrder);
        for (const [layer, source, order, depth] of [[standing, wall, 0, true], [map.overlayLayer, ore, -1, false]] as const) {
            const { obj } = draw(source, layer);
            expect((layer as any).batchShpSpecsByObject.get(obj).main.depth).toBe(source.rules.wall);
            const [body, shadow] = layer.get3DObject().children;
            expect(body.renderOrder).toBe(order);
            expect(shadow.renderOrder).toBe(order + 0.25);
            for (const mesh of [body, shadow]) {
                expect(mesh.renderOrder).toBeLessThan(HIGH_BRIDGE_RENDER_ORDER);
                expect(mesh.material).toMatchObject({ depthTest: depth, depthWrite: depth, transparent: false });
            }
        }
    });

    test('AC-7 damage, join and removal update the standing batch', () => {
        const map = layers();
        const layer = map.standingOverlayLayer;
        expect(layer).toBeDefined();
        const { obj, view } = draw(wall, map.getOverlayLayer(wall));
        const specs = (layer as any).batchShpSpecsByObject.get(obj);
        const start = specs.main.frameNo;
        obj.healthTrait.health = 30;
        view.update(0);
        expect(specs.main.frameNo).toBe(start + wallTypes.length);
        obj.value = 2;
        view.update(0);
        expect(specs.main.frameNo).toBe(start + wallTypes.length + 2);
        expect(specs.shadow.frameNo).toBe(specs.main.frameNo + 32);
        view.onRemove({} as any);
        expect(layer.hasObject(obj)).toBe(false);
    });

    for (const batched of [false, true]) {
        test('SPEC-MISC-10 only fence and crate advance, by 7/15 of a cell step, batched=' + batched, () => {
            const map = layers();
            const positions = [wall, rock, fence, crate].map(source => {
                const layer = batched ? map.standingOverlayLayer : undefined;
                const { obj, view } = draw(source, layer);
                const pos = layer ? (layer as any).batchShpSpecsByObject.get(obj).main.position.clone()
                    : (view as any).mainRenderable.getShapeMesh().getWorldPosition(new THREE.Vector3());
                return pos.applyMatrix4(camera.matrixWorldInverse);
            });
            const depth = (x: number) => new THREE.Vector3(x, 0, 0).applyMatrix4(camera.matrixWorldInverse).z;
            const cellStep = depth(Coords.LEPTONS_PER_TILE) - depth(0);
            for (const [index, pos] of positions.entries()) {
                expect(pos.x).toBeCloseTo(positions[0].x);
                expect(pos.y).toBeCloseTo(positions[0].y);
                expect(pos.z - positions[0].z).toBeCloseTo(index < 2 ? 0 : cellStep * 7 / 15);
            }
        });
    }

    test('AC-3 standalone ore stays below units', () => {
        const mesh = (source: typeof wall) => (draw(source).view as any).mainRenderable.getShapeMesh();
        const body = mesh(wall);
        const flat = mesh(ore);
        expect(flat.renderOrder).toBe(-1);
        expect(flat.material).toMatchObject({ depthTest: false, depthWrite: false });
        expect(body.material).toMatchObject({ depthTest: true, depthWrite: true });
    });
});
