import { hiddenByCloak } from '@/game/cloakVisibility';
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { LandTargeting } from "@/game/type/LandTargeting";
import { LandType } from "@/game/type/LandType";
import { NavalTargeting } from "@/game/type/NavalTargeting";
import { SpeedType } from "@/game/type/SpeedType";
import { WeaponType } from "@/game/WeaponType";
/** The bunker owns orders and bullets. Its occupant supplies the firing traits. */
export function weaponShooter(owner: any, weapon?: any): any {
    // A copied gun remembers who fired even if another tank has parked since.
    if (owner.tankBunkerTrait && weapon?.effectSource) return weapon.effectSource;
    return owner.tankBunkerTrait?.getUnit?.() ?? owner;
}
export function firingHouse(obj: any): any {
    return weaponShooter(obj).owner;
}
/**
 * Retail keeps a parked tank on the map as a target of its own. Here the bunker stands for both, so it is
 * friendly only when its building and its tank are.
 */
export function isFriendlyTarget(target: any, isFriendly: (obj: any) => boolean): boolean {
    const tank = target.tankBunkerTrait?.getUnit?.();
    return isFriendly(target) && (!tank || isFriendly(tank));
}
interface GameObject {
    team?: { focus?: unknown };
    berserkTrait?: { isActive(): boolean };
    name: string;
    owner: any;
    rules: {
        attackCursorOnFriendlies?: boolean;
        ivan?: boolean;
        natural?: boolean;
        unnatural?: boolean;
        spawned?: boolean;
        organic?: boolean;
        naval?: boolean;
        underwater?: boolean;
        speedType?: SpeedType;
        navalTargeting: NavalTargeting;
        landTargeting: LandTargeting;
    };
    zone?: ZoneType;
    stance?: StanceType;
    tileElevation?: number;
    tile?: { landType: LandType };
    centerTile?: { landType: LandType };
    onBridge?: boolean;
    healthTrait?: {
        health: number;
    };
    overpoweredTrait?: any;
    cloakableTrait?: {
        isCloaked(): boolean;
    };
    tntChargeTrait?: {
        hasCharge(): boolean;
    };
    parasiteableTrait?: {
        isInfested(): boolean;
    };
    mindControllableTrait?: any;
    warpedOutTrait?: {
        isInvulnerable(): boolean;
    };
    submergibleTrait?: {
        isSubmerged(): boolean;
    };
    isUnit(): boolean;
    isInfantry(): boolean;
    isVehicle(): boolean;
    isAircraft(): boolean;
    isBuilding(): boolean;
    isTechno(): boolean;
    isOverlay(): boolean;
}
interface ProjectileRules {
    isAntiGround: boolean;
    isAntiAir: boolean;
}
interface WeaponRules {
    damage: number;
    limboLaunch?: boolean;
}
interface WarheadRules {
    electricAssault?: boolean;
    bombDisarm?: boolean;
    mindControl?: boolean;
    parasite?: boolean;
    temporal?: boolean;
}
interface GeneralRules {
    prism: {
        type: string;
    };
}
interface GameContext {
    landType: LandType;
}
interface AllianceSystem {
    areFriendly(unit1: GameObject, unit2: GameObject): boolean;
    /** Directed: does `source`'s house treat `target`'s house as an ally (Game.isAlliedWithObject). */
    isAlliedWithObject(source: GameObject, target: GameObject): boolean;
    alliances: {
        haveSharedIntel(owner1: any, owner2: any): boolean;
    };
}
/**
 * Retail ObjectClass::IsInAir (vt+0x54) as TechnoClass::SelectWeapon 0x6F3330
 * and GetFireError 0x6FC0B0 read it: an airborne unit, or a paratrooper still
 * above the drop height the fire gate below already treats as airborne.
 */
export function isInAir(target?: any): boolean {
    return !!target?.isUnit() &&
        (target.zone === ZoneType.Air ||
            (target.isInfantry() && target.stance === StanceType.Paradrop && (target.tileElevation ?? 0) > 2));
}
/**
 * The naval test both SelectWeapon (c:625791-625796) and GetFireError
 * (c:631927-631933) make before they call SelectNavalTargeting: the techno's
 * own cell (CellClass+0xEC LandType) is Water or Beach, and it is neither in
 * the air nor OnBridge (ObjectClass+0x8C). Retail's Water is 2 and Beach 6;
 * ours are LandType.Water (7) and LandType.Beach (3). A building is read at
 * its centre cell, the cell retail's GetCell returns for it.
 */
export function isOnNavalCell(target?: any): boolean {
    if (!target?.isTechno() || isInAir(target) || (target.isUnit() && target.onBridge)) {
        return false;
    }
    const cell = target.isBuilding() ? (target.centerTile ?? target.tile) : target.tile;
    return cell?.landType === LandType.Water || cell?.landType === LandType.Beach;
}
/**
 * Retail TechnoClass::SelectNavalTargeting 0x6F3820 (gamemd.exe.c:625830-625877):
 * the slot the shooter's NavalTargeting gives a techno on water, or -1 for
 * "none". SelectWeapon reads -1 as the Primary; GetFireError reads it as
 * FireError::ILLEGAL for either slot. "Underwater" is the target type's
 * flag at TechnoTypeClass+0xD69, read as Underwater= (rules.underwater);
 * "hidden" is its submerged state.
 */
export function selectNavalTargeting(shooter: { rules: { navalTargeting: NavalTargeting } }, target?: any): -1 | 0 | 1 {
    if (!target?.isTechno()) {
        return -1;
    }
    const rules = target.rules;
    const underwater = !!rules.underwater;
    switch (shooter.rules.navalTargeting) {
        case NavalTargeting.UnderwaterNever:
            return underwater && target.submergibleTrait?.isSubmerged() ? -1 : 0;
        case NavalTargeting.UnderwaterSecondary:
            return underwater ? 1 : 0;
        case NavalTargeting.UnderwaterOnly:
            return underwater ? 0 : -1;
        case NavalTargeting.OrganicSecondary:
            return rules.organic || rules.unnatural ? 1 : 0;
        case NavalTargeting.SealSpecial:
            return rules.speedType === SpeedType.Hover || rules.organic ? 0 : 1;
        case NavalTargeting.NavalNone:
            return -1;
        default:
            // 5 (NavalAll), 7 and anything else: the default branch.
            return 0;
    }
}
type TargetCheckFunction = (target?: GameObject, context?: GameContext, alliances?: AllianceSystem, forcefire?: boolean, shift?: boolean) => boolean;
export class WeaponTargeting {
    private targetChecks: TargetCheckFunction[] = [];
    constructor(private weaponType: WeaponType, private projectileRules: ProjectileRules, private weaponRules: WeaponRules, private warheadRules: WarheadRules, private gameObject: GameObject, private generalRules: GeneralRules, private holder: GameObject = gameObject) {
        this.initConditions();
    }
    private initConditions(): void {
        if (this.holder !== this.gameObject) {
            this.targetChecks.push(target => target !== this.holder);
        }
        if (!this.projectileRules.isAntiGround) {
            this.targetChecks.push((target) => !!target);
        }
        const prismType = this.generalRules.prism.type;
        if (this.gameObject.name === prismType && this.weaponType === WeaponType.Secondary) {
            this.targetChecks.push((target, context, alliances, forcefire, shift) => !(!shift || !target?.isBuilding() || target.name !== prismType || target.owner !== this.gameObject.owner));
        }
        else if (this.warheadRules.electricAssault) {
            // Forced or team-directed: own or allied building (SelectWeapon K, c:625765-771). Passive:
            // own house only (retail searches 0x4D4FC0, 0x4D5070, 0x4D6AA0 compare owners).
            // Here `alliances` is the game and `shift` is the passive flag.
            this.targetChecks.push((target, context, alliances, forcefire, shift) => {
                if (!target?.isBuilding() || !target.overpoweredTrait) {
                    return false;
                }
                if (forcefire || (!shift && this.gameObject.team?.focus === target)) {
                    return !!alliances?.areFriendly(target, this.gameObject);
                }
                return !!shift && target.owner === this.gameObject.owner;
            });
        }
        else if (this.weaponRules.damage < 0) {
            this.targetChecks.push((target, context, alliances) => !!(target !== this.gameObject &&
                target?.isUnit() &&
                alliances?.areFriendly(target, this.gameObject) &&
                target.healthTrait && target.healthTrait.health < 100 &&
                this.gameObject.isAircraft() === target.isAircraft()));
        }
        else {
            if (this.gameObject.rules.attackCursorOnFriendlies || this.warheadRules.bombDisarm) {
                this.targetChecks.push((target, context, alliances, forcefire, shift) => !shift && !!(!this.warheadRules.bombDisarm ||
                    (target?.isTechno() && target.tntChargeTrait?.hasCharge())));
            }
            else {
                // EvaluateObject 0x6F7CA0: attacker->Owner->IsAlliedWith(targetObject)
                // (c:628980), directed from the attacker's house.
                this.targetChecks.push((target, context, alliances, forcefire, passive) => !((!forcefire || this.warheadRules.mindControl) &&
                    (passive || this.gameObject.team?.focus !== target || !this.gameObject.berserkTrait?.isActive()) &&
                    target?.isTechno() &&
                    !!alliances && isFriendlyTarget(target, obj => alliances.isAlliedWithObject(this.gameObject, obj))));
            }
            this.targetChecks.push((target, context, alliances) => !(target?.isTechno() &&
                hiddenByCloak(firingHouse(this.gameObject), target, alliances?.alliances)));
            if (this.weaponRules.limboLaunch) {
                this.targetChecks.push((target, context, alliances, forcefire, shift) => !(shift && target &&
                    (target.isVehicle() || target.isAircraft()) &&
                    target.parasiteableTrait?.isInfested()));
            }
            if (this.gameObject.rules.ivan) {
                this.targetChecks.push((target) => !(!target?.isTechno() || !target.tntChargeTrait || target.tntChargeTrait.hasCharge()));
            }
            if (this.warheadRules.parasite) {
                this.targetChecks.push((target, context, alliances, forcefire) => !!((!target && forcefire) ||
                    target?.isInfantry() ||
                    ((target?.isVehicle() || target?.isAircraft()) && target.parasiteableTrait)));
            }
            if (this.warheadRules.mindControl) {
                this.targetChecks.push((target) => !(!target?.isTechno() || !target.mindControllableTrait));
            }
            if (!this.warheadRules.temporal) {
                this.targetChecks.push((target, context, alliances, forcefire, shift) => !(shift && target?.isTechno() && target.warpedOutTrait?.isInvulnerable()));
            }
            if (this.gameObject.rules.natural) {
                this.targetChecks.push((target) => !target?.isTechno() || !target.rules.unnatural);
            }
        }
        this.targetChecks.push((target, context) => this.canTargetZone(target, context));
    }
    public canTarget(target?: GameObject, context?: GameContext, alliances?: AllianceSystem, forcefire?: boolean, shift?: boolean): boolean {
        return this.targetChecks.every(check => check(target, context, alliances, forcefire, shift));
    }
    private canTargetZone(target?: GameObject, context?: GameContext): boolean {
        if (target?.isUnit()) {
            if (target?.isInfantry() &&
                target.stance === StanceType.Paradrop &&
                (target.tileElevation ?? 0) > 2) {
                return this.projectileRules.isAntiAir &&
                    (this.projectileRules.isAntiGround || this.weaponType === WeaponType.Secondary);
            }
            if (target.zone === ZoneType.Air) {
                // Retail's one exception to "airborne needs AA": the firer that
                // is holding this very victim keeps it as a legal target.
                // TechnoClass::GetFireError 0x6FC0B0 answers
                // `(this->LocomotorTarget != target ? 2 : 0) + 3` for an
                // airborne target whose weapon projectile has no AA - that is
                // FireError::ILLEGAL(5) for everybody else and
                // FireError::REARM(3) for the holder, and
                // TechnoClass::ValidateAttackTarget 0x7087C0 invalidates a
                // target only on ILLEGAL or CANT. Without it a Magnetron drops
                // its own target the tick after the lift: the attack ends, the
                // turret snaps back to rest and nothing is left to release the
                // hold. Read off the victim's own trait, not the firer's
                // magnetronVictim field: that field is cleared at release (see
                // MagnetizedTrait.startFalling), so a stale copy of it must
                // never re-legalize a victim that is already falling.
                // isHeldBy() - active, not falling, this firer - is the source
                // of truth; only vehicles and aircraft ever get the trait
                // (ObjectFactory), so anything else airborne here needs AA=.
                const magnetizedTrait = (target as any).magnetizedTrait;
                const isHeldByThis = !!magnetizedTrait?.isHeldBy(this.gameObject);
                return isHeldByThis || this.projectileRules.isAntiAir;
            }
            if (this.weaponType === WeaponType.Secondary &&
                this.projectileRules.isAntiAir &&
                !this.projectileRules.isAntiGround) {
                return false;
            }
        }
        // Retail TechnoClass::GetFireError 0x6FC0B0 (gamemd.exe.c:631927-631958).
        // A techno on water is ILLEGAL only where SelectNavalTargeting answers
        // -1, whichever slot fires: picking the slot is SelectWeapon's job.
        // Anywhere else LandTargeting=1 is ILLEGAL; 0 and 2 accept both slots.
        // A cell target is never asked SelectNavalTargeting, and a Water or
        // Beach cell skips the land test.
        if (target?.isTechno()) {
            return isOnNavalCell(target)
                ? selectNavalTargeting(this.gameObject, target) !== -1
                : this.gameObject.rules.landTargeting !== LandTargeting.LandNotOk;
        }
        // Only a cell (WhatAmI 11) is asked LandTargeting=1 (c:631951): any
        // other object - a TerrainClass tree - goes to LABEL_139. An overlay
        // (a wall) is not an object in retail but part of its cell.
        if (target && !target.isOverlay()) {
            return true;
        }
        return context?.landType === LandType.Water ||
            context?.landType === LandType.Beach ||
            this.gameObject.rules.landTargeting !== LandTargeting.LandNotOk;
    }
}
