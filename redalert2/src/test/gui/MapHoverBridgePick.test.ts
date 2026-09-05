// MapHoverHandler picks a high bridge deck by comparing the POINTER, which is in
// real screen pixels, against MapTileIntersectHelper.getTileCenterScreenPoint(),
// and accepts the closest within MAX_BRIDGE_PICK_DISTANCE. Before the pointer
// inverse carried the zoom term the tile centre came back in zoom-1 pixels, so
// the two operands were in different units at any zoom != 1 and the constant
// meant nothing there. It is now 72 DRAWN screen pixels at every zoom -- this
// pins that unit at zoom 2, where a zoom-1 centre would be off by hundreds of
// pixels.
//
// Ground truth for "where the deck is drawn" is the camera: the deck's world
// position projected through scene.camera, never the helper being exercised.
import '@/game/gameobject/trait/HarvesterTrait';
import { beforeEach, describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { IsoCoords } from '@/engine/IsoCoords';
import { Coords } from '@/game/Coords';
import { MapTileIntersectHelper } from '@/engine/util/MapTileIntersectHelper';
import { MapHoverHandler } from '@/gui/screen/game/worldInteraction/MapHoverHandler';
import { WorldScene } from '@/engine/renderable/WorldScene';
import { ShadowQuality } from '@/engine/renderable/entity/unit/ShadowQuality';
import { Renderer } from '@/engine/gfx/Renderer';
import { BoxedVar } from '@/util/BoxedVar';
import { PerformanceOptions } from '@/performance/PerformanceOptions';
import { attachPerformanceOptions, resetPerformanceTelemetry } from '@/performance/PerformanceRuntime';

const VIEWPORT = { x: 0, y: 0, width: 800, height: 600 };
const MAP_RADIUS = 40;
// The deck elevation MapHoverHandler samples for (its loop runs 4..1).
const BRIDGE_ELEVATION = 4;
// MapHoverHandler.MAX_BRIDGE_PICK_DISTANCE, in drawn screen pixels. Private, so
// it is restated here on purpose: this test is what says the two agree.
const MAX_PICK_DISTANCE = 72;

interface Tile { rx: number; ry: number; z: number; }

function createBridgeMap(radius: number, bridgeTile: { rx: number; ry: number; }) {
    const tiles = new Map<string, Tile>();
    for (let x = -radius; x <= radius; x += 1) {
        for (let y = -radius; y <= radius; y += 1) {
            tiles.set(`${x},${y}`, { rx: x, ry: y, z: 0 });
        }
    }
    const bridge = {
        tileElevation: BRIDGE_ELEVATION,
        isHighBridge: () => true,
        isBridge: () => true,
        isOverlay: () => true,
    };
    return {
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => tiles.get(`${x},${y}`) },
            tileOccupation: {
                getBridgeOnTile: (tile: Tile | undefined) =>
                    tile && tile.rx === bridgeTile.rx && tile.ry === bridgeTile.ry ? bridge : undefined,
                calculateTilesForGameObject: () => [],
            },
        },
        bridge,
    };
}

function createScene(pan: { x: number; y: number; }, zoom: number): WorldScene {
    const scene = WorldScene.factory({ ...VIEWPORT }, new BoxedVar(true), new BoxedVar(ShadowQuality.Off));
    scene.cameraPan.setPan({ ...pan });
    scene.cameraZoom.setZoom(zoom);
    scene.updateCamera(scene.cameraPan.getPan(), scene.cameraZoom.getZoom());
    return scene;
}

/** Where the camera draws the deck of a bridge tile, in viewport pixels. */
function deckCentreFromCamera(scene: WorldScene, tile: { rx: number; ry: number; z: number; }) {
    const world = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z + BRIDGE_ELEVATION);
    const projected = new THREE.Vector3(world.x, world.y, world.z).project(scene.camera);
    const viewport = scene.viewport;
    return {
        x: viewport.x + ((projected.x + 1) / 2) * viewport.width,
        y: viewport.y + ((1 - projected.y) / 2) * viewport.height,
    };
}

function createHandler(scene: WorldScene, map: any) {
    const helper = new MapTileIntersectHelper(map as any, scene as any);
    const entityIntersectHelper = { getEntityAtScreenPoint: () => undefined };
    const renderer = { onFrame: { subscribe: () => { }, unsubscribe: () => { } } };
    return new MapHoverHandler(entityIntersectHelper as any, helper as any, map as any, undefined, renderer as any);
}

beforeEach(() => {
    attachPerformanceOptions(new PerformanceOptions());
    resetPerformanceTelemetry();
    (globalThis as any).window = { THREE };
    IsoCoords.init({ x: 0, y: 0 });
    Renderer.activePixelRatio = 1;
});

// Zoom 1 is the configuration the constant was tuned in; zoom 2 is the wheel
// maximum and the one that shows the unit.
const ZOOMS = [
    { label: 'zoom 1', zoom: 1 },
    { label: 'zoom 2 (wheel maximum)', zoom: 2 },
];

describe('high bridge pick distance is in drawn screen pixels (AC-8)', () => {
    for (const { label, zoom } of ZOOMS) {
        const bridgeTile = { rx: 3, ry: -2, z: 0 };
        const pan = { x: 96, y: 48 };

        test(`the deck under the pointer is picked where the camera draws it -- ${label}`, () => {
            const { map } = createBridgeMap(MAP_RADIUS, bridgeTile);
            const scene = createScene(pan, zoom);
            const handler = createHandler(scene, map);
            const drawn = deckCentreFromCamera(scene, bridgeTile);
            handler.update(drawn, true);
            const hover = handler.getCurrentHover();
            expect(hover?.bridgeTile
                ? `${hover.bridgeTile.rx},${hover.bridgeTile.ry}`
                : `none at ${drawn.x.toFixed(1)},${drawn.y.toFixed(1)}`)
                .toBe(`${bridgeTile.rx},${bridgeTile.ry}`);
        });

        test(`the accept radius is ${MAX_PICK_DISTANCE} drawn screen pixels, not a zoom-1 distance -- ${label}`, () => {
            const { map } = createBridgeMap(MAP_RADIUS, bridgeTile);
            const scene = createScene(pan, zoom);
            const handler = createHandler(scene, map);
            const drawn = deckCentreFromCamera(scene, bridgeTile);
            // Straight down the screen: no other bridge tile exists, so the only
            // thing that can reject the pick is the distance gate.
            const inside = { x: drawn.x, y: drawn.y + MAX_PICK_DISTANCE - 6 };
            const outside = { x: drawn.x, y: drawn.y + MAX_PICK_DISTANCE + 6 };
            handler.update(inside, true);
            const insideHover = handler.getCurrentHover();
            handler.update(outside, true);
            const outsideHover = handler.getCurrentHover();
            expect([
                `inside: ${insideHover?.bridgeTile ? `${insideHover.bridgeTile.rx},${insideHover.bridgeTile.ry}` : 'none'}`,
                `outside: ${outsideHover?.bridgeTile ? `${outsideHover.bridgeTile.rx},${outsideHover.bridgeTile.ry}` : 'none'}`,
            ]).toEqual([
                `inside: ${bridgeTile.rx},${bridgeTile.ry}`,
                'outside: none',
            ]);
        });
    }
});
