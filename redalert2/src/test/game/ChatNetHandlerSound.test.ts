import { describe, expect, test } from 'bun:test';
import { ChatNetHandler } from '@/gui/screen/game/ChatNetHandler';
import { MessageList } from '@/gui/screen/game/component/hud/viewmodel/MessageList';
import { ChatRecipientType } from '@/network/chat/ChatMessage';
import { RECIPIENT_ALL, RECIPIENT_TEAM } from '@/network/gservConfig';

import { EventDispatcher } from '@/util/event';

const ME = 'Me';
const OTHER = 'Other';

function make(opts: { lineWidth?: number; muted?: string[] } = {}) {
    const log: string[] = [];
    const list = new MessageList(540, 6, undefined, undefined, () => log.push('list'));
    if (opts.lineWidth !== undefined) {
        list.setLineWidth(opts.lineWidth, () => 10);
    }
    const onChat = new EventDispatcher<any, any>();
    const session = { onChat, sendChat() {} };
    const player = (name: string) => ({ name, defeated: false, isAi: false, color: { asHexString: () => '#fff' } });
    const game = {
        currentTick: 0,
        getNonNeutralPlayers: () => [player(OTHER)],
        alliances: { getAllies: () => [] },
        getPlayerByName: player,
    };
    const handler = new ChatNetHandler(
        session, list, { addChatMessage() {} }, { formatPrefixPlain: m => m.from },
        player(ME), game, { recordChatMessage() {} },
        new Set(opts.muted ?? []), () => log.push('handler'), { get: key => key },
    );
    handler.init({ onSendMessage: new EventDispatcher<any, any>() });
    const receive = (from: string, to: typeof channel) => {
        if (from === ME) handler.submitMessage('hi', to);
        else onChat.dispatch(session, { from, text: 'hi', team: to === team });
    };
    return { log, receive };
}
const channel = { type: ChatRecipientType.Channel, name: RECIPIENT_ALL };
const team = { type: ChatRecipientType.Channel, name: RECIPIENT_TEAM };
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
    for (const to of [channel, team]) {
        test('own channel message plays once for ' + to.name, () => {
            const t = make();
            t.receive(ME, to);
            expect(t.log).toEqual(['list']);
        });
    }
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
