import { X87Chop } from "@/game/math/X87Chop";

/**
 * Retail's table sine, `Math::SinCos` 0x4CACB0 (ReSource asm 354081-354114): the sine of
 * every table-driven effect in gamemd.exe - the hover bob (0x513D20), the hover and
 * jumpjet movement vectors, projectile flight.
 *
 * The table is `flt_84F084`, stored in the exe's .data (file offset 0x44F084): 8192
 * float32 entries for one turn, and a quarter turn more for the cosine entry point
 * 0x4CAD00 (ReSource `Math::ArcTan2`, asm 354123-354160), which reads the same table 2048
 * entries on, up to index 10239. Entry i is the double sin(i x 2pi / 8192) stored to a
 * float32 under round toward zero, so 3997 of the first 8192 entries sit one float32 ulp
 * under `Math.fround(Math.sin(...))`. This module rebuilds the table in integer
 * arithmetic, with no host sine: `Math.sin` is not the same on every engine, and the match
 * hashes what this table feeds. The rebuilt table was compared with the exe entry by
 * entry; the test pins its FNV-1a hash.
 *
 * Two entries are not a truncated sine. Entry 4096 holds 1.2246063538223773e-16, the x87
 * `fsin` of the double pi (its 66-bit pi reduction), where the exact sine is 0. Entry 8192
 * (file offset 0x457084) holds -2.4492127076447545e-16, the `fsin` of the double 2 pi.
 * Entries 8193..10239 equal entries 1..2047 bit for bit.
 */

/**
 * flt_8223B0, the scale of the sine entry point, and flt_8223B4, the scale of the cosine
 * one: both hold 16384 / 2pi as a float32 (bits 0x4522F983). The scaled angle counts half
 * table steps.
 */
const HALF_STEPS_PER_RADIAN = 2607.594482421875;
/** The entries of one turn. */
const TABLE_SIZE = 8192;
const QUARTER = TABLE_SIZE / 4;
/** The entries the cosine entry point can reach: one turn and a quarter. */
const EXTENDED_SIZE = TABLE_SIZE + QUARTER;
/** Entry 4096 of flt_84F084 (bits 0x250D3000). */
const SIN_PI_ARTEFACT = 1.2246063538223773e-16;
/** Entry 8192 of flt_84F084 (bits 0xA58D3000). */
const SIN_TWO_PI_ARTEFACT = -2.4492127076447545e-16;

const FRACTION_BITS = 96n;
const ONE = 1n << FRACTION_BITS;
/** floor(pi x 2^96). */
const PI = 0x3243f6a8885a308d313198a2en;

/** sin(a) or cos(a) for a fixed-point a in [0, pi/4]: the Taylor series, every division truncated. */
function series(a: bigint, cosine: boolean): bigint {
    const square = (a * a) >> FRACTION_BITS;
    let term = cosine ? ONE : a;
    let sum = term;
    let negative = true;
    for (let n = cosine ? 1n : 2n; term !== 0n; n += 2n) {
        term = ((term * square) >> FRACTION_BITS) / (n * (n + 1n));
        sum += negative ? -term : term;
        negative = !negative;
    }
    return sum;
}

/** A positive fixed-point value truncated to 24 significant bits: the float32 store under chop. */
function chopToFloat32(value: bigint): number {
    if (value === 0n) {
        return 0;
    }
    const bits = value.toString(2).length;
    const shift = bits - 24;
    const mantissa = shift > 0 ? value >> BigInt(shift) : value << BigInt(-shift);
    return Number(mantissa) * 2 ** (shift - Number(FRACTION_BITS));
}

function buildTable(): Float32Array {
    // The first quarter wave, entries 0..2048: sin below pi/4, cos of the complement above.
    const quarter = new Float32Array(QUARTER + 1);
    for (let j = 0; j <= QUARTER; j++) {
        const value = j <= QUARTER / 2
            ? series((BigInt(j) * PI) / BigInt(2 * QUARTER), false)
            : series((BigInt(QUARTER - j) * PI) / BigInt(2 * QUARTER), true);
        quarter[j] = chopToFloat32(value);
    }
    const table = new Float32Array(EXTENDED_SIZE);
    for (let i = 0; i < EXTENDED_SIZE; i++) {
        const quadrant = (i >> 11) % 4;
        const j = i & (QUARTER - 1);
        const value = quarter[quadrant % 2 === 0 ? j : QUARTER - j];
        table[i] = quadrant >= 2 ? -value : value;
    }
    table[TABLE_SIZE / 2] = SIN_PI_ARTEFACT;
    table[TABLE_SIZE] = SIN_TWO_PI_ARTEFACT;
    return table;
}

let table: Float32Array | undefined;

/** `flt_84F084[0..10239]`, built on first use. */
export function retailSinTable(): Float32Array {
    return (table ??= buildTable());
}

/**
 * `Math::SinCos(angle)`: t = trunc(angle x flt_8223B0) under chop; the index is t / 2
 * (C division) modulo 8192, taken up by one where t is odd and the index is below 8191.
 */
export function retailSin(angle: number): number {
    const scaled = Math.trunc(X87Chop.mul(angle, HALF_STEPS_PER_RADIAN));
    let index = Math.trunc(scaled / 2) % TABLE_SIZE;
    if (index < 0) {
        index += TABLE_SIZE;
    }
    if (scaled & 1 && index < TABLE_SIZE - 1) {
        index++;
    }
    return retailSinTable()[index];
}

/**
 * The cosine entry point 0x4CAD00 (ReSource `Math::ArcTan2`, asm 354123-354160):
 * t = trunc(angle x flt_8223B4) under chop; the index is t / 2 (C division) modulo 8192
 * plus 2048, taken up by one where t is odd and the index is below 10239. So it reads
 * entries 2048..10239, entry 8192 included: the cosine of 3 pi / 2 is the `fsin` artefact,
 * a value below zero.
 */
export function retailCos(angle: number): number {
    const scaled = Math.trunc(X87Chop.mul(angle, HALF_STEPS_PER_RADIAN));
    let index = Math.trunc(scaled / 2) % TABLE_SIZE;
    if (index < 0) {
        index += TABLE_SIZE;
    }
    index += QUARTER;
    if (scaled & 1 && index < EXTENDED_SIZE - 1) {
        index++;
    }
    return retailSinTable()[index];
}
