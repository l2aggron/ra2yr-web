import { describe, expect, test } from 'bun:test';
import { X87Chop } from '@/game/math/X87Chop';

// Retail gamemd.exe runs its x87 code under control word 0xE7F (53-bit precision, round toward
// zero): WinMain _controlfp(0x300, 0x300) at 0x6BBFB7, re-imposed by _ftol 0x7C5F00.

const view = new DataView(new ArrayBuffer(8));
function bits(value: number): string {
    view.setFloat64(0, value);
    return view.getBigUint64(0).toString(16);
}
/** The neighbouring double one ulp closer to zero (finite, non-zero input). */
function towardZero(value: number): number {
    view.setFloat64(0, value);
    view.setBigUint64(0, view.getBigUint64(0) - 1n);
    return view.getFloat64(0);
}

// Dekker/Veltkamp error-free product, independent of the BigInt path: a * b = p + e exactly.
function split(a: number): [number, number] {
    const c = 134217729 * a; // 2^27 + 1
    const high = c - (c - a);
    return [high, a - high];
}
function productError(a: number, b: number, p: number): number {
    const [ah, al] = split(a);
    const [bh, bl] = split(b);
    return ((ah * bh - p) + ah * bl + al * bh) + al * bl;
}
/** Round-toward-zero product from the nearest product and the sign of its error. */
function chopFromNearest(p: number, error: number): number {
    return error === 0 || Math.sign(error) === Math.sign(p) ? p : towardZero(p);
}

describe('X87Chop known cases', () => {
    test('600 x 0.7 lands one ulp under 420, where round-to-nearest gives 420', () => {
        expect(600 * 0.7).toBe(420);
        expect(X87Chop.mul(600, 0.7)).toBe(419.99999999999994);
        expect(X87Chop.mul(600, 0.7)).toBe(420 - 2 ** -44);
        expect(X87Chop.mul(-600, 0.7)).toBe(-419.99999999999994);
    });
    test('then x the retail 0.9 constant truncates to 377 (round-to-nearest gives 378)', () => {
        expect(bits(0.9)).toBe('3feccccccccccccd'); // dbl_7F4E80
        expect(Math.trunc(600 * 0.7 * 0.9)).toBe(378);
        expect(Math.trunc(X87Chop.mul(X87Chop.mul(600, 0.7), 0.9))).toBe(377);
    });
    test('exact products and quotients agree with round-to-nearest', () => {
        expect(X87Chop.mul(3, 0.5)).toBe(1.5);
        expect(X87Chop.mul(944, Math.fround(0.8))).toBe(944 * Math.fround(0.8));
        expect(X87Chop.mul(660, 1.5)).toBe(990);
        expect(X87Chop.div(63, 0.75)).toBe(84);
        expect(X87Chop.div(1, 3)).toBe(1 / 3); // nearest rounds down here, so it is the chop result
    });
    test('a quotient that rounds up to nearest is one ulp lower under chop', () => {
        expect(bits(1 / 10)).toBe('3fb999999999999a');
        expect(bits(X87Chop.div(1, 10))).toBe('3fb9999999999999');
        expect(X87Chop.div(-1, 10)).toBe(-towardZero(0.1));
    });
    test('a difference that rounds up to 1 stays under 1', () => {
        expect(1 - 2 ** -60).toBe(1);
        expect(X87Chop.sub(1, 2 ** -60)).toBe(1 - 2 ** -53);
        expect(X87Chop.sub(0.75, 0.75)).toBe(0);
        expect(Object.is(X87Chop.sub(0.75, 0.75), 0)).toBe(true);
        expect(X87Chop.add(0.5, 0.25)).toBe(0.75);
    });
    test('a float32 store truncates: 0.8 -> 0x3F4CCCCC, not the nearest 0x3F4CCCCD', () => {
        expect(Math.fround(0.8)).toBe(0.800000011920929);
        expect(X87Chop.toFloat32(0.8)).toBe(0.7999999523162842);
        expect(X87Chop.toFloat32(0.7)).toBe(Math.fround(0.7)); // nearest rounds down for 0.7
        expect(X87Chop.toFloat32(1)).toBe(1);
        expect(X87Chop.toFloat32(-0.8)).toBe(-0.7999999523162842);
        expect(X87Chop.toFloat32(1e39)).toBe(3.4028234663852886e38);
    });
    test('range edges: no overflow to infinity, subnormals truncate', () => {
        expect(X87Chop.mul(Number.MAX_VALUE, 2)).toBe(Number.MAX_VALUE);
        expect(X87Chop.mul(-Number.MAX_VALUE, 2)).toBe(-Number.MAX_VALUE);
        // 1.5 x the smallest subnormal: nearest-even gives 2, chop gives 1.
        expect(3 * Number.MIN_VALUE * 0.5).toBe(2 * Number.MIN_VALUE);
        expect(X87Chop.mul(3 * Number.MIN_VALUE, 0.5)).toBe(Number.MIN_VALUE);
        expect(X87Chop.mul(2 ** -1000, 2 ** -60)).toBe(2 ** -1060);
    });
    test('zero, infinite and NaN operands follow IEEE', () => {
        expect(X87Chop.mul(0, 5)).toBe(0);
        expect(X87Chop.div(1, 0)).toBe(Infinity);
        expect(X87Chop.mul(Infinity, 2)).toBe(Infinity);
        expect(Number.isNaN(X87Chop.div(0, 0))).toBe(true);
    });
});

describe('X87Chop against an independent error-free transformation', () => {
    // Deterministic LCG; operands span game-like magnitudes.
    let seed = 0x2545f491;
    const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
    test('mul: 5000 pairs equal the Dekker-derived chop product', () => {
        for (let i = 0; i < 5000; i++) {
            const a = Math.floor(next() * 40000) + 1;
            const b = (next() + 0.01) * (i % 2 ? 1 : 3.7);
            const p = a * b;
            expect(X87Chop.mul(a, b)).toBe(chopFromNearest(p, productError(a, b, p)));
        }
    });
    test('div: 5000 pairs equal the Dekker-derived chop quotient', () => {
        for (let i = 0; i < 5000; i++) {
            const a = Math.floor(next() * 40000) + 1;
            const b = Math.fround(next() * 0.99 + 0.01);
            const q = a / b;
            // a - q * b exactly: its sign says whether q is above or below a / b.
            const residual = -(productError(q, b, q * b) + (q * b - a));
            const expected = residual === 0 || Math.sign(residual) === Math.sign(q) ? q : towardZero(q);
            expect(X87Chop.div(a, b)).toBe(expected);
        }
    });
});
