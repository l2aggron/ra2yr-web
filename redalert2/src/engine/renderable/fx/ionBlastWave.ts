// SPEC-SW-67..69, 0x53D330. Radii and offsets are in retail pixels.
export const LIFETIME = 79;
export const STEP = 7.1125;
export const AMPLITUDE = 3.5;
export const FREQUENCY = 0.11;
export const PHASE = 38;
export const BIAS = 3;
export const FALLOFF = 51;

export function outerRadius(n: number): number {
    return STEP * Math.min(n, 35);
}

export function innerRadius(n: number): number {
    return Math.min(-57 + 1.2 * STEP * n, outerRadius(n));
}

export function displacement(r: number, n: number): number {
    if (n < 1 || n >= 36 || r < innerRadius(n) || r > outerRadius(n)) return 0;
    const wave = AMPLITUDE * Math.sin(FREQUENCY * (r - STEP * n + PHASE)) + BIAS;
    const d = Math.trunc(wave / (r / FALLOFF + 1) + 0.5);
    return d > 0 && d < 6 ? d : 0;
}
