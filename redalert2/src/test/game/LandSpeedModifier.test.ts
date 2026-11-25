import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { LandRules } from '@/game/rules/LandRules';
import { SpeedType } from '@/game/type/SpeedType';

/** The float32 with the given bit pattern, as a double. */
function f32(bits: number): number {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, bits);
    return view.getFloat32(0);
}

// Stock rulesmd.ini land sections, verbatim
// (kflow/sources/gamemd-decompile/cache/rulesmd.ini:30182-30319).
const STOCK_LANDS = `
[Clear]
Foot=100%
Track=100%
Wheel=100%
Float=0%
Hover=50%
Amphibious=80%
FloatBeach=0%
Buildable=yes

[Rough]
Foot=100%
Track=100%
Wheel=100%
Float=0%
Hover=50%
Amphibious=80%
FloatBeach=0%
Buildable=yes

[Road]
Foot=100%
Track=100%
Wheel=100%
Hover=75%
Float=0%
FloatBeach=0%
Amphibious=100%
Buildable=yes

[Water]
Foot=0%
Track=0%
Wheel=0%
Hover=100%
Float=100%
FloatBeach=100%
Amphibious=100%
Buildable=no

[Rock]
Foot=0%
Track=0%
Wheel=0%
Float=0%
FloatBeach=0%
Hover=0%
Amphibious=0%
Buildable=no

[Wall]
Foot=0%
Track=0%
Wheel=0%
Float=0%
FloatBeach=0%
Hover=0%
Amphibious=0%
Buildable=no

[Tiberium]
Foot=90%
Track=70%
Wheel=50%
Float=0%
FloatBeach=0%
Hover=50%
Amphibious=50%
Buildable=no

[Weeds]
Foot=50%
Track=70%
Wheel=50%
Float=0%
FloatBeach=0%
Hover=100%
Amphibious=50%
Buildable=no

[Beach]
Foot=0%
Track=0%
Wheel=0%
Float=0%
FloatBeach=100%
Hover=75%
Amphibious=60%
Buildable=no

[Ice]
Foot=50%
Track=80%
Wheel=50%
Float=0%
FloatBeach=0%
Hover=100%
Amphibious=50%
Buildable=no

[Railroad]
Foot=90%
Track=100%
Wheel=50%
Float=0%
FloatBeach=0%
Hover=100%
Amphibious=50%
Buildable=no

[Tunnel]
Foot=100%
Track=100%
Wheel=100%
Float=0%
FloatBeach=0%
Hover=100%
Amphibious=100%
Buildable=no
`;

const LAND_NAMES = ['Clear', 'Rough', 'Road', 'Water', 'Rock', 'Wall', 'Tiberium', 'Weeds', 'Beach', 'Ice', 'Railroad', 'Tunnel'];
const SPEED_TYPES = [
    SpeedType.Foot, SpeedType.Track, SpeedType.Wheel, SpeedType.Hover,
    SpeedType.Float, SpeedType.FloatBeach, SpeedType.Amphibious, SpeedType.Winged,
];

const stockIni = new IniFile(STOCK_LANDS);
const land = (name: string): LandRules => {
    const section = stockIni.sections.get(name);
    if (!section) {
        throw new Error(`fixture has no [${name}] section`);
    }
    return new LandRules().readIni(section);
};

// The rule the port shipped before this change (LandRules at 15ef5eb8),
// computed from the raw table: every non-zero percent except Track and Wheel
// was raised to 1, and Foot was barred wherever Track was zero.
function oldRule(name: string, speedType: SpeedType): number {
    const section = stockIni.sections.get(name)!;
    const raw = (st: SpeedType): number | undefined =>
        section.has(SpeedType[st]) ? section.getNumber(SpeedType[st]) : undefined;
    if (speedType === SpeedType.Foot && raw(SpeedType.Track) === 0) {
        return 0;
    }
    let modifier = raw(speedType) ?? 1;
    if (speedType !== SpeedType.Track && speedType !== SpeedType.Wheel && modifier > 0) {
        modifier = 1;
    }
    return modifier;
}

describe('LandRules.getSpeedModifier — retail LoadSpeedTypes 0x674000', () => {
    // Retail LoadSpeedTypes (asm:1079584-1079605): ReadDouble (float32 of the text; a `%` text
    // x 0.01 under chop, asm:526125-526131), kept below 1.0 else 1.0, then `fstp dword` under chop.
    test('AC-1: Foot on stock [Tiberium] is 0.9', () => {
        // Foot=90%: chop(f32(90) x 0.01) = 0.8999999999999999, stored chopped: 0x3F666666.
        expect(land('Tiberium').getSpeedModifier(SpeedType.Foot)).toBe(f32(0x3F666666));
    });

    test('AC-2: Track on stock [Tiberium] is 0.7', () => {
        // Track=70%: chop(f32(70) x 0.01), stored chopped: 0x3F333333.
        expect(land('Tiberium').getSpeedModifier(SpeedType.Track)).toBe(f32(0x3F333333));
    });

    test('AC-3: Hover on stock [Clear] is 0.5', () => {
        expect(land('Clear').getSpeedModifier(SpeedType.Hover)).toBe(0.5);
    });

    test('AC-4: Amphibious on stock [Clear] is 0.8', () => {
        // Amphibious=80%: chop(f32(80) x 0.01) = 0.7999999999999999, stored chopped: 0x3F4CCCCC,
        // one float32 ulp under the nearest float32 of 0.8 (0x3F4CCCCD).
        expect(land('Clear').getSpeedModifier(SpeedType.Amphibious)).toBe(f32(0x3F4CCCCC));
    });

    test('AC-5: Winged is 1 on every land', () => {
        for (const name of LAND_NAMES) {
            expect({ name, value: land(name).getSpeedModifier(SpeedType.Winged) }).toEqual({ name, value: 1 });
        }
        const forced = new LandRules().readIni(new IniFile('[X]\nWinged=40%\n').sections.get('X')!);
        expect(forced.getSpeedModifier(SpeedType.Winged)).toBe(1);
    });

    test('AC-6: a land key above 100% is capped at 1', () => {
        const section = new IniFile('[Modded]\nTrack=150%\nWheel=120%\nFoot=200%\nHover=101%\n').sections.get('Modded')!;
        const rules = new LandRules().readIni(section);
        expect(rules.getSpeedModifier(SpeedType.Track)).toBe(1);
        expect(rules.getSpeedModifier(SpeedType.Wheel)).toBe(1);
        expect(rules.getSpeedModifier(SpeedType.Foot)).toBe(1);
        expect(rules.getSpeedModifier(SpeedType.Hover)).toBe(1);
    });

    test('AC-7: the non-zero (passable) cells of the 12x8 stock table do not move', () => {
        const mismatches: string[] = [];
        let nonZero = 0;
        for (const name of LAND_NAMES) {
            for (const st of SPEED_TYPES) {
                const now = land(name).getSpeedModifier(st);
                const before = oldRule(name, st);
                if ((now > 0) !== (before > 0)) {
                    mismatches.push(`${name}/${SpeedType[st]}: before ${before}, now ${now}`);
                }
                if (now > 0) {
                    nonZero++;
                }
            }
        }
        expect(mismatches).toEqual([]);
        // Guard against a vacuous pass: the stock table has passable and
        // impassable cells (12 lands x 8 types, 37 of them zero).
        expect(nonZero).toBe(59);
    });
});
