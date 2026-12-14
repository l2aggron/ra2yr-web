import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import {
    MessageList,
    RETAIL_MESSAGE_TICK_MS,
    isTyping,
    retailMessageTimeoutTicks,
    typedCharCount,
} from '@/gui/screen/game/component/hud/viewmodel/MessageList';
import { Messages } from '@/gui/screen/game/component/hud/Messages';

// Task message-lifetime (yr-port 1.8b). Retail MessageListClass::AddMessage
// 0x5D3BA0 sets the expiry to timeout + the global timer, which counts 16 ms
// wall-clock ticks (Timer::GetTicks = timeGetTime >> 4). The default timeout
// is RoundToInt([AudioVisual] MessageDelay x 900) = 540 ticks = 8640 ms.
// Game speed and pause do not touch that clock, so these tests move only a
// fake wall clock and never a game tick.

function clock(start = 1_000_000) {
    const c = { t: start, now: () => c.t };
    return c;
}

function listWith(c: { now: () => number }, max = 6) {
    return new MessageList(retailMessageTimeoutTicks(0.6), max, undefined, c.now);
}

describe('MessageDelay (AC-1, AC-2)', () => {
    test('AC-1 [AudioVisual] MessageDelay=.6 reads as 0.6 (float32, as INIClass::ReadDouble)', () => {
        const ini = new IniFile('[AudioVisual]\nMessageDelay=.6\n');
        const rules = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));
        expect(rules.messageDelay).toBe(Math.fround(0.6));
        // The float32 step does not move the rounded timeout (decision F3).
        expect(retailMessageTimeoutTicks(rules.messageDelay)).toBe(540);
    });
    test('AC-2 a missing MessageDelay gives 0.6', () => {
        const ini = new IniFile('[AudioVisual]\nSavourDelay=.1\n');
        const rules = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));
        expect(rules.messageDelay).toBe(0.6);
    });
    test('RoundToInt(0.6 x 900) is 540 ticks of 16 ms', () => {
        expect(retailMessageTimeoutTicks(0.6)).toBe(540);
        expect(RETAIL_MESSAGE_TICK_MS).toBe(16);
    });
});

describe('lifetime on the wall clock (AC-3, AC-4, AC-5)', () => {
    test('AC-3 a default message is still listed at 8639 ms', () => {
        const c = clock();
        const list = listWith(c);
        list.addSystemMessage('hello', 'grey');
        c.t += 8639;
        list.prune();
        expect(list.getAll().map((m) => m.text)).toEqual(['hello']);
    });
    test('AC-4 a default message is gone at the first prune at 8640 ms', () => {
        const c = clock();
        const list = listWith(c);
        list.addSystemMessage('hello', 'grey');
        c.t += 8640;
        list.prune();
        expect(list.getAll()).toEqual([]);
    });
    test('AC-4 a chat message has the same default lifetime', () => {
        const c = clock();
        const list = listWith(c);
        list.addChatMessage('Bob:', 'hi', 'mediumpurple');
        c.t += 8639;
        list.prune();
        expect(list.getAll().length).toBe(1);
        c.t += 1;
        list.prune();
        expect(list.getAll().length).toBe(0);
    });
    test('AC-5 a UI feedback message lives 240 ticks = 3840 ms', () => {
        const c = clock();
        const list = listWith(c);
        list.addUiFeedbackMessage('Planning mode');
        c.t += 3839;
        list.prune();
        expect(list.getAll().length).toBe(1);
        c.t += 1;
        list.prune();
        expect(list.getAll().length).toBe(0);
    });
    test('an explicit timeout in ticks overrides the default', () => {
        const c = clock();
        const list = listWith(c);
        list.addSystemMessage('storm', 'grey', 150);
        c.t += 150 * 16 - 1;
        list.prune();
        expect(list.getAll().length).toBe(1);
        c.t += 1;
        list.prune();
        expect(list.getAll().length).toBe(0);
    });
});

describe('typing (AC-7, AC-8, AC-9)', () => {
    const text = 'x'.repeat(100);
    test('AC-7 an animated 100-char message shows 63 chars at 1000 ms', () => {
        const msg = { text, animate: true, time: 0 };
        expect(typedCharCount(msg, 1000)).toBe(63);
    });
    test('AC-7 one char on the first draw, +1 per 16 ms, capped at the length', () => {
        const msg = { text, animate: true, time: 0 };
        expect(typedCharCount(msg, 0)).toBe(1);
        expect(typedCharCount(msg, 15)).toBe(1);
        expect(typedCharCount(msg, 16)).toBe(2);
        expect(typedCharCount(msg, 99 * 16)).toBe(100);
        expect(typedCharCount(msg, 60_000)).toBe(100);
    });
    test('AC-8 a message that is not animated shows every char at once', () => {
        const msg = { text, animate: false, time: 0 };
        expect(typedCharCount(msg, 0)).toBe(100);
        expect(isTyping(msg, 0)).toBe(false);
    });
    test('AC-9 isTyping holds while the typed count is at most the length', () => {
        const msg = { text, animate: true, time: 0 };
        expect(isTyping(msg, 0)).toBe(true);
        // At 99 x 16 ms the count is exactly 100 = the length: the last tick.
        expect(isTyping(msg, 99 * 16)).toBe(true);
        expect(isTyping(msg, 100 * 16)).toBe(false);
    });
    test('UI feedback messages are added silent (not animated)', () => {
        const c = clock();
        const list = listWith(c);
        list.addUiFeedbackMessage('a');
        list.addSystemMessage('b', 'grey');
        expect(list.getAll().map((m) => m.animate)).toEqual([false, true]);
    });
});

describe('six slots (AC-14)', () => {
    test('AC-14 the 7th message drops the oldest when it is added', () => {
        const c = clock();
        const list = listWith(c);
        for (let i = 1; i <= 7; i++) {
            list.addSystemMessage(`m${i}`, 'grey');
        }
        expect(list.getAll().map((m) => m.text)).toEqual(['m2', 'm3', 'm4', 'm5', 'm6', 'm7']);
    });
});

describe('one drawLine per message (1.8f AC-18)', () => {
    test('1.8f AC-18 a 300-char message is drawn with one drawLine call', () => {
        const lines: string[] = [];
        const view: any = Object.create(Messages.prototype);
        view.props = {
            width: 600,
            height: 120,
            messages: {
                getAll: () => [{ text: 'x'.repeat(300), color: 'grey', animate: false, time: 0 }],
                prune: () => undefined,
                isComposing: false,
            },
        };
        view.ctx = { clearRect: () => undefined };
        view.texture = { needsUpdate: false };
        view.drawLine = (text: string) => {
            lines.push(text);
            return 20;
        };
        view.drawMessages(false, view.props.messages.getAll(), 0);
        expect(lines).toEqual(['x'.repeat(300)]);
    });
});

// Messages.onFrame redraws only when something changed, at most at 30 Hz. The
// typed count can step past the text length between two redraws, so the
// redraw after the last typing one must still happen and show the full text.
describe('HUD redraw after typing ends', () => {
    afterEach(() => {
        (Date.now as any).mockRestore?.();
    });
    function hud(msg: { text: string; color: string; animate: boolean; time: number }) {
        const drawn: string[][] = [];
        let lines: string[] = [];
        const view: any = Object.create(Messages.prototype);
        view.props = {
            width: 600,
            height: 120,
            messages: { getAll: () => [msg], prune: () => undefined, isComposing: false },
        };
        view.ctx = { clearRect: () => undefined };
        view.texture = { needsUpdate: false };
        view.inputContainer = { setVisible: () => undefined };
        view.inputComponent = { refresh: () => undefined };
        view.drawLine = (text: string) => {
            lines.push(text);
            return 20;
        };
        const frame = (wallNow: number, frameNow: number) => {
            spyOn(Date, 'now').mockReturnValue(wallNow);
            lines = [];
            const before = drawn.length;
            view.onFrame(frameNow);
            if (lines.length || drawn.length !== before) {
                drawn.push(lines);
            }
        };
        return { frame, drawn };
    }
    test('a message whose typed count steps past its length between redraws is drawn in full next', () => {
        const t0 = 1_000_000;
        const { frame, drawn } = hud({ text: 'abcdefghij', color: 'grey', animate: true, time: t0 });
        // +140 ms: 1 + 140/16 = 9 chars typed, still typing.
        frame(t0 + 140, 5000);
        expect(drawn).toEqual([['abcdefghi']]);
        // +174 ms, one 30 Hz redraw later: the count is 11 > 10, typing ended.
        frame(t0 + 174, 5034);
        expect(drawn).toEqual([['abcdefghi'], ['abcdefghij']]);
        // Nothing changes after that: no further redraw.
        frame(t0 + 210, 5068);
        expect(drawn.length).toBe(2);
    });
});
