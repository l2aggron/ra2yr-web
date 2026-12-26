import { allowOffMap } from '@/game/gameobject/allowOffMap';
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { TurnTask } from "@/game/gameobject/task/TurnTask";
import { turretMayIdle } from "@/game/gameobject/trait/TurretTrait";
import { Coords } from "@/game/Coords";
import * as geometry from "@/game/math/geometry";
import { Vector2 } from "@/game/math/Vector2";
import { Vector3 } from "@/game/math/Vector3";
import { CurvePath } from "@/game/math/CurvePath";
import { LineCurve } from "@/game/math/LineCurve";
import { QuadraticBezierCurve } from "@/game/math/QuadraticBezierCurve";
import { LandType } from "@/game/type/LandType";
import { SpeedType } from "@/game/type/SpeedType";
import { rampHeightAt } from "@/game/theater/rampHeights";
// Retail floor of the speed fraction inside SlowdownDistance: dbl_7E6240
// (Drive) and dbl_7F1308 (Ship) hold the float 0.3 widened to a double.
// Stop_Moving (0x4AFE00) caps the target with the same constant.
const SLOWDOWN_FLOOR = Math.fround(0.3);
// Speed fraction of a crusher under the crush flag. No stock type has both the flag and Accelerates=yes.
const CRUSH_SPEED_CAP = 0.2;
// Retail adds 4 levels to the cell level of a unit on a bridge (asm
// 313662-313669, `and edx, 4`); bridgeLevel.ts holds the same 4 levels.
const BRIDGE_LEVELS = 4;
enum WaypointType {
    None = 0,
    Start = 1,
    Normal = 2,
    End = 3,
    Single = 4
}
export class DriveLocomotor {
    private game: any;
    private hasMomentum: boolean = false;
    private moveOnCurve: boolean = false;
    // Retail FootClass+0x578 (SpeedPercentage), 0..1 of maxSpeed. Every write
    // goes through setSpeedFraction, the port of retail's setter.
    private speedFraction: number = 0;
    // The game tick of the last fraction step; undefined forces a step.
    private speedFractionTick: number | undefined;
    // Retail locomotor +0x50: the value the fraction walks to, set per cell
    // step by computeSpeedTarget.
    private speedTarget: number = 1;
    private distanceTravelled: number = 0;
    private carryOverDistance: number = 0;
    private currentWaypointType: WaypointType = WaypointType.None;
    private initialPosition: Vector2;
    private steerCurve: CurvePath;
    private lastPosition: Vector2;
    constructor(game: any) {
        this.game = game;
    }
    selectNextWaypoint(unit: any, waypoints: any[]): any {
        // A finished move (End or Single) makes the next waypoint a Start, so a
        // reused locomotor restarts the fraction from 0 as retail does.
        this.currentWaypointType = this.currentWaypointType &&
            this.currentWaypointType !== WaypointType.End &&
            this.currentWaypointType !== WaypointType.Single
            ? WaypointType.Normal
            : WaypointType.Start;
        this.initialPosition = unit.position.getMapPosition();
        if (this.currentWaypointType === WaypointType.Start) {
            // Retail zeroes the fraction of a stopped unit: the Process tail
            // (Drive 0x4B0828-0x4B0880, Ship 0x69FEF0-0x69FF47) calls
            // SetSpeedPercentage(0) once the locomotor has no Destination, no
            // HeadToCoord and no path. Move_To (0x4AFD40) and Stop_Moving
            // (0x4AFE00) do not write it, so a new move starts from 0.
            this.setSpeedFraction(0);
            this.speedFractionTick = undefined;
        }
        // ceiling: one cell step per waypoint. On a curve the unit crosses two
        // cells and only the first one sets the target; retail steps each
        // cell. Upgrade path: a second step when the curve enters its end cell.
        this.speedTarget = this.computeSpeedTarget(unit, waypoints[waypoints.length - 1]);
        if (waypoints.length > 1) {
            const lastWaypoint = waypoints[waypoints.length - 1];
            const secondLastWaypoint = waypoints[waypoints.length - 2];
            const directionToLast = new Vector2(lastWaypoint.tile.rx - unit.tile.rx, lastWaypoint.tile.ry - unit.tile.ry);
            const angleDifference = Math.abs(geometry.angleDegFromVec2(directionToLast) -
                geometry.angleDegFromVec2(new Vector2(secondLastWaypoint.tile.rx - lastWaypoint.tile.rx, secondLastWaypoint.tile.ry - lastWaypoint.tile.ry)));
            if (!Math.abs(FacingUtil.fromMapCoords(directionToLast) - unit.direction) &&
                angleDifference > 0 &&
                angleDifference < 90 &&
                this.hasMomentum) {
                this.moveOnCurve = true;
                this.currentWaypointType = waypoints.length === 2
                    ? (this.currentWaypointType === WaypointType.Start ? WaypointType.Single : WaypointType.End)
                    : WaypointType.Normal;
                const startPos = this.initialPosition;
                const midPos = new Vector2(lastWaypoint.tile.rx + 0.5, lastWaypoint.tile.ry + 0.5).multiplyScalar(Coords.LEPTONS_PER_TILE);
                const endPos = new Vector2(secondLastWaypoint.tile.rx + 0.5, secondLastWaypoint.tile.ry + 0.5).multiplyScalar(Coords.LEPTONS_PER_TILE);
                const controlPoint1 = startPos.clone().lerp(midPos, 0.5);
                const controlPoint2 = endPos.clone().lerp(midPos, 0.5);
                this.steerCurve = new CurvePath();
                this.steerCurve.add(new LineCurve(startPos, controlPoint1) as any);
                this.steerCurve.add(new QuadraticBezierCurve(controlPoint1, midPos, controlPoint2) as any);
                this.steerCurve.add(new LineCurve(controlPoint2, endPos) as any);
                this.lastPosition = startPos;
                return secondLastWaypoint;
            }
        }
        else {
            this.currentWaypointType = this.currentWaypointType === WaypointType.Start
                ? WaypointType.Single
                : WaypointType.End;
        }
        this.hasMomentum = true;
        this.moveOnCurve = false;
        return waypoints[waypoints.length - 1];
    }
    onNewWaypoint(unit: any, targetPosition: Vector2, target: any): any[] | undefined {
        const direction = new Vector2().copy(targetPosition).sub(this.initialPosition);
        this.distanceTravelled = 0;
        const facing = FacingUtil.fromMapCoords(direction);
        if (facing !== unit.direction) {
            // ceiling: the turret is asked once here, then the TurnTask runs
            // and tick() is silent; a grace that ends mid-turn leaves the
            // turret still until the hull turn is done. Retail asks every
            // frame (UnitClass::UpdateRotation 0x736990). Upgrade path: ask
            // from TurnTask too.
            this.pointTurretToTarget(unit, target);
            if (!this.moveOnCurve) {
                unit.moveTrait.velocity.set(0, 0, 0);
                return [new TurnTask(facing)];
            }
        }
    }
    /**
     * `isStopping` is MoveTask's cancel in progress: retail Stop_Moving
     * (0x4AFE00, asm 308765-308787) sets target = min(target, 0.3f) and clears
     * the Destination, so the slowdown branch no longer runs.
     *
     * ceiling: only a cancelled MoveTask passes isStopping. A new order taken
     * through MoveTask.updateTarget keeps the target; whether retail's re-order
     * path calls Stop_Moving was not read (Move_To 0x4AFD40 itself does not
     * touch +0x50). Upgrade path: read the callers of Stop_Moving.
     */
    tick(unit: any, targetPosition: Vector2, target: any, _lastLeg?: boolean, isStopping: boolean = false): {
        distance: Vector3;
        done: boolean;
    } {
        this.pointTurretToTarget(unit, target);
        if (isStopping) {
            this.speedTarget = Math.min(this.speedTarget, SLOWDOWN_FLOOR);
        }
        this.stepSpeedFraction(unit, target, isStopping);
        // Retail 0x4DB1A0 (asm 381316-381335): RoundToInt (round toward zero)
        // of the max speed, then RoundToInt of that times the fraction, nothing
        // after it; land, slope and damage are all inside the fraction's target.
        // ceiling: retail also truncates a product below 1 to 0, so the first
        // ticks of an accelerating start move nothing (APOC: 15 x 0.03 = 0.45).
        // Here a product of 1 or less is kept as is, because a tick that moves 0
        // reads as an arrived waypoint (`done` below). Upgrade path: a `done`
        // that does not read the length of the step.
        // ceiling: retail loads the type's speed as an integer before the
        // veteran and crate multipliers (asm 381314-381319: fild, fmul by the
        // multiplier and +0x580, RoundToInt) and applies the conditional
        // Rules+0x678 multiply (asm 381323-381329); here maxSpeed carries the
        // multipliers on the fractional speed, so a veteran MTNK at 1.2 moves
        // trunc(27.569 x 1.2) = 33 where retail gives trunc(27 x 1.2) = 32.
        // Inferred: the vcall at +0x38C is not confirmed to return
        // trunc(rules.speed). Upgrade path: truncate the type speed first in
        // MoveTrait.maxSpeed. Spec residual 6 under SPEC-LOCO-24.
        let speed = this.speedFraction * Math.floor(unit.moveTrait.maxSpeed);
        if (speed > 1) {
            speed = Math.floor(speed);
        }
        if (this.carryOverDistance) {
            speed = this.carryOverDistance;
        }
        const currentPosition = unit.position.getMapPosition();
        let movementDelta: Vector2;
        if (this.moveOnCurve) {
            const curveLength = this.steerCurve.getLength();
            const newDistance = Math.min(this.distanceTravelled + speed, curveLength);
            this.carryOverDistance = Math.max(0, this.distanceTravelled + speed - curveLength);
            this.distanceTravelled = newDistance;
            const curvePoint = this.steerCurve.getPointAt(this.distanceTravelled / curveLength);
            const curveTangent = this.steerCurve.getTangentAt(this.distanceTravelled / curveLength);
            const velocityVector = curveTangent.clone().setLength(speed);
            unit.moveTrait.velocity.set(velocityVector.x, 0, velocityVector.y);
            const rotationSpeed = unit.rules.rot;
            const { facing, delta } = FacingUtil.tick(unit.direction, FacingUtil.fromMapCoords(curveTangent as any), rotationSpeed);
            unit.direction = facing;
            unit.spinVelocity = delta;
            const previousPosition = this.lastPosition;
            this.lastPosition = curvePoint.clone() as any;
            movementDelta = curvePoint.sub(previousPosition as any) as any;
        }
        else {
            const directionToTarget = new Vector2().copy(targetPosition).sub(currentPosition);
            const actualDistance = Math.min(directionToTarget.length(), speed);
            movementDelta = directionToTarget.clone().setLength(actualDistance);
            const velocityVector = movementDelta.clone();
            if (this.carryOverDistance) {
                velocityVector.add(Coords.vecWorldToGround(unit.moveTrait.velocity));
            }
            unit.moveTrait.velocity.set(velocityVector.x, 0, velocityVector.y);
            this.distanceTravelled += actualDistance;
            this.carryOverDistance = Math.max(0, speed - directionToTarget.length());
        }
        return {
            distance: new Vector3(movementDelta.x, 0, movementDelta.y),
            done: !movementDelta.length() || !!this.carryOverDistance
        };
    }
    // `target` is the move order's destination (MoveTask.destinationLeptons),
    // not the current waypoint. With no attack target the turret takes the
    // destination's bearing only through the retail idle gate (turretMayIdle,
    // UnitClass::UpdateRotation 0x736990 -> CalcTargetFacing 0x5F3DB0).
    private pointTurretToTarget(unit: any, target: any): void {
        if (unit.turretTrait) {
            let targetPosition = target;
            const currentTarget = unit.attackTrait?.currentTarget;
            if (currentTarget?.obj) {
                targetPosition = currentTarget.obj.position.getMapPosition();
            }
            // Retail faces any Target every frame, a cell included
            // (CalcTargetFacing(this+0x2B4), gamemd.exe.c:677953-677971):
            // force-fire at ground and AttackTask's lost-object cell fallback.
            else if (currentTarget?.tile) {
                targetPosition = new Vector2((currentTarget.tile.rx + 0.5) * Coords.LEPTONS_PER_TILE, (currentTarget.tile.ry + 0.5) * Coords.LEPTONS_PER_TILE);
            }
            else if (!turretMayIdle(unit, this.game)) {
                return;
            }
            const unitPosition = unit.position.getMapPosition();
            const directionToTarget = new Vector2().copy(targetPosition).sub(unitPosition);
            if (directionToTarget.length()) {
                const facing = FacingUtil.fromMapCoords(directionToTarget);
                unit.turretTrait.desiredFacing = facing;
            }
        }
    }
    /**
     * The speed fraction step of retail DriveLocomotionClass 0x4B0F20 (asm
     * 310604-310846) and ShipLocomotionClass 0x6A05F0 (asm 1156810-1157047),
     * once per frame. `destination` is the end of the move (retail locomotor
     * +0x34, Destination), not the current waypoint.
     *
     * Accelerates=yes: the rounded distance d to the destination decides.
     * d < SlowdownDistance: fraction = max(fraction - N * DeaccelerationFactor,
     * 0.3f); the target is not read, so the floor is 0.3 of full speed on any
     * land. Otherwise the fraction rises by AccelerationFactor up to the target
     * (loc_4B1193) or falls by N * DeaccelerationFactor down to it
     * (loc_4B11D1). N is TechnoClass::GetMaxSpeed (0x70EFE0) =
     * TechnoType+0x678, `speedByte`. While stopping the Destination is clear
     * and only the second rule runs. Accelerates=no: the fraction is the target
     * (loc_4B1261).
     *
     * Frame order: retail Process runs this step (0x4B0F20, asm 309498) before
     * the movement (asm 309578) whose cell step sets the target, so a new
     * target takes effect from the next frame. Here the cell step
     * (selectNextWaypoint) runs between two tick() calls and the step runs once
     * per game tick, which gives the same order.
     * ceiling: a move from a stop differs. Retail keeps its locomotor for the
     * life of the unit, so the first step of a move reads the target left over
     * from the last move: 0.3f after any Stop_Moving (SPEC-LOCO-35), the last
     * cell's target after an arrival. This port reads the new target, because
     * MoveTrait drops the locomotor of an idle unit. Accelerates=no shows it
     * most: retail's first tick after a Stop is trunc(0.3f x 27) = 8 leptons
     * for MTNK, this port's is 27. Accelerates=yes shows it only where
     * AccelerationFactor exceeds the old target. Upgrade path: keep the target
     * on the unit and set the new one after the first step of a Start
     * waypoint.
     *
     * ceiling: d is flat; retail adds the height difference to the ground of
     * the destination cell (plus the bridge height on a bridge). Upgrade path:
     * a 3D distance once a move carries its destination height.
     * ceiling: no sinking branch. Retail, outside SlowdownDistance with
     * Foot+0x3CD set: fraction = max(fraction - N * 0.0015, 0.1). Upgrade
     * path: port it with the sinking state.
     * ceiling: no UnitType+0xE0C gate. Retail skips the whole step for a
     * UnitClass whose type sets that byte. Upgrade path: name the flag first.
     * ceiling: no track gate. Retail skips the step on track numbers 0x40 and
     * up (locomotor +0x58). Upgrade path: port it with the retail turn tracks.
     */
    private stepSpeedFraction(unit: any, destination: Vector2, isStopping: boolean): void {
        const rules = unit.rules;
        // MoveTask calls tick() again in the same game tick after a waypoint
        // is reached; the fraction still steps once per tick, so a target set
        // by that waypoint's cell step is read from the next tick on.
        const now = this.game.currentTick;
        if (this.speedFractionTick === now) {
            return;
        }
        this.speedFractionTick = now;
        if (!rules.accelerates) {
            this.setSpeedFraction(this.speedTarget);
            return;
        }
        // Foot+0x6B5 (c:148870-148881): the cap goes into the target and the fraction at once, past
        // both the acceleration and the slowdown step.
        if (unit.crushFlag) {
            this.speedTarget = Math.min(this.speedTarget, CRUSH_SPEED_CAP);
            this.setSpeedFraction(this.speedTarget);
            return;
        }
        const fall = rules.speedByte * rules.deaccelerationFactor;
        if (!isStopping) {
            // Math__RoundToInt runs with the control word 0xE7F (round toward zero).
            const distance = Math.trunc(new Vector2().copy(destination).sub(unit.position.getMapPosition()).length());
            if (distance < rules.slowdownDistance) {
                this.setSpeedFraction(Math.max(this.speedFraction - fall, SLOWDOWN_FLOOR));
                return;
            }
        }
        if (this.speedFraction < this.speedTarget) {
            this.setSpeedFraction(Math.min(this.speedFraction + rules.accelerationFactor, this.speedTarget));
        }
        else if (this.speedFraction > this.speedTarget) {
            this.setSpeedFraction(Math.max(this.speedFraction - fall, this.speedTarget));
        }
    }
    /**
     * Retail writes the fraction only through SetSpeedPercentage (vtable
     * +0x544), FootClass 0x4D3710 for UnitClass (asm 1713317): 1.0 or more
     * stores 1.0, 0 or less stores 0 (asm 368858-368885). The target is not
     * clamped, so a target of 1.2 (downhill) holds the fraction at 1.0, and
     * the fraction at 1.0 never counts as below that target.
     */
    private setSpeedFraction(value: number): void {
        this.speedFraction = value >= 1 ? 1 : value <= 0 ? 0 : value;
    }
    /**
     * The speed target of the cell step into `node`: retail Drive
     * 0x4B3C8D-0x4B3E02 (asm 313891-313914, 314537-314659). Ship's copy
     * (asm 1160689-1160810) matches it line for line.
     *
     * 1. The float32 GroundType percent (flt_89EA40) of the next cell's land
     *    for the SpeedType. Where the unit's level (the level of its cell, plus
     *    4 on a bridge) and the next cell's level differ by 2 or more, the
     *    land is Road.
     * 2. Capped at 1.0.
     * 3. A vehicle only. Next cell's ground higher than the ground under the
     *    unit: TrackedUphill (Track) or WheeledUphill (any other SpeedType).
     *    Lower: TrackedDownhill or WheeledDownhill. This comes after the cap,
     *    so the target can exceed 1; the fraction's setter clamps it to 1.0
     *    (setSpeedFraction), so a slope speeds up only land below 100 %.
     * 4. 0 becomes 0.5.
     * 5. Health ratio at or below ConditionYellow: x 0.75.
     *
     * ceiling: no track gate. On track numbers 0x40 and up retail also sets
     * the fraction itself to the target (loc_4B3E05). Upgrade path: port it
     * with the retail turn tracks.
     */
    private computeSpeedTarget(unit: any, node: any): number {
        const speedType = unit.rules.speedType;
        const tile = node.tile;
        const unitLevel = unit.tile.z + (unit.onBridge ? BRIDGE_LEVELS : 0);
        let target = Math.abs(unitLevel - tile.z) >= 2
            ? this.game.rules.getLandRules(LandType.Road).getSpeedModifier(speedType)
            : this.game.map.terrain.getPassableSpeed(tile, speedType, unit.isInfantry(), !!node.onBridge, undefined, true, false, allowOffMap(unit, this.game.map));
        target = Math.fround(target);
        if (target > 1) {
            target = 1;
        }
        if (unit.isVehicle()) {
            // Cell::GetGroundHeight of the next cell's centre against the
            // ground under the unit.
            const position = unit.position.getMapPosition();
            const nextGround = tile.z + rampHeightAt(0.5, 0.5, tile.rampType);
            const hereGround = unit.tile.z + rampHeightAt(position.x / Coords.LEPTONS_PER_TILE - unit.tile.rx, position.y / Coords.LEPTONS_PER_TILE - unit.tile.ry, unit.tile.rampType);
            const general = this.game.rules.general;
            const tracked = speedType === SpeedType.Track;
            if (nextGround > hereGround) {
                target *= tracked ? general.trackedUphill : general.wheeledUphill;
            }
            else if (nextGround < hereGround) {
                target *= tracked ? general.trackedDownhill : general.wheeledDownhill;
            }
        }
        if (target === 0) {
            target = 0.5;
        }
        const health = unit.healthTrait;
        if (health.getHitPoints() / health.getMaxHitPoints() <= this.game.rules.audioVisual.conditionYellow) {
            target *= 0.75;
        }
        return target;
    }
}
