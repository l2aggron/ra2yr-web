/**
 * The cell a harvester stands on while docked at a refinery (SPEC-HARV-33).
 *
 * Retail `BuildingClass::GetDockCoords 0x447B20` tests `Refinery=` (type
 * +0x16BB, read at asm:165497-165501) before the `DockingOffset%d` branch, so
 * a refinery's art `DockingOffset0` is never read: stock `[NAREFN]` comments it
 * out and `[GAREFN]` has none. Our harvester drives to and unloads on the
 * column `RemoveOccupy` leaves open on the right edge, (width - 1, height / 2);
 * the dock bookkeeping (`DockTrait`) and the return trip (`ReturnOreTask`) both
 * read this one function so the two cannot disagree.
 *
 * ceiling: retail returns the foundation centre + 128 leptons in X, i.e. cell
 * (2, 1) of a 4x3 refinery, one cell left of ours; moving the docked harvester
 * there needs the drive-in through the foundation, stub
 * `yr-refinery-dock-cell-retail`.
 */
export function refineryDockMapCoords(
    tile: { rx: number; ry: number },
    foundation: { width: number; height: number },
): { x: number; y: number } {
    return {
        x: tile.rx + foundation.width - 1,
        y: tile.ry + Math.floor(foundation.height / 2),
    };
}
