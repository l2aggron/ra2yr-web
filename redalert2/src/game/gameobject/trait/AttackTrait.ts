import { fnv32a } from '@/util/math';
import { ArmorType } from "@/game/type/ArmorType";
import { X87Chop } from "@/game/math/X87Chop";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { AttackTask } from "@/game/gameobject/task/AttackTask";
import { HuntTask } from "@/game/gameobject/task/HuntTask";
import { SideType } from "@/game/SideType";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { NotifyDamage } from "@/game/gameobject/trait/interface/NotifyDamage";
import { TaskRunner } from "@/game/gameobject/task/system/TaskRunner";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { Target } from "@/game/Target";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { MoveResult } from "@/game/gameobject/trait/MoveTrait";
import { MovementZone } from "@/game/type/MovementZone";
import { Coords } from "@/game/Coords";
import { NotifyTeleport } from "@/game/gameobject/trait/interface/NotifyTeleport";
import { NotifyTargetChange } from "@/game/gameobject/trait/interface/NotifyTargetChange";
import { VhpScan } from "@/game/type/VhpScan";
import { LosHelper } from "@/game/gameobject/unit/LosHelper";
import { Vector2 } from "@/game/math/Vector2";
import { Box2 } from "@/game/math/Box2";
import { isCrossDeckShot } from "@/game/map/bridgeLevel";
import { isHumanControlled } from "@/game/team/Team";
import { isInAir, isOnNavalCell, selectNavalTargeting } from "@/game/WeaponTargeting";
import { LandTargeting } from "@/game/type/LandTargeting";
import { LandType } from "@/game/type/LandType";
import { VeteranLevel } from "@/game/gameobject/unit/VeteranLevel";
import { autoCrushTargetOf, missionAllowsRetaliate } from "@/game/gameobject/unit/crush";
// The whole map, for the hunt scan (QuadTree.queryRange takes a box).
const MAP_WIDE = new Box2(new Vector2(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY), new Vector2(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY));
export enum AttackState {
    Idle = 0,
    CheckRange = 1,
    PrepareToFire = 2,
    FireUp = 3,
    Firing = 4,
    JustFired = 5
}
export class AttackTrait implements NotifyTick, NotifyDamage, NotifyTeleport {
    private disabled: boolean = false;
    private attackState: AttackState = AttackState.Idle;
    /** The weapon of the latest shot that raised `JustFired`; render-only, outside the lockstep hash. */
    lastFiredWeapon?: any;
    private passiveScanCooldownTicks: number = 0;
    private taskRunner: TaskRunner = new TaskRunner();
    private distributedFireHistory: Map<any, number> = new Map();
    private rangeHelper: RangeHelper;
    private losHelper: LosHelper;
    private opportunityFireTask?: any;
    private retaliateTarget?: any;
    /**
     * The attacker a hit on a running auto-crush move made the unit's target
     * (answerRefusedCrushHit): the next tick suspends the move for an attack
     * on it.
     */
    private crushOverrideTarget?: any;
    /** The auto-crush move that was the live order when that hit landed. */
    private crushOverrideMove?: any;
    /** The attack an order override queued (see `overrideOrderWithAttack`), and on whom, until it leaves the queue. */
    private overrideAttackTask?: any;
    private overrideAttacker?: any;
    /** The order the override queued behind that attack: retail's one saved order. */
    private overrideResumedTask?: any;
    private currentTarget?: any;
    private tileOccupation: any;
    constructor(e: any, t: any) {
        this.tileOccupation = t;
        this.rangeHelper = new RangeHelper(t);
        this.losHelper = new LosHelper(e, t);
    }
    /**
     * The one place `currentTarget` is written - retail's
     * `TechnoClass::SetTarget` (@0x6FCDB0). Traits that hold state keyed on the
     * target (the airstrike's laser link) hear about a change of object here;
     * a cell target counts as "no object".
     */
    setCurrentTarget(obj: any, target: any, game: any): void {
        const previousObj = this.currentTarget?.obj;
        this.currentTarget = target;
        const nextObj = target?.obj;
        if (previousObj === nextObj) {
            return;
        }
        obj.traits.filter(NotifyTargetChange).forEach((trait: NotifyTargetChange) => {
            trait[NotifyTargetChange.onTargetChange](obj, game, nextObj);
        });
    }
    isIdle(): boolean {
        return this.attackState === AttackState.Idle;
    }
    isFiring(): boolean {
        return this.attackState === AttackState.Firing ||
            this.attackState === AttackState.FireUp ||
            this.attackState === AttackState.JustFired;
    }
    /**
     * Engaged on a target: in range with line of sight, and only waiting on the
     * turret, the facing or the reload. Retail's gattling spin-up gate accepts
     * exactly the fire errors OK, FACING, REARM and ROTATING
     * (UpdateTechnoFiring 0x736E10); CheckRange is its RANGE/MOVING — the unit
     * is out of range or still driving in — and Idle means no target at all.
     */
    isEngagingTarget(): boolean {
        return this.attackState !== AttackState.Idle &&
            this.attackState !== AttackState.CheckRange;
    }
    isDisabled(): boolean {
        return this.disabled;
    }
    setDisabled(e: boolean): void {
        this.disabled = e;
    }
    isOnCooldown(e: any): boolean {
        let t = [e.primaryWeapon, e.secondaryWeapon];
        const i = e.armedTrait?.getDeployFireWeapon();
        if (i?.rules.areaFire && !i.rules.fireOnce) {
            t = t.filter((e) => e !== i);
        }
        return t.some((e) => (e?.getCooldownTicks() ?? 0) > 0);
    }
    expirePassiveScanCooldown(): void {
        this.passiveScanCooldownTicks = 0;
    }
    increasePassiveScanCooldown(e: number): void {
        this.passiveScanCooldownTicks += e;
    }
    cancelOpportunityFire(): void {
        this.opportunityFireTask?.cancel();
    }
    /**
     * Drop `target` and stop attacking it - retail's TechnoClass::SetTarget(NULL)
     * (vtable +0x3C8). With no Target, FootClass::Mission_Attack 0x4D4DC0 takes
     * its else branch and calls EnterIdleMode(false, true), and
     * UnitClass::EnterIdleMode 0x738970 clears the target and the destination
     * and queues Mission::Guard (5). This engine has no Mission, so cancelling
     * the attack task IS that statement: AttackTask.onEnd clears currentTarget
     * and puts the turret back on the hull, and the unit falls back to guard.
     * Only the attack goes; a move or a queued order underneath it survives,
     * the way retail leaves NavQueue alone.
     */
    dropTarget(obj: any, target: any): void {
        if (this.currentTarget?.obj !== target) {
            return;
        }
        this.cancelOpportunityFire();
        // The ordered attack may sit under a wrapper task (attack-move, a guard
        // area), so the whole current tree is searched rather than tasks[0].
        const pending: any[] = [...(obj.unitOrderTrait?.getTasks() ?? [])];
        while (pending.length) {
            const task = pending.pop();
            if (task instanceof AttackTask) {
                task.cancel();
            }
            else {
                pending.push(...task.children);
            }
        }
    }
    selectDefaultWeapon(e: any): any {
        let i;
        // Retail UnitClass::SelectWeapon 0x746CD0 takes the DeployFire branch
        // only for a deployed unit; an undeployed vehicle uses the ordinary
        // chooser (TechnoClass::SelectWeapon 0x6F3330). Infantry keep their own
        // InfantryClass::SelectWeapon 0x5218E0 rule. A DeployFire vehicle that is
        // not IsSimpleDeployer (the Chaos Drone) is never deployed: its deploy
        // order runs UnloadFireTask, which fires the Primary directly.
        if (e.rules.deployFire && (e.isInfantry() || (e.isVehicle() && e.deployerTrait?.isDeployed()))) {
            const t = e.armedTrait?.getDeployFireWeapon();
            i = e.deployerTrait?.isDeployed()
                ? t && !t.rules.areaFire
                    ? t
                    : undefined
                : [e.primaryWeapon, e.secondaryWeapon].find((e) => e !== t);
        }
        else {
            // Retail BuildingClass::GetFireError @0x447F10 refuses a shot from
            // a CanBeOccupied building unless CanOccupyFire and an occupant are
            // both there, whatever Primary the building declares.
            i =
                e.isBuilding() && e.garrisonTrait
                    ? e.garrisonTrait.canOccupyFire()
                        ? e.owner.country.side === SideType.GDI
                            ? e.primaryWeapon
                            : (e.secondaryWeapon ?? e.primaryWeapon)
                        : undefined
                    : e.isBuilding() && e.overpoweredTrait
                        ? e.overpoweredTrait.getWeapon()
                        : e.primaryWeapon;
        }
        return i;
    }
    /** GetFireError 5 (0x6FC0B0, SPEC-TEAM-100). Zero Verses vetoes the shot after rearm and ammo. */
    isFireIllegal(unit: any, target: any, game: any): boolean {
        if (!target || (target.obj && !target.obj.isSpawned)) {
            return true;
        }
        const { obj, tile } = target;
        const techno = !!obj?.isTechno();
        if (techno && obj.rules.berserkFriendly && unit.berserkTrait?.isActive()) return true;
        const weapon = this.chosenWeapon(unit, obj, tile, game);
        if (!weapon || (obj?.cloakableTrait?.isCloaked() && !game.alliances.haveSharedIntel(unit.owner, obj.owner))) {
            return false;
        }
        // Zone failures precede rearm (3) and empty ammo (1). The rest of canTarget
        // includes parasite and capture checks after those returns (c:631927-632042).
        // ceiling: use the port's shared cooldown until it tracks the special timers
        // at c:632004-632011. A bomb weapon on a target that already carries a bomb gives 5 before rearm
        // in retail (c:631793-631801) and only after it here. WeaponTargeting.canTargetZone is TS-private.
        if (this.isOnCooldown(unit) || unit.ammo === 0) {
            return !weapon.targeting.canTargetZone(obj, tile);
        }
        return !weapon.targeting.canTarget(obj, tile, game, true, false) ||
            (techno && weapon.warhead.rules.verses.get(obj.rules.armor) === 0);
    }
    /**
     * `attackPass` is the attack task's per-pass re-ask (Mission_Attack asks
     * 0x6F3330 on every pass): the chooser's weapon and its legality, with no
     * disguise gate. Neither 0x6F3330 nor GetFireError 0x6FC0B0 reads
     * disguise, so an ordered attack on a Mirage that turns into a tree
     * mid-attack goes on.
     */
    selectWeaponVersus(e: any, t: any, i: any, r: boolean = false, s: boolean = false, attackPass: boolean = false): any {
        const a = t.tile;
        const n = t instanceof Target ? t.obj : t;
        return attackPass
            ? this.legalChosenWeapon(e, n, a, this.getAvailableWeapons(e), i, r, s)
            : this.selectWeaponFromList(e, n, a, this.getAvailableWeapons(e), i, r, s, false);
    }
    /**
     * Retail TechnoClass::SelectWeapon 0x6F3330 followed by the fire gate: the
     * chooser names ONE weapon, and only that weapon is tested. There is no
     * fallback to the other slot: a chosen weapon that fails its legality
     * test leaves no weapon at all (retail's GetFireError refuses the shot).
     */
    selectWeaponFromList(e: any, t: any, i: any, r: any[], s: any, a: boolean, n: boolean, o: boolean): any {
        if ((!t?.isInfantry() && !t?.isVehicle()) ||
            !t.disguiseTrait ||
            this.canAttackThroughDisguise(e, t, t.disguiseTrait, s, a, n, o)) {
            if (!(n &&
                t?.isAircraft() &&
                t.missileSpawnTrait &&
                t.zone !== ZoneType.Air)) {
                return this.legalChosenWeapon(e, t, i, r, s, a, n);
            }
        }
        return undefined;
    }
    /** The chooser's weapon if it passes canTarget and the armor test, else none. */
    private legalChosenWeapon(e: any, t: any, i: any, r: any[], s: any, a: boolean, n: boolean): any {
        // Retail TechnoClass::GetFireError 0x6FC0B0 (gamemd.exe.c:631758): a
        // berserk shooter (TechnoClass+0x298) at a techno whose type has
        // BerserkFriendly (TechnoTypeClass+0x690) gets error 5, whoever owns
        // the target. EvaluateTarget 0x6F7CA0 (gamemd.exe.c:628897) drops such
        // a candidate, so the berserk hunt (findGreatestThreat) passes it over,
        // and the attack pass's re-ask ends an attack already under way.
        if (t?.isTechno() && t.rules.berserkFriendly && e.berserkTrait?.isActive()) {
            return undefined;
        }
        const c = this.chosenWeapon(e, t, i, s, r);
        const l = t?.isTechno() ? t.rules.armor : undefined;
        return c &&
            c.targeting.canTarget(t, i, s, a, n) &&
            (l === undefined || this.checkArmor(c.warhead.rules, l, n))
            ? c
            : undefined;
    }
    /**
     * The weapon of the slot retail's chooser names, with no legality test.
     * Two entries in `r` are the ordinary [Primary, Secondary] pair of
     * getAvailableWeapons, and retailWeaponSlot picks the slot. One entry is
     * an override's only weapon (deploy fire, garrison, overpowered building,
     * a TurretCount special weapon) or a type with one usable slot, which is
     * what branch C answers too. No entry gives no weapon.
     */
    chosenWeapon(e: any, t: any, i: any, s: any, r: any[] = this.getAvailableWeapons(e)): any {
        return r.length > 1 ? r[this.retailWeaponSlot(e, t, i, s)] : r[0];
    }
    /**
     * Retail TechnoClass::SelectWeapon 0x6F3330 (gamemd.exe.c:625701-625827,
     * asm 1304506-1305020): the slot of the ordinary pair, 0 Primary or 1
     * Secondary, that `e` fires at `t` (an object, or undefined for a bare cell
     * `i`). The letters are the branches of kflow/specs/weapon-selection.md.
     *
     * Resolved before this, in getAvailableWeapons' one-weapon lists:
     * A (TurretCount>0, not a gattling: the current special weapon, which
     * ArmedTrait.selectSpecialWeapon arms as the only Primary), B (a
     * CanOccupyFire building: the garrison list), J (an IsOverpowered building:
     * OverpoweredTrait.getWeapon), and the deploy-fire overrides
     * InfantryClass 0x5218E0 and UnitClass 0x746CD0. D (an open-topped
     * passenger's OpenTransportWeapon) is OpenToppedTrait.gunnerWeaponOf.
     *
     * Not modelled, no stock type reaches them: I (an AreaFire Secondary while
     * the mission is Unload, c:625761) and L (an IsKamikaze aircraft, c:625772).
     */
    retailWeaponSlot(e: any, t: any, i: any, s: any): 0 | 1 {
        const primary = e.primaryWeapon;
        const secondary = e.secondaryWeapon;
        // C (c:625720-725): no Secondary, no Primary, a NeverUse Secondary, no target.
        if (!secondary || !primary || secondary.rules.neverUse || (!t && !i)) {
            return 0;
        }
        const techno = t?.isTechno() ? t : undefined;
        // E (c:625729, 625816-826): the gattling stage's pair - ArmedTrait.
        // selectGattlingStage arms Weapon(2n) as the Primary and Weapon(2n+1)
        // as the Secondary - and nothing after it is asked. The AA test reads
        // the type's literal Weapon(1) (v4, c:625817: GetWeapon(1), no stage
        // shift), the elite table for an elite unit, not the stage's Secondary.
        if (e.rules.isGattling) {
            if (!techno || !isInAir(techno)) {
                return 0;
            }
            const weapon1 = (e.veteranLevel === VeteranLevel.Elite && e.rules.getEliteWeaponAtIndex(1)) ||
                e.rules.getWeaponAtIndex(1);
            return weapon1 && s.rules.getProjectile(s.rules.getWeapon(weapon1).projectile).isAntiAir ? 1 : 0;
        }
        // F (c:625731-743): an Airstrike Secondary designates a building whose
        // type has CanC4 (BuildingTypeClass+0x1577, gamemd.exe.asm:164732),
        // unless it is both ResourceGatherer and ResourceDestination (a
        // deployed Slave Miner); anything else gets the Primary, and nothing
        // after F is asked. Retail has no friendliness test here; ours keeps
        // `!areFriendly` until row 5.5az settles who may designate whom.
        if (secondary.warhead.rules.airstrike) {
            return techno?.isBuilding() &&
                techno.rules.canC4 &&
                !s.areFriendly(techno, e) &&
                !(techno.rules.resourceGatherer && techno.rules.resourceDestination)
                ? 1
                : 0;
        }
        // G (c:625747-752): an IsLocomotor Primary leaves a building to the Secondary.
        if (primary.warhead.rules.isLocomotor && techno?.isBuilding()) {
            return 1;
        }
        // H (c:625753-760): a DrainWeapon Secondary at a hostile Drainable
        // techno while DrainTarget (TechnoClass+0x1CC) is empty.
        if (secondary.rules.drainWeapon &&
            techno?.rules.drainable &&
            !e.drainTrait?.isActive() &&
            !s.areFriendly(techno, e)) {
            return 1;
        }
        // K (c:625765-771): an ElectricAssault Secondary at an Overpowerable building.
        // Own or allied building (IsAlliedWithObjectSimpleHouse, c:625765-771).
        if (techno?.isBuilding() &&
            techno.overpoweredTrait &&
            s.areFriendly(techno, e) &&
            secondary.warhead.rules.electricAssault) {
            return 1;
        }
        // M (c:625774-781): LandTargeting=2 at a cell - a wall or a bridge is
        // an overlay on the cell here - that is not Water (ours LandType.Water,
        // retail 2), or that carries a bridge (CellClass flag 0x100) when the
        // shooter is Naval (TechnoTypeClass+0xCCE).
        if (!techno &&
            (!t || t.isOverlay()) &&
            e.rules.landTargeting === LandTargeting.LandSecondary &&
            (i?.landType !== LandType.Water || (i.onBridgeLandType !== undefined && e.rules.naval))) {
            return 1;
        }
        if (!techno) {
            return 0;
        }
        // N (c:625782-790): exact comparisons with 0.0. A Secondary that does
        // 0% to the armor ends the choice on the Primary.
        const armor = techno.rules.armor;
        if (secondary.warhead.rules.verses.get(armor) === 0) {
            return 0;
        }
        if (primary.warhead.rules.verses.get(armor) === 0) {
            return 1;
        }
        // O (c:625791-800): a techno on Water or Beach, off a bridge, not in
        // the air - SelectNavalTargeting 0x6F3820, its -1 read as the Primary.
        if (isOnNavalCell(techno)) {
            return selectNavalTargeting(e, techno) === 1 ? 1 : 0;
        }
        const inAir = isInAir(techno);
        // P (c:625802-806): LandTargeting=2 at a techno that is not in the air.
        if (!inAir && e.rules.landTargeting === LandTargeting.LandSecondary) {
            return 1;
        }
        // Q (c:625807-811): an AA Secondary at a techno in the air.
        if (inAir && secondary.projectileRules.isAntiAir) {
            return 1;
        }
        // R (c:625814).
        return 0;
    }
    getAvailableWeapons(e: any): any[] {
        let r;
        let s;
        // Vehicles take this branch only while deployed (UnitClass::SelectWeapon 0x746CD0).
        if ((e.isInfantry() || (e.isVehicle() && e.deployerTrait?.isDeployed())) &&
            e.rules.deployFire &&
            e.armedTrait) {
            s = e.armedTrait.getDeployFireWeapon();
            r = [
                e.deployerTrait?.isDeployed()
                    ? s.rules.areaFire
                        ? undefined
                        : s
                    : s === e.secondaryWeapon
                        ? e.primaryWeapon
                        : e.secondaryWeapon,
            ];
        }
        else if (e.isBuilding() && e.garrisonTrait) {
            r = e.garrisonTrait.canOccupyFire()
                ? [
                    e.owner.country.side === SideType.GDI
                        ? e.primaryWeapon
                        : (e.secondaryWeapon ?? e.primaryWeapon),
                ]
                : [];
        }
        else if (e.isBuilding() && e.overpoweredTrait) {
            r = [e.overpoweredTrait.getWeapon()];
        }
        else {
            // Branch C (c:625720-725): with no Weapon(0) the chooser answers
            // slot 0, which holds nothing, so a Secondary alone never fires.
            r = e.primaryWeapon ? [e.primaryWeapon, e.secondaryWeapon] : [];
        }
        return r.filter((e) => e && !e.rules.neverUse);
    }
    /**
     * `n` is set on the auto-scan only (the two `selectWeaponFromList(..., true)` calls), the one
     * caller that stands for retail's EvaluateTarget.
     */
    canAttackThroughDisguise(e: any, t: any, i: any, r: any, s: boolean, a: boolean, n: boolean): boolean {
        if (!s &&
            i.hasTerrainDisguise() &&
            !r.areFriendly(e, t) &&
            !e.owner.sharedDetectDisguiseTrait?.has(t)) {
            // An order or a cursor (`n` false) is refused as before (SPEC-DIS-8). On the scan the
            // fake-blink roll decides, and an accepted roll returns here, past the second arm
            // below: that arm refuses any idle target with a disguise trait on the scan, and
            // retail's EvaluateTarget has no further disguise test for a Mirage once the roll
            // passes (asm:1312650-1312656 jumps on to loc_6F8551). A scanner whose type has
            // DetectDisguise (+0xD31) skips the whole block, timer and roll, and accepts
            // (asm:1312623-1312628).
            return n && (!!e.rules.detectDisguise || this.detectsFakeBlink(e, i, r));
        }
        if (a) {
            if (n &&
                t.moveTrait.isIdle() &&
                !e.rules.detectDisguise &&
                !e.owner.sharedDetectDisguiseTrait?.has(t) &&
                !r.areFriendly(t, e)) {
                return false;
            }
            const o = i.getDisguise();
            if (o?.owner &&
                !e.rules.detectDisguise &&
                !e.owner.sharedDetectDisguiseTrait?.has(t) &&
                (o.owner === e.owner ||
                    r.alliances.areAllied(e.owner, o.owner))) {
                return false;
            }
        }
        return true;
    }
    /**
     * Retail TechnoClass::EvaluateTarget (gamemd.exe.asm:1312616-1312656): a target disguised to
     * the scanner, with no DisguiseBlinkTimer running, is refused. While the timer runs, a
     * human-controlled scanner house (HouseClass::IsHumanControlled 0x50B730) is refused with no
     * roll; any other house draws Random::Range(0,99) on the scenario RNG and accepts the target
     * when the roll is at most DisabledDisguiseDetectionPercent[house+0x184]. SPEC-DIS-7.
     * Human-controlled mirrors house flag +0x1EC (`isHumanControlled`, Team.ts): a neutral house
     * is not human, so it rolls.
     */
    private detectsFakeBlink(attacker: any, disguiseTrait: any, game: any): boolean {
        if (!disguiseTrait.isFakeBlinking(game.currentTick)) {
            return false;
        }
        if (isHumanControlled(attacker.owner, game.isCampaign)) {
            return false;
        }
        const roll = game.generateRandomInt(0, 99);
        // ceiling: retail indexes the list with no bound check; an index past the parsed list
        // (no stock house has one) refuses here instead of reading past the vector.
        const percent = game.rules.general.disabledDisguiseDetectionPercent[attacker.owner.difficultyIndex];
        return percent !== undefined && roll <= percent;
    }
    checkArmor(e: any, t: ArmorType, i: boolean): boolean {
        const r = e.ivanBomb || e.bombDisarm || e.nukeMaker
            ? 1
            : e.verses.get(t);
        if (r === undefined) {
            console.warn(`Unhandled ArmorType ${ArmorType[t]} in warhead ${e.name} verses`);
            return false;
        }
        return !(100 * r <= (i ? 1 : 0));
    }
    createAttackTask(e: any, t: any, i: any, r: any, s: any): AttackTask {
        return new AttackTask(e, e.createTarget(t, i), r, s);
    }
    [NotifyTick.onTick](a: any, n: any): void {
        if (!this.isDisabled()) {
            if (this.crushOverrideTarget) {
                this.overrideCrushMove(a, n);
            }
            if (this.opportunityFireTask &&
                (!a.unitOrderTrait.hasTasks() ||
                    (a.isUnit() &&
                        !a.unitOrderTrait.getTasks()[0]
                            .preventOpportunityFire) ||
                    // An attack or a hunt (whose attack child shares this
                    // trait's attackState and currentTarget) first in the
                    // queue: drop the answer without running it. Cancel is a
                    // no-op on a task that never started, so the cancel branch
                    // would start it and its onStart/onEnd would overwrite the
                    // state the order's own attack fires from.
                    (a.unitOrderTrait.getTasks()[0] instanceof AttackTask ||
                        a.unitOrderTrait.getTasks()[0] instanceof HuntTask
                        ? (this.opportunityFireTask = undefined)
                        : this.opportunityFireTask.cancel()),
                    this.opportunityFireTask)) {
                const h = [this.opportunityFireTask];
                this.taskRunner.tick(h, a);
                if (!h.length) {
                    this.opportunityFireTask = undefined;
                }
            }
            if (!this.opportunityFireTask && this.retaliateTarget) {
                const o = this.retaliateTarget;
                this.retaliateTarget = undefined;
                if (n.isValidTarget(o)) {
                    const weapon = this.selectWeaponVersus(a, o, n, false);
                    const busy = a.unitOrderTrait.hasTasks();
                    if (weapon && busy && this.isAnsweringOverride(a, o)) {
                        // The attacker is already being answered by an earlier override.
                    }
                    else if (weapon && busy && this.canOverrideOrder(a)) {
                        this.overrideOrderWithAttack(a, o, weapon, n);
                    }
                    else if (weapon) {
                        // A unit that is busy shoots back without dropping what it
                        // was doing: the retaliation runs as opportunity fire, so
                        // a harvester's GatherOreTask survives the exchange.
                        const task = this.createAttackTask(n, o, o.tile, weapon, {
                            holdGround: busy || a.rules.movementZone === MovementZone.Fly,
                            disallowTurning: busy,
                        });
                        if (busy) {
                            this.opportunityFireTask = task;
                        }
                        else {
                            a.unitOrderTrait.addTask(task);
                        }
                    }
                }
            }
            if (!this.opportunityFireTask && this.shouldPassiveAcquire(a)) {
                if (this.passiveScanCooldownTicks > 0) {
                    this.passiveScanCooldownTicks--;
                }
                else {
                    this.passiveScanCooldownTicks = a.guardMode
                        ? n.rules.general.guardAreaTargetingDelay
                        : n.rules.general.normalTargetingDelay;
                    let e = this.selectDefaultWeapon(a);
                    const h = a.unitOrderTrait.hasTasks();
                    let t = undefined;
                    let i;
                    let r;
                    if (!h && a.guardMode && e && a.owner.isCombatant()) {
                        t = a.armedTrait?.computeGuardScanRange();
                        i = a.guardArea?.tile;
                        r = 50;
                    }
                    let s = false;
                    if (e) {
                        const o = this.scanForTarget(a, e, n, t, i);
                        if (o.target) {
                            const { target: l, weapon: c } = o;
                            const task = this.createAttackTask(n, l, l.tile, c, {
                                // A draining disc keeps its laser but stays over its building.
                                holdGround: h || !a.guardMode || !!a.drainTrait?.isActive(),
                                disallowTurning: h,
                                leashTiles: r,
                                passive: true,
                            });
                            if (h) {
                                this.opportunityFireTask = task;
                            }
                            else {
                                a.unitOrderTrait.addTask(task);
                            }
                            s = true;
                            if (!h && a.guardMode && !a.guardArea) {
                                a.guardArea = {
                                    tile: a.tile,
                                    onBridge: !!a.isUnit() && a.onBridge,
                                };
                            }
                            if (s && !h) {
                                a.unitOrderTrait[NotifyTick.onTick](a, n);
                            }
                        }
                    }
                    if (!s && !h && a.secondaryWeapon?.warhead.rules.electricAssault) {
                        e = a.secondaryWeapon;
                        const c = this.scanForTarget(a, e, n, undefined, undefined, true);
                        if (c.target) {
                            const { target: l, weapon: c2 } = c;
                            const task = this.createAttackTask(n, l, l.tile, c2, {
                                passive: true,
                            });
                            a.unitOrderTrait.addTask(task);
                            s = true;
                        }
                    }
                    if (!s && !h && a.guardArea && a.isUnit() && a.moveTrait && !a.moveTrait.isDisabled() && a.guardArea.tile !== a.tile) {
                        a.unitOrderTrait.addTasks(new MoveTask(n, a.guardArea.tile, a.guardArea.onBridge), new CallbackTask(() => {
                            if (![
                                MoveResult.Success,
                                MoveResult.CloseEnough,
                            ].includes(a.moveTrait.lastMoveResult)) {
                                a.resetGuardModeToIdle();
                            }
                            a.guardArea = undefined;
                        }));
                    }
                }
            }
        }
    }
    [NotifyDamage.onDamage](e: any, t: any, i: number, r: any): void {
        if (!this.isDisabled() && !this.retaliateTarget && !this.opportunityFireTask && r && r.obj && r.weapon) {
            if (this.shouldRetaliate(e, t, i, r.obj, r.weapon.warhead)) {
                this.retaliateTarget = r.obj;
            }
        }
    }
    /**
     * True while a hit's answer is pending: onDamage runs inside
     * HealthTrait.inflictDamage, so right after the hit this says whether
     * the unit took the CanRetaliate @0x7087C0 branch of TechnoClass::
     * ReceiveDamage @0x701900 for it. Warhead reads it for the scatter step
     * (scattersFromDamage, SPEC-CRUSH-41). A live opportunityFireTask counts
     * too: the trait runs it itself while the order queue is empty (onTick),
     * onDamage then records no answer, and retail's unit has a Target
     * (+0x2B4) at that point, so it stays.
     */
    isAnsweringHit(): boolean {
        return !!this.retaliateTarget || !!this.opportunityFireTask || !!this.crushOverrideTarget;
    }
    /**
     * Retail UnitClass::ReceiveDamage 0x737C90 for a hit on a unit whose live
     * order is an auto-crush move, when the crush verdict (autoCrushVerdict)
     * fails for this attacker - it is beyond `Crush`, or it is not the one
     * being driven at and cannot be crushed. TechnoClass::ReceiveDamage
     * 0x701900 has already run: when ValidateAttackTarget 0x7087C0 passes
     * (shouldRetaliate, out/TechnoClass_ReceiveDamage_0x701900.c:568), its
     * Override_Mission(Attack, attacker) (:631) makes the attacker the target
     * and saves the Move mission, and no QueueMission(Move) follows to replace
     * it. The unit stops for a full attack and drives on afterwards.
     * AutoCrushTrait calls this after this trait's own onDamage, which recorded
     * no answer while an opportunity fire task was live, or a retaliateTarget
     * that this override replaces.
     */
    answerRefusedCrushHit(unit: any, game: any, amount: number, source: any): void {
        if (this.isDisabled() || !source?.obj || !source.weapon) {
            return;
        }
        if (this.shouldRetaliate(unit, game, amount, source.obj, source.weapon.warhead)) {
            this.crushOverrideTarget = source.obj;
            this.crushOverrideMove = liveOrder(unit);
            this.retaliateTarget = undefined;
        }
    }
    /**
     * The tick half of answerRefusedCrushHit: while the attacker is still a
     * valid target the unit has a weapon against, and the live order is still
     * the auto-crush move the hit found, the move is suspended for an attack
     * on the attacker (overrideOrderWithAttack). Its duplicate keeps the
     * AUTO_CRUSH_TARGET mark (MoveTargetTask.duplicate), so the crush move
     * runs again once the attack is over. The opportunity fire answering the
     * crush target ends first: retail's override replaces the Target, so the
     * shots at the old target stop on this frame.
     *
     * A crush move that has not started yet (it waits behind a task that is
     * still cancelling) keeps the attacker for the next tick: retail's
     * Override_Mission(Attack) replaces a queued Move mission as well, so the
     * hit is answered once the move is the running order. When the override
     * cannot run - the move cannot be cancelled, or the live order is no longer
     * the crush move the hit found - the hit gets the answer onDamage would
     * have given it (retaliateTarget). With no weapon against the attacker
     * nothing can answer it, and it is dropped, as the retaliate path drops it.
     * ceiling: retail's UnitClass::ReadyToNextMission 0x744270 may hold the
     * mission switch while the unit moves with a target; what it decides
     * depends on 0x4D5690, which is not traced (task 5.4zf F3). Here the
     * override takes effect once the move finishes its cell step, as a
     * standing unit's would.
     */
    private overrideCrushMove(unit: any, game: any): void {
        const attacker = this.crushOverrideTarget;
        const found = this.crushOverrideMove;
        this.crushOverrideTarget = undefined;
        this.crushOverrideMove = undefined;
        if (!game.isValidTarget(attacker)) {
            return;
        }
        const weapon = this.selectWeaponVersus(unit, attacker, game, false);
        if (!weapon) {
            return;
        }
        const orders = unit.unitOrderTrait;
        const move = liveOrder(unit);
        if (autoCrushTargetOf(unit) === undefined || move !== found) {
            this.retaliateTarget ??= attacker;
            return;
        }
        if (!move.isRunning() || move !== orders.getCurrentTask()) {
            this.crushOverrideTarget = attacker;
            this.crushOverrideMove = found;
            return;
        }
        if (!move.cancellable) {
            this.retaliateTarget ??= attacker;
            return;
        }
        // ceiling: the passive scan below runs in this same tick with the
        // cancelling crush move first, and an OpportunityFire=yes crusher may
        // start a new opportunity fire task there; it fires for the few ticks
        // the move needs to finish its cell step and is dropped unstarted once
        // the override attack is first. Skipping the passive scan on the tick
        // of an override would close it.
        this.endOpportunityFire(unit);
        this.overrideOrderWithAttack(unit, attacker, weapon, game);
    }
    /**
     * End the opportunity fire task as if it had finished: a started task gets
     * its onEnd, which puts attackState back to Idle and clears the target, so
     * neither outlives the answer.
     */
    private endOpportunityFire(unit: any): void {
        const task = this.opportunityFireTask;
        this.opportunityFireTask = undefined;
        if (task && (task.status === TaskStatus.Running || task.status === TaskStatus.Cancelling)) {
            task.onEnd(unit);
            task.status = TaskStatus.Cancelled;
        }
    }
    [NotifyTeleport.onBeforeTeleport](e: any, t: any, i: any, r: boolean): void {
        if (!r) {
            this.attackState = AttackState.Idle;
            this.setCurrentTarget(e, undefined, t);
            this.retaliateTarget = undefined;
            this.crushOverrideTarget = undefined;
            this.crushOverrideMove = undefined;
            this.opportunityFireTask = undefined;
        }
    }
    shouldPassiveAcquire(e: any): boolean {
        if ((!e.owner.isCombatant() && e.rules.needsEngineer) ||
            !e.rules.canPassiveAquire ||
            !e.primaryWeapon ||
            (e.ammoTrait && !e.ammoTrait.ammo && e.rules.manualReload)) {
            return false;
        }
        if (e.mindControllerTrait?.isAtCapacity()) {
            return false;
        }
        const t = e.rules.opportunityFire ||
            e.openToppedTrait?.hasArmedPassengers() ||
            (e.rules.balloonHover &&
                e.unitOrderTrait.getCurrentTask()?.isAttackMove);
        if (e.isUnit() && t) {
            if (e.unitOrderTrait.hasTasks() &&
                e.unitOrderTrait.getTasks()[0].preventOpportunityFire) {
                return false;
            }
        }
        else if (e.unitOrderTrait.hasTasks()) {
            return false;
        }
        return true;
    }
    /**
     * Whether a hit from `r` gets an answer: retail TechnoClass::ReceiveDamage
     * 0x701900's ValidateAttackTarget 0x7087C0 and the distance gate after it.
     * The current mission's `Retaliate=` (missionAllowsRetaliate) is one term of
     * ValidateAttackTarget's conjunction for every house (gamemd.exe.asm:
     * 1338133-1338137): a unit on a harvest, a hunt, an enter, an unload or a
     * capture does not answer at all.
     */
    shouldRetaliate(e: any, t: any, i: number, r: any, s: any): boolean {
        if (i < 1 ||
            t.areFriendly(e, r) ||
            !e.rules.canRetaliate ||
            !e.primaryWeapon ||
            (e.ammoTrait && !e.ammoTrait.ammo && e.rules.manualReload) ||
            s.rules.temporal ||
            r.rules.missileSpawn ||
            !t.isValidTarget(r) ||
            !missionAllowsRetaliate(e, t.rules) ||
            ((r.isInfantry() || r.isVehicle()) &&
                r.disguiseTrait &&
                !e.rules.detectDisguise) ||
            e.mindControllerTrait?.isAtCapacity()) {
            return false;
        }
        const a = this.selectWeaponVersus(e, r, t, false);
        if (!a) {
            return false;
        }
        if (!this.canReachAttacker(e, r, a, t)) {
            return false;
        }
        return this.canDropCurrentTarget(e, r, t);
    }
    /**
     * Retail TechnoClass::ReceiveDamage @0x701900, the branch taken once
     * CanRetaliate @0x7087C0 has passed: an attacker already inside weapon range
     * (IsCloseEnough @0x6F77B0) is always answered, and beyond that range only a
     * house that IsControlledByHuman @0x50B730 gives up — and only past
     * `Sight + 0.5` cells. An AI house has no distance limit at all, which is why
     * sniping a computer unit from across the map makes it turn and come for you.
     */
    private canReachAttacker(e: any, attacker: any, weapon: any, world: any): boolean {
        if (e.owner.isAi) {
            return true;
        }
        if (this.tileDistanceTo(e, attacker) <= e.sight + 0.5) {
            return true;
        }
        return this.rangeHelper.isInWeaponRange(e, attacker, weapon, world.rules);
    }
    /**
     * Retail TechnoClass::ReceiveDamage @0x701900 answers a hit that passed
     * CanRetaliate @0x7087C0 (and, for a human house, the distance gate above)
     * with `Override_Mission(Attack, attacker, 0)` (vtable +0x1F4;
     * gamemd.exe.c:636004). FootClass::Override_Mission @0x4D8F40 saves the
     * NavCom and TechnoClass's @0x7013A0 the TarCom, so the running order is
     * suspended, the attack runs as a full one (approach included), and the
     * restore @0x4D8F80 / @0x7013E0 puts the order back afterwards.
     *
     * There is one saved order, not a stack: both Override_Mission halves
     * overwrite it with no guard (gamemd.exe.c:180616 `+362 = +361`, :635091
     * `+174 = +173`). A second attacker overriding a running answer saves
     * Attack(first attacker), and the order before it is lost.
     *
     * Only an AI house reaches this with an order running: for a human house
     * CanRetaliate demands Guard / Area_Guard / Patrol (or a building) unless
     * [CombatDamage] PlayerReturnFire=yes, and retail ships `no` — a human
     * unit on an order keeps it, and the engine's opportunity fire stands in
     * for the passive scan retail runs on a Move (SPEC-TGT-11).
     *
     * ceiling: the order is suspended only when its task can be restarted
     * (UnitOrderTrait.canResume: move, attack-move, attack). A harvest, an
     * enter or a deploy keeps the opportunity-fire answer, and so does an
     * aircraft; retail overrides those missions too and restores them. The
     * saved order lives in the task queue, so "one saved order" holds only
     * for orders this trait suspended; a task queued behind the order by
     * someone else (a queued order) still runs afterwards.
     */
    canOverrideOrder(unit: any): boolean {
        if (!unit.owner.isAi ||
            !unit.isUnit() ||
            unit.rules.movementZone === MovementZone.Fly ||
            !unit.moveTrait ||
            unit.moveTrait.isDisabled() ||
            // A berserk unit's HuntTask is its only order (BerserkTrait drops
            // any other): an override would cancel the hunt, the berserk trait
            // would restart it and the attack would begin again from the
            // approach, so steady fire would keep it from ever shooting. The
            // answer is made as opportunity fire instead, and the tick drops
            // it unstarted because a HuntTask is first in the queue.
            // Retail CanRetaliate 0x7087C0 (gamemd.exe.c:639856-639968) never
            // reads Berzerk (this+664); its gate is the current mission's
            // mission-control Retaliate flag (:639884, asm:1338133-1338137),
            // and stock [Hunt] states Retaliate=no, so retail does not answer
            // a hit while the unit hunts. shouldRetaliate reads the same flag
            // (missionAllowsRetaliate), so with the HuntTask first this test
            // is not reached; it holds for the ticks before the hunt is first
            // (a cancelling task still ahead of it).
            unit.berserkTrait?.isActive() ||
            // The live order is an auto-crush move: AutoCrushTrait decides on
            // every hit (autoCrushVerdict). A hit it accepts re-queues the
            // move, and one it refuses overrides the move through
            // answerRefusedCrushHit. A hit that reaches this path while the
            // move runs is answered as opportunity fire beside it.
            autoCrushTargetOf(unit) !== undefined) {
            return false;
        }
        const orders = unit.unitOrderTrait;
        const current = orders.getCurrentTask();
        return !!current && current.isRunning() && current.cancellable && orders.canResume(current);
    }
    /**
     * Suspend the running order and attack `attacker` first: the same
     * duplicate-cancel-requeue the ramp scatter uses (ExitFactoryTask,
     * MoveTask.scatterAhead), so a move finishes its step before the attack
     * starts and the order restarts once the attack is over.
     *
     * When the running task is itself an override attack, its duplicate
     * becomes the saved order and the order saved behind it is dropped, as
     * retail overwrites its single saved mission: the queue stays
     * [attack, resumed order] however many attackers take turns.
     */
    private overrideOrderWithAttack(unit: any, attacker: any, weapon: any, game: any): void {
        const orders = unit.unitOrderTrait;
        const current = orders.getCurrentTask();
        if (current === this.overrideAttackTask &&
            this.overrideResumedTask?.status === TaskStatus.NotStarted &&
            orders.getTasks().includes(this.overrideResumedTask)) {
            orders.removeTask(this.overrideResumedTask);
        }
        const resumed = current.duplicate();
        const attack = this.createAttackTask(game, attacker, attacker.tile, weapon, {
            holdGround: false,
            disallowTurning: false,
        });
        current.cancel();
        orders.addTaskNext(resumed);
        orders.addTaskNext(attack);
        this.overrideAttackTask = attack;
        this.overrideAttacker = attacker;
        this.overrideResumedTask = resumed;
    }
    /**
     * The unit is already answering `attacker` (its attack holds it, or an
     * override attack waits in the queue): a further hit must not suspend the
     * order again and restart the same attack.
     */
    private isAnsweringOverride(unit: any, attacker: any): boolean {
        if (this.overrideAttackTask && !unit.unitOrderTrait.getTasks().includes(this.overrideAttackTask)) {
            this.overrideAttackTask = undefined;
            this.overrideAttacker = undefined;
            this.overrideResumedTask = undefined;
        }
        return !!unit.owner.isAi &&
            (this.currentTarget?.obj === attacker || this.overrideAttacker === attacker);
    }
    /**
     * Retail TechnoClass::CanRetaliate @0x7087C0. What a unit is busy doing is
     * irrelevant — only the target it already holds counts. A human-controlled
     * house never drops that target (the `Target == 0` gate, guarded by
     * IsControlledByHuman @0x50B730); an AI house drops it when the attacker
     * scores at least as high under ThreatCoefficients @0x70CD10.
     */
    private canDropCurrentTarget(e: any, attacker: any, world: any): boolean {
        const current = this.currentTarget?.obj;
        // A target destroyed this tick is still held until the attack task's
        // next tick clears it, and its traits are disposed. Retail has no such
        // window: AnnounceExpiredPointer already zeroed the Target, so the
        // unit holds none and the hit is answered.
        if (!current || current === attacker || !world.isValidTarget(current)) {
            return true;
        }
        if (!e.owner.isAi) {
            return false;
        }
        return this.threatCoefficients(e, attacker, world) >=
            this.threatCoefficients(e, current, world);
    }
    /**
     * The score CanRetaliate @0x7087C0 compares: ThreatCoefficients @0x70CD10
     * with CoordStruct::Empty, so its no-coordinates branch measures the 3D
     * distance between the two objects' GetCoords - a building's is its
     * foundation centre (BuildingClass::GetCoords @0x447AC0), which is the
     * building's world position here - and cuts it to whole cells.
     * CanRetaliate keeps the raw double: it `fstp`s the current target's score
     * and `fcomp`s the attacker's against it (gamemd.exe.asm:1338314-1338324),
     * with no RoundToInt and none of CanAutoTargetObject's VHPScan tail.
     */
    private threatCoefficients(e: any, target: any, world: any): number {
        const weapon = this.selectWeaponVersus(e, target, world, false);
        if (!weapon) {
            return Number.NEGATIVE_INFINITY;
        }
        return this.computeThreat(target, e, weapon, this.rangeHelper.distance3(e, target), world);
    }
    private tileDistanceTo(e: any, target: any): number {
        return e.isBuilding() || target.isBuilding()
            ? this.rangeHelper.tileDistance(e, target)
            : this.rangeHelper.distance2(e, target) / Coords.LEPTONS_PER_TILE;
    }
    scanForTarget(e: any, t: any, i: any, r?: number, s?: any, a: boolean = false): {
        target?: any;
        weapon?: any;
    } {
        let n: {
            target?: any;
            weapon?: any;
        } = {};
        let o = Number.NEGATIVE_INFINITY;
        const l = this.getAvailableWeapons(e);
        const c = r ??
            (e.rules.guardRange || t.range) +
                1 +
                3 +
                i.rules.elevationModel.bonusCap +
                (t.projectileRules.isAntiAir ? e.rules.airRangeBonus : 0);
        // ceiling: candidates come in QuadTree traversal order, so of two equal
        // int scores the one met first here wins, not retail's. The order is
        // deterministic but not retail's; the upgrade path is to walk the
        // candidates in creation order, as retail's own lists keep them (see
        // findGreatestThreat).
        for (const d of this.scanTechnosAround(e, c, i)) {
            const u = this.selectWeaponFromList(e, d, d.tile, l, i, false, true, true);
            if (u &&
                this.canPassiveAcquire(d, i) &&
                i.isValidTarget(d) &&
                (r
                    ? this.rangeHelper.isInRange(e, d, u.minRange, r, u.rules.cellRangefinding) &&
                        (!s || this.rangeHelper.isInRange2(s, d, 0, r))
                    : this.rangeHelper.isInWeaponRange(e, d, u, i.rules)) &&
                (a || this.losHelper.hasLineOfSight(e, d, u)) &&
                // A target the fire gate will refuse is never acquired: the
                // shooter that acquired it usually may not move (holdGround is
                // set for every passive acquisition outside the 11
                // DefaultToGuardArea sections), so the attack task would end on
                // its first tick and this scan would hand the same pair back
                // every normalTargetingDelay - the silent stand-off, for ever.
                !isCrossDeckShot(this.tileOccupation, {
                    tile: e.tile,
                    onBridge: !!e.onBridge,
                    airborne: e.zone === ZoneType.Air,
                }, { tile: d.tile, onBridge: !!d.onBridge })) {
                // An int score, the first of equal ones kept: see autoTargetScore.
                const h = this.autoTargetScore(d, e, u, this.rangeHelper.distance3(e, d), i);
                if (h > o) {
                    n = { target: d, weapon: u } as any;
                    o = h;
                }
            }
        }
        if (n.target && e.rules.distributedFire) {
            this.updateDistributedFireHistory(n as any);
        }
        return n;
    }
    /**
     * The Hunt mission's victim choice: retail TechnoClass::GreatestThreat
     * @0x6F8DF0 called with flags 0 from TargetAndEstimateDamage @0x709820
     * (FootClass hunt body @0x4D5350, reached from Mission_Hunt, e.g.
     * InfantryClass::Mission_Hunt @0x51F540). There is no range cap and no line
     * of sight: every techno on the map is scored, and the highest score wins,
     * whatever its distance. GreatestThreat skips its own-house/allied filter
     * while `Berzerk` (TechnoClass+0x298) is set, so a berserk techno hunts its
     * own side too; the weapon is then picked as for a forced attack, which is
     * what lets it target a friend at all.
     *
     * Retail walks two lists here, aircraft first, and keeps one best score
     * across both with a strict `>`, so the first of equal scores wins
     * (out/TechnoClass_GreatestThreat_0x6F8DF0.c:100-150, asm loc_6F9B6E):
     *
     * 1. AircraftClass::Array (dword_A8E394), only while the threat flags carry
     *    bit 4 (air). UnitClass::GreatestThreat @0x743190 and
     *    InfantryClass::GreatestThreat @0x51E140 OR in
     *    WeaponTypeClass::AllowedThreats @0x772A90 of weapon slots 0 and 1
     *    while no explicit threat type was asked, and that sets bit 4 for an
     *    AA projectile. Scored with CoordStruct::Empty
     *    (gamemd.exe.asm:1314905-1314917), so in cells.
     * 2. TechnoClass::Array (dword_A8EC7C), only the objects whose LastLayer
     *    (ObjectClass+0x94) is Ground (`cmp [edi+94h], 2`,
     *    gamemd.exe.asm:1315004). The hunt body hands its own Location to
     *    TargetAndEstimateDamage (gamemd.exe.asm:371698-371710) and this loop
     *    passes it on (gamemd.exe.asm:1315028-1315040), so ThreatCoefficients
     *    @0x70CD10 takes its explicit-coordinates branch and the distance stays
     *    in leptons. A landed aircraft is in both lists and keeps the better
     *    of its two scores.
     *
     * ceiling: the candidates are what `canPassiveAcquire` admits;
     * CanAutoTargetObject @0x6F7CA0's own filter was not read in full, nor
     * whether flags 0 admits buildings. The air bit is read from the Unit and
     * Infantry overrides only, as "either weapon slot has an AA projectile";
     * the Unit override's single-weapon branch (FUN_0070dc60), the Infantry
     * override's clear of bit 4 (`& 0xFFFFFF4B` behind vt+0x2AC and warhead
     * +0x149) and the Aircraft and Building overrides were not read. Ground
     * layer is taken as "not airborne"; the Underground layer of a tunnelling
     * unit has no counterpart checked here. Read those before tuning hunt
     * victim choice beyond this.
     */
    findGreatestThreat(e: any, game: any): {
        target?: any;
        weapon?: any;
    } {
        const berserk = !!e.berserkTrait?.isActive();
        const weapons = this.getAvailableWeapons(e);
        let best: {
            target?: any;
            weapon?: any;
        } = {};
        let bestScore = Number.NEGATIVE_INFINITY;
        // ceiling: the candidates come in QuadTree traversal order. Retail
        // walks AircraftClass::Array and TechnoClass::Array, which hold objects
        // in creation order, and the first of equal int scores wins; so a tie
        // here can pick a different victim than retail, deterministically.
        // Upgrade path: iterate the technos in creation order.
        // scanner->Owner->IsAlliedWith(object) (c:629690, 629695, 629719,
        // 629730, 629811): directed, from the scanner's house.
        const candidates = game.map.technosByTile.queryRange(MAP_WIDE).filter((candidate: any) =>
            candidate !== e &&
                (berserk || !game.isAlliedWithObject(e, candidate)) &&
                this.canPassiveAcquire(candidate, game) &&
                game.isValidTarget(candidate));
        const consider = (candidate: any, coordsGiven: boolean) => {
            const weapon = this.selectWeaponFromList(e, candidate, candidate.tile, weapons, game, berserk, true, true);
            if (!weapon) {
                return;
            }
            const score = this.autoTargetScore(candidate, e, weapon, this.rangeHelper.distance3(e, candidate), game, coordsGiven);
            if (score > bestScore) {
                best = { target: candidate, weapon };
                bestScore = score;
            }
        };
        const threatensAir = (e.isVehicle() || e.isInfantry()) &&
            [e.primaryWeapon, e.secondaryWeapon].some((w: any) => !!w?.projectileRules?.isAntiAir);
        if (threatensAir) {
            for (const candidate of candidates) {
                if (candidate.isAircraft()) {
                    consider(candidate, false);
                }
            }
        }
        for (const candidate of candidates) {
            if (candidate.zone !== ZoneType.Air) {
                consider(candidate, true);
            }
        }
        if (best.target && e.rules.distributedFire) {
            this.updateDistributedFireHistory(best as any);
        }
        return best;
    }
    scanTechnosAround(e: any, t: number, i: any): any[] {
        const r = e.getFoundation();
        const s = new Vector2(e.tile.rx, e.tile.ry);
        const a = new Vector2(e.tile.rx + r.width - 1, e.tile.ry + r.height - 1);
        s.addScalar(-t);
        a.addScalar(t);
        const box = new Box2(s, a);
        return i.map.technosByTile.queryRange(box);
    }
    getThreatValue(e: any, t: any): number {
        return technoThreatValue(e, t);
    }
    canPassiveAcquire(e: any, t: any): boolean {
        // Every garrisonable civilian is Insignificant=yes with no ThreatPosed,
        // so occupants have to override the flag as well as the value —
        // otherwise a manned building is invisible to every passive scan.
        const threat = this.getThreatValue(e, t);
        return (!e.owner.isNeutral &&
            !e.rules.civilian &&
            (!e.rules.insignificant || threat > 1) &&
            (threat > 1 ||
                (e.rules.specialThreatValue > 0 && !e.isBuilding()) ||
                e.rules.harvester ||
                e.name === t.rules.general.paradrop.paradropPlane));
    }
    /**
     * Retail TechnoClass::ThreatCoefficients @0x70CD10, read from the asm
     * (gamemd.exe.asm:1345053-1345393; the Ghidra export loses operands). The
     * score of `candidate` for `shooter`, whose `weapon` is the one it selected
     * against the candidate:
     *
     *   100000
     *   + TargetEffectiveness x Verses[candidate's weapon][shooter armor],
     *     negated while the candidate targets the shooter
     *   + TargetSpecialThreat x candidate SpecialThreatValue
     *   + MyEffectiveness x Verses[weapon][candidate armor]
     *   + TargetStrength x candidate health ratio
     *   + TargetDistance x max(0, distance - weapon Range in whole cells)
     *
     * The five weights are the shooter type's own while its house carries the
     * threat-node flag, else the [General] Dumb* set (SPEC-TGT-20).
     *
     * `distanceLeptons` is the shooter-to-candidate distance. Retail rounds it
     * to an int and, when its caller passed no coordinates, cuts it to whole
     * cells; with coordinates (`coordsGiven`, the hunt scan) it stays in
     * leptons while the range is still in cells - retail's own unit mismatch,
     * kept as it is.
     *
     * The distance itself is an int: 0x70CD10 takes the sqrt and converts it
     * with Math::RoundToInt @0x7C5F00, which truncates toward zero (it loads
     * the chop control word before `fistp`, gamemd.exe.asm:1659697-1659726;
     * kflow/wiki/hypothesis-fpu-chop-mode.md). The cut to cells and the
     * Range cut are `cdq / and edx,0FFh / add / sar 8`, also toward zero
     * (gamemd.exe.asm:1345266-1345272, 1345369-1345373).
     *
     * The result is the raw double. The auto-target scans convert it in
     * `autoTargetScore`; CanRetaliate compares it as it is.
     *
     * [General] EnemyHouseThreatBonus (RulesClass+0x1090) is added right after
     * the special-threat term when the shooter house's EnemyHouseIndex
     * (HouseClass+0x5600, Player.enemyHouse) is the candidate's house
     * (gamemd.exe.asm:1345212-1345228; SPEC-TGT-22). The enemy comes from the
     * anger nodes, Player.updateAnger.
     */
    computeThreat(candidate: any, shooter: any, weapon: any, distanceLeptons: number, game: any, coordsGiven: boolean = false): number {
        const coefficients = shooter.owner.hasThreatNode
            ? shooter.rules.threatCoefficients
            : game.rules.general.threat.dumb;
        // Retail scores the candidate with Weapon(SelectWeapon(shooter)) and
        // never asks GetFireError, so the chosen slot's weapon counts even
        // when it could not fire at the shooter. An empty weapon list (a
        // garrison that cannot fire, a deployed AreaFire deploy-fire type)
        // reads as slot 0, the Primary - branch B answers 0 for a garrison.
        const candidateWeapon = candidate.attackTrait?.chosenWeapon(candidate, shooter, shooter.tile, game) ??
            candidate.primaryWeapon;
        // Every multiply and add below is an x87 op under control word 0xE7F,
        // so each one rounds toward zero (X87Chop). The order is the asm's:
        // the terms are summed into one double as they come, and fadd/fmul
        // themselves are commutative.
        let score = 0;
        if (candidateWeapon) {
            // fld TargetEffectiveness / fmul Verses, then fchs (exact).
            score = X87Chop.mul(coefficients.targetEffectiveness,
                candidateWeapon.warhead.rules.verses.get(shooter.rules.armor) ?? 0);
            if (candidate.attackTrait?.currentTarget?.obj === shooter) {
                score = -score;
            }
        }
        score = X87Chop.add(X87Chop.mul(coefficients.targetSpecialThreat, candidate.rules.specialThreatValue), score);
        if (shooter.owner.enemyHouse !== undefined && shooter.owner.enemyHouse === candidate.owner) {
            score = X87Chop.add(score, game.rules.general.threat.enemyHouseThreatBonus);
        }
        score = X87Chop.add(X87Chop.mul(coefficients.myEffectiveness,
            weapon.warhead.rules.verses.get(candidate.rules.armor) ?? 0), score);
        // GetHealthRatio @0x5F5C60 is one division, `fild Health` by
        // `fild Strength` (gamemd.exe.asm:873477-873489).
        const healthRatio = X87Chop.div(candidate.healthTrait.getHitPoints(), candidate.healthTrait.maxHitPoints);
        score = X87Chop.add(X87Chop.mul(healthRatio, coefficients.targetStrength), score);
        let distance = Math.trunc(distanceLeptons);
        if (!coordsGiven) {
            distance = Math.trunc(distance / Coords.LEPTONS_PER_TILE);
        }
        // WeaponRules keeps Range=-2 as Infinity. Retail keeps it as -512
        // leptons (gamemd.exe.asm:1310800-1310801), which the cut to cells
        // makes -2, so such a weapon's term is (distance + 2) x TargetDistance.
        // Every caller hands a weapon, so the GuardRange fallback of a shooter
        // without one (type+0x5B8, cut the same way) has no path here.
        const rangeCells = weapon.rules.range === Number.POSITIVE_INFINITY ? -2 : Math.trunc(weapon.rules.range);
        score = X87Chop.add(X87Chop.mul(Math.max(0, distance - rangeCells), coefficients.targetDistance), score);
        return X87Chop.add(score, 1e5);
    }
    /**
     * The score the auto-target scans compare (passive scan, hunt, open-topped
     * gunners). Retail CanAutoTargetObject @0x6F7CA0 converts the
     * ThreatCoefficients @0x70CD10 double to an int with Math::RoundToInt
     * @0x7C5F00 at 0x6F870B (gamemd.exe.asm:1312817-1312818), which truncates
     * toward zero, and applies VHPScan to that int. Its callers keep the best
     * with a strict `>` (GreatestThreat: `cmp eax, ecx / jle`,
     * gamemd.exe.asm:1314920-1314924 and 1315043-1315047), so the first of
     * equal ints wins.
     *
     * VHPScan=Normal (type+0x394 == 1, gamemd.exe.asm:1312824-1312851): an
     * EstimatedHealth <= 0 halves the int toward zero (`cdq / sub / sar 1`),
     * one at most Strength / 2 (also halved toward zero) doubles it.
     *
     * ceiling: VHPScan=Strong and DistributedFire stay as before: retail
     * applies neither inside 0x6F7CA0's score (DistributedFire works through
     * the two target vectors GreatestThreat clears when type+0x6B0 is set);
     * neither path was read here. Nor is the `Owner+0x249` rule after VHPScan
     * (gamemd.exe.asm:1312854-1312866), which sets the score to 1 for a
     * candidate outside the shooter house's EnemyHouseIndex. The enemy itself
     * now exists (Player.enemyHouse); the house flag +0x249 that switches the
     * rule on and its writers were not read, so the rule stays out until they
     * are (task yr-house-anger-nodes, Known gaps in kflow/specs/targeting.md).
     */
    autoTargetScore(candidate: any, shooter: any, weapon: any, distanceLeptons: number, game: any, coordsGiven: boolean = false): number {
        let score = this.vhpThreatScore(candidate, shooter, weapon, distanceLeptons, game, coordsGiven);
        if (shooter.rules.distributedFire) {
            score -= 1e6 * (this.distributedFireHistory.get(candidate) ?? 0);
        }
        return score;
    }
    /** EvaluateTarget 0x6F7CA0 applies VHPScan before quarry bonuses and ignores DistributedFire. */
    vhpThreatScore(candidate: any, shooter: any, weapon: any, distanceLeptons: number, game: any, coordsGiven: boolean): number {
        let score = Math.trunc(this.computeThreat(candidate, shooter, weapon, distanceLeptons, game, coordsGiven));
        if (shooter.rules.vhpScan !== VhpScan.None) {
            const projected = candidate.healthTrait.getProjectedHitPoints();
            if (shooter.rules.vhpScan === VhpScan.Strong) {
                if (projected <= 0) {
                    score = Number.NEGATIVE_INFINITY;
                }
            }
            else if (shooter.rules.vhpScan === VhpScan.Normal) {
                if (projected <= 0) {
                    score = Math.trunc(score / 2);
                }
                else if (projected <= Math.trunc(candidate.healthTrait.maxHitPoints / 2)) {
                    score *= 2;
                }
            }
        }
        return score;
    }
    updateDistributedFireHistory(e: {
        target: any;
        weapon: any;
    }): void {
        if (this.distributedFireHistory.get(e.target) !== 50) {
            for (const [t, i] of this.distributedFireHistory) {
                const newValue = i - 1;
                if (newValue <= 0) {
                    this.distributedFireHistory.delete(t);
                }
                else {
                    this.distributedFireHistory.set(t, newValue);
                }
            }
            this.distributedFireHistory.set(e.target, 50);
        }
    }
    /**
     * SPEC-NET-HASHCOV-2, in debugGetState key order. Other objects go in as ids. Skipped:
     * lastFiredWeapon (render only); rangeHelper and losHelper (helpers, no state).
     * ceiling: the tasks this trait queues (taskRunner, opportunityFireTask,
     * crushOverrideMove, overrideAttackTask, overrideResumedTask) are not folded: task
     * internals have no getHash yet, and the unit's order queue (UnitOrderTrait) folds
     * the task statuses. Upgrade path: a getHash per task class.
     */
    getHash(): number {
        const out = [
            this.disabled ? 1 : 0,
            this.attackState,
            this.currentTarget?.obj?.id ?? -1,
            this.currentTarget?.tile?.rx ?? -1,
            this.currentTarget?.tile?.ry ?? -1,
            this.passiveScanCooldownTicks,
            this.retaliateTarget?.id ?? -1,
            this.crushOverrideTarget?.id ?? -1,
            this.overrideAttacker?.id ?? -1,
            this.distributedFireHistory.size,
        ];
        for (const [target, ticks] of this.distributedFireHistory) {
            out.push(target.id, ticks);
        }
        return fnv32a(out);
    }
    debugGetState(): {
        disabled: boolean;
        attackState: AttackState;
        currentTargetObj: number;
        currentTargetRx: number;
        currentTargetRy: number;
        passiveScanCooldownTicks: number;
        retaliateTarget: number;
        crushOverrideTarget: number;
        overrideAttacker: number;
        distributedFireHistory: number[][];
    } {
        return {
            disabled: this.disabled,
            attackState: this.attackState,
            currentTargetObj: this.currentTarget?.obj?.id ?? -1,
            currentTargetRx: this.currentTarget?.tile?.rx ?? -1,
            currentTargetRy: this.currentTarget?.tile?.ry ?? -1,
            passiveScanCooldownTicks: this.passiveScanCooldownTicks,
            retaliateTarget: this.retaliateTarget?.id ?? -1,
            crushOverrideTarget: this.crushOverrideTarget?.id ?? -1,
            overrideAttacker: this.overrideAttacker?.id ?? -1,
            distributedFireHistory: [...this.distributedFireHistory].map(([target, ticks]) => [target.id, ticks]),
        };
    }
    dispose(): void {
        this.distributedFireHistory.clear();
    }
}
/** The first task of the queue that is not cancelling: the order the unit is on. */
function liveOrder(unit: any): any {
    return unit.unitOrderTrait.getTasks().find((task: any) => !task.isCancelling());
}

/**
 * Retail TechnoClass::GetThreatValue @0x708B40. A building answers for what
 * is inside it: with garrison occupants it is worth occupants x
 * [General]ThreatPerOccupant, and a manned tank bunker is worth the linked
 * unit's ThreatPosed. Everything else is worth its own ThreatPosed.
 */
export function technoThreatValue(e: any, t: any): number {
    if (e.isBuilding()) {
        const occupants = e.garrisonTrait?.units.length ?? 0;
        if (occupants > 0) {
            return occupants * t.rules.general.threatPerOccupant;
        }
        const bunkered = e.tankBunkerTrait?.getUnit();
        if (bunkered) {
            return bunkered.rules.threatPosed;
        }
    }
    return e.rules.threatPosed;
}
