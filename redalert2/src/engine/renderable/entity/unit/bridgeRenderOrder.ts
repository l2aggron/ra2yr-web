import { deckElevationOnTile } from "@/game/map/bridgeLevel";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";

/**
 * Which render bucket a unit belongs in, relative to a high bridge deck.
 *
 * Bridge overlays are kept out of the batched overlay layer
 * (MapRenderable.ts:83-84) and drawn with renderOrder 1, depthTest and
 * depthWrite both off (Overlay.ts:287-297). A unit's bucket therefore decides
 * on its own whether the deck paints over it: bucket 0 is behind the deck,
 * bucket 2 in front of it.
 *
 * The cell just beyond a high-bridge head - the seam cell - is ordinary ground
 * standing at the deck plane (deck elevation 4, Game.ts:251-255). It carries no
 * bridge overlay, so `onBridge` is false there while the unit is plainly level
 * with the deck, and the pathfinder joins the two by equal absolute height
 * (Terrain.connectTiles). Keying the bucket on the flag alone let the deck
 * sprite paint over a unit standing on the seam, and made the sprite pop in and
 * out as a unit drove across the head.
 *
 * This lives on the renderer side rather than in `game/map/bridgeLevel.ts`
 * (the natural home for deck geometry) on purpose: the rule is purely about
 * draw order, has no simulation meaning, and must not become part of the
 * game-state deck vocabulary.
 */

/**
 * Half-width, in tiles, of the neighbourhood searched for a deck plane: 1 gives
 * a 3x3 around the unit's tile, of which only the half drawn behind-or-level
 * with the unit is read (see hasLiftingDeckNearby).
 *
 * What supports 1 is an adjacency measurement, not a span-end tolerance: a tank
 * standing ONE cell short of the head, off the bridge, put 267 px of its shadow
 * on the deck receiver (measured 2026-09-05,
 * `e2e/scenarios/bridge-deck-shadow.mjs`:1024-1031) - the bank ground and the
 * deck quad meet at one absolute height at the head, because the pathfinder
 * joins a deck node to a neighbour only at equal height
 * (Terrain.ts:359-361). A cell that far away therefore genuinely shares the
 * deck's plane. Nothing we have measured says anything about two cells out, so
 * anything beyond 1 is a GUESS - and so is 1 as a general rule, since retail
 * sorts per-cell instead of bucketing at all. Widening it is this one line.
 */
export const DECK_NEIGHBOURHOOD_RADIUS = 1;

/** Restores the pre-fix, flag-keyed bucket so an e2e run can be watched red. */
const FLAG_ONLY_OVERRIDE = "flag";

interface DeckTile {
    rx: number;
    ry: number;
    z: number;
}

export interface DeckNeighbourhood {
    tiles: {
        getByMapCoords(rx: number, ry: number): DeckTile | undefined | null;
    };
    tileOccupation: {
        getBridgeOnTile(tile: DeckTile): {
            tileElevation: number;
        } | undefined | null;
    };
}

export interface BridgeBucketUnit {
    onBridge: boolean;
    zone: ZoneType;
    /** The unit's own draw height, in tile-elevation units: tile.z + tileElevation. */
    drawHeight: number;
}

// `undefined` means "not read yet"; the knob is read once and cached, so a
// scenario sets it before the game boots (Playwright addInitScript) and normal
// play never sees it.
let bucketOverride: string | undefined | null;

function readBucketOverride(): string | null {
    if (bucketOverride === undefined) {
        const scope = globalThis as any;
        bucketOverride =
            scope.__ra2debug?.bridgeBucketOverride ??
                scope.process?.env?.E2E_BRIDGE_BUCKET_OVERRIDE ??
                null;
    }
    return bucketOverride;
}

/** Test-only: drops the cached knob so a test can exercise both behaviours. */
export function resetBridgeBucketOverride(): void {
    bucketOverride = undefined;
}

/**
 * Whether some deck within DECK_NEIGHBOURHOOD_RADIUS of `tile` may lift a unit
 * of height `drawHeight` in front of the deck sprites. Two conditions, both
 * necessary:
 *
 * - the deck plane is AT OR BELOW the unit's own draw height. Asking for the
 *   HIGHEST deck around instead would drop a unit level with a low deck back
 *   into bucket 0 the moment a higher deck came within a tile, and the low deck
 *   would paint over it again. The question is existential, not maximal.
 *
 * - the deck is drawn BEHIND OR LEVEL with the unit. Screen y grows with
 *   (rx + ry) and shrinks with height - IsoCoords.worldToScreen is
 *   y = (x + y) / 2 over Coords.tileToWorld, and elevation lifts the sprite up
 *   the screen - so a cell is nearer the camera exactly when its
 *   (rx + ry) - height is larger, which is the threshold the loop uses.
 *   Lifting on a deck nearer than the unit would put a
 *   unit standing one step beyond the up-screen head in front of the head's own
 *   deck, which no isometric order allows; and since the deck draws with
 *   renderOrder 1 and depthTest/depthWrite off (Overlay.ts:287-297), bucket 2
 *   is final - nothing could paint over the unit afterwards.
 *
 * Heights are tile z + tileElevation, the same units as a unit's draw height.
 */
export function hasLiftingDeckNearby(map: DeckNeighbourhood | undefined, tile: DeckTile | undefined, drawHeight: number): boolean {
    if (!map || !tile) {
        return false;
    }
    for (let dx = -DECK_NEIGHBOURHOOD_RADIUS; dx <= DECK_NEIGHBOURHOOD_RADIUS; dx++) {
        for (let dy = -DECK_NEIGHBOURHOOD_RADIUS; dy <= DECK_NEIGHBOURHOOD_RADIUS; dy++) {
            const neighbour = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
            if (!neighbour) {
                continue;
            }
            const deck = deckElevationOnTile(map.tileOccupation, neighbour);
            if (deck === undefined || deck > drawHeight) {
                continue;
            }
            // Screen row is (rx + ry) - height, so the deck is drawn behind or
            // level with the unit exactly while
            //   (rx + dx + ry + dy) - deck <= (rx + ry) - drawHeight,
            // i.e. dx + dy <= deck - drawHeight. The two sides are equal in the
            // seam case (deck plane == draw height), which is why the plain
            // `dx + dy > 0` this replaces looked right; they part when the unit
            // stands strictly above a neighbouring deck plane, and there the
            // deck is drawn in front and must be allowed to paint over it.
            if (dx + dy > deck - drawHeight) {
                continue;
            }
            return true;
        }
    }
    return false;
}

/**
 * Whether the bucket still depends on the map. Airborne units and units
 * genuinely on a deck are lifted outright, and the flag-only override answers
 * without the map either, so for those the neighbourhood scan - nine cell
 * lookups per unit per frame, on bridgeless maps too - is skipped.
 */
export function bucketNeedsDeckScan(unit: BridgeBucketUnit): boolean {
    return unit.zone !== ZoneType.Air && !unit.onBridge && readBucketOverride() !== FLAG_ONLY_OVERRIDE;
}

/**
 * Airborne units (aircraft, jumpjets) fly OVER a deck and are always in front
 * of it. A ground unit is in front only when a deck behind-or-level with it has
 * a plane its OWN draw height has reached - proximity alone must not lift it, or
 * a tank standing on the ground under a high bridge would be drawn on top of the
 * deck it is passing beneath.
 */
export function computeBridgeRenderOrder(unit: BridgeBucketUnit, liftedByNearbyDeck: boolean): number {
    if (unit.zone === ZoneType.Air) {
        return 2;
    }
    if (unit.onBridge) {
        return 2;
    }
    if (readBucketOverride() === FLAG_ONLY_OVERRIDE) {
        return 0;
    }
    return liftedByNearbyDeck ? 2 : 0;
}

/** Everything the bucket decision reads, so the memo below can key on all of it. */
export interface BridgeOrderInputs extends BridgeBucketUnit {
    /** The unit's tile, compared by identity - moving cell swaps the object. */
    tile: DeckTile | undefined;
}

/** The previous call's inputs, owned by the renderable across frames. */
export interface BridgeBucketMemo {
    last?: BridgeOrderInputs;
}

/**
 * The unit's bucket, or `undefined` when nothing the decision reads has moved
 * since the last call and the caller may skip the update entirely.
 *
 * The scan behind this is nine cell lookups per unit per frame, on bridgeless
 * maps too, so a standing unit must not pay for it - but the memo has to cover
 * EVERY input, not just the pair that changes when a unit drives. `onBridge`
 * moves on its own when a low bridge is destroyed under a stationary unit
 * (BridgeTrait.ts:45-51; a low deck sits at tileElevation 0, so the draw height
 * does not move with it), and `zone` moves a frame before the elevation does
 * when a jumpjet takes off (JumpjetLocomotor.ts:183-185).
 */
export function bridgeBucketIfChanged(memo: BridgeBucketMemo, inputs: BridgeOrderInputs, map: DeckNeighbourhood | undefined): number | undefined {
    const last = memo.last;
    if (last
        && last.tile === inputs.tile
        && last.drawHeight === inputs.drawHeight
        && last.onBridge === inputs.onBridge
        && last.zone === inputs.zone) {
        return undefined;
    }
    memo.last = inputs;
    return computeBridgeRenderOrder(inputs, bucketNeedsDeckScan(inputs)
        && hasLiftingDeckNearby(map, inputs.tile, inputs.drawHeight));
}
