import { TriggerCondition } from "@/game/trigger/TriggerCondition";
export class CreditsExceedCondition extends TriggerCondition {
    private threshold: number;
    constructor(event: any, context: any) {
        super(event, context);
        this.threshold = Number(event.params[1]);
    }
    check(params: any, context: any): boolean {
        // No trigger house: 0x71E940 skips the own-house tests (c:657639) and the last step returns
        // true (c:657740-657776, SPEC-TRIG-26).
        return !this.player || this.player.credits >= this.threshold;
    }
}
