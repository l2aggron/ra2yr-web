/**
 * The Iron Curtain's brightness pulse. Retail keeps it on every techno as
 * `IronTintStage` (`TechnoClass+0x1A4`) and `IronTintTimer` (`+0x198`), next
 * to the Iron Curtain's own timer (`+0x18C`). The Force Shield is the same
 * state with a flag (`+0x1C4`), so it pulses the same way.
 *
 * The shape, in 1/256ths of the normal brightness: an opening flash
 * (256 -> 512 over stage 1, held on stage 2), a fall to 51 (stage 3), a
 * 51 -> 128 -> 51 breath that repeats every 24 frames (stages 4 and 5), a
 * short flat hold at 51 (stage 6), and the closing flash over the last 30
 * frames (51 -> 512 on stage 7, held on 8, back to 256 on 9).
 */
export interface IronTintState {
    /** Retail's `IronTintStage`: 0 off, 1..9 the pulse, 10 finished. */
    tintStage: number;
    /** Frames left on the current stage, the `IronTintTimer` remainder. */
    tintTicks: number;
}

/**
 * The per-frame stage automaton @0x70E5A0, called from `TechnoClass::Update`
 * (`gamemd.exe.c:630295`). `curtainTicksLeft` is the Iron Curtain timer's
 * remainder; 0 means the object is not under the curtain, which is retail's
 * `IsIronCurtained()` gate (vtable +0x160) at the top of the routine.
 *
 * The remainder convention is `AirstrikeTintPulse.ts`'s: a stage charged with
 * N frames holds for N - 1 further calls and moves on in the N-th, the frame
 * retail's `CDTimerClass` remainder reaches zero.
 */
export function tickIronTintPulse(state: IronTintState, curtainTicksLeft: number, game: { generateRandomInt: (min: number, max: number) => number }): void {
    // 0070E8FE: not curtained -> stage 0, whatever the stage was.
    if (curtainTicksLeft <= 0) {
        state.tintStage = 0;
        return;
    }
    const stage = state.tintStage;
    // 0070E5CD: stage 0 starts the pulse on the first frame under the curtain.
    if (stage === 0) {
        state.tintStage = 1;
        state.tintTicks = 6;
        return;
    }
    // The jump table's default case: anything past 9 is 10, terminal while
    // the curtain lasts.
    if (!(stage >= 1 && stage <= 9)) {
        state.tintStage = 10;
        return;
    }
    // Stage 6 does not run off the stage timer: it waits for the curtain's
    // own timer to reach the 30 frames the closing flash needs (6 + 4 + 20).
    if (stage === 6) {
        if (curtainTicksLeft <= 30) {
            state.tintStage = 7;
            state.tintTicks = 6;
        }
        return;
    }
    if (state.tintTicks > 1) {
        state.tintTicks--;
        return;
    }
    switch (stage) {
        case 1:
            state.tintStage = 2;
            state.tintTicks = 4;
            break;
        case 2:
            // `Random::Range(Scenario + 0x218, -5, 5) + 20`: the synced
            // generator, both bounds included. One draw per curtain.
            state.tintStage = 3;
            state.tintTicks = 20 + game.generateRandomInt(-5, 5);
            break;
        case 3:
            state.tintStage = 4;
            state.tintTicks = 8;
            break;
        case 4:
            state.tintStage = 5;
            state.tintTicks = 16;
            break;
        case 5:
            // The 4 <-> 5 breath goes round again only while a whole period
            // (24) plus the closing flash (30) still fits.
            if (curtainTicksLeft >= 54) {
                state.tintStage = 4;
                state.tintTicks = 8;
            }
            else {
                state.tintStage = 6;
            }
            break;
        case 7:
            state.tintStage = 8;
            state.tintTicks = 4;
            break;
        case 8:
            state.tintStage = 9;
            state.tintTicks = 20;
            break;
        case 9:
            state.tintStage = 10;
            break;
    }
}

/**
 * The brightness curve @0x70E380 (`gamemd.exe.c:644384-644442`). `rem` is the
 * stage timer's remainder, `intensity` the draw's brightness (retail: 1000 is
 * normal light). Outside stages 1..9 the input passes through untouched, with
 * no ceiling.
 */
export function getIronTintIntensity(stage: number, rem: number, intensity: number): number {
    let f: number;
    switch (stage) {
        case 1:
            f = Math.trunc(((12 - rem) * 256) / 6);
            break;
        case 2:
        case 8:
            f = 512;
            break;
        case 3:
            f = Math.trunc((461 * rem + 1020) / 20);
            break;
        case 4:
            f = Math.trunc((1024 - 77 * rem) / 8);
            break;
        case 5:
            f = Math.trunc((77 * rem + 816) / 16);
            break;
        case 6:
            f = 51;
            break;
        case 7:
            f = Math.trunc((3072 - 461 * rem) / 6);
            break;
        case 9:
            f = Math.trunc(((rem + 20) * 256) / 20);
            break;
        default:
            return intensity;
    }
    // imul, sar 8, then the ceiling: 2000 is twice the normal 1000, the top
    // of the blitter's brightness table.
    return Math.min(2000, (intensity * f) >> 8);
}
