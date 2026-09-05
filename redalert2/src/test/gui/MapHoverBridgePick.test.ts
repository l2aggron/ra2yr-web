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

        test(`the accept tolerance is in drawn screen pixels, not a zoom-1 distance -- ${label}`, () => {
            const { map } = createBridgeMap(MAP_RADIUS, bridgeTile);
            const scene = createScene(pan, zoom);
            const handler = createHandler(scene, map);
            const drawn = deckCentreFromCamera(scene, bridgeTile);
            // One tile step of (+1,+1) is straight DOWN the screen, and the deck's
            // drawn centre coincides with the projected centre of the ground cell
            // it is drawn over -- so this step is exactly the width of the ground
            // cell the deck owns, in drawn pixels (30px at zoom 1, 60px at zoom 2).
            const step = deckCentreFromCamera(scene, { rx: bridgeTile.rx + 1, ry: bridgeTile.ry + 1, z: 0 }).y - drawn.y;
            // Inside that cell the deck still wins; past its far edge the ground
            // is nearer and the deck is dropped. The offsets are fractions of a
            // DRAWN cell, so at zoom 2 they are twice the pixel count -- a handler
            // comparing zoom-1 pixels misses the deck by hundreds of px there.
            // This replaces an assertion on MAX_BRIDGE_PICK_DISTANCE's 72px ring:
            // since the deck must now also be at least as close as the ground
            // tile's own centre, and no pointer is ever more than half a cell from
            // that centre on flat ground, the 72px ring is unreachable here. The
            // constant survives in the handler as the bound for pointers with no
            // ground tile under them (map edge, void).
            const inside = { x: drawn.x, y: drawn.y + step * 0.3 };
            const outside = { x: drawn.x, y: drawn.y + step * 0.7 };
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

// The seam cell: an ordinary ground cell one step beyond a high-bridge head,
// standing at the deck plane (the bank the bridge lands on) and carrying no
// bridge overlay. Picking by screen proximity alone retargets it onto the deck
// one cell up-span, so a move order there drives onto the bridge instead of the
// bank. Measured live on grinder.map (deck elevation 4, span along ry, zooms
// 1.267 and 2): at the seam pixel the pointer is 1px from the GROUND tile's own
// projected centre and 37-39px from the picked deck's drawn centre -- inside
// MAX_BRIDGE_PICK_DISTANCE, so the deck won. This harness reproduces those
// numbers: dGround 0.0 against dDeck 33.5 (zoom 1) / 67.1 (zoom 2).
const SPAN_RX = 3;
const HEAD_RY = 1;
const SPAN_START_RY = -4;

/**
 * A high span along ry at SPAN_RX, ry in [SPAN_START_RY..HEAD_RY], with the far
 * bank (ry > HEAD_RY) raised to the deck elevation -- the geometry that makes
 * the seam cell project exactly where the pointer is.
 */
function createBridgeSpanMap(radius: number) {
    const tiles = new Map<string, Tile>();
    for (let x = -radius; x <= radius; x += 1) {
        for (let y = -radius; y <= radius; y += 1) {
            tiles.set(`${x},${y}`, { rx: x, ry: y, z: y > HEAD_RY ? BRIDGE_ELEVATION : 0 });
        }
    }
    const bridge = {
        tileElevation: BRIDGE_ELEVATION,
        isHighBridge: () => true,
        isBridge: () => true,
        isOverlay: () => true,
    };
    const isBridge = (tile: Tile) => tile.rx === SPAN_RX && tile.ry >= SPAN_START_RY && tile.ry <= HEAD_RY;
    return {
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => tiles.get(`${x},${y}`) },
            tileOccupation: {
                getBridgeOnTile: (tile: Tile | undefined) => (tile && isBridge(tile) ? bridge : undefined),
                calculateTilesForGameObject: () => [],
            },
        },
        bridge,
    };
}

/** Where the camera draws a tile's own surface centre, in viewport pixels. */
function groundCentreFromCamera(scene: WorldScene, tile: Tile) {
    const world = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
    const projected = new THREE.Vector3(world.x, world.y, world.z).project(scene.camera);
    const viewport = scene.viewport;
    return {
        x: viewport.x + ((projected.x + 1) / 2) * viewport.width,
        y: viewport.y + ((1 - projected.y) / 2) * viewport.height,
    };
}

describe('a high bridge deck only wins where it is at least as close as the ground (AC-1)', () => {
    test('a bank cell level with the deck is not picked as a deck', () => {
        const seam: Tile = { rx: SPAN_RX, ry: HEAD_RY + 1, z: BRIDGE_ELEVATION };
        const observed = ZOOMS.map(({ label, zoom }) => {
            const { map } = createBridgeSpanMap(MAP_RADIUS);
            const scene = createScene({ x: 96, y: 48 }, zoom);
            const handler = createHandler(scene, map);
            handler.update(groundCentreFromCamera(scene, seam), true);
            const hover = handler.getCurrentHover();
            return `${label}: ${hover?.bridgeTile ? `${hover.bridgeTile.rx},${hover.bridgeTile.ry}` : 'none'}`;
        });
        expect(observed).toEqual(ZOOMS.map(({ label }) => `${label}: none`));
    });

    test('the deck itself is still picked all along the span', () => {
        const deckCells: Tile[] = [
            { rx: SPAN_RX, ry: HEAD_RY, z: 0 },
            { rx: SPAN_RX, ry: -2, z: 0 },
            { rx: SPAN_RX, ry: SPAN_START_RY, z: 0 },
        ];
        // Sampling only exact deck centres pins nothing about the rest of the
        // sprite: the tie-break compares the deck's drawn centre against the
        // ground centre it coincides with, so an off-centre pixel is where the
        // two distances could come apart. These fractions are of the cell's own
        // two basis vectors (|a| and |b| under 0.5 is inside the diamond), so
        // they are off-centre along BOTH axes and still inside the cell.
        const OFF_CENTRE: Array<[number, number]> = [[0, 0], [0.3, 0.3], [-0.35, 0.2]];
        const observed: string[] = [];
        const expected: string[] = [];
        for (const { label, zoom } of ZOOMS) {
            const { map } = createBridgeSpanMap(MAP_RADIUS);
            const scene = createScene({ x: 96, y: 48 }, zoom);
            const handler = createHandler(scene, map);
            for (const cell of deckCells) {
                const centre = deckCentreFromCamera(scene, cell);
                const alongRx = deckCentreFromCamera(scene, { ...cell, rx: cell.rx + 1 });
                const alongRy = deckCentreFromCamera(scene, { ...cell, ry: cell.ry + 1 });
                for (const [a, b] of OFF_CENTRE) {
                    const pointer = {
                        x: centre.x + a * (alongRx.x - centre.x) + b * (alongRy.x - centre.x),
                        y: centre.y + a * (alongRx.y - centre.y) + b * (alongRy.y - centre.y),
                    };
                    handler.update(pointer, true);
                    const hover = handler.getCurrentHover();
                    observed.push(`${label} ${cell.rx},${cell.ry} +(${a},${b}): ${hover?.bridgeTile ? `${hover.bridgeTile.rx},${hover.bridgeTile.ry}` : 'none'}`);
                    expected.push(`${label} ${cell.rx},${cell.ry} +(${a},${b}): ${cell.rx},${cell.ry}`);
                }
            }
        }
        expect(observed).toEqual(expected);
    });
});

// With the tie-break in place the accept region is the one ground diamond under
// the deck's drawn centre, so MAX_BRIDGE_PICK_DISTANCE can only decide a pick
// where `getTileAtScreenPoint` returns NOTHING -- a deck drawn over the void at
// a map edge or a hole, where `currentHoverTile = groundTile ?? bridgeTile` uses
// the deck itself. That branch is live and this is what exercises it.
//
// The void here is the diagonal strip of cells the deck's sprite is drawn over:
// a high deck is drawn where the ground cell 2 steps up-span projects (elevation
// 4 = two (+1,+1) steps), so removing the strip of sums around it leaves the
// whole sprite standing over nothing while the deck's OWN cell still exists.
const VOID_SUM_OFFSETS = [-2, -3, -4];

function createVoidedDeckMap(radius: number, deckTile: { rx: number; ry: number; }) {
    const voidSums = new Set(VOID_SUM_OFFSETS.map((d) => deckTile.rx + deckTile.ry + d));
    const tiles = new Map<string, Tile>();
    for (let x = -radius; x <= radius; x += 1) {
        for (let y = -radius; y <= radius; y += 1) {
            const isDeck = x === deckTile.rx && y === deckTile.ry;
            if (voidSums.has(x + y) && !isDeck) {
                continue;
            }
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
                    tile && tile.rx === deckTile.rx && tile.ry === deckTile.ry ? bridge : undefined,
                calculateTilesForGameObject: () => [],
            },
        },
    };
}

describe('over the void the 72px bound is what decides the deck pick (AC-8)', () => {
    const deckTile = { rx: 3, ry: -2, z: 0 };
    // Horizontal offsets from the deck's drawn centre, in DRAWN pixels: a
    // sideways move keeps the pointer over the same voided diagonal, so there is
    // no ground tile at either of them and only the bound can differ. Verified
    // with the bound temporarily raised to 500: the deck is still collected as a
    // candidate at 80px, so 'none' there is the bound refusing it and not a
    // candidate that was never gathered.
    const OFFSETS = [
        { label: 'inside the bound (50px)', dx: 50, picked: true },
        { label: 'outside the bound (80px)', dx: 80, picked: false },
    ];

    test('a deck standing over no ground is picked within the bound and dropped past it', () => {
        const observed: string[] = [];
        const expected: string[] = [];
        for (const { label: zoomLabel, zoom } of ZOOMS) {
            const { map } = createVoidedDeckMap(MAP_RADIUS, deckTile);
            const scene = createScene({ x: 96, y: 48 }, zoom);
            const handler = createHandler(scene, map);
            const helper = new MapTileIntersectHelper(map as any, scene as any);
            const centre = deckCentreFromCamera(scene, deckTile);
            for (const { label, dx, picked } of OFFSETS) {
                const pointer = { x: centre.x + dx, y: centre.y };
                handler.update(pointer, true);
                const hover = handler.getCurrentHover();
                const ground = helper.getTileAtScreenPoint(pointer);
                observed.push(`${zoomLabel} ${label}: ground ${ground ? `${ground.rx},${ground.ry}` : 'none'}`
                    + `, bridge ${hover?.bridgeTile ? `${hover.bridgeTile.rx},${hover.bridgeTile.ry}` : 'none'}`
                    + `, hover ${hover?.tile ? `${hover.tile.rx},${hover.tile.ry}` : 'none'}`);
                // The ground must be absent at BOTH offsets, or the case is not
                // exercising the branch it claims to.
                expected.push(`${zoomLabel} ${label}: ground none`
                    + `, bridge ${picked ? `${deckTile.rx},${deckTile.ry}` : 'none'}`
                    + `, hover ${picked ? `${deckTile.rx},${deckTile.ry}` : 'none'}`);
            }
        }
        expect(observed).toEqual(expected);
    });
});
