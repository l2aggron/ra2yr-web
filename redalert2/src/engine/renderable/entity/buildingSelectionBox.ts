/**
 * Retail building selection bracket, BuildingClass::DrawSelectionBox
 * (gamemd 0x6F60D0): five full-length edges of the foundation box, all meeting
 * at the box's back (north) corner, the one at (-halfX, -halfY) from the
 * building centre. A corner post, the two bottom edges and the two top edges.
 * The box spans the whole foundation and the type's Height, taken from
 * BuildingTypeClass::GetSizeInLeptons (0x464AF0).
 *
 * Coordinates are in tiles on x/z and in Height levels on y, with the box's
 * back corner at the origin and the ground at y = 0.
 */
export type SelectionBoxSegment = readonly [
    from: readonly [number, number, number],
    to: readonly [number, number, number]
];

export function buildingSelectionBoxSegments(foundationWidth: number, foundationHeight: number, height: number): SelectionBoxSegment[] {
    const w = foundationWidth;
    const d = foundationHeight;
    return [
        [[0, 0, 0], [0, height, 0]],
        [[0, 0, 0], [w, 0, 0]],
        [[0, 0, 0], [0, 0, d]],
        [[0, height, 0], [w, height, 0]],
        [[0, height, 0], [0, height, d]],
    ];
}
