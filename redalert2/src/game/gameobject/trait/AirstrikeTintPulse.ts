import { AirstrikeTargetMark } from "@/game/gameobject/trait/AirstrikeTargetMark";

/**
 * The per-frame stage automaton, `TechnoClass::UpdateAirstrikeTintStage`
 * (@0x70E920). It reads the mark's own `AirstrikeTintTimer` remainder
 * (`tintTicks`) and, on the frame that remainder would reach zero, moves
 * `tintStage` on and charges the next stage's duration. Stages 6 and 10 do
 * not run off `tintTicks` at all: 6 is gated on the mark's overall
 * `timerTicks` (the countdown to 30 that opens the closing flash) and 10 is
 * terminal.
 */
export function tickAirstrikeTintPulse(mark: AirstrikeTargetMark, game: { generateRandomInt?: (min: number, max: number) => number }): void {
    const stage = mark.tintStage;
    // 0070E984-0070E9AF: stage 0 always starts the pulse, no gate at all.
    if (stage === 0) {
        mark.tintStage = 1;
        mark.tintTicks = 6;
        return;
    }
    // 0070E96E-0070E977 + 0070EC8F: any stage past 9 collapses to 10, terminal.
    if (stage > 9) {
        mark.tintStage = 10;
        return;
    }
    // 0070EB88-0070EBC7: stage 6 is driven by the mark's own timer, not tintTicks.
    if (stage === 6) {
        if (mark.timerTicks <= 30) {
            mark.tintStage = 7;
            mark.tintTicks = 6;
        }
        return;
    }
    // The `CDTimerClass::GetTimeLeft` gate every other branch shares: hold the
    // stage and count the remainder down until the expiring tick.
    if (mark.tintTicks > 1) {
        mark.tintTicks--;
        return;
    }
    switch (stage) {
        case 1:
            // 0070E9B0-0070EA03
            mark.tintStage = 2;
            mark.tintTicks = 4;
            break;
        case 2:
            // 0070EA31-0070EA62: Randomizer::RandomRanged(-5, 5) @0x65C7E0, both
            // bounds included.
            // ceiling: a caller with no RNG (a test double that never drives a
            // mark this far) gets the midpoint instead of a crash; every real
            // Game.generateRandomInt is always defined.
            mark.tintStage = 3;
            mark.tintTicks = 20 + (game.generateRandomInt?.(-5, 5) ?? 0);
            break;
        case 3:
            // 0070EA6B-0070EABE
            mark.tintStage = 4;
            mark.tintTicks = 64;
            break;
        case 4:
            // 0070EABF-0070EB12
            mark.tintStage = 5;
            mark.tintTicks = 64;
            break;
        case 5:
            // 0070EB40-0070EB87: the 4<->5 loop keeps going until timerTicks
            // drops below 158, then falls through to stage 6.
            if (mark.timerTicks >= 158) {
                mark.tintStage = 4;
                mark.tintTicks = 64;
            }
            else {
                mark.tintStage = 6;
            }
            break;
        case 7:
            // 0070EBC8-0070EC1B
            mark.tintStage = 8;
            mark.tintTicks = 4;
            break;
        case 8:
            // 0070EC1C-0070EC6B
            mark.tintStage = 9;
            mark.tintTicks = 20;
            break;
        case 9:
            // 0070EC6C-0070EC8D
            mark.tintStage = 10;
            break;
    }
}

/**
 * The pure intensity curve, `TechnoClass::GetAirstrikeTintIntensity`
 * (@0x70E4B0). `rem` is the mark's `tintTicks` remainder; `intensity` is the
 * base value being scaled. Outside stages 1..9 the input passes through
 * unchanged - no scaling, no 2000 ceiling (@0x70E56D, the default case).
 */
export function getAirstrikeTintIntensity(stage: number, rem: number, intensity: number): number {
    if (!(stage >= 1 && stage <= 9)) {
        return intensity;
    }
    let f: number;
    switch (stage) {
        case 1:
        case 7:
            // 0070E4ED
            f = Math.trunc(((12 - rem) * 256) / 6);
            break;
        case 2:
        case 8:
            // 0070E509
            f = 512;
            break;
        case 3:
        case 9:
            // 0070E53D
            f = Math.trunc(((rem + 20) * 256) / 20);
            break;
        case 4:
            // 0070E510
            f = Math.trunc(((128 - rem) * 256) / 64);
            break;
        case 5:
            // 0070E525
            f = Math.trunc(((rem + 64) * 256) / 64);
            break;
        default:
            // stage 6, 0070E536
            f = 256;
            break;
    }
    // 0070E556-0070E562: imul, sar 8 (arithmetic shift - safe here, both
    // operands are always non-negative), clamp to 2000.
    return Math.min(2000, (intensity * f) >> 8);
}
