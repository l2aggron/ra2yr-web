import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Event 2 "Spied by". No raise site of 1.001 raises kind 2 (none of the 73 RaiseEvent calls carries it), and
 * HasOccured 0x71E940 returns false for it in a raise of any other kind (c:657509). So the event holds in no raise,
 * and the port walks a trigger only inside a raise (SPEC-TRIG-121); a trigger with it never fires (SPEC-TRIG-115). The one stock
 * mission with it is base-RA2 `sov07s.map`, trigger "LabSpied" (review log of `trigger-cell-raise`, AC-31).
 */
export class SpiedByCondition extends TriggerCondition {
    check(): any[] {
        return [];
    }
}
