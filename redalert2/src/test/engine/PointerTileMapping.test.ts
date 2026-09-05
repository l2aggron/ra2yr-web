// The pointer-to-tile mapping has to agree with the camera that actually draws
// the tiles, at every zoom and pan the engine can reach. MapTileIntersectHelper
// does not go through the camera -- it inverts the iso projection by hand -- so
// this pins its answer against the camera's own unprojection onto the ground
// plane, which is the same path RaycastHelper takes for units.
import '@/game/gameobject/trait/HarvesterTrait';
import { beforeEach, describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { IsoCoords } from '@/engine/IsoCoords';
import { Coords } from '@/game/Coords';
import { MapTileIntersectHelper } from '@/engine/util/MapTileIntersectHelper';
import { WorldScene } from '@/engine/renderable/WorldScene';
import { ShadowQuality } from '@/engine/renderable/entity/unit/ShadowQuality';
import { Renderer } from '@/engine/gfx/Renderer';
import { BoxedVar } from '@/util/BoxedVar';
import { PerformanceOptions } from '@/performance/PerformanceOptions';
import { attachPerformanceOptions, resetPerformanceTelemetry } from '@/performance/PerformanceRuntime';

const VIEWPORT = { x: 0, y: 0, width: 800, height: 600 };
// Wide enough that even a wrong mapping lands on a real tile rather than on the
// "out of range" early return, so a failure reads as the wrong tile.
const MAP_RADIUS = 48;
// Screen sample grid, as a fraction of the viewport. The zoom error is
// |point - viewport centre| x (zoom - 1), i.e. zero in the middle and largest at
// the edges, so the edges are the samples that matter. The steps are uneven on
// purpose: an evenly spaced grid lands every sample on the same fractional
// position inside its tile, so one unlucky pan skips the whole grid at once.
const SAMPLE_FRACTIONS_X = [0.05, 0.19, 0.33, 0.5, 0.66, 0.81, 0.95];
const SAMPLE_FRACTIONS_Y = [0.05, 0.22, 0.36, 0.5, 0.63, 0.79, 0.95];
// A pointer this close to a tile edge is one float wobble away from the
// neighbouring tile, and the helper decides it by a triangle containment test
// rather than by a floor(). Samples inside the band are skipped rather than
// asserted on.
const EDGE_BAND = 0.05;
// Sub-pixel: what the tile-centre check below compares in. Half a device pixel
// of pan snap is 0.5 / (zoom x ratio) pan units -- far below the 0.05-tile edge
// band the tile-identity checks skip, so only a pixel comparison can see it.
// The camera projection carries float noise of order 1e-9 px, not 1e-2.
const CENTRE_TOLERANCE_PX = 0.02;
// Both branches of MapTileIntersectHelper.intersectTilesByScreenPos. The
// optimized one is the PerformanceOptions default; the legacy one is
// user-selectable and got the same edit, so the matrix runs over both.
const HIT_TEST_PATHS = [
    { label: 'optimized hit test', optimized: true },
    { label: 'legacy hit test', optimized: false },
];

interface Tile {
    rx: number;
    ry: number;
    z: number;
}

function createFlatMap(radius: number) {
    const tiles = new Map<string, Tile>();
    for (let x = -radius; x <= radius; x += 1) {
        for (let y = -radius; y <= radius; y += 1) {
            tiles.set(`${x},${y}`, { rx: x, ry: y, z: 0 });
        }
    }
    return {
        tiles: {
            getByMapCoords: (x: number, y: number) => tiles.get(`${x},${y}`),
        },
    };
}

/**
 * A scene panned and zoomed exactly the way WorldScene.update() does it each
 * frame, so the camera under test is the camera the game draws with. Free
 * camera, because the wheel's own bounds would clamp a zoom below 1 away.
 */
function createScene(pan: { x: number; y: number; }, zoom: number, viewport = VIEWPORT): WorldScene {
    const scene = WorldScene.factory({ ...viewport }, new BoxedVar(true), new BoxedVar(ShadowQuality.Off));
    scene.cameraPan.setPan({ ...pan });
    scene.cameraZoom.setZoom(zoom);
    scene.updateCamera(scene.cameraPan.getPan(), scene.cameraZoom.getZoom());
    return scene;
}

const groundNormalPoint = new THREE.Vector3();
const groundDirection = new THREE.Vector3();

/**
 * The ground point the camera draws under a screen point: unproject the pointer
 * onto the near plane and follow the (orthographic, so constant) view direction
 * down to y = 0. World x/z are leptons, so the tile is the floor of each over
 * LEPTONS_PER_TILE.
 */
function groundTileUnderPointer(scene: WorldScene, point: { x: number; y: number; }) {
    const viewport = scene.viewport;
    const camera = scene.camera;
    groundNormalPoint
        .set(((point.x - viewport.x) / viewport.width) * 2 - 1, 1 - 2 * ((point.y - viewport.y) / viewport.height), -1)
        .unproject(camera);
    camera.getWorldDirection(groundDirection);
    groundNormalPoint.addScaledVector(groundDirection, -groundNormalPoint.y / groundDirection.y);
    return {
        x: groundNormalPoint.x / Coords.LEPTONS_PER_TILE,
        y: groundNormalPoint.z / Coords.LEPTONS_PER_TILE,
    };
}

function nearTileEdge(value: number): boolean {
    const fraction = value - Math.floor(value);
    return fraction < EDGE_BAND || fraction > 1 - EDGE_BAND;
}

function samplePoints(viewport = VIEWPORT) {
    const points: { x: number; y: number; }[] = [];
    for (const fx of SAMPLE_FRACTIONS_X) {
        for (const fy of SAMPLE_FRACTIONS_Y) {
            points.push({
                x: viewport.x + fx * viewport.width,
                y: viewport.y + fy * viewport.height,
            });
        }
    }
    return points;
}

/**
 * Every sampled pointer, as "screen point -> tile the helper picked", against
 * the same list built from the camera. Comparing whole lists rather than
 * asserting per point makes the failure name every diverging sample at once.
 */
function compareMappings(pan: { x: number; y: number; }, zoom: number) {
    const scene = createScene(pan, zoom);
    const helper = new MapTileIntersectHelper(createFlatMap(MAP_RADIUS) as any, scene as any);
    // A zoom the device grid rounded away would silently weaken the case.
    expect(scene.cameraZoom.getZoom()).toBe(zoom);
    const actual: string[] = [];
    const expected: string[] = [];
    for (const point of samplePoints()) {
        const ground = groundTileUnderPointer(scene, point);
        if (nearTileEdge(ground.x) || nearTileEdge(ground.y)) {
            continue;
        }
        const tile = helper.getTileAtScreenPoint(point);
        const label = `(${point.x},${point.y})`;
        actual.push(`${label} -> ${tile ? `${tile.rx},${tile.ry}` : 'none'}`);
        expected.push(`${label} -> ${Math.floor(ground.x)},${Math.floor(ground.y)}`);
    }
    return { actual, expected };
}

// Zoom 1 and its two neighbours on the SPEC-PX-8 device lattice at pixel ratio
// 1 (zoomOnDeviceGrid quantises to k / (15 x ratio)), plus the wheel maximum.
const ZOOMS = [
    { label: 'zoom 1', zoom: 1 },
    { label: 'zoom 14/15 (one lattice step out)', zoom: 14 / 15 },
    { label: 'zoom 16/15 (one lattice step in)', zoom: 16 / 15 },
    { label: 'zoom 2 (wheel maximum)', zoom: 2 },
];
const PANS = [
    { label: 'integral pan', pan: { x: 120, y: 84 } },
    { label: 'fractional pan', pan: { x: 137.37, y: -55.19 } },
];

beforeEach(() => {
    attachPerformanceOptions(new PerformanceOptions());
    resetPerformanceTelemetry();
    (globalThis as any).window = { THREE };
    IsoCoords.init({ x: 0, y: 0 });
    Renderer.activePixelRatio = 1;
});

/** Selects which branch of intersectTilesByScreenPos the helper takes. */
function useHitTestPath(optimized: boolean): void {
    const options = new PerformanceOptions();
    options.mapTileHitTest.value = optimized;
    attachPerformanceOptions(options);
    resetPerformanceTelemetry();
}

describe('pointer to tile mapping (AC-7)', () => {
    for (const { label: pathLabel, optimized } of HIT_TEST_PATHS) {
        for (const { label: zoomLabel, zoom } of ZOOMS) {
            for (const { label: panLabel, pan } of PANS) {
                test(`picks the tile the camera draws under the pointer -- ${pathLabel}, ${zoomLabel}, ${panLabel}`, () => {
                    useHitTestPath(optimized);
                    const { actual, expected } = compareMappings(pan, zoom);
                    expect(actual.length).toBeGreaterThan(20);
                    expect(actual).toEqual(expected);
                });
            }
        }

        test(`holds on a fractional pixel ratio, where the applied pan is snapped to device pixels -- ${pathLabel}`, () => {
            useHitTestPath(optimized);
            Renderer.activePixelRatio = 1.25;
            const { actual, expected } = compareMappings({ x: 137.37, y: -55.19 }, 16 / 15);
            expect(actual.length).toBeGreaterThan(20);
            expect(actual).toEqual(expected);
        });
    }
});

// AC-12: Native pixel scale at UI scale 1 is zoom 1, pixel ratio 1, and the pan
// the scroll handlers produce there is integral. The tiles below were captured
// from the mapping as it stood before the zoom term was introduced; they are
// literals, not a re-derivation, so any change to that configuration fails here.
const NATIVE_BASELINE = [
    '(40,30) -> -11,-3',
    '(40,132) -> -7,1',
    '(40,300) -> -2,6',
    '(40,378) -> 1,9',
    '(40,474) -> 4,12',
    '(40,570) -> 7,15',
    '(152,30) -> -9,-5',
    '(152,132) -> -5,-1',
    '(152,216) -> -3,2',
    '(152,300) -> 0,4',
    '(152,378) -> 3,7',
    '(152,474) -> 6,10',
    '(152,570) -> 9,13',
    '(264,30) -> -7,-6',
    '(264,132) -> -4,-3',
    '(264,216) -> -1,0',
    '(264,300) -> 2,3',
    '(264,378) -> 5,5',
    '(264,474) -> 8,8',
    '(264,570) -> 11,12',
    '(400,30) -> -5,-9',
    '(400,132) -> -1,-5',
    '(400,300) -> 4,0',
    '(400,378) -> 7,3',
    '(400,474) -> 10,6',
    '(400,570) -> 13,9',
    '(528,30) -> -3,-11',
    '(528,132) -> 1,-7',
    '(528,216) -> 4,-5',
    '(528,300) -> 6,-2',
    '(528,378) -> 9,1',
    '(528,474) -> 12,4',
    '(528,570) -> 15,7',
    '(648,30) -> -1,-13',
    '(648,132) -> 3,-9',
    '(648,216) -> 6,-7',
    '(648,300) -> 8,-4',
    '(648,378) -> 11,-1',
    '(648,474) -> 14,2',
    '(648,570) -> 17,5',
    '(760,30) -> 1,-15',
    '(760,132) -> 5,-11',
    '(760,300) -> 10,-6',
    '(760,378) -> 13,-3',
    '(760,474) -> 16,0',
    '(760,570) -> 19,3',
];

describe('pointer to tile mapping (AC-12)', () => {
    test('is unchanged at Native pixel scale, UI scale 1, integral pan', () => {
        const { actual } = compareMappings({ x: 120, y: 84 }, 1);
        expect(actual).toEqual(NATIVE_BASELINE);
    });
});

/**
 * Where the camera draws a tile centre: the tile's world position projected
 * through `scene.camera`, mapped into viewport pixels exactly the way
 * WorldViewportHelper does it. This is the independent reference for the
 * forward map -- it reads the camera's own matrices and never touches
 * getSnappedPan().
 */
function tileCentreFromCamera(scene: WorldScene, tile: Tile) {
    const world = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
    const projected = new THREE.Vector3(world.x, world.y, world.z).project(scene.camera);
    const viewport = scene.viewport;
    return {
        x: viewport.x + ((projected.x + 1) / 2) * viewport.width,
        y: viewport.y + ((1 - projected.y) / 2) * viewport.height,
    };
}

// AC-8: the drawn pan, not the stored one. The camera translates by
// snapPanToDevicePixels(pan, zoom), so screen-space arithmetic done outside the
// camera has to take the same snapped pan -- that is what
// WorldScene.getSnappedPan() exists for. The tile-identity checks above cannot
// see this half of the fix: the snap moves the scene by at most half a device
// pixel (~0.003 tiles) and they skip everything within EDGE_BAND = 0.05 tiles
// of an edge, 15x larger. So this compares PIXELS: the helper's tile centre
// against the camera's projection of the same tile centre, at a fractional pan
// and a fractional pixel ratio chosen so the snap really moves the pan.
describe('tile centre vs the camera projection (AC-8)', () => {
    const SNAP_PAN = { x: 137.37, y: -55.19 };
    const SNAP_ZOOM = 16 / 15;
    const SNAP_RATIO = 1.25;

    test('the pan the helper maps with is the pan the camera applied', () => {
        Renderer.activePixelRatio = SNAP_RATIO;
        const scene = createScene(SNAP_PAN, SNAP_ZOOM);
        const stored = scene.cameraPan.getPan();
        const drawn = scene.getSnappedPan();
        // Guard against the check going vacuous: if the snap did not move the
        // pan, the two formulas agree and this configuration proves nothing.
        const movedX = Math.abs(stored.x - drawn.x) * SNAP_ZOOM;
        const movedY = Math.abs(stored.y - drawn.y) * SNAP_ZOOM;
        expect(movedX).toBeGreaterThan(4 * CENTRE_TOLERANCE_PX);
        expect(movedY).toBeGreaterThan(4 * CENTRE_TOLERANCE_PX);
        // ... and the snapped pan really is a whole number of device pixels.
        const snap = SNAP_ZOOM * SNAP_RATIO;
        expect(Math.abs(drawn.x * snap - Math.round(drawn.x * snap))).toBeLessThan(1e-9);
        expect(Math.abs(drawn.y * snap - Math.round(drawn.y * snap))).toBeLessThan(1e-9);
    });

    // The other half of the same claim, read straight off the camera: undo
    // WorldScene.updateCamera's translation (position projected onto the view
    // basis, scaled back by the frustum extent over the viewport) and the pan
    // that comes back must be the snapped one. This is the inversion
    // e2e/scenarios/scroll-pointer-drift.mjs uses for its AC-3 numbers, so it is
    // pinned here rather than only in a browser.
    test('the camera really translated by the snapped pan, not by the stored one', () => {
        Renderer.activePixelRatio = SNAP_RATIO;
        const scene = createScene(SNAP_PAN, SNAP_ZOOM);
        const camera = scene.camera;
        const elements = camera.matrix.elements;
        const position = camera.position;
        const alongRight = position.x * elements[0] + position.y * elements[1] + position.z * elements[2];
        const alongUp = position.x * elements[4] + position.y * elements[5] + position.z * elements[6];
        const fromCamera = {
            x: (alongRight * scene.viewport.width) / (camera.right - camera.left),
            y: -(alongUp * scene.viewport.height) / (camera.top - camera.bottom),
        };
        const drawn = scene.getSnappedPan();
        const stored = scene.cameraPan.getPan();
        // Not vacuous: the two candidate answers are 0.12 / 0.31 pan units apart
        // here, and the tolerance is 1e-6.
        expect(Math.abs(stored.x - drawn.x)).toBeGreaterThan(1e-3);
        expect(Math.abs(stored.y - drawn.y)).toBeGreaterThan(1e-3);
        expect(Math.abs(fromCamera.x - drawn.x)).toBeLessThan(1e-6);
        expect(Math.abs(fromCamera.y - drawn.y)).toBeLessThan(1e-6);
    });

    test('the helper draws a tile centre where the camera projects it, to a sub-pixel', () => {
        Renderer.activePixelRatio = SNAP_RATIO;
        const scene = createScene(SNAP_PAN, SNAP_ZOOM);
        const helper = new MapTileIntersectHelper(createFlatMap(MAP_RADIUS) as any, scene as any);
        const offenders: string[] = [];
        let checked = 0;
        for (const point of samplePoints()) {
            const tile = helper.getTileAtScreenPoint(point);
            if (!tile) {
                continue;
            }
            checked += 1;
            const fromHelper = helper.getTileCenterScreenPoint(tile);
            const fromCamera = tileCentreFromCamera(scene, tile);
            const dx = fromHelper.x - fromCamera.x;
            const dy = fromHelper.y - fromCamera.y;
            if (Math.hypot(dx, dy) > CENTRE_TOLERANCE_PX) {
                offenders.push(`tile ${tile.rx},${tile.ry}: off by ${dx.toFixed(4)},${dy.toFixed(4)} px`);
            }
        }
        expect(checked).toBeGreaterThan(20);
        expect(offenders).toEqual([]);
    });
});

// The world viewport sits at 0,0 today (Application.getViewportRect pins it
// there), so an inverse that forgets viewport.x round-trips correctly by
// accident. The pointer objects the helper is handed are the same ones
// RaycastHelper unprojects after subtracting viewport.x, and WorldSound probes
// the centre as viewport.x + width / 2, so the incoming point is in
// origin-inclusive screen space -- which is what this pins, at an origin the
// arithmetic cannot ignore.
describe('pointer to tile mapping with an offset world viewport', () => {
    const OFFSET_VIEWPORT = { x: 137, y: 61, width: 800, height: 600 };

    for (const { label: pathLabel, optimized } of HIT_TEST_PATHS) {
        test(`the viewport origin is subtracted, not left as a residual -- ${pathLabel}`, () => {
            useHitTestPath(optimized);
            const scene = createScene({ x: 120, y: 84 }, 2, OFFSET_VIEWPORT);
            const helper = new MapTileIntersectHelper(createFlatMap(MAP_RADIUS) as any, scene as any);
            const actual: string[] = [];
            const expected: string[] = [];
            for (const point of samplePoints(OFFSET_VIEWPORT)) {
                const ground = groundTileUnderPointer(scene, point);
                if (nearTileEdge(ground.x) || nearTileEdge(ground.y)) {
                    continue;
                }
                const tile = helper.getTileAtScreenPoint(point);
                const label = `(${point.x},${point.y})`;
                actual.push(`${label} -> ${tile ? `${tile.rx},${tile.ry}` : 'none'}`);
                expected.push(`${label} -> ${Math.floor(ground.x)},${Math.floor(ground.y)}`);
            }
            expect(actual.length).toBeGreaterThan(20);
            expect(actual).toEqual(expected);
        });
    }
});
