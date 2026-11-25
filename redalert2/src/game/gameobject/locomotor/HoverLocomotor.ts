import { Coords } from "@/game/Coords";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { retailAtan2 } from "@/game/math/RetailAtan";
import { X87Chop } from "@/game/math/X87Chop";
import { Vector2 } from "@/game/math/Vector2";
import { Vector3 } from "@/game/math/Vector3";
import { rampHeightAt } from "@/game/theater/rampHeights";

/** dbl_7E2820. */
const HALF_PI = 1.5707963267948966;
/** dbl_7E2818: -65534 / 2pi, radians to facing units. */
const FACING_PER_RADIAN = -10430.060040584269;
/** 45 degrees in facing units; the gate of the speed step includes it (asm 494803-494816). */
const GATE_FACING = 0x2000;
/** The 256 leptons around the Destination, squared. */
const NEAR_DESTINATION_SQUARED = 256 * 256;
/** dbl_7E27F8: the rules keys count minutes, 900 frames each. */
const FRAMES_PER_MINUTE = 900;
/** FacingClass caps its rate at 127 facings of 256 (asm 350497-350505). */
const MAX_ROT = 127;

interface HoverRules {
    acceleration: number;
    brake: number;
    boost: number;
}

const toInt16 = (value: number): number => (value << 16) >> 16;

/**
 * Retail hover speed step 0x515ED0: the target fraction T times
 * Rules->HoverBoost (+0x5D8) when the next two path steps share one direction,
 * else times 1.0, capped at 1.0 (dbl_7E1718, asm 494940-494965).
 */
export function hoverSpeedFraction(target: number, straight: boolean, boost: number): number {
    return Math.min(X87Chop.mul(straight ? boost : 1, target), 1);
}

/**
 * The facing retail derives from a map offset (asm 494760-494773): trunc((CalcAngle(-dy,
 * dx) - pi/2) x -65534/2pi), stored as a 16-bit word. North is 0 and the value grows
 * clockwise. CalcAngle is the table arctangent, so the eight compass bearings read 0,
 * 8315, 16383, 24451, 32767, -24454, -16383 and -8315: a diagonal is 44.32 degrees off its
 * east-west axis and 45.68 off north-south.
 */
export function hoverFacing(dx: number, dy: number): number {
    return toInt16(Math.trunc(X87Chop.mul(X87Chop.sub(retailAtan2(-dy, dx), HALF_PI), FACING_PER_RADIAN)));
}

/**
 * The gate of the speed step (asm 494794-494821): a powered hover whose movement heading
 * is at most 0x2000 facings off the bearing to the waypoint.
 */
export function hoverGateOpen(powered: boolean, heading: number, bearing: number): boolean {
    return powered && Math.abs(toInt16(heading - bearing)) <= GATE_FACING;
}

/**
 * The target fraction T of the speed step (asm 494823-494935): 0 behind a closed gate,
 * 0.5 less than 256 leptons from the Destination, else 1.0. The distance is the 3D one,
 * `heightAbove` being the unit's Z over the Destination's ground, so a hover 90 leptons
 * up reads "near" about 240 flat leptons out. Retail truncates Math::Sqrt of the squared
 * distance and tests it against 256 (asm 494904-494908). Math::Sqrt 0x4CAC40 (asm
 * 354028-354072) is not the x87 fsqrt: it stores the argument as a float32, halves the
 * unbiased exponent, and takes the mantissa from the table dword_8650BC, indexed by the top
 * mantissa bits and the exponent's parity. So a square of 65536 or more (exponent 16 up)
 * roots to 2^8 or more, and the squared test agrees there whatever the table holds.
 * ceiling: below 65536 (exponent 15 down) the root stays under 256 only if every table
 * entry is a bare mantissa below 0x800000. The table is filled at run time and that is
 * assumed, not read; an entry that carried into the exponent would read 256 one square
 * early. Upgrade path: dump dword_8650BC from a running gamemd.exe.
 */
export function hoverTargetFraction(gateOpen: boolean, flatDistance: number, heightAbove: number): number {
    if (!gateOpen) {
        return 0;
    }
    return flatDistance * flatDistance + heightAbove * heightAbove < NEAR_DESTINATION_SQUARED ? 0.5 : 1;
}

/**
 * The speed fraction V after one frame (asm 494967-495007), D being min(B x T, 1).
 * D above V: V rises by 1 / (HoverAcceleration x 900), up to D. D below V: V falls by
 * 1 / (HoverBrake x 900) and stops at 0, not at D, so a brake may pass D by one step.
 */
export function hoverSpeedStep(speed: number, desired: number, acceleration: number, brake: number): number {
    if (desired > speed) {
        speed = X87Chop.add(X87Chop.div(1, X87Chop.mul(acceleration, FRAMES_PER_MINUTE)), speed);
        if (!(speed < desired)) {
            speed = desired;
        }
    }
    if (desired < speed) {
        speed = X87Chop.sub(speed, X87Chop.div(1, X87Chop.mul(brake, FRAMES_PER_MINUTE)));
        if (speed <= 0) {
            speed = 0;
        }
    }
    return speed;
}

/**
 * The base Powered flag of the hover locomotor (LocomotionClass +0x10, read by
 * Is_Powered 0x55A930). The stock caller of Power_Off (0x516BF0) is TechnoClass::Deactivate
 * 0x70FC90 (at 0x70FD02), which HouseClass 0x5025F0 calls for every unit of the type a
 * lost PowersUnit building powered: the Robot Tank without its Robot Control Centre.
 *
 * ceiling: the other four Power_Off call sites are not mapped. The EMP pulse (0x4C57D5)
 * and the ion storm test (0x4D71F3, IonSensitivesShouldBeOffline) have no stock trigger
 * in Yuri's Revenge; the building mission at 0x44C23A and the unit code at 0x73A521 are
 * unread. Upgrade path: a Powered flag on the unit that those paths clear.
 * ceiling: Power_Off also starts a spin of Random(20..30) facings per frame that decays
 * by one a frame; where the spin ends over water with the unit less than one level up,
 * the Process tail makes the unit's virtual call +0xEC (gamemd.exe.c:233856-233892),
 * which was not read and may be the sinking. Neither is ported. Upgrade path: gap row
 * 4.19c.
 */
export function isHoverPowered(unit: any): boolean {
    return !unit.robotControlTrait?.isOffline();
}

/**
 * Retail FacingClass as the hover locomotor holds it at +0x30: a desired facing, the
 * facing the turn started from, and a frame timer. Set (0x4C9220) restarts the turn from
 * the current facing with a duration of |difference| / ROT frames; Current (0x4C93D0)
 * is desired - trunc(difference / duration) x frames left, all in 16-bit words.
 */
export class HoverHeading {
    private desired: number;
    private initial: number;
    private start: number;
    private duration: number = 0;
    private rot: number;
    /** `rot` is the FacingClass rate, facings per frame: min(ROT, 127) x 256. */
    constructor(rot: number, facing: number, now: number) {
        this.rot = rot;
        this.desired = facing;
        this.initial = facing;
        this.start = now;
    }
    current(now: number): number {
        if (this.rot > 0) {
            const elapsed = now - this.start;
            const left = elapsed >= this.duration ? 0 : this.duration - elapsed;
            if (left) {
                const difference = toInt16(this.desired - this.initial);
                const steps = toInt16(Math.trunc(Math.abs(difference) / this.rot));
                if (steps > 0) {
                    return toInt16(this.desired - Math.trunc(difference / steps) * left);
                }
            }
        }
        return this.desired;
    }
    setDesired(facing: number, now: number): void {
        if (this.desired === facing) {
            return;
        }
        this.initial = this.current(now);
        this.desired = facing;
        if (this.rot > 0) {
            this.start = now;
            this.duration = Math.trunc(Math.abs(toInt16(facing - this.initial)) / this.rot);
        }
    }
}

/**
 * The hover locomotor's speed: retail HoverLocomotionClass speed step 0x515ED0, which
 * Process 0x514310 runs first on every frame of a move.
 *
 * 1. The movement heading (+0x30) turns to the bearing of the waypoint at twice the
 *    type's ROT: Link_To_Object builds it with `ROT << 1` (asm 491524-491528), where
 *    UnitClass builds the body facing with ROT (asm 1415046-1415053).
 * 2. T: hoverGateOpen and hoverTargetFraction. The heading is read after the new bearing
 *    is set, so the frame a bearing changes still reads the old heading.
 * 3. V: hoverSpeedStep toward D = hoverSpeedFraction(T, straight run, HoverBoost).
 * 4. With T above 0 the body takes a new desired facing: the bearing of the waypoint
 *    moved one cell on along the next path step (asm 495009-495066). Behind a closed gate
 *    the body is not asked to turn.
 * 5. The frame moves trunc(trunc(speed) x V) leptons (Process, gamemd.exe.c:233636-233639).
 *
 * ceiling: the unit moves straight to the waypoint and lands on it. Retail moves along
 * the heading (gamemd.exe.c:233818-233826) and stops within one step of the waypoint, so
 * a hover there drifts on its old course while the heading comes round, and its bearings
 * are not the eight compass ones this port produces. Upgrade path: gap row 4.19b.
 * ceiling: V and the heading start anew with each locomotor, V at 0 and the heading at
 * the body facing. Retail keeps its locomotor for the life of the unit and writes V = 0
 * only where a path step is refused (0x514F70, Process 0x514310), so a unit that arrived
 * at V = 0.5 starts its next move from 0.5, and a new unit's heading starts at north. A
 * move that follows another without an idle frame keeps both here too. Upgrade path:
 * keep V and the heading on the unit; it needs the heading-driven movement first, since
 * a leftover V with a closed gate moves the unit along the heading.
 * ceiling: a refused path step does not zero V here; MoveTask re-plans without telling
 * the locomotor. Upgrade path: a hook from MoveTask's blocked branches.
 * ceiling: no push flag. Retail's Push (0x516E10) sets locomotor +0x70, which snaps the
 * heading, opens the gate and writes V = 1.0. Upgrade path: port it with the hover Push.
 * ceiling: the body turns one FacingUtil step per tick of the move and stops with the
 * move; retail's FacingClass finishes its turn on its own timer. Upgrade path: a facing
 * timer on the unit.
 * ceiling: the arrival test is `distance <= step`, or less than one lepton left.
 * Retail's is `step >= trunc(Math::Sqrt(distance squared))` with its table root.
 * Upgrade path: port Math::Sqrt 0x4CAC40 with the heading-driven movement.
 */
export class HoverLocomotor {
    private game: any;
    private hoverRules: HoverRules;
    /** Retail locomotor +0x50, V: the fraction of the speed in use. */
    private speedFraction: number = 0;
    /** Retail locomotor +0x48, T. */
    private targetFraction: number = 0;
    private heading?: HoverHeading;
    /** The body's desired facing in degrees; undefined until the gate first opens. */
    private bodyFacing?: number;
    /** The game tick of the last speed step; MoveTask calls tick() again in the tick a waypoint is reached. */
    private stepTick: number | undefined;
    private carryOverDistance: number = 0;
    /** The two path steps after the current waypoint share one direction (retail PathDirections[0] == [1]). */
    private straightRun: boolean = false;
    /** Retail PathDirections[0]: the path step after the current waypoint, in cells. */
    private pathStep?: Vector2;
    constructor(game: any) {
        this.game = game;
        this.hoverRules = game.rules.general.hover;
    }
    /** The path step after the waypoint the unit is heading to; the height spring looks one cell on along it. */
    get nextPathStep(): Vector2 | undefined {
        return this.pathStep;
    }
    selectNextWaypoint(unit: any, waypoints: any[]): any {
        // The path is target-first and per tile, so the waypoint is the last
        // node and the two steps after it run toward the front of the array.
        const n = waypoints.length;
        this.straightRun = n >= 3 &&
            waypoints[n - 2].tile.rx - waypoints[n - 1].tile.rx === waypoints[n - 3].tile.rx - waypoints[n - 2].tile.rx &&
            waypoints[n - 2].tile.ry - waypoints[n - 1].tile.ry === waypoints[n - 3].tile.ry - waypoints[n - 2].tile.ry;
        this.pathStep = n >= 2
            ? new Vector2(waypoints[n - 2].tile.rx - waypoints[n - 1].tile.rx, waypoints[n - 2].tile.ry - waypoints[n - 1].tile.ry)
            : undefined;
        return waypoints[n - 1];
    }
    onNewWaypoint(_unit: any, _target: Vector2, _destination?: Vector2): undefined {
        return undefined;
    }
    /**
     * `destination` is the end of the move (retail locomotor +0x18). `isStopping` is
     * MoveTask's cancel in progress: retail Stop_Moving (0x516320) clears the Destination,
     * and the speed step then measures to the waypoint instead (asm 494823-494856).
     */
    tick(unit: any, target: Vector2, destination?: Vector2, _lastLeg?: boolean, isStopping: boolean = false): {
        distance: Vector3;
        done: boolean;
    } {
        const position = unit.position.getMapPosition();
        const toTarget = target.clone().sub(position);
        const distance = toTarget.length();
        const now = this.game.currentTick;
        const firstCall = this.stepTick !== now;
        let step = this.carryOverDistance;
        if (firstCall) {
            this.stepTick = now;
            this.stepSpeed(unit, position, target, toTarget, isStopping || !destination ? target : destination, now);
            step = Math.trunc(X87Chop.mul(Math.trunc(unit.moveTrait.baseSpeed), this.speedFraction));
        }
        // A step of 0 leaves the unit short of the waypoint: `done` reads the distance, not the step.
        const done = distance <= step || distance < 1;
        const moveVector = toTarget.clone().setLength(done ? distance : step);
        const velocity = moveVector.clone();
        if (!firstCall) {
            velocity.add(Coords.vecWorldToGround(unit.moveTrait.velocity));
        }
        unit.moveTrait.velocity.set(velocity.x, 0, velocity.y);
        this.carryOverDistance = done ? Math.max(0, step - distance) : 0;
        return { distance: new Vector3(moveVector.x, 0, moveVector.y), done };
    }
    private stepSpeed(unit: any, position: Vector2, target: Vector2, toTarget: Vector2, measured: Vector2, now: number): void {
        const bearing = hoverFacing(toTarget.x, toTarget.y);
        if (!this.heading) {
            // rules.rot is degrees per tick, ROT x 360 / 256 (ObjectRules.iniRotToDegsPerTick).
            const rot = Math.min(2 * Math.round((unit.rules.rot * 256) / 360), MAX_ROT) << 8;
            this.heading = new HoverHeading(rot, toInt16(Math.round((-unit.direction * 65536) / 360)), now);
        }
        this.heading.setDesired(bearing, now);
        // Hover Is_Powered 0x516C70: the base flag, or any height above the floor.
        const powered = isHoverPowered(unit) || this.heightAboveFloor(unit) > 0;
        this.targetFraction = hoverTargetFraction(hoverGateOpen(powered, this.heading.current(now), bearing), measured.clone().sub(position).length(), this.heightAboveGround(unit, measured));
        this.speedFraction = hoverSpeedStep(this.speedFraction, hoverSpeedFraction(this.targetFraction, this.straightRun, this.hoverRules.boost), this.hoverRules.acceleration, this.hoverRules.brake);
        if (this.targetFraction > 0) {
            const ahead = target.clone().sub(position);
            if (this.pathStep) {
                ahead.add(this.pathStep.clone().multiplyScalar(Coords.LEPTONS_PER_TILE));
            }
            if (ahead.x || ahead.y) {
                this.bodyFacing = FacingUtil.fromMapCoords(ahead);
            }
        }
        if (this.bodyFacing !== undefined) {
            unit.direction = FacingUtil.tick(unit.direction, this.bodyFacing, unit.rules.rot).facing;
        }
    }
    /** The unit's height over its own floor, in levels. */
    private heightAboveFloor(unit: any): number {
        const bridge = unit.onBridge ? this.game.map.tileOccupation.getBridgeOnTile(unit.tile) : undefined;
        return unit.position.tileElevation - (bridge?.tileElevation ?? 0);
    }
    /**
     * The unit's Z over the ground of `point`, in leptons. Retail Move_To (0x514D90,
     * gamemd.exe.c:234022-234030) stores Cell::GetGroundHeight of the Destination as its
     * Z and adds the bridge height where that cell holds a bridge, whichever layer the
     * unit is on.
     */
    private heightAboveGround(unit: any, point: Vector2): number {
        const cell = new Vector2(point.x / Coords.LEPTONS_PER_TILE, point.y / Coords.LEPTONS_PER_TILE);
        const tile = this.game.map.tiles.getByMapCoords(Math.floor(cell.x), Math.floor(cell.y));
        if (!tile) {
            return 0;
        }
        const bridge = this.game.map.tileOccupation.getBridgeOnTile(tile);
        const ground = tile.z + rampHeightAt(cell.x - tile.rx, cell.y - tile.ry, tile.rampType) + (bridge?.tileElevation ?? 0);
        return unit.position.worldPosition.y - Coords.tileHeightToWorld(ground);
    }
}
