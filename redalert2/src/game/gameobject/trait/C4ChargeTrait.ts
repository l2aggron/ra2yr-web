import { DeathType } from "@/game/gameobject/common/DeathType";
import { Timer } from "@/game/gameobject/unit/Timer";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { fnv32a } from '@/util/math';
export class C4ChargeTrait {
    private timer: Timer;
    private attackerInfo: any;
    constructor() {
        this.timer = new Timer();
    }
    hasCharge(): boolean {
        return this.timer.isActive();
    }
    setCharge(duration: number, attacker: any): void {
        if (!this.hasCharge()) {
            this.timer.setActiveFor(duration);
            this.attackerInfo = attacker;
        }
    }
    [NotifyTick.onTick](target: any, context: any): void {
        if (this.timer.isActive() &&
            this.timer.tick(context.currentTick) === true) {
            if (!target.invulnerableTrait.isActive()) {
                if (target.isBuilding() && target.cabHutTrait) {
                    target.cabHutTrait.demolishBridge(context, this.attackerInfo);
                }
                else {
                    target.deathType = DeathType.Demolish;
                    context.destroyObject(target, this.attackerInfo, true);
                }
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
