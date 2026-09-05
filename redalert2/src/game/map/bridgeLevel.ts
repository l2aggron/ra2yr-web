/**
 * Where a bridge deck sits, and which side of it a height is on.
 *
 * Retail keeps the deck at a fixed BridgeHeight of 416 leptons, derived twice in
 * the binary by the same formula BridgeLevels(4) * LevelHeight(104) --
 * sub_6F2A10 (gamemd.exe.asm:1303877) and sub_489100
 * (gamemd.exe.c:109787-109792). Our engine carries that same quantity in
 * tile-elevation units: a high bridge overlay is given tileElevation 4
 * (Game.ts:252), so "4 levels" here IS retail's 416 leptons. Everything below
 * therefore works in tile z + tileElevation, never in leptons.
 */
interface BridgeTile {
    rx: number;
    ry: number;
    z: number;
}
interface Bridge {
    tileElevation: number;
}
export interface BridgeTileOccupation {
    getBridgeOnTile(tile: BridgeTile): Bridge | undefined | null;
}
/**
 * The bridge STANDING ABOVE this cell, or undefined when the cell has no raised
 * deck. A low bridge is an `isBridge()` overlay too (TileOccupation.ts:119) but
 * it lies on the ground with tileElevation 0, so it has no second layer and
 * none of the deck rules apply to it. Every deck test in the engine goes
 * through here, so "has a deck" is decided in one place.
 */
export function deckBridgeOnTile<T extends Bridge>(tileOccupation: {
    getBridgeOnTile(tile: BridgeTile): T | undefined | null;
}, tile: BridgeTile): T | undefined {
    const bridge = tileOccupation.getBridgeOnTile(tile);
    return hasDeck(bridge) ? bridge : undefined;
}
/** Whether an already-fetched bridge overlay is a raised deck. */
export function hasDeck<T extends Bridge>(bridge: T | undefined | null): bridge is T {
    return !!bridge && bridge.tileElevation > 0;
}
/**
 * The elevation of the deck carried by this tile, or undefined when the cell
 * carries no raised deck -- retail's `Cell->Flags & 0x100` test plus
 * `GetGroundHeight() + BridgeHeight`.
 */
export function deckElevationOnTile(tileOccupation: BridgeTileOccupation, tile: BridgeTile): number | undefined {
    const bridge = deckBridgeOnTile(tileOccupation, tile);
    return bridge ? tile.z + bridge.tileElevation : undefined;
}
export function isBelowDeck(elevation: number, deckElevation: number): boolean {
    return elevation < deckElevation;
}

/**
 * Put an object on the deck of `tile`, or on its ground when `bridge` is
 * undefined. The three fields move together -- the OnBridge mark, the
 * elevation the deck adds, and the zone read off the layer the object ends up
 * on -- and Game.ts:396-401 (map load) is the reference for the triple.
 *
 * It ASSIGNS the elevation rather than adding to it, where Game.ts:401 does
 * `+=` onto whatever the object already carries. For a freshly created unit the
 * two agree; for an object being moved between layers they do not, so a caller
 * converting an existing hand-rolled placement has to check which it wants.
 *
 * Order relative to assigning the tile does NOT matter. `set tileElevation`
 * (ObjectPosition.ts:72-79) calls `updateWorldPosition` and dispatches
 * `onPositionChange` whenever `_tile` is already set, so an elevation assigned
 * after the tile moves the drawn object too. The scenario for this change
 * relies on exactly that: its RED override sets the elevation on an
 * already-spawned Brute and watches the sprite follow.
 *
 * The zone comes from `getTileZone(tile, useBaseLandType)`: standing on a
 * bridge the land underfoot is `onBridgeLandType`, off it the cell's own land
 * (TileOccupation.ts:116-118). Note GameMap.getTileZone names that parameter
 * `includeAdjacent` (GameMap.ts:204), which it is not.
 *
 * `onBridgeLayer` is which surface the object stands on, and it defaults to
 * "the one it is marked onto". The two come apart only where the OnBridge mark
 * is withheld from an object that is nonetheless on a bridge -- a LOW bridge,
 * whose deck lies at the cell floor and so never earns the mark
 * (SPEC-BRDG-26). Reading such an object's zone off the water the bridge spans
 * would classify it as naval (`Target.usesGroundLayerUnderBridge`,
 * Target.ts:93) and it could never rejoin the deck the rest of the traffic
 * walks; the surface underfoot is road either way.
 */
export function placeOnBridgeLevel<Z>(map: {
    getTileZone(tile: BridgeTile, useBaseLandType?: boolean): Z;
}, obj: {
    onBridge: boolean;
    zone: Z;
    position: { tileElevation: number };
}, tile: BridgeTile, bridge: Bridge | undefined, onBridgeLayer: boolean = !!bridge): void {
    obj.onBridge = !!bridge;
    obj.position.tileElevation = bridge?.tileElevation ?? 0;
    obj.zone = map.getTileZone(tile, !onBridgeLayer);
}

/**
 * Retail TechnoClass::GetFireError 0x6FC0B0: a shot between the two sides of a
 * bridge deck is ILLEGAL when the shooter and the target disagree about
 * OnBridge, BOTH cells carry a deck, and the shooter is not in the air. Retail
 * asks OnBridge and IsInAir separately - an airborne shooter is never gated,
 * however the cells under it are flagged - so `airborne` is the caller's own
 * zone test rather than something read off a cell.
 *
 * The refusal is asked at both ends of the engagement: where the shot is taken
 * (AttackTask) and where the target is CHOSEN (AttackTrait.scanForTarget). A
 * shooter that may not move - which is every passive acquisition outside the 11
 * DefaultToGuardArea sections - has no third option, so a pair the fire gate
 * will refuse must never be acquired in the first place, or the attack ends on
 * the refused tick and the same pair comes back every normalTargetingDelay.
 */
export function isCrossDeckShot(tileOccupation: BridgeTileOccupation, shooter: {
    tile: BridgeTile;
    onBridge?: boolean;
    airborne: boolean;
}, target: {
    tile: BridgeTile;
    onBridge?: boolean;
}): boolean {
    if (shooter.airborne || !!shooter.onBridge === !!target.onBridge) {
        return false;
    }
    return (!!deckBridgeOnTile(tileOccupation, shooter.tile) &&
        !!deckBridgeOnTile(tileOccupation, target.tile));
}
