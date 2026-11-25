import { NotifyTick } from './interface/NotifyTick';
import { GattlingStageUpEvent } from '@/game/event/GattlingStageUpEvent';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';

/**
 * Whether a gattling's barrels should keep spinning up this tick. Retail asks
 * the same question through the fire error it just computed (UpdateTechnoFiring
 * 0x736E10): OK/FACING/REARM/ROTATING climb, everything else — RANGE, MOVING,
 * AMMO, or no target at all — decays. AttackTrait.isEngagingTarget is our
 * equivalent of that split. Shared with SoundHandler, which keeps the looping
 * gattling report alive off exactly the same answer.
 */
export function isGattlingSpinningUp(gameObject: any): boolean {
    const attackTrait = gameObject.attackTrait;
    return !gameObject.isDestroyed &&
        !gameObject.isCrashing &&
        !!attackTrait &&
        !attackTrait.isDisabled() &&
        attackTrait.isEngagingTarget();
}

/**
 * Yuri's gattling escalation (IsGattling=yes): a firing timer climbs by RateUp
 * per tick while the gun is engaged and falls by RateDown per tick once it is
 * not, and the stage it crosses swaps in the faster Weapon(2n+1)/(2n+2) pair
 * via ArmedTrait.selectGattlingStage. The thresholds are the rules' Stage<n>
 * (EliteStage<n> for an elite unit); the last one is also the timer's ceiling,
 * so the gap between it and the previous stage is the grace period the unit
 * keeps its top weapon for after it stops firing.
 *
 * Retail: TechnoClass::GattlingRateUp 0x70DE70, GattlingRateDown 0x70E000.
 */
export class GattlingTrait {
    private value: number = 0;
    private stage: number = 0;
    // Retail TechnoClass+0x148: the HVA frame counter of the barrels. Render-only
    // state (read by Vehicle.ts), not part of any sim hash and not serialised.
    private barrelCounter: number = 0;

    [NotifyTick.onTick](gameObject: any, game: any): void {
        const armedTrait = gameObject.armedTrait;
        if (!gameObject.attackTrait || !armedTrait) {
            return;
        }
        const rules = gameObject.rules;
        const isElite = gameObject.veteranLevel === VeteranLevel.Elite;
        const thresholds: number[] = isElite ? rules.eliteStage : rules.weaponStage;
        const lastStage = Math.max(1, rules.weaponStages) - 1;
        if (isGattlingSpinningUp(gameObject)) {
            // GattlingRateUp: the timer climbs only while below the last
            // stage's threshold, and the step up is decided on the value the
            // tick started with — so a stage is entered one tick after its
            // threshold is reached.
            const previous = this.value;
            if (previous < thresholds[lastStage]) {
                this.value = previous + rules.rateUp;
            }
            if (this.stage < lastStage && previous >= thresholds[this.stage]) {
                this.setStage(this.stage + 1, armedTrait, isElite);
                // Retail starts the stage's Report= cue only on a step up;
                // a step down starts none (RateDown 0x70E000).
                game.events.dispatch(new GattlingStageUpEvent(gameObject, this.stage));
            }
        }
        else {
            this.rateDown(gameObject, 1);
        }
        // BuildingClass::Update 0x43FB20 (asm:114830-114848): a gattling
        // building whose mission is not Attack, and whose last bullet is more
        // than GuardAreaTargetingDelay + 5 frames old (strict), takes a second,
        // plain RateDown (0x70DE40: floored at 0, and a zero RateDown zeroes the
        // timer, asm:1347076-1347081) and at most one more step
        // down. It adds to the decay above rather than holding it off. Units
        // have no such path.
        // ceiling: the decay above stands in for Mission_Guard 0x4496B0, which
        // takes RateDown x frames in a batch every AARate x 900 + Random(0, 2)
        // frames with one step per pass (SPEC-GAT-21). Same total, coarser
        // stage timing in retail; port the batches if a measurement needs them.
        if (gameObject.isBuilding() &&
            gameObject.attackTrait.isIdle() &&
            game.currentTick - gameObject.lastFireTick > game.rules.general.guardAreaTargetingDelay + 5) {
            this.value = rules.rateDown > 0 ? Math.max(0, this.value - rules.rateDown) : 0;
            if (this.stage > 0 && this.value < thresholds[this.stage - 1]) {
                this.setStage(this.stage - 1, armedTrait, isElite);
            }
        }
        // UnitClass::UpdateTechnoFiring 0x736DF0 (asm:1417307-1417369): after the
        // rate update, +1 on +0x148 per tick while GattlingValue > 0, with or
        // without a target. So the barrels keep turning while the timer decays.
        if (this.value > 0) {
            this.barrelCounter++;
        }
    }

    /**
     * GattlingRateDown 0x70E000: a zero decrement is retail's documented
     * override - the timer drops to zero outright instead of decaying. The step
     * down reads the value already decremented, so it lands on the same tick the
     * threshold is crossed, one stage at a time. Also called from outside:
     * a temporal link takes one frame of it off its target (Fire 0x71AF20).
     */
    rateDown(gameObject: any, frames: number): void {
        const armedTrait = gameObject.armedTrait;
        const rules = gameObject.rules;
        const isElite = gameObject.veteranLevel === VeteranLevel.Elite;
        const thresholds: number[] = isElite ? rules.eliteStage : rules.weaponStage;
        this.value = rules.rateDown > 0 ? Math.max(0, this.value - rules.rateDown * frames) : 0;
        if (this.stage > 0 && this.value < thresholds[this.stage - 1]) {
            this.setStage(this.stage - 1, armedTrait, isElite);
        }
    }

    private setStage(stage: number, armedTrait: any, isElite: boolean): void {
        this.stage = stage;
        armedTrait.selectGattlingStage(stage, isElite);
    }

    getStage(): number {
        return this.stage;
    }

    getBarrelCounter(): number {
        return this.barrelCounter;
    }

    getValue(): number {
        return this.value;
    }
}
