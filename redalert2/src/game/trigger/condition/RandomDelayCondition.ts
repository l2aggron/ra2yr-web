import { GameSpeed } from "@/game/GameSpeed";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
export class RandomDelayCondition extends TriggerCondition {
    private elapsedTicks: number = 0;
    private timerTicks?: number;
    check(e: any): boolean {
        if (!this.timerTicks) {
            this.timerTicks = Math.floor((e.generateRandomInt(50, 150) / 100) * Number(this.event.params[1])) * GameSpeed.BASE_TICKS_PER_SECOND;
        }
        return this.elapsedTicks++ > this.timerTicks;
    }
    reset(): void {
        this.timerTicks = undefined;
        this.elapsedTicks = 0;
    }
    /** SPEC-NET-HASHCOV-8: the ticks counted so far, then the drawn delay as it is, -1 before the draw. The
     * delay is read raw: `check` draws it on first use, and the hash must never draw a number. */
    getHashFields(out: number[]): void {
        out.push(this.elapsedTicks, this.timerTicks ?? -1);
    }
    debugGetFields(): Record<string, unknown> {
        return { elapsedTicks: this.elapsedTicks, timerTicks: this.timerTicks ?? -1 };
    }
}
