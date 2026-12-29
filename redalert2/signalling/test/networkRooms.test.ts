import { expect, test } from 'bun:test';
import { FakeSocket } from './fakePort';
import { NetworkRooms, cleanHostName, networkKey } from '../networkRooms';
import type { ListedRoom } from '../protocol';

test('AC-26 address spellings and invalid inputs', () => {
    for (const ip of ['192.0.2.1', '::ffff:192.0.2.1', '0:0:0:0:0:FFFF:C000:0201']) {
        expect(networkKey(ip)).toBe('192.0.2.1');
    }
    for (const ip of ['2001:0DB8::1', '2001:db8:0:0:1:2:3:4', '2001:db8:0::']) {
        expect(networkKey(ip)).toBe('2001:db8:0:0');
    }
    expect(networkKey('::')).toBe('0:0:0:0');
    for (const ip of ['', 'bad', '1::2::3', '1.2.3', '256.2.3.4', '::1/64', '::1]:80', '::1\n']) {
        expect(networkKey(ip)).toBeUndefined();
    }
});

test('AC-30 strips controls and format characters before counting code points', () => {
    expect(cleanHostName(' \u202e\0 \t')).toBe('Player');
    expect(cleanHostName(' A\n\u200b' + '\u{1f600}'.repeat(30))).toBe('A' + '\u{1f600}'.repeat(23));
});

test('AC-24/27 concurrent writes, wake, expiry, limits and a closing listener', async () => {
    const data = new Map<string, ListedRoom>();
    let now = 0, alarm = 0;
    const a = new FakeSocket('a'), b = new FakeSocket('b');
    const sockets = [a, b];
    const port = {
        sockets: () => sockets, now: () => now,
        storage: {
            put: async (key: string, value: ListedRoom) => { data.set(key, value); },
            delete: async (key: string) => data.delete(key),
            list: async ({ prefix }: { prefix: string }) => new Map([...data].filter(([k]) => k.startsWith(prefix))),
        },
        setAlarm: async (at: number) => { alarm = at; },
    };
    const core = new NetworkRooms(port);
    await core.accept(a);
    expect(a.sent).toEqual([{ t: 'rooms', rooms: [] }]);
    const entry = (i: number) => ({ code: String(i), name: 'Host', expiresAt: i });
    await Promise.all([core.add(entry(1)), core.add(entry(2))]);
    for (const ws of sockets) expect(ws.sent.slice(-1)[0].rooms).toEqual([entry(2), entry(1)]);
    expect(alarm).toBe(1);
    now = 1;
    const awake = new NetworkRooms(port);
    await awake.accept(b);
    expect(b.sent.slice(-1)[0].rooms).toEqual([entry(2)]);
    a.send = () => { throw Error('closing'); };
    await awake.onAlarm();
    expect(alarm).toBe(2);
    expect(data.size).toBe(1);
    sockets.shift();
    await awake.remove('2');
    expect(b.sent.slice(-1)[0].rooms).toEqual([]);
    for (let i = 3; i <= 23; i++) await awake.add(entry(i));
    expect(b.sent.slice(-1)[0].rooms).toEqual(Array.from({ length: 20 }, (_, i) => entry(23 - i)));
    while (sockets.length < 65) sockets.push(new FakeSocket('extra'));
    await awake.accept(sockets[64]);
    expect(sockets[64].closed?.code).toBe(4409);
    awake.onMessage(b);
    expect(b.closed?.code).toBe(1008);
});
