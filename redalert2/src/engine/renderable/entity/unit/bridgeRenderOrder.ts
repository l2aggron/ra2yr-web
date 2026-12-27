import { deckElevationOnTile } from "@/game/map/bridgeLevel";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import * as THREE from "three";

/**
 * Which render bucket a unit belongs in, relative to a high bridge deck.
 *
 * Bridge overlays are kept out of the batched overlay layer
 * (MapRenderable.ts:83-84) and drawn with renderOrder 1, depthTest and
 * depthWrite both off (Overlay.ts:303-311). A unit's bucket therefore decides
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

/**
 * Render order of a high bridge's deck sprite (Overlay.ts). The sprite is an
 * opaque SHP material with depthTest and depthWrite off, so this number alone
 * decides what it paints over: everything in three's opaque list with a lower
 * order, and nothing in the transparent list (three draws the whole opaque list
 * first, WebGLRenderer.renderScene).
 */
export const HIGH_BRIDGE_RENDER_ORDER = 1;

/**
 * How far past bucket 0 the ground receiver draws: after the bucket-0 bodies,
 * before the high-bridge deck (1). The map layers' shadow batches use
 * SHADOW_BATCH_SLOT_OFFSET instead.
 */
export const SHADOW_SLOT_OFFSET = 0.5;

/**
 * Slot offset of a map sprite layer's baked shadow batch: 0.25, so the terrain
 * batch (0.25) draws before the ground receiver (bucket 0 + SHADOW_SLOT_OFFSET)
 * and, writing depth 0.05 above the receiver, hides it under a tree shadow. The
 * standing overlays do the same; the flat overlay batch lands at -0.75, before every unit.
 */
export const SHADOW_BATCH_SLOT_OFFSET = 0.25;
/**
 * Slot offset of a sprite's own baked shadow (ShadowRenderable): after the bodies
 * of its bucket and the ground receiver (0.5), before the high-bridge deck (1).
 */
export const BAKED_SHADOW_SLOT_OFFSET = 0.75;
/**
 * Render order of the batched overlay layer (MapRenderable) and of a low
 * bridge's sprite. A high bridge's baked shadow draws in this layer's shadow
 * slot (SPEC-SHDW-29).
 */
export const OVERLAY_LAYER_RENDER_ORDER = -1;

// SPEC-SW-74: static bodies precede the Dominator wave (-0.25), units and
// animation parts (0). Their baked shadows retain the original caster slot.
export const STATIC_BODY_RENDER_ORDER = -0.5;

export interface CasterSlotOptions {
    /** Offset past the caster's render order; SHADOW_SLOT_OFFSET by default. */
    slotOffset?: number;
    /** Whether the shadow writes depth; false by default (see drawInCasterSlot). */
    depthWrite?: boolean;
}

/** Restores the pre-fix transparent shadows so an e2e run can be watched red. */
const LEGACY_SLOT_OVERRIDE = "legacy";

function readShadowSlotOverride(): string | null {
    // Read on every call, not cached: it runs once per shadow mesh at map load,
    // so a scenario can set the knob from the menu before the skirmish starts.
    const scope = globalThis as any;
    return scope.__ra2debug?.groundShadowSlotOverride ??
        scope.process?.env?.E2E_GROUND_SHADOW_SLOT_OVERRIDE ??
        null;
}

/**
 * Draws a ground-level shadow in its caster's slot of three's OPAQUE list,
 * still blended, so whatever draws later in that list -- the high-bridge deck
 * above all -- paints over it.
 *
 * Retail draws a shadow inside the draw call of the object that casts it: a
 * tree's baked shadow frame right after its body (`TerrainClass::Draw`
 * 0x71C1B0, frame `current + frames/2`, flags Flat 0x2000 | ZReadWrite 0x4000,
 * zAdjust `-ZCoordToScreenY(GetHeight()) - 3`), a vehicle's voxel shadow from
 * `UnitClass::DrawAsVXL` through 0x4DB0D0 -> `TechnoClass::DrawVoxelShadow`
 * 0x706BD0. The deck drawn later covers the shadow of anything under it. A
 * TRANSPARENT material cannot follow that order here, whatever its renderOrder:
 * three draws the whole opaque list first (WebGLRenderer.renderScene), and the
 * deck sprite is opaque.
 *
 * - `transparent` false moves the mesh to the opaque list.
 * - `CustomBlending` with three's own NormalBlending factors keeps the blend:
 *   WebGLState.setMaterial turns NormalBlending into NoBlending on a
 *   non-transparent material, and WebGLPrograms sets the OPAQUE define (alpha
 *   forced to 1) only for NormalBlending -- a custom blend escapes both.
 * - `depthWrite` false by default: the ground receiver must not hide what draws
 *   after it at the same height -- it lies 0.05 above the terrain, and the
 *   baked ShadowRenderable shadows lie 0.01 above the terrain
 *   (ShadowRenderable.ts).
 * - `depthWrite` true for a map layer's shadow batch (MapSpriteBatchLayer): it
 *   lies 0.1 above the tile base and draws before the receiver
 *   (SHADOW_BATCH_SLOT_OFFSET), so the receiver fails the depth test under a
 *   tree shadow and an overlap of a tree shadow and a unit shadow shows one
 *   shadow layer, as it did before this rule (retail draws the tree shadow with
 *   ZReadWrite 0x4000).
 *
 * `legacyRenderOrder` is the order the mesh had before this rule, used only
 * under the RED knob (`__ra2debug.groundShadowSlotOverride = "legacy"`), which
 * leaves every other material setting as the mesh was built.
 */
export function drawInCasterSlot(
    mesh: THREE.Mesh,
    casterRenderOrder: number,
    legacyRenderOrder: number,
    { slotOffset = SHADOW_SLOT_OFFSET, depthWrite = false }: CasterSlotOptions = {},
): void {
    const material = mesh.material as THREE.Material;
    if (readShadowSlotOverride() === LEGACY_SLOT_OVERRIDE) {
        material.transparent = true;
        mesh.userData.casterSlotOffset = 0;
        mesh.renderOrder = legacyRenderOrder;
        return;
    }
    material.transparent = false;
    material.blending = THREE.CustomBlending;
    material.blendEquation = THREE.AddEquation;
    material.blendSrc = THREE.SrcAlphaFactor;
    material.blendDst = THREE.OneMinusSrcAlphaFactor;
    material.blendSrcAlpha = THREE.OneFactor;
    material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    material.premultipliedAlpha = false;
    material.depthWrite = depthWrite;
    mesh.userData.casterSlotOffset = slotOffset;
    mesh.renderOrder = casterRenderOrder + slotOffset;
}

/** Puts a caster's meshes in render bucket `order`; its shadows keep their slot inside the bucket. */
export function setBucketRenderOrder(root: THREE.Object3D, order: number): void {
    root.traverse((object) => {
        object.renderOrder = order + (object.userData.casterSlotOffset ?? 0);
    });
}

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
    /** Counts bridge decks added or removed on the map (DeckRevision.value). */
    deckRevision?(): number;
}

/** Freezes the revision so an e2e run can be watched red (the stale memo). */
const FROZEN_REVISION_OVERRIDE = "frozen";

function readDeckRevisionOverride(): string | null {
    // Read at attach time, once per map renderable, so a scenario sets the knob
    // before the skirmish starts.
    const scope = globalThis as any;
    return scope.__ra2debug?.bridgeDeckRevisionOverride ??
        scope.process?.env?.E2E_BRIDGE_DECK_REVISION_OVERRIDE ??
        null;
}

/**
 * A map-wide counter of bridge deck changes, for the bucket memo's key. A deck
 * appears (repair) or vanishes (destroy) through TileOccupation.onChange, and
 * the memo of a unit that stands still would otherwise keep the bucket it was
 * given before. Damage frames change the overlay id, not the occupation, and
 * move no deck plane, so they need no bump.
 *
 * The handler runs inside the simulation's own dispatch, which has no try/catch
 * (util/event.ts), so it must never throw: it reads only the payload's
 * isOverlay/isBridge, through optional chaining.
 */
export class DeckRevision {
    value = 0;

    private handle = (event: any): void => {
        const object = event?.object;
        if (object?.isOverlay?.() && object?.isBridge?.()) {
            this.value++;
        }
    };

    /** Subscribes to the occupation's changes; returns the detach function. */
    attach(tileOccupation: { onChange: { subscribe(l: any): void; unsubscribe(l: any): void } }): () => void {
        if (readDeckRevisionOverride() === FROZEN_REVISION_OVERRIDE) {
            return () => {};
        }
        tileOccupation.onChange.subscribe(this.handle);
        return () => tileOccupation.onChange.unsubscribe(this.handle);
    }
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
 *   renderOrder 1 and depthTest/depthWrite off (Overlay.ts:303-311), bucket 2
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
            // ceiling: existential in direction too (SPEC-PASS-50) - the first
            // admitted deck lifts the unit even over a deck at its plane that the
            // skip above rejected as drawn in front. Census: 626 such cells on 70
            // of 214 maps (scripts/bridge-deck-census.ts); measured cover on
            // grinder's 8 is 0 px. With the tank in bucket 2 and that cover 0,
            // forcing it into bucket 0 changes 0 px as a consequence, not as a
            // second proof. Upgrade: per-deck render order instead of buckets, or a veto by an
            // in-front deck at or below the unit's plane if a map shows cover.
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
    /** DeckRevision.value when the bucket was decided; absent without a map. */
    deckRevision?: number;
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
 * each input the decision reads, not just the pair that changes when a unit
 * drives. `deckRevision` moves when a span is repaired or destroyed beside a
 * unit that stands still (the map is an input too). `onBridge`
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
        && last.zone === inputs.zone
        && last.deckRevision === inputs.deckRevision) {
        return undefined;
    }
    memo.last = inputs;
    return computeBridgeRenderOrder(inputs, bucketNeedsDeckScan(inputs)
        && hasLiftingDeckNearby(map, inputs.tile, inputs.drawHeight));
}

/** What a muzzle anim reads off the unit that fires it. */
export interface BridgeFirer {
    tile?: DeckTile;
    onBridge?: boolean;
    zone?: ZoneType;
    tileElevation: number;
    isBuilding?(): boolean;
}

/** Restores the pre-fix bucket 0 for every muzzle anim, so an e2e run can be watched red. */
const LEGACY_MUZZLE_OVERRIDE = "legacy";

function readMuzzleBucketOverride(): string | null {
    // Read per shot, not cached: a firing is rare next to the per-frame scans above.
    const scope = globalThis as any;
    return scope.__ra2debug?.muzzleBucketOverride ??
        scope.process?.env?.E2E_MUZZLE_BUCKET_OVERRIDE ??
        null;
}

/**
 * The bridge bucket of a weapon's muzzle anim. Retail draws the flash with the
 * Z-buffer at the firer's own height (AnimClass created at the FLH point,
 * 0x421EA0), so the flash sits in front of the deck exactly when its firer
 * does. The inputs come from the FIRER, not from the flash position: the flash
 * stands one FLH offset off the firer's cell and its own tile can say "ground"
 * while the firer stands on the deck.
 */
export function firerAnimBucket(firer: BridgeFirer, map: DeckNeighbourhood | undefined): number {
    // A building's body always draws in bucket 0 (Building sets no bucket), so
    // its flash stays with it rather than lifting over a deck the body is under.
    if (readMuzzleBucketOverride() === LEGACY_MUZZLE_OVERRIDE || firer.isBuilding?.()) {
        return 0;
    }
    const inputs: BridgeBucketUnit = {
        onBridge: !!firer.onBridge,
        zone: firer.zone as ZoneType,
        drawHeight: firer.tile ? firer.tile.z + firer.tileElevation : 0,
    };
    return computeBridgeRenderOrder(inputs, bucketNeedsDeckScan(inputs)
        && hasLiftingDeckNearby(map, firer.tile, inputs.drawHeight));
}
