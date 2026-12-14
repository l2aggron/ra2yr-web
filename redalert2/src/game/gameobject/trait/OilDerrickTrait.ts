import { NotifyOwnerChange } from './interface/NotifyOwnerChange';
import { NotifyTick } from './interface/NotifyTick';
import { NotifySpawn } from './interface/NotifySpawn';
import { GameObject } from '@/game/gameobject/GameObject';
import { World } from '@/game/World';
import { fnv32a } from '@/util/math';
export class OilDerrickTrait {
    private isActive: boolean = false;
    private produceCashCooldown: number = 0;
    [NotifySpawn.onSpawn](gameObject: GameObject): void {
        if (!gameObject.owner.isNeutral) {
            this.isActive = true;
        }
    }
    [NotifyOwnerChange.onChange](gameObject: GameObject, world: World): void {
        if (world.isNeutral && !gameObject.owner.isNeutral) {
            gameObject.owner.credits = Math.max(0, gameObject.owner.credits + gameObject.rules.produceCashStartup);
            this.isActive = true;
            this.produceCashCooldown = gameObject.rules.produceCashDelay;
        }
    }
    [NotifyTick.onTick](gameObject: GameObject): void {
        if (this.isActive) {
            this.produceCashCooldown--;
            if (this.produceCashCooldown <= 0) {
                this.produceCashCooldown = gameObject.rules.produceCashDelay;
                gameObject.owner.credits = Math.max(0, gameObject.owner.credits + gameObject.rules.produceCashAmount);
            }
        }
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. */
    getHash(): number {
        return fnv32a([this.isActive ? 1 : 0, this.produceCashCooldown]);
    }
    debugGetState(): { isActive: boolean; produceCashCooldown: number } {
        return { isActive: this.isActive, produceCashCooldown: this.produceCashCooldown };
    }
}
