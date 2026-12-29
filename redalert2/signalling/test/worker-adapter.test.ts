import { describe, expect, test, spyOn } from 'bun:test';
import { CLOSE } from '../protocol';
import worker, { NetworkRoomsDO, SignallingRoomDO, type DurableObjectStateLike, type HibernatableSocket } from '../worker';

const invite = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'invite' });
const response = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'join-response' });
const signal = (data: string) => JSON.stringify({ t: 'signal', data });

class FakeWs implements HibernatableSocket {
    sent: any[] = [];
    closed?: number;
    closeReason?: string;
    private attachment: unknown = null;
    send(text: string) { this.sent.push(JSON.parse(text)); }
    close(code: number, reason?: string) { this.closed = code; this.closeReason = reason; }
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
            list: async <T>({ prefix }: { prefix: string }) =>
                new Map([...data].filter(([k]) => k.startsWith(prefix))) as Map<string, T>,
            delete: async (key) => data.delete(key),
            deleteAll: async () => { data.clear(); },
            setAlarm: async (at) => { alarm = at; },
            deleteAlarm: async () => { alarm = undefined; },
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
        await object.webSocketClose(host, 1000, 'bye');
        expect(guest.closed).toBe(CLOSE.HOST_GONE);
        expect(state.data.size).toBe(0);
        expect(state.alarm()).toBeUndefined();
    });

    test('webSocketClose answers the client close with the same code and reason', async () => {
        const state = fakeState();
        const object = new SignallingRoomDO(state.state);
        const host = await connect(object, state, 'host');
        const guest = await connect(object, state, 'guest');
        await object.webSocketClose(guest, 1001, 'going away');
        expect([guest.closed, guest.closeReason]).toEqual([1001, 'going away']);
        expect(host.sent.map((m) => m.t)).toEqual(['room', 'peer-joined', 'peer-left']);
    });

    test('webSocketClose survives a socket that refuses the close reply', async () => {
        const state = fakeState();
        const object = new SignallingRoomDO(state.state);
        const host = await connect(object, state, 'host');
        host.close = () => { throw new TypeError('already closed'); };
        await object.webSocketClose(host, 1005, '');
        expect(state.data.size).toBe(0);
    });

    test('fetch accepts the server socket, the room message reaches it, and the client socket goes into the 101', async () => {
        const state = fakeState();
        const client = new FakeWs();
        const server = new FakeWs();
        const upgraded: unknown[] = [];
        const object = new SignallingRoomDO(state.state, undefined, () => ({ 0: client, 1: server }), (ws) => {
            upgraded.push(ws);
            return new Response('upgraded', { status: 200 });
        });
        // A mixed-case Upgrade header is still a websocket upgrade (RFC 6455 compares it case-insensitively).
        const answer = await object.fetch(new Request('https://room.internal/host/AB23CD', { headers: { Upgrade: 'WebSocket' } }));
        expect(await answer.text()).toBe('upgraded');
        expect(upgraded).toEqual([client]);
        expect(state.sockets).toEqual([server]);
        expect(server.sent.map((m) => m.t)).toEqual(['room']);
        expect(client.sent).toEqual([]);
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
    test('valid opens and joins share the IP limit before room lookup', async () => {
        const keys: string[] = [];
        const stubs: string[] = [];
        const bindings = { ...env(stubs), RATE_LIMITER: {
            async limit({ key }: { key: string }) { keys.push(key); return { success: false }; },
        } };
        const headers = { Upgrade: 'websocket', Origin: bindings.ALLOWED_ORIGINS, 'CF-Connecting-IP': '192.0.2.1' };
        const send = (path: string) => worker.fetch(new Request('https://x/v1/' + path, { headers }), bindings);
        expect((await send('join/bad')).status).toBe(400);
        expect((await send('host')).status).toBe(429);
        expect((await send('join/AB23CD')).status).toBe(429);
        expect(keys).toEqual(['192.0.2.1', '192.0.2.1']);
        expect(stubs).toEqual([]);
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

test('a rejected TURN request leaves the room usable and keeps secrets out of frames and warnings', async () => {
    const state = fakeState();
    const env = { TURN_KEY_ID: 'test-id', TURN_KEY_API_TOKEN: 'test-token' };
    const request = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('test-token', { status: 401 }));
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        const host = await connect(new SignallingRoomDO(state.state, env), state, 'host');
        expect(request).toHaveBeenCalledTimes(1);
        expect(host.sent[0].t).toBe('room');
        expect(host.sent[0]).not.toHaveProperty('iceServers');
        expect(JSON.stringify([host.sent, warn.mock.calls])).not.toContain('test-token');
    } finally {
        request.mockRestore();
        warn.mockRestore();
    }
});

test('AC-24/25 worker isolates lists, ignores spoofed keys and blocks public writes', async () => {
    const states = new Map<unknown, ReturnType<typeof fakeState>>();
    const pair = () => ({ 0: new FakeWs(), 1: new FakeWs() });
    const respond = () => ({ status: 101 } as Response);
    const NETWORK_ROOMS = {
        idFromName: (name: string) => name,
        get(id: unknown) {
            if (!states.has(id)) states.set(id, fakeState());
            return new NetworkRoomsDO(states.get(id)!.state, {}, pair, respond);
        },
    };
    const room = fakeState();
    const tasks: Promise<void>[] = [];
    room.state.waitUntil = (task: Promise<void>) => { tasks.push(task); };
    const env = {
        ALLOWED_ORIGINS: 'https://play.example', NETWORK_ROOMS,
        ROOMS: { idFromName: String, get: () => new SignallingRoomDO(room.state, { NETWORK_ROOMS }, pair, respond) },
    };
    const a = '192.0.2.1', b = '192.0.2.2';
    const send = (path: string, ip: string, bindings = env) => worker.fetch(new Request('https://x/v1/' + path, {
        headers: { Upgrade: 'websocket', Origin: env.ALLOWED_ORIGINS, 'CF-Connecting-IP': ip, network: a },
    }), bindings);
    expect((await send('rooms/add', a)).status).toBe(404);
    expect((await send('rooms', a, { ...env, RATE_LIMITER: { limit: async () => ({ success: false }) } } as typeof env)).status).toBe(101);
    await send('rooms?network=' + a, b);
    await send('host?name=Ada&network=' + b, a);
    await send('rooms?network=' + a, 'invalid');
    const unknown = [...states.keys()].filter(key => key !== a && key !== b);
    expect(unknown).toHaveLength(1);
    expect(states.get(unknown[0])!.sockets[0].sent).toEqual([{ t: 'rooms', rooms: [] }]);
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    const messages = (ip: string) => states.get(ip)!.sockets[0].sent;
    expect(messages(b)).toEqual([{ t: 'rooms', rooms: [] }]);
    const { code, expiresAt } = room.sockets[0].sent[0];
    expect(messages(a).slice(-1)[0]).toEqual({ t: 'rooms', rooms: [{ code, expiresAt, name: 'Ada' }] });
    await env.ROOMS.get().webSocketClose(room.sockets[0], 1000, '');
    expect(messages(a).slice(-1)[0].rooms).toEqual([]);
});
