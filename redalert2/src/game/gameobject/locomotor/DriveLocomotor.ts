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
// Retail floor of the speed fraction inside SlowdownDistance: dbl_7E6240
// (Drive) and dbl_7F1308 (Ship) hold the float 0.3 widened to a double.
const SLOWDOWN_FLOOR = Math.fround(0.3);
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
    // Retail FootClass+0x578 (SpeedPercentage), 0..1 of baseSpeed.
    private speedFraction: number = 0;
    // The game tick of the last fraction step; undefined forces a step.
    private speedFractionTick: number | undefined;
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
        if (this.currentWaypointType !== WaypointType.Start) {
            unit.moveTrait.speedPenalty = 0;
        }
        else {
            // Retail zeroes the fraction of a stopped unit: the Process tail
            // (Drive 0x4B0828-0x4B0880, Ship 0x69FEF0-0x69FF47) calls
            // SetSpeedPercentage(0) once the locomotor has no Destination, no
            // HeadToCoord and no path. Move_To (0x4AFD40) and Stop_Moving
            // (0x4AFE00) do not write it, so a new move starts from 0.
            this.speedFraction = 0;
            this.speedFractionTick = undefined;
        }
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
    tick(unit: any, targetPosition: Vector2, target: any): {
        distance: Vector3;
        done: boolean;
    } {
        this.pointTurretToTarget(unit, target);
        this.stepSpeedFraction(unit, target);
        let speed = this.speedFraction * unit.moveTrait.baseSpeed;
        if (speed > 1) {
            speed = Math.floor(speed);
        }
        let terrainSpeed = this.game.map.terrain.getPassableSpeed(unit.tile, unit.rules.speedType, unit.isInfantry(), unit.onBridge, undefined, true);
        if (terrainSpeed) {
            unit.moveTrait.lastTileSpeed = terrainSpeed;
        }
        else {
            terrainSpeed = unit.moveTrait.lastTileSpeed || 1;
        }
        speed *= terrainSpeed;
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
     * 0.3f). Otherwise it rises by AccelerationFactor up to the target. N is
     * TechnoClass::GetMaxSpeed (0x70EFE0) = TechnoType+0x678, `speedByte`.
     * Accelerates=no: the fraction is the target (loc_4B1261).
     *
     * ceiling: d is flat; retail adds the height difference to the ground of
     * the destination cell (plus the bridge height on a bridge). Upgrade path:
     * a 3D distance once a move carries its destination height.
     * ceiling: the target is 1. Retail's target (locomotor +0x50, set per cell
     * step at 0x4B3C8D-0x4B3E02) is the land speed modifier times the slope
     * and damage factors, so its floor on slow land is 0.3 of full speed; here
     * tick() multiplies the land modifier in afterwards. Upgrade path: make
     * the land modifier the target and drop the multiplication.
     * ceiling: no sinking branch. Retail, outside SlowdownDistance with
     * Foot+0x3CD set: fraction = max(fraction - N * 0.0015, 0.1). Upgrade
     * path: port it with the sinking state.
     * ceiling: no crush cap. Retail caps the target at 0.2 while Foot+0x6B5 is
     * set. Upgrade path: task 5.5au.
     * ceiling: no UnitType+0xE0C gate. Retail skips the whole step for a
     * UnitClass whose type sets that byte. Upgrade path: name the flag first.
     * ceiling: no track gate. Retail skips the step on track numbers 0x40 and
     * up (locomotor +0x58). Upgrade path: port it with the retail turn tracks.
     * ceiling: a cancelled move keeps the target 1. Retail Stop_Moving
     * (0x4AFE00) caps the target at 0.3f, so the unit slows by N *
     * DeaccelerationFactor while it finishes its cell. Upgrade path: pass
     * MoveTask's cancel flag, the fourth tick() argument, into this step.
     */
    private stepSpeedFraction(unit: any, destination: Vector2): void {
        const rules = unit.rules;
        if (!rules.accelerates) {
            this.speedFraction = 1;
            return;
        }
        // MoveTask calls tick() again in the same game tick after a waypoint
        // is reached; the fraction still steps once per tick.
        const now = this.game.currentTick;
        if (this.speedFractionTick === now) {
            return;
        }
        this.speedFractionTick = now;
        // Math__RoundToInt runs with the control word 0xE7F (round toward zero).
        const distance = Math.trunc(new Vector2().copy(destination).sub(unit.position.getMapPosition()).length());
        this.speedFraction = distance < rules.slowdownDistance
            ? Math.max(this.speedFraction - rules.speedByte * rules.deaccelerationFactor, SLOWDOWN_FLOOR)
            : Math.min(this.speedFraction + rules.accelerationFactor, 1);
    }
}
