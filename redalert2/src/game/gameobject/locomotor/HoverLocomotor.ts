import { allowOffMap } from '@/game/gameobject/allowOffMap';
import { Coords } from "@/game/Coords";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { crushesAllWalls } from "@/game/gameobject/unit/crush";
import { retailAtan2 } from "@/game/math/RetailAtan";
import { retailCos, retailSin } from "@/game/math/RetailSin";
import { X87Chop } from "@/game/math/X87Chop";
import { Vector2 } from "@/game/math/Vector2";
import { Vector3 } from "@/game/math/Vector3";
import { rampHeightAt } from "@/game/theater/rampHeights";

/** dbl_7E2820. */
const HALF_PI = 1.5707963267948966;
/** dbl_7E2818: -65534 / 2pi, radians to facing units. */
const FACING_PER_RADIAN = -10430.060040584269;
/** dbl_7E2810: -2pi / 65534, facing units to radians (bits 0xBF19222D989F5E57). */
const RADIANS_PER_FACING = -9.587672516830327e-05;
/** The facing the movement vector counts its angle from (asm 492569): due east. */
const EAST_FACING = 0x3fff;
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
 * The part of retail's HoverLocomotionClass that outlives a move. Retail keeps one
 * locomotor for the life of the unit, so V (+0x50) and the movement heading (+0x30) carry
 * from one move to the next: Move_To 0x514D90 writes only T = 1.0 (gamemd.exe.c:234069),
 * and a hover that stands runs no speed step. MoveTrait drops the locomotor of an idle
 * unit and MoveTask builds a new one per order, so this state lives on the MoveTrait
 * (`hoverMotion`), as `jumpjetWobblePhase` does.
 */
export class HoverMotion {
    /** Retail locomotor +0x50, V: the fraction of the speed in use. */
    speedFraction: number = 0;
    /**
     * Retail locomotor +0x30, the movement heading. Link_To_Object 0x513CB0 builds it as
     * FacingClass(ROT << 1) (asm 491524-491528), whose constructor 0x4C91E0 stores the
     * facing 0, north (asm 350482-350505). The Unlimbo slot of the hover vtable
     * (0x7EACFC + 0x50) is the empty base stub 0x55AC20 (`retn 4`), so nothing turns the
     * heading of a new unit to its body: it starts at north.
     */
    readonly heading: HoverHeading;
    /** The game tick of the last Process 0x514310; it runs once a frame. */
    stepTick: number | undefined;
    /** `rot` is the FacingClass rate, facings per frame: min(2 x ROT, 127) x 256. */
    constructor(rot: number, now: number) {
        this.heading = new HoverHeading(rot, 0, now);
    }
    /**
     * A refused step. Retail writes V = T = 0 where the path step 0x514F70 is refused
     * (Process, asm 492492 and 492681, and the refusal branches of 0x514F70 itself). T
     * is not kept here: the speed step writes it before it reads it.
     */
    refuse(): void {
        this.speedFraction = 0;
    }
}

/** The hover state of `unit`, made on first use: V = 0 and the heading at north. */
export function hoverMotionOf(unit: any, now: number): HoverMotion {
    // rules.rot is degrees per tick, ROT x 360 / 256 (ObjectRules.iniRotToDegsPerTick).
    return (unit.moveTrait.hoverMotion ??= new HoverMotion(Math.min(2 * Math.round((unit.rules.rot * 256) / 360), MAX_ROT) << 8, now));
}

/**
 * trunc(sqrt(squared)) with no rounding of the root: Math.sqrt gives the estimate and
 * whole steps settle it, so an exact square never reads one low.
 */
function truncatedRoot(squared: number): number {
    let root = Math.floor(Math.sqrt(squared));
    while (root * root > squared) {
        root--;
    }
    while ((root + 1) * (root + 1) <= squared) {
        root++;
    }
    return root;
}

/**
 * The map position after one frame of `step` leptons along `heading` (Process 0x514310,
 * asm 492566-492589, gamemd.exe.c:233801-233810):
 *   a  = (heading - 0x3FFF) x dbl_7E2810, stored as a double;
 *   Y' = RoundToInt(Y - Math::SinCos(a) x step);
 *   X' = RoundToInt(Math::ArcTan2(a) x step + X), 0x4CAD00 being the table cosine.
 * RoundToInt truncates, and the x87 rounds toward zero. So the two `fsin` artefacts of
 * the table move the unit: due west (heading -16383) reads a sine of 1.2e-16 and loses
 * one lepton of Y a frame, and due south (32767) reads a cosine of -2.4e-16 and loses one
 * lepton of X a frame, until the bearing of the waypoint turns the heading off the axis.
 */
export function hoverHeadingStep(x: number, y: number, heading: number, step: number): { x: number; y: number } {
    const angle = X87Chop.mul(heading - EAST_FACING, RADIANS_PER_FACING);
    return {
        x: Math.trunc(X87Chop.add(X87Chop.mul(retailCos(angle), step), x)),
        y: Math.trunc(X87Chop.sub(y, X87Chop.mul(retailSin(angle), step))),
    };
}

/**
 * The hover locomotor: retail HoverLocomotionClass::Process 0x514310, one frame of a move.
 *
 * 1. The speed step 0x515ED0 runs first (asm 492139). The movement heading (+0x30)
 *    turns to the bearing of the waypoint at twice the type's ROT: Link_To_Object builds
 *    it with `ROT << 1` (asm 491524-491528), where UnitClass builds the body facing with
 *    ROT (asm 1415046-1415053).
 * 2. T: hoverGateOpen and hoverTargetFraction. The heading is read after the new bearing
 *    is set, so the frame a bearing changes still reads the old heading.
 * 3. V: hoverSpeedStep toward D = hoverSpeedFraction(T, straight run, HoverBoost). V
 *    and the heading are the unit's HoverMotion: a move starts with what the last one
 *    left (SPEC-LOCO-39).
 * 4. With T above 0 the body takes a new desired facing: the bearing of the waypoint
 *    moved one cell on along the next path step (asm 495009-495066). Behind a closed gate
 *    the body is not asked to turn.
 * 5. step = trunc(trunc(speed) x V) (asm 492159-492163).
 * 6. The waypoint is reached where step >= trunc(sqrt(dx^2 + dy^2)), measured before the
 *    frame moves (gamemd.exe.c:233667-233673). Nothing pulls the unit onto the waypoint.
 * 7. With step above 0 the frame moves the whole step along the heading, the arrival
 *    frame too (hoverHeadingStep, gamemd.exe.c:233758-233822). So the unit passes the
 *    waypoint by 0..step leptons, and a hover whose heading is off its bearing drifts on
 *    its old course while V brakes behind the closed gate.
 *
 * ceiling: a step that ends on a cell the unit cannot enter is refused, and beside a
 * diagonal path step it is let through or held at the edge of the unit's cell
 * (stepRefused). Retail's cell change runs no test of the new cell (asm 492626-492672).
 * ceiling: the next waypoint is the next cell of MoveTask's path. Retail's path step
 * 0x514F70 takes the centre of the cell next to the unit's current cell along
 * PathDirections[0] (gamemd.exe.c:234326-234340). The two are one cell while the unit
 * reaches a waypoint inside that waypoint's cell, which holds for 2 x step < 128: every
 * stock hover (Speed 6 and 10, 15 and 25 leptons). Upgrade path: MoveTask picks the
 * waypoint from the unit's cell.
 * ceiling: a refused path step still moves the unit in the frame it reached the
 * waypoint. Retail skips the movement of that frame (the jump to loc_514A21, asm
 * 492672-492681). Here MoveTask finds the refusal after it applied the step, and V goes
 * to 0 on the MoveTrait tick that follows. Upgrade path: MoveTask asks for the next cell
 * before it applies the step.
 * ceiling: the branch for a step of 0 with the heading exactly on the bearing is not
 * ported (gamemd.exe.c:233646-233666): it writes T = 1.0 and runs the path step. Upgrade
 * path: port it with the retail path step.
 * ceiling: no push flag. Retail's Push (0x516E10) sets locomotor +0x70, which snaps the
 * heading, opens the gate and writes V = 1.0. Upgrade path: port it with the hover Push.
 * ceiling: the body turns one FacingUtil step per tick of the move and stops with the
 * move; retail's FacingClass finishes its turn on its own timer. Upgrade path: a facing
 * timer on the unit.
 * ceiling: the arrival test takes the exact root. Retail's Math::Sqrt 0x4CAC40 is a
 * table root (hoverTargetFraction), which may read one lepton off. Upgrade path: port
 * Math::Sqrt 0x4CAC40.
 */
export class HoverLocomotor {
    private game: any;
    private hoverRules: HoverRules;
    /** Retail locomotor +0x48, T. */
    private targetFraction: number = 0;
    /** The body's desired facing in degrees; undefined until the gate first opens. */
    private bodyFacing?: number;
    /** The two path steps after the current waypoint share one direction (retail PathDirections[0] == [1]). */
    private straightRun: boolean = false;
    /** Retail PathDirections[0]: the path step after the current waypoint, in cells. */
    private pathStep?: Vector2;
    /**
     * MoveTask reads this where the unit changes cell: a cell that is not on the path
     * gets no crush pass and no crate pass (MoveTrait.handleTileChange, `offPath`).
     */
    readonly crushesOnPathOnly: boolean = true;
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
     *
     * MoveTask calls tick() again in the game tick a waypoint is reached, and a new order
     * may start its own MoveTask in a tick the old one already moved in. Process runs
     * once a frame, so every call after the first moves nothing and reaches nothing.
     */
    tick(unit: any, target: Vector2, destination?: Vector2, _lastLeg?: boolean, isStopping: boolean = false): {
        distance: Vector3;
        done: boolean;
    } {
        const now = this.game.currentTick;
        const motion = hoverMotionOf(unit, now);
        const distance = new Vector3();
        if (motion.stepTick === now) {
            return { distance, done: false };
        }
        motion.stepTick = now;
        const position = unit.position.getMapPosition();
        const toTarget = target.clone().sub(position);
        this.stepSpeed(unit, motion, position, target, toTarget, isStopping || !destination ? target : destination, now);
        const step = Math.trunc(X87Chop.mul(Math.trunc(unit.moveTrait.baseSpeed), motion.speedFraction));
        const done = step >= truncatedRoot(toTarget.x * toTarget.x + toTarget.y * toTarget.y);
        if (step > 0) {
            const next = hoverHeadingStep(position.x, position.y, motion.heading.current(now), step);
            if (this.stepRefused(unit, next, target)) {
                motion.refuse();
            }
            else {
                distance.set(next.x - position.x, 0, next.y - position.y);
            }
        }
        unit.moveTrait.velocity.copy(distance);
        return { distance, done };
    }
    /**
     * Whether the frame's step may not end at `next`. A refused step leaves the unit in
     * place with V = 0. Two cells are never refused:
     * - the unit's own cell;
     * - the cell of the waypoint: MoveTask cleared it, with the building link of a unit
     *   that leaves its factory.
     * A cell the map does not have is always refused. Any other cell must be one the
     * pathfinder would link to the unit's cell: at a level it links (levelRefused) and
     * passable for the unit. A cell that shares an edge with both the unit's cell and
     * the waypoint's is the exception, in two forms.
     *
     * 1. The corner cell: the unit's cell and the waypoint's are diagonal, and this is
     *    one of the two cells the path step passes between. The pathfinder links two
     *    diagonal cells whatever stands in those two and whatever their level
     *    (Terrain.connectTiles), and the bearing of the waypoint leads the unit through
     *    the corner of one of them. A refusal there repeats for ever: V starts again
     *    from 0 on the same bearing. So the corner cell is open whatever stands in it.
     *    At a level the pathfinder does not link (a cliff, the water beside a bridge
     *    deck) it is not entered and not refused: the end of the step moves to the
     *    nearest lepton of the unit's own cell, in place in `next`, and V stays. The
     *    unit runs along the edge of its cell until a step ends in the other corner
     *    cell or in the cell of the waypoint.
     * 2. The cell between: the waypoint is two cells on in a straight line, which takes
     *    a unit that ran wide of its path. It is open whatever stands in it and
     *    whatever its level.
     *
     * ceiling: retail has none of these tests. Its cell change lifts the occupation mark,
     * sets the unit's OnBridge (+0x8C) by the flag 0x100 of the new cell and places the
     * mark there (asm 492626-492672), so a retail hover cuts through whatever its
     * heading crosses. Here a unit left in a closed cell gets its next path from the
     * pathfinder, which links nothing to a cell 2 levels off. Upgrade path: let every
     * step through once MoveTask can route a hover out of a cell it may not stand in.
     * ceiling: the run along the edge of the cell (form 1) has no retail source: a
     * retail hover crosses the corner of the cliff. It stands in place of a refusal,
     * which trapped 12122 of 26400 measured starts on cliff and bridge corners. The run
     * trapped none (task 5.4zj, fix R2). Upgrade path: the same as above.
     * ceiling: the cell between (form 2) is still entered at any level, so a hover may
     * cross a cliff top there: 35 of the 26400 starts, each a Robot Tank at full speed
     * headed away from its waypoint, 11 frames each. Held at the edge or refused, those
     * 35 never arrive: the waypoint lies straight behind the cliff. Upgrade path:
     * MoveTask plans again from the unit's own cell where the unit ran wide.
     * ceiling: a refusal can still repeat for ever where the unit stands two cells from
     * its waypoint, not in line with it, and a closed cell lies on the bearing. That
     * takes a hover faster than stock that runs wide on a turn of 135 degrees: 10 of
     * 1500 fuzzed paths at 30 leptons a frame, none of 9000 at the stock 15 and 25.
     * Upgrade path: the same replan.
     */
    private stepRefused(unit: any, next: { x: number; y: number }, target: Vector2): boolean {
        const rx = Math.floor(next.x / Coords.LEPTONS_PER_TILE);
        const ry = Math.floor(next.y / Coords.LEPTONS_PER_TILE);
        const from = unit.tile;
        if (rx === from.rx && ry === from.ry) {
            return false;
        }
        const waypointX = Math.floor(target.x / Coords.LEPTONS_PER_TILE);
        const waypointY = Math.floor(target.y / Coords.LEPTONS_PER_TILE);
        if (rx === waypointX && ry === waypointY) {
            return false;
        }
        // A cell the map does not have comes first: ObjectPosition throws on a move there.
        // ceiling: an off-map corner of a diagonal step is refused, not clamped, so a
        // course through it repeats the refusal (the trap the corner rule removes
        // elsewhere). The map border lies outside the playable area; clamping as below
        // would close it.
        const map = this.game.map;
        const tile = map.tiles.getByMapCoords(rx, ry);
        if (!tile) {
            return true;
        }
        const bridge = this.bridgeOffPath(unit, tile);
        const offLevel = this.levelRefused(unit, from, tile, bridge);
        if (Math.abs(rx - from.rx) + Math.abs(ry - from.ry) === 1 && Math.abs(rx - waypointX) + Math.abs(ry - waypointY) === 1) {
            if (offLevel && from.rx !== waypointX && from.ry !== waypointY) {
                const west = from.rx * Coords.LEPTONS_PER_TILE;
                const north = from.ry * Coords.LEPTONS_PER_TILE;
                next.x = Math.min(Math.max(next.x, west), west + Coords.LEPTONS_PER_TILE - 1);
                next.y = Math.min(Math.max(next.y, north), north + Coords.LEPTONS_PER_TILE - 1);
            }
            return false;
        }
        return offLevel || !map.terrain.getPassableSpeed(tile, unit.rules.speedType, unit.isInfantry(), !!bridge, [], false, crushesAllWalls(unit.rules.movementZone), allowOffMap(unit, this.game.map));
    }
    /**
     * The deck the unit would stand on in `tile`, a cell off its path: MoveTask puts a
     * unit on the deck there only where it leaves a deck or heads for a waypoint on one.
     */
    private bridgeOffPath(unit: any, tile: any): any {
        return unit.onBridge || unit.moveTrait.currentWaypoint?.onBridge ? this.game.map.tileOccupation.getBridgeOnTile(tile) : undefined;
    }
    /**
     * Whether `tile` is at a level the pathfinder does not link to the unit's: more
     * than one level off, or any level off where a bridge deck is one of the two
     * (Terrain.connectTiles). `bridge` is the deck the unit would stand on in `tile`.
     * ceiling: connectTiles also links a ground cell under a deck only at the same
     * height; here a hover off any deck may swing into such a cell one level off
     * (bridge undefined). The pathfinder still links that cell outward at +-1, so
     * nothing traps the unit; comparing ground to ground with gap 0 when the tile
     * has a deck would close it.
     */
    private levelRefused(unit: any, from: any, tile: any, bridge: any): boolean {
        const deck = unit.onBridge ? this.game.map.tileOccupation.getBridgeOnTile(from) : undefined;
        const gap = Math.abs(from.z + (deck?.tileElevation ?? 0) - (tile.z + (bridge?.tileElevation ?? 0)));
        return gap > (deck || bridge ? 0 : 1);
    }
    private stepSpeed(unit: any, motion: HoverMotion, position: Vector2, target: Vector2, toTarget: Vector2, measured: Vector2, now: number): void {
        const bearing = hoverFacing(toTarget.x, toTarget.y);
        motion.heading.setDesired(bearing, now);
        // Hover Is_Powered 0x516C70: the base flag, or any height above the floor.
        const powered = isHoverPowered(unit) || this.heightAboveFloor(unit) > 0;
        this.targetFraction = hoverTargetFraction(hoverGateOpen(powered, motion.heading.current(now), bearing), measured.clone().sub(position).length(), this.heightAboveGround(unit, measured));
        motion.speedFraction = hoverSpeedStep(motion.speedFraction, hoverSpeedFraction(this.targetFraction, this.straightRun, this.hoverRules.boost), this.hoverRules.acceleration, this.hoverRules.brake);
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
