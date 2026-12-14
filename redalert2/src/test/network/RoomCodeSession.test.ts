import { describe, expect, test } from 'bun:test';
import type { PairingChannel } from '@/network/signalling/PairingChannel';
import type { PairingMember, PairingMesh } from '@/network/signalling/RoomCodePairing';
import { RoomCodeSession, type RoomCodeClock, type RoomCodeSnapshot } from '@/network/signalling/RoomCodeSession';
import { SignallingClosedError } from '@/network/signalling/WebSocketPairingChannel';

// SPEC-NET-SIG-25..28: the room-code session state machine. Task online-lobby-ui (queue item 8.3e).

class FakeChannel implements PairingChannel {
    sent: string[] = [];
    closedWith: number[] = [];
    private packet: Array<(text: string) => void> = [];
    private joined: Array<() => void> = [];
    private closed: Array<(code: number) => void> = [];
    send(text: string) { this.sent.push(text); }
    onPacket(listener: (text: string) => void) { this.packet.push(listener); }
    onPeerJoined(listener: () => void) { this.joined.push(listener); }
    onClosed(listener: (code: number) => void) { this.closed.push(listener); }
    close(code = 1000) { this.closedWith.push(code); }
    emitPacket(text: string) { this.packet.forEach((l) => l(text)); }
    emitPeerJoined() { this.joined.forEach((l) => l()); }
    emitClosed(code: number) { this.closed.forEach((l) => l(code)); }
}

class FakeMesh implements PairingMesh {
    members: PairingMember[] = [{ id: 'me', isSelf: true, status: 'self' }];
    private listeners = new Set<(snapshot: any) => void>();
    onSnapshotChange = {
        subscribe: (l: (snapshot: any) => void) => { this.listeners.add(l); },
        unsubscribe: (l: (snapshot: any) => void) => { this.listeners.delete(l); },
    };
    async createRoomInvite() {}
    async importPayload() {}
    getSnapshot() { return { activeQrPayloadText: 'text', members: this.members }; }
    connect() {
        this.members = [this.members[0], { id: 'peer', isSelf: false, status: 'connected' }];
        this.listeners.forEach((l) => l(this.getSnapshot()));
    }
}

/** A clock the test advances by hand. */
class FakeClock implements RoomCodeClock {
    time = 1_000;
    private timers: Array<{ at: number; fn: () => void; id: number }> = [];
    private nextId = 1;
    now() { return this.time; }
    setTimeout(fn: () => void, ms: number) { const id = this.nextId++; this.timers.push({ at: this.time + ms, fn, id }); return id; }
    clearTimeout(id: unknown) { this.timers = this.timers.filter((t) => t.id !== id); }
    advance(ms: number) {
        this.time += ms;
        for (const timer of this.timers.filter((t) => t.at <= this.time)) {
            this.timers = this.timers.filter((t) => t !== timer);
            timer.fn();
        }
    }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const room = (role: 'host' | 'guest', code = 'ABC234') => ({ code, role, expiresAt: 601_000 });

function setup(url: string | null = 'ws://sig') {
    const channel = new FakeChannel();
    const mesh = new FakeMesh();
    const clock = new FakeClock();
    const opened: string[] = [];
    let pending: { resolve(value: any): void; reject(error: Error): void } | undefined;
    const session = new RoomCodeSession({
        url: url ?? undefined,
        mesh,
        clock,
        open: (target) => {
            opened.push(target);
            return new Promise((resolve, reject) => { pending = { resolve, reject }; });
        },
    });
    const history: RoomCodeSnapshot['state'][] = [];
    session.onChange.subscribe((snapshot) => history.push(snapshot.state));
    const grant = async (role: 'host' | 'guest') => { pending!.resolve({ channel, room: room(role) }); await tick(); };
    const refuse = async (code: number) => { pending!.reject(new SignallingClosedError(code)); await tick(); };
    return { session, channel, mesh, clock, opened, history, grant, refuse };
}

describe('RoomCodeSession', () => {
    test('without a url the session is off and host() opens nothing', () => {
        const { session, opened } = setup(null);
        expect(session.getSnapshot().state).toBe('off');
        void session.host();
        expect(opened).toEqual([]);
        expect(session.getSnapshot().state).toBe('off');
    });

    test('host(): opening, then waiting with the code and expiry', async () => {
        const { session, opened, grant } = setup();
        expect(session.getSnapshot().state).toBe('idle');
        void session.host();
        expect(opened).toEqual(['ws://sig/v1/host']);
        expect(session.getSnapshot().state).toBe('opening');
        await grant('host');
        expect(session.getSnapshot()).toMatchObject({ state: 'waiting', role: 'host', code: 'ABC234', expiresAt: 601_000 });
    });

    test('join(): a code is normalised, a bad one is refused without opening', async () => {
        const { session, opened, grant } = setup();
        void session.join('abc');
        expect(opened).toEqual([]);
        void session.join(' abc-234 ');
        expect(opened).toEqual(['ws://sig/v1/join/ABC234']);
        expect(session.getSnapshot().state).toBe('joining');
        await grant('guest');
        expect(session.getSnapshot()).toMatchObject({ state: 'pairing', role: 'guest' });
    });

    test('AC-5: every close code maps to its reason', async () => {
        const table: Array<[number, string]> = [
            [4404, 'no-room'], [4409, 'full'], [4408, 'expired'], [4410, 'host-gone'], [4000, 'failed'], [1006, 'unreachable'],
        ];
        for (const [code, reason] of table) {
            const { session, refuse } = setup();
            void session.join('ABC234');
            await refuse(code);
            expect(session.getSnapshot()).toMatchObject({ state: 'error', reason });
        }
    });

    test('AC-5: a close after the room opened maps the same way', async () => {
        const { session, channel, grant } = setup();
        void session.join('ABC234');
        await grant('guest');
        channel.emitClosed(4410);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'host-gone' });
    });

    test('AC-5: an open that takes more than 10 s is unreachable', async () => {
        const { session, clock } = setup();
        void session.join('ABC234');
        clock.advance(9_999);
        expect(session.getSnapshot().state).toBe('joining');
        clock.advance(1);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'unreachable' });
    });

    test('a late open after the timeout closes its channel and changes nothing', async () => {
        const { session, clock, channel, grant } = setup();
        void session.join('ABC234');
        clock.advance(10_000);
        await grant('guest');
        expect(channel.closedWith).toEqual([1000]);
        expect(session.getSnapshot().state).toBe('error');
    });

    test('AC-6: no mesh link 30 s after the exchange is failed, and the channel closes with 4000', async () => {
        const { session, channel, clock, grant } = setup();
        void session.host();
        await grant('host');
        channel.emitPeerJoined();
        expect(session.getSnapshot().state).toBe('pairing');
        clock.advance(29_999);
        expect(session.getSnapshot().state).toBe('pairing');
        clock.advance(1);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'failed' });
        expect(channel.closedWith).toContain(4000);
    });

    test('a mesh link inside the 30 s ends paired, and the timeout is gone', async () => {
        const { session, channel, mesh, clock, grant } = setup();
        void session.host();
        await grant('host');
        channel.emitPeerJoined();
        mesh.connect();
        channel.emitClosed(1000);
        expect(session.getSnapshot().state).toBe('paired');
        clock.advance(60_000);
        expect(session.getSnapshot().state).toBe('paired');
    });

    test('AC-7: dispose closes the channel with 1000 and leaves the session idle', async () => {
        const { session, channel, grant } = setup();
        void session.host();
        await grant('host');
        session.dispose();
        expect(channel.closedWith).toEqual([1000]);
        channel.emitClosed(1000);
        expect(session.getSnapshot().state).toBe('idle');
    });

    test('AC-7: dispose during opening closes a channel that arrives later', async () => {
        const { session, channel, grant } = setup();
        void session.host();
        session.dispose();
        await grant('host');
        expect(channel.closedWith).toEqual([1000]);
        expect(session.getSnapshot().state).toBe('idle');
    });

    test('AC-8: an expired host code is an error that can be renewed, and host() opens a new one', async () => {
        const { session, channel, opened, grant } = setup();
        void session.host();
        await grant('host');
        channel.emitClosed(4408);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'expired', canRenew: true });
        void session.host();
        expect(opened).toHaveLength(2);
        expect(session.getSnapshot().state).toBe('opening');
    });

    test('a guest error keeps the typed code, so a remounted dialog can retry', async () => {
        const { session, refuse } = setup();
        void session.join('ABC234');
        await refuse(1006);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'unreachable', code: 'ABC234' });
    });

    test('a guest cannot renew', async () => {
        const { session, refuse } = setup();
        void session.join('ABC234');
        await refuse(4408);
        expect(session.getSnapshot()).toMatchObject({ reason: 'expired', canRenew: false });
    });

    test('host() while a code waits closes the old room with 1000 first', async () => {
        const { session, channel, grant } = setup();
        void session.host();
        await grant('host');
        void session.host();
        expect(channel.closedWith).toEqual([1000]);
        expect(session.getSnapshot().state).toBe('opening');
    });

    test('onChange reports each state change once', async () => {
        const { session, grant, history } = setup();
        void session.host();
        await grant('host');
        expect(history).toEqual(['opening', 'waiting']);
    });
});
