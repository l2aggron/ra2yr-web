/**
 * The mark a laser designator's airstrike puts on its building target.
 *
 * Retail `AirstrikeClass::SpawnAircraft` (@0x41D860) and `ReassignTarget`
 * (@0x41DA20) write four things onto a building target: the link back to the
 * strike, a 100000-frame airstrike timer, the RGB triple from `[ColorAdd]`
 * indexed by `[AudioVisual] LaserTargetColor`, and tint stage 0 (`StartAirstrikeTimer`
 * @0x70E300, `0070E30C`). There is no marker animation - the target is
 * tinted, and the intensity is animated from the mark's own tint-stage
 * automaton (`TechnoClass::UpdateAirstrikeTintStage` @0x70E920) and curve
 * (`TechnoClass::GetAirstrikeTintIntensity` @0x70E4B0), see
 * `AirstrikeTintPulse.ts`.
 */
export interface AirstrikeTargetMark {
    /** The strike that owns the mark; only its owner may clear it. */
    source: unknown;
    /** `[ColorAdd]` RGB triple, in the 5-6-5 domain rulesmd.ini writes. */
    color: number[];
    /** Retail's tint stage; the mark starts on stage 0. */
    tintStage: number;
    /** Frames left on the current tint stage, driven by `tickAirstrikeTintPulse`. */
    tintTicks: number;
    /** Frames the mark lasts if nothing clears it (retail hardcodes 100000). */
    timerTicks: number;
}
