import { afterEach, describe, expect, test } from 'bun:test';
import { LanMeshSession } from '@/network/lan/LanMeshSession';
import { DEFAULT_STUN_URLS } from '@/network/lan/IceServersConfig';

// SPEC-NETPLAY-ICE-7: every RTCPeerConnection the mesh opens gets the configured iceServers.
// A fake RTCPeerConnection records its constructor config and fails createOffer, so the
// invite stops right after the connection is built.

const created: RTCConfiguration[] = [];
const originalPc = (globalThis as any).RTCPeerConnection;

class FakePeerConnection {
    constructor(config: RTCConfiguration) {
        created.push(config);
    }
    addEventListener(): void {}
    createDataChannel() {
        return { binaryType: 'blob', addEventListener() {}, close() {} };
    }
    createOffer(): Promise<never> {
        return Promise.reject(new Error('fake: stop after construction'));
    }
    close(): void {}
}

afterEach(() => {
    created.length = 0;
    (globalThis as any).RTCPeerConnection = originalPc;
});

describe('LanMeshSession passes iceServers to RTCPeerConnection', () => {
    test('AC-8: the default session uses the default STUN server, not []', async () => {
        (globalThis as any).RTCPeerConnection = FakePeerConnection;
        const session = new LanMeshSession();
        await session.createRoomInvite().catch(() => { /* the fake rejects createOffer on purpose */ });
        expect(created).toHaveLength(1);
        expect(created[0].iceServers).toEqual([{ urls: [...DEFAULT_STUN_URLS] }]);
    });

    test('AC-8: configured STUN and TURN reach the connection as a copy', async () => {
        (globalThis as any).RTCPeerConnection = FakePeerConnection;
        const servers = [
            { urls: ['stun:a.example:3478'] },
            { urls: ['turn:t.example:3478'], username: 'u1', credential: 'p1' },
        ];
        const session = new LanMeshSession(servers);
        await session.createRoomInvite().catch(() => { /* the fake rejects createOffer on purpose */ });
        expect(created).toHaveLength(1);
        expect(created[0].iceServers).toEqual(servers);
        expect(created[0].iceServers).not.toBe(servers);
        expect((created[0].iceServers as RTCIceServer[])[0].urls).not.toBe(servers[0].urls);
    });
});

test('each room replaces its servers after the configured ones', async () => {
    (globalThis as any).RTCPeerConnection = FakePeerConnection;
    const config = [{ urls: ['stun:a'] }];
    const session = new LanMeshSession(config);
    for (const servers of [[{ urls: ['stun:b'] }], [{ urls: ['stun:c'] }], []]) {
        session.setRoomIceServers(servers);
        await expect(session.createRoomInvite()).rejects.toThrow('fake: stop after construction');
        expect(created.at(-1)?.iceServers).toEqual([...config, ...servers]);
    }
});
