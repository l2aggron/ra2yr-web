import { Timer } from "@/game/gameobject/unit/Timer";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { fnv32a } from '@/util/math';
export class DelayedKillTrait {
    private timer: Timer;
    private attackerInfo: any;
    constructor() {
        this.timer = new Timer();
    }
    isActive(): boolean {
        return this.timer.isActive();
    }
    activate(ticks: number, attackerInfo: any): void {
        if (!this.isActive()) {
            this.timer.setActiveFor(ticks);
            this.attackerInfo = attackerInfo;
        }
    }
    [NotifyTick.onTick](target: any, context: any): void {
        if (this.timer.isActive() && this.timer.tick(context.currentTick) === true) {
            if (!target.invulnerableTrait.isActive() &&
                !(target.isBuilding() && target.cabHutTrait)) {
                context.destroyObject(target, this.attackerInfo, true, true);
            }
        }
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The attacker goes in as its object id.
     * ceiling: attackerInfo.player and .weapon (the kill credit, read once when the charge
     * goes off) are not folded; the house is row 8.2c-3.
     */
    getHash(): number {
        return fnv32a([this.timer.getHash(), this.attackerInfo?.obj?.id ?? -1]);
    }
    debugGetState(): { timer: ReturnType<Timer['debugGetState']>; attacker: number } {
        return { timer: this.timer.debugGetState(), attacker: this.attackerInfo?.obj?.id ?? -1 };
    }
}
