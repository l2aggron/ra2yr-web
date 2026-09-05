import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { IniFile } from '@/data/IniFile';
import { Palette } from '@/data/Palette';
import { AnimationType } from '@/engine/renderable/entity/building/AnimationType';
import {
    ANIM_DEPTH_STEP,
    BuildingAnimArtProps,
} from '@/engine/renderable/entity/building/BuildingAnimArtProps';
import { ShpBuilder } from '@/engine/renderable/builder/ShpBuilder';
import { ShpRenderable } from '@/engine/renderable/ShpRenderable';
import { Coords } from '@/game/Coords';

const { Building } = await import('@/engine/renderable/entity/Building');

// Task yr-building-shadow-sprite.
//
// A building's shadow is the baked SHP shadow half: each layer's ShpRenderable
// holds a colour mesh and a sibling shadow mesh inside one container, and the
// per-slot art depth was being applied to that container - so the shadow moved
// with the colour sprite.
//
// Retail draws the two halves with two different sort keys: AnimClass::Render
// (0x422CA0) feeds AnimClass+0x100 (ZAdjust) to the body blit
// (gamemd.exe.c:31424), while the shadow blit below it
// (gamemd.exe.c:31443-31462) ignores that field and takes
// `-2 - ZCoordToScreenY(GetHeight())`, the same shape as the building body's
// own shadow blit (0x47F510, gamemd.exe.c:101752). Every layer's shadow lands
// on one common height-derived plane.
//
// Visible on [NAPSYA] (Psychic Amplifier): ActiveAnimZAdjust=-60 with its
// ActiveAnimYSort commented out gives animSortKey 0 - (-60) = +60, the slot's
// depthRank is +1, and the whole container - shadow included - was pushed one
// world unit TOWARDS the camera off the plane every other shadow sits on. That
// building's silhouette is almost entirely its ActiveAnim's shadow half (its
// body frame contributes 7 pixels), so the displacement is its whole shadow.

/**
 * Verbatim `kflow/sources/gamemd-decompile/cache/artmd.ini:8200-8210`. The
 * semicolon on ActiveAnimYSort is retail's own - it is why the slot's key is
 * `0 - (-60)`.
 */
const ART = new IniFile(
    '[NAPSYA]\nFoundation=4x4\nHeight=10\nNewTheater=yes\nDemandLoad=true\n' +
    ';Palette=City\n' +
    'ActiveAnim=NAPSYA_A\nActiveAnimDamaged=NAPSYA_AD\nActiveAnimZAdjust=-60\n' +
    ';ActiveAnimYSort=724\n' +
    'ActiveAnimPowered=yes\n',
);

const objectManager = {
    hasObject: () => true,
    getObject: (name: string) => ({ art: new IniFile(`[${name}]\n`).getSection(name) }),
};

const napsyaActiveAnim = () => {
    const props = new BuildingAnimArtProps();
    props.read(ART.getSection('NAPSYA') as any, objectManager);
    return props.getByType(AnimationType.ACTIVE)[0];
};

/** A camera rotated on all the axes translateTowardsCamera reads. */
const makeCamera = () => {
    const camera = new THREE.PerspectiveCamera();
    camera.rotation.set(-Math.PI / 4, Math.PI / 4, 0);
    return camera;
};

/**
 * The shape ShpRenderable.create3DObject builds for a shadowed layer: a
 * container holding the colour mesh and the shadow mesh side by side.
 */
const makeLayer = () => {
    const shapeMesh = new THREE.Object3D();
    shapeMesh.matrixAutoUpdate = false;
    const shadowMesh = new THREE.Object3D();
    shadowMesh.matrixAutoUpdate = false;
    shadowMesh.position.set(3, 0.5, -7);
    shadowMesh.updateMatrix();
    const container = new THREE.Object3D();
    container.matrixAutoUpdate = false;
    container.add(shapeMesh, shadowMesh);
    return {
        container,
        shapeMesh,
        shadowMesh,
        get3DObject: () => container,
        getShapeMesh: () => shapeMesh,
        getShadowMesh: () => shadowMesh,
    };
};

/**
 * World position, refreshed from the ROOT down - a child's own
 * updateMatrixWorld multiplies by a parent matrixWorld that nothing updated,
 * which reads a moved container as a mesh that never moved.
 */
const worldPosition = (object: THREE.Object3D) => {
    let root: THREE.Object3D = object;
    while (root.parent) {
        root = root.parent;
    }
    root.updateMatrixWorld(true);
    return new THREE.Vector3().setFromMatrixPosition(object.matrixWorld);
};

/** A Building with only what the depth sites read. */
const makeBuilding = (camera: THREE.Camera, objectRules: any = {}) => {
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        camera,
        objectRules: { bunker: false, ...objectRules },
        gameObject: {},
    });
    return building;
};

describe('a building anim layer moves its colour sprite, not its shadow', () => {
    test('AC-1 the ranked slot moves the colour mesh towards the camera', () => {
        const camera = makeCamera();
        const layer = makeLayer();
        const anim = napsyaActiveAnim();
        // ActiveAnimZAdjust=-60, no YSort: the only key on the building, so
        // rank +1 - one step TOWARDS the viewer, over the body.
        expect((anim as any).depthRank).toBe(1);

        const before = worldPosition(layer.shapeMesh);
        makeBuilding(camera).applyAnimDepth(layer, anim);

        const moved = worldPosition(layer.shapeMesh).sub(before);
        const expected = new THREE.Vector3(0, 0, 1)
            .applyQuaternion(new THREE.Quaternion().setFromEuler(camera.rotation))
            .multiplyScalar(ANIM_DEPTH_STEP * Math.cos(camera.rotation.y));
        expect(moved.x).toBeCloseTo(expected.x, 6);
        expect(moved.y).toBeCloseTo(expected.y, 6);
        expect(moved.z).toBeCloseTo(expected.z, 6);
        expect(moved.length()).toBeCloseTo(ANIM_DEPTH_STEP * Math.cos(camera.rotation.y), 6);
    });

    test('AC-2 the ranked slot leaves its shadow on the common shadow plane', () => {
        const camera = makeCamera();
        const layer = makeLayer();
        const before = worldPosition(layer.shadowMesh);

        makeBuilding(camera).applyAnimDepth(layer, napsyaActiveAnim());

        const after = worldPosition(layer.shadowMesh);
        expect(after.x).toBeCloseTo(before.x, 6);
        expect(after.y).toBeCloseTo(before.y, 6);
        expect(after.z).toBeCloseTo(before.z, 6);
    });

    test('AC-2 a renderable with no shadow half is still moved', () => {
        // applyAnimDepth also gets renderables that are not ShpRenderable and
        // ShpRenderables built without a shadow, where get3DObject() IS the
        // colour mesh; the shadow accessor is guarded, not assumed.
        const camera = makeCamera();
        const mesh = new THREE.Object3D();
        mesh.matrixAutoUpdate = false;
        const renderable = { get3DObject: () => mesh };

        makeBuilding(camera).applyAnimDepth(renderable, napsyaActiveAnim());

        expect(worldPosition(mesh).length()).toBeCloseTo(
            ANIM_DEPTH_STEP * Math.cos(camera.rotation.y),
            6,
        );
    });

    test('an unranked slot moves nothing at all', () => {
        const camera = makeCamera();
        const layer = makeLayer();
        makeBuilding(camera).applyAnimDepth(layer, { depthRank: 0 });
        expect(worldPosition(layer.shapeMesh).length()).toBe(0);
        expect(worldPosition(layer.shadowMesh)).toEqual(new THREE.Vector3(3, 0.5, -7));
    });
});

describe('TurretAnimZAdjust goes through the same depth helper', () => {
    /**
     * Drives the real createTurretObject SHP branch with no turret image found:
     * the container the depth site translates is built either way, and it is
     * the only thing that site moves.
     */
    const buildTurret = (camera: THREE.Camera, turretAnimZAdjust: number, turretAnimY: number) => {
        const building = makeBuilding(camera, {
            turret: true,
            turretAnim: 'GTGCAN',
            turretAnimIsVoxel: false,
            turretAnimX: 0,
            turretAnimY,
            turretAnimZAdjust,
        });
        Object.assign(building, {
            objectArt: { useTheaterExtension: false },
            palette: new Palette(new Array(768).fill(0)),
            paletteRemaps: [],
            useSpriteBatching: false,
            imageFinder: { find: () => undefined },
        });
        return building.createTurretObject({ x: 0, y: 0 }, { x: 0, y: 0 });
    };

    /** The site's own depth expression, in world units. */
    const turretDepth = (camera: THREE.Camera, zAdjust: number, y: number) =>
        -(zAdjust + y / Math.cos(camera.rotation.y)) * Coords.ISO_WORLD_SCALE;

    test('AC-3 the turret is moved by TurretAnimZAdjust, towards the camera', () => {
        const camera = makeCamera();
        const { turret } = buildTurret(camera, -20, 12);

        // What applyArtDepth does with that depth, derived independently.
        const expected = new THREE.Vector3(0, 0, 1)
            .applyQuaternion(new THREE.Quaternion().setFromEuler(camera.rotation))
            .multiplyScalar(turretDepth(camera, -20, 12) * Math.cos(camera.rotation.y));
        const moved = worldPosition(turret);
        expect(moved.x).toBeCloseTo(expected.x, 6);
        expect(moved.y).toBeCloseTo(expected.y, 6);
        expect(moved.z).toBeCloseTo(expected.z, 6);
        // A negative ZAdjust is towards the viewer, as everywhere else.
        expect(turretDepth(camera, -20, 0)).toBeGreaterThan(0);
    });

    test('AC-3 a turret declaring no depth keys is left exactly where it was', () => {
        const camera = makeCamera();
        const { turret } = buildTurret(camera, 0, 0);
        expect(worldPosition(turret).length()).toBe(0);
        expect(turret.matrix.equals(new THREE.Matrix4())).toBe(true);
    });
});

describe('the layer shape the shadow cancellation depends on', () => {
    /**
     * applyArtDepth cancels a parent translation with an equal and opposite
     * child one, which is exact only because ShpRenderable.create3DObject
     * (ShpRenderable.ts:100-121) hangs the shadow mesh as a DIRECT child of a
     * container at identity rotation and unit scale; a container that rotated
     * or scaled its children would make the cancellation an approximation.
     *
     * Built from stub builders rather than ShpRenderable.factory: a real
     * ShpBuilder.build() needs a palette texture, and that path dies headless
     * in CanvasUtils.canvasFromRgbaImageData ("document is not defined"). The
     * container assembly under test is the real one; only the two meshes handed
     * to it are stand-ins.
     */
    test('AC-2 the shadow mesh is a direct child of an untransformed container', () => {
        const shapeMesh = new THREE.Object3D();
        const shadowMesh = new THREE.Object3D();
        const builder: any = { build: () => shapeMesh };
        const shadowRenderable: any = {
            create3DObject: () => { },
            get3DObject: () => shadowMesh,
        };
        const renderable = new ShpRenderable(builder, shadowRenderable);

        renderable.create3DObject();
        const container = renderable.get3DObject()!;

        expect(renderable.getShapeMesh()).toBe(shapeMesh);
        expect(renderable.getShadowMesh()).toBe(shadowMesh);
        expect(container).not.toBe(shadowMesh);
        expect(shadowMesh.parent).toBe(container);
        expect(shapeMesh.parent).toBe(container);
        expect(container.rotation.x).toBe(0);
        expect(container.rotation.y).toBe(0);
        expect(container.rotation.z).toBe(0);
        expect(container.scale.equals(new THREE.Vector3(1, 1, 1))).toBe(true);
    });
});

describe('AC-4 a sprite geometry is identified by the atlas frame it draws', () => {
    // getSpriteGeometryOptions adds frameOffset to frameNo before BOTH
    // getImage and atlas.getTextureArea (ShpBuilder.ts:145-146), so the SUM is
    // the geometry's identity and getGeometryCacheKey has to key on the sum.
    // Nothing is broken here; the test exists so nobody "fixes" that key into a
    // collision - two layers of one building drawing the same atlas frame from
    // different frameOffsets would then get two geometries, or worse, two
    // different frames would collide on one.
    const makeShp = () => ({
        numImages: 12,
        width: 6,
        height: 6,
        getImage(frameNo: number) {
            const width = 4 + (frameNo % 3);
            return {
                x: frameNo,
                y: 0,
                width,
                height: 4,
                imageData: new Uint8Array(width * 4).fill(frameNo + 1),
            };
        },
    });

    /** A builder over `shpFile` at `frameOffset`, with its atlas prepared. */
    const builderAt = (shpFile: any, frameOffset: number) => {
        const builder: any = new ShpBuilder(
            shpFile,
            new Palette(new Array(768).fill(0)),
            new THREE.OrthographicCamera(-1, 1, 1, -1),
            Coords.ISO_WORLD_SCALE,
        );
        builder.setSize(shpFile);
        builder.setOffset({ x: 0, y: 0 });
        builder.setFrameOffset(frameOffset);
        // build() would need a palette texture, i.e. a canvas; the atlas alone
        // is what the geometry identity is read from.
        builder.initTexture();
        return builder;
    };

    test('two builders drawing atlas frame 8 share one cached geometry', () => {
        const shpFile = makeShp();
        const a = builderAt(shpFile, 3);
        const b = builderAt(shpFile, 8);
        // Same atlas frame: 3 + 5 = 8 + 0.
        expect(a.getSpriteGeometryOptions(5).textureArea)
            .toBe(b.getSpriteGeometryOptions(0).textureArea);
        expect(a.getGeometryCacheKey(5)).toBe(b.getGeometryCacheKey(0));
    });

    test('two builders drawing different atlas frames do not', () => {
        const shpFile = makeShp();
        const a = builderAt(shpFile, 3);
        expect(a.getSpriteGeometryOptions(5).textureArea)
            .not.toBe(a.getSpriteGeometryOptions(6).textureArea);
        expect(a.getGeometryCacheKey(5)).not.toBe(a.getGeometryCacheKey(6));
    });
});
