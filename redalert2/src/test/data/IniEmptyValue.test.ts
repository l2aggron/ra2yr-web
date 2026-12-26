import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';

// Retail INIClass::LoadFile (asm:521640-521704) trims the text after `=`, cuts it at `;`, and
// skips the line when nothing is left. A line with no `=` is skipped too.
const read = (text: string) => new IniFile(text).getSection('A')!;

test('AC-1: a key with an empty value is absent', () => {
    const section = read('[A]\nEmpty=\nSpaces=   \nComment= ;note\nNoEquals\nKept=1\n');
    expect([...section.entries.keys()]).toEqual(['Kept']);
});
test('AC-2: an empty value does not replace an earlier one in the same file', () => {
    expect(read('[A]\nTrack=80%\nTrack=\n').getString('Track')).toBe('80%');
});
test('AC-3: the empty key of a map keeps the value of the rules file', () => {
    const rules = new IniFile('[Clear]\nTrack=80%\nWheel=70%\n');
    rules.mergeWith(new IniFile('[Clear]\nTrack=\nWheel=50%\n'));
    const clear = rules.getSection('Clear')!;
    expect([clear.getString('Track'), clear.getString('Wheel')]).toEqual(['80%', '50%']);
});
test('AC-4: a section with only empty keys still exists', () => {
    expect(read('[A]\nEmpty=\n')).toBeDefined();
});
