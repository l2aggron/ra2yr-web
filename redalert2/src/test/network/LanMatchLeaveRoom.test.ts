import { describe, expect, test } from 'bun:test';
import { LanMatchSession, type LanMatchTransport } from '@/network/lan/LanMatchSession';
import { loopbackDescriptor } from '@/test/support/lanLoopback';

// Found live by the two-browser LAN scenario (yr-port 8.4a, e2e/scenarios/lan-two-browser-match.mjs):
// at the end of a match GameScreen.onGameEnd calls `lanMatchSession.leaveRoom()`. The mesh then
// leaves its room and publishes a snapshot that holds only this peer. A session still subscribed
// to it took the other peer for a drop, rewrote its own submitted turns and broadcast them into
// the room it had just left; LanMeshSession.broadcastAppMessage throws "There is no LAN room yet."
// The throw left onGameEnd through its catch, which goes to the main menu instead of the score screen.

const NAMES: Record<string, string> = { pa: 'alice', pb: 'bob' };

/** A transport that behaves like LanMeshSession around leaveRoom: no room, no broadcast. */
function meshLikeTransport(self: string, peers: string[]) {
    let inRoom = true;
    const snapshotListeners: Array<(snapshot: any, source: any) => void> = [];
    const snapshot = () => ({
        members: inRoom
            ? peers.map((id) => ({ id, isSelf: id === self, status: id === self ? 'self' : 'connected' }))
            : [{ id: self, isSelf: true, status: 'self' }],
    });
    const broadcasts: unknown[] = [];
    const transport: LanMatchTransport = {
        getSelf: () => ({ id: self, name: NAMES[self] }),
        getSnapshot: () => snapshot() as any,
        broadcastAppMessage: (payload: unknown) => {
            if (!inRoom) {
                throw new Error('There is no LAN room yet.');
            }
            broadcasts.push(payload);
        },
        leaveRoom: () => {
            inRoom = false;
            snapshotListeners.forEach((listener) => listener(snapshot(), undefined));
        },
        onSnapshotChange: {
            subscribe: (listener: any) => snapshotListeners.push(listener),
            unsubscribe: (listener: any) => {
                snapshotListeners.splice(snapshotListeners.indexOf(listener), 1);
            },
        },
        onAppMessage: { subscribe: () => undefined, unsubscribe: () => undefined },
    };
    return { transport, broadcasts };
}

describe('LanMatchSession.leaveRoom', () => {
    test('leaving after the match does not broadcast into the room it left', () => {
        const peers = Object.keys(NAMES);
        // pa sorts first, so it is the control peer that rewrites its turns on a drop.
        const { transport, broadcasts } = meshLikeTransport('pa', peers);
        const session = new LanMatchSession(transport, loopbackDescriptor(peers, NAMES, 'pa', { turnTicks: 5, inputDelayTicks: 15 }));
        session.submitLocalTurn(20, new Uint8Array([0]));
        expect(broadcasts.length).toBe(1);

        expect(() => session.leaveRoom()).not.toThrow();
        expect(broadcasts.length).toBe(1);
    });
});
