import { describe, expect, test } from 'bun:test';
import { TerrainType } from '@/engine/type/TerrainType';
import { TileOccupation } from '@/game/map/TileOccupation';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import {
    computeBridgeRenderOrder,
    hasLiftingDeckNearby,
    bucketNeedsDeckScan,
    bridgeBucketIfChanged,
    BridgeBucketMemo,
    resetBridgeBucketOverride,
    DeckRevision,
} from '@/engine/renderable/entity/unit/bridgeRenderOrder';

// Task yr-bridge-end-cells.
//
// The cell just beyond a high-bridge head - the seam cell - is ordinary ground
// whose z already equals the deck plane (deck elevation 4, Game.ts:251-255). It
// carries no bridge overlay, so a unit standing there has onBridge === false
// even though it stands at deck height. Bridge deck sprites are drawn with
// renderOrder 1 and depthTest/depthWrite off (Overlay.ts:287-297), so a unit
// keyed into bucket 0 by the flag alone is painted over by the deck.

const DECK = 4;

describe('bridge render order bucket', () => {
    test('a unit level with a neighbouring deck is lifted', () => {
        expect(
            computeBridgeRenderOrder(
                { onBridge: false, zone: ZoneType.Ground, drawHeight: DECK },
                true,
            ),
        ).toBe(2);
    });

    test('a unit under the deck is not', () => {
        expect(
            computeBridgeRenderOrder(
                { onBridge: false, zone: ZoneType.Ground, drawHeight: 0 },
                false,
            ),
        ).toBe(0);
    });

    test('a unit genuinely on a deck keeps bucket 2', () => {
        expect(
            computeBridgeRenderOrder(
                { onBridge: true, zone: ZoneType.Ground, drawHeight: DECK },
                false,
            ),
        ).toBe(2);
    });

    test('an airborne unit keeps bucket 2 with no deck around', () => {
        expect(
            computeBridgeRenderOrder(
                { onBridge: false, zone: ZoneType.Air, drawHeight: 12 },
                false,
            ),
        ).toBe(2);
    });

    test('a ground unit with no deck around stays in bucket 0', () => {
        expect(
            computeBridgeRenderOrder(
                { onBridge: false, zone: ZoneType.Ground, drawHeight: DECK },
                false,
            ),
        ).toBe(0);
    });

    // The scan is nine cell lookups per unit per frame; the units whose bucket
    // the map cannot change must not pay for it.
    test('only a ground unit off the deck needs the map read', () => {
        expect([
            bucketNeedsDeckScan({ onBridge: false, zone: ZoneType.Ground, drawHeight: DECK }),
            bucketNeedsDeckScan({ onBridge: true, zone: ZoneType.Ground, drawHeight: DECK }),
            bucketNeedsDeckScan({ onBridge: false, zone: ZoneType.Air, drawHeight: 12 }),
        ]).toEqual([true, false, false]);
    });
});

/**
 * A map stub: decks live on the listed tiles at the listed elevation over a
 * ground z, everything else is bare ground at z 0.
 */
const mapWithDecksAt = (deckTiles: Array<[number, number] | [number, number, number]>) => {
    const decks = new Map(deckTiles.map(([rx, ry, z = 0]) => [rx + ':' + ry, z]));
    return {
        tiles: {
            getByMapCoords: (rx: number, ry: number) => ({ rx, ry, z: decks.get(rx + ':' + ry) ?? 0 }),
        },
        tileOccupation: {
            getBridgeOnTile: (tile: { rx: number; ry: number }) =>
                decks.has(tile.rx + ':' + tile.ry) ? { tileElevation: DECK } : undefined,
        },
    };
};

// The unit stands here throughout; rx + ry = 9, and screen y grows with
// rx + ry (IsoCoords.worldToScreen), so a cell with a larger sum is drawn in
// FRONT of it.
const UNIT_TILE = { rx: 4, ry: 5, z: DECK };

describe('deck neighbourhood', () => {
    test('a deck one tile away, level with the unit, lifts it', () => {
        expect(hasLiftingDeckNearby(mapWithDecksAt([[5, 4]]), UNIT_TILE, DECK)).toBe(true);
    });

    test('a deck two tiles away is out of scope', () => {
        expect(hasLiftingDeckNearby(mapWithDecksAt([[2, 5]]), UNIT_TILE, DECK)).toBe(false);
    });

    test('a deck above the unit does not lift it', () => {
        // The tank passing UNDER a high bridge: same cells, unit on the riverbed.
        expect(hasLiftingDeckNearby(mapWithDecksAt([[4, 4]]), UNIT_TILE, 0)).toBe(false);
    });

    test('a low deck level with the unit lifts it even beside a higher one', () => {
        // Both decks are behind the unit, so only the height rule is in play.
        // Reading the HIGHEST deck instead of asking "is any deck at or below
        // the unit" dropped this unit back into bucket 0 and let the low deck it
        // is standing level with paint over it again.
        const map = mapWithDecksAt([[4, 4], [3, 5, 6]]);
        expect(hasLiftingDeckNearby(map, UNIT_TILE, DECK)).toBe(true);
    });

    test('a deck drawn in front of the unit does not lift it', () => {
        // The bank cell one step beyond the UP-SCREEN head: the head's deck is
        // one step down-screen at the same absolute height, so it draws in front
        // of the unit and isometric order requires it to paint over it. Bucket 2
        // is final (renderOrder 1, depthTest off), so lifting here is a defect.
        const inFront = mapWithDecksAt([[4, 6]]);
        const behind = mapWithDecksAt([[4, 4]]);
        expect([
            hasLiftingDeckNearby(inFront, UNIT_TILE, DECK),
            hasLiftingDeckNearby(behind, UNIT_TILE, DECK),
        ]).toEqual([false, true]);
    });

    test('a deck one row behind but a full plane below does not lift a unit above it', () => {
        // Screen row is (rx + ry) - height, not rx + ry: a unit standing two
        // planes above a deck is drawn one row FURTHER back for every plane of
        // height it has. On a cliff cell at z 6 one step up-span (dx + dy = -1)
        // from a deck plane at 4, the deck is still drawn in front of the unit
        // (deck row 8 - 4 = 4 against the unit's 9 - 6 = 3), so lifting it puts it
        // over a deck that must paint over it. The `dx + dy > 0` threshold only
        // agrees with the exact one where deck plane == draw height, which is
        // the seam case and why this went unnoticed.
        const behindButLower = mapWithDecksAt([[4, 4]]);
        expect([
            hasLiftingDeckNearby(behindButLower, UNIT_TILE, 6),
            // ...and one step further back it is level with the unit again
            // (row 7 - 4 = 3 against 3), so the same deck plane lifts it.
            hasLiftingDeckNearby(mapWithDecksAt([[3, 4]]), UNIT_TILE, 6),
        ]).toEqual([false, true]);
    });

    test('a deck behind and a deck in front at one height', () => {
        // The scan is existential in direction as well as height (SPEC-PASS-50):
        // one admitted deck lifts the unit, even when the loop rejected another
        // deck at the same plane that is drawn in front. The geometry is the one
        // the census found on shipped maps (599 of 626 hit cells): the admitting
        // deck sits on the same screen row (dx + dy = 0, the (-1,+1) diagonal),
        // the rejecting one a step down-screen at (0,+1). Measured on grinder:
        // the in-front deck covers 0 px of a tank there, so the lift is kept.
        const sameRow: [number, number] = [3, 6];
        const inFront: [number, number] = [4, 6];
        expect([
            hasLiftingDeckNearby(mapWithDecksAt([inFront]), UNIT_TILE, DECK),
            hasLiftingDeckNearby(mapWithDecksAt([sameRow]), UNIT_TILE, DECK),
            hasLiftingDeckNearby(mapWithDecksAt([sameRow, inFront]), UNIT_TILE, DECK),
        ]).toEqual([false, true, true]);
    });

    test('a deck in front scanned before the deck behind at one height', () => {
        // The mirror of the case above: the admitting deck on the (+1,-1)
        // diagonal (dx + dy = 0) comes after the rejecting one at (0,+1) in the
        // scan order (dx outer, from -1), so a rejection seen first must not end
        // the scan either.
        const sameRow: [number, number] = [5, 4];
        const inFront: [number, number] = [4, 6];
        expect([
            hasLiftingDeckNearby(mapWithDecksAt([inFront]), UNIT_TILE, DECK),
            hasLiftingDeckNearby(mapWithDecksAt([sameRow]), UNIT_TILE, DECK),
            hasLiftingDeckNearby(mapWithDecksAt([inFront, sameRow]), UNIT_TILE, DECK),
        ]).toEqual([false, true, true]);
    });

    test('no map means no deck', () => {
        expect(hasLiftingDeckNearby(undefined, UNIT_TILE, DECK)).toBe(false);
    });
});

// The memo exists to skip the nine-cell scan for a unit that is standing
// still, so it must key on each input the decision reads. Keying on the tile
// and the draw height alone -- the pair that moves when a unit drives -- left
// two transitions that never reached the renderer.
describe('the per-frame memo', () => {
    const memoMap = mapWithDecksAt([[4, 4]]);
    const groundInputs = { tile: UNIT_TILE, onBridge: false, zone: ZoneType.Ground, drawHeight: DECK };

    test('a standing unit is decided once and then skipped', () => {
        const memo: BridgeBucketMemo = {};
        expect([
            bridgeBucketIfChanged(memo, { ...groundInputs }, memoMap),
            bridgeBucketIfChanged(memo, { ...groundInputs }, memoMap),
        ]).toEqual([2, undefined]);
    });

    test('a low bridge destroyed under a standing unit drops it out of bucket 2', () => {
        // BridgeTrait.ts:45-51 clears obj.onBridge in place when the bridge
        // under a stationary unit is destroyed. A LOW bridge has tileElevation
        // 0, so the unit's draw height does not move with it, and its tile is
        // the same object: onBridge is the only input that changed.
        const memo: BridgeBucketMemo = {};
        const onLowBridge = { tile: UNIT_TILE, onBridge: true, zone: ZoneType.Ground, drawHeight: 0 };
        const noMap = undefined;
        expect([
            bridgeBucketIfChanged(memo, onLowBridge, noMap),
            bridgeBucketIfChanged(memo, { ...onLowBridge, onBridge: false }, noMap),
        ]).toEqual([2, 0]);
    });

    test('a jumpjet entering the air zone is lifted before its elevation moves', () => {
        // JumpjetLocomotor.ts:183-185 sets zone = Air on the frame the climb
        // starts; tileElevation only follows on the next tick, so tile and
        // draw height are both unchanged here.
        const memo: BridgeBucketMemo = {};
        expect([
            bridgeBucketIfChanged(memo, { ...groundInputs, drawHeight: 0 }, undefined),
            bridgeBucketIfChanged(memo, { ...groundInputs, drawHeight: 0, zone: ZoneType.Air }, undefined),
        ]).toEqual([0, 2]);
    });
});

describe('the flag-only override', () => {
    test('restores the pre-fix bucket for a seam unit', () => {
        const scope = globalThis as any;
        const debugRoot = (scope.__ra2debug ??= {});
        debugRoot.bridgeBucketOverride = 'flag';
        resetBridgeBucketOverride();
        try {
            expect(
                computeBridgeRenderOrder(
                    { onBridge: false, zone: ZoneType.Ground, drawHeight: DECK },
                    true,
                ),
            ).toBe(0);
            expect(
                computeBridgeRenderOrder(
                    { onBridge: true, zone: ZoneType.Ground, drawHeight: DECK },
                    true,
                ),
            ).toBe(2);
            // ...and it answers without the map, so the override run does not
            // pay for a scan whose result it discards.
            expect(
                bucketNeedsDeckScan({ onBridge: false, zone: ZoneType.Ground, drawHeight: DECK }),
            ).toBe(false);
        }
        finally {
            delete debugRoot.bridgeBucketOverride;
            resetBridgeBucketOverride();
        }
    });
});

// Task yr-bridge-bucket-memo-stale-on-repair: a unit that stands still keeps
// its memo while a span beside it is repaired or destroyed.
describe('deck revision', () => {
    const tiles = [{ rx: 4, ry: 4, terrainType: TerrainType.Clear }, { rx: 4, ry: 5, terrainType: TerrainType.Clear }];
    const makeOccupation = () =>
        new TileOccupation({
            getAll: () => tiles,
            getInRectangle: (pos: any) => [pos],
        });
    const bridgeObject = { isOverlay: () => true, isBridge: () => true, isBuilding: () => false, isTiberium: () => false, isHighBridge: () => true, isBridgePlaceholder: () => false, rules: { land: 0, wall: false }, getFoundation: () => ({ width: 1, height: 1 }) };
    const otherObject = { isOverlay: () => false, isBridge: () => false, isBuilding: () => false, rules: {}, getFoundation: () => ({ width: 1, height: 1 }) };

    test('a bridge overlay added bumps the revision', () => {
        const occupation = makeOccupation();
        const revision = new DeckRevision();
        revision.attach(occupation);
        occupation.occupyTileRange(tiles[0], bridgeObject);
        expect(revision.value).toBe(1);
    });

    test('a bridge overlay removed bumps the revision', () => {
        const occupation = makeOccupation();
        const revision = new DeckRevision();
        revision.attach(occupation);
        occupation.occupyTileRange(tiles[0], bridgeObject);
        occupation.unoccupyTileRange(tiles[0], bridgeObject);
        expect(revision.value).toBe(2);
    });

    test('a non-bridge object occupying or leaving a tile keeps the revision', () => {
        const occupation = makeOccupation();
        const revision = new DeckRevision();
        revision.attach(occupation);
        occupation.occupyTileRange(tiles[0], otherObject);
        occupation.unoccupyTileRange(tiles[0], otherObject);
        expect(revision.value).toBe(0);
    });

    test('a payload without an object never throws', () => {
        const revision = new DeckRevision();
        const listeners: any[] = [];
        revision.attach({ onChange: { subscribe: (l: any) => listeners.push(l), unsubscribe: () => {} } });
        expect(() => listeners[0](undefined)).not.toThrow();
        expect(() => listeners[0]({ object: {} })).not.toThrow();
        expect(revision.value).toBe(0);
    });

    test('detach stops bumps', () => {
        const occupation = makeOccupation();
        const revision = new DeckRevision();
        const detach = revision.attach(occupation);
        detach();
        occupation.occupyTileRange(tiles[0], bridgeObject);
        expect(revision.value).toBe(0);
    });

    test('a standing unit gets a fresh bucket when the deck appears and again when it goes', () => {
        const memo: BridgeBucketMemo = {};
        const withDeck = mapWithDecksAt([[4, 4]]);
        const bare = mapWithDecksAt([]);
        const inputs = { tile: UNIT_TILE, onBridge: false, zone: ZoneType.Ground, drawHeight: DECK };
        expect([
            bridgeBucketIfChanged(memo, { ...inputs, deckRevision: 0 }, bare),
            bridgeBucketIfChanged(memo, { ...inputs, deckRevision: 0 }, bare),
            bridgeBucketIfChanged(memo, { ...inputs, deckRevision: 1 }, withDeck),
            bridgeBucketIfChanged(memo, { ...inputs, deckRevision: 2 }, bare),
        ]).toEqual([0, undefined, 2, 0]);
    });
});
