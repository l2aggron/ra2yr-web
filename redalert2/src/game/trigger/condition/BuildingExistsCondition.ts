import { TriggerCondition } from '../TriggerCondition';
export class BuildingExistsCondition extends TriggerCondition {
    private negate: boolean;
    private objectIndex: number;
    constructor(trigger: any, player: any, negate: boolean = false) {
        super(trigger, player);
        this.negate = negate;
        this.objectIndex = Number(trigger.params[1]);
    }
    check(): boolean {
        // No trigger house: 0x71E940 skips the own-house tests (c:657639) and the last step returns
        // true (c:657740-657776, SPEC-TRIG-26).
        if (!this.player) {
            return true;
        }
        for (const building of this.player.buildings) {
            if (building.rules.index === this.objectIndex) {
                return !this.negate;
            }
        }
        return this.negate;
    }
}
