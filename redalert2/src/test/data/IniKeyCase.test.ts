import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';

// SPEC-RULES-17. Retail INIClass finds a section and a key by the CRC32 of the
// exact name bytes (HashTableSection_Find 0x526B10 -> Checksummer::Add_Buffer
// 0x4A1DE0 -> CRC32::Compute, no case folding), so the lookup is case-sensitive.
// These tests pin that our IniSection/IniFile do the same.

describe('ini lookup is case-sensitive, as retail', () => {
    test('AC-1: Maxdebris=3 is not found under MaxDebris', () => {
        const section = new IniFile('[AMCV]\nMaxdebris=3\n').getSection('AMCV')!;
        expect(section.getNumber('MaxDebris')).toBe(0);
        expect(section.getNumber('Maxdebris')).toBe(3);
    });

    test('AC-2: [e1] is not found under E1', () => {
        const ini = new IniFile('[e1]\nStrength=125\n');
        expect(ini.getSection('E1')).toBeUndefined();
        expect(ini.getSection('e1')).toBeDefined();
    });

    test('AC-3: Foo and foo are two keys; get("Foo") returns the Foo line', () => {
        const section = new IniFile('[S]\nFoo=1\nfoo=2\n').getSection('S')!;
        expect(section.get('Foo')).toBe('1');
    });

    test('AC-4: Foo and foo are two keys; get("foo") returns the foo line', () => {
        const section = new IniFile('[S]\nFoo=1\nfoo=2\n').getSection('S')!;
        expect(section.get('foo')).toBe('2');
    });
});
