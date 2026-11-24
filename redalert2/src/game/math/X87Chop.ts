/**
 * IEEE arithmetic rounded toward zero, the way retail gamemd.exe runs its x87 code.
 *
 * WinMain calls `_controlfp(0x300, 0x300)` at 0x6BBFB7 and never resets it, so the control word
 * is 0xE7F for the whole game: 53-bit precision, rounding control = chop. `_ftol` 0x7C5F00
 * (ReSource `Math::RoundToInt`) truncates and re-imposes 0xE7F. A product such as
 * 600 x 0.7 therefore lands one ulp under 420 in retail, where a JS product rounds to 420.
 *
 * Each operation is exact: the operands are split into BigInt mantissa x 2^exponent, the exact
 * result is truncated to the target precision, and the result is rebuilt from bits. No host
 * floating-point rounding is involved, so the result is the same on every engine.
 *
 * ceiling: the x87 keeps a 15-bit exponent inside its registers, so a retail intermediate
 * cannot overflow or go subnormal before it is stored. These helpers use the IEEE double range
 * for every step. The two agree for every result in the normal double range, which covers all
 * game arithmetic seen so far; an exponent-range emulation would be the upgrade path.
 */

interface Parts {
    negative: boolean;
    mantissa: bigint;
    exponent: number;
}

const scratch = new DataView(new ArrayBuffer(8));

/** Exact split of a finite non-zero double into (-1)^negative x mantissa x 2^exponent. */
function split(value: number): Parts {
    scratch.setFloat64(0, value);
    const high = scratch.getUint32(0);
    const low = scratch.getUint32(4);
    const biased = (high >>> 20) & 0x7ff;
    const fraction = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
    return biased === 0
        ? { negative: high >>> 31 === 1, mantissa: fraction, exponent: -1074 }
        : { negative: high >>> 31 === 1, mantissa: fraction | (1n << 52n), exponent: biased - 1075 };
}

/** Exactly 2^n for n in [-1074, 1023], built from bits. */
function powerOfTwo(n: number): number {
    if (n >= -1022) {
        scratch.setUint32(0, (n + 1023) << 20);
        scratch.setUint32(4, 0);
    } else if (n >= -1042) {
        scratch.setUint32(0, 1 << (n + 1074 - 32));
        scratch.setUint32(4, 0);
    } else {
        scratch.setUint32(0, 0);
        scratch.setUint32(4, 2 ** (n + 1074));
    }
    return scratch.getFloat64(0);
}

function bitLength(value: bigint): number {
    return value.toString(2).length;
}

interface Format {
    precision: number;
    minExponent: number;
    maxExponent: number;
    maxFinite: number;
}

const DOUBLE: Format = { precision: 53, minExponent: -1074, maxExponent: 1023, maxFinite: Number.MAX_VALUE };
const FLOAT32: Format = { precision: 24, minExponent: -149, maxExponent: 127, maxFinite: 3.4028234663852886e38 };

/**
 * (-1)^negative x numerator / denominator x 2^exponent truncated toward zero to `format`.
 * numerator and denominator are positive.
 */
function truncate(negative: boolean, numerator: bigint, denominator: bigint, exponent: number, format: Format): number {
    const { precision } = format;
    let shift = precision - (bitLength(numerator) - bitLength(denominator));
    const quotientAt = (s: number) =>
        s >= 0 ? (numerator << BigInt(s)) / denominator : numerator / (denominator << BigInt(-s));
    let quotient = quotientAt(shift);
    while (quotient >= 1n << BigInt(precision)) {
        quotient = quotientAt(--shift);
    }
    while (quotient < 1n << BigInt(precision - 1)) {
        quotient = quotientAt(++shift);
    }
    let lsbExponent = exponent - shift;
    if (lsbExponent + precision - 1 > format.maxExponent) {
        // Round toward zero never overflows to infinity: it stops at the largest finite value.
        return negative ? -format.maxFinite : format.maxFinite;
    }
    if (lsbExponent < format.minExponent) {
        shift = exponent - format.minExponent;
        quotient = quotientAt(shift);
        lsbExponent = format.minExponent;
    }
    // quotient < 2^precision <= 2^53, so Number() is exact, and so is the product with 2^lsb.
    const magnitude = Number(quotient) * powerOfTwo(lsbExponent);
    return negative ? -magnitude : magnitude;
}

/** Zero, infinite or NaN operands give the same result in every rounding mode. */
function special(a: number, b: number): boolean {
    return a === 0 || b === 0 || !Number.isFinite(a) || !Number.isFinite(b);
}

export class X87Chop {
    /** a x b, rounded toward zero to a double (x87 `fmul`/`fimul` under 0xE7F). */
    static mul(a: number, b: number): number {
        if (special(a, b)) {
            return a * b;
        }
        const x = split(a);
        const y = split(b);
        return truncate(x.negative !== y.negative, x.mantissa * y.mantissa, 1n, x.exponent + y.exponent, DOUBLE);
    }

    /** a / b, rounded toward zero to a double (x87 `fdiv`/`fidiv` under 0xE7F). */
    static div(a: number, b: number): number {
        if (special(a, b)) {
            return a / b;
        }
        const x = split(a);
        const y = split(b);
        return truncate(x.negative !== y.negative, x.mantissa, y.mantissa, x.exponent - y.exponent, DOUBLE);
    }

    /** a + b, rounded toward zero to a double (x87 `fadd` under 0xE7F). */
    static add(a: number, b: number): number {
        if (special(a, b)) {
            return a + b;
        }
        const x = split(a);
        const y = split(b);
        const exponent = Math.min(x.exponent, y.exponent);
        const xs = (x.negative ? -x.mantissa : x.mantissa) << BigInt(x.exponent - exponent);
        const ys = (y.negative ? -y.mantissa : y.mantissa) << BigInt(y.exponent - exponent);
        const sum = xs + ys;
        if (sum === 0n) {
            return 0; // An exact zero sum is +0 under round toward zero.
        }
        return truncate(sum < 0n, sum < 0n ? -sum : sum, 1n, exponent, DOUBLE);
    }

    /** a - b, rounded toward zero to a double (x87 `fsub`/`fsubr` under 0xE7F). */
    static sub(a: number, b: number): number {
        return X87Chop.add(a, -b);
    }

    /** A double stored to a float32 under round toward zero (x87 `fstp dword` under 0xE7F). */
    static toFloat32(a: number): number {
        if (a === 0 || !Number.isFinite(a)) {
            return Math.fround(a);
        }
        const x = split(a);
        return truncate(x.negative, x.mantissa, 1n, x.exponent, FLOAT32);
    }
}
