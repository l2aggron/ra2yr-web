import { describe, expect, test } from 'bun:test';
import {
    MESSAGE_MAX_CHARS,
    MessageList,
    countCharsInWidth,
    splitMessageText,
} from '@/gui/screen/game/component/hud/viewmodel/MessageList';

// Task message-list-shape (yr-port 1.8f). Retail MessageListClass::AddMessage 0x5D3BA0
// plays IncomingMessage for a message that is not silent (c:391223-391224) and cuts a
// text wider than the list with 0x433F50 (c:46200-46279), re-adding the remainder as
// silent messages with the same prefix (c:391245-391255). Every glyph is 10 px wide here,
// so a line width of 108 gives a budget of 108 - 8 = 100 px = 10 characters.

const GLYPH = 10;
const WIDTH_10_CHARS = 10 * GLYPH + 8;

function make(lineWidth: number | null = WIDTH_10_CHARS, glyph = GLYPH, max = 6) {
    const clock = { t: 1_000_000 };
    let plays = 0;
    const list = new MessageList(540, max, undefined, () => clock.t, () => plays++);
    let added = 0;
    list.onNewMessage.subscribe(() => added++);
    if (lineWidth !== null) {
        list.setLineWidth(lineWidth, () => glyph);
    }
    return { list, plays: () => plays, added: () => added };
}
const texts = (list: MessageList) => list.getAll().map((m) => m.text);

describe('sound (AC-1, AC-2, AC-3)', () => {
    test('1.8f AC-1 a chat message plays IncomingMessage once', () => {
        const { list, plays } = make();
        list.addChatMessage('Bob:', 'hi', 'red');
        expect(plays()).toBe(1);
    });
    test('1.8f AC-2 a system message plays IncomingMessage once', () => {
        const { list, plays } = make();
        list.addSystemMessage('hello', 'grey');
        expect(plays()).toBe(1);
    });
    test('1.8f AC-3 a UI feedback message plays it zero times', () => {
        const { list, plays } = make();
        list.addUiFeedbackMessage('Planning');
        expect(plays()).toBe(0);
        expect(list.getAll().length).toBe(1);
    });
});

// Task message-typed-flag-net (yr-port 1.8g). Retail types a message only when [MultiPlayer]
// LANScrollText / WOLScrollText is set; both default to 1, so typed = not silent in every mode.
describe('1.8g the typed flag (AC-1..AC-3)', () => {
    test('1.8g AC-1 a chat message that fits one slot is animated', () => {
        const { list } = make();
        list.addChatMessage('Bob:', 'hi', 'red');
        expect(list.getAll().map((m) => m.animate)).toEqual([true]);
    });
    test('1.8g AC-2 a system message that fits one slot is animated', () => {
        const { list } = make();
        list.addSystemMessage('hello', 'grey');
        expect(list.getAll().map((m) => m.animate)).toEqual([true]);
    });
    test('1.8g AC-3 a UI feedback message is not animated', () => {
        const { list } = make();
        list.addUiFeedbackMessage('Planning');
        expect(list.getAll().map((m) => m.animate)).toEqual([false]);
    });
});

describe('the cut 0x433F50 (AC-9..AC-12)', () => {
    const w = () => GLYPH;
    test('1.8f AC-9 an overflowing character above 0x20 cuts after the last space that fits', () => {
        expect(countCharsInWidth('aaaa bbbbbbbbbbbb', 100, w, MESSAGE_MAX_CHARS, true)).toBe(5);
        expect(countCharsInWidth('aaaa bbbbbbbbbbbb', 100, w, MESSAGE_MAX_CHARS, false)).toBe(10);
    });
    test('1.8f AC-9 an overflowing space cuts just before it', () => {
        expect(countCharsInWidth('aaaaaaaaaa bb', 100, w, MESSAGE_MAX_CHARS, true)).toBe(10);
    });
    test('1.8f AC-10 no space in the fitting part gives a hard cut at the count that fits', () => {
        expect(countCharsInWidth('x'.repeat(25), 100, w, MESSAGE_MAX_CHARS, true)).toBe(10);
    });
    test('1.8f AC-11 111 characters that fit cut at 111, with no walk-back', () => {
        const text = ('word ' + 'x'.repeat(20)).repeat(10);
        expect(countCharsInWidth(text, 100000, () => 1, MESSAGE_MAX_CHARS, true)).toBe(111);
        expect(countCharsInWidth('x'.repeat(200), 100000, () => 1, MESSAGE_MAX_CHARS, true)).toBe(111);
    });
    test('1.8f AC-12 with word wrap a CR or LF ends the piece and is in it', () => {
        expect(countCharsInWidth('ab\ncdef', 100, w, MESSAGE_MAX_CHARS, true)).toBe(3);
        expect(countCharsInWidth('ab\rcdef', 100, w, MESSAGE_MAX_CHARS, true)).toBe(3);
    });
    test('1.8f AC-12 a CR or LF adds no width', () => {
        // 9 glyphs + LF + 1 glyph = 100 px: all 11 characters fit.
        expect(countCharsInWidth('aaaaaaaaa\nb', 100, w, MESSAGE_MAX_CHARS, false)).toBe(11);
    });
    test('1.8f nothing fits gives 0', () => {
        expect(countCharsInWidth('abc', 5, w, MESSAGE_MAX_CHARS, true)).toBe(0);
    });
});

describe('the split (AC-6..AC-8, AC-13..AC-17, AC-19, AC-20)', () => {
    test('1.8f AC-6 a text wider than the line takes consecutive slots in text order', () => {
        const { list } = make();
        list.addSystemMessage('aaaa bbbb cccc dddd', 'grey');
        expect(texts(list)).toEqual(['aaaa bbbb ', 'cccc dddd']);
    });
    test('1.8f AC-6 the cut of a word longer than the line is hard, pieces in order', () => {
        const { list } = make();
        list.addSystemMessage('aaaa bbbbbbbbbbbb', 'grey');
        expect(texts(list)).toEqual(['aaaa ', 'bbbbbbbbbb', 'bb']);
    });
    test('1.8f AC-7 a split text plays IncomingMessage once in total', () => {
        const { list, plays } = make();
        list.addSystemMessage('x'.repeat(45), 'grey');
        expect(list.getAll().length).toBe(5);
        expect(plays()).toBe(1);
    });
    test('1.8f AC-8 pieces 2..n are not animated, the first is', () => {
        const { list } = make();
        list.addSystemMessage('x'.repeat(25), 'grey');
        expect(list.getAll().map((m) => m.animate)).toEqual([true, false, false]);
    });
    test('1.8f AC-8 a split UI feedback message animates no piece', () => {
        const { list } = make();
        list.addUiFeedbackMessage('x'.repeat(25));
        expect(list.getAll().map((m) => m.animate)).toEqual([false, false, false]);
    });
    test('1.8f AC-13 the next piece skips leading characters below 0x20 and keeps a space', () => {
        expect(splitMessageText('aaaaaaaaaa\n\n bbb', 100, () => GLYPH)).toEqual(['aaaaaaaaaa\n', ' bbb']);
        expect(splitMessageText('aaaaaaaaaa\r\n\tbbb', 100, () => GLYPH)).toEqual(['aaaaaaaaaa\r', 'bbb']);
    });
    test('1.8f AC-14 every chat piece starts with the prefix', () => {
        // Prefix 'Bob:' + ' ' = 5 glyphs = 50 px; 158 - 50 - 8 = 100 px = 10 characters.
        const { list } = make(158);
        list.addChatMessage('Bob:', 'a'.repeat(20), 'red');
        expect(texts(list)).toEqual(['Bob: ' + 'a'.repeat(10), 'Bob: ' + 'a'.repeat(10)]);
        expect(list.getAll().map((m) => m.animate)).toEqual([true, false]);
    });
    test('1.8f AC-15 the budget is the width minus the prefix and a space, minus 8: exactly at it is one slot', () => {
        const { list } = make(158);
        list.addChatMessage('Bob:', 'a'.repeat(10), 'red');
        expect(list.getAll().length).toBe(1);
        list.addChatMessage('Bob:', 'a'.repeat(11), 'red');
        expect(list.getAll().length).toBe(3);
    });
    test('1.8f AC-15 a system message has no prefix and no space', () => {
        const { list } = make();
        list.addSystemMessage('a'.repeat(10), 'grey');
        expect(texts(list)).toEqual(['a'.repeat(10)]);
        list.addSystemMessage('a'.repeat(11), 'grey');
        expect(list.getAll().length).toBe(3);
    });
    test('1.8f AC-16 a budget of 0 or less adds no slot and no sound', () => {
        const zero = make(8);
        zero.list.addSystemMessage('hello', 'grey');
        expect(zero.list.getAll()).toEqual([]);
        expect(zero.plays()).toBe(0);
        expect(zero.added()).toBe(0);
        // The prefix alone eats the width.
        const wide = make(58);
        wide.list.addChatMessage('Bob:', 'hi', 'red');
        expect(wide.list.getAll()).toEqual([]);
        expect(wide.plays()).toBe(0);
    });
    test('1.8f AC-17 pieces past the cap evict the oldest slot, one per extra piece', () => {
        const { list, added } = make();
        list.addSystemMessage(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((c) => c.repeat(10)).join(''), 'grey');
        expect(added()).toBe(9);
        expect(texts(list)).toEqual(['d', 'e', 'f', 'g', 'h', 'i'].map((c) => c.repeat(10)));
    });
    test('1.8f AC-19 with no line width the text takes one slot, prefix and space in front', () => {
        const { list, plays } = make(null);
        list.addSystemMessage('x'.repeat(300), 'grey');
        list.addChatMessage('Bob:', 'y'.repeat(300), 'red');
        expect(texts(list)).toEqual(['x'.repeat(300), 'Bob: ' + 'y'.repeat(300)]);
        expect(plays()).toBe(2);
    });
    test('1.8f AC-20 when not even one character fits, a piece takes one character', () => {
        // Budget 7 px, glyph 10 px.
        const { list } = make(15);
        list.addSystemMessage('abc', 'grey');
        expect(texts(list)).toEqual(['a', 'b', 'c']);
    });
});
