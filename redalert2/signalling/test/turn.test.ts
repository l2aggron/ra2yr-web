import { expect, test, spyOn } from 'bun:test';
import { mintIceServers } from '../turn';

const env = { TURN_KEY_ID: 'test-id', TURN_KEY_API_TOKEN: 'test-secret' };

test('requests six hours of ICE servers and removes port 53', async () => {
    let request: Request | undefined;
    const servers = await mintIceServers(env, async (url, init) => {
        request = new Request(url, init);
        return Response.json({ iceServers: [
            { urls: ['stun:x:53'] },
            { urls: ['turn:x:53?transport=udp', 'turns:x:5349'], username: 'u', credential: 'p' },
        ] });
    });
    expect(request!.url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/test-id/credentials/generate-ice-servers');
    expect(request!.method).toBe('POST');
    expect(request!.headers.get('Authorization')).toBe('Bearer test-secret');
    expect(await request!.json()).toEqual({ ttl: 21600 });
    expect(servers).toEqual([{ urls: ['turns:x:5349'], username: 'u', credential: 'p' }]);
});

test('missing keys skip fetch and failures only log status', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        let calls = 0;
        const fail = async () => {
            calls++;
            return new Response('private body test-secret', { status: 403 });
        };
        expect(await mintIceServers({}, fail)).toBeUndefined();
        expect(calls).toBe(0);
        expect(await mintIceServers(env, fail)).toBeUndefined();
        expect(await mintIceServers(env, async () => { throw Error('test-secret'); })).toBeUndefined();
        const log = warn.mock.calls.flat().map(String).join(' ');
        expect(log).toContain('403');
        expect(log).not.toContain('test-secret');
        expect(log).not.toContain('private body');
    } finally {
        warn.mockRestore();
    }
});

test('aborts a stalled request after three seconds', async () => {
    const start = Date.now();
    const result = await mintIceServers(env, (_, init) => new Promise((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(Error('timeout')));
    }));
    expect(result).toBeUndefined();
    expect(Date.now() - start).toBeGreaterThanOrEqual(2900);
    expect(Date.now() - start).toBeLessThan(4000);
});
