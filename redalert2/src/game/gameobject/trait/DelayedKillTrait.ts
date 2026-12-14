import { Timer } from "@/game/gameobject/unit/Timer";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { fnv32a, pushHashString } from '@/util/math';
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
     * SPEC-NET-HASHCOV-7 adds the kill credit that the charge hands on when it
     * goes off: the attacker's house and weapon, each by name (-1 for none).
     * 1.9f destroyer-info-producers adds the attacker info's destroyer by id (-1 for none).
     */
    getHash(): number {
        const out: number[] = [this.timer.getHash(), this.attackerInfo?.obj?.id ?? -1];
        pushHashString(out, this.attackerInfo?.player?.name);
        pushHashString(out, this.attackerInfo?.weapon?.rules?.name);
        out.push(this.attackerInfo?.destroyer?.id ?? -1);
        return fnv32a(out);
    }
    debugGetState(): { timer: ReturnType<Timer['debugGetState']>; attacker: number; attackerPlayer: string | null; attackerWeapon: string | null; attackerDestroyer: number } {
        return {
            timer: this.timer.debugGetState(),
            attacker: this.attackerInfo?.obj?.id ?? -1,
            attackerPlayer: this.attackerInfo?.player?.name ?? null,
            attackerWeapon: this.attackerInfo?.weapon?.rules?.name ?? null,
            attackerDestroyer: this.attackerInfo?.destroyer?.id ?? -1,
        };
    }
}
