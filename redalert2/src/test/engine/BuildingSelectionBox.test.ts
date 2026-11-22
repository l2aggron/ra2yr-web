import { describe, expect, it } from 'bun:test';
import { buildingSelectionBoxSegments } from '@/engine/renderable/entity/buildingSelectionBox';

// SPEC-SELBOX-1: retail draws five full-length edges from the back corner.
const length = ([a, b]: readonly [readonly number[], readonly number[]]) =>
    Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

describe('buildingSelectionBoxSegments (retail DrawSelectionBox 0x6F60D0)', () => {
    it('is five edges, every one touching the back corner column or the top/bottom face of it', () => {
        const segments = buildingSelectionBoxSegments(4, 4, 4);
        expect(segments.length).toBe(5);
        for (const [from] of segments) {
            expect(from[0]).toBe(0);
            expect(from[2]).toBe(0);
        }
    });

    it('spans the whole foundation and height, not a stub of it (NANRCT 4x4, Height 4)', () => {
        const lengths = buildingSelectionBoxSegments(4, 4, 4).map(length).sort();
        expect(lengths).toEqual([4, 4, 4, 4, 4]);
    });

    it('keeps the two foundation extents apart on a non-square plot', () => {
        const segments = buildingSelectionBoxSegments(2, 3, 5);
        const lengths = segments.map(length).sort((a, b) => a - b);
        expect(lengths).toEqual([2, 2, 3, 3, 5]);
        const alongX = segments.filter(([a, b]) => a[1] === b[1] && b[0] - a[0] === 2).length;
        expect(alongX).toBe(2);
    });
});

describe('Height 0 (retail draws the bracket for every building)', () => {
    it('keeps the four foundation edges and a zero-length post', () => {
        const lengths = buildingSelectionBoxSegments(2, 2, 0).map(length).sort((a, b) => a - b);
        expect(lengths).toEqual([0, 2, 2, 2, 2]);
    });
});
