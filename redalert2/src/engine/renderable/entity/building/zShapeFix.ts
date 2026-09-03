import { Coords } from "@/game/Coords";
/**
 * `[<building>] ZShapePointMove` from artmd, as the tile-space size of the
 * translation this renderer applies to a building's flat depth mesh.
 *
 * Retail nudges the point at which a building is sampled against the theater's
 * `buildngz.sha` depth shape; the reference renderer applies the key for EVERY
 * building it draws, unconditionally
 * (`CNCMaps.Engine/Rendering/ShpRenderer.cs:305-317`, `x += ZShapePointMove.X`
 * / `y -= ZShapePointMove.Y`). This engine has no `buildngz.sha`, so it stands
 * a flat duplicate of the building sprite in for the depth shape and moves that
 * instead - but the key that positions it is the same key, and it belongs to
 * every building that declares it.
 *
 * Ten buildings in artmd declare it: the three refineries and `[CASANF09]`
 * (`30,15`), the three war factories (`30,15`), `[GAAIRC]` (`60,30`), and the
 * two service depots (`60,30` / `65,35`). Until this function existed the
 * branch was gated on `rules.refinery || rules.nukeSilo`, so a vehicle leaving
 * a war factory sorted against a factory that had no depth shape at all.
 *
 * The sign is negative because the value is a screen-pixel offset of the depth
 * sample, and moving the sample one way is moving the mesh the other; the
 * divisor is the iso tile size because `MapSpriteTranslation` takes tiles.
 */
export function zShapeFixTileOffset(zShapePointMove: number[]): {
    x: number;
    y: number;
} | undefined {
    // A single-value key would make MapSpriteTranslation NaN out the whole
    // building; artmd has none, but the array comes straight from an ini.
    if (zShapePointMove.length < 2) {
        return undefined;
    }
    return {
        x: -zShapePointMove[0] / Coords.ISO_TILE_SIZE,
        y: -zShapePointMove[1] / Coords.ISO_TILE_SIZE
    };
}
