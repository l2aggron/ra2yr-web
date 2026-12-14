import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { timerExpired, type TriggerTimer } from "@/game/trigger/triggerWalk";
/**
 * Event 13 "Elapsed time": true once the trigger's one timer has run out, `tick - start >= duration`
 * (0x71E940 c:657384-657397, SPEC-TRIG-88). The duration `Value * 15` is armed by the trigger's
 * ResetTimers (`TriggerManager.resetTimers`, 0x726400 c:664580-664588), not by the event.
 */
export class ElapsedTimeCondition extends TriggerCondition {
    check(context: any, _events: any[], timer: TriggerTimer): boolean {
        return timerExpired(timer, context.currentTick);
    }
}
