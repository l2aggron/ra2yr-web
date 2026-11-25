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
