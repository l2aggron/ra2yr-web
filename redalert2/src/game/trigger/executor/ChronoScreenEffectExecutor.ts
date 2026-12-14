import { ChronoScreenEffectEvent } from '@/game/event/ChronoScreenEffectEvent';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
/**
 * Action 127 "Chrono Screen Effect for", P2 = frame count (0x6DD8B0 case 127, asm:1269252-1269253;
 * TAction wrapper 0x6E2F90, asm:1274634-1274635). The screen side (GameScreen) runs the effect;
 * a count of 0 or less does nothing there (0x53B460 c:264169, SPEC-TRIG-100).
 */
export class ChronoScreenEffectExecutor extends TriggerExecutor {
    execute(context: any): void {
        context.events.dispatch(new ChronoScreenEffectEvent(Number(this.action.params[1])));
    }
}
