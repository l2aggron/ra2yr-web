import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { LanMeshSession } from '@/network/lan/LanMeshSession';

// SPEC-NETPLAY-ICE-9, -10. Measured on a real machine: the host and the public address are there
// after 81 ms, and one STUN address with no answer keeps `iceGatheringState` at "gathering" for 40 s.

const CANDIDATE = 'a=candidate:1 1 udp 2122260223 192.168.0.5 50000 typ host\r\n';
let pc: FakePeerConnection;
const originalPc = (globalThis as any).RTCPeerConnection;

class FakePeerConnection {
    iceGatheringState = 'gathering';
    localDescription = { type: 'offer', sdp: 'v=0\r\n' };
    private listeners = new Map<string, Set<() => void>>();
    constructor() {
        pc = this;
    }
    addEventListener(type: string, listener: () => void): void {
        (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(listener);
    }
    removeEventListener(type: string, listener: () => void): void {
        this.listeners.get(type)?.delete(listener);
    }
    fire(type: string): void {
        for (const listener of [...this.listeners.get(type) ?? []]) (listener as any)({ candidate: null });
    }
    createDataChannel() {
        return { binaryType: 'blob', addEventListener() {}, close() {} };
    }
    async createOffer() {
        return this.localDescription;
    }
    async setLocalDescription() {}
    close(): void {}
}

const flush = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('the invite does not wait for a silent STUN server', () => {
    let outcome: string;
    let session: LanMeshSession;
    beforeEach(async () => {
        (globalThis as any).RTCPeerConnection = FakePeerConnection;
        jest.useFakeTimers();
        outcome = 'waiting';
        session = new LanMeshSession();
        session.createRoomInvite().then(() => { outcome = 'invite'; }, (error) => { outcome = error.message; });
        await flush();
    });
    afterEach(() => {
        jest.useRealTimers();
        (globalThis as any).RTCPeerConnection = originalPc;
    });

    test('with an address found, it goes out after 2 s while gathering still runs', async () => {
        pc.localDescription.sdp += CANDIDATE;
        pc.fire('icecandidate');
        jest.advanceTimersByTime(1900);
        await flush();
        expect(outcome).toBe('waiting');
        jest.advanceTimersByTime(200);
        await flush();
        expect(outcome).toBe('invite');
    });

    test('an address found after 2 s sends it at once', async () => {
        jest.advanceTimersByTime(5000);
        await flush();
        expect(outcome).toBe('waiting');
        pc.localDescription.sdp += CANDIDATE;
        pc.fire('icecandidate');
        await flush();
        expect(outcome).toBe('invite');
    });

    test('a completed gathering sends it before the settle time', async () => {
        pc.iceGatheringState = 'complete';
        pc.fire('icegatheringstatechange');
        await flush();
        expect(outcome).toBe('invite');
    });

    test('an invite whose room was left during the wait shows no text', async () => {
        pc.localDescription.sdp += CANDIDATE;
        session.reset();
        jest.advanceTimersByTime(2100);
        await flush();
        expect(session.getSnapshot().activeQrPayloadText).toBeFalsy();
    });

    test('with no address in 10 s it fails with the reason', async () => {
        jest.advanceTimersByTime(10_100);
        await flush();
        expect(outcome).toContain('timed out');
    });
});
