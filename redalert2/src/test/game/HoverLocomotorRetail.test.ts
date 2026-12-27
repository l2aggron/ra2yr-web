import { describe, expect, test } from 'bun:test';
// MoveTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { IniSection } from '@/data/IniSection';
import { ObjectType } from '@/engine/type/ObjectType';
import { TerrainType } from '@/engine/type/TerrainType';
import { HoverHeading, HoverLocomotor, hoverFacing, hoverGateOpen, hoverHeadingStep, hoverMotionOf, hoverSpeedFraction, hoverSpeedStep, hoverTargetFraction } from '@/game/gameobject/locomotor/HoverLocomotor';
import { HoverRules } from '@/game/rules/general/HoverRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { MoveResult, MoveState, MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Terrain } from '@/game/map/Terrain';
import { TileCollection } from '@/game/map/TileCollection';
import { TileOccupation } from '@/game/map/TileOccupation';
import { LandType } from '@/game/type/LandType';
import { LocomotorType } from '@/game/type/LocomotorType';
import { SpeedType } from '@/game/type/SpeedType';
import { Coords } from '@/game/Coords';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Tasks yr-hover-boost, yr-hover-spring-and-ramp and yr-hover-heading-motion.
// Retail's hover speed step 0x515ED0 (called from Hover Process 0x514310) turns
// the movement heading to the waypoint at 2 x ROT, takes the target fraction T
// (0 behind the 45 degree gate, 0.5 within 256 leptons of the Destination, else
// 1.0), multiplies it by Rules->HoverBoost (+0x5D8) only when PathDirections[0]
// != -1 and equals PathDirections[1] (asm 494940-494953), caps the product at
// 1.0 (dbl_7E1718, asm 494957-494965), and walks the speed fraction V to it.
// The frame then moves step = trunc(trunc(speed) x V) leptons along the
// movement heading, not toward the waypoint (Process, asm 492566-492589). Stock
// values: rulesmd.ini [General] 349-354; the ini keys hold float32 values.

const TILE = Coords.LEPTONS_PER_TILE;
const BASE_SPEED = 20;
/** SAPC: Speed=6 is 256 x 6 / 100 leptons per tick, ROT=5 is 5 x 360 / 256 degrees per tick. */
const SAPC = { baseSpeed: 15.36, rot: 7.03125 };
const STOCK = {
    acceleration: Math.fround(0.02),
    brake: Math.fround(0.03),
    boost: 1.5,
};
/** The bearings hoverFacing gives for the four axes. */
const NORTH = 0;
const EAST = 16383;
const WEST = -16383;
/** The map is MAP x MAP cells; a cell outside it does not exist. */
const MAP = 40;

/** Stock [General] hover keys, verbatim from retail rulesmd.ini:349-354. */
function stockGeneral(overrides: Record<string, string> = {}): IniSection {
    return new IniSection('General').fromJson({
        HoverHeight: '120',
        HoverDampen: '40%',
        HoverBob: '.04',
        HoverBoost: '150%',
        HoverAcceleration: '.02',
        HoverBrake: '.03',
        ...overrides,
    });
}

/** Accelerates to the cap in one tick, so a 1-tile segment always shows its peak. */
function instantRules(boost: number): any {
    return { acceleration: 0.0001, brake: 0.03, boost };
}

interface Move {
    /** The displacement tick() returned. */
    dx: number;
    dy: number;
    length: number;
    /** The position after the displacement. */
    x: number;
    y: number;
    /** V after the call, and the step it gives; a call that is not the first of its game tick steps nothing. */
    v: number;
    step: number;
    straight: boolean;
    single: boolean;
    last: boolean;
    tick: number;
    /** 0 for the first tick() call of the game tick. */
    call: number;
    done: boolean;
    facing: number;
}

interface WorldOptions {
    baseSpeed?: number;
    /** The body facing at the start, in degrees. East, 270, by default. */
    direction?: number;
    /** ROT in degrees per tick, as TechnoRules holds it. */
    rot?: number;
    /** The unit's height over flat ground, in leptons. */
    height?: number;
    offline?: boolean;
    /** The cell the unit starts on, at its centre. */
    cell?: [number, number];
}

interface World {
    game: any;
    unit: any;
    pos: Vector2;
    /** Cells no unit may enter, as "rx,ry". */
    blocked: Set<string>;
    /** Cell levels other than 0, by "rx,ry". */
    levels: Map<string, number>;
    /** Cells inside the square that the map does not have, as "rx,ry": the rim of a real map is not straight. */
    missing: Set<string>;
}

/** A flat MAP x MAP map with one hover unit on it. The unit keeps its moveTrait across moves. */
function makeWorld(rules: any, options: WorldOptions = {}): World {
    const [cx, cy] = options.cell ?? [10, 10];
    const pos = new Vector2(cx * TILE + 128, cy * TILE + 128);
    const height = options.height ?? 0;
    const blocked = new Set<string>();
    const levels = new Map<string, number>();
    const missing = new Set<string>();
    const tileAt = (rx: number, ry: number) => rx < 0 || ry < 0 || rx >= MAP || ry >= MAP || missing.has(`${rx},${ry}`)
        ? undefined
        : { rx, ry, z: levels.get(`${rx},${ry}`) ?? 0, rampType: 0 };
    const game: any = {
        currentTick: 100,
        rules: { general: { hover: rules } },
        map: {
            tiles: { getByMapCoords: tileAt },
            isWithinBounds: () => true,
            tileOccupation: { getBridgeOnTile: () => undefined },
            terrain: { getPassableSpeed: (tile: any) => (blocked.has(`${tile.rx},${tile.ry}`) ? 0 : 1) },
        },
    };
    const unit: any = {
        direction: options.direction ?? 270,
        rules: { rot: options.rot ?? 10, speedType: SpeedType.Hover, movementZone: undefined },
        onBridge: false,
        isInfantry: () => false,
        robotControlTrait: { isOffline: () => !!options.offline },
        get tile() { return tileAt(Math.floor(pos.x / TILE), Math.floor(pos.y / TILE)); },
        position: {
            getMapPosition: () => pos.clone(),
            tileElevation: Coords.worldToTileHeight(height),
            worldPosition: { y: height },
        },
        moveTrait: { baseSpeed: options.baseSpeed ?? BASE_SPEED, velocity: new Vector3() },
    };
    return { game, unit, pos, blocked, levels, missing };
}

/**
 * Gives the unit the movement heading `facing`, as a hover whose last move ran that way:
 * the turn is asked for at tick 0 and is over long before the world's tick 100.
 */
function seedHeading(w: World, facing: number): void {
    hoverMotionOf(w.unit, 0).heading.setDesired(facing, 0);
}

const stepOf = (w: World): number => Math.trunc(Math.trunc(w.unit.moveTrait.baseSpeed) * hoverMotionOf(w.unit, w.game.currentTick).speedFraction);

/**
 * One order, driven the way MoveTask drives the locomotor: a new locomotor, a
 * target-first path from the unit's cell, the start tile popped, then for each
 * waypoint selectNextWaypoint -> onNewWaypoint -> tick until done -> splice,
 * and a reached waypoint calls tick() again in the same game tick. Each move
 * records whether the waypoint being flown to had two equal one-tile steps
 * after it (the oracle, computed here independently of the locomotor).
 * `maxTicks` game ticks pass, or fewer where the path ends.
 */
function runMove(w: World, steps: [number, number][], maxTicks: number = 2000, from?: [number, number]): Move[] {
    const { game, unit, pos } = w;
    // `from` is the cell the path starts on where the unit already stands in the cell of its first waypoint.
    const tiles = [from ? { rx: from[0], ry: from[1] } : { rx: Math.floor(pos.x / TILE), ry: Math.floor(pos.y / TILE) }];
    for (const [dx, dy] of steps) {
        const prev = tiles[tiles.length - 1];
        tiles.push({ rx: prev.rx + dx, ry: prev.ry + dy });
    }
    const path: any[] = tiles.map((tile) => ({ tile })).reverse();
    const destination = new Vector2(tiles[tiles.length - 1].rx * TILE + 128, tiles[tiles.length - 1].ry * TILE + 128);
    const locomotor = new HoverLocomotor(game);
    const moves: Move[] = [];
    path.pop();
    let waypoint: any;
    let target = new Vector2();
    let flags = { straight: false, single: false, last: false };
    const next = () => {
        waypoint = locomotor.selectNextWaypoint(unit, path);
        const i = path.indexOf(waypoint);
        const step = (a: any, b: any) => [b.tile.rx - a.tile.rx, b.tile.ry - a.tile.ry];
        flags = {
            straight: i >= 2 && step(path[i], path[i - 1]).join() === step(path[i - 1], path[i - 2]).join(),
            single: moves.length === 0 && path.length === 1,
            last: path.length === 1,
        };
        target = new Vector2(waypoint.tile.rx * TILE + 128, waypoint.tile.ry * TILE + 128);
        locomotor.onNewWaypoint(unit, target, destination);
    };
    next();
    for (let t = 0; t < maxTicks && path.length; t++, game.currentTick++) {
        for (let call = 0; call < 8 && path.length; call++) {
            const result = locomotor.tick(unit, target, destination);
            pos.add(new Vector2(result.distance.x, result.distance.z));
            moves.push({
                dx: result.distance.x,
                dy: result.distance.z,
                length: new Vector2(result.distance.x, result.distance.z).length(),
                x: pos.x,
                y: pos.y,
                v: hoverMotionOf(unit, game.currentTick).speedFraction,
                step: call === 0 ? stepOf(w) : 0,
                ...flags,
                tick: t,
                call,
                done: result.done,
                facing: unit.direction,
            });
            if (!result.done) {
                break;
            }
            path.splice(path.indexOf(waypoint));
            if (path.length) {
                next();
            }
        }
    }
    return moves;
}

/**
 * One order for a new unit whose movement heading already points along the first path step,
 * as it does for a hover that last moved that way. A hover that never moved heads north.
 */
function drive(rules: any, steps: [number, number][], options: WorldOptions & { maxTicks?: number } = {}): Move[] {
    const w = makeWorld(rules, { direction: FacingUtil.fromMapCoords(new Vector2(steps[0][0], steps[0][1])), ...options });
    seedHeading(w, hoverFacing(steps[0][0] * TILE, steps[0][1] * TILE));
    return runMove(w, steps, options.maxTicks);
}

/** The leptons moved in each game tick. The displacement is a pair of integers; along an axis its length is the step. */
function perTick(moves: Move[]): number[] {
    const out: number[] = [];
    for (const m of moves) {
        out[m.tick] = (out[m.tick] ?? 0) + m.length;
    }
    return out.map((length) => Math.round(length * 1e6) / 1e6);
}

const east = (n: number) => Array.from({ length: n }, () => [1, 0] as [number, number]);

/** The largest step, trunc(trunc(speed) x V), among the moves. */
const peak = (moves: Move[]) => Math.max(...moves.map((m) => m.step));

describe('HoverRules reads HoverBoost (RulesClass::LoadFromINI, Rules+0x5D8)', () => {
    test('AC-1 [General] HoverBoost=150% reads as 1.5', () => {
        expect(new HoverRules().readIni(stockGeneral()).boost).toBe(1.5);
    });
});

describe('hoverSpeedFraction = min(B x T, 1.0) (0x515ED0, asm 494940-494965)', () => {
    test('AC-2 a straight run multiplies the target fraction by HoverBoost', () => {
        expect(hoverSpeedFraction(0.5, true, 1.5)).toBe(0.75);
    });

    test('AC-3 without a straight run the boost factor is 1.0', () => {
        expect(hoverSpeedFraction(0.5, false, 1.5)).toBe(0.5);
        expect(hoverSpeedFraction(1, false, 0.5)).toBe(1);
    });

    test('AC-4 the boosted fraction caps at 1.0', () => {
        expect(hoverSpeedFraction(1, true, 1.5)).toBe(1);
    });
});

describe('the hover locomotor applies the boost per waypoint', () => {
    test('AC-4 stock rules, straight 6-tile path: no tick steps more than baseSpeed, and the cap is reached', () => {
        const moves = drive(new HoverRules().readIni(stockGeneral()), [[1, 0], [1, 0], [1, 0], [1, 0], [1, 0], [1, 0]]);
        expect(moves.some((m) => m.straight)).toBe(true);
        expect(peak(moves)).toBeLessThanOrEqual(BASE_SPEED);
        expect(peak(moves.filter((m) => m.straight))).toBe(BASE_SPEED);
        // Along the row the displacement is the step itself.
        expect(Math.max(...moves.map((m) => m.dx))).toBe(BASE_SPEED);
    });

    test('AC-5 HoverBoost=50% on a straight run peaks at 0.5 x baseSpeed', () => {
        const moves = drive(instantRules(0.5), Array.from({ length: 8 }, () => [1, 0] as [number, number]));
        const straight = moves.filter((m) => m.straight);
        expect(straight.length).toBeGreaterThan(0);
        expect(peak(straight)).toBe(0.5 * BASE_SPEED);
    });

    test('AC-5 a diagonal straight run is boosted too', () => {
        const moves = drive(instantRules(0.5), Array.from({ length: 8 }, () => [1, 1] as [number, number]));
        expect(peak(moves.filter((m) => m.straight))).toBe(0.5 * BASE_SPEED);
    });

    test('AC-6 HoverBoost=50% where the next two steps differ peaks at baseSpeed', () => {
        const zigzag = Array.from({ length: 8 }, (_, k) => (k % 2 ? [1, 1] : [1, 0]) as [number, number]);
        const moves = drive(instantRules(0.5), zigzag);
        expect(moves.every((m) => !m.straight)).toBe(true);
        const cruising = moves.filter((m) => !m.single && !m.last);
        expect(peak(cruising)).toBe(BASE_SPEED);
    });

    test('AC-3 the last straight-looking segment with one step left is not boosted', () => {
        const moves = drive(instantRules(0.5), Array.from({ length: 4 }, () => [1, 0] as [number, number]));
        const oneStepLeft = moves.filter((m) => !m.straight && !m.last && !m.single);
        expect(oneStepLeft.length).toBeGreaterThan(0);
        expect(peak(oneStepLeft)).toBe(BASE_SPEED);
    });
});

// Task yr-hover-spring-and-ramp from here on; the AC ids are that task's.

describe('the gate of the speed step: heading within 0x2000 of the bearing (0x515ED0, asm 494794-494821)', () => {
    test('AC-1 a heading more than 45 degrees off the bearing closes the gate, and T is 0', () => {
        expect(hoverGateOpen(true, 0, 0x2001)).toBe(false);
        expect(hoverGateOpen(true, 0, -0x2001)).toBe(false);
        expect(hoverGateOpen(true, 0x7000, -0x6fff)).toBe(false);
        expect(hoverTargetFraction(false, 1000, 0)).toBe(0);
        expect(hoverTargetFraction(false, 10, 0)).toBe(0);
    });

    test('AC-2 exactly 45 degrees (0x2000 facings) keeps the gate open, across the word wrap too', () => {
        expect(hoverGateOpen(true, 0, 0x2000)).toBe(true);
        expect(hoverGateOpen(true, 0, -0x2000)).toBe(true);
        expect(hoverGateOpen(true, 0x7000, -0x7000)).toBe(true);
        expect(hoverGateOpen(true, 0x7000, -0x8000)).toBe(true);
        expect(hoverTargetFraction(true, 1000, 0)).toBe(1);
    });

    test('AC-18 an unpowered hover has a closed gate whatever its heading', () => {
        expect(hoverGateOpen(false, 0, 0)).toBe(false);
    });

    test('the eight compass bearings as retail CalcAngle reads them: a diagonal is 44.32 degrees off east-west', () => {
        const bearings = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]
            .map(([dx, dy]) => hoverFacing(dx * 256, dy * 256));
        expect(bearings).toEqual([NORTH, 8315, EAST, 24451, 32767, -24454, WEST, -8315]);
        // East to a diagonal is inside the gate; north to a diagonal is 8315 facings, outside it.
        expect(hoverGateOpen(true, bearings[2], bearings[1])).toBe(true);
        expect(hoverGateOpen(true, bearings[0], bearings[1])).toBe(false);
    });

    test('the heading turns at 2 x ROT: SAPC ROT=5 opens the gate 9 frames into a half turn', () => {
        // Link_To_Object: FacingClass(ROT << 1), a rate of (2 x 5) << 8 = 2560 facings per frame.
        const westBearing = hoverFacing(-256, 0);
        const heading = new HoverHeading(2560, hoverFacing(256, 0), 0);
        heading.setDesired(westBearing, 0);
        const open: boolean[] = [];
        for (let frame = 0; frame <= 12; frame++) {
            open.push(hoverGateOpen(true, heading.current(frame), westBearing));
        }
        // 32766 facings in trunc(32766 / 2560) = 12 frames of 2730; 3 x 2730 = 8190 is inside the gate.
        expect(open.indexOf(true)).toBe(9);
        expect(heading.current(12)).toBe(westBearing);
        // At 1 x ROT, the body's rate, the same turn takes 25 frames and is inside the gate from frame 19.
        const body = new HoverHeading(1280, hoverFacing(256, 0), 0);
        body.setDesired(westBearing, 0);
        expect(hoverGateOpen(true, body.current(18), westBearing)).toBe(false);
        expect(hoverGateOpen(true, body.current(19), westBearing)).toBe(true);
    });
});

describe('T by the distance to the Destination (0x515ED0, asm 494823-494935)', () => {
    test('AC-3 255 flat leptons give 0.5, 256 give 1.0', () => {
        expect(hoverTargetFraction(true, 255, 0)).toBe(0.5);
        expect(hoverTargetFraction(true, 255.99, 0)).toBe(0.5);
        expect(hoverTargetFraction(true, 256, 0)).toBe(1);
    });

    test('the distance is 3D: 90 leptons up, the near zone starts at 239 flat leptons', () => {
        expect(hoverTargetFraction(true, 239, 90)).toBe(0.5);
        expect(hoverTargetFraction(true, 240, 90)).toBe(1);
    });
});

describe('the speed fraction V walks to D (0x515ED0, asm 494967-495007)', () => {
    test('AC-4 D above V: V rises by 1 / (HoverAcceleration x 900) a tick, up to D', () => {
        // 1 / (0.02f x 900) with both steps rounded toward zero: 0.02f x 900 = 17.999999597668648.
        expect(hoverSpeedStep(0, 1, STOCK.acceleration, STOCK.brake)).toBe(0.055555556797319015);
        let v = 0;
        const ramp: number[] = [];
        for (let k = 0; k < 18; k++) {
            v = hoverSpeedStep(v, 1, STOCK.acceleration, STOCK.brake);
            ramp.push(v);
        }
        expect(ramp[16]).toBeLessThan(1);
        expect(ramp[17]).toBe(1);
        expect(hoverSpeedStep(0.48, 0.5, STOCK.acceleration, STOCK.brake)).toBe(0.5);
    });

    test('AC-5 D below V: V falls by 1 / (HoverBrake x 900) a tick and passes D', () => {
        // 0.5 - 1 / (0.03f x 900), every step rounded toward zero; round to nearest ends in ...067.
        expect(hoverSpeedStep(0.5, 0, STOCK.acceleration, STOCK.brake)).toBe(0.4629629621351206);
        let v = 1;
        for (let k = 0; k < 14; k++) {
            v = hoverSpeedStep(v, 0.5, STOCK.acceleration, STOCK.brake);
        }
        // 14 brake steps from 1.0 end below 0.5: the brake does not stop at D.
        expect(v).toBeLessThan(0.5);
        expect(v).toBeGreaterThan(0.48);
        // The next tick is an acceleration, which does stop at D.
        expect(hoverSpeedStep(v, 0.5, STOCK.acceleration, STOCK.brake)).toBe(0.5);
    });

    test('AC-6 a brake that reaches 0 or below stores 0', () => {
        expect(hoverSpeedStep(0.03, 0, STOCK.acceleration, STOCK.brake)).toBe(0);
        expect(hoverSpeedStep(0, 0, STOCK.acceleration, STOCK.brake)).toBe(0);
        expect(hoverSpeedStep(0.04, 0, STOCK.acceleration, STOCK.brake)).toBeGreaterThan(0);
    });
});

describe('the hover locomotor moves by the speed step', () => {
    test('AC-4 AC-7 a stock SAPC from a stop moves trunc(15 x V): the ramp of the first 18 ticks', () => {
        const ticks = perTick(drive(STOCK, east(6), SAPC));
        expect(ticks.slice(0, 18)).toEqual([0, 1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10, 10, 11, 12, 13, 14, 15]);
        expect(Math.max(...ticks)).toBe(15);
    });

    test('AC-8 a zero step mid-move does not report the waypoint as reached', () => {
        const moves = drive(STOCK, east(6), SAPC);
        // V = 1/18 on the first tick: trunc(15 / 18) = 0.
        expect(moves[0].length).toBe(0);
        expect(moves[0].done).toBe(false);
        expect(moves[1].tick).toBe(1);
        expect(moves[1].dx).toBe(1);
        expect(moves[1].dy).toBe(0);
    });

    test('AC-3 AC-5 inside the last 256 leptons the SAPC brakes to trunc(15 x 0.5) = 7 and stops 3 leptons past the centre', () => {
        const moves = drive(STOCK, east(6), SAPC);
        const ticks = perTick(moves);
        let travelled = 0;
        const near: number[] = [];
        for (const length of ticks) {
            if (6 * TILE - travelled < 256) {
                near.push(length);
            }
            travelled += length;
        }
        // 14 brake ticks down from 15, then half speed to the end.
        expect(near.slice(0, 14)).toEqual([14, 13, 13, 12, 12, 11, 11, 10, 9, 9, 8, 8, 7, 7]);
        expect(near.slice(14).every((length) => length === 7)).toBe(true);
        // The ramp covers 135 leptons and 77 ticks of 15 bring the unit to 1290, 246 from the
        // centre. The brake ticks cover 144 and 14 ticks of 7 leave 4. There the step of 7
        // reaches the waypoint, and the frame still moves all of it: the unit stops 3 past.
        expect(near.length).toBe(29);
        expect(travelled).toBe(6 * TILE + 3);
        expect(moves[moves.length - 1].done).toBe(true);
        expect(moves[moves.length - 1].dx).toBe(7);
    });

    test('AC-1 AC-8 ordered behind itself with V = 0 the SAPC stands for 10 ticks, then moves while the body turns', () => {
        // Its last move ran east: the heading and the body face east. It is ordered one cell west.
        const w = makeWorld(STOCK, { ...SAPC, direction: 270 });
        seedHeading(w, EAST);
        const again = runMove(w, [[-1, 0]]);
        // 9 ticks behind the gate, then V = 1/18 gives one more zero step.
        expect(perTick(again).slice(0, 10)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        expect(again.slice(0, 9).every((m) => !m.done && m.facing === 270 && m.v === 0)).toBe(true);
        // The body is asked to turn only once the gate is open, at 1 x ROT.
        expect(again[9].facing).not.toBe(270);
        // Tick 10: step 1 along a heading two frames short of west, -10923. cos = -0.866 and
        // sin = 0.5 take one lepton off X and one off Y (hoverHeadingStep).
        expect([again[10].step, again[10].dx, again[10].dy]).toEqual([1, -1, -1]);
        const lastMove = again[again.length - 1];
        expect(lastMove.done).toBe(true);
        // The body follows the bearing of the waypoint. The unit comes in from the north side of
        // the row (the sine of a due west heading is the table's 1.2e-16, one lepton of Y a frame),
        // so the last bearings lie south of west and the body ends some degrees past 90.
        expect(Math.abs(lastMove.facing - 90)).toBeLessThan(20);
        // The unit reaches the west cell and passes its centre by less than one step of 7.
        const centre = new Vector2(9 * TILE + 128, 10 * TILE + 128);
        expect(new Vector2(lastMove.x, lastMove.y).sub(centre).length()).toBeLessThanOrEqual(7 + Math.SQRT2);
        expect(lastMove.x).toBeLessThanOrEqual(centre.x);
    });

    test('AC-18 an unpowered hover on the floor does not move; one still in the air does', () => {
        const grounded = drive(STOCK, east(2), { ...SAPC, offline: true, height: 0, maxTicks: 60 });
        expect(grounded.length).toBe(60);
        expect(grounded.every((m) => m.length === 0 && !m.done)).toBe(true);
        // Hover Is_Powered 0x516C70 also answers yes for any height above the floor.
        const airborne = drive(STOCK, east(2), { ...SAPC, offline: true, height: 40, maxTicks: 60 });
        expect(perTick(airborne).some((length) => length > 0)).toBe(true);
    });

    test('a hover 90 leptons up enters the near zone 239 flat leptons out', () => {
        const ticks = perTick(drive(STOCK, east(6), { ...SAPC, height: 90 }));
        let travelled = 0;
        let firstBrake = -1;
        for (let t = 0; t < ticks.length; t++) {
            if (firstBrake < 0 && t > 18 && ticks[t] < 15) {
                firstBrake = 6 * TILE - travelled;
            }
            travelled += ticks[t];
        }
        // The first tick to read T = 0.5 starts less than sqrt(65536 - 8100) = 239.6 leptons out.
        expect(firstBrake).toBeLessThan(240);
        expect(firstBrake).toBeGreaterThan(239.6 - 15);
    });
});

// Task yr-hover-heading-motion (yr-port 5.4zj) from here on; the AC ids are that task's.
// Retail HoverLocomotionClass::Process 0x514310 moves the unit along its movement heading
// (locomotor +0x30), and the locomotor lives as long as the unit, so V (+0x50) and the
// heading carry over to the next order.

/** A SAPC that last moved east and stopped with V = `v`, standing `offset` leptons off its cell centre. */
function eastboundSapc(v: number, offset: [number, number] = [0, 0]): World {
    const w = makeWorld(STOCK, { ...SAPC, direction: 270 });
    seedHeading(w, EAST);
    hoverMotionOf(w.unit, 0).speedFraction = v;
    w.pos.add(new Vector2(offset[0], offset[1]));
    return w;
}

describe('5.4zj: the frame moves along the movement heading (Process 0x514310, asm 492566-492589)', () => {
    test('5.4zj AC-1 the step lands on (trunc(X + cos(a) x step), trunc(Y - sin(a) x step)) with the table sine and cosine', () => {
        // Every expected position comes from an independent script over the exe table
        // (cache/gamemd.exe, file offset 0x44F084), with each x87 operation rounded toward zero.
        const from = (heading: number, step: number) => hoverHeadingStep(1000, 1000, heading, step);
        expect(from(EAST, 15)).toEqual({ x: 1015, y: 1000 });
        expect(from(NORTH, 15)).toEqual({ x: 1000, y: 985 });
        // The diagonals of hoverFacing: cos 0.7152 and sin 0.6989 for 8315, 0.7163 and -0.6978 for 24451.
        expect(from(8315, 15)).toEqual({ x: 1010, y: 989 });
        expect(from(24451, 15)).toEqual({ x: 1010, y: 1010 });
        expect(from(-8315, 15)).toEqual({ x: 989, y: 989 });
        expect(from(-24454, 15)).toEqual({ x: 989, y: 1010 });
        // A step of 1 on a diagonal moves nothing toward +X and a whole lepton toward -X or -Y: trunc, not round.
        expect(from(8315, 1)).toEqual({ x: 1000, y: 999 });
        expect(from(-8315, 1)).toEqual({ x: 999, y: 999 });
        expect(from(24451, 2)).toEqual({ x: 1001, y: 1001 });
    });

    test('5.4zj AC-1 due west and due south read the fsin artefacts of the table and lose one lepton across the course', () => {
        // West: the sine is entry 4096, 1.2e-16; Y - 1.8e-15 truncates to Y - 1.
        expect(hoverHeadingStep(1000, 1000, WEST, 15)).toEqual({ x: 985, y: 999 });
        // South: the cosine is entry 8192, -2.4e-16; X - 3.7e-15 truncates to X - 1.
        expect(hoverHeadingStep(1000, 1000, 32767, 15)).toEqual({ x: 999, y: 1015 });
        expect(hoverHeadingStep(1000, 1000, -32768, 15)).toEqual({ x: 999, y: 1015 });
    });

    test('5.4zj AC-1 the locomotor moves the unit along its heading, not toward the waypoint', () => {
        // Heading north-east (8315) at V = 1, ordered two cells east: the gate is open (8068 facings),
        // so V stays 1 and the step is 15. The frame runs along the heading before it turns.
        const w = makeWorld(STOCK, SAPC);
        seedHeading(w, 8315);
        hoverMotionOf(w.unit, 0).speedFraction = 1;
        const moves = runMove(w, east(2), 1);
        // The turn to the bearing 16383 starts this frame: 8068 facings in trunc(8068 / 2560) = 3
        // frames of 2689, and with all 3 left the heading reads 16383 - 3 x 2689 = 8316.
        const next = hoverHeadingStep(10 * TILE + 128, 10 * TILE + 128, 8316, 15);
        expect(next).toEqual({ x: 2698, y: 2677 });
        expect([moves[0].x, moves[0].y]).toEqual([2698, 2677]);
        expect([moves[0].dx, moves[0].dy]).toEqual([10, -11]);
    });

    test('5.4zj AC-11 the map position holds whole leptons after every frame', () => {
        const zigzag = Array.from({ length: 8 }, (_, k) => (k % 2 ? [1, 1] : [1, 0]) as [number, number]);
        const diagonal = Array.from({ length: 5 }, () => [-1, 1] as [number, number]);
        for (const moves of [drive(STOCK, zigzag, SAPC), drive(STOCK, diagonal, SAPC), drive(instantRules(1.5), zigzag)]) {
            expect(moves.some((m) => m.dx !== 0 && m.dy !== 0)).toBe(true);
            expect(moves.every((m) => Number.isInteger(m.x) && Number.isInteger(m.y))).toBe(true);
            expect(moves[moves.length - 1].done).toBe(true);
        }
        // A unit that starts between leptons is on whole ones after its first moving frame.
        const w = eastboundSapc(1, [0.5, 0.25]);
        const moves = runMove(w, east(3));
        const firstMoving = moves.findIndex((m) => m.length > 0);
        expect(firstMoving).toBe(0);
        expect(moves.every((m) => Number.isInteger(m.x) && Number.isInteger(m.y))).toBe(true);
    });
});

describe('5.4zj: the waypoint is reached by the whole-lepton test, and the frame still moves (gamemd.exe.c:233667-233822)', () => {
    /** A SAPC at V = 0.5, `dx`,`dy` leptons short of the centre of cell 11,10, which it was ordered to from 10,10. */
    function approach(dx: number, dy: number): { w: World; moves: Move[] } {
        // The waypoint is the Destination, less than 256 leptons out: T = 0.5 = V, so the step is trunc(15 x 0.5) = 7.
        // The heading is on the bearing of the waypoint, so the gate is open.
        const w = eastboundSapc(0.5, [TILE - dx, -dy]);
        seedHeading(w, hoverFacing(dx, dy));
        return { w, moves: runMove(w, [[1, 0]], 1, [10, 10]) };
    }

    test('5.4zj AC-2 step >= trunc(sqrt(dx^2 + dy^2)) reaches the waypoint: 7.6 leptons out with a step of 7', () => {
        // sqrt(7^2 + 3^2) = 7.62 truncates to 7.
        expect(approach(7, 3).moves[0].done).toBe(true);
        // sqrt(49) is 7 exactly.
        expect(approach(7, 0).moves[0].done).toBe(true);
        // sqrt(8^2) = 8 is more than the step.
        const short = approach(8, 0).moves[0];
        expect(short.step).toBe(7);
        expect(short.done).toBe(false);
        // sqrt(6^2 + 5^2) = 7.81 truncates to 7; sqrt(6^2 + 6^2) = 8.49 to 8.
        expect(approach(6, 5).moves[0].done).toBe(true);
        expect(approach(6, 6).moves[0].done).toBe(false);
    });

    test('5.4zj AC-3 the frame that reaches the waypoint still moves the whole step along the heading', () => {
        const { moves } = approach(4, 0);
        expect(moves[0].done).toBe(true);
        expect(moves[0].step).toBe(7);
        // 4 leptons short and a step of 7: the unit ends 3 leptons past the centre, not on it.
        expect([moves[0].dx, moves[0].dy]).toEqual([7, 0]);
        expect(moves[0].x).toBe(11 * TILE + 128 + 3);
    });

    test('5.4zj AC-4 a second tick() in the game tick moves nothing, for the same locomotor and for a new one', () => {
        // Three cells east from 10,10; the unit is 4 leptons short of the first centre at cruise speed.
        const w = eastboundSapc(1, [TILE - 4, 0]);
        const moves = runMove(w, east(3), 1, [10, 10]);
        // The first call reaches the first waypoint and moves; MoveTask then calls again for the next one.
        expect(moves.length).toBe(2);
        expect([moves[0].call, moves[0].done, moves[0].dx]).toEqual([0, true, 15]);
        expect([moves[1].call, moves[1].done, moves[1].dx, moves[1].dy]).toEqual([1, false, 0, 0]);
        // The second call does not run the speed step either.
        expect(moves[1].v).toBe(moves[0].v);
        // A new order in the same game tick builds a new locomotor: Process still ran this frame.
        w.game.currentTick--;
        const before = w.pos.clone();
        const fresh = new HoverLocomotor(w.game);
        const waypoint = fresh.selectNextWaypoint(w.unit, [{ tile: { rx: 13, ry: 10 } }, { tile: { rx: 12, ry: 10 } }]);
        const result = fresh.tick(w.unit, new Vector2(waypoint.tile.rx * TILE + 128, 10 * TILE + 128), new Vector2(13 * TILE + 128, 10 * TILE + 128));
        expect([result.distance.x, result.distance.y, result.distance.z, result.done]).toEqual([0, 0, 0, false]);
        expect(w.pos.equals(before)).toBe(true);
        // The next game tick moves again.
        w.game.currentTick++;
        expect(runMove(w, east(2), 1)[0].dx).toBe(15);
    });
});

describe('5.4zj: V and the movement heading outlive the move (SPEC-LOCO-39)', () => {
    /** Six cells east from a stop with the heading east, then `idle` game ticks with no order. */
    function afterEastMove(idle: number = 30): World {
        const w = makeWorld(STOCK, { ...SAPC, direction: 270 });
        seedHeading(w, EAST);
        const moves = runMove(w, east(6));
        expect(moves[moves.length - 1].done).toBe(true);
        w.game.currentTick += idle;
        return w;
    }

    test('5.4zj AC-5 a move from idle starts its speed step from the V of the last move', () => {
        const w = afterEastMove();
        const motion = hoverMotionOf(w.unit, w.game.currentTick);
        // The last move ended inside the near zone at T = 0.5, and a hover that stands keeps its V.
        expect(motion.speedFraction).toBe(0.5);
        const moves = runMove(w, east(3), 2);
        // T = 1.0 again: V rises from 0.5 by 1 / (0.02f x 900), and the first frame steps trunc(15 x 0.5556) = 8.
        expect(moves[0].v).toBe(hoverSpeedStep(0.5, 1, STOCK.acceleration, STOCK.brake));
        expect([moves[0].step, moves[0].dx, moves[0].dy]).toEqual([8, 8, 0]);
        expect(moves[1].step).toBe(9);
    });

    test('5.4zj AC-6 a move from idle starts with the heading the last move left: ordered back, the unit runs on east', () => {
        const w = afterEastMove();
        expect(hoverMotionOf(w.unit, w.game.currentTick).heading.current(w.game.currentTick)).toBe(EAST);
        const start = w.pos.clone();
        const moves = runMove(w, [[-1, 0]], 12);
        // The gate is closed for 9 frames (2 x ROT, 2730 facings a frame): T = 0, and V brakes from
        // 0.5 by 1 / (0.03f x 900) a frame. Each frame still moves trunc(15 x V) along the heading.
        expect(moves.slice(0, 9).map((m) => m.step)).toEqual([6, 6, 5, 5, 4, 4, 3, 3, 2]);
        let v = 0.5;
        for (const m of moves.slice(0, 9)) {
            v = hoverSpeedStep(v, 0, STOCK.acceleration, STOCK.brake);
            expect(m.v).toBe(v);
        }
        // Frame 0: the turn of 12 frames x 2730 starts 6 facings short of east, at 16377. Its cosine,
        // 0.9999997, gives trunc(X + 5.999998) = X + 5, and its sine, 0.000767, trunc(Y - 0.0046) = Y - 1.
        expect([moves[0].dx, moves[0].dy]).toEqual([5, -1]);
        expect(hoverHeadingStep(1000, 1000, 16377, 6)).toEqual({ x: 1005, y: 999 });
        // While the heading is in its east half the unit moves away from the cell it was ordered to.
        expect(moves.slice(0, 4).every((m) => m.dx > 0)).toBe(true);
        expect(moves[3].x).toBeGreaterThan(start.x + 15);
        expect(moves.slice(0, 9).every((m) => !m.done)).toBe(true);
    });

    test('5.4zj AC-7 the movement heading of a new hover starts at facing 0, north, whatever its body faces', () => {
        // F2: the Unlimbo slot of the hover vtable is the empty base stub (0x55AC20, `retn 4`), and
        // Link_To_Object 0x513CB0 builds the heading as FacingClass(ROT << 1), facing 0.
        const w = makeWorld(STOCK, { ...SAPC, direction: 270 });
        expect(hoverMotionOf(w.unit, w.game.currentTick).heading.current(w.game.currentTick)).toBe(NORTH);
        expect(hoverMotionOf(w.unit, w.game.currentTick).speedFraction).toBe(0);
        const moves = runMove(w, east(6), 8);
        // East is 16383 facings off: a turn of 6 frames x 2730. The gate needs 0x2000 or less, and
        // frame 3 has 3 x 2730 = 8190 left, so it opens there. V rises from frame 3: steps 0, 1, 2.
        expect(moves.slice(0, 3).every((m) => m.v === 0 && m.length === 0)).toBe(true);
        expect(moves[3].v).toBe(hoverSpeedStep(0, 1, STOCK.acceleration, STOCK.brake));
        expect(moves.slice(0, 6).map((m) => m.step)).toEqual([0, 0, 0, 0, 1, 2]);
        // Frame 4: the heading is two frames short of east, 10923, 30 degrees to the north of it.
        // A step of 1 along it moves no lepton east and one north. Frame 5, 13653 and a step of 2: one and one.
        expect([moves[4].dx, moves[4].dy]).toEqual([0, -1]);
        expect(hoverHeadingStep(1000, 1000, 10923, 1)).toEqual({ x: 1000, y: 999 });
        expect([moves[5].dx, moves[5].dy]).toEqual([1, -1]);
        expect(hoverHeadingStep(1000, 1000, 13653, 2)).toEqual({ x: 1001, y: 999 });
        // A hover whose last move ran east starts to accelerate on its first frame.
        expect(drive(STOCK, east(6), SAPC)[0].v).toBeGreaterThan(0);
    });
});

describe('5.4zj: a refused step zeroes V (Process asm 492492 and 492681, path step 0x514F70)', () => {
    /** A real MoveTrait for a hover unit whose current task is a MoveTask, or no task where `idle`. */
    function hoverTrait(idle: boolean = false): { trait: any; unit: any; game: any } {
        const task = Object.create(MoveTask.prototype);
        task.children = [];
        const unit: any = {
            rules: { locomotor: LocomotorType.Hover, rot: SAPC.rot },
            unitOrderTrait: { getCurrentTask: () => (idle ? undefined : task) },
            isAircraft: () => false,
        };
        const trait: any = new MoveTrait(unit, {} as any);
        unit.moveTrait = trait;
        return { trait, unit, game: { currentTick: 100 } };
    }

    test('5.4zj AC-9 a hover that MoveTask left in PlanMove got its next path step refused: V is 0', () => {
        const { trait, unit, game } = hoverTrait();
        const motion = hoverMotionOf(unit, game.currentTick);
        expect(trait.hoverMotion).toBe(motion);
        motion.speedFraction = 0.75;
        // MoveTask ran the step this tick: the unit moves, and V is the speed step's.
        trait.moveState = MoveState.Moving;
        trait[NotifyTick.onTick](unit, game);
        expect(motion.speedFraction).toBe(0.75);
        // MoveTask ended its tick in PlanMove: the next cell was refused.
        trait.moveState = MoveState.PlanMove;
        trait[NotifyTick.onTick](unit, game);
        expect(trait.moveState).toBe(MoveState.PlanMove);
        expect(motion.speedFraction).toBe(0);
    });

    test('5.4zj AC-9 a MoveTask that gives up in PlanMove ends in the same tick: V is 0 all the same', () => {
        // MoveTask returns from PlanMove where every waypoint ahead is blocked and the unit is
        // close enough (bail_waypoints_blocked_close_enough). The task is gone when MoveTrait ticks.
        const { trait, unit, game } = hoverTrait(true);
        const motion = hoverMotionOf(unit, game.currentTick);
        motion.speedFraction = 1;
        trait.moveState = MoveState.PlanMove;
        trait[NotifyTick.onTick](unit, game);
        expect(trait.moveState).toBe(MoveState.Idle);
        expect(motion.speedFraction).toBe(0);
    });

    test('5.4zj AC-9 a hover that stands keeps its V, and so does one that is still planning nothing', () => {
        const { trait, unit, game } = hoverTrait();
        const motion = hoverMotionOf(unit, game.currentTick);
        motion.speedFraction = 0.5;
        trait.moveState = MoveState.Idle;
        trait[NotifyTick.onTick](unit, game);
        expect(motion.speedFraction).toBe(0.5);
        trait.moveState = MoveState.ReachedNextWaypoint;
        trait[NotifyTick.onTick](unit, game);
        expect(motion.speedFraction).toBe(0.5);
    });

    /** A SAPC at V = 0.5 heading east, 6 leptons from the east edge of its cell, ordered one cell west. */
    function driftEast(prepare: (w: World) => void): { w: World; moves: Move[] } {
        const w = eastboundSapc(0.5, [122, 0]);
        prepare(w);
        return { w, moves: runMove(w, [[-1, 0]], 3) };
    }

    test('5.4zj AC-10 a heading step that ends on a cell the hover cannot enter leaves the unit in place with V = 0', () => {
        // Frame 0 steps 6 along 16377: (+5, -1), 1 lepton short of the east edge. Frame 1 steps 6
        // along 13644, (+5, -2), which crosses into the east cell, 11,10. Frame 2: 5 along 10914.
        expect(hoverHeadingStep(1000, 1000, 13644, 6)).toEqual({ x: 1005, y: 998 });
        expect(hoverHeadingStep(1000, 1000, 10914, 5)).toEqual({ x: 1004, y: 997 });
        const open = driftEast(() => undefined);
        expect(open.moves.map((m) => [m.dx, m.dy])).toEqual([[5, -1], [5, -2], [4, -3]]);
        expect(Math.floor(open.moves[1].x / TILE)).toBe(11);
        expect(open.moves[1].v).toBeGreaterThan(0.4);

        const walled = driftEast((w) => w.blocked.add('11,10'));
        expect([walled.moves[0].dx, walled.moves[0].dy]).toEqual([5, -1]);
        expect([walled.moves[1].dx, walled.moves[1].dy, walled.moves[1].done]).toEqual([0, 0, false]);
        expect(walled.moves[1].v).toBe(0);
        expect(Math.floor(walled.moves[1].x / TILE)).toBe(10);
        // V starts again from 0 behind the closed gate: the unit stays.
        expect([walled.moves[2].dx, walled.moves[2].dy, walled.moves[2].v]).toEqual([0, 0, 0]);
        expect(walled.w.unit.moveTrait.velocity.length()).toBe(0);
    });

    test('5.4zj AC-10 a cliff, and the edge of the map, refuse the step the same way', () => {
        const cliff = driftEast((w) => w.levels.set('11,10', 2));
        expect([cliff.moves[1].dx, cliff.moves[1].dy, cliff.moves[1].v]).toEqual([0, 0, 0]);
        // One level up is a slope the pathfinder links: the step goes through.
        const slope = driftEast((w) => w.levels.set('11,10', 1));
        expect([slope.moves[1].dx, slope.moves[1].dy]).toEqual([5, -2]);
        // The unit stands on the last column of the map.
        const edge = driftEast((w) => { w.pos.x += (MAP - 1 - 10) * TILE; });
        expect([edge.moves[0].dx, edge.moves[0].dy]).toEqual([5, -1]);
        expect([edge.moves[1].dx, edge.moves[1].dy, edge.moves[1].v]).toEqual([0, 0, 0]);
        expect(Math.floor(edge.moves[1].x / TILE)).toBe(MAP - 1);
    });

    test('5.4zj AC-10 the cell between the unit and a diagonal waypoint is not refused: the unit cuts the corner and arrives', () => {
        // Three cells east, one south-east, one east. The unit reaches 13,10 at cruise speed and
        // runs on east while its heading turns, so its way to 14,11 crosses the corner of 14,10.
        // A refusal there would repeat for ever: the bearing of the waypoint leads through that cell.
        for (const closed of [['14,10'], ['13,11'], ['14,10', '13,11']]) {
            const w = makeWorld(STOCK, SAPC);
            seedHeading(w, EAST);
            closed.forEach((cell) => w.blocked.add(cell));
            const moves = runMove(w, [[1, 0], [1, 0], [1, 0], [1, 1], [1, 0]]);
            expect(moves[moves.length - 1].done).toBe(true);
            expect(Math.floor(moves[moves.length - 1].x / TILE)).toBe(15);
            // No frame of the cruise was refused: V never fell back to 0.
            expect(moves.slice(18).every((m) => m.v > 0)).toBe(true);
        }
        // The cell it cuts through is the east one.
        const w = makeWorld(STOCK, SAPC);
        seedHeading(w, EAST);
        w.blocked.add('14,10');
        const cut = runMove(w, [[1, 0], [1, 0], [1, 0], [1, 1], [1, 0]]).filter((m) => Math.floor(m.x / TILE) === 14 && Math.floor(m.y / TILE) === 10);
        expect(cut.length).toBeGreaterThan(0);
        expect(cut.length).toBeLessThan(6);
    });

    test('5.4zj AC-10 a cell the map does not have is refused even beside a diagonal path step', () => {
        // ObjectPosition throws on a move to a tile that does not exist, so no step may end there.
        const w = makeWorld(STOCK, SAPC);
        seedHeading(w, EAST);
        w.missing.add('14,10');
        const moves = runMove(w, [[1, 0], [1, 0], [1, 0], [1, 1], [1, 0]], 400);
        expect(moves.some((m) => Math.floor(m.x / TILE) === 13 && m.v === 0 && m.tick > 18)).toBe(true);
        expect(moves.every((m) => !(Math.floor(m.x / TILE) === 14 && Math.floor(m.y / TILE) === 10))).toBe(true);
    });

    test('5.4zj R2 AC-10b a corner cell 4 levels up is not entered: the step ends inside the unit\'s own cell and V stays', () => {
        // The path of the corner test above, with a cliff top in 14,10 in place of the closed cell.
        const path: [number, number][] = [[1, 0], [1, 0], [1, 0], [1, 1], [1, 0]];
        const w = makeWorld(STOCK, SAPC);
        seedHeading(w, EAST);
        w.levels.set('14,10', 4);
        const moves = runMove(w, path);
        expect(moves[moves.length - 1].done).toBe(true);
        expect(Math.floor(moves[moves.length - 1].x / TILE)).toBe(15);
        expect(moves.every((m) => !(Math.floor(m.x / TILE) === 14 && Math.floor(m.y / TILE) === 10))).toBe(true);
        // The frames that ran on east end on the last lepton of column 13 and move on south along it.
        const held = moves.filter((m) => m.x === 14 * TILE - 1);
        expect(held.length).toBeGreaterThan(1);
        expect(held.every((m) => Math.floor(m.y / TILE) === 10 && m.dy >= 0)).toBe(true);
        expect(held[held.length - 1].y).toBeGreaterThan(held[0].y);
        // That is no refusal: V never fell back to 0.
        expect(moves.slice(18).every((m) => m.v > 0)).toBe(true);
        // One level up is a slope the pathfinder links: the corner is cut as before.
        const slope = makeWorld(STOCK, SAPC);
        seedHeading(slope, EAST);
        slope.levels.set('14,10', 1);
        expect(runMove(slope, path).some((m) => Math.floor(m.x / TILE) === 14 && Math.floor(m.y / TILE) === 10)).toBe(true);
    });

    test('5.4zj AC-10 the cell of the waypoint is never refused: MoveTask cleared it', () => {
        // The unit is ordered east into a cell the terrain calls closed, as a unit that leaves its factory is.
        const w = eastboundSapc(1, [120, 0]);
        w.blocked.add('11,10');
        const moves = runMove(w, east(2), 1);
        expect([moves[0].dx, moves[0].dy]).toEqual([15, 0]);
        expect(Math.floor(moves[0].x / TILE)).toBe(11);
    });
});

// The same rules under the real MoveTask, MoveTrait, ObjectPosition, Terrain and TileOccupation:
// what the stub driver above assumes about MoveTask is checked here against MoveTask itself.

/** [SAPC] Speed, ROT, Locomotor, SpeedType, MovementZone and Crusher, verbatim from retail rulesmd.ini. */
const SAPC_RULES = new TechnoRules(ObjectType.Vehicle, new IniFile(`[SAPC]
Speed=6
ROT=5
Locomotor={4A582742-9839-11d1-B709-00A024DDAFD1}
SpeedType=Hover
MovementZone=Amphibious
Crusher=yes
`).getSection('SAPC') as any, 0, {} as any);

/** The height of a high bridge deck over the ground of its cells, in levels. */
const DECK_LEVELS = 4;

interface Ground {
    /** Cell levels other than 0, by "rx,ry". */
    levels?: Record<string, number>;
    /** Cells of water, as "rx,ry". */
    water?: string[];
    /** Cells under the deck of a high bridge, DECK_LEVELS up, as "rx,ry". */
    deck?: string[];
}

/**
 * A 30 x 30 map of clear ground with the real Terrain and TileOccupation; `rocks` are cells no
 * hover may enter, and `ground` raises cells, floods them and lays a high bridge over them.
 */
function realWorld(rocks: string[] = [], ground: Ground = {}) {
    const size = 30;
    const tiles: any[] = [];
    for (let ry = 0; ry < size; ry++) {
        for (let rx = 0; rx < size; rx++) {
            const key = `${rx},${ry}`;
            const water = !!ground.water?.includes(key);
            tiles.push({
                rx, ry, dx: rx - ry + size, dy: rx + ry, z: ground.levels?.[key] ?? 0, rampType: 0, id: rx + '_' + ry,
                landType: rocks.includes(key) ? LandType.Rock : water ? LandType.Water : LandType.Clear, onBridgeLandType: undefined,
                terrainType: rocks.includes(key) ? TerrainType.Rock1 : water ? TerrainType.Water : TerrainType.Clear,
            });
        }
    }
    const tileAt = (rx: number, ry: number) => (rx < 0 || ry < 0 || rx >= size || ry >= size ? undefined : tiles[rx + ry * size]);
    const collection: any = Object.create(TileCollection.prototype);
    collection.tiles = tiles;
    collection.tilesByRxy = tiles;
    collection.rSize = { width: size, height: size };
    collection.getByMapCoords = tileAt;
    const occupation = new TileOccupation(collection);
    const bridge: any = {
        name: 'bridge', tileElevation: DECK_LEVELS, isDestroyed: false, rules: {},
        isOverlay: () => true, isBridge: () => true, isHighBridge: () => true, isBridgePlaceholder: () => false, isTiberium: () => false,
        isTechno: () => false, isUnit: () => false, isBuilding: () => false, isTerrain: () => false, isSmudge: () => false,
        isInfantry: () => false, isVehicle: () => false, isAircraft: () => false,
    };
    for (const key of ground.deck ?? []) {
        const [rx, ry] = key.split(',').map(Number);
        occupation.occupySingleTile(tileAt(rx, ry), bridge);
    }
    const mapBounds = { isWithinBounds: (t: any) => !!t && !!tileAt(t.rx, t.ry), onLocalResize: { subscribe: () => {}, unsubscribe: () => {} } };
    const landRules = { getLandRules: (landType: LandType) => ({ getSpeedModifier: () => (landType === LandType.Rock ? 0 : 1) }) };
    const terrain = new Terrain(collection, 'temperate' as any, mapBounds as any, occupation as any, landRules as any);
    const game: any = {
        currentTick: 100,
        generateRandomInt: (min: number) => min,
        map: {
            tiles: collection, mapBounds, tileOccupation: occupation, terrain,
            technosByTile: { updateObject: () => {} },
            getObjectsOnTile: (t: any) => occupation.getObjectsOnTile(t),
            getGroundObjectsOnTile: (t: any) => occupation.getGroundObjectsOnTile(t),
            isWithinBounds: (t: any) => mapBounds.isWithinBounds(t),
        },
        rules: { ...landRules, general: { hover: STOCK }, combatDamage: { playerScatter: false }, iq: { maxIqLevels: 5, scatter: 2 } },
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        events: { dispatch: () => {} },
        traits: { filter: () => [] },
        crateGeneratorTrait: { pickupCrate: (_unit: any, crate: any) => { pickedUp.push(crate); }, peekInsideCrate: () => undefined },
        destroyObject: (obj: any) => { obj.isDestroyed = true; occupation.unoccupyTileRange(obj.tile, obj); destroyed.push(obj); },
    };
    /** What the crush pass destroyed and what the crate pass picked up, in order. */
    const destroyed: any[] = [];
    const pickedUp: any[] = [];
    let nextId = 1;
    /** An object that stands on rx,ry: an infantryman any crusher may run down, or a crate. */
    const place = (kind: 'infantry' | 'crate', rx: number, ry: number, owner: string = 'other') => {
        const tile = tileAt(rx, ry);
        const obj: any = {
            id: nextId++, name: kind, owner, tile, onBridge: false, zone: ZoneType.Ground, isDestroyed: false,
            rules: { crushable: kind === 'infantry', crate: kind === 'crate' },
            position: { worldPosition: { x: rx * TILE + 128, y: 0, z: ry * TILE + 128 }, tileElevation: 0 },
            moveTrait: { reservedPathNodes: [], moveState: MoveState.Idle, isMoving: () => false, isIdle: () => true },
            getFoundation: () => ({ width: 1, height: 1 }),
            isUnit: () => kind === 'infantry', isInfantry: () => kind === 'infantry', isVehicle: () => false, isAircraft: () => false,
            isBuilding: () => false, isOverlay: () => kind === 'crate', isTerrain: () => false, isTechno: () => kind === 'infantry', isSmudge: () => false,
            isBridge: () => false, isHighBridge: () => false, isTiberium: () => false, isBridgePlaceholder: () => false,
        };
        occupation.occupyTileRange(tile, obj);
        return obj;
    };
    /** A SAPC on the centre of rx,ry whose last move ran east, with the traits MoveTask reads. */
    const spawn = (rx: number, ry: number, owner: string = 'me') => {
        const position = new ObjectPosition(collection, occupation as any);
        const unit: any = {
            id: nextId++, name: 'SAPC', rules: SAPC_RULES, owner, isSpawned: true, isDestroyed: false, position, onBridge: false,
            zone: ZoneType.Ground, direction: 270, crusher: false, crateBonuses: { speed: 1 }, healthTrait: { health: 100 },
            traits: { filter: () => [] },
            get tile() { return position.tile; },
            get tileElevation() { return position.tileElevation; },
            getFoundation: () => ({ width: 1, height: 1 }),
            isUnit: () => true, isVehicle: () => true, isInfantry: () => false, isAircraft: () => false, isBuilding: () => false,
            isOverlay: () => false, isTerrain: () => false, isTechno: () => true, isSmudge: () => false,
        };
        position.tile = tileAt(rx, ry);
        position.subCell = 0;
        unit.moveTrait = new MoveTrait(unit, occupation as any);
        unit.unitOrderTrait = new UnitOrderTrait(unit);
        if (occupation.getBridgeOnTile(unit.tile)) {
            unit.onBridge = true;
            position.tileElevation = DECK_LEVELS;
        }
        occupation.occupyTileRange(unit.tile, unit);
        hoverMotionOf(unit, 0).heading.setDesired(EAST, 0);
        return unit;
    };
    /**
     * Orders `unit` to rx,ry and runs game ticks until its tasks end: the tasks first, then the
     * MoveTrait, as the trait list of a unit orders them. Returns what each tick moved and where.
     */
    const order = (unit: any, rx: number, ry: number, maxTicks: number = 600) => {
        unit.unitOrderTrait.addTask(new MoveTask(game, tileAt(rx, ry), !!occupation.getBridgeOnTile(tileAt(rx, ry))));
        const frames: { dx: number; dy: number; x: number; y: number; land: LandType; v: number; level: number; onBridge: boolean }[] = [];
        for (let t = 0; t < maxTicks && unit.unitOrderTrait.hasTasks(); t++) {
            game.currentTick++;
            const before = unit.position.getMapPosition();
            unit.unitOrderTrait[NotifyTick.onTick](unit, game);
            unit.moveTrait[NotifyTick.onTick](unit, game);
            const after = unit.position.getMapPosition();
            frames.push({
                dx: after.x - before.x, dy: after.y - before.y, x: after.x, y: after.y, land: unit.tile.landType, v: unit.moveTrait.hoverMotion.speedFraction,
                level: unit.tile.z + unit.tileElevation, onBridge: unit.onBridge,
            });
        }
        return frames;
    };
    return { game, spawn, order, tileAt, place, destroyed, pickedUp };
}

describe('5.4zj: the hover locomotor under the real MoveTask', () => {
    test('5.4zj AC-2 AC-3 AC-4 AC-11 six cells east: one step a tick, whole leptons, and a stop 3 leptons past the centre', () => {
        const world = realWorld();
        const sapc = world.spawn(10, 10);
        const frames = world.order(sapc, 16, 10);
        expect(sapc.unitOrderTrait.hasTasks()).toBe(false);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(sapc.moveTrait.moveState).toBe(MoveState.Idle);
        // The tick that reaches a waypoint calls tick() twice; no tick moved more than one step of 15.
        expect(Math.max(...frames.map((f) => f.dx))).toBe(15);
        expect(frames.every((f) => f.dy === 0 && Number.isInteger(f.x) && Number.isInteger(f.y))).toBe(true);
        // The same arithmetic as the stub driver: the unit stops 3 leptons past the centre of 16,10.
        expect(sapc.tile).toBe(world.tileAt(16, 10));
        expect([sapc.position.getMapPosition().x, sapc.position.getMapPosition().y]).toEqual([16 * TILE + 128 + 3, 10 * TILE + 128]);
        expect(frames[frames.length - 1].dx).toBe(7);
        // A hover that stands keeps the V it arrived with.
        expect(sapc.moveTrait.hoverMotion.speedFraction).toBe(0.5);
    });

    test('5.4zj AC-5 AC-6 the next order starts from that V along the old heading, with a new locomotor', () => {
        const world = realWorld();
        const sapc = world.spawn(10, 10);
        world.order(sapc, 16, 10);
        expect(sapc.moveTrait.locomotor).toBeUndefined();
        world.game.currentTick += 30;
        const frames = world.order(sapc, 15, 10);
        // Ordered one cell back: V brakes from 0.5 and the first frame runs 6 leptons on east, (+5, -1).
        expect(frames[0].v).toBe(hoverSpeedStep(0.5, 0, STOCK.acceleration, STOCK.brake));
        expect([frames[0].dx, frames[0].dy]).toEqual([5, -1]);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(sapc.tile).toBe(world.tileAt(15, 10));
        expect(frames.every((f) => Number.isInteger(f.x) && Number.isInteger(f.y))).toBe(true);
    });

    test('5.4zj AC-9 MoveTask refuses the cell a parked unit holds: the hover is left with V = 0', () => {
        const world = realWorld();
        const sapc = world.spawn(10, 10);
        world.spawn(13, 10, 'other');
        const frames = world.order(sapc, 13, 10, 200);
        // It reaches 12,10 at cruise speed; the next cell is taken and MoveTask gives the move up.
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.CloseEnough);
        expect(sapc.tile).toBe(world.tileAt(12, 10));
        expect(frames[frames.length - 2].v).toBe(1);
        expect(sapc.moveTrait.hoverMotion.speedFraction).toBe(0);
    });

    test('5.4zj AC-10 a diagonal path step between two closed cells: the hover cuts the corner of one and arrives', () => {
        // A corridor along row 10 that ends at 13,10: 14,10 and 13,11 are rock, and the only way on is
        // the diagonal step to 14,11. The pathfinder links it (Terrain.connectTiles).
        const rocks = ['9,9', '9,10', '9,11', '10,9', '11,9', '12,9', '13,9', '14,9', '10,11', '11,11', '12,11', '13,11', '14,10'];
        const world = realWorld(rocks);
        const sapc = world.spawn(10, 10);
        const frames = world.order(sapc, 16, 11, 1500);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(sapc.tile).toBe(world.tileAt(16, 11));
        // The unit ran on east past the centre of 13,10 while its heading turned: 2 frames inside 14,10.
        const inRock = frames.filter((f) => f.land === LandType.Rock);
        expect(inRock.length).toBe(2);
        expect(inRock.every((f) => Math.floor(f.x / TILE) === 14 && Math.floor(f.y / TILE) === 10)).toBe(true);
        expect(frames.every((f) => f.v > 0)).toBe(true);
    });
});

describe('5.4zj R1: a hover crushes and takes crates only on the cells of its path', () => {
    // Retail crushes for a hover through the per-cell call, unit vtable +0x18C (UnitClass 0x739EC0),
    // which the locomotor makes where it reaches a waypoint: from the path step 0x514F70 (asm
    // 494250-494253) and at the end of the path in Process (asm 492443-492446). The cell change of
    // Process (asm 492626-492672) lifts and places the occupation mark and makes no such call. So a
    // cell the heading only cuts through, beside a diagonal path step, loses nothing.

    /** A crusher SAPC 20 leptons east of the centre of 10,10, ordered one cell south-east. */
    function clipEast(prepare: (world: ReturnType<typeof realWorld>) => void) {
        const world = realWorld();
        const sapc = world.spawn(10, 10);
        sapc.crusher = true;
        sapc.position.moveByLeptons(20, 0);
        prepare(world);
        const frames = world.order(sapc, 11, 11);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(sapc.tile).toBe(world.tileAt(11, 11));
        // The fixture holds: the unit spent at least one frame in the east cell, 11,10, which is not on its path.
        const clipped = frames.filter((f) => Math.floor(f.x / TILE) === 11 && Math.floor(f.y / TILE) === 10);
        expect(clipped.length).toBeGreaterThan(0);
        return world;
    }

    test('5.4zj R1 an infantryman in the corner cell beside a diagonal path step survives a Crusher=yes hover', () => {
        const world = clipEast((w) => { w.place('infantry', 11, 10); });
        expect(world.destroyed.length).toBe(0);
    });

    test('5.4zj R1 a crate in that corner cell stays where it is', () => {
        const world = clipEast((w) => { w.place('crate', 11, 10); });
        expect(world.pickedUp.length).toBe(0);
    });

    test('5.4zj R1 on a cell of the path the hover crushes as before', () => {
        const world = realWorld();
        const sapc = world.spawn(10, 10);
        sapc.crusher = true;
        const victim = world.place('infantry', 12, 10);
        world.order(sapc, 14, 10);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(world.destroyed.map((obj) => obj.id)).toEqual([victim.id]);
    });

    test('5.4zj R1 the cell change takes the crate of a path cell and leaves the crate of an off-path cell', () => {
        const world = realWorld();
        const sapc = world.spawn(10, 10);
        const crate = world.place('crate', 10, 10);
        // The unit came from 9,10. Off the path: occupation only.
        sapc.moveTrait.handleTileChange(world.tileAt(9, 10), undefined, false, world.game, false, true);
        expect(world.pickedUp.length).toBe(0);
        expect(world.game.map.tileOccupation.isTileOccupiedBy(world.tileAt(10, 10), sapc)).toBe(true);
        sapc.moveTrait.handleTileChange(world.tileAt(9, 10), undefined, false, world.game);
        expect(world.pickedUp.map((obj) => obj.id)).toEqual([crate.id]);
    });
});

describe('5.4zj R2: the corner cell beside a diagonal path step is open only at a level the pathfinder links', () => {
    // The corner cell is open to a hover whatever stands in it (AC-10b). A corner cell 2 or more
    // levels off, or one with no deck beside a hover on a bridge, is not entered: the step ends on
    // the nearest lepton of the unit's own cell and the unit runs along the edge. Retail has no
    // such test (asm 492626-492672); a refusal there leaves the unit in place for ever.

    /** Frames whose level differs from the frame before by more than one: a cliff climbed or a deck left in one step. */
    const jumps = (frames: { level: number }[]) => frames.filter((f, i) => i > 0 && Math.abs(f.level - frames[i - 1].level) > 1).length;
    const inCell = (frames: { x: number; y: number }[], rx: number, ry: number) => frames.filter((f) => Math.floor(f.x / TILE) === rx && Math.floor(f.y / TILE) === ry);

    test('5.4zj R2 a cliff 4 levels up ahead of a turn to a diagonal step: the hover runs along the edge of its cell and arrives', () => {
        // The corridor of the corner test, with 14,10 a cliff top of clear ground: the pathfinder links
        // 13,10 to 14,11 only, and the unit reaches 13,10 at cruise speed with its heading still east.
        const rocks = ['9,9', '9,10', '9,11', '10,9', '11,9', '12,9', '13,9', '14,9', '10,11', '11,11', '12,11', '13,11'];
        const world = realWorld(rocks, { levels: { '14,10': 4 } });
        const sapc = world.spawn(10, 10);
        const frames = world.order(sapc, 16, 11, 1500);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(sapc.tile).toBe(world.tileAt(16, 11));
        expect(inCell(frames, 14, 10).length).toBe(0);
        expect(jumps(frames)).toBe(0);
        // It ran along the east edge of 13,10, and no frame was refused.
        expect(frames.filter((f) => f.x === 14 * TILE - 1).length).toBeGreaterThan(1);
        expect(frames.every((f) => f.v > 0)).toBe(true);
    });

    /** Land 4 levels up west of column 15, water east of it, and a high bridge over rows 14..16 from column 15 on. */
    function bridgeHead() {
        const levels: Record<string, number> = {};
        const water: string[] = [];
        const deck: string[] = [];
        for (let ry = 0; ry < 30; ry++) {
            for (let rx = 0; rx < 30; rx++) {
                if (rx < 15) {
                    levels[`${rx},${ry}`] = DECK_LEVELS;
                }
                else {
                    water.push(`${rx},${ry}`);
                    if (ry >= 14 && ry <= 16) {
                        deck.push(`${rx},${ry}`);
                    }
                }
            }
        }
        return realWorld([], { levels, water, deck });
    }

    test('5.4zj R2 off the end of a bridge on a diagonal step: the hover does not drop into the water cell beside the deck', () => {
        // From the deck cell 15,14 north-west to the land cell 14,13. The corner cells are 14,14, land
        // at deck level, and 15,13, water with no deck. The unit starts north of the centre, so its
        // bearing leads through 15,13.
        const world = bridgeHead();
        const sapc = world.spawn(15, 14);
        expect(sapc.onBridge).toBe(true);
        sapc.position.moveByLeptons(0, -24);
        const frames = world.order(sapc, 14, 13);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(sapc.tile).toBe(world.tileAt(14, 13));
        expect(sapc.onBridge).toBe(false);
        expect(inCell(frames, 15, 13).length).toBe(0);
        // The deck and the land are one level: the unit never left it.
        expect(frames.every((f) => f.level === DECK_LEVELS)).toBe(true);
        expect(frames.filter((f) => f.y === 14 * TILE).length).toBeGreaterThan(1);
    });

    test('5.4zj R2 onto a bridge on a diagonal step: the hover does not come down into the water cell beside the deck', () => {
        // The same two cells the other way: from the land cell 14,13 south-east onto the deck cell 15,14.
        const world = bridgeHead();
        const sapc = world.spawn(14, 13);
        sapc.position.moveByLeptons(24, 0);
        const frames = world.order(sapc, 15, 14);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(sapc.tile).toBe(world.tileAt(15, 14));
        expect(sapc.onBridge).toBe(true);
        expect(inCell(frames, 15, 13).length).toBe(0);
        expect(frames.every((f) => f.level === DECK_LEVELS)).toBe(true);
    });

    test('5.4zj R2 the corner cell at deck level beside a bridge end stays open', () => {
        // South-west of the centre the bearing from 15,14 to 14,13 leads through 14,14, land at the
        // level of the deck. The unit leaves the deck there and no step is held.
        const world = bridgeHead();
        const sapc = world.spawn(15, 14);
        sapc.position.moveByLeptons(-24, 0);
        const frames = world.order(sapc, 14, 13);
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        expect(inCell(frames, 14, 14).length).toBeGreaterThan(0);
        expect(frames.every((f) => f.level === DECK_LEVELS)).toBe(true);
    });
});

describe('5.4zj R4: the body takes the bearing of the waypoint anew on every frame (speed step 0x515ED0)', () => {
    // Retail, asm 495009-495067: with T above 0 and no push, every call of the speed step reads the
    // unit's coordinate (unit vtable +0x48), adds the cell offset of PathDirections[0] (table
    // 0x89F6D8, filled by 0x49F3A0) to HeadTo unless the direction is -1 or 8, and hands the facing
    // of the difference to FacingClass::Update 0x4C9220 on the body (unit +0x388). Process calls the
    // speed step first on every frame (asm 492139), the frame that reaches the waypoint too. No
    // desired facing is kept per waypoint, and Stop_Moving 0x516320 writes no facing. So at the last
    // waypoint the bearing is taken over the last few leptons and swings with the unit's offset.
    test('5.4zj R4 ordered one cell back at V = 0.5 the SAPC comes in north of the row, and its body ends 25 degrees past a half turn', () => {
        const world = realWorld();
        const sapc = world.spawn(10, 10);
        world.order(sapc, 16, 10);
        world.game.currentTick += 60;
        expect(sapc.direction).toBe(270);
        const centre = new Vector2(15 * TILE + 128, 10 * TILE + 128);
        const frames: { before: Vector2; bodyBefore: number; body: number }[] = [];
        sapc.unitOrderTrait.addTask(new MoveTask(world.game, world.tileAt(15, 10), false));
        for (let t = 0; t < 600 && sapc.unitOrderTrait.hasTasks(); t++) {
            world.game.currentTick++;
            const before = sapc.position.getMapPosition();
            const bodyBefore = sapc.direction;
            sapc.unitOrderTrait[NotifyTick.onTick](sapc, world.game);
            sapc.moveTrait[NotifyTick.onTick](sapc, world.game);
            frames.push({ before, bodyBefore, body: sapc.direction });
        }
        expect(sapc.moveTrait.lastMoveResult).toBe(MoveResult.Success);
        // Behind the closed gate the body is not asked to turn: 10 frames here.
        expect(frames.findIndex((f) => f.body !== f.bodyBefore)).toBe(10);
        // From there every frame turns the body one ROT step toward the bearing from where the unit stands.
        const asked = frames.slice(10);
        for (const f of asked) {
            expect(f.body).toBe(FacingUtil.tick(f.bodyBefore, FacingUtil.fromMapCoords(centre.clone().sub(f.before)), SAPC.rot).facing);
        }
        // The heading swung through north while V braked, so the unit comes back 29 leptons north of the row.
        expect(Math.min(...frames.map((f) => f.before.y)) - centre.y).toBe(-29);
        // 121 to 72 leptons out the bearing lies 9 degrees south of west, and the body is on it: 9 off a half turn.
        const steady = asked.filter((f) => f.before.x - centre.x <= 121 && f.before.x - centre.x >= 72);
        expect(steady.map((f) => f.body)).toEqual([99, 99, 99, 99, 99, 99, 99, 99]);
        // The unit closes on the row one lepton a frame and on the centre seven, so the bearing swings
        // south as the distance runs out. The last frame starts 2 leptons east and 1 north of the
        // centre: facing 117. The body takes one ROT step of 7.03125 toward it and the move ends.
        expect(asked.slice(-4).map((f) => [f.before.x - centre.x, f.before.y - centre.y, f.body])).toEqual([[23, -5, 102], [16, -4, 104], [9, -3, 108], [2, -1, 115.03125]]);
        const last = frames[frames.length - 1];
        expect(FacingUtil.fromMapCoords(centre.clone().sub(last.before))).toBe(117);
        expect(Math.abs(sapc.direction - 90)).toBeGreaterThan(20);
    });
});
