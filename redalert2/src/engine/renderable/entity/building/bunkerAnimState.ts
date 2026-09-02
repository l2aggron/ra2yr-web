/**
 * Tank bunker (Bunker=yes) SPECIAL animation state.
 *
 * Retail artmd.ini [NATBNK] uses the four SPECIAL slots as two pairs of
 * halves: SpecialAnim/SpecialAnimTwo (NATBNK_A/_B, in front of and behind the
 * occupant) open the bunker and then hold on their `LoopCount=-1` tail for as
 * long as it is manned, while SpecialAnimThree/SpecialAnimFour (NATBNK_A2/_B2)
 * are the same halves closing, played once on release.
 *
 * Kept as plain functions so the phase logic can be tested without a renderer.
 */
export enum BunkerAnimPhase {
    Closed = 0,
    Open = 1,
    Closing = 2,
}

/** SPECIAL slot indices, in SpecialAnim..SpecialAnimFour order. */
export const BUNKER_OPEN_INDICES: readonly number[] = [0, 1];
export const BUNKER_CLOSE_INDICES: readonly number[] = [2, 3];

/**
 * The phase a bunker moves to. A bunker that was never manned stays Closed, so
 * the closing pair only ever plays after an actual release.
 */
export function nextBunkerPhase(phase: BunkerAnimPhase, occupied: boolean, closeFinished: boolean): BunkerAnimPhase {
    if (occupied) {
        return BunkerAnimPhase.Open;
    }
    if (phase === BunkerAnimPhase.Open) {
        return BunkerAnimPhase.Closing;
    }
    if (phase === BunkerAnimPhase.Closing && closeFinished) {
        return BunkerAnimPhase.Closed;
    }
    return phase;
}

/** Visibility of the four SPECIAL slots for a phase, indexed by slot. */
export function bunkerSpecialVisibility(phase: BunkerAnimPhase): boolean[] {
    const visibility = [false, false, false, false];
    const shown = phase === BunkerAnimPhase.Open
        ? BUNKER_OPEN_INDICES
        : phase === BunkerAnimPhase.Closing
            ? BUNKER_CLOSE_INDICES
            : [];
    for (const index of shown) {
        visibility[index] = true;
    }
    return visibility;
}

export interface BunkerPhaseChange {
    phase: BunkerAnimPhase;
    /** Whether the caller must (re)apply the phase's visibility and restart it. */
    changed: boolean;
}

/**
 * The phase a bunker moves to, and whether that is a change the renderer has to
 * act on. `previous` is undefined until the first pass: a ShpRenderable is born
 * visible and `Building.setAnimation` deliberately leaves a bunker's SPECIAL
 * slots alone, so the closed state has to be applied once even though the phase
 * it resolves to is already `Closed` — otherwise an empty bunker rests open.
 */
export function bunkerPhaseTransition(previous: BunkerAnimPhase | undefined, occupied: boolean, closeFinished: boolean): BunkerPhaseChange {
    const phase = nextBunkerPhase(previous ?? BunkerAnimPhase.Closed, occupied, closeFinished);
    return { phase, changed: phase !== previous };
}
