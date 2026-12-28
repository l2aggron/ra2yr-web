import { describe, expect, test } from 'bun:test';
import { HostRoomCode } from '@/gui/screen/mainMenu/lan/HostRoomCode';
import type { PairingChannel } from '@/network/signalling/PairingChannel';
import type { PairingMesh } from '@/network/signalling/RoomCodePairing';
import { RoomCodeSession } from '@/network/signalling/RoomCodeSession';
import { SignallingClosedError } from '@/network/signalling/WebSocketPairingChannel';

// SPEC-NET-SIG-30, -38, -39: when the host's room code opens and closes. Task online-lobby-ui (queue item 8.3e).

class FakeChannel implements PairingChannel {
    closedWith: number[] = [];
    private joined: Array<() => void> = [];
    send() {}
    onPacket() {}
    onPeerJoined(listener: () => void) { this.joined.push(listener); }
    onClosed() {}
    close(code = 1000) { this.closedWith.push(code); }
    emitPeerJoined() { this.joined.forEach((l) => l()); }
}

const mesh: PairingMesh = {
    setRoomIceServers() {},
    // Never resolves: the test stops at `pairing`, before an invite exists.
    createRoomInvite: () => new Promise(() => undefined),
    importPayload: async () => undefined,
    getSnapshot: () => ({ activeQrPayloadText: '', members: [] }),
    onSnapshotChange: { subscribe: () => undefined, unsubscribe: () => undefined },
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const hostRoom = { isHost: true, isRoomActive: true, canInvite: true };

function setup() {
    const opened: string[] = [];
    const pending: Array<{ resolve(value: any): void; reject(error: Error): void }> = [];
    const session = new RoomCodeSession({
        url: 'ws://sig',
        mesh,
        open: (target) => {
            opened.push(target);
            return new Promise((resolve, reject) => pending.push({ resolve, reject }));
        },
    });
    const code = new HostRoomCode(session);
    const grant = async (channel: FakeChannel, role: 'host' | 'guest') => {
        pending[pending.length - 1].resolve({ channel, room: { code: 'ABC234', role, expiresAt: 0 } });
        await tick();
    };
    return { session, code, opened, pending, grant };
}

describe('HostRoomCode', () => {
    test('F1: a host room with a free slot opens the code once', () => {
        const { session, code, opened } = setup();
        code.sync(hostRoom);
        code.sync(hostRoom);
        expect(opened).toEqual(['ws://sig/v1/host']);
        expect(session.getSnapshot().state).toBe('opening');
    });

    test('opening the Invite dialog closes the code, closing it opens a new one', async () => {
        const { session, code, opened, grant } = setup();
        const channel = new FakeChannel();
        code.sync(hostRoom);
        await grant(channel, 'host');
        expect(session.getSnapshot().state).toBe('waiting');
        code.setInviteDialogOpen(true, hostRoom);
        expect(channel.closedWith).toEqual([1000]);
        expect(session.getSnapshot().state).toBe('idle');
        code.sync(hostRoom);
        expect(opened).toHaveLength(1);
        code.setInviteDialogOpen(false, hostRoom);
        expect(opened).toHaveLength(2);
        expect(session.getSnapshot().state).toBe('opening');
    });

    test('a dialog that closes on a full room does not reopen the code', () => {
        const { code, opened } = setup();
        code.sync(hostRoom);
        code.setInviteDialogOpen(true, hostRoom);
        code.setInviteDialogOpen(false, { ...hostRoom, canInvite: false });
        expect(opened).toHaveLength(1);
    });

    test('the Invite dialog is blocked while a code guest is pairing', async () => {
        const { code, grant } = setup();
        const channel = new FakeChannel();
        code.sync(hostRoom);
        await grant(channel, 'host');
        expect(code.blocksInvite()).toBe(false);
        channel.emitPeerJoined();
        expect(code.blocksInvite()).toBe(true);
    });

    test('a guest error left in the session does not block the host code once close() ran (Create Room)', async () => {
        const { session, code, opened, pending } = setup();
        session.join('ZZZ234');
        pending[0].reject(new SignallingClosedError(4404));
        await tick();
        expect(session.getSnapshot()).toMatchObject({ state: 'error', role: 'guest' });
        code.sync(hostRoom);
        expect(opened).toHaveLength(1);
        code.close();
        code.sync(hostRoom);
        expect(opened).toEqual(['ws://sig/v1/join/ZZZ234', 'ws://sig/v1/host']);
    });
    test('a room with no free slot closes the waiting code; a freed slot opens a new one (F1)', async () => {
        const { session, code, opened, grant } = setup();
        const channel = new FakeChannel();
        code.sync(hostRoom);
        await grant(channel, 'host');
        expect(session.getSnapshot().state).toBe('waiting');
        code.sync({ ...hostRoom, canInvite: false });
        expect(channel.closedWith).toEqual([1000]);
        expect(session.getSnapshot().state).toBe('idle');
        code.sync({ ...hostRoom, canInvite: false });
        expect(opened).toHaveLength(1);
        code.sync(hostRoom);
        expect(opened).toEqual(['ws://sig/v1/host', 'ws://sig/v1/host']);
        expect(session.getSnapshot().state).toBe('opening');
    });

    test('a full room closes a code that is still opening or ended in a host error', async () => {
        const { session, code, opened, pending } = setup();
        code.sync(hostRoom);
        code.sync({ ...hostRoom, canInvite: false });
        expect(session.getSnapshot().state).toBe('idle');
        code.sync(hostRoom);
        pending[1].reject(new SignallingClosedError(4408));
        await tick();
        expect(session.getSnapshot()).toMatchObject({ state: 'error', role: 'host' });
        code.sync({ ...hostRoom, canInvite: false });
        expect(session.getSnapshot().state).toBe('idle');
        code.sync(hostRoom);
        expect(opened).toHaveLength(3);
    });

    test('a full room does not close a code whose guest is pairing', async () => {
        const { session, code, grant } = setup();
        const channel = new FakeChannel();
        code.sync(hostRoom);
        await grant(channel, 'host');
        channel.emitPeerJoined();
        code.sync({ ...hostRoom, canInvite: false });
        expect(session.getSnapshot().state).toBe('pairing');
        expect(channel.closedWith).toEqual([]);
    });
});
