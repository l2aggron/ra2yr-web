import { expect, test } from 'bun:test';
import { areaWeights } from './zoom-area.mjs';

test('area filter averages a checker and preserves clean pixels', () => {
    const checker = [0, 255, 0, 255, 0, 255, 0, 255, 0];
    function shrink(size, scale) {
        const taps = areaWeights(3, size, scale);
        return Array.from({ length: size ** 2 }, (_, i) => {
            const x = 4 * (i % size);
            const y = 4 * Math.floor(i / size);
            let sum = 0;
            for (let dy = 0; dy < 3; dy++) {
                for (let dx = 0; dx < 3; dx++) {
                    const w = taps[x + dx + 1] * taps[y + dy + 1];
                    if (w) sum += w * checker[(taps[y] + dy) * 3 + taps[x] + dx];
                }
            }
            return Math.round(sum);
        });
    }
    expect(shrink(3, 1)).toEqual(checker);
    expect(shrink(2, 1.5)).toEqual([113, 113, 113, 113]);
    expect(shrink(1, 1.5)).toEqual([113]);
    expect(shrink(1, 2)).toEqual([128]);
});
