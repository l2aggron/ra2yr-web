export function getRandomInt(min: number, max: number): number {
    min = Math.ceil(min);
    max = Math.floor(max);
    return Math.floor(Math.random() * (max - min + 1)) + min;
}
export function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(value, min));
}
export function isBetween(value: number, min: number, max: number): boolean {
    return min <= value && value <= max;
}
export function lerp(start: number, end: number, t: number): number {
    return (1 - t) * start + t * end;
}
export function truncToDecimals(num: number, decimalPlaces: number): number {
    if (!num)
        return num;
    const factor = 10 ** decimalPlaces;
    return (num >= 0 ? Math.floor(num * factor) : Math.ceil(num * factor)) / factor;
}
export function roundToDecimals(num: number, decimalPlaces: number): number {
    if (!num)
        return num;
    const factor = 10 ** decimalPlaces;
    return Math.round(num * factor) / factor;
}
export function floorTo(value: number, significance: number): number {
    if (significance === 0)
        return value;
    return Math.floor(value / significance) * significance;
}
export function fnv32a(data: ArrayLike<number>): number {
    let hash = 0x811c9dc5;
    for (let i = 0; i < data.length; ++i) {
        hash ^= data[i];
        hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
    }
    return hash >>> 0;
}
// One scratch buffer for every call: pushHashDouble allocates nothing.
const hashDoubleView = new DataView(new ArrayBuffer(8));
/**
 * Appends the 8 little-endian bytes of a double to a hash term list (SPEC-NET-HASHCOV-1).
 * `fnv32a` folds each term through ToInt32, so a fraction passed as one term is lost:
 * `fnv32a([0.25])` equals `fnv32a([0])`. Every NaN and `undefined` write the canonical
 * quiet NaN 0x7FF8000000000000, because DataView may keep a NaN's payload and sign, and
 * two engines can differ there.
 */
export function pushHashDouble(out: number[], value: number | undefined): void {
    if (value === undefined || Number.isNaN(value)) {
        out.push(0, 0, 0, 0, 0, 0, 0xf8, 0x7f);
        return;
    }
    hashDoubleView.setFloat64(0, value, true);
    for (let i = 0; i < 8; i++) {
        out.push(hashDoubleView.getUint8(i));
    }
}
/**
 * Appends a string to a hash term list as its length, then its UTF-16 code units
 * (SPEC-NET-HASHCOV-1). Used for rules names and player names, which are the identity of
 * a type or a house where no numeric id exists. `undefined` writes length -1.
 */
export function pushHashString(out: number[], value: string | undefined): void {
    if (value === undefined) {
        out.push(-1);
        return;
    }
    out.push(value.length);
    for (let i = 0; i < value.length; i++) {
        out.push(value.charCodeAt(i));
    }
}
