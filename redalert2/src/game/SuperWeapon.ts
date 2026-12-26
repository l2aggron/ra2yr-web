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
    // Paused hides both facts from the sidebar (asm:1236257-1236269).
    public readyWhileHeld = false;
    public runningWhileHeld = false;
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
        if (this.status === SuperWeaponStatus.Paused) this.runningWhileHeld = true;
        if (this.chargeTicks === 0) this.markReady();
    }
    private markReady(): void {
        if (this.status === SuperWeaponStatus.Paused) this.readyWhileHeld = true;
        else this.status = SuperWeaponStatus.Ready;
    }
    canFire(): boolean {
        return this.status === SuperWeaponStatus.Ready || (this.readyWhileHeld && this.runningWhileHeld);
    }
    update(game: any): void {
        if (this.chargeTicks > 0 && (this.status !== SuperWeaponStatus.Paused || this.runningWhileHeld)) {
            this.chargeTicks--;
        }
        // Hold blocks the ready update even when SetCharge restarted the timer.
        if (this.status === SuperWeaponStatus.Charging && this.chargeTicks === 0) {
            this.markReady();
            game.events.dispatch(new SuperWeaponReadyEvent(this));
        }
    }
    pauseTimer(): void {
        if (this.oneTimeOnly || this.status === SuperWeaponStatus.Paused) return;
        this.readyWhileHeld = this.status === SuperWeaponStatus.Ready;
        this.status = SuperWeaponStatus.Paused;
    }
    resumeTimer(): void {
        if (this.status !== SuperWeaponStatus.Paused) return;
        this.status = this.readyWhileHeld ? SuperWeaponStatus.Ready : SuperWeaponStatus.Charging;
        this.readyWhileHeld = this.runningWhileHeld = false;
    }
    resetTimer(): void {
        this.refreshRechargeTime();
        this.chargeTicks = this.rechargeTicks;
        if (this.ownTimer() === 0) {
            this.markReady();
        } else if (this.status === SuperWeaponStatus.Paused) {
            this.readyWhileHeld = false;
        } else {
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
