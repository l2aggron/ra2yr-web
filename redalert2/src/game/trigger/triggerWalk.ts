/**
 * The parts of one trigger walk that retail RegisterEvent 0x7264C0 (c:664612-664650) shares between
 * the events of a trigger: the persistent flag and the one timer (SPEC-TRIG-17, -19, -86..-88).
 * Addresses are gamemd.exe 1.001; `c:` lines of
 * kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/gamemd.exe.c.
 */
import { TriggerEventType } from "@/data/map/trigger/TriggerEventType";

/**
 * The trigger's one timer: retail `Trigger+0x34` (start frame) and `+0x3C` (duration in frames).
 * The constructor 0x725FA0 sets {Frame, 0} (c:664441-664443) before its ResetTimers call.
 */
export interface TriggerTimer {
    start: number;
    duration: number;
}

/**
 * The event kinds whose test sets the persistent flag when it holds, whatever the trigger's house
 * (HasOccured 0x71E940 writes the flag through the pointer RegisterEvent passes, asm:1388575): the
 * entry kinds 1, 24, 25, 26, 59 (c:657567), 53 (c:657590), 54 (c:657609). These cases run before the
 * own-house branch `if (a3)` (c:657639). Kind 24, which the port does not implement, is listed by number.
 */
export const FLAG_KINDS_ALWAYS: ReadonlySet<number> = new Set([
    TriggerEventType.EnteredBy,
    24,
    TriggerEventType.CrossesHorizontalLine,
    TriggerEventType.CrossesVerticalLine,
    TriggerEventType.SpyEnteringAsHouse,
    TriggerEventType.SpyEnteringAsInfantry,
    TriggerEventType.EnteredOrOverflownBy,
]);

/**
 * The event kinds whose test sets the persistent flag only when the trigger has a house: 0x71E940
 * writes the flag for them inside `if (a3)` (c:657639), where `a3` is the trigger's own house
 * (FindOwner, c:664627): 19, 20, 21, 22 build (c:657686, c:657691, c:657698), 32 (c:657710),
 * 57 (c:657719), 23 team leaves the map (c:657734). With no house retail goes to LABEL_122 and the
 * event holds without the flag (c:657740-657776, SPEC-TRIG-26). Kind 23 is not implemented and is
 * listed by number.
 */
export const FLAG_KINDS_WITH_HOUSE: ReadonlySet<number> = new Set([
    TriggerEventType.BuildBuilding,
    TriggerEventType.BuildUnit,
    TriggerEventType.BuildInfantry,
    TriggerEventType.BuildAircraft,
    23,
    TriggerEventType.BuildingExists,
    TriggerEventType.BuildingNotExists,
]);

/** Kinds 13 (ElapsedTime) and 51 (RandomDelay): the two that ResetTimers arms and that read the timer. */
export function isTimerKind(kind: number): boolean {
    return kind === TriggerEventType.ElapsedTime || kind === TriggerEventType.RandomDelay;
}

/** The expiry test of kinds 13 and 51, `Frame - start >= duration` (0x71E940 c:657384-657397). */
export function timerExpired(timer: TriggerTimer, tick: number): boolean {
    return tick - timer.start >= timer.duration;
}
