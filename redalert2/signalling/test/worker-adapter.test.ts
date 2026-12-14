import { describe, expect, test } from 'bun:test';
import { CLOSE } from '../protocol';
import worker, { SignallingRoomDO, type DurableObjectStateLike, type HibernatableSocket } from '../worker';

const invite = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'invite' });
const response = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'join-response' });
const signal = (data: string) => JSON.stringify({ t: 'signal', data });

class FakeWs implements HibernatableSocket {
    sent: any[] = [];
    closed?: number;
    private attachment: unknown = null;
    send(text: string) { this.sent.push(JSON.parse(text)); }
    close(code: number) { this.closed = code; }
    serializeAttachment(value: unknown) { this.attachment = JSON.parse(JSON.stringify(value)); }
    deserializeAttachment() { return this.attachment; }
}

function fakeState() {
    const sockets: FakeWs[] = [];
    const data = new Map<string, unknown>();
    let alarm: number | undefined;
    const state: DurableObjectStateLike = {
        acceptWebSocket: (ws) => { sockets.push(ws as FakeWs); },
        getWebSockets: () => sockets,
        storage: {
            get: async <T>(key: string) => data.get(key) as T | undefined,
            put: async (key, value) => { data.set(key, value); },
            deleteAll: async () => { data.clear(); },
            setAlarm: async (at) => { alarm = at; },
        },
    };
    return { state, sockets, data, alarm: () => alarm };
}

/** A DO whose "WebSocketPair" hands out fake sockets. fetch cannot build a 101 Response under bun, so we call the handlers. */
async function connect(object: SignallingRoomDO, state: ReturnType<typeof fakeState>, role: 'host' | 'guest') {
    const server = new FakeWs();
    state.state.acceptWebSocket(server);
    // The adapter's own fetch path, minus the 101 Response bun cannot build.
    await (object as any).room.accept(server, role, 'AB23CD');
    return server;
}

describe('SignallingRoomDO', () => {
    test('AC-14: message, close and alarm go into the room core (reruns AC-3 and AC-4)', async () => {
        const state = fakeState();
        const object = new SignallingRoomDO(state.state);
        const host = await connect(object, state, 'host');
        const guest = await connect(object, state, 'guest');
        expect(host.sent.map((m) => m.t)).toEqual(['room', 'peer-joined']);
        await object.webSocketMessage(host, signal(invite));
        expect(guest.sent.filter((m) => m.t === 'signal')).toEqual([{ t: 'signal', data: invite }]);
        await object.webSocketMessage(guest, signal(response));
        expect(host.sent.filter((m) => m.t === 'signal')).toEqual([{ t: 'signal', data: response }]);
        await object.webSocketMessage(host, 'not json');
        expect(host.closed).toBe(CLOSE.POLICY);
        await object.webSocketClose(host);
        expect(guest.closed).toBe(CLOSE.HOST_GONE);
        expect(state.data.size).toBe(0);
    });

    test('AC-14: alarm closes both sockets with 4408 and empties storage', async () => {
        const state = fakeState();
        const object = new SignallingRoomDO(state.state);
        const host = await connect(object, state, 'host');
        const guest = await connect(object, state, 'guest');
        expect(state.alarm()).toBeGreaterThan(Date.now());
        await object.alarm();
        expect([host.closed, guest.closed]).toEqual([CLOSE.EXPIRED, CLOSE.EXPIRED]);
        expect(state.data.size).toBe(0);
    });

    test('the DO refuses a request that is not an internal websocket route, and a second host with 409', async () => {
        const state = fakeState();
        const object = new SignallingRoomDO(state.state);
        expect((await object.fetch(new Request('https://room.internal/x/AB23CD', { headers: { Upgrade: 'websocket' } }))).status).toBe(400);
        expect((await object.fetch(new Request('https://room.internal/host/AB23CD'))).status).toBe(400);
        await connect(object, state, 'host');
        expect((await object.fetch(new Request('https://room.internal/host/ZZ23CD', { headers: { Upgrade: 'websocket' } }))).status).toBe(409);
    });
});

describe('Worker entry', () => {
    const env = (stubs: string[]) => ({
        ALLOWED_ORIGINS: 'https://play.example',
        ROOMS: {
            idFromName: (name: string) => name,
            get: (id: unknown) => ({ fetch: async (_request: Request) => { stubs.push(String(id)); return new Response('x', { status: 409 }); } }),
        },
    });
    test('AC-12: a refused request never reaches a room stub', async () => {
        const stubs: string[] = [];
        const headers = { Upgrade: 'websocket', Origin: 'https://evil.example' };
        const answers = await Promise.all([
            worker.fetch(new Request('https://x/v1/host', { headers }), env(stubs)),
            worker.fetch(new Request('https://x/nope', { headers }), env(stubs)),
            worker.fetch(new Request('https://x/v1/join/ABC', { headers: { ...headers, Origin: 'https://play.example' } }), env(stubs)),
            worker.fetch(new Request('https://x/v1/host'), env(stubs)),
        ]);
        expect(answers.map((r) => r.status)).toEqual([403, 404, 400, 426]);
        expect(stubs).toEqual([]);
    });
    test('AC-13: a host that meets 409 three times in a row gets 503 after 3 stubs', async () => {
        const stubs: string[] = [];
        const result = await worker.fetch(new Request('https://x/v1/host', { headers: { Upgrade: 'websocket', Origin: 'https://play.example' } }), env(stubs));
        expect(result.status).toBe(503);
        expect(stubs).toHaveLength(3);
    });
});
