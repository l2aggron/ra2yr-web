import { NotifyTick } from './interface/NotifyTick';
import { GattlingStageUpEvent } from '@/game/event/GattlingStageUpEvent';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { BuildStatus } from '@/game/gameobject/BuildStatus';

import { fnv32a } from '@/util/math';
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
    private cueStarted = false; // TechnoClass+0x4B8, audio only.
    // Retail TechnoClass+0xC4: frames since the last mission AI call that took
    // the rate down. TechnoClass::Update adds 1 per frame (asm:1315925-1315928);
    // Mission_Guard and Mission_Attack hand it to the rate update and zero it.
    private framesSincePass: number = 0;
    // The tick of an idle building's next guard pass; null means one is due
    // now, so the first idle tick after a target is lost is a pass. A mission
    // change zeroes +0xC4 in retail (asm:753735, :754373).
    private nextPassTick: number | null = null;

    [NotifyTick.onTick](gameObject: any, game: any): void {
        const armedTrait = gameObject.armedTrait;
        if (!gameObject.attackTrait || !armedTrait) {
            return;
        }
        const rules = gameObject.rules;
        const isElite = gameObject.veteranLevel === VeteranLevel.Elite;
        const thresholds: number[] = isElite ? rules.eliteStage : rules.weaponStage;
        const lastStage = Math.max(1, rules.weaponStages) - 1;
        this.framesSincePass++;
        const isGuarding = gameObject.isBuilding() && gameObject.attackTrait.isIdle();
        if (isGuarding) {
            // BuildingClass::Mission_Guard 0x4496B0 (asm:129206-129215): an
            // IsGattling building takes RateDown x the frames since the last
            // pass in one call of 0x70E000 (one stage step at most), then waits
            // trunc([Guard] AARate x 900) + Random(0, 2) frames for the next
            // pass (asm:129284-129297). Retail draws on every pass of every
            // armed building; we draw only while there is a timer to take
            // down, so an idle YAGGUN does not move the PRNG all match long.
            // A building being sold runs the selling mission, not Mission_Guard:
            // no pass and no draw; only the grace decay below still applies.
            if (gameObject.buildStatus === BuildStatus.Ready &&
                (this.value > 0 || this.stage > 0) &&
                (this.nextPassTick === null || game.currentTick >= this.nextPassTick)) {
                this.rateDown(gameObject, this.framesSincePass);
                this.framesSincePass = 0;
                this.nextPassTick = game.currentTick +
                    Math.trunc(game.rules.guardMission.aaRate * 900) +
                    game.generateRandomInt(0, 2);
            }
        }
        else if (isGattlingSpinningUp(gameObject)) {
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
                this.cueStarted = false;
            }
            if (!this.cueStarted && armedTrait.primaryWeapon?.rules.report?.length) {
                this.cueStarted = true;
                game.events.dispatch(new GattlingStageUpEvent(gameObject, this.stage));
            }
        }
        else {
            this.rateDown(gameObject, 1);
        }
        if (!isGuarding) {
            // A unit, or a building on a target (mission Attack, whose rate
            // update zeroes +0xC4 every call, asm:131639-131643): per tick, and
            // the frames up to here never reach a guard pass. The next idle
            // tick starts the schedule over.
            this.framesSincePass = 0;
            this.nextPassTick = null;
        }
        // BuildingClass::Update 0x43FB20 (asm:114830-114848): a gattling
        // building whose mission is not Attack, and whose last bullet is more
        // than GuardAreaTargetingDelay + 5 frames old (strict), takes a second,
        // plain RateDown (0x70DE40: floored at 0, and a zero RateDown zeroes the
        // timer, asm:1347076-1347081) and at most one more step
        // down. It adds to the decay above rather than holding it off. Units
        // have no such path. It runs after the guard pass of the same frame
        // (Mission_Guard from asm:114797, this decay at asm:114830-114853).
        if (isGuarding &&
            game.currentTick - gameObject.lastFireTick > game.rules.general.guardAreaTargetingDelay + 5) {
            this.cueStarted = false;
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
        this.cueStarted = false;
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
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. Skipped: barrelCounter (render only, read by
     * Vehicle.ts). The weapon pair a stage selects is folded by ArmedTrait through Weapon.name.
     */
    getHash(): number {
        return fnv32a([this.value, this.stage, this.framesSincePass, this.nextPassTick ?? -1]);
    }
    debugGetState(): { value: number; stage: number; framesSincePass: number; nextPassTick: number } {
        return { value: this.value, stage: this.stage, framesSincePass: this.framesSincePass, nextPassTick: this.nextPassTick ?? -1 };
    }
}
