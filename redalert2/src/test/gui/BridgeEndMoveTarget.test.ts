// The seam cell -- the ordinary ground cell one step beyond a high-bridge head,
// standing at the deck plane and carrying no bridge overlay -- was silently
// retargeted onto the deck: MapHoverHandler picked the deck by screen proximity
// (measured live on grinder.map: 1px to the seam's own projected centre against
// 37-39px to the deck's drawn centre) and DefaultActionHandler prefers
// hover.bridgeTile for the move family, so the unit drove onto the bridge.
// Nothing refused the order -- the cursor was Move, isValid() and isAllowed()
// were both true -- it was simply the wrong tile.
//
// The refusal lives in ONE place, MapHoverHandler.getHighBridgeTileAtScreenPoint
// (its own unit cases are in MapHoverBridgePick.test.ts): a deck is offered only
// where it is at least as close as the hovered ground tile's own projected
// centre. This file pins the consequence for the ORDER, and it does so through
// the real hover handler rather than a hand-written hover object -- a literal
// `bridgeTile: undefined` would assert nothing about the gate that produces it.
// A second gate inside DefaultActionHandler was tried and removed: bridge
// sprites are merged by MeshBatchManager, so the entity raycast returns null on
// every deck pixel, and a gate keyed on that flag declined genuine deck clicks
// (measured live, grinder.map: the tank never boarded the span).
// HarvesterTrait first: it breaks the MoveTask import cycle the order classes
// pull in (same trick as the other gui tests).
import '@/game/gameobject/trait/HarvesterTrait';
import { beforeEach, describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { DefaultActionHandler } from '@/gui/screen/game/worldInteraction/DefaultActionHandler';
import { MapHoverHandler } from '@/gui/screen/game/worldInteraction/MapHoverHandler';
import { MapTileIntersectHelper } from '@/engine/util/MapTileIntersectHelper';
import { WorldScene } from '@/engine/renderable/WorldScene';
import { ShadowQuality } from '@/engine/renderable/entity/unit/ShadowQuality';
import { Renderer } from '@/engine/gfx/Renderer';
import { IsoCoords } from '@/engine/IsoCoords';
import { Coords } from '@/game/Coords';
import { BoxedVar } from '@/util/BoxedVar';
import { PerformanceOptions } from '@/performance/PerformanceOptions';
import { attachPerformanceOptions, resetPerformanceTelemetry } from '@/performance/PerformanceRuntime';
import { MoveOrder } from '@/game/order/MoveOrder';
import { AttackMoveOrder } from '@/game/order/AttackMoveOrder';
import { GuardAreaOrder } from '@/game/order/GuardAreaOrder';
import { TargetBridgeMode } from '@/game/Target';
import { LandType } from '@/game/type/LandType';

const BRIDGE_ELEVATION = 4;
// The span runs along ry at rx=3 and ends at the head; the seam is the bank cell
// one step past it, raised to the deck plane.
const DECK_TILE = { rx: 3, ry: 1, z: 0 };
const SEAM_TILE = { rx: 3, ry: 2, z: BRIDGE_ELEVATION };
// The riverbed cell the head's deck is drawn over (elevation 4 shifts a tile
// two cells up-span on screen) -- what the z=0 hit test returns on a deck pixel.
const UNDER_DECK_TILE = { rx: 1, ry: -1, z: 0 };

const bridge = {
    tileElevation: BRIDGE_ELEVATION,
    isHighBridge: () => true,
    isBridge: () => true,
    isOverlay: () => true,
};

function createMap() {
    return {
        tileOccupation: {
            getBridgeOnTile: (tile: any) => (tile === DECK_TILE ? bridge : undefined),
        },
    };
}

function createHandler(map: any) {
    return new DefaultActionHandler(undefined, undefined, undefined, map);
}

const landUnit = { rules: { naval: false, waterBound: false } };
const navalUnit = { rules: { naval: true } };

function moveFamily(map: any) {
    const game = { map };
    const unitSelection = { getSelectedUnits: () => [] };
    return [
        { label: 'MoveOrder', action: new MoveOrder(game, map, unitSelection) },
        { label: 'AttackMoveOrder', action: new AttackMoveOrder(game, map) },
        { label: 'GuardAreaOrder', action: new GuardAreaOrder(game, true) },
    ];
}

function resolve(handler: DefaultActionHandler, hover: any, sourceObject: any, action: any) {
    return (handler as any).createTargetForAction(hover, sourceObject, action);
}

function describeTarget(target: any) {
    return `${target.tile.rx},${target.tile.ry} ${TargetBridgeMode[target.getBridgeMode()]}`;
}

// The live span: it runs along ry at rx=3 and ends at the head, with the bank
// beyond it raised to the deck plane -- the geometry that makes the seam cell
// project exactly where the pointer is (dGround 0, dDeck 33.5 at zoom 1).
const VIEWPORT = { x: 0, y: 0, width: 800, height: 600 };
const MAP_RADIUS = 40;
const SPAN_RX = 3;
const HEAD_RY = 1;
const SPAN_START_RY = -4;
interface Tile { rx: number; ry: number; z: number; onBridgeLandType?: LandType; }

function createSpanMap(radius: number) {
    const isBridge = (tile: Tile) => tile.rx === SPAN_RX && tile.ry >= SPAN_START_RY && tile.ry <= HEAD_RY;
    const tiles = new Map<string, Tile>();
    for (let x = -radius; x <= radius; x += 1) {
        for (let y = -radius; y <= radius; y += 1) {
            const tile: Tile = { rx: x, ry: y, z: y > HEAD_RY ? BRIDGE_ELEVATION : 0 };
            // A deck cell carries the deck's own land type, exactly as
            // TileOccupation.computeOnBridgeLandType gives a high bridge
            // (TileOccupation.ts:109-113). Without it the assertion below that
            // the resolved cell has none could not fail: no tile would have it.
            if (isBridge(tile)) {
                tile.onBridgeLandType = LandType.Road;
            }
            tiles.set(x + ',' + y, tile);
        }
    }
    return {
        tiles: { getByMapCoords: (x: number, y: number) => tiles.get(x + ',' + y) },
        tileOccupation: {
            getBridgeOnTile: (tile: Tile | undefined) => (tile && isBridge(tile) ? bridge : undefined),
            calculateTilesForGameObject: () => [],
        },
    };
}

function createScene(zoom: number): WorldScene {
    const scene = WorldScene.factory({ ...VIEWPORT }, new BoxedVar(true), new BoxedVar(ShadowQuality.Off));
    scene.cameraPan.setPan({ x: 96, y: 48 });
    scene.cameraZoom.setZoom(zoom);
    scene.updateCamera(scene.cameraPan.getPan(), scene.cameraZoom.getZoom());
    return scene;
}

/** Where the camera draws a tile's own surface centre, in viewport pixels. */
function groundCentreFromCamera(scene: WorldScene, tile: Tile) {
    const world = Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z);
    const projected = new THREE.Vector3(world.x, world.y, world.z).project(scene.camera);
    return {
        x: scene.viewport.x + ((projected.x + 1) / 2) * scene.viewport.width,
        y: scene.viewport.y + ((1 - projected.y) / 2) * scene.viewport.height,
    };
}

/** The hover the real handler produces with the pointer on that tile's centre. */
function hoverAt(map: any, tile: Tile, zoom: number) {
    const scene = createScene(zoom);
    const helper = new MapTileIntersectHelper(map as any, scene as any);
    const renderer = { onFrame: { subscribe: () => { }, unsubscribe: () => { } } };
    const hoverHandler = new MapHoverHandler({ getEntityAtScreenPoint: () => undefined } as any, helper as any, map as any, undefined, renderer as any);
    hoverHandler.update(groundCentreFromCamera(scene, tile), true);
    return hoverHandler.getCurrentHover();
}

beforeEach(() => {
    attachPerformanceOptions(new PerformanceOptions());
    resetPerformanceTelemetry();
    (globalThis as any).window = { THREE };
    IsoCoords.init({ x: 0, y: 0 });
    Renderer.activePixelRatio = 1;
});

describe('a move order beside a high-bridge head goes to the cell it was given (AC-2, AC-3)', () => {
    test('a move order at a bank cell beside a bridge head targets that cell', () => {
        const map = createSpanMap(MAP_RADIUS);
        const handler = createHandler(map);
        const seam: Tile = { rx: SPAN_RX, ry: HEAD_RY + 1, z: BRIDGE_ELEVATION };
        const observed = [1, 2].flatMap((zoom) => {
            const hover = hoverAt(map, seam, zoom);
            return moveFamily(map).map(({ label, action }) => {
                const target = resolve(handler, hover, landUnit, action);
                // AC-2 is the tile; AC-3 is "not on the bridge layer". Auto on a
                // cell with no onBridgeLandType resolves to ground exactly as an
                // explicit Ground does (Target.ts:44-51), so the observable is
                // the mode NOT being Bridge and the cell carrying no deck land.
                return 'zoom ' + zoom + ' ' + label + ': ' + target.tile.rx + ',' + target.tile.ry
                    + ' bridgeMode=' + TargetBridgeMode[target.getBridgeMode()]
                    + ' onBridgeLandType=' + (target.tile.onBridgeLandType === undefined
                        ? 'none' : LandType[target.tile.onBridgeLandType])
                    + ' isBridge=' + target.isBridge();
            });
        });
        expect(observed).toEqual([1, 2].flatMap((zoom) => moveFamily(map).map(({ label }) =>
            'zoom ' + zoom + ' ' + label + ': ' + seam.rx + ',' + seam.ry
            + ' bridgeMode=' + TargetBridgeMode[TargetBridgeMode.Auto]
            + ' onBridgeLandType=none isBridge=false')));
    });

    test('a move order onto the deck still targets the deck in bridge mode', () => {
        const map = createMap();
        const handler = createHandler(map);
        // Hovering the deck: the bridge overlay is the hovered object, so the
        // pointer really did resolve onto the deck.
        const hover = {
            entity: {},
            gameObject: bridge,
            tile: DECK_TILE,
            groundTile: UNDER_DECK_TILE,
            bridgeTile: DECK_TILE,
        };
        const observed = moveFamily(map).map(({ label, action }) =>
            `${label}: ${describeTarget(resolve(handler, hover, landUnit, action))}`);
        expect(observed).toEqual([
            `MoveOrder: ${DECK_TILE.rx},${DECK_TILE.ry} Bridge`,
            `AttackMoveOrder: ${DECK_TILE.rx},${DECK_TILE.ry} Bridge`,
            `GuardAreaOrder: ${DECK_TILE.rx},${DECK_TILE.ry} Bridge`,
        ]);
    });

    test('a ship ordered under a high bridge still takes the water beneath the deck', () => {
        const map = createMap();
        const handler = createHandler(map);
        // The naval carve-out: hover.groundTile is the z=0 projection of the deck
        // and lands on the shore, so the ship is sent to the deck tile's (rx,ry)
        // in Ground mode -- the water directly under the span.
        const hover = {
            entity: {},
            gameObject: bridge,
            tile: DECK_TILE,
            groundTile: UNDER_DECK_TILE,
            bridgeTile: DECK_TILE,
        };
        const target = resolve(handler, hover, navalUnit, moveFamily(map)[0].action);
        expect(describeTarget(target)).toBe(`${DECK_TILE.rx},${DECK_TILE.ry} Ground`);
    });
});
