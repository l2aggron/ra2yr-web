import { expect, mock, spyOn, test } from 'bun:test';
import { ChatHistory } from '@/gui/chat/ChatHistory';
import { ChatMessageFormat } from '@/gui/chat/ChatMessageFormat';
import { ChatNetHandler } from '@/gui/screen/game/ChatNetHandler';
import { MessageList } from '@/gui/screen/game/component/hud/viewmodel/MessageList';
import { ChatRecipientType } from '@/network/chat/ChatMessage';
import { RECIPIENT_ALL, RECIPIENT_TEAM } from '@/network/gservConfig';
import { makeLoopbackPeers } from '@/test/support/lanLoopback';
import { GameMenu } from '@/gui/screen/game/GameMenu';
import { ConnectionInfoScreen } from '@/gui/screen/game/gameMenu/ConnectionInfoScreen';

const all = { type: ChatRecipientType.Channel, name: RECIPIENT_ALL };
const team = { ...all, name: RECIPIENT_TEAM };

function match() {
    const { peers, hub } = makeLoopbackPeers({ a: 'Alice', b: 'Bob', c: 'Carol' }, { turnTicks: 5, inputDelayTicks: 15 });
    const players = ['Alice', 'Bob', 'Carol', 'CPU'].map((name, i) => ({
        name, defeated: false, isAi: i === 3, color: { asHexString: () => ['red', 'blue', 'green', 'grey'][i] },
    }));
    const allies = [players[1], players[3]];
    const game = {
        currentTick: 42, getNonNeutralPlayers: () => players, alliances: { getAllies: () => allies },
        getPlayerByName: (name: string) => players.find(p => p.name === name)!,
    };
    const strings = { get: (key: string, name?: string) => name ? key + ' ' + name : key };
    const [a, b, c] = peers.map(({ session }, i) => {
        const sounds: string[] = [];
        const list = new MessageList(540, 6, undefined, undefined, () => sounds.push('list'));
        const history = new ChatHistory();
        const muted = new Set<string>();
        const recordChatMessage = mock(() => {});
        const player = players[i];
        const menu = new GameMenu(new Map(), game, player, history);
        const handler = new ChatNetHandler(session, list, history, new ChatMessageFormat(strings, player.name),
            player, game, { recordChatMessage }, muted, () => sounds.push('handler'), strings);
        handler.init(menu);
        return { handler, list, history, muted, sounds, player, recordChatMessage, menu, session };
    });
    return { a, b, c, hub, allies, game };
}

test('AC-1..3: one local sound, assigned name and colour, one handler sound per recipient', () => {
    const { a, b, c } = match();
    a.handler.submitMessage('hello', all);
    expect(a.sounds).toEqual(['list']);
    for (const side of [a, b, c]) {
        expect(side.list.getAll()).toMatchObject([{ text: 'TS:ChatFrom Alice hello', color: 'red' }]);
        expect(side.history.getAll()).toEqual([{ from: 'Alice', to: all, text: 'hello', time: expect.any(Date) }]);
        if (side !== a) expect(side.sounds).toEqual(['list', 'handler']);
    }
});

test('AC-4, AC-12: only human allies receive team chat and only public lines are recorded at display tick', () => {
    const { a, b, c, game } = match();
    const send = mock(a.session.sendChat.bind(a.session));
    a.session.sendChat = send;
    a.handler.submitMessage('secret', team);
    expect([...send.mock.calls[0][2]]).toEqual(['Bob']);
    expect(b.list.getAll()[0].text).toBe('TS:ChatFromAllies Alice secret');
    expect(c.history.getAll()).toEqual([]);
    game.currentTick++;
    a.handler.submitMessage('public', all);
    for (const side of [a, b, c]) expect(side.recordChatMessage.mock.calls).toEqual([[43, 'Alice', 'public']]);
});

test('AC-5: mute suppresses outgoing delivery and incoming display, sound and recording', () => {
    const { a, b, c } = match();
    a.muted.add('Bob');
    for (const recipient of [all, team]) a.handler.submitMessage('hello', recipient);
    expect(b.history.getAll()).toEqual([]);
    expect(c.history.getAll()).toHaveLength(1);
    b.handler.submitMessage('reply', all);
    expect(a.list.getAll()).toHaveLength(2);
    expect(a.sounds).toEqual(['list', 'list']);
    expect(a.recordChatMessage).toHaveBeenCalledTimes(1);
});

test('AC-6: defeated sender reaches even muted and defeated humans', () => {
    const { a, b, c } = match();
    a.player.defeated = b.player.defeated = true;
    a.muted.add('Bob');
    a.handler.submitMessage('gg', all);
    expect(a.list.getAll()).toHaveLength(1);
    for (const side of [b, c]) expect(side.history.getAll()[0].text).toBe('gg');
});

test('AC-7: defeated team chat shows a silent, untyped notice when blocked', () => {
    const { a, c, hub, allies } = match();
    a.player.defeated = c.player.defeated = true;
    a.handler.submitMessage('secret', team);
    expect(hub.sent).toHaveLength(0);
    expect(a.list.getAll().map(m => m.text)).toEqual(['TXT_OBSERVER_CANT_SEND', 'TS:ChatFromAllies Alice secret']);
    expect(a.list.getAll()[0].animate).toBe(false);
    expect(a.sounds).toEqual(['list']);
    allies.push(c.player);
    a.handler.submitMessage('gg', team);
    expect(c.history.getAll()[0].text).toBe('gg');
});

test('AC-8: reject invalid local and wire input, trust only the assigned sender', () => {
    const { a, b, hub } = match();
    const send = (text: unknown, team: unknown = false) => hub.transport('a').sendAppMessage!('b', {
        type: 'lan-game-chat', gameId: 'game-test', fromPeerId: 'a', from: 'Carol', text, team,
    });
    for (const text of ['', 'x'.repeat(129), 42, null]) {
        a.handler.submitMessage(text as string, all);
        send(text);
    }
    send('bad', 1);
    expect(a.history.getAll()).toEqual([]);
    for (const text of ['x', 'x'.repeat(128)]) send(text);
    expect(b.history.getAll().map(m => [m.from, m.text])).toEqual([['Alice', 'x'], ['Alice', 'x'.repeat(128)]]);
});

test('AC-11: diplomacy events and connection dialog submissions share delivery until disposal', () => {
    const { a, b } = match();
    let params: any;
    Object.assign(a.menu, { controller: { goToScreen(_type: unknown, options: unknown) { params = options; } } });
    a.menu.openDiplo();
    const diplo = params.onSendMessage;
    diplo({ value: 'diplo', recipient: team });
    a.menu.openConnectionInfo([a.player, b.player], { isOpen: () => false }, a.handler);
    let submit!: (message: unknown) => void;
    const dialog = new ConnectionInfoScreen({ get: key => key }, {
        render(element) {
            submit = element.props.props.onSendMessage;
            return [];
        },
    });
    dialog.onEnter(params);
    submit({ value: 'connection', recipient: all });
    a.handler.dispose();
    diplo({ value: 'closed', recipient: all });
    expect(b.history.getAll().map(m => [m.text, m.to])).toEqual([['diplo', team], ['connection', all]]);
});

test('AC-2, AC-4: a line crosses a closed link through a neighbour, who does not see a team line for someone else', () => {
    const { a, b, c, hub } = match();
    hub.closeLink('a', 'b');
    a.handler.submitMessage('hello', all);
    a.handler.submitMessage('secret', team);
    expect(b.history.getAll().map(m => [m.from, m.text])).toEqual([['Alice', 'hello'], ['Alice', 'secret']]);
    expect(c.history.getAll().map(m => m.text)).toEqual(['hello']);
});

test('AC-7: an unallied AI blocks defeated team chat even if every human is allied', () => {
    const { a, c, hub, allies } = match();
    a.player.defeated = true;
    allies.pop();
    allies.push(c.player);
    a.handler.submitMessage('gg', team);
    expect(hub.sent).toHaveLength(0);
    expect(a.list.getAll()[0].text).toBe('TXT_OBSERVER_CANT_SEND');
});

test('forwarded chat requires a broken direct link on at least one end', () => {
    const { b, hub } = match();
    const forward = () => hub.transport('c').sendAppMessage!('b', {
        type: 'lan-game-chat', gameId: 'game-test', fromPeerId: 'c', originId: 'a', to: 'b', text: 'hi', team: false,
    });
    forward();
    expect(b.history.getAll()).toEqual([]);
    hub.transport('a').sendAppMessage!('b', {
        type: 'lan-game-links', gameId: 'game-test', fromPeerId: 'a', originId: 'a', seq: 10, closed: ['b'], unheard: [],
    });
    forward();
    expect(b.history.getAll().map(m => m.from)).toEqual(['Alice']);
});

test('a relay warns when the destination is disconnected', () => {
    const { hub } = match();
    hub.closeLink('b', 'c');
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        hub.transport('a').sendAppMessage!('c', {
            type: 'lan-game-chat', gameId: 'game-test', fromPeerId: 'a', originId: 'a', to: 'b', text: 'hi', team: false,
        });
        expect(warn).toHaveBeenCalledWith('[lan-match] no-match-route', { to: 'b' });
    } finally {
        warn.mockRestore();
    }
});
