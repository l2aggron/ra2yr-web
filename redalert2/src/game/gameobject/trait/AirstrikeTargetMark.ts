/**
 * The mark a laser designator's airstrike puts on its building target.
 *
 * Retail `AirstrikeClass::SpawnAircraft` (@0x41D860) and `ReassignTarget`
 * (@0x41DA20) write four things onto a building target: the link back to the
 * strike, a 100000-frame airstrike timer, the RGB triple from `[ColorAdd]`
 * indexed by `[AudioVisual] LaserTargetColor`, and tint stage 1. There is no
 * marker animation - the target is tinted, and the intensity is animated from
 * the timer by `TechnoClass::GetAirstrikeTintIntensity` (@0x70E4B0).
 */
export interface AirstrikeTargetMark {
    /** The strike that owns the mark; only its owner may clear it. */
    source: unknown;
    /** `[ColorAdd]` RGB triple, in the 5-6-5 domain rulesmd.ini writes. */
    color: number[];
    /** Retail's tint stage; the mark starts on stage 1. */
    tintStage: number;
    /** Frames the mark lasts if nothing clears it (retail hardcodes 100000). */
    timerTicks: number;
}
