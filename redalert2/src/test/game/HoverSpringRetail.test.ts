import { describe, expect, test } from 'bun:test';
import { HoverBobTrait, hoverBobPeriod, hoverSpringStep } from '@/game/gameobject/trait/HoverBobTrait';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { retailCos, retailSin, retailSinTable } from '@/game/math/RetailSin';
import { retailAtan2, retailAtanTable } from '@/game/math/RetailAtan';
import { Coords } from '@/game/Coords';
import { Vector2 } from '@/game/math/Vector2';
import { fnv32a } from '@/util/math';
import { IniSection } from '@/data/IniSection';
import { HoverRules } from '@/game/rules/general/HoverRules';

// Task yr-hover-spring-and-ramp. Retail's hover height spring 0x513D20 (ReSource asm
// 491562-491745), run by Hover Process 0x514310 at the end of every frame. The x87 runs
// under round toward zero, the ini keys are what ReadDouble gives (SPEC-RULES-20), and the sine is the exe's
// table (Math::SinCos 0x4CACB0, flt_84F084).

/**
 * Stock rulesmd.ini:349-354 [General] hover keys, read by the game's own reader, and
 * [AudioVisual] Gravity=6. HoverDampen=40% reads as float32(40) x 0.01 under chop,
 * 0.39999999999999997 (SPEC-RULES-20a); HoverBob=.04 as the float32 0.03999999910593033.
 */
const HOVER = new HoverRules().readIni(new IniSection('General').fromJson({
    HoverHeight: '120',
    HoverDampen: '40%',
    HoverBob: '.04',
    HoverBoost: '150%',
    HoverAcceleration: '.02',
    HoverBrake: '.03',
}));
const RULES = { height: HOVER.height, bob: HOVER.bob, dampen: HOVER.dampen, gravity: 6 };

const step = (height: number, vz: number, input: Partial<{ phase: number; oddId: boolean; powered: boolean; groundAheadHigher: boolean }> = {}) =>
    hoverSpringStep({ height, vz }, { phase: 0, oddId: true, powered: true, groundAheadHigher: false, ...input }, RULES);

interface Scene {
    unit: any;
    world: any;
    trait: HoverBobTrait;
    /** The unit's height over its floor, in leptons. */
    height(): number;
    tick(): number;
}

/** A hover unit on a flat map, driven through the trait the way the game does. */
function scene(id: number, options: { magnetized?: () => boolean; offline?: () => boolean; nextPathStep?: Vector2; tiles?: Record<string, { z: number; rampType: number }>; rules?: typeof RULES } = {}): Scene {
    const rules = options.rules ?? RULES;
    const tileAt = (rx: number, ry: number) => ({ rx, ry, z: 0, rampType: 0, ...options.tiles?.[`${rx},${ry}`] });
    const position: any = {
        tile: tileAt(5, 5),
        tileElevation: 0,
        getTileOffset: () => new Vector2(128, 128),
    };
    const unit: any = {
        id,
        position,
        get tile() { return position.tile; },
        onBridge: false,
        magnetizedTrait: { isActive: () => !!options.magnetized?.() },
        robotControlTrait: { isOffline: () => !!options.offline?.() },
        moveTrait: { locomotor: options.nextPathStep ? { nextPathStep: options.nextPathStep } : undefined },
    };
    const world: any = {
        currentTick: 0,
        rules: {
            general: { hover: rules },
            audioVisual: { gravity: rules.gravity },
        },
        map: {
            tiles: { getByMapCoords: tileAt },
            tileOccupation: { getBridgeOnTile: () => undefined },
        },
    };
    const trait = new HoverBobTrait();
    (trait as any)[NotifySpawn.onSpawn](unit, world);
    const height = () => Math.round(Coords.tileHeightToWorld(position.tileElevation));
    return {
        unit,
        world,
        trait,
        height,
        tick() {
            (trait as any)[NotifyTick.onTick](unit, world);
            world.currentTick++;
            return height();
        },
    };
}

const run = (s: Scene, ticks: number) => Array.from({ length: ticks }, () => s.tick());

describe('retailSin is the exe table sine (Math::SinCos 0x4CACB0, flt_84F084)', () => {
    test('AC-15 the table entries at 0, 2048, 4096 and 6144 are the exe values', () => {
        const table = retailSinTable();
        expect(table[0]).toBe(0);
        expect(table[2048]).toBe(1);
        // The x87 fsin of the double pi, not 0 and not the 1.2246467991473532e-16 of a libm.
        expect(table[4096]).toBe(1.2246063538223773e-16);
        expect(table[6144]).toBe(-1);
    });

    test('AC-15 the whole table is the exe table: its FNV-1a hash, and an entry one ulp under Math.fround', () => {
        const table = retailSinTable();
        // FNV-1a over the 32768 little-endian bytes of cache/gamemd.exe at file offset 0x44F084: one turn.
        expect(fnv32a(new Uint8Array(table.buffer, table.byteOffset, 8192 * 4))).toBe(0xdb77877f);
        // Entry 4 is the double sine truncated to a float32; rounding to nearest gives ...7717.
        expect(table[4]).toBe(0.0030679565388709307);
        expect(Math.fround(Math.sin((4 * 2 * Math.PI) / 8192))).toBe(0.0030679567717015743);
    });

    test('the index is trunc(angle x 2607.5945f) / 2, taken up by one for an odd product', () => {
        const table = retailSinTable();
        expect(retailSin(0)).toBe(0);
        // pi/2 x 2607.5945 = 4095.99..., odd 4095: index 2047 + 1.
        expect(retailSin(Math.PI / 2)).toBe(table[2048]);
        // 0.001 x 2607.59 = 2.6: index 1, no carry. 0.0012 x 2607.59 = 3.1: index 1 + 1.
        expect(retailSin(0.001)).toBe(table[1]);
        expect(retailSin(0.0012)).toBe(table[2]);
        // A negative angle: -4095 / 2 = -2047 (C division), plus 8192, plus the odd carry.
        expect(retailSin(-Math.PI / 2)).toBe(table[6146]);
    });
});

// Task yr-hover-heading-motion (5.4zj), AC-8. The cosine entry point 0x4CAD00 (ReSource
// `Math::ArcTan2`, asm 354123-354160) reads the same table a quarter turn on: its index is
// the sine index plus 2048, up to 10239. The expected values below were read from
// cache/gamemd.exe (file offset 0x44F084 + 4 x index) by an independent script.
describe('retailCos is the exe table cosine (0x4CAD00, flt_84F084 a quarter turn on)', () => {
    test('5.4zj AC-8 the table holds the 10240 entries of the exe, entry 8192 included', () => {
        const table = retailSinTable();
        expect(table.length).toBe(10240);
        // FNV-1a over the 40960 little-endian bytes of cache/gamemd.exe at file offset 0x44F084.
        expect(fnv32a(new Uint8Array(table.buffer, table.byteOffset, table.byteLength))).toBe(0x746ee786);
        // Entry 8192 (file offset 0x457084, bits 0xA58D3000) is the x87 fsin of the double 2 pi, not 0.
        expect(table[8192]).toBe(-2.4492127076447545e-16);
        expect(table[8193]).toBe(0.0007669902988709509);
        expect(table[10239]).toBe(0.9999997019767761);
    });

    test('5.4zj AC-8 retailCos reads entry index + 2048, taken up by one for an odd product below 10239', () => {
        expect(retailCos(0)).toBe(1);
        // pi/2 x 2607.5945 = 4095.99..., odd 4095: 2047 + 2048, plus the carry, is entry 4096.
        expect(retailCos(Math.PI / 2)).toBe(1.2246063538223773e-16);
        // -4095 / 2 = -2047 (C division), plus 8192, plus 2048, plus the carry: entry 8194.
        expect(retailCos(-Math.PI / 2)).toBe(0.0015339801320806146);
        // 6.283 x 2607.5945 = 16383.5, odd: entry 8191 + 2048 = 10239 takes no carry.
        expect(retailCos(6.283)).toBe(0.9999997019767761);
    });

    test('5.4zj AC-8 the angle of a due south heading reads entry 8192, a cosine below zero', () => {
        // Hover Process: angle = (heading - 0x3FFF) x dbl_7E2810 (asm 492568-492572).
        // Heading 32767: 16384 x -9.587672516830327e-05 x 2607.5945 = -4096.1, index -2048 + 8192 + 2048.
        const south = 16384 * -9.587672516830327e-05;
        expect(retailCos(south)).toBe(-2.4492127076447545e-16);
        expect(retailSin(south)).toBe(-1);
        // Heading -16383, due west: the sine reads entry 4096 and the cosine entry 6144.
        const west = -32766 * -9.587672516830327e-05;
        expect(retailSin(west)).toBe(1.2246063538223773e-16);
        expect(retailCos(west)).toBe(-1);
        // The diagonals of hoverFacing, 8315 and 24451: entries 3057 and 9233.
        expect(retailCos((8315 - 0x3fff) * -9.587672516830327e-05)).toBe(0.7151949405670166);
        expect(retailCos((24451 - 0x3fff) * -9.587672516830327e-05)).toBe(0.7162662148475647);
    });
});

describe('retailAtan2 is the exe table arctangent (Math::CalcAngle 0x4CAE30, flt_8610B4)', () => {
    test('the table is the exe table, and a ratio of 1 reads entry 40', () => {
        const table = retailAtanTable();
        expect(table.length).toBe(4097);
        // FNV-1a over the 16388 little-endian bytes of cache/gamemd.exe at file offset 0x4610B4.
        expect(fnv32a(new Uint8Array(table.buffer, table.byteOffset, table.byteLength))).toBe(0x5e1d071c);
        expect(retailAtan2(256, 256)).toBe(table[40]);
        expect(table[40]).toBe(0.7735263109207153);
    });

    test('the axes and the quadrants', () => {
        expect(retailAtan2(0, 0)).toBe(0);
        expect(retailAtan2(0, 5)).toBe(0);
        expect(retailAtan2(5, 0)).toBe(1.5707963705062866);
        expect(retailAtan2(-5, 0)).toBe(-1.5707963705062866);
        expect(retailAtan2(0, -5)).toBe(Math.PI);
        const a = retailAtanTable()[40];
        expect(retailAtan2(-7, 7)).toBe(-a);
        expect(retailAtan2(7, -7)).toBe(Math.PI - a);
        expect(retailAtan2(-7, -7)).toBe(-(Math.PI - a));
        // A ratio past the table reads pi/2.
        expect(retailAtan2(1000, 1)).toBe(1.5707963705062866);
    });
});

describe('one frame of the spring (0x513D20)', () => {
    test('AC-10 a powered hover below HoverHeight adds G x (2HH - h) / HH to vz', () => {
        // (240 - 100) / 120 = 1.1666666666666665 under chop, x 6 = 6.999999999999999,
        // - 6 = 0.9999999999999991, x HoverDampen 0.39999999999999997 (40% through the
        // reader). Round to nearest would give 0.39999999999999963.
        expect(step(100, 0)).toEqual({ height: 100, vz: 0.3999999999999996 });
        // Unpowered: only gravity, (0 - 6) x HoverDampen.
        expect(step(100, 0, { powered: false })).toEqual({ height: 100, vz: -2.3999999999999995 });
        // At HoverHeight and above there is no lift.
        expect(step(120, 0).vz).toBe(-2.3999999999999995);
        expect(step(119, 0).vz).toBeGreaterThan(-2.4);
    });

    test('AC-11 below HH / 4 the spring adds trunc(G / 3), powered or not', () => {
        // 29 < 30: (0 + 2 - 6) x HoverDampen.
        expect(step(29, 0, { powered: false }).vz).toBe(-1.5999999999999999);
        // 30 is not below 30: (0 - 6) x HoverDampen.
        expect(step(30, 0, { powered: false }).vz).toBe(-2.3999999999999995);
        // Powered, both terms: ((240 - 29) / 120 x 6 + 2 - 6) x HoverDampen.
        expect(step(29, 0).vz).toBe(2.619999999999999);
    });

    test('AC-12 vz becomes (vz - G) x HoverDampen, and the height takes trunc(h + vz)', () => {
        expect(step(130, 10)).toEqual({ height: 140, vz: 1.5999999999999999 });
        expect(step(130, -3.7).height).toBe(126);
    });

    test('AC-13 a height below 0 becomes 0 with vz 0, before the lift is added', () => {
        // trunc(3 - 10) = -7: height 0, vz 0; then ((240 - 3) / 120 x 6 + 2 - 6) x HoverDampen.
        expect(step(3, -10)).toEqual({ height: 0, vz: 3.139999999999999 });
    });

    test('AC-14 the bob period is 35 frames for an odd id and 39 for an even one at HoverBob=.04f', () => {
        expect(hoverBobPeriod(RULES.bob, true)).toBe(35);
        expect(hoverBobPeriod(RULES.bob, false)).toBe(39);
        // The double 0.04 would give 36: the float32 key and the chop decide the integer.
        expect(hoverBobPeriod(0.04, true)).toBe(36);
    });

    test('AC-14 the bob is 2 x sin(2pi x (phase mod P) / p): a quarter period in, the height gains 2', () => {
        // Phase 9 of 35: 9 x 2pi / 35.99999919 is just past pi/2, table index 2048, sine 1.0.
        expect(step(130, 0, { phase: 9 }).height).toBe(132);
        // Phase 8: 2 x sin(1.396) = 1.96, trunc(131.96) = 131.
        expect(step(130, 0, { phase: 8 }).height).toBe(131);
        // Phase 35 wraps to 0.
        expect(step(130, 0, { phase: 35 }).height).toBe(130);
        expect(step(130, 0, { phase: 35 + 9 }).height).toBe(132);
        // An even id has not wrapped at 35.
        expect(step(130, 0, { phase: 35, oddId: false }).height).toBe(128);
    });

    test('AC-16 with higher ground one path step ahead the spring reads h - HH', () => {
        // h' = 130 - 120 = 10: ((240 - 10) / 120 x 6 + 2 - 6) x HoverDampen against no lift at 130.
        expect(step(130, 0, { groundAheadHigher: true }).vz).toBe(2.9999999999999987);
        expect(step(130, 0).vz).toBe(-2.3999999999999995);
    });
});

describe('the hover unit rides the spring (HoverBobTrait)', () => {
    test('a new unit starts on the floor and the spring lifts it', () => {
        const s = scene(1);
        expect(s.height()).toBe(0);
        expect(run(s, 10)).toEqual([0, 4, 9, 14, 19, 24, 29, 35, 40, 44]);
    });

    test('AC-14 the settled height repeats every 35 ticks for an odd id and every 39 for an even one', () => {
        for (const [id, period, other] of [[1, 35, 39], [2, 39, 35]]) {
            const s = scene(id);
            const heights = run(s, 600).slice(300);
            const repeats = (p: number) => heights.slice(0, 200).every((h, i) => h === heights[i + p]);
            expect(repeats(period)).toBe(true);
            expect(repeats(other)).toBe(false);
            expect(repeats(36)).toBe(false);
        }
    });

    test('the settled height stays inside 80..103 (odd id) and 78..101 (even id): the range the live scenario reads', () => {
        const odd = run(scene(1), 600).slice(200);
        expect([Math.min(...odd), Math.max(...odd)]).toEqual([80, 103]);
        const even = run(scene(2), 600).slice(200);
        expect([Math.min(...even), Math.max(...even)]).toEqual([78, 101]);
    });

    test('AC-16 a path step onto higher ground lifts the unit about a level', () => {
        const flat = scene(1, { nextPathStep: new Vector2(1, 0) });
        const rising = scene(1, { nextPathStep: new Vector2(1, 0), tiles: { '6,5': { z: 1, rampType: 0 } } });
        const flatHeights = run(flat, 300).slice(200);
        const risingHeights = run(rising, 300).slice(200);
        expect(Math.max(...flatHeights)).toBe(103);
        expect(Math.min(...risingHeights)).toBeGreaterThan(160);
        // With no path step there is no look-ahead, whatever the ground.
        const idle = scene(1, { tiles: { '6,5': { z: 1, rampType: 0 } } });
        expect(Math.max(...run(idle, 300).slice(200))).toBe(103);
    });

    test('AC-17 a magnetized unit keeps its height, and the spring takes over again after', () => {
        let held = false;
        const s = scene(1, { magnetized: () => held });
        run(s, 200);
        held = true;
        s.unit.position.tileElevation = Coords.worldToTileHeight(500);
        expect(run(s, 50).every((h) => h === 500)).toBe(true);
        held = false;
        s.unit.position.tileElevation = 0;
        expect(s.tick()).toBeGreaterThan(0);
        expect(run(s, 400).slice(200).every((h) => h >= 80 && h <= 103)).toBe(true);
    });

    test('an unpowered hover (Robot Tank offline) sinks to the floor and stays there', () => {
        let offline = false;
        const s = scene(1, { offline: () => offline });
        run(s, 200);
        offline = true;
        const sinking = run(s, 60);
        expect(sinking[0]).toBeLessThan(103);
        expect(sinking.slice(30).every((h) => h === 0)).toBe(true);
        offline = false;
        expect(run(s, 300).slice(200).every((h) => h >= 80)).toBe(true);
    });

    test('rising ground under the unit takes height away: the absolute Z is kept across the step', () => {
        const s = scene(1);
        run(s, 200);
        const before = s.height();
        // The floor comes up a quarter level (26 leptons) between two ticks.
        s.unit.position.tile = { rx: 5, ry: 5, z: 0.25, rampType: 0 };
        const after = s.tick();
        expect(after).toBeLessThan(before - 15);
        expect(after).toBeGreaterThan(before - 40);
    });

    test('a full ramp under the unit takes exactly one level of whole leptons away, with no drift per step', () => {
        // HoverDampen 0 and HoverBob 0 make the spring the identity on the height: vz is
        // 0 after every step and there is no bob. The height then reads the floor shift alone.
        const s = scene(1, { rules: { ...RULES, bob: 0, dampen: 0 }, tiles: { '5,5': { z: 0, rampType: 1 } } });
        let x = 0;
        s.unit.position.getTileOffset = () => new Vector2(x, 128);
        s.unit.position.tileElevation = Coords.worldToTileHeight(200);
        expect(s.tick()).toBe(200);
        // Ramp type 1 rises one level along x. 16 steps of 16 leptons cross it; each step
        // takes a fractional 6.53 leptons of floor, which must not round on its own.
        const heights: number[] = [];
        for (x = 16; x <= 256; x += 16) {
            heights.push(s.tick());
        }
        const level = Math.round(Coords.tileHeightToWorld(1));
        expect(level).toBe(105);
        expect(heights[heights.length - 1]).toBe(200 - level);
        // Every step is the change of the whole-lepton floor: 6 or 7.
        const drops = heights.map((h, i) => (i === 0 ? 200 : heights[i - 1]) - h);
        expect(drops.every((d) => d === 6 || d === 7)).toBe(true);
        expect(drops.reduce((a, b) => a + b, 0)).toBe(level);
    });
});
