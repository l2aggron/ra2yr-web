import { NotifyWarpChange } from "@/game/gameobject/trait/interface/NotifyWarpChange";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { fnv32a, pushHashDouble } from '@/util/math';

// Retail rejects frozen units for objects (0x6FFEC0, c:634244) and both warp
// states for cells (0x700600, c:634543-634547). Event execution (0x4C6CB0)
// has no additional warp check for targetless orders.
export function refusesOrder(warp: WarpedOutTrait | undefined, targetObj: unknown, hasTarget: boolean): boolean {
    return !!warp?.isActive() && (warp.isInvulnerable() || (hasTarget && !targetObj));
}

export class WarpedOutTrait implements NotifyTick {
    private gameObject: any;
    private ticksWhenWarpedOut: boolean = true;
    private remainingTicks: number = 0;
    private invulnerable: boolean = false;
    constructor(gameObject: any) {
        this.gameObject = gameObject;
    }
    isActive(): boolean {
        return this.remainingTicks > 0;
    }
    setActive(active: boolean, invulnerable: boolean, context: any): void {
        this.remainingTicks = active ? Number.POSITIVE_INFINITY : 0;
        this.invulnerable = invulnerable;
        this.notifyChange(active, context);
    }
    setTimed(ticks: number, invulnerable: boolean, context: any): void {
        this.remainingTicks = ticks;
        this.invulnerable = invulnerable;
        this.notifyChange(true, context);
    }
    debugSetActive(active: boolean): void {
        this.remainingTicks = active ? Number.POSITIVE_INFINITY : 0;
    }
    private notifyChange(isWarpedOut: boolean, context: any): void {
        context.traits
            .filter(NotifyWarpChange)
            .forEach(trait => {
            trait[NotifyWarpChange.onChange](this.gameObject, context, isWarpedOut);
        });
        this.gameObject.traits
            .filter(NotifyWarpChange)
            .forEach(trait => {
            trait[NotifyWarpChange.onChange](this.gameObject, context, isWarpedOut);
        });
    }
    expire(context: any): void {
        this.remainingTicks = 0;
        this.notifyChange(false, context);
    }
    isInvulnerable(): boolean {
        return this.isActive() && this.invulnerable;
    }
    [NotifyTick.onTick](gameObject: any, context: any): void {
        if (this.remainingTicks > 0) {
            this.remainingTicks--;
            if (this.remainingTicks <= 0) {
                this.notifyChange(false, context);
            }
        }
    }
    dispose(): void {
        this.gameObject = undefined;
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. remainingTicks goes in as a double: an
     * indefinite warp is POSITIVE_INFINITY, which one ToInt32 term would fold as 0.
     * Skipped: ticksWhenWarpedOut (a constant the tick loop reads).
     */
    getHash(): number {
        const out: number[] = [];
        pushHashDouble(out, this.remainingTicks);
        out.push(this.invulnerable ? 1 : 0);
        return fnv32a(out);
    }
    debugGetState(): { remainingTicks: number | string; invulnerable: boolean } {
        const ticks = this.remainingTicks;
        return { remainingTicks: Number.isFinite(ticks) ? ticks : String(ticks), invulnerable: this.invulnerable };
    }
}
