import { LowPowerCondition } from "./LowPowerCondition";

/** Event 58 shares the value house of 30. Both hold without a house (c:657740-657776). */
export class FullPowerCondition extends LowPowerCondition {
    check(): boolean {
        // GetPowerRatio (asm:450102-450136) is 1 even in a blackout
        // with no drain. PowerTrait already masks a drained producer.
        const power = this.targetPlayer?.powerTrait;
        if (!power || power.drain === 0) return true;
        return power.getBlackoutDuration() === 0 && power.power >= power.drain;
    }
}
