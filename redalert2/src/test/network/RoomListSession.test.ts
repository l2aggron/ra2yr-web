import { test, expect } from 'bun:test';
import { RoomListSession } from '@/network/signalling/RoomListSession';

function setup(url = 'ws://test') {
    const timers = new Map<number, () => void>();
    const sockets: Socket[] = [];
    class Socket {
        closed?: number;
        constructor(readonly url: string) { sockets.push(this); expect(sockets.filter(s => !s.closed)).toHaveLength(1); }
        close(code: number) { this.closed = code; }
        onopen = () => {};
        onclose: (event: { code: number }) => void = () => {};
        drop(code = 1006) { this.closed = code; this.onclose({ code }); }
        onmessage = (_event: { data: string }) => {};
    }
    const session = new RoomListSession({ url, socket: Socket as unknown as typeof WebSocket, clock: {
        now: () => 0,
        setTimeout: (fn, ms) => { timers.set(ms, () => { timers.delete(ms); fn(); }); return ms; },
        clearTimeout: (id) => { timers.delete(Number(id)); },
    } });
    session.start();
    return { session, timers, sockets };
}

test('AC-31 one socket, validated snapshots, reconnect and stop', () => {
    const { session, sockets, timers } = setup();
    session.start();
    expect(sockets.map((s) => s.url)).toEqual(['ws://test/v1/rooms']);
    const first = sockets[0];
    first.onopen();
    const room = { code: 'ABC234', name: 'a'.repeat(25), expiresAt: 42 };
    const data = JSON.stringify({ t: 'rooms', rooms: [
        null, { ...room, name: 1 }, { ...room, code: 'bad' }, { ...room, expiresAt: 'x' }, room,
    ] });
    first.onmessage({ data });
    expect(session.getSnapshot()).toEqual({ state: 'open', rooms: [{ ...room, name: 'a'.repeat(24) }] });
    expect(timers.size).toBe(0);
    first.drop();
    timers.get(5000)!();
    expect(sockets.length).toBe(2);
    first.onmessage({ data });
    expect(session.getSnapshot().state).toBe('connecting');
    session.stop();
    sockets[1].onclose({ code: 1000 });
    expect(sockets[1].closed).toBe(1000);
    expect(timers.size).toBe(0);
    expect(session.getSnapshot()).toEqual({ state: 'idle', rooms: [] });
    expect(setup('').session.getSnapshot().state).toBe('off');
});

test('AC-32 failed handshake or silent server waits for explicit restart', () => {
    const { session, sockets, timers } = setup();
    sockets[0].drop();
    expect(session.getSnapshot().state).toBe('unavailable');
    expect(timers.size).toBe(0);
    session.start();
    sockets[1].onopen();
    timers.get(10000)!();
    expect(sockets[1].closed).toBe(1000);
    expect(session.getSnapshot().state).toBe('unavailable');
    expect(timers.size).toBe(0);
});

for (const failure of ['close', 'timeout', 'capacity']) {
    test('AC-31 reconnect after a valid list handles ' + failure, () => {
        const { sockets, timers, session } = setup();
        sockets[0].onopen();
        sockets[0].onmessage({ data: '{"t":"rooms","rooms":[]}' });
        if (failure === 'capacity') {
            sockets[0].drop(4409);
            expect(session.getSnapshot().state).toBe('unavailable');
            expect(timers.size).toBe(0);
            return;
        }
        sockets[0].drop();
        for (let i = 1; i <= 3; i++) {
            timers.get(5000)!();
            if (failure === 'timeout') {
                sockets[i].onopen();
                timers.get(10000)!();
                expect(sockets[i].closed).toBe(1000);
            } else sockets[i].drop();
            expect([...timers.keys()]).toEqual([5000]);
        }
        session.stop();
        expect(timers.size).toBe(0);
        session.start();
        sockets[4].onopen();
        sockets[4].drop();
        expect(session.getSnapshot().state).toBe('unavailable');
        expect(timers.size).toBe(0);
    });
}

test('AC-32 open then close before the first list is unavailable', () => {
    const { sockets, timers, session } = setup();
    sockets[0].onopen();
    sockets[0].drop();
    expect(session.getSnapshot().state).toBe('unavailable');
    expect(timers.size).toBe(0);
});
