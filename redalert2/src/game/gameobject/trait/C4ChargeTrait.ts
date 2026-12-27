import { DeathType } from "@/game/gameobject/common/DeathType";
import { Timer } from "@/game/gameobject/unit/Timer";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { fnv32a, pushHashString } from '@/util/math';
export class C4ChargeTrait {
    private timer: Timer;
    private attackerInfo: any;
    constructor() {
        this.timer = new Timer();
    }
    getPlanter() {
        // Expiration clears the planter (c:66887), but the charge keeps its kill credit.
        const planter = this.attackerInfo?.obj;
        return this.hasCharge() && !planter?.isDestroyed ? planter : undefined;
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
                    // C4 sets IgnoreDefenses, so EjectCrew sees NoCrew (0x43FB20, 0x4415F0).
                    if (target.isBuilding()) {
                        target.absorbTrait?.destroyAbsorbedContents(context, this.attackerInfo);
                    }
                    // A passenger who carries an Ivan bomb can take the reactor with him.
                    if (!target.isDestroyed) {
                        context.destroyObject(target, this.attackerInfo, true, false, true);
                    }
                }
            }
        }
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The attacker goes in as its object id.
     * SPEC-NET-HASHCOV-7 adds the kill credit that the charge hands on when it
     * goes off: the attacker's house and weapon, each by name (-1 for none).
     */
    getHash(): number {
        const out: number[] = [this.timer.getHash(), this.attackerInfo?.obj?.id ?? -1];
        pushHashString(out, this.attackerInfo?.player?.name);
        pushHashString(out, this.attackerInfo?.weapon?.rules?.name);
        return fnv32a(out);
    }
    debugGetState(): { timer: ReturnType<Timer['debugGetState']>; attacker: number; attackerPlayer: string | null; attackerWeapon: string | null } {
        return {
            timer: this.timer.debugGetState(),
            attacker: this.attackerInfo?.obj?.id ?? -1,
            attackerPlayer: this.attackerInfo?.player?.name ?? null,
            attackerWeapon: this.attackerInfo?.weapon?.rules?.name ?? null,
        };
    }
}
