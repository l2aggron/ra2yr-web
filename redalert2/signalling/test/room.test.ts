import { describe, expect, test } from 'bun:test';
import { CLOSE, MAX_FRAME_BYTES, MAX_SIGNALS_PER_SOCKET, ROOM_TTL_MS } from '../protocol';
import { SignallingRoom } from '../room';
import { FakePort, FakeSocket } from './fakePort';

const invite = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'invite', roomId: 'r' });
const response = 'ra2lan:json:' + JSON.stringify({ version: 1, kind: 'join-response' });
const signal = (data: string) => JSON.stringify({ t: 'signal', data });

async function open() {
    const port = new FakePort();
    const room = new SignallingRoom(port);
    const host = port.connect('host');
    await room.accept(host, 'host', 'AB23CD');
    return { port, room, host };
}
async function join(port: FakePort, room: SignallingRoom<FakeSocket>, label = 'guest') {
    const guest = port.connect(label);
    await room.accept(guest, 'guest', 'AB23CD');
    return guest;
}

describe('SignallingRoom', () => {
    test('AC-1: the host gets a room message with its code and an expiry', async () => {
        const { port, host } = await open();
        expect(host.sent).toEqual([{ t: 'room', code: 'AB23CD', role: 'host', expiresAt: port.clock + ROOM_TTL_MS }]);
        expect(port.alarmAt).toBe(port.clock + ROOM_TTL_MS);
        expect(host.closed).toBeUndefined();
    });

    test('AC-3: a joining guest gets its room message and the host gets peer-joined', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        expect(guest.sent[0]).toMatchObject({ t: 'room', code: 'AB23CD', role: 'guest' });
        expect(host.of('peer-joined')).toHaveLength(1);
    });

    test('AC-4: a signal reaches the other role only, unchanged, and no other room', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        const other = await open();
        await room.onMessage(host, signal(invite));
        expect(guest.of('signal')).toEqual([{ t: 'signal', data: invite }]);
        expect(host.of('signal')).toHaveLength(0);
        expect(other.host.of('signal')).toHaveLength(0);
        await room.onMessage(guest, signal(response));
        expect(host.of('signal')).toEqual([{ t: 'signal', data: response }]);
        expect(guest.of('signal')).toHaveLength(1);
    });

    test('AC-5: a guest for a code with no host is closed with 4404 and nothing is stored', async () => {
        const port = new FakePort();
        const room = new SignallingRoom(port);
        const guest = port.connect('guest');
        await room.accept(guest, 'guest', 'AB23CD');
        expect(guest.closed?.code).toBe(CLOSE.NO_ROOM);
        expect(port.data.size).toBe(0);
        expect(port.alarmAt).toBeUndefined();
    });

    test('AC-6: a second guest is closed with 4409 and the first keeps working', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        const third = await join(port, room, 'third');
        expect(third.closed?.code).toBe(CLOSE.FULL);
        expect(guest.closed).toBeUndefined();
        expect(host.of('peer-joined')).toHaveLength(1);
        await room.onMessage(host, signal(invite));
        expect(third.of('signal')).toHaveLength(0);
    });

    test('a second host on a live room is refused with 4409 and the room is untouched', async () => {
        const { port, room, host } = await open();
        expect(await room.hostAvailable()).toBe(false);
        const second = port.connect('host2');
        await room.accept(second, 'host', 'ZZ23CD');
        expect(second.closed?.code).toBe(CLOSE.FULL);
        expect(host.closed).toBeUndefined();
        expect(await port.storage.get<any>('room')).toMatchObject({ code: 'AB23CD' });
    });

    test('hostAvailable is true for an empty room', async () => {
        expect(await new SignallingRoom(new FakePort()).hostAvailable()).toBe(true);
    });

    test('AC-7: an oversize frame closes the sender with 1009 and forwards nothing', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        await room.onMessage(host, 'x'.repeat(MAX_FRAME_BYTES + 1));
        expect(host.closed?.code).toBe(CLOSE.TOO_LARGE);
        expect(guest.of('signal')).toHaveLength(0);
    });

    const table: Array<[string, unknown, number]> = [
        ['binary', new Uint8Array([1]).buffer, CLOSE.UNSUPPORTED],
        ['not JSON', 'nope', CLOSE.POLICY],
        ['not a signal', JSON.stringify({ t: 'room' }), CLOSE.POLICY],
        ['gzip', signal('ra2lan:gzip:AAAA'), CLOSE.POLICY],
        ['wrong kind for the host', signal(response), CLOSE.POLICY],
    ];
    for (const [name, raw, code] of table) {
        test(`AC-8: ${name} closes the sender with ${code} and forwards nothing`, async () => {
            const { port, room, host } = await open();
            const guest = await join(port, room);
            await room.onMessage(host, raw as any);
            expect(host.closed?.code).toBe(code);
            expect(guest.of('signal')).toHaveLength(0);
        });
    }

    test('AC-9: the 9th signal of a socket closes it with 1008 and is not forwarded', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        for (let i = 0; i < MAX_SIGNALS_PER_SOCKET; i += 1) {
            await room.onMessage(host, signal(invite));
        }
        expect(host.closed).toBeUndefined();
        expect(guest.of('signal')).toHaveLength(MAX_SIGNALS_PER_SOCKET);
        await room.onMessage(host, signal(invite));
        expect(host.closed?.code).toBe(CLOSE.POLICY);
        expect(guest.of('signal')).toHaveLength(MAX_SIGNALS_PER_SOCKET);
    });

    test('AC-10 and AC-10a: the alarm closes every socket with 4408 and empties storage', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        await room.onAlarm();
        expect(host.closed?.code).toBe(CLOSE.EXPIRED);
        expect(guest.closed?.code).toBe(CLOSE.EXPIRED);
        expect(port.data.size).toBe(0);
    });

    test('a guest who arrives after the expiry time is closed with 4408', async () => {
        const { port, room } = await open();
        port.clock += ROOM_TTL_MS + 1;
        const guest = await join(port, room);
        expect(guest.closed?.code).toBe(CLOSE.EXPIRED);
    });

    test('AC-11: when the host closes, the guest gets 4410 and the room is gone', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        host.closed = { code: 1001 };
        await room.onClose(host);
        expect(guest.closed?.code).toBe(CLOSE.HOST_GONE);
        expect(port.data.size).toBe(0);
        expect(port.alarmAt).toBeUndefined();
        await room.onClose(guest);
        expect(host.of('peer-left')).toHaveLength(0);
        const late = await join(port, room, 'late');
        expect(late.closed?.code).toBe(CLOSE.NO_ROOM);
    });

    test('when the guest closes, the host gets peer-left, and a new guest may join', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        guest.closed = { code: 1001 };
        await room.onClose(guest);
        expect(host.of('peer-left')).toHaveLength(1);
        expect(host.closed).toBeUndefined();
        const again = await join(port, room, 'again');
        expect(again.closed).toBeUndefined();
        expect(host.of('peer-joined')).toHaveLength(2);
    });

    test('a message on a room that expired is refused and not forwarded', async () => {
        const { port, room, host } = await open();
        const guest = await join(port, room);
        await port.storage.deleteAll();
        await room.onMessage(host, signal(invite));
        expect(host.closed?.code).toBe(CLOSE.NO_ROOM);
        expect(guest.of('signal')).toHaveLength(0);
    });

    test('a message from a socket the room never accepted is refused', async () => {
        const { port, room } = await open();
        const stray: FakeSocket = port.connect('stray');
        await room.onMessage(stray, signal(invite));
        expect(stray.closed?.code).toBe(CLOSE.POLICY);
    });
});

test('only accepted sockets mint and receive their own servers', async () => {
    let calls = 0;
    const port = Object.assign(new FakePort(), { iceServers: async () => [{ urls: ['stun:x' + ++calls] }] });
    const room = new SignallingRoom(port);
    const missing = await join(port, room);
    const host = port.connect('host');
    await room.accept(host, 'host', 'AB23CD');
    const guest = await join(port, room);
    const full = await join(port, room);
    port.clock += ROOM_TTL_MS;
    const expired = await join(port, room);
    expect(calls).toBe(2);
    expect(host.sent[0].iceServers).toEqual([{ urls: ['stun:x1'] }]);
    expect(guest.sent[0].iceServers).toEqual([{ urls: ['stun:x2'] }]);
    expect([...missing.sent, ...full.sent, ...expired.sent]).toEqual([]);
});

test('a pending guest holds its seat and receives nothing after closing', async () => {
    const { port, room, host } = await open();
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    Object.assign(port, { iceServers: async () => { await pending; return [{ urls: ['stun:x'] }]; } });
    const first = port.connect('first');
    const accepting = room.accept(first, 'guest', 'AB23CD');
    const second = await join(port, room);
    expect(second.closed?.code).toBe(CLOSE.FULL);
    first.close(1000);
    await room.onClose(first);
    finish();
    await accepting;
    expect(first.sent).toEqual([]);
    expect(host.of('peer-joined')).toHaveLength(0);
    expect((await join(port, room)).sent[0].iceServers).toEqual([{ urls: ['stun:x'] }]);
    expect(host.of('peer-joined')).toHaveLength(1);
});

const announcement = { network: '192.0.2.7', name: 'Host' };
for (const end of ['close', 'alarm', 'during add', 'late failure', 'service failure']) {
    test('AC-27..29 private announcement and withdrawal on ' + end, async () => {
        const port = new FakePort();
        const events: string[] = [];
        let listed = false;
        const tasks: Promise<void>[] = [];
        const late = end === 'during add' || end === 'late failure';
        const host = port.connect('host');
        let started!: () => void;
        const adding = new Promise<void>((resolve) => { started = resolve; });
        let finish!: () => void;
        const pending = new Promise<void>((resolve) => { finish = resolve; });
        const core = () => new SignallingRoom(Object.assign(port, { waitUntil: (task: Promise<void>) => tasks.push(task), rooms: {
            async add(network: string, entry: { code: string }) {
                started();
                events.push('add ' + network + entry.code);
                if (end === 'service failure') throw Error('offline');
                if (late) await pending;
                listed = true;
                if (end === 'late failure') throw Error('lost reply');
            },
            async remove(network: string, code: string) {
                events.push('remove ' + network + code);
                if (end === 'service failure') throw Error('offline');
                listed = false;
            },
        } }));
        const opening = core().accept(host, 'host', 'ABC234', announcement);
        if (late) {
            await Promise.race([opening, adding]);
            await core().onClose(host);
            finish();
        }
        await opening;
        expect(host.sent[0].t).toBe('room');
        await Promise.all(tasks);
        if (!late) {
            const guest = port.connect('guest');
            await core().accept(guest, 'guest', 'ABC234');
            expect(guest.sent[0].t).toBe('room');
            if (end === 'alarm') await core().onAlarm();
            else await core().onClose(host);
            expect(guest.closed?.code).toBe(end === 'alarm' ? CLOSE.EXPIRED : CLOSE.HOST_GONE);
        }
        expect(JSON.stringify(port.all.map((s) => s.sent))).not.toContain(announcement.network);
        expect(events[0]).toBe('add 192.0.2.7ABC234');
        expect(events.slice(-1)[0]).toBe('remove 192.0.2.7ABC234');
        if (end === 'service failure' || late) expect(events).toHaveLength(3);
        if (end !== 'service failure') expect(listed).toBe(false);
    });
}

test('AC-29 a stalled list does not hold the upgrade', async () => {
    const port = new FakePort();
    const host = port.connect('host');
    const core = new SignallingRoom(Object.assign(port, { rooms: {
        add: () => new Promise<void>(() => {}),
        remove: async () => {},
    } }));
    await core.accept(host, 'host', 'ABC234', announcement);
    expect(host.sent[0].t).toBe('room');
}, 500);
