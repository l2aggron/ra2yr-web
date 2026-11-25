import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { ObjectType } from "@/engine/type/ObjectType";
import { Coords } from "@/game/Coords";
import { fnv32a } from "@/util/math";

/** Retail `enum PrismChargeState`, BuildingClass::PrismStage +0x704. */
export enum PrismStage {
    Idle = 0,
    Master = 1,
    Slave = 2,
}

/**
 * The Prism Tower support chain, retail's three-state machine on a PrismType
 * building ([General] PrismType).
 *
 * - The master's AttackTask calls `prepareMasterShot` once per tick at its fire
 *   gate (BuildingClass::Mission_Attack 0x44ACF0): each call recruits the one
 *   nearest eligible tower, and the call that finds none (or hits
 *   PrismSupportMax) turns the master into a Master with the charge countdown.
 *   The task then binds its shot with `bindCharge`.
 * - `onTick` is BuildingClass::UpdatePrism 0x4503F0, run every frame from
 *   BuildingClass::Update: it counts the charge down; at zero a Slave fires its
 *   support beam at the master and a Master hands the tick to the AttackTask
 *   bound to the charge, which fires the master's shot in that same tick
 *   (0x4503F0, gamemd.exe.c:68269-68288). Retail fires at whatever target the
 *   master holds at zero, so an attack task that starts during the charge
 *   binds the shot to itself (`hasUnboundCharge`).
 * - While the countdown runs, TechnoClass::GetFireError 0x6FC0B0 answers REARM:
 *   `isCharging` is that gate.
 */
export class PrismTrait {
    public stage: PrismStage = PrismStage.Idle;
    /** BuildingClass+0x714, the charge countdown in frames. */
    public countdown: number = 0;
    /** BuildingClass::SupportingPrisms +0x664. */
    public supportingCount: number = 0;
    /**
     * Who a Slave beams at. Retail stores the master's FLH coordinates
     * (PrismTargetCoords +0x708); the beam here is a [PrismSupport] projectile,
     * which wants a target, so the master itself is kept.
     */
    private master?: any;
    /**
     * The armed master's shot, bound by an AttackTask. Kept as a callback so
     * this trait never imports AttackTask (the task modules form an import
     * cycle). `chargeOwner` is the task that bound it.
     */
    private onCharged?: () => void;
    private chargeOwner?: object;
    /** The game tick of the last `onTick`, to tell the two arming orders apart. */
    private lastTick: number = -1;

    /** Retail GetFireError REARM while +0x714 != 0. */
    isCharging(): boolean {
        return this.countdown !== 0;
    }

    /**
     * One pass of the master's recruiting scan. Returns true when a supporter
     * was recruited on this call: the caller ends its tick and scans again on
     * the next one. Returns false once the scan has nothing left to take; the
     * building is then a Master, and the callback given to `bindCharge` runs
     * on the tick its countdown reaches zero.
     */
    prepareMasterShot(master: any, game: any): boolean {
        if (this.supportingCount < game.rules.general.prism.supportMax && this.recruit(master, game)) {
            this.supportingCount++;
            return true;
        }
        // 0x44ACF0 loc_44B595: the master takes its own type's DelayedFireDelay
        // (+0x16EC) as the countdown and PrismStage 1. Retail's Mission_Attack
        // runs before UpdatePrism in the same frame, so the first decrement
        // falls in the arming frame. A task ticked from UnitOrderTrait arms
        // before this trait's tick; a passive acquisition ticks its new task
        // from AttackTrait, after this trait's tick: then the arming frame's
        // decrement is already spent, and it is taken here. Both paths fire
        // DelayedFireDelay - 1 frames after the arming frame.
        // ceiling: with DelayedFireDelay <= 1 the late path fires one frame
        // after retail (the arming frame's tick is gone); stock values are 28.
        this.stage = PrismStage.Master;
        this.countdown = this.lastTick === game.currentTick
            ? Math.max(master.art.fireUp - 1, 1)
            : master.art.fireUp;
        this.onCharged = undefined;
        this.chargeOwner = undefined;
        return false;
    }

    /**
     * Binds the Master's shot to `owner`'s callback, run on the tick the
     * countdown reaches zero. The countdown and the stage are not touched.
     */
    bindCharge(owner: object, onCharged: () => void): void {
        this.chargeOwner = owner;
        this.onCharged = onCharged;
    }

    /**
     * True while a Master's countdown runs and no attack task holds its shot:
     * the task that armed it ended, and a new one may take the shot over.
     */
    hasUnboundCharge(): boolean {
        return this.stage === PrismStage.Master && this.countdown > 0 && !this.onCharged;
    }

    /**
     * Retail 0x44ACF0 (gamemd.exe.asm:131840-131996): among the buildings the
     * master's owner holds, take the nearest one of PrismType whose rearm timer
     * has run out and whose +0x714 countdown is 0, that is not the master, and
     * whose distance (centre to centre, rounded to an integer lepton) does not
     * exceed the MASTER's secondary weapon range (vtable +0x168 with index 1).
     * A tie keeps the earlier building in the list (`cmp ebp, best; jge skip`).
     * The supporter gets its own type's DelayedFireDelay as countdown and
     * PrismStage 2.
     */
    recruit(master: any, game: any): boolean {
        const supportWeapon = master.secondaryWeapon;
        if (!supportWeapon) {
            return false;
        }
        const prismType = game.rules.general.prism.type;
        const rangeLeptons = supportWeapon.range * Coords.LEPTONS_PER_TILE;
        const origin = master.position.worldPosition;
        let best: any;
        let bestDistance = Number.POSITIVE_INFINITY;
        for (const candidate of master.owner.getOwnedObjectsByType(ObjectType.Building)) {
            if (candidate === master ||
                candidate.name !== prismType ||
                !candidate.prismTrait ||
                candidate.prismTrait.countdown !== 0 ||
                candidate.unitOrderTrait.hasTasks() ||
                !candidate.attackTrait ||
                candidate.attackTrait.isDisabled() ||
                candidate.attackTrait.isOnCooldown(candidate)) {
                continue;
            }
            // Both are the same type, so their foundation-centre offsets cancel
            // and the distance between the two positions is the distance between
            // retail's two building coordinates (BuildingClass::GetCoords 0x447AC0).
            const distance = Math.round(origin.distanceTo(candidate.position.worldPosition));
            if (distance > rangeLeptons || distance >= bestDistance) {
                continue;
            }
            best = candidate;
            bestDistance = distance;
        }
        if (!best) {
            return false;
        }
        const slave: PrismTrait = best.prismTrait;
        slave.stage = PrismStage.Slave;
        slave.countdown = best.art.fireUp;
        slave.master = master;
        return true;
    }

    /**
     * The master shot's multiplier, retail 0x4503F0 (gamemd.exe.c:68272-68280):
     * `(SupportingPrisms * PrismSupportModifier + 100) / 100`, after which
     * SupportingPrisms is reset. The modifier is kept as a fraction here (1.5
     * for 150%), so the product is the same number; retail's 1/256 fixed point
     * is not modelled (SPEC-PRISM-6).
     */
    takeDamageMultiplier(game: any): number {
        const multiplier = 1 + this.supportingCount * game.rules.general.prism.supportModifier;
        this.supportingCount = 0;
        return multiplier;
    }

    /**
     * The master's attack ended without a shot. The recruited supporters are
     * not cancelled: retail never reaches back into them, each one fires on its
     * own countdown (0x4503F0).
     */
    resetSupport(): void {
        this.supportingCount = 0;
    }

    /**
     * `owner`'s attack ended: unless another task binds the charge, the
     * countdown runs out without a shot. Retail fires at zero only while the
     * master still holds a target (0x4503F0, gamemd.exe.c:68269-68270). A
     * binding made by another task is left alone.
     */
    clearCharge(owner: object): void {
        if (this.chargeOwner !== owner) {
            return;
        }
        this.chargeOwner = undefined;
        this.onCharged = undefined;
    }

    [NotifyTick.onTick](building: any, game: any): void {
        this.lastTick = game.currentTick;
        if (this.stage === PrismStage.Idle) {
            return;
        }
        // `if (--this[453] <= 0)`, gamemd.exe.c:68252-68254.
        this.countdown--;
        if (this.countdown > 0) {
            return;
        }
        this.countdown = 0;
        const stage = this.stage;
        this.stage = PrismStage.Idle;
        if (stage === PrismStage.Slave) {
            this.fireSupportBeam(building, game);
        }
        else {
            const onCharged = this.onCharged;
            this.onCharged = undefined;
            this.chargeOwner = undefined;
            onCharged?.();
        }
    }

    /**
     * Retail BuildingClass::FireLaser 0x44ABD0. Retail draws the beam without a
     * bullet; here it is the tower's [PrismSupport] secondary weapon, whose
     * projectile the simulation already keeps from dealing damage
     * (Projectile.isPrismSupportBeam, SPEC-PRISM-9) and the renderer draws for
     * PrismSupportDuration (laserBeamDurationTicks). After the beam the tower's
     * rearm timer is PrismSupportDelay (Rules+0x4A4), not the weapon's ROF.
     */
    private fireSupportBeam(building: any, game: any): void {
        const master = this.master;
        this.master = undefined;
        this.supportingCount = 0;
        const weapon = building.secondaryWeapon;
        if (!weapon || !master) {
            return;
        }
        // Retail aims at stored coordinates, so a master that is gone by now
        // still gets its beam; the tile keeps that true here.
        const target = master.isSpawned && !master.isDestroyed
            ? game.createTarget(master, master.centerTile)
            : game.createTarget(undefined, master.centerTile);
        weapon.fire(target, game);
        weapon.setCooldownTicks(game.rules.general.prism.supportDelay);
    }

    getHash(): number {
        return fnv32a([this.stage, this.countdown, this.supportingCount]);
    }

    debugGetState(): any {
        return { stage: this.stage, countdown: this.countdown, supportingCount: this.supportingCount, masterId: this.master?.id };
    }
}
