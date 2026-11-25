import { describe, expect, test } from 'bun:test';
import { IniSection } from '@/data/IniSection';
import { HoverHeading, HoverLocomotor, hoverFacing, hoverGateOpen, hoverSpeedFraction, hoverSpeedStep, hoverTargetFraction } from '@/game/gameobject/locomotor/HoverLocomotor';
import { HoverRules } from '@/game/rules/general/HoverRules';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { Coords } from '@/game/Coords';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Tasks yr-hover-boost and yr-hover-spring-and-ramp. Retail's hover speed step
// 0x515ED0 (called from Hover Process 0x514310) turns the movement heading to
// the waypoint at 2 x ROT, takes the target fraction T (0 behind the 45 degree
// gate, 0.5 within 256 leptons of the Destination, else 1.0), multiplies it by
// Rules->HoverBoost (+0x5D8) only when PathDirections[0] != -1 and equals
// PathDirections[1] (asm 494940-494953), caps the product at 1.0 (dbl_7E1718,
// asm 494957-494965), and walks the speed fraction V to it. The frame moves
// trunc(trunc(speed) x V). Stock values: rulesmd.ini [General] 349-354; the
// ini keys hold float32 values.

const TILE = Coords.LEPTONS_PER_TILE;
const BASE_SPEED = 20;
/** SAPC: Speed=6 is 256 x 6 / 100 leptons per tick, ROT=5 is 5 x 360 / 256 degrees per tick. */
const SAPC = { baseSpeed: 15.36, rot: 7.03125 };
const STOCK = {
    acceleration: Math.fround(0.02),
    brake: Math.fround(0.03),
    boost: 1.5,
};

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

interface Move { length: number; straight: boolean; single: boolean; last: boolean; tick: number; done: boolean; facing: number }

interface DriveOptions {
    baseSpeed?: number;
    /** The body facing at the start, in degrees; the first path step's by default. */
    direction?: number;
    /** ROT in degrees per tick, as TechnoRules holds it. */
    rot?: number;
    /** The unit's height over flat ground, in leptons. */
    height?: number;
    offline?: boolean;
    maxTicks?: number;
}

/**
 * Drives the locomotor the way MoveTask does: the path is target-first, the
 * start tile is popped, then for each waypoint selectNextWaypoint ->
 * onNewWaypoint -> tick until done -> splice, and a reached waypoint calls
 * tick() again in the same game tick. Each move records whether the waypoint
 * being flown to had two equal one-tile steps after it (the oracle, computed
 * here independently of the locomotor).
 */
function drive(rules: any, steps: [number, number][], options: DriveOptions = {}): Move[] {
    const start = { rx: 10, ry: 10 };
    const tiles = [start];
    for (const [dx, dy] of steps) {
        const prev = tiles[tiles.length - 1];
        tiles.push({ rx: prev.rx + dx, ry: prev.ry + dy });
    }
    const path: any[] = tiles.map((tile) => ({ tile })).reverse();
    const pos = new Vector2(start.rx * TILE + 128, start.ry * TILE + 128);
    const height = options.height ?? 0;
    const flatTile = (rx: number, ry: number) => ({ rx, ry, z: 0, rampType: 0 });
    const game: any = {
        currentTick: 100,
        rules: { general: { hover: rules } },
        map: {
            tiles: { getByMapCoords: flatTile },
            tileOccupation: { getBridgeOnTile: () => undefined },
        },
    };
    const unit: any = {
        direction: options.direction ?? FacingUtil.fromMapCoords(new Vector2(steps[0][0], steps[0][1])),
        rules: { rot: options.rot ?? 10 },
        onBridge: false,
        robotControlTrait: { isOffline: () => !!options.offline },
        get tile() { return flatTile(Math.floor(pos.x / TILE), Math.floor(pos.y / TILE)); },
        position: {
            getMapPosition: () => pos.clone(),
            tileElevation: Coords.worldToTileHeight(height),
            worldPosition: { y: height },
        },
        moveTrait: { baseSpeed: options.baseSpeed ?? BASE_SPEED, velocity: new Vector3() },
    };
    const destination = new Vector2(tiles[tiles.length - 1].rx * TILE + 128, tiles[tiles.length - 1].ry * TILE + 128);
    const locomotor = new HoverLocomotor(game);
    const moves: Move[] = [];
    const maxTicks = options.maxTicks ?? 2000;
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
            moves.push({ length: new Vector2(result.distance.x, result.distance.z).length(), ...flags, tick: t, done: result.done, facing: unit.direction });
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
 * The leptons moved in each game tick. The step is an integer; the vector it is applied
 * along is normalised with GameMath.sqrt, so its length is rounded back here.
 */
function perTick(moves: Move[]): number[] {
    const out: number[] = [];
    for (const m of moves) {
        out[m.tick] = (out[m.tick] ?? 0) + m.length;
    }
    return out.map((length) => Math.round(length * 1e6) / 1e6);
}

const east = (n: number) => Array.from({ length: n }, () => [1, 0] as [number, number]);

const peak = (moves: Move[]) => Math.max(...moves.map((m) => m.length));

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
    test('AC-4 stock rules, straight 6-tile path: no tick moves more than baseSpeed, and the cap is reached', () => {
        const moves = drive(new HoverRules().readIni(stockGeneral()), [[1, 0], [1, 0], [1, 0], [1, 0], [1, 0], [1, 0]]);
        expect(moves.some((m) => m.straight)).toBe(true);
        expect(peak(moves)).toBeLessThanOrEqual(BASE_SPEED + 1e-9);
        expect(peak(moves.filter((m) => m.straight))).toBeCloseTo(BASE_SPEED, 9);
    });

    test('AC-5 HoverBoost=50% on a straight run peaks at 0.5 x baseSpeed', () => {
        const moves = drive(instantRules(0.5), Array.from({ length: 8 }, () => [1, 0] as [number, number]));
        const straight = moves.filter((m) => m.straight);
        expect(straight.length).toBeGreaterThan(0);
        expect(peak(straight)).toBeCloseTo(0.5 * BASE_SPEED, 9);
    });

    test('AC-5 a diagonal straight run is boosted too', () => {
        const moves = drive(instantRules(0.5), Array.from({ length: 8 }, () => [1, 1] as [number, number]));
        expect(peak(moves.filter((m) => m.straight))).toBeCloseTo(0.5 * BASE_SPEED, 9);
    });

    test('AC-6 HoverBoost=50% where the next two steps differ peaks at baseSpeed', () => {
        const zigzag = Array.from({ length: 8 }, (_, k) => (k % 2 ? [1, 1] : [1, 0]) as [number, number]);
        const moves = drive(instantRules(0.5), zigzag);
        expect(moves.every((m) => !m.straight)).toBe(true);
        const cruising = moves.filter((m) => !m.single && !m.last);
        expect(peak(cruising)).toBeCloseTo(BASE_SPEED, 9);
    });

    test('AC-3 the last straight-looking segment with one step left is not boosted', () => {
        const moves = drive(instantRules(0.5), Array.from({ length: 4 }, () => [1, 0] as [number, number]));
        const oneStepLeft = moves.filter((m) => !m.straight && !m.last && !m.single);
        expect(oneStepLeft.length).toBeGreaterThan(0);
        expect(peak(oneStepLeft)).toBeCloseTo(BASE_SPEED, 9);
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
        expect(bearings).toEqual([0, 8315, 16383, 24451, 32767, -24454, -16383, -8315]);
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
        expect(moves[1].length).toBeCloseTo(1, 9);
    });

    test('AC-3 AC-5 inside the last 256 leptons the SAPC brakes to trunc(15 x 0.5) = 7 and then stops dead', () => {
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
        expect(travelled).toBeCloseTo(6 * TILE, 9);
        // 14 brake ticks down from 15, then half speed to the end.
        expect(near.slice(0, 14)).toEqual([14, 13, 13, 12, 12, 11, 11, 10, 9, 9, 8, 8, 7, 7]);
        expect(near.slice(14, -1).every((length) => length === 7)).toBe(true);
        expect(near.length).toBeGreaterThan(20);
        expect(moves[moves.length - 1].done).toBe(true);
    });

    test('AC-1 AC-8 ordered behind itself the SAPC stands for 9 ticks, then moves while the body turns', () => {
        // Facing east (270 degrees here), ordered one cell west.
        const moves = drive(STOCK, [[-1, 0]], { ...SAPC, direction: 270 });
        const ticks = perTick(moves);
        // 9 ticks behind the gate, then V = 1/18 gives one more zero step.
        expect(ticks.slice(0, 10)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        expect(ticks[10]).toBe(1);
        expect(moves.slice(0, 9).every((m) => !m.done && m.facing === 270)).toBe(true);
        // The body is asked to turn only once the gate is open, at 1 x ROT.
        expect(moves[9].facing).not.toBe(270);
        expect(moves[moves.length - 1].facing).toBe(90);
        expect(ticks.reduce((a, b) => a + b, 0)).toBeCloseTo(TILE, 9);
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
