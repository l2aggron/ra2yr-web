import { Mission } from "@/game/type/Mission";
import { Task } from "@/game/gameobject/task/system/Task";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { WaitMinutesTask } from "@/game/gameobject/task/system/WaitMinutesTask";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { weaponShooter } from "@/game/Weapon";
import { WeaponType } from "@/game/WeaponType";
import { MoveInWeaponRangeTask } from "@/game/gameobject/task/move/MoveInWeaponRangeTask";
import { MoveTargetTask } from "@/game/gameobject/task/move/MoveTargetTask";
import { drivesOntoTarget, isCrushableBy } from "@/game/gameobject/unit/crush";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { TurnTask } from "@/game/gameobject/task/TurnTask";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
import { AttackState, AttackTrait } from "@/game/gameobject/trait/AttackTrait";
import { PrismStage } from "@/game/gameobject/trait/PrismTrait";
import { GameObject } from "@/game/gameobject/GameObject";
import { LosHelper } from "@/game/gameobject/unit/LosHelper";
import { MoveResult } from "@/game/gameobject/trait/MoveTrait";
import { GameSpeed } from "@/game/GameSpeed";
import { Coords } from "@/game/Coords";
import { hasDeck, isCrossDeckShot } from "@/game/map/bridgeLevel";
import { RadialTileFinder } from "@/game/map/tileFinder/RadialTileFinder";
import { MovePositionHelper } from "@/game/gameobject/unit/MovePositionHelper";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { MovementZone } from "@/game/type/MovementZone";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { Vector3 } from "@/game/math/Vector3";
import { Vector2 } from "@/game/math/Vector2";
const MAX_MOVE_ATTEMPTS = 3;
const FACING_TOLERANCE = 11.25;
const FACING_TOLERANCE_PROJECTILE = 4 * FACING_TOLERANCE;
interface AttackOptions {
    force?: boolean;
    passive?: boolean;
    holdGround?: boolean;
    leashTiles?: number;
    disallowTurning?: boolean;
}
interface TargetLinesConfig {
    target?: GameObject;
    pathNodes: Array<{
        tile: any;
        onBridge?: any;
    }>;
    isAttack?: boolean;
}
interface Position {
    tile: any;
    onBridge?: any;
}
export class AttackTask extends Task {
    /** Retail Attack. */
    getMission(): Mission {
        return Mission.Attack;
    }
    public game: any;
    private target: any;
    private weapon: any;
    public options: AttackOptions;
    private moveExecuted: boolean = false;
    private moveAttempts: number = 0;
    // A drive that ended blocked is tried again on the next Attack mission pass.
    private nextDriveTick = 0;
    private drive?: MoveTargetTask;
    private rangeCheckCooldown: number = 0;
    private lastInRangeTargetPosition: Vector3 = new Vector3();
    private lastInRangeSelfPosition: Vector3 = new Vector3();
    private initialIndirectTarget: boolean = false;
    private forceDropTarget: boolean = false;
    private rangeHelper: RangeHelper;
    private losHelper: LosHelper;
    private targetLinesConfig: TargetLinesConfig;
    private needsTargetUpdate?: any;
    private lastValidTargetPosition?: Position;
    private initialTargetOwner?: any;
    private initialSelfPosition?: Position;
    private lastTargetTpCheck?: number;
    private lastSelfTileBeforeMove?: any;
    private lastSelfMoveTargetTile?: any;
    constructor(game: any, target: any, weapon: any, options: AttackOptions = {}) {
        super();
        this.game = game;
        this.target = target;
        this.weapon = weapon;
        this.options = options;
        this.rangeHelper = new RangeHelper(game.map.tileOccupation);
        this.losHelper = new LosHelper(game.map.tiles, game.map.tileOccupation);
        this.targetLinesConfig = { pathNodes: [] };
        this.updateTargetLines(this.target, true);
    }
    duplicate(): AttackTask {
        return new AttackTask(this.game, this.target, this.weapon, this.options);
    }
    getWeapon(): any {
        return this.weapon;
    }
    setWeapon(weapon: any): void {
        this.weapon = weapon;
    }
    setForceAttack(force: boolean): void {
        this.options.force = force;
    }
    requestTargetUpdate(target: any): void {
        if (!this.target.equals(target)) {
            this.needsTargetUpdate = target;
        }
    }
    public onTargetChange(obj: any): void {
        this.endDrive();
        this.nextDriveTick = 0;
        const attackTrait = obj.attackTrait;
        const target = this.target;
        attackTrait.setCurrentTarget(obj, target, this.game);
        this.lastValidTargetPosition = target.obj
            ? { tile: target.tile, onBridge: target.getBridge() }
            : undefined;
        this.initialTargetOwner = target.obj?.isTechno()
            ? target.obj.owner
            : undefined;
        this.initialIndirectTarget =
            !target.obj &&
                this.game.map.tileOccupation
                    .getObjectsOnTile(target.tile)
                    .some((e: any) => (e.isOverlay() && !e.isBridgePlaceholder()) ||
                    e.isTerrain());
        this.updateTargetLines(target, true);
    }
    private updateTargetLines(target: any, isAttack: boolean): void {
        this.targetLinesConfig.target = target.obj;
        this.targetLinesConfig.pathNodes = target.obj
            ? []
            : [{ tile: target.tile, onBridge: target.getBridge() }];
        this.targetLinesConfig.isAttack = isAttack;
    }
    onStart(obj: any): void {
        if (!obj.attackTrait) {
            throw new Error(`Object ${obj.name} has no attack trait`);
        }
        if (weaponShooter(obj).ammo === 0) {
            this.cancel();
            return;
        }
        const tileOccupation = this.game.map.tileOccupation;
        obj.attackTrait.attackState = AttackState.CheckRange;
        this.onTargetChange(obj);
        this.initialSelfPosition = {
            tile: obj.tile,
            onBridge: obj.isUnit() && obj.onBridge
                ? tileOccupation.getBridgeOnTile(obj.tile)
                : undefined,
        };
        if (this.weapon.rules.limboLaunch && obj.isUnit() && !this.target.obj) {
            this.forceDropTarget = true;
            const { reachable, fallback } = this.findReachableMeleePosition(this.target.tile, !!this.target.getBridge(), { width: 1, height: 1 }, obj);
            if (!reachable && fallback) {
                this.lastValidTargetPosition = fallback;
                this.updateTargetLines(this.game.createTarget(fallback.onBridge, fallback.tile), false);
            }
        }
        if (this.weapon.rules.limboLaunch &&
            this.target.obj?.isTechno() &&
            obj.isUnit() &&
            !this.rangeHelper.isInWeaponRange(obj, this.target.obj, this.weapon, this.game.rules)) {
            const { reachable, fallback } = this.findReachableMeleePosition(this.target.obj.tile, this.target.obj.isUnit() && this.target.obj.onBridge, this.target.obj.getFoundation(), obj);
            if (!reachable) {
                if ((obj.unitOrderTrait.waypointPath?.waypoints?.length ?? 0) > 1) {
                    this.cancel();
                }
                else {
                    this.forceDropTarget = true;
                    if (fallback) {
                        this.lastValidTargetPosition = fallback;
                        this.updateTargetLines(this.game.createTarget(fallback.onBridge, fallback.tile), false);
                    }
                }
            }
        }
        if (this.rangeHelper.isInWeaponRange(obj, this.target.obj ?? this.target.tile, this.weapon, this.game.rules) &&
            obj.isUnit() &&
            obj.rules.movementZone === MovementZone.Fly &&
            obj.zone !== ZoneType.Air &&
            (obj.rules.hoverAttack || obj.isAircraft())) {
            this.children.push(new MoveTask(this.game, obj.tile, false).setCancellable(false));
        }
    }
    private findReachableMeleePosition(targetTile: any, onBridge: boolean, foundation: any, obj: any): {
        reachable: any;
        fallback?: Position;
    } {
        const map = this.game.map;
        const tileOccupation = map.tileOccupation;
        const targetBridge = onBridge ? tileOccupation.getBridgeOnTile(targetTile) : undefined;
        const movePositionHelper = new MovePositionHelper(map);
        const isFlying = obj.rules.movementZone === MovementZone.Fly;
        const isPassable = (tile: any, bridge?: any): boolean => isFlying ||
            (map.terrain.getPassableSpeed(tile, obj.rules.speedType, obj.isInfantry(), !!bridge) > 0 &&
                movePositionHelper.isEligibleTile(tile, bridge, targetBridge, targetTile) &&
                !map.terrain.findObstacles({ tile, onBridge: bridge }, obj).length);
        let fallback: Position | undefined;
        const tileFinder = new RadialTileFinder(map.tiles, map.mapBounds, targetTile, foundation, 1, Math.ceil(this.weapon.rules.range), (tile: any) => {
            // A bridged cell is two candidate positions, and RangeHelper measures
            // a bare cell at its ground height: handing it the cell itself put
            // every candidate under the deck, where retail's shooter gate
            // (CheckTargetLOS 0x6F7220) refuses it and a dog was offered no cell
            // at all against a target standing on the bridge. Each passable
            // layer is measured at the height it actually stands at instead.
            const sources: any[] = [];
            if (isPassable(tile, undefined)) {
                fallback = fallback ?? { tile, onBridge: undefined };
                sources.push({
                    rx: tile.rx,
                    ry: tile.ry,
                    z: tile.z + (isFlying ? obj.position.tileElevation : 0),
                    onBridge: false,
                });
            }
            if (tile.onBridgeLandType !== undefined) {
                const bridge = tileOccupation.getBridgeOnTile(tile);
                if (isPassable(tile, bridge)) {
                    fallback = fallback ?? { tile, onBridge: bridge };
                    sources.push({
                        rx: tile.rx,
                        ry: tile.ry,
                        z: tile.z + (hasDeck(bridge) ? bridge.tileElevation : 0),
                        onBridge: hasDeck(bridge),
                    });
                }
            }
            return sources.some((source) => this.rangeHelper.isInWeaponRange(obj, targetTile, this.weapon, this.game.rules, source));
        });
        return { reachable: tileFinder.getNextTile(), fallback };
    }
    onEnd(obj: any): void {
        obj.attackTrait.attackState = AttackState.Idle;
        obj.attackTrait.setCurrentTarget(obj, undefined, this.game);
        // A prism master whose attack ends gets no shot when its countdown
        // runs out, unless a new attack task takes the charge over before
        // zero (see the REARM gate). An attack that ends by itself without a
        // shot drops the count: retail Mission_Attack 0x44ACF0 clears SupportingPrisms when
        // the target is gone (0x44AF86) and on FireError AMMO, ILLEGAL, CANT
        // and RANGE (0x44B0DE). A cancelled one keeps it, as a changed order
        // does not touch it in retail. The towers it recruited keep charging
        // and fire on their own countdowns: UpdatePrism 0x4503F0 never cancels
        // them.
        if (this.holdsDelayedFire(obj)) {
            obj.prismTrait.clearCharge(this);
            if (!this.isCancelling()) {
                obj.prismTrait.resetSupport();
            }
        }
        if (this.weapon.rules.limboLaunch) {
            obj.attackTrait.expirePassiveScanCooldown();
        }
        if (obj.isInfantry() || obj.isVehicle()) {
            obj.isFiring = false;
        }
        if (this.weapon.hasBurstsLeft()) {
            this.weapon.resetBursts();
        }
    }
    cancel(): void {
        super.cancel();
        if (this.isCancelling()) {
            this.endDrive();
        }
    }
    private endDrive(): void {
        // Task.cancel leaves an unstarted task as it is. Do not let it plan a first step.
        if (this.drive?.status === TaskStatus.NotStarted) {
            this.drive.status = TaskStatus.Cancelled;
        }
        this.drive?.cancel();
    }
    forceCancel(obj: any): boolean {
        if (obj.rules.movementZone !== MovementZone.Fly) {
            return false;
        }
        if (!this.cancellable || this.children.some((task) => !task.cancellable)) {
            return false;
        }
        if (this.status === TaskStatus.Running ||
            this.status === TaskStatus.Cancelling) {
            const moveTasks = this.children.filter((task) => task instanceof MoveTask);
            if (moveTasks.some((task) => !(task as MoveTask).forceCancel(obj))) {
                return false;
            }
            this.onEnd(obj);
            if (obj.isInfantry() || obj.isVehicle()) {
                obj.isFiring = false;
            }
        }
        this.status = TaskStatus.Cancelled;
        return true;
    }
    onTick(obj: any): boolean {
        const ended = this.tickAttack(obj);
        if (ended) {
            // TaskRunner does not tick an ended attack again, so nothing would watch its drive.
            this.endDrive();
        }
        return ended;
    }
    private tickAttack(obj: any): boolean {
        const shooter = weaponShooter(obj);
        const attackTrait = obj.attackTrait;
        if ((obj.isInfantry() || obj.isVehicle()) && attackTrait.attackState !== AttackState.Firing) {
            obj.isFiring = false;
        }
        let targetObj = this.target.obj;
        let moveTask = this.children.find((task) => task instanceof MoveInWeaponRangeTask) as MoveInWeaponRangeTask | undefined;
        // A charging Master's FireUp (a prism master or an IsAnimDelayedFire
        // building) is the countdown of its PrismTrait, which fires the shot
        // itself (releaseChargedShot). Unlike the FireUp
        // wait of other weapons it yields to a cancel: the task ends, and the
        // countdown runs out without a shot unless a new attack task takes
        // the charge over.
        const prismCharging = attackTrait.attackState === AttackState.FireUp &&
            obj.prismTrait?.stage === PrismStage.Master;
        if (this.isCancelling() && (attackTrait.attackState !== AttackState.FireUp || prismCharging)) {
            if (!shooter.airSpawnTrait?.isLaunchingMissiles()) {
                moveTask?.cancel();
            }
            return true;
        }
        // FireUp and Firing precede normal weapon selection. A promotion can
        // replace the gun during that wait. Recheck the shot on the same order.
        if (obj.tankBunkerTrait?.isOccupied() &&
            (attackTrait.attackState === AttackState.FireUp || attackTrait.attackState === AttackState.Firing) &&
            this.weapon !== obj.primaryWeapon && this.weapon !== obj.secondaryWeapon) {
            attackTrait.attackState = AttackState.CheckRange;
        }
        let justFiredUp = false;
        if (attackTrait.attackState === AttackState.FireUp) {
            if (prismCharging) {
                return false;
            }
            if (attackTrait.isDisabled()) {
                return true;
            }
            attackTrait.attackState = AttackState.Firing;
            justFiredUp = true;
        }
        if (attackTrait.attackState === AttackState.Firing) {
            if (this.isIndirectTargetGone()) {
                this.cancel();
                return this.onTick(obj);
            }
            if (justFiredUp && !this.canFireAfterFireUp(obj)) {
                attackTrait.attackState = AttackState.CheckRange;
                return this.onTick(obj);
            }
            if (this.weapon.rules.limboLaunch) {
                if ((targetObj?.isVehicle() || targetObj?.isAircraft()) &&
                    targetObj.parasiteableTrait?.isInfested()) {
                    return true;
                }
                if (obj.rules.movementZone !== MovementZone.Fly &&
                    targetObj?.isUnit() &&
                    targetObj.zone === ZoneType.Air) {
                    return true;
                }
            }
            if (this.weapon.rules.spawner &&
                (shooter.isVehicle() || shooter.isAircraft()) &&
                shooter.parasiteableTrait?.isParalyzed()) {
                return true;
            }
            if (shooter.ammo === 0) {
                if (obj.isAircraft() && (obj.rules.fighter || obj.rules.spawned)) {
                    moveTask?.cancel();
                }
                return true;
            }
            let forcedMove = false;
            if (this.weapon.rules.limboLaunch && moveTask) {
                if (!moveTask.forceCancel(obj))
                    return false;
                obj.moveTrait.lastTargetOffset = undefined;
                obj.moveTrait.lastVelocity = undefined;
                forcedMove = true;
            }
            this.weapon.fire(this.target, this.game);
            if (forcedMove) {
                return true;
            }
            if (this.weapon.rules.fireOnce) {
                return true;
            }
            if (this.options.passive && shooter.rules.distributedFire) {
                return true;
            }
            // The renderer's muzzle flash is the Anim= of the weapon that fired
            // (TechnoClass::Fire creates the weapon's anim at the muzzle), so
            // the building renderable needs to know which slot it was.
            attackTrait.lastFiredWeapon = this.weapon;
            attackTrait.attackState = AttackState.JustFired;
            return false;
        }
        if (attackTrait.attackState === AttackState.JustFired) {
            attackTrait.attackState = AttackState.PrepareToFire;
            return this.onTick(obj);
        }
        if (this.needsTargetUpdate) {
            this.target = this.needsTargetUpdate;
            targetObj = this.target.obj;
            this.needsTargetUpdate = undefined;
            this.onTargetChange(obj);
            if (!targetObj) {
                moveTask?.retarget(this.target.tile, !!this.target.getBridge());
            }
        }
        if (targetObj?.isTechno() && targetObj.replacedBy) {
            const newTarget = this.game.createTarget(targetObj.replacedBy, targetObj.replacedBy.tile);
            this.target = newTarget;
            targetObj = targetObj.replacedBy;
            this.onTargetChange(obj);
        }
        let isValidTarget = this.game.isValidTarget(targetObj) && !this.shouldDropTarget(targetObj);
        if (isValidTarget &&
            !this.options.passive &&
            shooter.drainTrait &&
            !shooter.drainTrait.isActive() &&
            !this.weapon.rules.drainWeapon &&
            targetObj?.isBuilding() &&
            targetObj.rules.drainable) {
            // Retail Mission_Attack asks TechnoClass::SelectWeapon 0x6F3330 on
            // every pass, and that returns the drain weapon whenever the target
            // is a hostile Drainable building and DrainTarget (+0x1CC) is
            // empty. So a link released mid-attack (SPEC-DRAIN-7) swaps the
            // laser for the drain weapon, and the approach flies onto the building.
            const drainWeapon = attackTrait.selectWeaponVersus(obj, this.target, this.game, this.options.force, this.options.passive);
            if (drainWeapon?.rules.drainWeapon) {
                this.setWeapon(drainWeapon);
                attackTrait.attackState = AttackState.CheckRange;
                return this.onTick(obj);
            }
        }
        if (isValidTarget) {
            // Retail Mission_Attack asks TechnoClass::SelectWeapon 0x6F3330 on
            // every pass, so a changed answer swaps the weapon mid-attack - a
            // Giant Squid that grabbed nothing turns to SquidPunch, a gattling
            // stage change re-arms - and the chosen weapon's own legality
            // decides the target. No answer means the target is no longer legal.
            // No disguise gate here: neither 0x6F3330 nor GetFireError reads
            // disguise, so a target that disguises mid-attack stays the target.
            const chosen = attackTrait.selectWeaponVersus(obj, this.target, this.game, this.options.force, this.options.passive, true);
            if (!chosen) {
                isValidTarget = false;
            }
            else if (chosen !== this.weapon) {
                this.setWeapon(chosen);
                if (attackTrait.attackState !== AttackState.CheckRange) {
                    attackTrait.attackState = AttackState.CheckRange;
                    return this.onTick(obj);
                }
            }
        }
        if (isValidTarget) {
            const lastCheck = this.lastTargetTpCheck;
            if (targetObj?.isUnit() && lastCheck && targetObj.moveTrait.lastTeleportTick >= lastCheck) {
                isValidTarget = false;
                this.rangeCheckCooldown = 0;
            }
            else {
                this.lastTargetTpCheck = this.game.currentTick;
            }
        }
        if (isValidTarget && targetObj) {
            this.lastValidTargetPosition = {
                tile: targetObj.tile,
                onBridge: this.target.getBridge(),
            };
        }
        if (!isValidTarget) {
            this.targetLinesConfig.isAttack = false;
        }
        if (this.drive && !this.children.includes(this.drive)) {
            this.drive = undefined;
            // A blocked drive may have ended without either coordinate changing.
            attackTrait.attackState = AttackState.CheckRange;
        }
        if (this.drive && (!isValidTarget || this.drive.isCancelling() ||
            !isCrushableBy(targetObj, obj, this.game))) {
            if (!this.drive.isCancelling()) {
                this.endDrive();
                attackTrait.attackState = AttackState.CheckRange;
            }
            if (!isValidTarget) {
                return true;
            }
        }
        // ceiling: a modded dug-in Magnetron drops its victim next tick.
        // Read the vehicle's victim here and the bunker's order in MagnetizedTrait.shouldLetGo.
        if (isValidTarget && targetObj && obj.magnetronVictim === targetObj) {
            // Channelling, not a one-shot: retail's TechnoClass::GetFireError
            // 0x6FC0B0 returns FireError::REARM(3) at its very top when
            // `this->LocomotorTarget == target`, before any range, facing or
            // approach decision. So a Magnetron holding a victim keeps the
            // attack alive - the turret stays on the victim - but never fires a
            // second beam and never repositions (repositioning would be
            // FootClass::AssignDestination 0x4D9509, which releases the hold).
            // The hold ends when this task does; MagnetizedTrait.shouldLetGo
            // reads attackTrait.currentTarget for exactly that.
            this.aimAt(obj);
            return false;
        }
        // Retail Mission_Attack 0x4D4DC0 calls ApproachTarget on every pass, so a target
        // that becomes crushable while this unit stands and fires starts the drive too.
        if ((attackTrait.attackState === AttackState.CheckRange || attackTrait.attackState === AttackState.PrepareToFire) &&
            !this.drive && this.game.currentTick >= this.nextDriveTick && isValidTarget &&
            // ceiling: MoveTargetTask tracks a moving object. A modded Crushable
            // building needs a move to its fixed cell instead.
            obj.isVehicle() && targetObj?.isTechno() && targetObj.moveTrait &&
            obj.moveTrait && !obj.moveTrait.isDisabled() && !attackTrait.isDisabled() &&
            !this.options.holdGround && !this.options.disallowTurning &&
            drivesOntoTarget(obj, targetObj, this.game, this.rangeHelper, {
                hasDestination: !!moveTask, selfAcquired: !!this.options.passive,
            })) {
            if (moveTask && !moveTask.forceCancel(obj)) {
                return false;
            }
            moveTask = undefined;
            this.rangeCheckCooldown = 0;
            // ceiling: retail adds a scenario draw of 0..2 to the pass length.
            this.nextDriveTick = this.game.currentTick + Math.trunc(this.game.rules.missionControl(Mission.Attack).rate * 900);
            this.drive = new MoveTargetTask(this.game, targetObj).setBlocking(false);
            this.children.push(this.drive);
            attackTrait.attackState = AttackState.CheckRange;
        }
        if (attackTrait.attackState === AttackState.CheckRange) {
            if (this.rangeCheckCooldown > 0) {
                this.rangeCheckCooldown--;
                return false;
            }
            const effectiveTarget = this.target.obj
                ? isValidTarget
                    ? this.target.obj
                    : this.lastValidTargetPosition!.tile
                : this.target.tile;
            const targetTile = this.target.obj
                ? isValidTarget
                    ? this.target.obj.isBuilding()
                        ? this.target.obj.centerTile
                        : this.target.obj.tile
                    : this.lastValidTargetPosition!.tile
                : this.target.tile;
            // Where the approach parks a BalloonHover attacker, so this task
            // and MoveInWeaponRangeTask.isCloseEnoughToDest name the same one
            // tile: the cell holding retail's building coordinate
            // (BuildingClass::GetCoords @0x447AC0). On an even foundation
            // dimension the coordinate falls on a cell boundary and floors into
            // the cell down-right of `centerTile`, so the two differ there.
            const hoverParkSpot = obj.isUnit() &&
                obj.rules.balloonHover &&
                !obj.rules.hoverAttack &&
                isValidTarget &&
                this.target.obj?.isBuilding()
                ? this.target.obj.getFoundationCenterSpot(this.game.map.tiles)
                : undefined;
            const hoverParkTile = hoverParkSpot ? hoverParkSpot.tile : targetTile;
            const needsMove = !this.rangeHelper.isInWeaponRange(obj, effectiveTarget, this.weapon, this.game.rules) ||
                !this.losHelper.hasLineOfSight(obj, effectiveTarget, this.weapon) ||
                // The cross-deck refusal is a range decision here, not only a
                // pre-fire one: CheckRange is where the refusal is routed, so
                // unless it is also a reason to move, the state machine walks
                // straight back into PrepareToFire and recurses.
                this.isBridgeCrossFireIllegal(obj, isValidTarget) ||
                (obj.isUnit() &&
                    obj.rules.balloonHover &&
                    !obj.rules.hoverAttack &&
                    // A drain weapon has to be fired from directly above the
                    // building: retail's link start (TechnoClass::Fire @0x6FDD50
                    // -> 0x70FD70) opens with `GetCell()->GetBuilding() ==
                    // target` and drops the shot otherwise, and [DiskDrain]
                    // carries OmniFire only "since if I am directly over my
                    // target it will baffle the CloseEnough test for the
                    // facing". Without this the approach is cancelled the
                    // moment the disc enters the weapon's 1.5-cell range, so it
                    // fires from beside the foundation and SPEC-DRAIN-7's cell
                    // test kills the link on the next 16-tick boundary.
                    // "Above the building" is the one cell that holds its own
                    // coordinate, not the first foundation tile reached:
                    // retail's UnitClass::ApproachTarget @0x7414E0 hands the
                    // target OBJECT to SetDestination for a BalloonHover unit,
                    // and BuildingClass::GetCoords @0x447AC0 resolves an object
                    // destination to the middle of the foundation.
                    // MoveInWeaponRangeTask.isCloseEnoughToDest ends the
                    // approach on that same `hoverParkTile`, so the two agree.
                    // The drain LINK is looser on purpose and still accepts any
                    // foundation tile (DrainTrait.isOverTarget).
                    // A disc that already holds a link keeps its cell for any
                    // weapon but the drain one (SPEC-DRAIN-37): only the cell
                    // test ends that link, so the "launch an approach" half
                    // does not apply to it.
                    ((!moveTask && !shooter.drainTrait?.isActive()) || this.weapon.rules.drainWeapon) &&
                    obj.tile !== hoverParkTile &&
                    !this.options.holdGround) ||
                (obj.isAircraft() &&
                    this.weapon.projectileRules.iniRot <= 1 &&
                    !moveTask);
            if (needsMove) {
                if (this.drive) {
                    return this.options.leashTiles !== undefined &&
                        this.rangeHelper.tileDistance(this.initialSelfPosition!.tile, obj.tile) > this.options.leashTiles;
                }
                if (obj.isUnit() && !this.options.holdGround && this.game.map.isWithinBounds(targetTile)) {
                    if (moveTask) {
                        if (moveTask.target !== this.target.obj || isValidTarget) {
                            if (isValidTarget &&
                                this.target.obj &&
                                this.rangeHelper.tileDistance(this.target.obj, this.lastSelfMoveTargetTile) > this.weapon.range) {
                                moveTask.retarget(this.target.obj, !!this.target.getBridge());
                                this.lastSelfTileBeforeMove = obj.tile;
                                this.lastSelfMoveTargetTile = this.target.obj?.tile ?? this.target.tile;
                            }
                            else {
                                if (this.options.leashTiles !== undefined &&
                                    this.rangeHelper.tileDistance(this.initialSelfPosition!.tile, obj.tile) > this.options.leashTiles) {
                                    moveTask.cancel();
                                    return true;
                                }
                                const targetSpeed = effectiveTarget instanceof GameObject && effectiveTarget.isUnit()
                                    ? effectiveTarget.moveTrait.baseSpeed
                                    : 0;
                                const ticksToWait = Math.ceil((this.rangeHelper.tileDistance(obj, effectiveTarget) -
                                    (this.weapon.range + 1)) /
                                    ((obj.moveTrait.baseSpeed + targetSpeed) /
                                        Coords.LEPTONS_PER_TILE));
                                if (ticksToWait > 0) {
                                    this.rangeCheckCooldown = Math.min(GameSpeed.BASE_TICKS_PER_SECOND, ticksToWait);
                                }
                            }
                        }
                        else {
                            let fallbackTarget;
                            if (this.options.leashTiles !== undefined) {
                                fallbackTarget = this.game.createTarget(this.initialSelfPosition!.onBridge, this.initialSelfPosition!.tile);
                            }
                            else {
                                fallbackTarget = this.game.createTarget(this.lastValidTargetPosition!.onBridge, this.lastValidTargetPosition!.tile);
                            }
                            attackTrait.setCurrentTarget(obj, fallbackTarget, this.game);
                            moveTask.retarget(fallbackTarget.tile, fallbackTarget.isBridge());
                            this.updateTargetLines(fallbackTarget, false);
                        }
                        return false;
                    }
                    if (!obj.moveTrait || obj.moveTrait.isDisabled()) {
                        return true;
                    }
                    if (this.isCancelling()) {
                        return true;
                    }
                    if (obj.tile === this.lastSelfTileBeforeMove ||
                        (this.moveExecuted && obj.moveTrait.lastMoveResult === MoveResult.Fail)) {
                        this.moveAttempts++;
                    }
                    else {
                        this.moveAttempts = 0;
                    }
                    if (this.weapon.rules.limboLaunch &&
                        obj.defaultToGuardArea &&
                        targetObj &&
                        this.moveExecuted &&
                        obj.moveTrait.lastMoveResult === MoveResult.Fail &&
                        this.rangeHelper.isInRange(obj, targetObj, 0, obj.armedTrait.computeGuardScanRange(), true)) {
                        return true;
                    }
                    if (this.moveAttempts > MAX_MOVE_ATTEMPTS) {
                        return true;
                    }
                    if (this.moveAttempts > 0) {
                        this.children.push(new WaitMinutesTask(1 / 60));
                    }
                    const moveTarget = effectiveTarget;
                    const moveBridge = targetObj && !isValidTarget
                        ? this.lastValidTargetPosition!.onBridge
                        : this.target.getBridge();
                    const newMoveTask = new MoveInWeaponRangeTask(this.game, moveTarget, !!moveBridge, this.weapon);
                    newMoveTask.blocking = false;
                    this.children.push(newMoveTask);
                    this.moveExecuted = true;
                    this.lastSelfTileBeforeMove = obj.tile;
                    this.lastSelfMoveTargetTile =
                        moveTarget instanceof GameObject ? moveTarget.tile : moveTarget;
                    return this.onTick(obj);
                }
                return true;
            }
            this.moveExecuted = false;
            this.moveAttempts = 0;
            if (moveTask) {
                const shouldCancelMove = (obj.rules.balloonHover && !obj.rules.hoverAttack) ||
                    obj.rules.fighter ||
                    obj.rules.spawned ||
                    (obj.rules.movementZone === MovementZone.Fly &&
                        !this.rangeHelper.isInRange2(obj, this.target.obj ?? this.target.tile, this.weapon.minRange, this.weapon.range - 1));
                if (shouldCancelMove) {
                    moveTask.cancel();
                }
            }
            if (moveTask && (obj.isInfantry() || this.weapon.rules.spawner)) {
                return false;
            }
            if (moveTask?.children.some((task) => !task.cancellable) &&
                this.weapon.rules.limboLaunch) {
                return false;
            }
            if (moveTask &&
                moveTask.shouldAirStrafe(obj) &&
                this.target.obj?.isUnit() &&
                this.target.obj.moveTrait.isMoving() &&
                this.weapon.range > 1 &&
                !this.rangeHelper.isInRange2(obj, this.target.obj, this.weapon.minRange, this.weapon.range - 1)) {
                return false;
            }
            attackTrait.attackState = AttackState.PrepareToFire;
        }
        if (attackTrait.attackState !== AttackState.PrepareToFire) {
            return false;
        }
        if (!isValidTarget || attackTrait.isDisabled()) {
            moveTask?.cancel();
            return true;
        }
        const targetWorldCoords = this.target.getWorldCoords();
        const selfWorldPosition = obj.position.worldPosition;
        if (!(this.lastInRangeTargetPosition.length() &&
            this.lastInRangeTargetPosition.equals(targetWorldCoords) &&
            this.lastInRangeSelfPosition.length() &&
            this.lastInRangeSelfPosition.equals(selfWorldPosition))) {
            this.lastInRangeTargetPosition.copy(targetWorldCoords);
            this.lastInRangeSelfPosition.copy(selfWorldPosition);
            attackTrait.attackState = AttackState.CheckRange;
            return this.onTick(obj);
        }
        if (!(this.weapon.rules.omniFire ||
            (obj.rules.omniFire && obj.rules.fighter))) {
            const direction = new Vector3().copy(targetWorldCoords).sub(selfWorldPosition);
            const desiredFacing = FacingUtil.fromMapCoords(new Vector2(direction.x, direction.z));
            const facingTolerance = this.weapon.projectileRules.rot ? FACING_TOLERANCE_PROJECTILE : FACING_TOLERANCE;
            const turret = this.aimingTurret(obj);
            if (turret) {
                turret.desiredFacing = desiredFacing;
                if (Math.abs(desiredFacing - turret.facing) >= facingTolerance) {
                    return false;
                }
            }
            else if (Math.abs(desiredFacing - obj.direction) >= facingTolerance) {
                if (obj.isAircraft()) {
                    obj.direction = FacingUtil.tick(obj.direction, desiredFacing, obj.rules.rot).facing;
                    return false;
                }
                if (moveTask || this.drive) {
                    return false;
                }
                if (this.options.disallowTurning) {
                    return true;
                }
                if (obj.isVehicle()) {
                    this.children.push(new TurnTask(desiredFacing));
                    return false;
                }
                obj.direction = desiredFacing;
            }
        }
        if (!this.losHelper.hasLineOfSight(obj, this.target.obj || this.target.tile, this.weapon) ||
            this.isBridgeCrossFireIllegal(obj)) {
            attackTrait.attackState = AttackState.CheckRange;
            return this.onTick(obj);
        }
        if (attackTrait.isOnCooldown(obj)) {
            return false;
        }
        // A Master whose charge outlived the task that armed it: retail's
        // UpdatePrism 0x4503F0 fires the armed weapon (+0x708) at zero at
        // whatever target the building then holds (gamemd.exe.c:68266-68293),
        // so this task takes the shot over. The countdown, the armed weapon and
        // the support count stay as they are.
        // ceiling: UnitOrderTrait first ticks a task pushed in the frame the old
        // one ended on the next frame, so an order that lands with the countdown
        // at 1 misses the takeover and re-arms (shot ~28 frames late); retail
        // assigns the target at order time. Upgrade path: take the charge over
        // when the order is added.
        if (this.holdsDelayedFire(obj) && obj.prismTrait.hasUnboundCharge()) {
            obj.prismTrait.bindCharge(this, obj);
            attackTrait.attackState = AttackState.FireUp;
            return false;
        }
        // Retail TechnoClass::GetFireError 0x6FC0B0 answers REARM while a Prism
        // Tower's or a Tesla Coil's charge countdown (+0x714) runs.
        if (obj.prismTrait?.isCharging()) {
            return false;
        }
        if (this.weapon.warhead.rules.temporal &&
            shooter.temporalTrait.getTarget() === this.target.obj) {
            return false;
        }
        if (this.weapon.rules.suicide &&
            this.weapon.type !== WeaponType.DeathWeapon) {
            this.game.destroyObject(shooter, {
                player: shooter.owner,
                obj: shooter,
                weapon: this.weapon,
            });
            return true;
        }
        // Retail BuildingClass::Mission_Attack 0x44ACF0: a prism master recruits
        // one supporter per pass and ends the pass; the pass that finds no
        // further one makes it a Master with the countdown DelayedFireDelay.
        // An IsAnimDelayedFire building (the Tesla Coil) becomes a Master on
        // the first pass and recruits nobody (gamemd.exe.c:64384-64395). Both
        // keep this task's weapon as the one to fire (+0x708). The shot leaves
        // from PrismTrait's tick at zero (UpdatePrism 0x4503F0),
        // DelayedFireDelay - 1 ticks after this one, as UpdatePrism runs after
        // the mission in BuildingClass::Update 0x43FB20; PrismTrait corrects
        // the countdown when this task runs after its tick. No FireUp wait is
        // pushed.
        if (this.holdsDelayedFire(obj)) {
            const trait = obj.prismTrait;
            if (trait.recruitsSupport) {
                if (trait.prepareMasterShot(obj, this.game, this.weapon)) {
                    return false;
                }
            }
            else {
                trait.armDelayedFire(obj, this.game, this.weapon);
            }
            trait.bindCharge(this, obj);
            attackTrait.attackState = AttackState.FireUp;
            return false;
        }
        if (obj.isInfantry() || obj.isVehicle()) {
            obj.isFiring = true;
        }
        const fireUp = obj.isInfantry() && this.weapon.type === WeaponType.Secondary
            ? obj.art.getSecondaryShotFrame(obj.stance === StanceType.Prone) : obj.art.fireUp;
        if (fireUp) {
            // Retail fires on tick start + FireUp: TechnoClass::Update 0x6F9E50
            // moves the pose's frame by one before 0x5206B0 compares it. A wait
            // of n ticks hands control back on tick start + n + 1.
            this.children.push(new WaitTicksTask(fireUp - 1).setCancellable(false));
            attackTrait.attackState = AttackState.FireUp;
            return false;
        }
        attackTrait.attackState = AttackState.Firing;
        return this.onTick(obj);
    }
    /**
     * A force-fire at a cell holding an overlay or a terrain object (a tree, a
     * wall) whose object is no longer on the cell.
     */
    private isIndirectTargetGone(): boolean {
        return this.initialIndirectTarget &&
            !this.game.map
                .getObjectsOnTile(this.target.tile)
                .find((e: any) => (e.isOverlay() && !e.isBridgePlaceholder()) ||
                e.isTerrain());
    }
    /**
     * The fire gate after a FireUp: the target is still valid and targetable
     * by `weapon`, in its range and in sight, the shot does not cross a bridge
     * deck, and the shooter is not disabled.
     */
    private canFireAfterFireUp(obj: any, weapon: any = this.weapon): boolean {
        const targetOrTile = this.target.obj || this.target.tile;
        return !obj.attackTrait.isDisabled() &&
            this.game.isValidTarget(this.target.obj) &&
            !this.shouldDropTarget(this.target.obj) &&
            weapon.targeting.canTarget(this.target.obj, this.target.tile, this.game, !!this.options.force, !!this.options.passive) &&
            this.rangeHelper.isInWeaponRange(obj, targetOrTile, weapon, this.game.rules) &&
            this.losHelper.hasLineOfSight(obj, targetOrTile, weapon) &&
            !this.isBridgeCrossFireIllegal(obj);
    }
    /**
     * True when this task's shot goes through the building's stage-1 charge
     * (PrismTrait): always for an IsAnimDelayedFire building, and for a prism
     * tower unless the task holds its Secondary, the [PrismSupport] beam.
     */
    private holdsDelayedFire(obj: any): boolean {
        const trait = obj.prismTrait;
        return !!trait && (!trait.recruitsSupport || this.weapon.type !== WeaponType.Secondary);
    }
    /**
     * The charged shot of a Master (a prism master or an IsAnimDelayedFire
     * building), called by PrismTrait on the tick its countdown reaches zero
     * (retail UpdatePrism 0x4503F0, gamemd.exe.c:68266-68293). It fires the
     * weapon slot the charge was armed with (+0x708), not this task's current
     * weapon: a weapon swap during the charge (a Tesla Trooper starting or
     * stopping an overcharge) does not reach the shot. With the gate open it fires
     * with the support multiplier (SupportingPrisms * PrismSupportModifier +
     * 100) / 100, which resets SupportingPrisms; a building without supporters
     * gets 1. With the gate shut it fires nothing and keeps SupportingPrisms,
     * as retail does on a GetFireError; the task goes back to CheckRange. A
     * force-fire whose overlay or terrain object left the cell during the
     * charge fires nothing either, keeps SupportingPrisms and ends the task
     * through a cancel, as the Firing branch does for other weapons.
     */
    releaseChargedShot(obj: any): void {
        const attackTrait = obj.attackTrait;
        const weapon = obj.prismTrait.getArmedWeapon(obj) ?? this.weapon;
        if (this.isIndirectTargetGone()) {
            // A vanished target is "no target" to retail: Mission_Attack clears
            // SupportingPrisms (0x44AF86, gamemd.exe.c:64320-64324). onEnd keeps
            // the count on a cancel, so drop it here first.
            obj.prismTrait.resetSupport();
            attackTrait.attackState = AttackState.CheckRange;
            this.cancel();
            return;
        }
        if (!this.canFireAfterFireUp(obj, weapon)) {
            attackTrait.attackState = AttackState.CheckRange;
            return;
        }
        weapon.fire(this.target, this.game, obj.prismTrait.takeDamageMultiplier(this.game));
        attackTrait.lastFiredWeapon = weapon;
        attackTrait.attackState = AttackState.JustFired;
    }
    private aimingTurret(obj: any) {
        if (obj.isVehicle() || obj.isBuilding()) {
            return obj.turretTrait ?? weaponShooter(obj).turretTrait;
        }
    }
    /**
     * Point a turret at the current target and decide nothing else. Used while
     * a Magnetron channels its beam, where retail keeps aiming at the held
     * victim but refuses the shot (FireError::REARM).
     */
    private aimAt(obj: any): void {
        const turret = this.aimingTurret(obj);
        if (!turret) {
            return;
        }
        const direction = new Vector3().copy(this.target.getWorldCoords()).sub(obj.position.worldPosition);
        turret.desiredFacing = FacingUtil.fromMapCoords(new Vector2(direction.x, direction.z));
    }
    /**
     * The fire gate of retail's TechnoClass::GetFireError 0x6FC0B0 (the rule
     * itself lives in isCrossDeckShot).
     *
     * A refusal is routed into AttackState.CheckRange, not out of the task:
     * ending the task here made the unit re-acquire the same target on the next
     * scan and stand off in silence for ever. The three call sites are the two
     * paths into AttackState.Firing - PrepareToFire straight through (the
     * majority: only 101 of artmd.ini's 1582 sections declare FireUp) and the
     * re-entry after the FireUp wait - plus the CheckRange decision they are
     * routed to, which has to agree that a move is needed or the two states
     * bounce off each other. A shooter that may not move (holdGround, a
     * building, a target out of bounds) still ends the task on the refusal -
     * retail's Assign_Target(NULL) - and AttackTrait.scanForTarget is what keeps
     * that from being an endless re-acquisition.
     */
    private isBridgeCrossFireIllegal(obj: any, isValidTarget: boolean = true): boolean {
        return isCrossDeckShot(this.game.map.tileOccupation, {
            tile: obj.tile,
            onBridge: !!obj.onBridge,
            airborne: obj.zone === ZoneType.Air,
        }, this.effectiveTargetPosition(isValidTarget));
    }
    /**
     * The position the shot is measured against - the same one `effectiveTarget`
     * names in CheckRange: the target object where it stands NOW while it is
     * valid, and the last place it was seen once it is not. Target.tile is
     * captured when the Target is created and never moves, so a refusal keyed on
     * it outlives the target's stay on the bridge.
     */
    private effectiveTargetPosition(isValidTarget: boolean): Position {
        if (this.target.obj) {
            return isValidTarget
                ? { tile: this.target.obj.tile, onBridge: !!this.target.obj.onBridge }
                : this.lastValidTargetPosition!;
        }
        return { tile: this.target.tile, onBridge: !!this.target.isBridge() };
    }
    private shouldDropTarget(target: any): boolean {
        return (this.forceDropTarget ||
            (target?.isTechno() &&
                ((this.weapon.rules.limboLaunch &&
                    (((target.isVehicle() || target.isAircraft()) &&
                        target.parasiteableTrait?.isInfested()) ||
                        target.invulnerableTrait.isActive())) ||
                    (target.warpedOutTrait.isInvulnerable() &&
                        !this.weapon.warhead.rules.temporal) ||
                    this.initialTargetOwner !== target.owner)));
    }
    getTargetLinesConfig(): TargetLinesConfig {
        return this.targetLinesConfig;
    }
}
