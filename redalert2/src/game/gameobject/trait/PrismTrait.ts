import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { ObjectType } from "@/engine/type/ObjectType";
import { Coords } from "@/game/Coords";
import { fnv32a } from "@/util/math";
import { WeaponType } from "@/game/WeaponType";

/** Retail `enum PrismChargeState`, BuildingClass::PrismStage +0x704. */
export enum PrismStage {
    Idle = 0,
    Master = 1,
    Slave = 2,
}

/**
 * Retail's stage-1 charge of a delayed-fire building, BuildingClass::PrismStage
 * +0x704 with the countdown +0x714 and the weapon index +0x708. Two kinds of
 * building carry it: the [General] PrismType tower, which also runs the
 * support chain (`recruitsSupport`), and a building whose art declares
 * IsAnimDelayedFire=yes (the Tesla Coil), which charges alone.
 *
 * - The AttackTask arms the charge at its fire gate
 *   (BuildingClass::Mission_Attack 0x44ACF0). A prism master calls
 *   `prepareMasterShot` once per tick: each call recruits the one nearest
 *   eligible tower, and the call that finds none (or hits PrismSupportMax)
 *   arms the master (loc_44B595). An IsAnimDelayedFire building arms on the
 *   first pass through `armDelayedFire` (gamemd.exe.c:64384-64395). Either
 *   way the building becomes a Master with the countdown DelayedFireDelay and
 *   keeps the weapon it armed with. The task then binds its shot with
 *   `bindCharge`.
 * - `onTick` is BuildingClass::UpdatePrism 0x4503F0, run every frame from
 *   BuildingClass::Update: it counts the charge down; at zero a Slave fires its
 *   support beam at the master and a Master hands the tick to the AttackTask
 *   bound to the charge, which fires the armed weapon in that same tick
 *   (0x4503F0, gamemd.exe.c:68266-68293). Retail fires at whatever target the
 *   building holds at zero, so an attack task that starts during the charge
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
    /** The firing task and its tower are graph edges, including during a charge takeover. */
    private chargeOwner?: { releaseChargedShot(unit: any): void };
    private chargedUnit?: object;
    /**
     * The weapon slot the Master armed with, retail +0x708: a weapon index,
     * which UpdatePrism hands to GetFireError and Fire at zero. A weapon swap
     * after arming does not reach the shot.
     */
    private armedSlot?: WeaponType;
    /** The game tick of the last `onTick`, to tell the two arming orders apart. */
    private lastTick: number = -1;

    /**
     * @param recruitsSupport true for the [General] PrismType tower, false for
     *   an IsAnimDelayedFire building, which charges without supporters.
     */
    constructor(public readonly recruitsSupport: boolean = true) {}

    /** Retail GetFireError REARM while +0x714 != 0. */
    isCharging(): boolean {
        return this.countdown !== 0;
    }

    /**
     * One pass of the master's recruiting scan. Returns true when a supporter
     * was recruited on this call: the caller ends its tick and scans again on
     * the next one. Returns false once the scan has nothing left to take; the
     * building is then a Master armed with `weapon`, and the attack task given to
     * `bindCharge` runs on the tick its countdown reaches zero.
     */
    prepareMasterShot(master: any, game: any, weapon?: any): boolean {
        if (this.supportingCount < game.rules.general.prism.supportMax && this.recruit(master, game)) {
            this.supportingCount++;
            return true;
        }
        this.arm(master, game, weapon);
        return false;
    }

    /**
     * Arms an IsAnimDelayedFire building in one pass, with no recruiting scan:
     * retail 0x44ACF0 (gamemd.exe.c:64384-64395) sets +0x714 to the type's
     * DelayedFireDelay, +0x708 to the weapon index and +0x704 to 1.
     */
    armDelayedFire(building: any, game: any, weapon: any): void {
        this.arm(building, game, weapon);
    }

    /**
     * The building's weapon in the slot the charge was armed with (retail
     * +0x708), looked up now as retail's TechnoClass::GetWeapon does at zero.
     * Undefined when no slot is stored.
     */
    getArmedWeapon(building: any): any {
        switch (this.armedSlot) {
            case WeaponType.Primary:
                return building.primaryWeapon;
            case WeaponType.Secondary:
                return building.secondaryWeapon;
            default:
                return undefined;
        }
    }

    private arm(building: any, game: any, weapon: any): void {
        // The building takes its own type's DelayedFireDelay (+0x16EC) as the
        // countdown and PrismStage 1. Retail's Mission_Attack runs before
        // UpdatePrism in the same frame, so the first decrement falls in the
        // arming frame. A task ticked from UnitOrderTrait arms before this
        // trait's tick; a passive acquisition ticks its new task from
        // AttackTrait, after this trait's tick: then the arming frame's
        // decrement is already spent, and it is taken here. Both paths fire
        // DelayedFireDelay - 1 frames after the arming frame.
        // ceiling: with DelayedFireDelay <= 1 the late path fires one frame
        // after retail (the arming frame's tick is gone); stock values are 28.
        // ceiling: art.fireUp is FireUp || DelayedFireDelay, retail reads only
        // DelayedFireDelay (+0x16EC, gamemd.exe.c:64390); an IsAnimDelayedFire
        // art that also sets FireUp= charges for FireUp. No stock art does; read
        // DelayedFireDelay here directly if a mod needs it.
        this.stage = PrismStage.Master;
        this.countdown = this.lastTick === game.currentTick
            ? Math.max(building.art.fireUp - 1, 1)
            : building.art.fireUp;
        this.armedSlot = weapon?.type;
        this.chargedUnit = undefined;
        this.chargeOwner = undefined;
    }

    /**
     * Binds the Master's shot to the attack task, run on the tick the
     * countdown reaches zero. The countdown and the stage are not touched.
     */
    bindCharge(owner: { releaseChargedShot(unit: any): void }, chargedUnit: object): void {
        this.chargeOwner = owner;
        this.chargedUnit = chargedUnit;
    }

    /**
     * True while a Master's countdown runs and no attack task holds its shot:
     * the task that armed it ended, and a new one may take the shot over.
     */
    hasUnboundCharge(): boolean {
        return this.stage === PrismStage.Master && this.countdown > 0 && !this.chargedUnit;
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
        this.chargedUnit = undefined;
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
            const owner = this.chargeOwner;
            const unit = this.chargedUnit;
            this.chargedUnit = undefined;
            this.chargeOwner = undefined;
            owner?.releaseChargedShot(unit);
            this.armedSlot = undefined;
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

    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order. The bound shot goes in as present (1/0).
     * Skipped: chargeOwner (set and cleared together with chargedUnit); recruitsSupport (construction).
     */
    getHash(): number {
        return fnv32a([
            this.stage,
            this.countdown,
            this.supportingCount,
            this.armedSlot ?? -1,
            this.master?.id ?? -1,
            this.lastTick,
            this.chargedUnit ? 1 : 0,
        ]);
    }

    debugGetState(): {
        stage: PrismStage;
        countdown: number;
        supportingCount: number;
        armedSlot: number;
        master: number;
        lastTick: number;
        chargeBound: boolean;
    } {
        return {
            stage: this.stage,
            countdown: this.countdown,
            supportingCount: this.supportingCount,
            armedSlot: this.armedSlot ?? -1,
            master: this.master?.id ?? -1,
            lastTick: this.lastTick,
            chargeBound: !!this.chargedUnit,
        };
    }
}
