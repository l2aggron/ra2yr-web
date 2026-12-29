import { afterAll, describe, expect, test } from 'bun:test';
import { startSignallingServer } from '../dev-server';
import { ROOM_TTL_MS } from '../protocol';

const ORIGIN = process.env.SIGNALLING_ORIGIN ?? 'http://localhost:5173';
// SIGNALLING_URL=ws://127.0.0.1:8799 runs the same checks against the Durable Object in workerd
// (`bunx wrangler dev --port 8799 --var ALLOWED_ORIGINS:http://localhost:5173` in signalling/).
// SIGNALLING_ORIGIN is the page to claim when the server allows another one.
const remote = process.env.SIGNALLING_URL;
const iceServers = [{ urls: ['stun:test'] }];
const local = remote ? undefined : startSignallingServer({ port: 0, allowedOrigins: [ORIGIN], iceServers });
const server = { url: remote ?? local!.url };
afterAll(() => local?.stop());

const invite = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'invite' });
const response = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'join-response' });

function open(path: string, origin = ORIGIN) {
    const ws = new WebSocket(`${server.url}${path}`, { headers: { Origin: origin } } as any);
    const messages: any[] = [];
    const waiters: Array<() => void> = [];
    ws.onmessage = (event) => { messages.push(JSON.parse(String(event.data))); waiters.splice(0).forEach((w) => w()); };
    const closed = new Promise<number>((resolve) => { ws.onclose = (event) => resolve(event.code); ws.onerror = () => resolve(-1); });
    const next = async (type: string) => {
        for (;;) {
            const hit = messages.find((m) => m.t === type);
            if (hit) { messages.splice(messages.indexOf(hit), 1); return hit; }
            await new Promise<void>((resolve) => waiters.push(resolve));
        }
    };
    return { ws, closed, next };
}

describe('dev server', () => {
    test('AC-15 (server half): host and guest exchange invite and response over real sockets', async () => {
        const host = open('/v1/host');
        const room = await host.next('room');
        expect(room.code).toMatch(/^[2-9A-HJKMNP-Z]{6}$/);
        const guest = open(`/v1/join/${room.code.toLowerCase()}`);
        const guestRoom = await guest.next('room');
        await host.next('peer-joined');
        if (local) {
            expect(room.iceServers).toEqual(iceServers);
            expect(guestRoom.iceServers).toEqual(iceServers);
        }
        host.ws.send(JSON.stringify({ t: 'signal', data: invite }));
        expect((await guest.next('signal')).data).toBe(invite);
        guest.ws.send(JSON.stringify({ t: 'signal', data: response }));
        expect((await host.next('signal')).data).toBe(response);
        host.ws.close();
        expect(await guest.closed).toBe(4410);
    });

    test('AC-5: a join for an unknown code closes with 4404', async () => {
        expect(await open('/v1/join/ABCDEF').closed).toBe(4404);
    });

    test('AC-12: a foreign Origin never gets a socket', async () => {
        expect(await open('/v1/host', 'http://evil.example').closed).toBe(-1);
    });

    test.skipIf(!local)('a host request that cannot upgrade leaves no empty room behind', async () => {
        const before = local!.roomCount();
        // The Upgrade header passes the router, but a plain fetch carries no Sec-WebSocket-Key, so Bun refuses the upgrade.
        const answer = await fetch(`${server.url.replace('ws:', 'http:')}/v1/host`, { headers: { Upgrade: 'websocket', Origin: ORIGIN } });
        expect(answer.status).toBe(400);
        expect(local!.roomCount()).toBe(before);
    });

    test('AC-7: an oversize frame closes the sender with 1009', async () => {
        const host = open('/v1/host');
        await host.next('room');
        host.ws.send('x'.repeat(20000));
        expect(await host.closed).toBe(1009);
    });

    test('a client close completes with its own code, and the room is gone', async () => {
        const host = open('/v1/host');
        const { code } = await host.next('room');
        host.ws.close(4000, 'bye');
        expect(await host.closed).toBe(4000);
        expect(await open(`/v1/join/${code}`).closed).toBe(4404);
    });

    // The real room life: ten minutes. It decides that the alarm of the runtime fires, so only workerd needs it.
    test.skipIf(!remote || !process.env.SIGNALLING_ALARM)('the alarm closes both sockets with 4408, and the room is gone', async () => {
        const host = open('/v1/host');
        const { code } = await host.next('room');
        const guest = open(`/v1/join/${code}`);
        await guest.next('room');
        expect(await Promise.all([host.closed, guest.closed])).toEqual([4408, 4408]);
        expect(await open(`/v1/join/${code}`).closed).toBe(4404);
    }, ROOM_TTL_MS + 60_000);
});

test('AC-24 local list follows code rooms without increasing roomCount', async () => {
    const list = open('/v1/rooms');
    try {
        expect(await Promise.race([list.next('rooms'), list.closed])).toEqual({ t: 'rooms', rooms: [] });
        if (local) expect(local.roomCount()).toBe(0);
        const host = open('/v1/host?name=Jane%20Doe');
        try {
            const { code, expiresAt } = await host.next('room');
            expect((await list.next('rooms')).rooms).toEqual([{ code, expiresAt, name: 'Jane Doe' }]);
        } finally { host.ws.close(); }
        expect((await list.next('rooms')).rooms).toEqual([]);
    } finally { list.ws.close(); }
});
