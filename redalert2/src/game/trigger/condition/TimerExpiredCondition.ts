import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Event 14 "Mission timer expired": true while the mission timer runs with no time left (HasOccured
 * 0x71E940 c:657398-657408). The logic loop stops the timer at its end (0x55AFB0 c:291343-291364), so
 * the event holds for the raises of one update (SPEC-TRIG-96).
 */
export class TimerExpiredCondition extends TriggerCondition {
    check(context: any): boolean {
        return context.countdownTimer.isExpired();
    }
}
