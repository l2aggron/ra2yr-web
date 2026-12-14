import { describe, expect, test } from 'bun:test';
import { ChatNetHandler } from '@/gui/screen/game/ChatNetHandler';
import { MessageList } from '@/gui/screen/game/component/hud/viewmodel/MessageList';
import { ChatRecipientType } from '@/network/chat/ChatMessage';
import { RECIPIENT_ALL, RECIPIENT_TEAM } from '@/network/gservConfig';

// Task chat-second-sound (yr-port 1.8h). Retail Network_ProcessMessage 0x64A630
// (c:487307-487317) calls AddMessage (which plays IncomingMessage) and then plays
// IncomingMessage itself ([AudioVisual] IncomingMessage = Rules+0x6AC). The sender's own
// message (MainLoop c:294896-294908) plays only once.

const ME = 'Me';
const OTHER = 'Other';

function make(opts: { lineWidth?: number; muted?: string[] } = {}) {
    const log: string[] = [];
    const list = new MessageList(540, 6, undefined, undefined, () => log.push('list'));
    if (opts.lineWidth !== undefined) {
        list.setLineWidth(opts.lineWidth, () => 10);
    }
    const noop = { subscribe() {}, unsubscribe() {} };
    const server = { onChatMessage: noop, getServerName: () => 'SERVER' };
    const game = {
        currentTick: 0,
        getPlayerByName: (name: string) => ({ name, color: { asHexString: () => '#fff' } }),
    };
    const history = { addChatMessage() {}, lastWhisperFrom: { value: '' } };
    const format = { formatPrefixPlain: (m: any) => `<${m.from}>` };
    const recorder = { recordChatMessage() {} };
    const handler: any = new ChatNetHandler(
        server, server, list, history, format, { name: ME }, game, recorder,
        new Set(opts.muted ?? []),
        () => log.push('handler'),
    );
    const receive = (from: string, to: any) => handler.handleMessage({ from, to, text: 'hi' });
    return { log, receive };
}
const channel = { type: ChatRecipientType.Channel, name: RECIPIENT_ALL };
const team = { type: ChatRecipientType.Channel, name: RECIPIENT_TEAM };
const whisper = (name: string) => ({ type: ChatRecipientType.Whisper, name });

describe('chat-second-sound', () => {
    test('1.8h AC-1 channel message from another player plays twice', () => {
        const t = make();
        t.receive(OTHER, channel);
        expect(t.log).toHaveLength(2);
    });
    test('1.8h AC-2 team message from another player plays twice', () => {
        const t = make();
        t.receive(OTHER, team);
        expect(t.log).toHaveLength(2);
    });
    test('1.8h AC-3 own channel message plays once', () => {
        const t = make();
        t.receive(ME, channel);
        expect(t.log).toEqual(['list']);
    });
    test('1.8h AC-4 own whisper plays once', () => {
        const t = make();
        t.receive(ME, whisper(OTHER));
        expect(t.log).toEqual(['list']);
    });
    test('1.8h AC-5 whisper from another player plays twice', () => {
        const t = make();
        t.receive(OTHER, whisper(ME));
        expect(t.log).toHaveLength(2);
    });
    test('1.8h AC-6 muted sender plays nothing', () => {
        const t = make({ muted: [OTHER] });
        t.receive(OTHER, channel);
        expect(t.log).toEqual([]);
    });
    test('1.8h AC-7 the handler plays after the list', () => {
        const t = make();
        t.receive(OTHER, channel);
        expect(t.log).toEqual(['list', 'handler']);
    });
    test('1.8h AC-8 a list with no budget leaves the handler play', () => {
        const t = make({ lineWidth: 8 });
        t.receive(OTHER, channel);
        expect(t.log).toEqual(['handler']);
    });
});
