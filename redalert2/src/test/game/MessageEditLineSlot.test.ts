import { describe, expect, test } from 'bun:test';
import { MessageList } from '@/gui/screen/game/component/hud/viewmodel/MessageList';
import { WorldInteraction } from '@/gui/screen/game/worldInteraction/WorldInteraction';
import { KeyboardHandler } from '@/gui/screen/game/worldInteraction/keyboard/KeyboardHandler';
import { TriggerMode } from '@/gui/screen/game/worldInteraction/keyboard/KeyCommand';
import { ArrowScrollHandler } from '@/gui/screen/game/worldInteraction/ArrowScrollHandler';
import { ChatTypingHandler } from '@/gui/screen/game/ChatTypingHandler';

// Task message-edit-line-slot (yr-port 1.8i). Retail treats the open edit line
// as one slot of the message list: opening drops the oldest message once when
// 6 are listed (0x5D4210 c:391387-391412), and while it is open an add drops
// the oldest once when 4 or more are listed (AddMessage c:391132-391158, max
// 6 -> 5 at c:391468). Closing drops nothing (0x5D4390 c:391485-391515).

function listWith(n: number) {
    const list = new MessageList(540, 6, undefined, () => 1000);
    for (let i = 0; i < n; i++) {
        list.addSystemMessage('m' + i, 'grey');
    }
    return list;
}
const texts = (l: MessageList) => l.getAll().map((m) => m.text);

describe('edit line slot', () => {
    test('1.8i AC-1 opening with 6 listed drops exactly the oldest', () => {
        const l = listWith(6);
        l.openEditLine();
        expect(texts(l)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    });
    test('1.8i AC-2 opening with 5 listed drops nothing', () => {
        const l = listWith(5);
        l.openEditLine();
        expect(l.getAll().length).toBe(5);
    });
    test('1.8i AC-3 an add to 3 listed while open holds 4', () => {
        const l = listWith(3);
        l.openEditLine();
        l.addSystemMessage('x', 'grey');
        expect(l.getAll().length).toBe(4);
    });
    test('1.8i AC-4 an add to 4 listed while open drops the oldest and holds 4', () => {
        const l = listWith(4);
        l.openEditLine();
        l.addSystemMessage('x', 'grey');
        expect(texts(l)).toEqual(['m1', 'm2', 'm3', 'x']);
    });
    test('1.8i AC-5 an add to 5 listed while open holds 5', () => {
        const l = listWith(5);
        l.openEditLine();
        l.addSystemMessage('x', 'grey');
        expect(l.getAll().length).toBe(5);
    });
    test('1.8i AC-6 closing keeps every listed message', () => {
        const l = listWith(5);
        l.openEditLine();
        l.closeEditLine();
        expect(l.getAll().length).toBe(5);
    });
    test('1.8i AC-7 an add to 5 listed after a close holds 6', () => {
        const l = listWith(5);
        l.openEditLine();
        l.closeEditLine();
        l.addSystemMessage('x', 'grey');
        expect(l.getAll().length).toBe(6);
    });
    test('1.8i AC-8 opening twice drops nothing the second time', () => {
        const l = listWith(6);
        l.openEditLine();
        l.openEditLine();
        expect(l.getAll().length).toBe(5);
    });
    test('1.8i AC-9 closing a closed line leaves the cap at 6', () => {
        const l = listWith(0);
        l.closeEditLine();
        for (let i = 0; i < 8; i++) {
            l.addSystemMessage('m' + i, 'grey');
        }
        expect(l.getAll().length).toBe(6);
    });
    test('1.8i AC-10 a split text added to 4 listed while open holds 4, one eviction per piece', () => {
        const l = listWith(4);
        l.setLineWidth(60, () => 10);
        l.openEditLine();
        l.addSystemMessage('aaaa bbbb cccc dddd eeee ffff', 'grey');
        // Six 5-char pieces (budget 60 - 8 = 52 px); each piece evicts one, so the last four remain.
        expect(l.getAll().map((m) => m.text)).toEqual(['cccc ', 'dddd ', 'eeee ', 'ffff']);
    });
    test('1.8i AC-11 startTyping makes isComposing true', () => {
        const l = listWith(0);
        const kb = { pause() {}, unpause() {} };
        const h = new ChatTypingHandler({ keyboardHandler: kb, arrowScrollHandler: kb, releaseHeldKeys() {} }, l, {});
        h.startTyping();
        expect(l.isComposing).toBe(true);
    });
    test('1.8i AC-12 endTyping makes isComposing false', () => {
        const l = listWith(0);
        const kb = { pause() {}, unpause() {} };
        const h = new ChatTypingHandler({ keyboardHandler: kb, arrowScrollHandler: kb, releaseHeldKeys() {} }, l, {});
        h.startTyping();
        h.endTyping();
        expect(l.isComposing).toBe(false);
    });
});

test('AC-9a: opening chat releases held commands once and clears scrolling and modifiers', () => {
    const keyboardHandler = new KeyboardHandler({ getCommandType: (e: KeyboardEvent) => e.key }, false);
    const calls: string[] = [];
    const arrowScrollHandler = new ArrowScrollHandler({
        requestForceScroll() {}, cancelForceScroll() { calls.push('stop'); },
    });
    const ctrl = { key: 'Control', ctrlKey: true, preventDefault() {}, stopPropagation() {} } as KeyboardEvent;
    const world = Object.assign(Object.create(WorldInteraction.prototype), {
        keyboardHandler, arrowScrollHandler, lastKeyMods: ctrl, lastKeyboardEvent: ctrl,
    });
    const chat = new ChatTypingHandler(world, listWith(0), {});
    for (const key of ['Control', 'a', 'b']) {
        keyboardHandler.registerCommand(key, {
            triggerMode: TriggerMode.KeyDownUp,
            execute(up: boolean) { if (up) calls.push(key); },
        });
        keyboardHandler.handleKeyDown({ ...ctrl, key });
    }
    keyboardHandler.handleKeyUp({ ...ctrl, key: 'a' });
    arrowScrollHandler.handleKeyDown({ ...ctrl, key: 'ArrowRight' });
    chat.startTyping();
    expect(calls).toEqual(['a', 'Control', 'b', 'stop']);
    expect(world.getLastKeyModifiers()).toBeUndefined();
    expect(world.lastKeyboardEvent).toBeUndefined();
    chat.endTyping();
    keyboardHandler.handleKeyUp(ctrl);
    expect(calls).toHaveLength(4);
});
