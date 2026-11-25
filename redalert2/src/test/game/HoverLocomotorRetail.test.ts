import { describe, expect, test } from 'bun:test';
import { IniSection } from '@/data/IniSection';
import { HoverLocomotor, hoverSpeedFraction } from '@/game/gameobject/locomotor/HoverLocomotor';
import { HoverRules } from '@/game/rules/general/HoverRules';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { Coords } from '@/game/Coords';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-hover-boost. Retail's hover speed step 0x515ED0 (called from Hover
// Process 0x514310) takes the target fraction T, multiplies it by
// Rules->HoverBoost (+0x5D8) only when PathDirections[0] != -1 and equals
// PathDirections[1] (asm 494940-494953), and caps the product at 1.0
// (dbl_7E1718, asm 494957-494965). Stock values: rulesmd.ini [General] 349-354.

const TILE = Coords.LEPTONS_PER_TILE;
const BASE_SPEED = 20;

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

interface Move { length: number; straight: boolean; single: boolean; last: boolean }

/**
 * Drives the locomotor the way MoveTask does: the path is target-first, the
 * start tile is popped, then for each waypoint selectNextWaypoint ->
 * onNewWaypoint -> tick until done -> splice. Each move records whether the
 * waypoint being flown to had two equal one-tile steps after it (the oracle,
 * computed here independently of the locomotor).
 */
function drive(rules: any, steps: [number, number][]): Move[] {
    const start = { rx: 10, ry: 10 };
    const tiles = [start];
    for (const [dx, dy] of steps) {
        const prev = tiles[tiles.length - 1];
        tiles.push({ rx: prev.rx + dx, ry: prev.ry + dy });
    }
    const path: any[] = tiles.map((tile) => ({ tile })).reverse();
    const pos = new Vector2(start.rx * TILE + 128, start.ry * TILE + 128);
    const unit: any = {
        direction: FacingUtil.fromMapCoords(new Vector2(steps[0][0], steps[0][1])),
        rules: { rot: 10 },
        get tile() { return { rx: Math.floor(pos.x / TILE), ry: Math.floor(pos.y / TILE) }; },
        position: { getMapPosition: () => pos.clone() },
        moveTrait: { baseSpeed: BASE_SPEED, velocity: new Vector3() },
    };
    const locomotor = new HoverLocomotor(rules);
    const moves: Move[] = [];
    path.pop();
    while (path.length) {
        const waypoint = locomotor.selectNextWaypoint(unit, path);
        const i = path.indexOf(waypoint);
        const step = (a: any, b: any) => [b.tile.rx - a.tile.rx, b.tile.ry - a.tile.ry];
        const straight = i >= 2 &&
            step(path[i], path[i - 1]).join() === step(path[i - 1], path[i - 2]).join();
        const single = moves.length === 0 && path.length === 1;
        const last = path.length === 1;
        const target = new Vector2(waypoint.tile.rx * TILE + 128, waypoint.tile.ry * TILE + 128);
        locomotor.onNewWaypoint(unit, target, path);
        for (let t = 0; t < 1000; t++) {
            const result = locomotor.tick(unit, target);
            pos.add(new Vector2(result.distance.x, result.distance.z));
            moves.push({ length: new Vector2(result.distance.x, result.distance.z).length(), straight, single, last });
            if (result.done) {
                break;
            }
        }
        path.splice(i);
    }
    return moves;
}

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
