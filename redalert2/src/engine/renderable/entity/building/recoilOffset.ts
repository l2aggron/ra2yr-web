export function recoilOffset(age: number, travel: number, compress: number, hold: number, recover: number): number {
    if (age <= 0 || travel === 0) return 0;
    compress = Math.max(1, compress); // asm:1323165-1323169
    if (age <= compress) return travel * age / compress;
    // At hold <= 1 retail enters recovery on the same tick (asm:1348775-1348782).
    const elapsed = age - compress - (hold > 1 ? hold : 0);
    if (elapsed <= 0) return travel;
    return elapsed >= recover ? 0 : travel * (recover - elapsed) / recover;
}
