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
    test('the reach is the NDC depth of the reach height along the light', () => {
        // Round 2 pinned 0.00363 here, which was the depth of three tile-heights
        // under the multiply-by-cos conversion. Both halves of that number moved
        // in round 3: the conversion divides now, and the constant is 3.5.
        const reach = shadowReachDepth(3.5, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
        expect(reach).toBeCloseTo(0.008865, 6);
        expect(computeShadowReach()).toBeCloseTo(reach, 10);
    });

    test('the reach grows with the height it stands for', () => {
        const at = (h: number) => shadowReachDepth(h, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
        expect(at(4)).toBeGreaterThan(at(3));
        expect(at(3)).toBeGreaterThan(at(2.5));
    });

    test('the bridge deck is out of reach and a tank body is inside it', () => {
        // The deck sits 4 tile-heights up; that gap in shadow-map depth is
        // 0.010132 NDC (WorldScene's ortho span is 59733 world units). The reach
        // has to fall short of it -- that inequality IS the fix -- while still
        // covering a caster standing on the receiving surface. Round 2 wrote
        // 0.0048 here, the same gap computed with the multiply-by-cos bug.
        const DECK_DEPTH_GAP = 0.0101318;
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


// Task yr-bridge-shadows, round 3: the reach conversion itself was wrong.
//
// `shadowReachDepth` multiplied the vertical gap by cos(light, up). That is the
// projection a VERTICAL displacement makes onto the light axis -- but the two
// shadow-map taps share one uv, so they are not vertically apart at all: they
// sit on the same light ray, and a fragment that is `h` lower while staying on
// that ray is `h / cos` further ALONG it. The shipped reach was therefore short
// by cos^2 = (204.338/295.821)^2 = 0.4771, so SHADOW_REACH_TILE_HEIGHTS = 3
// behaved as 1.43. A Rhino (1.15 tile-heights) fitted under the broken ceiling
// and every check passed; an MCV (1.88) lost 55% of its ground shadow and a
// Battle Fortress (2.29) 38% -- the far, down-light end thrown by the hull top.
//
// Live: the sweep threshold divided by the caster's geometric height came to
// 2.10 for every unit measured, against 1/cos^2 = 2.096 (e2e/scenarios/
// mcv-shadow-reach.mjs, which asserts that ratio is 1.00 after this fix).

const { SHADOW_REACH_TILE_HEIGHTS } = await import('@/engine/renderable/ShadowCamera');

describe('the reach conversion (yr-bridge-shadows round 3)', () => {
    const COS_LIGHT = LIGHT_OFFSET.y / LIGHT_OFFSET.length();
    const SPAN = SHADOW_CAMERA_FAR - SHADOW_CAMERA_NEAR;
    const at = (h: number) => shadowReachDepth(h, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
    /** What the conversion used to be: the vertical projection. */
    const naive = (h: number) => (Coords.tileHeightToWorld(h) * COS_LIGHT) / SPAN;
    /** The height a given reach depth actually buys a caster. */
    const heightOf = (depth: number) => (depth * SPAN * COS_LIGHT) / Coords.tileHeightToWorld(1);

    test('it divides by cos(light, up) rather than multiplying', () => {
        // The ratio, not one number at one height: a constant tuned to
        // compensate would satisfy any single-height expectation while the rule
        // still acted at half its stated size.
        for (const height of [0.5, 1, 1.15, 2.29, 3.16, 3.5, 4]) {
            expect(at(height) / naive(height)).toBeCloseTo(1 / (COS_LIGHT * COS_LIGHT), 6);
        }
        expect(1 / (COS_LIGHT * COS_LIGHT)).toBeCloseTo(2.0958, 4);
        expect(at(3.5)).toBeGreaterThan(naive(3.5));
    });

    test('a reach of N tile-heights buys a caster N tile-heights', () => {
        // The round-1 defect stated as an equality: with the multiply, the
        // shipped reach of 3 bought 1.43.
        for (const height of [1, 2.5, 3.5, 4]) {
            expect(heightOf(at(height))).toBeCloseTo(height, 6);
        }
        expect(heightOf(computeShadowReach())).toBeCloseTo(SHADOW_REACH_TILE_HEIGHTS, 6);
    });

    test('the shipped window is 3.5 tile-heights, and the deck 4 sits above it', () => {
        expect(SHADOW_REACH_TILE_HEIGHTS).toBe(3.5);
        // The coordinator's diagnosis quoted 0.0088654 and 0.010131; the exact
        // values are 0.0088653278 and 0.0101318033, so these are pinned to the
        // digits the measurement actually resolves.
        expect(computeShadowReach()).toBeCloseTo(0.0088653278, 9);
        expect(at(4)).toBeCloseTo(0.0101318033, 9);
        expect(computeShadowReach()).toBeCloseTo(0.0088654, 6);
        expect(at(4)).toBeCloseTo(0.010131, 5);
    });

    test('every ground caster fits under the window and the bridge deck does not', () => {
        // Tallest ground caster on the roster: CARRIER at 3.16 tile-heights,
        // then SCHD 2.87, VLAD 2.76, DRED 2.64, BFRT 2.29, AMCV 1.88, HTNK 1.15
        // (census: e2e/scenarios/mcv-shadow-reach.mjs, act 3).
        const TALLEST_GROUND_CASTER = 3.16;
        const HIGH_BRIDGE_DECK = 4;
        expect(at(TALLEST_GROUND_CASTER)).toBeLessThan(computeShadowReach());
        expect(at(HIGH_BRIDGE_DECK)).toBeGreaterThan(computeShadowReach());
        // The margins the constant was chosen for, stated as numbers.
        expect(SHADOW_REACH_TILE_HEIGHTS - TALLEST_GROUND_CASTER).toBeCloseTo(0.34, 2);
        expect(HIGH_BRIDGE_DECK - SHADOW_REACH_TILE_HEIGHTS).toBeCloseTo(0.5, 2);
    });
});


// Task yr-under-bridge-shadow-on-deck (yr-port 5.5ad).
//
// A high bridge hides what stands under it by draw order alone: its deck sprite
// is an OPAQUE material (ShpBuilder: transparent only below opacity 1) with
// depthTest and depthWrite off, drawn at HIGH_BRIDGE_RENDER_ORDER. Every
// ground-level shadow was a TRANSPARENT material -- the ground receiver and the
// terrain layer's baked shadow batch -- and three draws the whole opaque list
// before the transparent one (WebGLRenderer.renderScene), so no renderOrder
// could put those shadows under the deck: a tree or a tank standing under the
// span shadowed the deck above it. Retail draws a shadow inside its caster's
// own draw call, so the deck covers the shadow of whatever is under it.
//
// These tests sort REAL meshes with three's own WebGLRenderList and read the
// draw sequence the renderer would use: opaque, then transmissive, then
// transparent.

const { WebGLRenderList } = await import('three/src/renderers/webgl/WebGLRenderLists.js' as any);
const { PaletteBasicMaterial } = await import('@/engine/gfx/material/PaletteBasicMaterial');
const { MapSpriteBatchLayer } = await import('@/engine/renderable/entity/map/MapSpriteBatchLayer');
const { HIGH_BRIDGE_RENDER_ORDER, computeBridgeRenderOrder } = await import('@/engine/renderable/entity/unit/bridgeRenderOrder');
const { ZoneType } = await import('@/game/gameobject/unit/ZoneType');

function groundReceiver(): THREE.Mesh {
    const tiles = [{ rx: 1, ry: 1, z: 0, rampType: 0 }];
    const surface = new MapSurface({ tiles: { forEach: (fn: any) => tiles.forEach(fn) } } as any, {} as any);
    surface.create3DObject();
    return surface.get3DObject() as THREE.Mesh;
}

/** A sprite in an SHP's own material: opaque, alphaTest 0.5 (ShpBuilder.build). */
function shpSprite(name: string, renderOrder: number): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new PaletteBasicMaterial({ alphaTest: 0.5, transparent: false }));
    mesh.name = name;
    mesh.renderOrder = renderOrder;
    return mesh;
}

/** The deck sprite exactly as Overlay.ts configures it for a high bridge. */
function highBridgeSprite(): THREE.Mesh {
    const mesh = shpSprite('high_bridge_sprite', HIGH_BRIDGE_RENDER_ORDER);
    const material = mesh.material as THREE.Material;
    material.depthTest = false;
    material.depthWrite = false;
    return mesh;
}

/** A shadow batch mesh of a map sprite layer, prepared by the layer itself. */
function layerShadowBatch(label: string, configure: (layer: any) => void = () => {}): THREE.Mesh {
    // BatchShpBuilder(…, opacity 0.5, transparent true) for a shadow builder.
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new PaletteBasicMaterial({
        alphaTest: 0.05, transparent: true, opacity: 0.5,
    }));
    const layer = new MapSpriteBatchLayer(label, [], () => 0, {}, {}, {} as any, {}, {},
        { aggregate: () => ({}) } as any);
    configure(layer);
    layer.prepareShadowMesh(mesh);
    return mesh;
}

/** SPEC-SW-74 moves only the terrain body. The shadow keeps its old slot. */
const terrainShadowBatch = () => layerShadowBatch('map_terrain_layer', layer => {
    layer.meshRenderOrder = -0.5;
});

/** The overlay layer exactly as MapRenderable configures it: order -1, no depth. */
const overlayShadowBatch = () => layerShadowBatch('map_overlay_layer', (layer) => {
    layer.meshRenderOrder = -1;
    layer.meshNoDepth = true;
});

/** Names in the order three would draw them. Pushed in reverse with misleading
 *  depths, so only renderOrder and the list split can produce the answer. */
function drawSequence(meshes: THREE.Mesh[]): string[] {
    const list = WebGLRenderList();
    list.init();
    [...meshes].reverse().forEach((mesh, i) => list.push(mesh, mesh.geometry, mesh.material, 0, -i, null));
    list.sort();
    list.finish();
    return [...list.opaque, ...list.transmissive, ...list.transparent].map((item: any) => item.object.name);
}

/** WebGLState.setMaterial: NormalBlending on a non-transparent material is NoBlending. */
const blendsAtDrawTime = (material: THREE.Material) =>
    !(material.blending === THREE.NormalBlending && material.transparent === false);

describe('ground shadows draw in their caster slot (yr-under-bridge-shadow-on-deck)', () => {
    const bucket0 = () => shpSprite('bucket0_unit', computeBridgeRenderOrder({ onBridge: false, zone: ZoneType.Ground, drawHeight: 0 }, false));

    test('AC-3: the ground receiver draws after a bucket-0 mesh and before the high-bridge sprite', () => {
        const ground = groundReceiver();
        const sequence = drawSequence([bucket0(), ground, highBridgeSprite()]);
        expect(sequence.indexOf('map_surface_shadow')).toBeGreaterThan(sequence.indexOf('bucket0_unit'));
        expect(sequence.indexOf('map_surface_shadow')).toBeLessThan(sequence.indexOf('high_bridge_sprite'));
    });

    test('AC-4: the terrain-layer shadow batch draws before the high-bridge sprite', () => {
        const sequence = drawSequence([shpSprite('tree_body', -0.5), terrainShadowBatch(), highBridgeSprite()]);
        expect(sequence.indexOf('map_terrain_layer_shadow')).toBeLessThan(sequence.indexOf('high_bridge_sprite'));
        expect(sequence.indexOf('map_terrain_layer_shadow')).toBeGreaterThan(sequence.indexOf('tree_body'));
    });

    test('AC-5: the ground receiver does not write depth', () => {
        expect((groundReceiver().material as THREE.Material).depthWrite).toBe(false);
    });

    test('AC-6: the deck receiver still draws after the high-bridge sprite', () => {
        const { renderable } = makeBridgeOverlay('high');
        renderable.create3DObject();
        const deck = deckReceiversOf(renderable)[0];
        const sequence = drawSequence([deck, highBridgeSprite(), groundReceiver()]);
        expect(sequence.indexOf('bridge_deck_shadow')).toBeGreaterThan(sequence.indexOf('high_bridge_sprite'));
    });

    test('both moved shadows still blend: half-dark, not an opaque black sheet', () => {
        for (const mesh of [groundReceiver(), terrainShadowBatch()]) {
            const material = mesh.material as THREE.Material;
            expect(blendsAtDrawTime(material)).toBe(true);
            // WebGLPrograms `opaque` (which forces alpha to 1 in <opaque_fragment>)
            // needs NormalBlending, so a custom blend keeps the 0.5 opacity.
            expect(material.transparent === false && material.blending === THREE.NormalBlending).toBe(false);
            expect(material.opacity).toBe(0.5);
            // The same GL state three's NormalBlending sets for a non-premultiplied material.
            expect(material.blendSrc).toBe(THREE.SrcAlphaFactor);
            expect(material.blendDst).toBe(THREE.OneMinusSrcAlphaFactor);
            expect(material.blendSrcAlpha).toBe(THREE.OneFactor);
            expect(material.blendDstAlpha).toBe(THREE.OneMinusSrcAlphaFactor);
            expect(material.premultipliedAlpha).toBe(false);
        }
    });

    // Before this task the terrain batch wrote depth (PaletteBasicMaterial's
    // default), lay 0.1 above the tile base and the ground receiver (+0.05)
    // drew after it and failed the depth test under it: where a tree shadow and
    // a unit shadow overlap the ground shows ONE shadow layer, not two. Retail
    // draws the tree shadow with ZReadWrite (flag 0x4000 of TerrainClass::Draw).
    test('AC-10: the terrain-layer shadow batch writes depth and sorts before the ground receiver', () => {
        const batch = terrainShadowBatch();
        expect((batch.material as THREE.Material).depthWrite).toBe(true);
        expect((batch.material as THREE.Material).depthTest).toBe(true);
        const sequence = drawSequence([groundReceiver(), batch]);
        expect(sequence.indexOf('map_terrain_layer_shadow')).toBeLessThan(sequence.indexOf('map_surface_shadow'));
        expect(batch.renderOrder).toBe(0.25);
        expect(batch.renderOrder).toBeLessThan(groundReceiver().renderOrder);
    });

    test('AC-11: the overlay-layer shadow batch sorts before a bucket-0 mesh', () => {
        const batch = overlayShadowBatch();
        expect(batch.renderOrder).toBeCloseTo(-0.75, 6);
        const sequence = drawSequence([bucket0(), batch, shpSprite('overlay_sprite', -1), highBridgeSprite()]);
        expect(sequence.indexOf('map_overlay_layer_shadow')).toBeLessThan(sequence.indexOf('bucket0_unit'));
        expect(sequence.indexOf('map_overlay_layer_shadow')).toBeGreaterThan(sequence.indexOf('overlay_sprite'));
        // The layer's own no-depth rule still wins over the batch depth write.
        expect((batch.material as THREE.Material).depthWrite).toBe(false);
        expect((batch.material as THREE.Material).depthTest).toBe(false);
    });

    test('the RED knob restores the transparent, depth-writing shadow batches at their layer order', () => {
        const scope = globalThis as any;
        const previous = scope.__ra2debug;
        scope.__ra2debug = { groundShadowSlotOverride: 'legacy' };
        try {
            const terrain = terrainShadowBatch();
            expect((terrain.material as THREE.Material).transparent).toBe(true);
            expect((terrain.material as THREE.Material).depthWrite).toBe(true);
            expect((terrain.material as THREE.Material).blending).toBe(THREE.NormalBlending);
            expect(terrain.renderOrder).toBe(0);
            const overlay = overlayShadowBatch();
            expect((overlay.material as THREE.Material).transparent).toBe(true);
            expect(overlay.renderOrder).toBe(-1);
            expect((overlay.material as THREE.Material).depthWrite).toBe(false);
        } finally {
            scope.__ra2debug = previous;
        }
    });

    test('the RED knob restores the transparent ground receiver at order 5', () => {
        const scope = globalThis as any;
        const previous = scope.__ra2debug;
        scope.__ra2debug = { groundShadowSlotOverride: 'legacy' };
        try {
            const ground = groundReceiver();
            expect((ground.material as THREE.Material).transparent).toBe(true);
            expect(ground.renderOrder).toBe(5);
            const sequence = drawSequence([ground, highBridgeSprite()]);
            expect(sequence.indexOf('map_surface_shadow')).toBeGreaterThan(sequence.indexOf('high_bridge_sprite'));
        } finally {
            scope.__ra2debug = previous;
        }
    });
});
