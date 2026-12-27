import { NotifyOwnerChange } from './interface/NotifyOwnerChange';
import { NotifyTick } from './interface/NotifyTick';
import { NotifySpawn } from './interface/NotifySpawn';
import { GameObject } from '@/game/gameobject/GameObject';
import { fnv32a } from '@/util/math';
/**
 * Retail pays when one frame is left on the timer and starts it again at once (asm of 0x43FB20, c:56006-56031), so
 * the period is ProduceCashDelay - 1. The timer starts when the building is placed, whoever owns it (c:60587), and
 * starts again only on a capture from a passive house (c:62359-62369).
 * ceiling: the first payment after a capture can be one tick early, by the order of the engineer and the derrick.
 */
export class OilDerrickTrait {
    private isActive: boolean = false;
    private produceCashCooldown: number = 0;
    [NotifySpawn.onSpawn](gameObject: GameObject): void {
        this.isActive = !gameObject.owner.isNeutral;
        this.restart(gameObject);
    }
    [NotifyOwnerChange.onChange](gameObject: GameObject, oldOwner: any): void {
        this.isActive = !gameObject.owner.isNeutral;
        if (oldOwner.isNeutral && this.isActive) {
            gameObject.owner.credits = Math.max(0, gameObject.owner.credits + gameObject.rules.produceCashStartup);
            this.restart(gameObject);
        }
    }
    [NotifyTick.onTick](gameObject: GameObject): void {
        if (!gameObject.rules.produceCashDelay || --this.produceCashCooldown > 0) return;
        this.restart(gameObject);
        if (this.isActive) {
            gameObject.owner.credits = Math.max(0, gameObject.owner.credits + gameObject.rules.produceCashAmount);
        }
    }
    private restart(gameObject: GameObject): void {
        this.produceCashCooldown = gameObject.rules.produceCashDelay - 1;
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        return fnv32a([this.isActive ? 1 : 0, this.produceCashCooldown]);
    }
    debugGetState(): { isActive: boolean; produceCashCooldown: number } {
        return { isActive: this.isActive, produceCashCooldown: this.produceCashCooldown };
    }
}
