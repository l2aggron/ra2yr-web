import { describe, expect, test } from 'bun:test';
import { encodeLanQrPacket } from '@/network/lan/LanQrPayload';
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
    /** `echo`: a close is heard back as the socket's close event, as a real WebSocket does. */
    echo = false;
    close(code = 1000) {
        this.closedWith.push(code);
        if (this.echo) this.emitClosed(code);
    }
    emitPacket(text: string) { this.packet.forEach((l) => l(text)); }
    emitPeerJoined() { this.joined.forEach((l) => l()); }
    emitClosed(code: number) { this.closed.forEach((l) => l(code)); }
}

class FakeMesh implements PairingMesh {
    servers: unknown;
    setRoomIceServers(servers: unknown) { this.servers = servers; }
    members: PairingMember[] = [{ id: 'me', isSelf: true, status: 'self' }];
    private listeners = new Set<(snapshot: any) => void>();
    onSnapshotChange = {
        subscribe: (l: (snapshot: any) => void) => { this.listeners.add(l); },
        unsubscribe: (l: (snapshot: any) => void) => { this.listeners.delete(l); },
    };
    text = '';
    async createRoomInvite() { this.text = await invitePacket; }
    async importPayload() {}
    getSnapshot() { return { activeQrPayloadText: this.text, members: this.members }; }
    /** `id` connects over some link and the mesh announces it. */
    connect(id = 'guest') {
        this.members = [...this.members.filter((m) => m.id !== id), { id, isSelf: false, status: 'connected' }];
        this.listeners.forEach((l) => l(this.getSnapshot()));
    }
}

const invitePacket = encodeLanQrPacket({
    version: 1, kind: 'invite', roomId: 'R1', inviteId: 'inv-1', inviter: { id: 'me', name: 'me' }, description: { type: 'offer', sdp: '' },
});
const responseFrom = (joinerId: string) => encodeLanQrPacket({
    version: 1, kind: 'join-response', roomId: 'R1', inviteId: 'inv-1', inviterPeerId: 'me', joiner: { id: joinerId, name: joinerId }, description: { type: 'answer', sdp: '' },
});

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
    const signals: Array<AbortSignal | undefined> = [];
    const session = new RoomCodeSession({
        url: url ?? undefined,
        mesh,
        clock,
        open: (target, signal) => {
            opened.push(target);
            signals.push(signal);
            return new Promise((resolve, reject) => { pending = { resolve, reject }; });
        },
    });
    const history: RoomCodeSnapshot['state'][] = [];
    session.onChange.subscribe((snapshot) => history.push(snapshot.state));
    const grant = async (role: 'host' | 'guest', iceServers?: unknown) => { pending!.resolve({ channel, room: { ...room(role), iceServers } }); await tick(); };
    const refuse = async (code: number) => { pending!.reject(new SignallingClosedError(code)); await tick(); };
    return { session, channel, mesh, clock, opened, signals, history, grant, refuse };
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

    test('the code guest\'s mesh link closes the channel with 1000 and the session ends paired, the timeout gone', async () => {
        const { session, channel, mesh, clock, grant } = setup();
        channel.echo = true;
        void session.host();
        await grant('host');
        channel.emitPeerJoined();
        await tick();
        channel.emitPacket(await responseFrom('guest'));
        await tick();
        expect(session.getSnapshot().state).toBe('pairing');
        mesh.connect('guest');
        expect(channel.closedWith).toEqual([1000]);
        expect(session.getSnapshot().state).toBe('paired');
        clock.advance(60_000);
        expect(session.getSnapshot().state).toBe('paired');
    });

    test('a peer paired another way while the code waits neither closes the channel nor ends the code', async () => {
        const { session, channel, mesh, grant } = setup();
        channel.echo = true;
        void session.host();
        await grant('host');
        mesh.connect('qr-peer');
        expect(channel.closedWith).toEqual([]);
        expect(session.getSnapshot()).toMatchObject({ state: 'waiting', code: 'ABC234' });
    });

    test('a peer paired another way during pairing does not report paired', async () => {
        const { session, channel, mesh, grant } = setup();
        channel.echo = true;
        void session.host();
        await grant('host');
        channel.emitPeerJoined();
        await tick();
        channel.emitPacket(await responseFrom('guest'));
        await tick();
        mesh.connect('paste-peer');
        expect(channel.closedWith).toEqual([]);
        expect(session.getSnapshot().state).toBe('pairing');
    });

    test('a 1000 close while the host code waits ends the code with New Code', async () => {
        const { session, channel, grant } = setup();
        void session.host();
        await grant('host');
        channel.emitClosed(1000);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', role: 'host', reason: 'failed', canRenew: true });
    });

    test('the open timeout also closes the socket that is still opening', async () => {
        const { session, clock, signals } = setup();
        void session.host();
        expect(signals[0]?.aborted).toBe(false);
        clock.advance(10_000);
        expect(signals[0]?.aborted).toBe(true);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'unreachable' });
    });

    test('a host code that arrived keeps waiting past the 10 s open timeout', async () => {
        const { session, clock, grant } = setup();
        void session.host();
        await grant('host');
        clock.advance(10_001);
        expect(session.getSnapshot()).toMatchObject({ state: 'waiting', code: 'ABC234' });
    });

    test('a mesh error ends the attempt: one error, the channel closed with 4000, no timeout after it', async () => {
        const { session, channel, mesh, clock, grant, history } = setup();
        mesh.createRoomInvite = async () => { throw new Error('no invite'); };
        void session.host();
        await grant('host');
        channel.emitPeerJoined();
        await tick();
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'failed' });
        expect(channel.closedWith).toContain(4000);
        clock.advance(60_000);
        expect(history.filter((state) => state === 'error')).toHaveLength(1);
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
    test('every host error offers New Code, no guest error does', async () => {
        const host = setup();
        void host.session.host();
        host.clock.advance(10_000);
        expect(host.session.getSnapshot()).toMatchObject({ state: 'error', reason: 'unreachable', canRenew: true });
        const refused = setup();
        void refused.session.host();
        await refused.refuse(1006);
        expect(refused.session.getSnapshot()).toMatchObject({ state: 'error', canRenew: true });
        const meshError = setup();
        meshError.mesh.createRoomInvite = async () => { throw new Error('no invite'); };
        void meshError.session.host();
        await meshError.grant('host');
        meshError.channel.emitPeerJoined();
        await tick();
        expect(meshError.session.getSnapshot()).toMatchObject({ state: 'error', reason: 'failed', canRenew: true });
        const timedOut = setup();
        void timedOut.session.host();
        await timedOut.grant('host');
        timedOut.channel.emitPeerJoined();
        timedOut.clock.advance(30_000);
        expect(timedOut.session.getSnapshot()).toMatchObject({ state: 'error', reason: 'failed', canRenew: true });
        const guest = setup();
        void guest.session.join('ABC234');
        await guest.grant('guest');
        guest.clock.advance(30_000);
        expect(guest.session.getSnapshot()).toMatchObject({ state: 'error', role: 'guest', canRenew: false });
    });

    test('dispose during opening aborts the socket that is still opening', () => {
        const { session, signals } = setup();
        void session.host();
        expect(signals[0]?.aborted).toBe(false);
        session.dispose();
        expect(signals[0]?.aborted).toBe(true);
    });

    test('New Code during opening aborts the first socket', () => {
        const { session, signals } = setup();
        void session.host();
        void session.host();
        expect(signals[0]?.aborted).toBe(true);
        expect(signals[1]?.aborted).toBe(false);
    });

    test('a guest that gets 4410 after the invite reports paired once the inviter connects', async () => {
        const { session, channel, mesh, clock, grant } = setup();
        void session.join('ABC234');
        await grant('guest');
        channel.emitPacket(await invitePacket);
        await tick();
        expect(session.getSnapshot().state).toBe('pairing');
        channel.emitClosed(4410);
        expect(session.getSnapshot().state).toBe('pairing');
        clock.advance(5_000);
        mesh.connect('me');
        expect(session.getSnapshot().state).toBe('paired');
        clock.advance(60_000);
        expect(session.getSnapshot().state).toBe('paired');
    });

    test('a guest that gets 4410 after the invite reports paired at once when the inviter is connected already', async () => {
        const { session, channel, mesh, grant } = setup();
        void session.join('ABC234');
        await grant('guest');
        channel.emitPacket(await invitePacket);
        await tick();
        // The mesh lists the inviter as connected only in the snapshot, with no announcement before the 4410.
        mesh.members = [...mesh.members, { id: 'me', isSelf: false, status: 'connected' }];
        channel.emitClosed(4410);
        expect(session.getSnapshot().state).toBe('paired');
    });

    test('a guest that gets 4410 after the invite and never links fails at the 30 s pairing timeout', async () => {
        const { session, channel, clock, grant } = setup();
        void session.join('ABC234');
        await grant('guest');
        channel.emitPacket(await invitePacket);
        await tick();
        channel.emitClosed(4410);
        clock.advance(29_999);
        expect(session.getSnapshot().state).toBe('pairing');
        clock.advance(1);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', role: 'guest', reason: 'failed' });
    });

    test('a second peer-joined while pairing restarts the 30 s pairing timer', async () => {
        const { session, channel, clock, grant, history } = setup();
        void session.host();
        await grant('host');
        channel.emitPeerJoined();
        clock.advance(20_000);
        channel.emitPeerJoined();
        clock.advance(20_000);
        expect(session.getSnapshot().state).toBe('pairing');
        clock.advance(10_000);
        expect(session.getSnapshot()).toMatchObject({ state: 'error', reason: 'failed' });
        expect(history).toEqual(['opening', 'waiting', 'pairing', 'error']);
    });
});

test('both roles install room servers and clear them on a room without TURN', async () => {
    const { session, mesh, grant } = setup();
    const servers = [{ urls: ['stun:x'] }];
    session.host();
    await grant('host', servers);
    expect(mesh.servers).toEqual(servers);
    session.join('ABC234');
    await grant('guest');
    expect(mesh.servers).toEqual([]);
});

test('host reads the current name at opening and encodes it', () => {
    let name = 'old', target = '';
    const session = new RoomCodeSession({
        url: 'ws://test', mesh: new FakeMesh(), hostName: () => name,
        open: async (url) => { target = url; throw Error('test'); },
    });
    name = 'A&B ?\ud800X\udc00\ud83d\ude00';
    session.host();
    expect(target).toBe('ws://test/v1/host?name=A%26B%20%3F%EF%BF%BDX%EF%BF%BD%F0%9F%98%80');
    session.dispose();
});
