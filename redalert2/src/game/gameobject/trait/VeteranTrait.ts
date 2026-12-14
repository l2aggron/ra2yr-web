import { fnv32a, pushHashDouble } from '@/util/math';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { NotifyTargetDestroy } from '@/game/trait/interface/NotifyTargetDestroy';
import { UnitPromoteEvent } from '@/game/event/UnitPromoteEvent';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { SelfHealingTrait } from './SelfHealingTrait';
import { CloakableTrait } from './CloakableTrait';
import { ArmedTrait } from './ArmedTrait';
import { SensorsTrait } from './SensorsTrait';
interface GameObject {
    rules: {
        cost: number;
        veteranAbilities: Set<VeteranAbility>;
        eliteAbilities: Set<VeteranAbility>;
        dontScore?: boolean;
        insignificant?: boolean;
        organic?: boolean;
    };
    traits: { find(type: any): any; add(trait: any): void; getAll(): any[] };
    armedTrait?: ArmedTrait;
    cloakableTrait?: CloakableTrait;
    sensorsTrait?: SensorsTrait;
    unitOrderTrait: any;
    explodes?: boolean;
    radarInvisible?: boolean;
    c4?: boolean;
    defaultToGuardArea?: boolean;
    crusher?: boolean;
    isDestroyed?: boolean;
    isCrashing?: boolean;
    veteranLevel: VeteranLevel;
    isTechno(): boolean;
    isInfantry(): boolean;
    resetGuardModeToIdle(): void;
}
interface VeteranRules {
    veteranRatio: number;
    veteranCap: VeteranLevel;
    veteranSpeed: number;
    veteranArmor: number;
    veteranCombat: number;
    veteranROF: number;
    veteranSight: number;
}
interface GameManager {
    rules: {
        general: {
            cloakDelay: number;
            cloakingStages: number;
        };
    };
    events: {
        dispatch(event: UnitPromoteEvent): void;
    };
    areFriendly(obj1: GameObject, obj2: GameObject): boolean;
    addObjectTrait(obj: GameObject, trait: any): void;
}
interface Weapon {
    warhead: {
        rules: {
            temporal?: boolean;
            parasite?: boolean;
        };
    };
}
export class VeteranTrait implements NotifyTargetDestroy {
    private gameObject: GameObject;
    private veteranRules: VeteranRules;
    private veteranLevel: VeteranLevel;
    private xp: number;
    private promotionThresh: number;
    /**
     * Retail stores 0/0 = NaN in VeterancyStruct when a zero-threshold object scores 0.
     * Every rank test then reads false (rookie) and every later Add keeps NaN.
     */
    private poisoned = false;
    constructor(gameObject: GameObject, veteranRules: VeteranRules) {
        this.gameObject = gameObject;
        this.veteranRules = veteranRules;
        this.veteranLevel = VeteranLevel.None;
        this.xp = 0;
        // Retail VeterancyStruct::Add @0x74FF50 divides by (ownCost * VeteranRatio) and
        // ranks from 1.0 (@0x74FF90) / 2.0 (@0x750010): one rank costs exactly cost * ratio.
        // ceiling: a fractional VeteranRatio is not exact here (cost 100 x ratio 1.1 =
        // 110.00000000000001, so a score of 110 stays rookie; retail divides in double
        // and lands on 1.0, and its float32 sum can also stop at 0.99999994f). Stock
        // ratio 3.0 is exact; model the float32 division if a mod needs fractions.
        // ceiling: a negative threshold (negative cost or ratio from a mod) takes the
        // ordinary path and never promotes; retail adds the negative value and never
        // reaches a rank either, but its stored value is not modelled.
        this.promotionThresh = gameObject.rules.cost * veteranRules.veteranRatio;
    }
    [NotifyTargetDestroy.onDestroy](source: GameObject, target: GameObject, weapon?: Weapon, gameManager?: GameManager): void {
        if (source.isDestroyed && !source.isCrashing)
            return;
        if (!target.isTechno())
            return;
        if (target.rules.dontScore || target.rules.insignificant)
            return;
        // A temporal erase scores like any other kill: retail
        // TemporalClass::Update @0x71A760 ends it with RegisterDestruction, and
        // that is the same routine every bullet kill goes through. Only the
        // parasite case is special-cased away (an organic parasite host).
        const isParasiteKill = weapon && weapon.warhead.rules.parasite && source.rules.organic;
        if (!isParasiteKill) {
            // Retail RegisterDestruction @0x702D40: score = the victim's cost,
            // doubled for a veteran victim and tripled for an elite one. A friendly
            // kill still calls Add, with a score of 0 (gamemd.exe.c:636178-636202).
            const score = gameManager?.areFriendly(source, target)
                ? 0
                : target.rules.cost * (target.veteranLevel + 1);
            this.addKillScore(score, source, gameManager);
        }
    }
    /**
     * Retail VeterancyStruct::Add @0x74FF50 — `v += score / (ownCost × VeteranRatio)`,
     * capped at VeteranCap. `scoredFor` is the object the promotion is applied to;
     * it is the trait's own object except on the RegisterDestruction path, which
     * passes the killer it was called with.
     */
    addKillScore(score: number, scoredFor: GameObject, gameManager?: GameManager): void {
        // A zero-threshold trait must see every score, the cap and a 0 included,
        // because 0/0 poisons it (see gainXP). Elsewhere adding 0 is a no-op.
        if (this.promotionThresh !== 0 && (score === 0 || this.veteranLevel >= this.veteranRules.veteranCap))
            return;
        if (this.gainXP(score) && gameManager) {
            this.handlePromotion(scoredFor, gameManager);
        }
    }
    setRelativeXP(percentage: number): void {
        if (this.promotionThresh === 0) {
            // No rank is worth any xp on a zero-cost type: take the saved value as ranks.
            this.setVeteranLevel(Math.min(Math.max(0, Math.floor(percentage)), this.veteranRules.veteranCap));
            return;
        }
        this.gainXP(Math.floor(percentage * this.promotionThresh));
    }
    gainXP(amount: number): boolean {
        if (this.poisoned)
            return false;
        if (this.promotionThresh === 0) {
            // Zero-cost type: retail @0x74FF50 computes score / 0. A positive score
            // gives +inf, which is clamped to VeteranCap. A score of 0 gives 0/0 = NaN:
            // the cap test is false, NaN is stored, and every rank test (@0x74FF90,
            // @0x750010, @0x74FFC0) is false, so the object reads rookie, even an
            // elite one, and no later Add can repair it.
            if (amount === 0) {
                this.poison();
                return false;
            }
            if (amount < 0 || this.veteranLevel >= this.veteranRules.veteranCap)
                return false;
            this.setVeteranLevel(this.veteranRules.veteranCap);
            return true;
        }
        this.xp += amount;
        if (this.xp >= this.promotionThresh) {
            const newLevel = Math.min(this.veteranLevel + Math.floor(this.xp / this.promotionThresh), this.veteranRules.veteranCap);
            const levelIncrease = newLevel - this.veteranLevel;
            if (levelIncrease > 0) {
                this.xp -= levelIncrease * this.promotionThresh;
                this.setVeteranLevel(newLevel);
                return true;
            }
        }
        return false;
    }
    /**
     * Crate promotion. It writes the rank directly.
     * Retail's crate pickup (CellClass::CollectCrate @0x481A00, gamemd.exe.c:~104625)
     * does not go through Add: it tests IsVeteran/IsRookie/IsNegative and calls the
     * direct setters @0x7500B0/@0x750090/@0x750060. On NaN all three tests are false,
     * so a crate does not promote a poisoned object.
     */
    promote(levels: number, gameManager: GameManager): void {
        if (this.poisoned)
            return;
        const newLevel = Math.min(this.veteranLevel + levels, this.veteranRules.veteranCap);
        if (newLevel > this.veteranLevel) {
            this.setVeteranLevel(newLevel);
            this.handlePromotion(this.gameObject, gameManager);
        }
    }
    isMaxLevel(): boolean {
        return this.veteranLevel === this.veteranRules.veteranCap;
    }
    isElite(): boolean {
        return this.veteranLevel === VeteranLevel.Elite;
    }
    // ceiling: poison() resets the rank and the elite weapons only. The state that
    // handlePromotion granted (self-heal, cloak, explodes, sensors, C4, crusher,
    // radar-invisible, guard-area) stays, where retail reads those from the current
    // rank (e.g. ShouldSelfHealOneStep 0x70BE80). No stock type reaches this: the one
    // trainable Cost=0 type, CONA, cannot kill. Upgrade: revoke the grants here.
    private poison(): void {
        const wasElite = this.veteranLevel === VeteranLevel.Elite;
        this.poisoned = true;
        this.xp = 0;
        this.veteranLevel = VeteranLevel.None;
        if (wasElite) {
            // Retail picks the elite weapon from IsElite() at fire time, and NaN is not elite.
            this.gameObject.armedTrait?.toggleEliteWeapons?.(false);
        }
    }
    private setVeteranLevel(level: VeteranLevel): void {
        this.veteranLevel = level;
        if (this.veteranLevel === VeteranLevel.Elite) {
            this.gameObject.armedTrait?.toggleEliteWeapons?.(true);
        }
    }
    private handlePromotion(gameObject: GameObject, gameManager: GameManager): void {
        if (this.hasSelfHealAbility()) {
            if (!gameObject.traits.find(SelfHealingTrait)) {
                gameManager.addObjectTrait(gameObject, new SelfHealingTrait());
            }
        }
        if (this.hasVeteranAbility(VeteranAbility.CLOAK)) {
            if (!gameObject.cloakableTrait) {
                gameObject.cloakableTrait = new CloakableTrait(gameObject, gameManager.rules.general.cloakDelay, gameManager.rules.general.cloakingStages);
                gameManager.addObjectTrait(gameObject, gameObject.cloakableTrait);
            }
        }
        if (this.hasVeteranAbility(VeteranAbility.EXPLODES)) {
            if (!gameObject.explodes) {
                gameObject.explodes = true;
                if (!gameObject.armedTrait) {
                    gameObject.armedTrait = new ArmedTrait(gameObject as any, gameManager.rules as any);
                    gameManager.addObjectTrait(gameObject, gameObject.armedTrait);
                }
            }
        }
        if (this.hasVeteranAbility(VeteranAbility.RADAR_INVISIBLE)) {
            if (!gameObject.radarInvisible) {
                gameObject.radarInvisible = true;
            }
        }
        if (this.hasVeteranAbility(VeteranAbility.SENSORS)) {
            if (!gameObject.sensorsTrait) {
                gameObject.sensorsTrait = new SensorsTrait();
                gameManager.addObjectTrait(gameObject, gameObject.sensorsTrait);
            }
        }
        if (this.hasVeteranAbility(VeteranAbility.C4)) {
            if (!gameObject.c4) {
                gameObject.c4 = true;
            }
        }
        if (this.hasVeteranAbility(VeteranAbility.GUARD_AREA)) {
            if (!gameObject.defaultToGuardArea) {
                gameObject.defaultToGuardArea = true;
                if (gameObject.unitOrderTrait.isIdle?.()) {
                    gameObject.resetGuardModeToIdle();
                }
            }
        }
        if (this.hasVeteranAbility(VeteranAbility.CRUSHER)) {
            if (!gameObject.crusher) {
                gameObject.crusher = true;
            }
        }
        gameManager.events.dispatch(new UnitPromoteEvent(gameObject));
    }
    getVeteranSightMultiplier(): number {
        return this.getVeteranAbilityMultiplier(VeteranAbility.SIGHT);
    }
    getVeteranSpeedMultiplier(): number {
        return this.getVeteranAbilityMultiplier(VeteranAbility.FASTER);
    }
    getVeteranArmorMultiplier(): number {
        return this.getVeteranAbilityMultiplier(VeteranAbility.STRONGER);
    }
    getVeteranDamageMultiplier(): number {
        return this.getVeteranAbilityMultiplier(VeteranAbility.FIREPOWER);
    }
    getVeteranRofMultiplier(): number {
        return this.getVeteranAbilityMultiplier(VeteranAbility.ROF);
    }
    /**
     * Retail TechnoClass::ShouldSelfHealOneStep @0x70BE80 qualifies an object as
     * `(IsVeteran() && VeteranAbilities[SELF_HEAL]) || (IsElite() &&
     * (VeteranAbilities[SELF_HEAL] || EliteAbilities[SELF_HEAL]))` -- an elite
     * object inherits a SELF_HEAL listed for veterans, which hasVeteranAbility
     * does not model (at elite rank it consults EliteAbilities only).
     */
    hasSelfHealAbility(): boolean {
        return (this.hasVeteranAbility(VeteranAbility.SELF_HEAL) ||
            (this.veteranLevel >= VeteranLevel.Elite &&
                this.gameObject.rules.veteranAbilities.has(VeteranAbility.SELF_HEAL)));
    }
    hasVeteranAbility(ability: VeteranAbility): boolean {
        return ((this.veteranLevel === VeteranLevel.Veteran &&
            this.gameObject.rules.veteranAbilities.has(ability)) ||
            (this.veteranLevel >= VeteranLevel.Elite &&
                this.gameObject.rules.eliteAbilities.has(ability)));
    }
    private getVeteranAbilityMultiplier(ability: VeteranAbility): number {
        let multiplier = 1;
        if ((this.veteranLevel === VeteranLevel.Veteran &&
            this.gameObject.rules.veteranAbilities.has(ability)) ||
            (this.veteranLevel >= VeteranLevel.Elite &&
                this.gameObject.rules.eliteAbilities.has(ability))) {
            multiplier = this.getVeteranRulesMultiplier(ability);
        }
        return multiplier;
    }
    private getVeteranRulesMultiplier(ability: VeteranAbility): number {
        switch (ability) {
            case VeteranAbility.FASTER:
                return this.veteranRules.veteranSpeed;
            case VeteranAbility.STRONGER:
                return this.veteranRules.veteranArmor;
            case VeteranAbility.FIREPOWER:
                return this.veteranRules.veteranCombat;
            case VeteranAbility.ROF:
                return this.veteranRules.veteranROF;
            case VeteranAbility.SIGHT:
                return this.veteranRules.veteranSight;
            default:
                throw new Error(`Unhandled VeteranAbility: ${ability}`);
        }
    }
    dispose(): void {
        this.gameObject = undefined as any;
    }

    /**
     * SPEC-NET-HASHCOV-2: xp as a double (a kill score divides into fractions). Skipped:
     * promotionThresh and veteranRules (rules).
     */
    getHash(): number {
        const out = [this.veteranLevel];
        pushHashDouble(out, this.xp);
        out.push(this.poisoned ? 1 : 0);
        return fnv32a(out);
    }
    debugGetState(): { veteranLevel: VeteranLevel; xp: number; poisoned: boolean } {
        return { veteranLevel: this.veteranLevel, xp: this.xp, poisoned: this.poisoned };
    }
}
