// Reference area weights for one axis: first source texel and three overlap fractions.
// A footprint at most two pixels wide can touch three texels at fractional phase.
export function areaWeights(source: number, size: number, scale: number, offset = 0, taps = new Float32Array(size * 4)) {
    if (!(scale >= 1 && scale <= 2 && source >= size * scale + 2 * Math.abs(offset) - 1e-8)) {
        throw new RangeError('Invalid area filter footprint');
    }
    for (let i = 0; i < size; i++) {
        const left = (source - size * scale) / 2 + offset + i * scale;
        const first = Math.floor(left);
        taps[i * 4] = first;
        for (let j = 0; j < 3; j++) {
            const start = Math.max(left, first + j);
            const end = Math.min(left + scale, first + j + 1);
            taps[i * 4 + j + 1] = Math.max(0, end - start) / scale;
        }
    }
    return taps;
}
