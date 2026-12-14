import { describe, expect, test } from 'bun:test';
import { CODE_ALPHABET, CODE_PATTERN, generateRoomCode, normalizeCode } from '../roomCode';

// SPEC-NET-SIG-2: bytes >= 248 are skipped, so every alphabet symbol has the same chance.
describe('generateRoomCode', () => {
    test('AC-2: skips random bytes at or above 248 and keeps the next ones', () => {
        const calls: number[] = [];
        const feed = [248, 255, 0, 1, 2, 3, 4, 5, 250];
        const source = (count: number) => {
            calls.push(count);
            const out = new Uint8Array(count);
            for (let i = 0; i < count; i += 1) {
                out[i] = feed.shift() ?? 30;
            }
            return out;
        };
        const code = generateRoomCode(source);
        expect(code).toBe('234567'.replace(/./g, (c, i) => CODE_ALPHABET[i]));
        expect(code).toBe(CODE_ALPHABET.slice(0, 6));
    });

    test('maps a byte to the symbol at byte % 31', () => {
        const source = (count: number) => new Uint8Array(count).fill(247);
        expect(generateRoomCode(source)).toBe(CODE_ALPHABET[247 % 31].repeat(6));
    });

    test('AC-1: a real code matches the pattern', () => {
        for (let i = 0; i < 200; i += 1) {
            expect(CODE_PATTERN.test(generateRoomCode())).toBe(true);
        }
    });

    test('the alphabet has 31 symbols and no look-alikes', () => {
        expect(CODE_ALPHABET.length).toBe(31);
        expect(/[01ILO]/.test(CODE_ALPHABET)).toBe(false);
    });
});

describe('normalizeCode', () => {
    test('upper-cases and strips dashes and spaces', () => {
        expect(normalizeCode(' ab3-k9 x ')).toBe('AB3K9X');
    });
});
