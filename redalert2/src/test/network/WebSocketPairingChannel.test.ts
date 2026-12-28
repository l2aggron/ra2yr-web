import { describe, expect, test } from 'bun:test';
import { SignallingClosedError, WebSocketPairingChannel } from '@/network/signalling/WebSocketPairingChannel';

/** Stands in for the browser WebSocket: the test drives server frames and the close by hand. */
class FakeSocket {
    static last: FakeSocket;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    sent: string[] = [];
    closedWith: number[] = [];
    constructor(readonly url: string) {
        FakeSocket.last = this;
    }
    send(text: string) { this.sent.push(text); }
    close(code: number) { this.closedWith.push(code); }
    serverSays(data: unknown) { this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }); }
    serverCloses(code: number) { this.onclose?.({ code }); }
}

const Socket = FakeSocket as unknown as new (url: string) => WebSocket;
const room = { t: 'room', code: 'AB23CD', role: 'host', expiresAt: 123 };

describe('WebSocketPairingChannel', () => {
    test('open resolves with the room info from the server room message', async () => {
        const opening = WebSocketPairingChannel.open('ws://x/v1/host', Socket);
        expect(FakeSocket.last.url).toBe('ws://x/v1/host');
        FakeSocket.last.serverSays(room);
        const { room: info } = await opening;
        expect(info).toEqual({ code: 'AB23CD', role: 'host', expiresAt: 123 });
    });

    test('open rejects with the close code when the server closes before the room message', async () => {
        const opening = WebSocketPairingChannel.open('ws://x/v1/join/ABCDEF', Socket);
        FakeSocket.last.serverCloses(4404);
        await expect(opening).rejects.toThrow('The signalling room closed with code 4404.');
    });

    test('AC-4: the rejection carries the close code', async () => {
        const opening = WebSocketPairingChannel.open('ws://x/v1/join/ABCDEF', Socket);
        FakeSocket.last.serverCloses(4409);
        const error = await opening.catch((caught) => caught);
        expect(error).toBeInstanceOf(SignallingClosedError);
        expect(error.code).toBe(4409);
    });

    test('an abort while the room has not arrived closes the socket with 1000', async () => {
        const opening = new AbortController();
        void WebSocketPairingChannel.open('ws://x/v1/host', Socket, opening.signal).catch(() => undefined);
        const socket = FakeSocket.last;
        opening.abort();
        expect(socket.closedWith).toEqual([1000]);
    });

    test('an abort after the room arrived leaves the socket open', async () => {
        const opening = new AbortController();
        const pending = WebSocketPairingChannel.open('ws://x/v1/host', Socket, opening.signal);
        const socket = FakeSocket.last;
        socket.serverSays(room);
        await pending;
        opening.abort();
        expect(socket.closedWith).toEqual([]);
    });

    test('AC-4: a socket that never opens rejects with 1006', async () => {
        const opening = WebSocketPairingChannel.open('ws://x/v1/host', Socket);
        FakeSocket.last.serverCloses(1006);
        expect((await opening.catch((caught) => caught)).code).toBe(1006);
    });

    test('a signal that arrives before any packet listener is delivered when the listener subscribes', async () => {
        const opening = WebSocketPairingChannel.open('ws://x/v1/join/AB23CD', Socket);
        const socket = FakeSocket.last;
        socket.serverSays({ ...room, role: 'guest' });
        socket.serverSays({ t: 'signal', data: 'early' });
        const { channel } = await opening;
        const got: string[] = [];
        channel.onPacket((text) => got.push(text));
        expect(got).toEqual(['early']);
        socket.serverSays({ t: 'signal', data: 'late' });
        expect(got).toEqual(['early', 'late']);
    });

    test('a server frame that is not JSON is ignored: no packet, no close, the channel keeps working', async () => {
        const opening = WebSocketPairingChannel.open('ws://x/v1/host', Socket);
        const socket = FakeSocket.last;
        socket.serverSays(room);
        const { channel } = await opening;
        const got: string[] = [];
        channel.onPacket((text) => got.push(text));
        socket.serverSays('not json {');
        expect(got).toEqual([]);
        expect(socket.closedWith).toEqual([]);
        socket.serverSays({ t: 'signal', data: 'after' });
        expect(got).toEqual(['after']);
    });

    test('send wraps the text in a signal frame, peer-joined and close reach their listeners', async () => {
        const opening = WebSocketPairingChannel.open('ws://x/v1/host', Socket);
        const socket = FakeSocket.last;
        socket.serverSays(room);
        const { channel } = await opening;
        let joined = 0;
        const codes: number[] = [];
        channel.onPeerJoined(() => { joined += 1; });
        channel.onClosed((code) => codes.push(code));
        channel.send('ra2lan:json:{}');
        expect(socket.sent.map((s) => JSON.parse(s))).toEqual([{ t: 'signal', data: 'ra2lan:json:{}' }]);
        socket.serverSays({ t: 'peer-joined' });
        expect(joined).toBe(1);
        channel.close(1000);
        expect(socket.closedWith).toEqual([1000]);
        socket.serverCloses(1000);
        expect(codes).toEqual([1000]);
    });
});

test('room ICE entries must have only valid URLs and string credentials', async () => {
    const opening = WebSocketPairingChannel.open('ws://x/v1/host', Socket);
    const valid = { urls: ['turn:x', 'turns:x'], username: 'u', credential: 'p' };
    FakeSocket.last.serverSays({ ...room, iceServers: [
        valid, null, { urls: [] }, { urls: ['stun:a', 'https://b'] }, { urls: [4] },
        { ...valid, username: 5 }, { ...valid, credential: false }, { urls: ['stun:a', 'stuns:b'] },
    ] });
    expect((await opening).room.iceServers).toEqual([valid, { urls: ['stun:a', 'stuns:b'] }]);
});
