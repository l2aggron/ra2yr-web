import { describe, expect, test } from 'bun:test';

const { deviceGridShift, rootTransform } = await import('@/gui/Viewport');

// Task yr-root-device-grid (SPEC-PX known gap "The root element itself sits at a
// fractional device offset at dpr 1.25").
//
// `<body>` flex-centres `#ra2web-root`, and at a 125% display the layout
// viewport Chrome reports is fractional: measured at a 1200x800 window the root
// sat at x = 0.2 CSS px, a quarter of a device pixel, so the whole root layer
// was composited off the device grid. Application.applyRootLayout measures the
// painted edge and adds a translate that moves it onto the nearest whole device
// pixel; these tests pin the arithmetic of that correction.

const RATIOS = [1, 1.25, 1.5, 1.75];

/** Edges a centred root can land on: LayoutUnit steps (1/64 px) and arbitrary decimals. */
function sampleEdges(): number[] {
    const edges: number[] = [];
    for (let i = 0; i <= 640; i++) edges.push(i / 64);
    for (let i = 0; i <= 400; i++) edges.push(i * 0.37 + 0.013);
    edges.push(0.2, 0.25, 0.4, 0.5, 0.6, 0.8, 183.2, 191.5, 383.4);
    return edges;
}

const isWhole = (value: number) => Math.abs(value - Math.round(value)) < 1e-9;

describe('deviceGridShift (AC-4)', () => {
    test('the measured case: x = 0.2 CSS px at dpr 1.25 moves back to 0', () => {
        const shift = deviceGridShift({ left: 0.2, top: 0 }, 1.25);
        expect(shift.dx).toBeCloseTo(-0.2, 9);
        expect(shift.dy).toBe(0);
    });

    test('an exact half pixel goes toward the top-left (measured: 0.4 CSS px at dpr 1.25)', () => {
        // The root is an even number of device pixels in an odd viewport, so
        // the slack each side is exactly 0.5; rounding it up would put the right
        // edge 0.4 CSS px past the innerWidth Chrome reports.
        // The values Chrome measured, float noise included.
        const shift = deviceGridShift({ left: 0.4000000059604645, top: 81.20000457763672 }, 1.25);
        expect(shift.dx).toBeCloseTo(-0.4, 4);
        expect(shift.dy).toBeCloseTo(-0.4, 4);
        for (const dpr of RATIOS) {
            for (let k = 0; k < 200; k++) {
                const { dx } = deviceGridShift({ left: (k + 0.5) / dpr, top: 0 }, dpr);
                expect(dx * dpr).toBeCloseTo(-0.5, 9);
            }
        }
    });

    test('every corrected edge lands on a whole device pixel, moved by under half a device pixel', () => {
        for (const dpr of RATIOS) {
            for (const left of sampleEdges()) {
                const top = left * 0.61 + 0.07;
                const { dx, dy } = deviceGridShift({ left, top }, dpr);
                expect(isWhole((left + dx) * dpr)).toBe(true);
                expect(isWhole((top + dy) * dpr)).toBe(true);
                // A half pixel is the rounding tie, which goes toward the
                // top-left; "half" carries the 1e-4 device px epsilon of a
                // measured rect, so the bound is 0.5 plus that epsilon.
                expect(Math.abs(dx * dpr)).toBeLessThanOrEqual(0.5 + 1e-4);
                expect(Math.abs(dy * dpr)).toBeLessThanOrEqual(0.5 + 1e-4);
                // Up only past the tie: a move right or down is under half a pixel.
                if (dx > 0) expect(dx * dpr).toBeLessThan(0.5);
                if (dy > 0) expect(dy * dpr).toBeLessThan(0.5);
            }
        }
    });

    test('an unusable devicePixelRatio or edge asks for no shift', () => {
        for (const dpr of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(deviceGridShift({ left: 0.2, top: 0.3 }, dpr)).toEqual({ dx: 0, dy: 0 });
        }
        const partial = deviceGridShift({ left: Number.NaN, top: 0.2 }, 1.25);
        expect(partial.dx).toBe(0);
        expect(partial.dy).toBeCloseTo(-0.2, 9);
    });
});

describe('a root already on the device grid is left alone (AC-5)', () => {
    test('whole-device-pixel edges give zero shift and a transform without translate', () => {
        for (const dpr of RATIOS) {
            for (let k = 0; k <= 800; k++) {
                // k / dpr in doubles is not always exact (0.8 x 1.25 is
                // 1.0000000000000002), which is what the epsilon absorbs.
                const edge = k / dpr;
                const shift = deviceGridShift({ left: edge, top: edge }, dpr);
                expect(shift).toEqual({ dx: 0, dy: 0 });
                expect(rootTransform(1, shift)).toBe('');
                expect(rootTransform(1 / dpr, shift)).toBe(dpr === 1 ? '' : `scale(${1 / dpr})`);
                expect(rootTransform(0.8, shift)).not.toContain('translate');
            }
        }
    });

    test('a shift goes first, in unscaled parent px, and alone when the scale is 1', () => {
        expect(rootTransform(0.8, { dx: -0.2, dy: 0.4 })).toBe('translate(-0.2px, 0.4px) scale(0.8)');
        expect(rootTransform(1, { dx: -0.2, dy: 0 })).toBe('translate(-0.2px, 0px)');
        expect(rootTransform(undefined, { dx: 0, dy: 0.4 })).toBe('translate(0px, 0.4px)');
    });
});

describe('the correction keeps a centred root inside the window (AC-6)', () => {
    test('left stays >= 0 and right stays <= the window for every slack', () => {
        for (const dpr of RATIOS) {
            for (const inner of [960, 960.4, 1092.8, 1229.6, 1536.75]) {
                for (let w = inner; w > inner - 8; w -= 0.0371) {
                    const left = (inner - w) / 2;
                    const { dx } = deviceGridShift({ left, top: 0 }, dpr);
                    expect(left + dx).toBeGreaterThanOrEqual(-1e-9);
                    expect(left + dx + w).toBeLessThanOrEqual(inner + 1e-9);
                }
            }
        }
    });
});
