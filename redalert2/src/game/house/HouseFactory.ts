import type { Player } from "@/game/Player";
import type { TechnoRules } from "@/game/rules/TechnoRules";

const stages = 54;

/** One building's FactoryClass. StartTimer (c:168847-168865) fixes the rate for the entire item. */
export class HouseFactory {
    stage = 0;
    onHold = false;
    retryAt = 0;
    readonly rate: number;
    balance: number;

    constructor(readonly rules: TechnoRules, readonly creditsEach: number, frames: number, public timerStart: number) {
        this.balance = creditsEach;
        this.rate = Math.max(1, Math.min(255, Math.trunc(frames / stages)));
    }

    get isComplete(): boolean {
        return this.stage === stages;
    }

    /** 0x4C9B20 charges after the increment. A failed debit still restarts the timer. */
    tick(now: number, house: Player): void {
        if (this.isComplete || now - this.timerStart < this.rate) return;
        this.timerStart = now;
        const remaining = stages - this.stage - 1;
        const debit = remaining ? Math.trunc(this.balance / remaining) : this.balance;
        this.onHold = house.credits < debit;
        if (this.onHold) return;
        house.credits -= debit;
        this.balance -= debit;
        this.stage++;
    }

    /** Abandon (c:168932-168936) prices the type again for the former owner. */
    refund(house: Player, currentPrice: number): void {
        // ceiling: a price that fell during the item makes this negative. Retail lets the credits go below 0
        // (0x4F9950 c:211158-211162); Player.credits refuses that, so the port stops at 0.
        house.credits = Math.max(0, house.credits + currentPrice - this.balance);
    }
}
