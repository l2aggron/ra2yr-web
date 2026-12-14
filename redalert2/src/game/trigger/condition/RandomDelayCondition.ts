import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { timerExpired, type TriggerTimer } from "@/game/trigger/triggerWalk";
/**
 * Event 51 "Random delay": the same test as event 13 on the trigger's one timer (0x71E940
 * c:657384-657397, SPEC-TRIG-88). The duration `(Random(0, Value) + Value / 2) * 15` is drawn by the
 * trigger's ResetTimers (`TriggerManager.resetTimers`, 0x726400 c:664589-664598), not by the event.
 */
export class RandomDelayCondition extends TriggerCondition {
    check(context: any, _events: any[], timer: TriggerTimer): boolean {
        return timerExpired(timer, context.currentTick);
    }
}
