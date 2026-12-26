import { SuperWeaponReadyEvent } from './event/SuperWeaponReadyEvent';
import { GameSpeed } from './GameSpeed';
export enum SuperWeaponStatus {
    Charging = 0,
    Paused = 1,
    Ready = 2
}
export class SuperWeapon {
    public name: string;
    public rules: any;
    public owner: any;
    public oneTimeOnly: boolean;
    public status: SuperWeaponStatus;
    public isGift: boolean;
    public rechargeTicks: number;
    public chargeTicks: number;
    constructor(name: string, rules: any, owner: any, oneTimeOnly: boolean = false) {
        this.name = name;
        this.rules = rules;
        this.owner = owner;
        this.oneTimeOnly = oneTimeOnly;
        this.status = SuperWeaponStatus.Charging;
        this.isGift = false;
        this.rechargeTicks = this.defaultTimer();
        this.chargeTicks = this.rechargeTicks;
        if (oneTimeOnly || this.ownTimer() === 0) {
            this.status = SuperWeaponStatus.Ready;
            this.chargeTicks = 0;
        }
    }
    private ownTimer(): number | undefined {
        return this.owner?.superWeaponsTrait?.rechargeTimes?.get(this.name);
    }
    private defaultTimer(): number {
        return this.ownTimer() ?? 60 * this.rules.rechargeTime * GameSpeed.BASE_TICKS_PER_SECOND;
    }
    refreshRechargeTime(): void {
        this.rechargeTicks = this.defaultTimer();
    }
    setCharge(percent: number): void {
        if (!Number.isInteger(percent) || percent < 0 || percent > 100) return;
        // A single precision 0.01, and 0x7C5F00 chops (asm:1237159-1237166): 100 percent leaves one tick.
        this.chargeTicks = this.rechargeTicks - Math.trunc(percent * Math.fround(0.01) * this.rechargeTicks);
        // The timer starts at the current frame even when it stood (asm:1237169-1237181).
        this.resumeTimer();
    }
    update(game: any): void {
        if (this.chargeTicks > 0 && this.status !== SuperWeaponStatus.Paused) {
            this.chargeTicks--;
            if (this.chargeTicks === 0) {
                this.status = SuperWeaponStatus.Ready;
                game.events.dispatch(new SuperWeaponReadyEvent(this));
            }
        }
    }
    pauseTimer(): void {
        this.status = SuperWeaponStatus.Paused;
    }
    resumeTimer(): void {
        this.status = this.chargeTicks > 0 ? SuperWeaponStatus.Charging : SuperWeaponStatus.Ready;
    }
    resetTimer(): void {
        this.refreshRechargeTime();
        this.chargeTicks = this.rechargeTicks;
        if (this.status === SuperWeaponStatus.Ready && this.ownTimer() !== 0) {
            this.status = SuperWeaponStatus.Charging;
        }
    }
    getTimerSeconds(): number {
        return this.chargeTicks / GameSpeed.BASE_TICKS_PER_SECOND;
    }
    getChargeProgress(): number {
        return this.rechargeTicks ? Math.max(0, (this.rechargeTicks - this.chargeTicks) / this.rechargeTicks) : 1;
    }
}
