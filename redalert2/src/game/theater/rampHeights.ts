export const rampHeights = [
    [0, 0, 0, 0],
    [0, 0, 1, 1],
    [1, 0, 0, 1],
    [1, 1, 0, 0],
    [0, 1, 1, 0],
    [0, 0, 0, 1],
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [1, 0, 1, 1],
    [1, 1, 0, 1],
    [1, 1, 1, 0],
    [0, 1, 1, 1],
    [1, 0, 1, 2],
    [2, 1, 0, 1],
    [1, 2, 1, 0],
    [0, 1, 2, 1],
    [1, 0, 1, 0],
    [0, 1, 0, 1],
    [1, 0, 1, 0],
    [0, 1, 0, 1],
];
/**
 * The height of a ramp above its cell's level, in levels, at the cell offset
 * (x, y) in 0..1: a bilinear blend of the ramp's corner heights.
 */
export function rampHeightAt(x: number, y: number, rampType: number): number {
    const heights = rampHeights[rampType];
    return (heights[1] * (1 - x) * (1 - y) +
        heights[2] * x * (1 - y) +
        heights[0] * (1 - x) * y +
        heights[3] * x * y);
}
/**
 * Retail's height of a cell centre above its level, in levels (0x47B3A0, read by CellClass::GetCoords
 * 0x486840). Its ramps are planes clamped to the cell, not bilinear: at the centre an outer corner is 0
 * and an inner corner 1, where rampHeightAt blends 0.25 and 0.75. The other ramps agree.
 */
export function rampCentreHeight(rampType: number): number {
    const blended = rampHeightAt(0.5, 0.5, rampType);
    return blended === 0.25 ? 0 : blended === 0.75 ? 1 : blended;
}
