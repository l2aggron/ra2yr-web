import { describe, expect, test } from 'bun:test';
import { CsfFile, CsfLanguage } from '@/data/CsfFile';
import { Strings } from '@/data/Strings';
import { DataStream } from '@/data/DataStream';
import { VirtualFile } from '@/data/vfs/VirtualFile';

// The on-disk flag CsfFile compares against to detect a "STRW" value entry, built
// the same way the parser does (reversed "STRW" bytes read back as a little-endian uint32).
const STRW_FLAG = new Uint32Array(new Uint8Array(Array.from('STRW').map(c => c.charCodeAt(0)).reverse()).buffer)[0];

// A CSF value is stored as a wide-char count followed by that many UTF-16LE code
// units, each byte bitwise-NOT'ed (its own inverse, so encoding == decoding).
function writeCsfValue(stream: DataStream, value: string): void {
    stream.writeInt32(value.length);
    for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        stream.writeUint8(~(code & 0xFF) & 0xFF);
        stream.writeUint8(~((code >> 8) & 0xFF) & 0xFF);
    }
}

interface CsfPairSpec {
    value?: string;
    strwExtra?: string;
}

interface CsfLabelSpec {
    name: string;
    value?: string;
    numPairs?: number;
    strwExtra?: string;
    // Explicit per-pair values, for entries declaring more than one pair where each
    // pair's contents (and STRW-ness) need to be controlled individually.
    pairs?: CsfPairSpec[];
}

// Writes one on-disk value block: a 4-byte flags/magic word (0, or the STRW magic),
// the wide-char value, and — for a STRW pair — a trailing (length, ASCII chars)
// extra string. This is the full shape of a "pair" as CsfFile.readValueBlock reads it.
function writeCsfPair(stream: DataStream, pair: CsfPairSpec): void {
    stream.writeInt32(pair.strwExtra !== undefined ? STRW_FLAG : 0);
    writeCsfValue(stream, pair.value ?? '');
    if (pair.strwExtra !== undefined) {
        stream.writeInt32(pair.strwExtra.length);
        stream.writeString(pair.strwExtra);
    }
}

// Assembles a minimal, well-formed CSF buffer: header + one entry per label, in
// the exact byte shape CsfFile.fromVirtualFile expects to read.
function buildCsfBuffer(labels: CsfLabelSpec[]): ArrayBuffer {
    const stream = new DataStream();
    stream.writeInt32(0); // file magic, unread by the parser
    stream.writeInt32(3); // version, unread
    stream.writeInt32(labels.length);
    stream.writeInt32(0); // declared string count, unread
    stream.writeInt32(0); // unused
    stream.writeInt32(CsfLanguage.EnglishUS);
    for (const label of labels) {
        stream.writeInt32(0); // LBL magic, unread
        const pairs = label.pairs ?? [{ value: label.value, strwExtra: label.strwExtra }];
        const numPairs = label.pairs ? label.pairs.length : (label.numPairs ?? 1);
        stream.writeInt32(numPairs);
        stream.writeInt32(label.name.length);
        stream.writeString(label.name);
        if (label.pairs) {
            // Explicit pairs given: write exactly those, each a full value block.
            for (const pair of pairs) {
                writeCsfPair(stream, pair);
            }
        }
        else if (numPairs === 1) {
            writeCsfPair(stream, { value: label.value ?? '', strwExtra: label.strwExtra });
        }
        else {
            // A real entry that declares N pairs carries N full value blocks on disk,
            // each with its own flags/magic word, not just a bare (length, chars) pair.
            for (let p = 0; p < numPairs; p++) {
                writeCsfPair(stream, { value: label.value ?? 'AA' });
            }
        }
    }
    return stream.buffer;
}

function loadCsf(labels: CsfLabelSpec[]): CsfFile {
    const stream = new DataStream(buildCsfBuffer(labels));
    return new CsfFile(new VirtualFile(stream, 'test.csf'));
}

describe('a label the CSF defines (AC-1)', () => {
    test('resolves through Strings.get after being loaded from the CSF', () => {
        const csf = loadCsf([{ name: 'GUI:MainMenu', value: 'Main Menu' }]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:MainMenu')).toBe('Main Menu');
    });
});

describe('case-insensitive lookup (AC-2)', () => {
    test('every case variant of a loaded label returns the same text', () => {
        const csf = loadCsf([{ name: 'GUI:Options', value: 'Options' }]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:Options')).toBe('Options');
        expect(strings.get('gui:options')).toBe('Options');
        expect(strings.get('GUI:OPTIONS')).toBe('Options');
    });
});

describe('an entry declaring a pair count other than 1 (AC-3)', () => {
    test('labels declared after the odd-pair-count entry still load', () => {
        const csf = loadCsf([
            { name: 'GUI:Weird', value: 'AA', numPairs: 2 },
            { name: 'GUI:MainMenu', value: 'Main Menu' },
            { name: 'GUI:Options', value: 'Options' },
        ]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:MainMenu')).toBe('Main Menu');
        expect(strings.get('GUI:Options')).toBe('Options');
    });
});

describe('an entry carrying a STRW extra wide-string (AC-4)', () => {
    test('labels declared after the STRW entry still load', () => {
        const csf = loadCsf([
            { name: 'GUI:Speaker', value: 'Hello', strwExtra: 'SpeakerName' },
            { name: 'GUI:MainMenu', value: 'Main Menu' },
        ]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:MainMenu')).toBe('Main Menu');
    });

    test('labels declared after a multi-pair entry with a STRW pair still load (AC-3 x AC-4)', () => {
        const csf = loadCsf([
            {
                name: 'GUI:Weird',
                pairs: [
                    { value: 'AA', strwExtra: 'SpeakerName' },
                    { value: 'BB' },
                ],
            },
            { name: 'GUI:MainMenu', value: 'Main Menu' },
            { name: 'GUI:Options', value: 'Options' },
        ]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:MainMenu')).toBe('Main Menu');
        expect(strings.get('GUI:Options')).toBe('Options');
    });
});

describe('a label the CSF defines with an empty value (AC-5)', () => {
    test('Strings.get returns the empty string, not the requested key', () => {
        const csf = loadCsf([{ name: 'GUI:Empty', value: '' }]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:Empty')).toBe('');
    });
});

describe('a key no loaded source defines (AC-6)', () => {
    test('Strings.get returns the requested key unchanged', () => {
        const csf = loadCsf([{ name: 'GUI:MainMenu', value: 'Main Menu' }]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:DoesNotExist')).toBe('GUI:DoesNotExist');
    });
});

describe('a label the main menu never requests (AC-7)', () => {
    test('resolves under the same load conditions as the menu labels', () => {
        const csf = loadCsf([
            { name: 'GUI:MainMenu', value: 'Main Menu' },
            { name: 'GUI:Options', value: 'Options' },
            { name: 'GUI:Skirmish', value: 'Skirmish' },
        ]);
        const strings = new Strings(csf);
        expect(strings.get('GUI:Skirmish')).toBe('Skirmish');
    });
});

describe('a label defined with a non-empty value (AC-8)', () => {
    test('Strings.get never echoes the requested key back', () => {
        const csf = loadCsf([{ name: 'GUI:Options', value: 'Options Menu' }]);
        const strings = new Strings(csf);
        const result = strings.get('GUI:Options');
        expect(result).not.toBe('GUI:Options');
        expect(result).toBe('Options Menu');
    });
});

describe('a JSON locale merged into Strings after a CSF (AC-9)', () => {
    test('keeps the CSF text for every label the JSON object does not define', () => {
        const csf = loadCsf([
            { name: 'GUI:MainMenu', value: 'Main Menu' },
            { name: 'GUI:Options', value: 'Options' },
        ]);
        const strings = new Strings(csf);
        strings.fromJson({ 'GUI:Options': 'Options (translated)' });
        expect(strings.get('GUI:MainMenu')).toBe('Main Menu');
        expect(strings.get('GUI:Options')).toBe('Options (translated)');
    });
});
