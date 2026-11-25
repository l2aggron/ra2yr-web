import { afterEach, describe, expect, test } from 'bun:test';
// The game's import cycle (MoveTask <-> harvester tasks) needs this one loaded first.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { IsoCoords } from '@/engine/IsoCoords';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { WeaponType } from '@/game/WeaponType';

// Task yr-gattling-muzzle-anim-on-bridge (yr-port 5.5bm).
//
// A weapon's muzzle anim (YTNK's third stage, [AGGattling3] Anim=VTMUZZLE) was
// created at bridge bucket 0, under the deck sprite (bucket 1), so the flash
// of a tank on a deck was never seen. The anim now takes its FIRER's bucket.
// The test drives the real Projectile.onCreate and the real Anim; only the SHP
// builder (it needs a canvas) is replaced by a fake that builds a plain mesh.

// Projectile reaches shader-particle-engine, a UMD bundle that needs a bare
// `THREE` global at module evaluation (see ParasiteSparkFx.test.ts).
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;
const { Projectile } = await import('@/engine/renderable/entity/Projectile');
type Anim = InstanceType<typeof import('@/engine/renderable/entity/Anim').Anim>;
const { Anim } = await import('@/engine/renderable/entity/Anim');

IsoCoords.init({ x: 0, y: 0 });

const DECK = 4;
const palette = { clone() { return this; }, remap() { } };
const objectArt = {
    paletteType: 'anim',
    translucent: false,
    translucency: 0,
    flat: false,
    art: { getBool: () => false, getNumber: (_k: string, d: number) => d, getNumberArray: () => [] },
    getDrawOffset: () => ({ x: 0, y: 0 }),
};

function installFakeShp(meshes: THREE.Mesh[]): () => void {
    const original = ShpRenderable.factory;
    (ShpRenderable as any).factory = () => {
        let obj: THREE.Object3D | undefined;
        return {
            setFlat() { }, setExtraLight() { }, setBatched() { }, setBatchPalettes() { },
            setForceTransparent() { }, setOpacity() { }, setFrame() { },
            create3DObject() {
                const material = new THREE.MeshBasicMaterial();
                material.depthTest = true;
                material.transparent = false;
                const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
                meshes.push(mesh);
                obj = new THREE.Object3D();
                obj.add(mesh);
            },
            get3DObject: () => obj,
            getShapeMesh: () => meshes[meshes.length - 1],
        } as any;
    };
    return () => { (ShpRenderable as any).factory = original; };
}

const tile = (rx: number, ry: number, z = 0) => ({ rx, ry, z });

/** A map with a high-bridge deck on (5,5): its plane is the tile z + DECK. */
function deckMap() {
    const deckTile = tile(5, 5);
    const tiles = new Map<string, any>();
    for (let x = 3; x <= 7; x++) for (let y = 3; y <= 7; y++) tiles.set(`${x},${y}`, tile(x, y));
    tiles.set('5,5', deckTile);
    const map = {
        tiles: { getByMapCoords: (x: number, y: number) => tiles.get(`${x},${y}`) },
        tileOccupation: {
            getBridgeOnTile: (t: any) => (t === deckTile ? { tileElevation: DECK, isHighBridge: () => true } : undefined),
        },
        deckRevision: () => 0,
    };
    return { map, deckTile };
}

/** Runs the real Projectile.onCreate for a shot by `firer`; returns the muzzle anim data. */
function fire(firer: any, map: any, worldPos = new THREE.Vector3(10, 7, 10)) {
    const meshes: THREE.Mesh[] = [];
    const restore = installFakeShp(meshes);
    const created: { position: THREE.Vector3 }[] = [];
    const manager = {
        createTransientAnim(name: string, cb: (a: Anim) => void) {
            const anim = new Anim(name, objectArt as any, { x: 0, y: 0 }, { findByObjectArt: () => ({}) } as any,
                { getPalette: () => palette }, new THREE.Camera(), { value: false }, { value: 1 } as any, true);
            cb(anim);
            anim.create3DObject();
            created.push({ position: anim.getPosition().clone() });
            return anim;
        },
        addEffect() { },
    };
    const self: any = {
        plugins: [], rules: { general: { prism: { type: 'PRISM' } } }, objectArt: {},
        deckNeighbourhood: map,
        gameObject: {
            fromObject: firer,
            fromWeapon: { type: WeaponType.Primary, rules: { anim: ['VTMUZZLE'] }, warhead: { rules: {} } },
            fromPlayer: { color: { asHex: () => 0 } },
            position: { worldPosition: worldPos },
        },
    };
    try {
        Projectile.prototype.onCreate.call(self, manager);
    } finally {
        restore();
    }
    return { created, meshes };
}

const firerOf = (over: any) => ({
    name: 'YTNK', art: { primaryFirePixelOffset: [], secondaryFirePixelOffset: [] },
    tile: tile(5, 5), tileElevation: 0, onBridge: false, zone: ZoneType.Ground, ...over,
});

afterEach(() => { delete (globalThis as any).__ra2debug; });

describe('the muzzle anim takes its firer bridge bucket', () => {
    test('AC-1 on-deck firer: bucket 2', () => {
        const { map, deckTile } = deckMap();
        const { meshes } = fire(firerOf({ tile: deckTile, tileElevation: DECK, onBridge: true }), map);
        expect(meshes.length).toBe(1);
        expect(meshes[0].renderOrder).toBe(2);
    });

    test('AC-1 firer on a seam cell (onBridge false at deck height, deck beside): bucket 2', () => {
        const { map } = deckMap();
        const { meshes } = fire(firerOf({ tile: tile(6, 6, DECK), tileElevation: 0 }), map);
        expect(meshes[0].renderOrder).toBe(2);
    });

    test('AC-2 under-span ground firer: bucket 0', () => {
        const { map } = deckMap();
        const { meshes } = fire(firerOf({ tile: tile(5, 4, 0), tileElevation: 0 }), map);
        expect(meshes[0].renderOrder).toBe(0);
    });

    test('AC-3 airborne firer: bucket 2', () => {
        const { map } = deckMap();
        const { meshes } = fire(firerOf({ zone: ZoneType.Air, tileElevation: 8, tile: tile(1, 1) }), map);
        expect(meshes[0].renderOrder).toBe(2);
    });

    test('AC-4 in bucket 2 the meshes keep depthTest true and stay opaque', () => {
        const { map, deckTile } = deckMap();
        const { meshes } = fire(firerOf({ tile: deckTile, tileElevation: DECK, onBridge: true }), map);
        const material = meshes[0].material as THREE.MeshBasicMaterial;
        expect(meshes[0].renderOrder).toBe(2);
        expect(material.depthTest).toBe(true);
        expect(material.transparent).toBe(false);
    });

    test('AC-5 guard: the anim world y is the weapon position y, unchanged by the bucket', () => {
        const { map, deckTile } = deckMap();
        const { created } = fire(firerOf({ tile: deckTile, tileElevation: DECK, onBridge: true }), map, new THREE.Vector3(10, 7.5, 10));
        expect(created[0].position.y).toBeCloseTo(7.5, 5);
    });

    test('the legacy knob forces bucket 0', () => {
        (globalThis as any).__ra2debug = { muzzleBucketOverride: 'legacy' };
        const { map, deckTile } = deckMap();
        const { meshes } = fire(firerOf({ tile: deckTile, tileElevation: DECK, onBridge: true }), map);
        expect(meshes[0].renderOrder).toBe(0);
    });
});
