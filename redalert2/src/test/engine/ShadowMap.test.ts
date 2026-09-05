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

// Task yr-bridge-shadows.
//
// The ground quad is the scene's only shadow receiver, so a vehicle on a high
// bridge -- 4 tile-heights above the terrain -- dropped its shadow onto the
// ground below, displaced by ~1.7 tiles along the light direction. A high
// bridge overlay now carries its own receiver at deck height.

const { Overlay } = await import('@/engine/renderable/entity/Overlay');
const { Coords } = await import('@/game/Coords');
const { MAGIC_OFFSET } = await import('@/engine/renderable/entity/map/MapSurface');

const HIGH_BRIDGE_ELEVATION = 4;

function makeBridgeOverlay(kind: 'high' | 'low' | 'none', tile = { rx: 5, ry: 7, z: 2 }) {
    const gameObject = {
        id: 'ov1',
        name: 'BRIDGE1',
        rules: { wall: false, isRubble: false },
        art: {},
        tile,
        overlayId: kind === 'high' ? 25 : kind === 'low' ? 205 : 1,
        value: 0,
        isHighBridge: () => kind === 'high',
        isLowBridge: () => kind === 'low',
        isBridge: () => kind !== 'none',
        isXBridge: () => false,
        isTiberium: () => false,
        isBridgePlaceholder: () => false,
        // A non-X bridge piece occupies the three cells across its width; Game.ts
        // shifts the overlay one cell back so the piece is centred on its own.
        getFoundation: () => (kind === 'none' ? { width: 1, height: 1 } : { width: 3, height: 1 }),
        getUiName: () => 'Bridge',
    };
    const objectArt = { lightingType: 0, hasShadow: false, flat: false, getDrawOffset: () => new THREE.Vector3() };
    const renderable = new Overlay(
        gameObject as any,
        { audioVisual: { conditionYellow: 0.5, bridgeExplosions: [] }, getOverlay: () => ({}), getOverlayName: () => 'BRIDGE1' } as any,
        { getObject: () => objectArt } as any,
        { findByObjectArt: () => ({}) } as any,
        {} as any,
        {} as any,
        { compute: () => new THREE.Vector3(1, 1, 1) } as any,
        { value: false } as any,
        new Map() as any,
        // Batched, so the test exercises the receiver without an SHP image.
        { shouldBeBatched: () => true, addObject: () => {}, removeObject: () => {}, hasObject: () => false, setObjectFrame: () => {}, getObjectFrameCount: () => 1 } as any,
        false,
    );
    (gameObject as any).art = objectArt;
    return { renderable, gameObject, tile };
}

function deckReceiversOf(renderable: any): THREE.Mesh[] {
    const found: THREE.Mesh[] = [];
    renderable.get3DObject()!.traverse((object: THREE.Object3D) => {
        if (object.name === 'bridge_deck_shadow') found.push(object as THREE.Mesh);
    });
    return found;
}

describe('bridge deck shadow receiver (yr-bridge-shadows)', () => {
    test('only a high bridge gets a deck receiver', () => {
        for (const kind of ['high', 'low', 'none'] as const) {
            const { renderable } = makeBridgeOverlay(kind);
            renderable.create3DObject();
            expect(deckReceiversOf(renderable).length).toBe(kind === 'high' ? 1 : 0);
        }
    });

    test('the receiver is a shadow-only surface drawn above the bridge sprite', () => {
        const { renderable } = makeBridgeOverlay('high');
        renderable.create3DObject();
        const mesh = deckReceiversOf(renderable)[0];
        expect(mesh.material).toBeInstanceOf(THREE.ShadowMaterial);
        expect((mesh.material as THREE.ShadowMaterial).transparent).toBe(true);
        expect(mesh.receiveShadow).toBe(true);
        expect(mesh.castShadow).toBe(false);
        // The high bridge sprite renders at 1 (Overlay.createObjects); the deck
        // shadow has to land on top of it.
        expect(mesh.renderOrder).toBeGreaterThan(1);
    });

    test('the receiver carries normals, so its shadow coord is finite (SPEC-SHDW-1)', () => {
        const { renderable } = makeBridgeOverlay('high');
        renderable.create3DObject();
        const normals = deckReceiversOf(renderable)[0].geometry.getAttribute('normal');
        expect(normals).toBeDefined();
        for (let i = 0; i < normals.count; i++) {
            const n = new THREE.Vector3().fromBufferAttribute(normals, i);
            expect(n.length()).toBeGreaterThan(0.9);
            expect(n.y).toBeGreaterThan(0.9);
        }
    });

    test('the receiver covers the bridge cells at deck elevation', () => {
        const { renderable, tile } = makeBridgeOverlay('high');
        renderable.create3DObject();
        // RenderableManager drives this from the game object's world position,
        // which for a high bridge already includes tileElevation 4.
        renderable.setPosition(Coords.tile3dToWorld(tile.rx, tile.ry, tile.z + HIGH_BRIDGE_ELEVATION));
        const root = renderable.get3DObject()!;
        root.updateMatrixWorld(true);
        const mesh = deckReceiversOf(renderable)[0];
        const box = new THREE.Box3().setFromObject(mesh);
        const tileSize = Coords.getWorldTileSize();
        // Three cells across, one deep, anchored at the overlay's own cell.
        expect(box.min.x).toBeCloseTo(tile.rx * tileSize, 3);
        expect(box.max.x).toBeCloseTo((tile.rx + 3) * tileSize, 3);
        expect(box.min.z).toBeCloseTo(tile.ry * tileSize, 3);
        expect(box.max.z).toBeCloseTo((tile.ry + 1) * tileSize, 3);
        // Deck height, not ground height: 4 tile-heights above the terrain under
        // it, lifted by the same MAGIC_OFFSET the ground receiver uses.
        const deckY = Coords.tileHeightToWorld(tile.z + HIGH_BRIDGE_ELEVATION) + MAGIC_OFFSET;
        expect(box.min.y).toBeCloseTo(deckY, 3);
        expect(box.max.y).toBeCloseTo(deckY, 3);
        expect(box.min.y).toBeGreaterThan(Coords.tileHeightToWorld(tile.z) + MAGIC_OFFSET);
    });

    test('the receiver is released with the overlay', () => {
        const { renderable } = makeBridgeOverlay('high');
        renderable.create3DObject();
        const mesh = deckReceiversOf(renderable)[0];
        let disposed = 0;
        mesh.geometry.addEventListener('dispose', () => disposed++);
        (mesh.material as THREE.Material).addEventListener('dispose', () => disposed++);
        renderable.dispose();
        expect(disposed).toBe(2);
    });
});

// Task yr-bridge-shadows, round 2: the ground ghost.
//
// The deck receiver stopped the bridge shadow from being MISSING, but the
// ground quad is still a receiver underneath it, and the same caster projects
// onto it too -- ~1.7 tiles down-right along the light. Retail draws a ground
// unit's shadow flat at its own coordinate and nothing else, so that second
// copy is a ghost. ReachLimitedShadowMaterial cuts it by refusing occluders
// that are further than SHADOW_REACH_TILE_HEIGHTS above the receiving fragment.

const { shadowReachDepth, ReachLimitedShadowMaterial } = await import('@/engine/gfx/material/ReachLimitedShadowMaterial');
const { LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR, computeShadowReach } = await import('@/engine/renderable/WorldScene');

describe('ground ghost suppression (yr-bridge-shadows)', () => {
    test('the reach is the NDC depth of three tile-heights along the light', () => {
        const reach = shadowReachDepth(3, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
        expect(reach).toBeCloseTo(0.00363, 4);
        expect(computeShadowReach()).toBeCloseTo(reach, 10);
    });

    test('the reach grows with the height it stands for', () => {
        const at = (h: number) => shadowReachDepth(h, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
        expect(at(4)).toBeGreaterThan(at(3));
        expect(at(3)).toBeGreaterThan(at(2.5));
    });

    test('the bridge deck is out of reach and a tank body is inside it', () => {
        // The deck sits 4 tile-heights up; that gap in shadow-map depth is
        // 0.0048 NDC (WorldScene's ortho span is 59733 world units). The reach
        // has to fall short of it -- that inequality IS the fix -- while still
        // covering a caster standing on the receiving surface.
        const DECK_DEPTH_GAP = 0.0048;
        const at = (h: number) => shadowReachDepth(h, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
        expect(at(4)).toBeGreaterThanOrEqual(DECK_DEPTH_GAP * 0.99);
        expect(computeShadowReach()).toBeLessThan(DECK_DEPTH_GAP);
        expect(computeShadowReach()).toBeGreaterThan(at(2.5));
    });

    test('the material is a ShadowMaterial carrying the reach as a uniform', () => {
        const material = new ReachLimitedShadowMaterial({ opacity: 0.5, reach: 0.001 });
        expect(material).toBeInstanceOf(THREE.ShadowMaterial);
        expect(material.opacity).toBe(0.5);
        expect(material.uniforms.shadowReach.value).toBe(0.001);
        // WebGLPrograms.js:60 picks the ShaderLib entry via shaderIDs[material.type];
        // only "ShadowMaterial" maps to 'shadow'. A renamed type takes the custom
        // branch with no shaders and onBeforeCompile never runs.
        expect(material.type).toBe('ShadowMaterial');
    });

    test('clone() keeps the reach (Material.clone calls new this.constructor())', () => {
        const clone = new ReachLimitedShadowMaterial({ opacity: 0.5, reach: 0.001 }).clone();
        expect(clone).toBeInstanceOf(ReachLimitedShadowMaterial);
        expect(clone.uniforms.shadowReach.value).toBe(0.001);
        expect(clone.opacity).toBe(0.5);
    });

    test('it forces its own program: the cache key differs from the stock one', () => {
        const key = new ReachLimitedShadowMaterial({ reach: 0.001 }).customProgramCacheKey();
        expect(typeof key).toBe('string');
        expect(key.length).toBeGreaterThan(0);
        expect(key).not.toBe(new THREE.ShadowMaterial().customProgramCacheKey());
    });

    test('onBeforeCompile replaces the stock mask with a two-compare mask', () => {
        const material = new ReachLimitedShadowMaterial({ reach: 0.002 });
        const shader: any = {
            vertexShader: THREE.ShaderLib.shadow.vertexShader,
            fragmentShader: THREE.ShaderLib.shadow.fragmentShader,
            uniforms: {},
        };
        material.onBeforeCompile(shader, null as any);
        expect(shader.fragmentShader).not.toContain('opacity * ( 1.0 - getShadowMask() )');
        expect(shader.fragmentShader).toContain('uniform float shadowReach;');
        expect(shader.fragmentShader).toContain('getReachLimitedShadowMask()');
        // One compare against the fragment's own depth, one against that depth
        // pulled `shadowReach` towards the light.
        const compares = shader.fragmentShader.match(/getShadow\( directionalShadowMap/g) ?? [];
        expect(compares.length).toBe(2);
        expect(shader.uniforms.shadowReach).toBeDefined();
        expect(shader.uniforms.shadowReach.value).toBe(0.002);
    });

    test('both receivers are reach-limited at the scene reach', () => {
        const tiles = [{ rx: 1, ry: 1, z: 0, rampType: 0 }];
        const surface = new MapSurface({ tiles: { forEach: (fn: any) => tiles.forEach(fn) } } as any, {} as any);
        surface.create3DObject();
        const ground = (surface.get3DObject() as THREE.Mesh).material as any;
        expect(ground).toBeInstanceOf(ReachLimitedShadowMaterial);
        expect(ground.uniforms.shadowReach.value).toBe(computeShadowReach());

        const { renderable } = makeBridgeOverlay('high');
        renderable.create3DObject();
        const deck = deckReceiversOf(renderable)[0].material as any;
        expect(deck).toBeInstanceOf(ReachLimitedShadowMaterial);
        expect(deck.uniforms.shadowReach.value).toBe(computeShadowReach());
    });
});
