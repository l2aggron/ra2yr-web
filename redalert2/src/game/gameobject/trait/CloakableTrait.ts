import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { deselectHidden } from '@/game/cloakVisibility';
import { ObjectCloakChangeEvent } from "@/game/event/ObjectCloakChangeEvent";
import { DockableTrait } from "@/game/gameobject/trait/DockableTrait";
import { NotifyDamage } from "@/game/gameobject/trait/interface/NotifyDamage";
import { NotifySpawn } from "@/game/gameobject/trait/interface/NotifySpawn";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";

import { fnv32a } from '@/util/math';
/** Retail CloakState at TechnoClass+0x220 (YRpp GeneralDefinitions.h:773). */
export enum CloakState {
    Uncloaked = 0,
    Cloaking = 1,
    Cloaked = 2,
    Uncloaking = 3
}

/** Retail VisualType, the return value of TechnoClass::VisualCharacter 0x703860. */
export enum CloakVisualLevel {
    Normal = 0,
    Indistinct = 1,
    Darken = 2,
    Shadowy = 3,
    Ripple = 4,
    Hidden = 5
}

/**
 * The visual level of a cloak transition at stage `value` of `stages`, as
 * VisualCharacter 0x703860 computes it outside the Cloaked state:
 * `lvl = RoundToInt(value / stages * 256)`, then <64 Indistinct, <128 Darken,
 * <192 Shadowy, <255 Ripple, else Hidden; value <= 0 is Normal.
 */
export function cloakTransitionLevel(value: number, stages: number): CloakVisualLevel {
    if (value <= 0) {
        return CloakVisualLevel.Normal;
    }
    const lvl = Math.round((value / stages) * 256);
    if (lvl < 64) {
        return CloakVisualLevel.Indistinct;
    }
    if (lvl < 128) {
        return CloakVisualLevel.Darken;
    }
    if (lvl < 192) {
        return CloakVisualLevel.Shadowy;
    }
    return lvl < 255 ? CloakVisualLevel.Ripple : CloakVisualLevel.Hidden;
}

/**
 * Retail StageClass, inlined into TechnoClass at +0x224: Value, a frame timer
 * (start frame + duration) and the Rate the timer restarts with, then Step.
 */
export interface CloakStage {
    value: number;
    step: number;
    rate: number;
    timerStart: number;
    timerDuration: number;
}

/**
 * The cloak state machine of retail's per-frame update 0x6FB740 (ReSource
 * mislabels it FootClass_UpdateLocomotion), driven by Cloak 0x703770 and
 * Uncloak 0x7036C0.
 */
/** AC13BC, the height of a high deck in levels. */
const HIGH_BRIDGE_LEVELS = 4;

export class CloakableTrait {
    private gameObject: any;
    private cloakDelayMinutes: number;
    private cloakingStages: number;
    private state: CloakState = CloakState.Uncloaked;
    private stage: CloakStage = { value: 0, step: 0, rate: 0, timerStart: 0, timerDuration: 0 };
    // CloakDelayTimer (TechnoClass+0x240): the frame it started on and its
    // length. Undefined until the first spawn or tick starts it.
    private delayStart?: number;
    private delayDuration: number;
    // TechnoClass+0x3D2: copied from the type's Cloakable (0x7353C0) and set by
    // the Cloak crate. A promotion does not set it.
    private cloakableByte: boolean;
    constructor(gameObject: any, cloakDelayMinutes: number, cloakingStages: number, cloakableByte: boolean = false) {
        this.cloakableByte = cloakableByte;
        this.gameObject = gameObject;
        this.cloakDelayMinutes = cloakDelayMinutes;
        this.cloakingStages = cloakingStages;
        this.delayDuration = 0;
    }
    // TechnoClass::AI 0x6F9E50 runs 0x6FB740 for a warped object as well.
    get ticksWhenWarpedOut(): boolean {
        return true;
    }
    isCloaked(): boolean {
        return this.state === CloakState.Cloaked;
    }
    getCloakState(): CloakState {
        return this.state;
    }
    getStage(): Readonly<CloakStage> {
        return this.stage;
    }
    /**
     * The visual level as seen by a house that sees through the cloak: the
     * transition level from the stage, and Shadowy once Cloaked. An enemy
     * without a sensor sees a Cloaked object as Hidden instead
     * (VisualCharacter 0x703860); the renderer handles that by hiding it.
     */
    getVisualLevel(): CloakVisualLevel {
        if (this.state === CloakState.Cloaked) {
            return CloakVisualLevel.Shadowy;
        }
        return this.state === CloakState.Uncloaked
            ? CloakVisualLevel.Normal
            : cloakTransitionLevel(this.stage.value, this.cloakingStages);
    }
    /**
     * TechnoClass::Cloak 0x703770: only from Uncloaked or Uncloaking. Starts
     * Cloaking at Value 0, stepping +1 every CloakingSpeed
     * (TechnoTypeClass+0x310) frames.
     */
    cloak(context: any): void {
        if (this.state !== CloakState.Uncloaked && this.state !== CloakState.Uncloaking) {
            return;
        }
        const rate = this.gameObject.rules.cloakingSpeed;
        this.stage.value = 0;
        this.stage.step = 1;
        this.restartStageTimer(rate, context.currentTick);
        this.setState(CloakState.Cloaking, context, true);
    }
    /**
     * TechnoClass::Uncloak 0x7036C0: from Cloaking or Cloaked, starts
     * Uncloaking at Value = CloakingStages - 1 (Rules+0x628), stepping -1 every
     * CloakingSpeed frames. From either other state it does nothing.
     */
    uncloak(context: any, audible = true): void {
        if (this.state === CloakState.Cloaking || this.state === CloakState.Cloaked) {
            const rate = this.gameObject.rules.cloakingSpeed;
            this.stage.value = this.cloakingStages - 1;
            this.stage.step = -1;
            this.restartStageTimer(rate, context.currentTick);
            this.setState(CloakState.Uncloaking, context, audible);
        }
    }
    [NotifySpawn.onSpawn](target: any, context: any): void {
        this.restartCloakDelay(context.currentTick);
        // Game.spawnObject sets +0x3D5 from map.isWithinBounds before onSpawn.
        if (target.isVehicle() && this.cloakableByte && target.inPlayfield === false) {
            this.setState(CloakState.Cloaked, context);
        }
    }
    [NotifyTick.onTick](target: any, context: any): void {
        const now: number = context.currentTick;
        if (this.delayStart === undefined) {
            // A trait granted mid-game (veterancy, crate) never saw a spawn.
            this.restartCloakDelay(now);
        }
        if (this.state === CloakState.Uncloaked) {
            if (!this.shouldNotBeCloaked(target, now) && !this.isInYard(target) && this.isReadyToCloak(target, context) &&
                (target.healthTrait.health > 100 * context.rules.audioVisual.conditionRed ||
                    context.generateRandomInt(0, 99) < 4)) {
                this.cloak(context);
            }
            return;
        }
        // StageClass::Update, inlined at the top of 0x6FB740: when the timer
        // has run out and Rate != 0, step the value and restart the timer.
        const stage = this.stage;
        if (stage.rate !== 0 && this.stageTimeLeft(now) === 0) {
            stage.value += stage.step;
            this.restartStageTimer(stage.rate, now);
        }
        if (stage.value < 0) {
            stage.value = 0;
        }
        switch (this.state) {
            case CloakState.Cloaking: {
                if (stage.rate === 0) {
                    this.restartStageTimer(1, now);
                }
                const level = cloakTransitionLevel(stage.value, this.cloakingStages);
                if (level === CloakVisualLevel.Shadowy || level === CloakVisualLevel.Hidden) {
                    stage.value = 0;
                    this.restartStageTimer(0, now);
                    this.setState(CloakState.Cloaked, context);
                }
                else if (level === CloakVisualLevel.Darken &&
                    target.healthTrait.health <= 100 * context.rules.audioVisual.conditionRed &&
                    context.generateRandomInt(0, 99) < 10) {
                    this.uncloak(context, false);
                }
                break;
            }
            case CloakState.Cloaked:
                if (this.shouldNotBeCloaked(target, now)) this.uncloak(context);
                break;
            case CloakState.Uncloaking:
                // ceiling: like retail 0x6FB740 this branch has no Rate 0 -> 1
                // restart, so CloakingSpeed=0 would stall here forever; no stock
                // type sets 0. Add the restart if a mod ever does.
                if (cloakTransitionLevel(stage.value, this.cloakingStages) === CloakVisualLevel.Normal) {
                    stage.value = 0;
                    this.restartStageTimer(0, now);
                    // CloakDelayTimer = RoundToInt(CloakDelay * 900) starts only
                    // here, at the end of the transition (0x6FB740).
                    this.restartCloakDelay(now);
                    this.setState(CloakState.Uncloaked, context);
                }
                break;
        }
    }
    [NotifyDamage.onDamage](target: any, context: any): void {
        // The damage function 0x701900 returns in its death case before the
        // Uncloak call, so an object that dies hidden makes no CloakSound.
        if (target.healthTrait.getHitPoints() > 0) {
            this.uncloak(context);
        }
    }
    dispose(): void {
        this.gameObject = undefined;
    }
    private isParalyzed(target: any, now: number): boolean {
        return !!target.parasiteableTrait?.isParalyzed() || now < (target.unitOrderTrait?.paralyzedUntil ?? 0);
    }
    /** 0x6FBC90 and the first gate of 0x6FB740. */
    private shouldNotBeCloaked(target: any, now: number): boolean {
        // ceiling: robot control is the only deactivation source until EMP is simulated.
        return !target.veteranTrait?.hasVeteranAbility(VeteranAbility.CLOAK) &&
            (!!target.robotControlTrait?.isOffline() || this.isParalyzed(target, now) ||
                !!target.warpedOutTrait?.isActive());
    }
    /** 0x6FB740 c:631484: radio contact with a WeaponsFactory building, being built or repaired there. */
    private isInYard(target: any): boolean {
        return !!target.traits?.find(DockableTrait)?.dock?.rules.weaponsFactory ||
            !!target.unitOrderTrait?.getCurrentTask()?.getFactory?.()?.rules.weaponsFactory;
    }
    /** TechnoClass::IsReadyToCloak 0x6FBDC0; a deck counts as ground (0x5F5F40). */
    private isReadyToCloak(target: any, context: any): boolean {
        const attack = target.attackTrait;
        return !attack?.isOnCooldown(target) && !attack?.isCurrentTargetInRange(target, context) &&
            (target.isBuilding() || this.stage.value === 0) && this.delayTimeLeft(context.currentTick) === 0 &&
            !target.magnetizedTrait?.isLifted() && !(target.tileElevation > (target.onBridge ? HIGH_BRIDGE_LEVELS : 0));
    }
    private setState(state: CloakState, context: any, audible = false): void {
        this.state = state;
        if (state === CloakState.Cloaked) {
            // 0x6FB740 retains only the owner and houses with their own sensor.
            const target = this.gameObject;
            for (const house of context.getAllPlayers?.() ?? []) {
                if (house === target.owner || house.cloakSensors?.senses(target.tile)) continue;
                for (const unit of house.getOwnedObjects()) {
                    const attack = unit.attackTrait;
                    if (attack?.currentTarget?.obj !== target) continue;
                    attack.dropTarget(unit, target);
                    attack.setCurrentTarget(unit, undefined, context);
                }
            }
            deselectHidden(context, target);
        }
        context.events.dispatch(new ObjectCloakChangeEvent(this.gameObject, audible));
    }
    private restartStageTimer(rate: number, now: number): void {
        this.stage.rate = rate;
        this.stage.timerStart = now;
        this.stage.timerDuration = rate;
    }
    /** CDTimerClass::GetTimeLeft: the duration minus the frames since start, floored at 0. */
    private stageTimeLeft(now: number): number {
        return Math.max(0, this.stage.timerDuration - (now - this.stage.timerStart));
    }
    private restartCloakDelay(now: number): void {
        this.delayStart = now;
        // RoundToInt(Rules+0x1410 CloakDelay * 900) frames (0x6FB740); the ini
        // value is in minutes, 900 = 60 s * 15 frames.
        this.delayDuration = Math.round(this.cloakDelayMinutes * 900);
    }
    private delayTimeLeft(now: number): number {
        if (this.delayStart === undefined) {
            return this.delayDuration;
        }
        return Math.max(0, this.delayDuration - (now - this.delayStart));
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. Skipped: cloakDelayMinutes and
     * cloakingStages (rules, set at construction).
     */
    getHash(): number {
        const stage = this.stage;
        return fnv32a([this.state, stage.value, stage.step, stage.rate, stage.timerStart, stage.timerDuration, this.delayStart ?? -1, this.delayDuration, this.cloakableByte ? 1 : 0]);
    }
    debugGetState(): Record<string, number | boolean> {
        const stage = this.stage;
        return {
            state: this.state,
            stageValue: stage.value,
            stageStep: stage.step,
            stageRate: stage.rate,
            stageTimerStart: stage.timerStart,
            stageTimerDuration: stage.timerDuration,
            delayStart: this.delayStart ?? -1,
            delayDuration: this.delayDuration,
            cloakableByte: this.cloakableByte,
        };
    }
}
