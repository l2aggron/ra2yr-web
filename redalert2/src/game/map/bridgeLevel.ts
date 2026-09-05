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
 * The elevation of the deck carried by this tile, or undefined when the cell
 * holds no bridge -- retail's `Cell->Flags & 0x100` test plus
 * `GetGroundHeight() + BridgeHeight`.
 */
export function deckElevationOnTile(tileOccupation: BridgeTileOccupation, tile: BridgeTile): number | undefined {
    const bridge = tileOccupation.getBridgeOnTile(tile);
    return bridge ? tile.z + bridge.tileElevation : undefined;
}
export function isBelowDeck(elevation: number, deckElevation: number): boolean {
    return elevation < deckElevation;
}
