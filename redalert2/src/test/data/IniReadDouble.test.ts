import { describe, expect, test } from 'bun:test';
import { IniSection } from '@/data/IniSection';
import { X87Chop } from '@/game/math/X87Chop';

// Retail INIClass::ReadDouble 0x5283D0 (ReSource INIClass__ReadDouble_Overwrite, asm:525937):
// sscanf("%f") into a dword, fld dword, fstp qword -- the nearest float32 of the text; a text
// with '%' (strchr, asm:526125) is then multiplied by the double at 0x7E3808 under chop. That
// double is 0x3F847AE147AE147B = 0.01, read from cache/gamemd.exe (.rdata, file offset 0x3E3808).
function section(entries: Record<string, string>): IniSection {
    const s = new IniSection('Test');
    for (const [k, v] of Object.entries(entries)) s.set(k, v);
    return s;
}

describe('IniSection.getDouble (retail INIClass::ReadDouble)', () => {
    test('plain value is the nearest float32', () => {
        // AC-1
        const v = section({ K: '0.7' }).getDouble('K', 1);
        expect(v).toBe(Math.fround(0.7));
        expect(v).not.toBe(0.7);
    });

    test('absent key keeps the double default', () => {
        // AC-2: loc_528525/loc_528588 return the caller's default (arg_8) with no float32 step.
        expect(section({}).getDouble('K', 0.7)).toBe(0.7);
        expect(section({}).getDouble('K')).toBe(0);
    });

    test('percent is float32 × 0.01 under chop', () => {
        // AC-3: the smallest n in 1..1000 whose retail value differs from n / 100.
        let n = 0;
        for (let i = 1; i <= 1000; i++) {
            if (X87Chop.mul(Math.fround(i), 0.01) !== i / 100) { n = i; break; }
        }
        expect(n).toBe(5);
        const v = section({ K: `${n}%` }).getDouble('K');
        expect(v).toBe(X87Chop.mul(Math.fround(n), 0.01));
        expect(v).not.toBe(n / 100);
        // The '%' factor applies to the float32 of the number, not to its double.
        expect(section({ K: '0.7%' }).getDouble('K')).toBe(X87Chop.mul(Math.fround(0.7), 0.01));
    });

    test('unparseable text keeps the default', () => {
        // AC-4
        const warn = console.warn;
        console.warn = () => {};
        try {
            expect(section({ K: 'abc' }).getDouble('K', 0.7)).toBe(0.7);
            expect(section({ K: 'x%' }).getDouble('K', 2)).toBe(2);
        } finally {
            console.warn = warn;
        }
    });
});
