import { NotifyTick } from './interface/NotifyTick';
import { NotifyDestroy } from './interface/NotifyDestroy';
import { NotifyUnspawn } from './interface/NotifyUnspawn';
import { RangeHelper } from '@/game/gameobject/unit/RangeHelper';

/**
 * Retail YR Floating Disc drain (TechnoClass.drainTarget): a DrainWeapon=yes
 * weapon does not shoot — it links the disc to a Drainable=yes building. While
 * the link holds, a refinery streams DrainMoneyAmount credits to the drainer's
 * owner every DrainMoneyFrameDelay ticks; power buildings and defenses are
 * handled on the victim's DrainableTrait. The link breaks when the disc leaves
 * the weapon's range, the target dies or turns friendly, or the disc dies.
 * Modelled on TemporalTrait (the other channelled weapon in the engine).
 */
export class DrainTrait {
    private gameObject: any;
    private target?: any;
    private weapon?: any;
    private moneyTimer: number = 0;
    private rangeHelper?: RangeHelper;
    constructor(gameObject: any) {
        this.gameObject = gameObject;
    }
    getTarget(): any {
        return this.target;
    }
    isActive(): boolean {
        return !!this.target;
    }
    startDrain(target: any, weapon: any, game: any): void {
        if (this.target === target) {
            return;
        }
        if (!target?.drainableTrait || target.drainableTrait.isDrained()) {
            // Not drainable, or another disc already holds it (retail: one drainer per building).
            return;
        }
        this.release(game);
        this.target = target;
        this.weapon = weapon;
        this.moneyTimer = game.rules.combatDamage.drainMoneyFrameDelay;
        target.drainableTrait.startDrain(this.gameObject, game);
    }
    release(game: any): void {
        if (!this.target) {
            return;
        }
        const target = this.target;
        this.target = undefined;
        this.weapon = undefined;
        this.moneyTimer = 0;
        if (!target.isDisposed) {
            target.drainableTrait?.stopDrain(this.gameObject, game);
        }
    }
    [NotifyTick.onTick](gameObject: any, game: any): void {
        const target = this.target;
        if (!target) {
            return;
        }
        if (target.isDestroyed || target.isDisposed || !target.isSpawned ||
            gameObject.isDestroyed || !gameObject.isSpawned ||
            game.areFriendly(gameObject, target) ||
            !this.isInRange(gameObject, target, game)) {
            this.release(game);
            return;
        }
        if (target.rules.refinery) {
            this.moneyTimer--;
            if (this.moneyTimer <= 0) {
                this.moneyTimer = game.rules.combatDamage.drainMoneyFrameDelay;
                const amount = Math.min(game.rules.combatDamage.drainMoneyAmount, target.owner.credits);
                if (amount > 0) {
                    target.owner.credits -= amount;
                    gameObject.owner.credits += amount;
                }
            }
        }
    }
    protected isInRange(gameObject: any, target: any, game: any): boolean {
        this.rangeHelper ??= new RangeHelper(game.map.tileOccupation);
        return this.rangeHelper.isInWeaponRange(gameObject, target, this.weapon, game.rules);
    }
    [NotifyDestroy.onDestroy](gameObject: any, game: any): void {
        this.release(game);
    }
    [NotifyUnspawn.onUnspawn](gameObject: any, game: any): void {
        this.release(game);
    }
    getHash(): number {
        return this.moneyTimer + (this.target ? this.target.id : 0);
    }
    debugGetState() {
        return { drainTarget: this.target?.id, moneyTimer: this.moneyTimer };
    }
    dispose(): void {
        this.gameObject = undefined;
        this.target = undefined;
        this.weapon = undefined;
    }
}
