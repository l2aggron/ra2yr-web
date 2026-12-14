import { Timer } from '@/game/gameobject/unit/Timer';
import { NotifyTick } from './interface/NotifyTick';
import { GameObject } from '@/game/gameobject/GameObject';
import { IronTintState, tickIronTintPulse } from '@/game/gameobject/trait/IronTintPulse';
import { fnv32a } from '@/util/math';
/**
 * Invulnerability from the Iron Curtain or the Force Shield. Retail keeps both
 * in one timer (`TechnoClass+0x18C`) and tells them apart by `ForceShielded`
 * (`+0x1C4`). The trait also owns the brightness pulse that the renderer
 * draws from (`tintStage`, `tintTicks`; see `IronTintPulse.ts`): the pulse
 * runs in the simulation because its stage 3 length is a synced random roll.
 */
export class InvulnerableTrait implements IronTintState {
    private timer: Timer;
    tintStage: number = 0;
    tintTicks: number = 0;
    /** The current invulnerability came from the Force Shield, not the Iron Curtain. */
    forceShielded: boolean = false;
    constructor() {
        this.timer = new Timer();
    }
    isActive(): boolean {
        return this.timer.isActive();
    }
    /**
     * `TechnoClass::IronCurtain(duration, source, forceShield)` @0x70E2B0: it
     * starts the timer, sets the tint stage to 0 so the pulse opens again,
     * and writes the Force Shield flag from its third argument. A later
     * application therefore replaces the flag of an earlier one.
     */
    setActiveFor(duration: number, currentTick: number, forceShielded: boolean = false): void {
        this.timer.setActiveFor(duration, currentTick);
        this.tintStage = 0;
        this.tintTicks = 0;
        this.forceShielded = forceShielded;
    }
    [NotifyTick.onTick](gameObject: GameObject, game: { currentTick: number; generateRandomInt: (min: number, max: number) => number }): void {
        this.timer.tick(game.currentTick);
        tickIronTintPulse(this, this.timer.getTicksLeft(), game);
    }
    /** SPEC-NET-HASHCOV-6, in debugGetState key order. The pulse stage is simulation state: its stage 3 length is a synced random roll. */
    getHash(): number {
        return fnv32a([this.timer.getHash(), this.tintStage, this.tintTicks, this.forceShielded ? 1 : 0]);
    }
    debugGetState(): { timer: ReturnType<Timer['debugGetState']>; tintStage: number; tintTicks: number; forceShielded: boolean } {
        return { timer: this.timer.debugGetState(), tintStage: this.tintStage, tintTicks: this.tintTicks, forceShielded: this.forceShielded };
    }
}
