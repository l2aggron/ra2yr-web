import { TriggerCondition } from "@/game/trigger/TriggerCondition";
export class NoFactoriesLeftCondition extends TriggerCondition {
    check(): boolean {
        // No trigger house: 0x71E940 skips the own-house tests (c:657639) and the last step returns
        // true (c:657740-657776, SPEC-TRIG-26).
        if (!this.player)
            return true;
        for (const building of this.player.buildings) {
            if (building.factoryTrait)
                return false;
        }
        return true;
    }
}
