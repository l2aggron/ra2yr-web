import { describe, expect, test } from 'bun:test';
import { encodeLanQrPacket } from '@/network/lan/LanQrPayload';
import type { PairingChannel } from '@/network/signalling/PairingChannel';
import { hostPairing, joinPairing, type PairingMember, type PairingMesh } from '@/network/signalling/RoomCodePairing';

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

/** Real LAN packets: the pairing reads the peer id out of them. */
const invite = (inviteId = 'inv-1', inviterId = 'host') => encodeLanQrPacket({
    version: 1, kind: 'invite', roomId: 'R1', inviteId, inviter: { id: inviterId, name: inviterId }, description: { type: 'offer', sdp: '' },
});
const response = (joinerId = 'guest', inviteId = 'inv-1') => encodeLanQrPacket({
    version: 1, kind: 'join-response', roomId: 'R1', inviteId, inviterPeerId: 'me', joiner: { id: joinerId, name: joinerId }, description: { type: 'answer', sdp: '' },
});

class FakeMesh implements PairingMesh {
    setRoomIceServers() {}
    text = '';
    imported: string[] = [];
    members: PairingMember[] = [{ id: 'me', isSelf: true, status: 'self' }];
    private listeners = new Set<(snapshot: any) => void>();
    failImport = false;
    onSnapshotChange = {
        subscribe: (l: (snapshot: any) => void) => { this.listeners.add(l); },
        unsubscribe: (l: (snapshot: any) => void) => { this.listeners.delete(l); },
    };
    /** `outText`: what the mesh shows after createRoomInvite (host) or after an imported invite (guest). */
    constructor(private readonly outText: string) {}
    async createRoomInvite() { this.text = this.outText; }
    async importPayload(text: string) {
        if (this.failImport) throw new Error('bad payload');
        this.imported.push(text);
        if (text.includes('"kind":"invite"')) this.text = this.outText;
    }
    getSnapshot() { return { activeQrPayloadText: this.text, members: this.members }; }
    /** Put `id` in the member list with `status` and announce the snapshot. */
    set(id: string, status = 'connected') {
        this.members = [...this.members.filter((m) => m.id !== id), { id, isSelf: false, status }];
        this.listeners.forEach((l) => l(this.getSnapshot()));
    }
    listenerCount() { return this.listeners.size; }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A host channel that sent its invite and imported the guest's response from `joinerId`. */
async function pairedHost(joinerId = 'guest') {
    const mesh = new FakeMesh(await invite());
    const channel = new FakeChannel();
    const errors: string[] = [];
    hostPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
    channel.emitPeerJoined();
    await tick();
    channel.emitPacket(await response(joinerId));
    await tick();
    return { mesh, channel, errors };
}

describe('RoomCodePairing', () => {
    test('AC-16: peer-joined makes the host send the mesh invite text', async () => {
        const text = await invite();
        const mesh = new FakeMesh(text);
        const channel = new FakeChannel();
        hostPairing(mesh, channel);
        expect(channel.sent).toEqual([]);
        channel.emitPeerJoined();
        await tick();
        expect(channel.sent).toEqual([text]);
    });

    test('a guest who comes back while the first invite is still being built gets only the new one', async () => {
        const [stale, fresh] = [await invite('inv-1'), await invite('inv-2')];
        const mesh = new FakeMesh(stale);
        const steps: Array<(text: string | Error) => void> = [];
        mesh.createRoomInvite = () => new Promise((resolve, reject) => steps.push((out) => {
            if (out instanceof Error) return reject(out);
            mesh.text = out;
            resolve();
        }));
        const channel = new FakeChannel();
        const errors: string[] = [];
        hostPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
        channel.emitPeerJoined();
        channel.emitPeerJoined();
        steps[0](stale);
        await tick();
        expect(channel.sent).toEqual([]);
        steps[1](fresh);
        await tick();
        expect(channel.sent).toEqual([fresh]);
        channel.emitPeerJoined();
        channel.emitPeerJoined();
        steps[2](new Error('closed connection'));
        await tick();
        expect(errors).toEqual([]);
        expect(channel.closedWith).toEqual([]);
    });

    test.each(['fails', 'finishes'])('an answer step that %s after its guest left does not touch the next guest', async (end) => {
        const mesh = new FakeMesh(await invite());
        let finish!: () => void;
        mesh.importPayload = () => new Promise((resolve, reject) => {
            finish = () => (end === 'fails' ? reject(new Error('closed connection')) : resolve());
        });
        const channel = new FakeChannel();
        const errors: string[] = [];
        hostPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
        channel.emitPeerJoined();
        await tick();
        channel.emitPacket(await response('first'));
        await tick();
        channel.emitPeerJoined();
        finish();
        await tick();
        expect(errors).toEqual([]);
        expect(channel.closedWith).toEqual([]);
        expect(mesh.listenerCount()).toBe(0);
    });

    test('the host imports the guest response to its invite into the mesh', async () => {
        const { mesh, errors } = await pairedHost();
        expect(mesh.imported).toEqual([await response()]);
        expect(errors).toEqual([]);
    });

    test('the host refuses a response to an invite it did not send over this channel', async () => {
        const mesh = new FakeMesh(await invite('inv-1'));
        const channel = new FakeChannel();
        const errors: string[] = [];
        hostPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
        channel.emitPeerJoined();
        await tick();
        channel.emitPacket(await response('guest', 'inv-qr'));
        await tick();
        expect(mesh.imported).toEqual([]);
        expect(errors).toHaveLength(1);
        expect(channel.closedWith).toEqual([4000]);
    });

    test('AC-17: an invite from the channel makes the guest send the join-response text', async () => {
        const out = await response();
        const mesh = new FakeMesh(out);
        const channel = new FakeChannel();
        joinPairing(mesh, channel);
        channel.emitPacket(await invite());
        await tick();
        expect(mesh.imported).toEqual([await invite()]);
        expect(channel.sent).toEqual([out]);
    });

    test('host: the channel closes with 1000 when the joiner of its invite connects, and the mesh listener goes', async () => {
        const { mesh, channel } = await pairedHost('guest');
        mesh.set('guest', 'connecting');
        expect(channel.closedWith).toEqual([]);
        mesh.set('guest');
        expect(channel.closedWith).toEqual([1000]);
        expect(mesh.listenerCount()).toBe(0);
        mesh.set('guest');
        expect(channel.closedWith).toEqual([1000]);
    });

    test('host: a peer paired some other way (QR, paste) does not close the code channel, before or during pairing', async () => {
        const mesh = new FakeMesh(await invite());
        const channel = new FakeChannel();
        hostPairing(mesh, channel);
        // `waiting`: no guest on the channel yet.
        mesh.set('qr-peer');
        expect(channel.closedWith).toEqual([]);
        // `pairing`: the code guest answered, then an unrelated peer connects first.
        channel.emitPeerJoined();
        await tick();
        channel.emitPacket(await response('guest'));
        await tick();
        mesh.set('paste-peer');
        expect(channel.closedWith).toEqual([]);
        mesh.set('guest');
        expect(channel.closedWith).toEqual([1000]);
    });

    test('guest: only the inviter of the received invite closes the channel', async () => {
        const mesh = new FakeMesh(await response());
        const channel = new FakeChannel();
        joinPairing(mesh, channel);
        mesh.set('qr-peer');
        expect(channel.closedWith).toEqual([]);
        channel.emitPacket(await invite('inv-1', 'host'));
        await tick();
        mesh.set('other-member');
        expect(channel.closedWith).toEqual([]);
        mesh.set('host', 'connecting');
        expect(channel.closedWith).toEqual([]);
        mesh.set('host');
        expect(channel.closedWith).toEqual([1000]);
        expect(mesh.listenerCount()).toBe(0);
    });

    test('a mesh error is reported to onError and does not send', async () => {
        const mesh = new FakeMesh('x');
        mesh.failImport = true;
        const channel = new FakeChannel();
        const errors: string[] = [];
        joinPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
        channel.emitPacket(await invite());
        await tick();
        expect(errors).toEqual(['bad payload']);
        expect(channel.sent).toEqual([]);
        expect(channel.closedWith).toEqual([4000]);
        expect(mesh.listenerCount()).toBe(0);
    });

    test('a failed invite on the host closes the channel with 4000 and leaves no mesh listener', async () => {
        const mesh = new FakeMesh('x');
        mesh.createRoomInvite = async () => { throw new Error('no invite'); };
        const channel = new FakeChannel();
        const errors: string[] = [];
        hostPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
        channel.emitPeerJoined();
        await tick();
        expect(errors).toEqual(['no invite']);
        expect(channel.closedWith).toEqual([4000]);
        expect(mesh.listenerCount()).toBe(0);
    });

    test('when the channel closes the mesh listener is removed and onClosed hears the code', async () => {
        const { mesh, channel } = await pairedHost();
        const codes: number[] = [];
        const before = new FakeChannel();
        hostPairing(mesh, before, { onClosed: (code) => codes.push(code) });
        before.emitClosed(4408);
        expect(codes).toEqual([4408]);
        channel.emitClosed(4410);
        expect(mesh.listenerCount()).toBe(0);
    });
    test('the host refuses an answer whose joiner is already a mesh member, before importing it', async () => {
        const mesh = new FakeMesh(await invite());
        mesh.set('guest');
        const channel = new FakeChannel();
        const errors: string[] = [];
        hostPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
        channel.emitPeerJoined();
        await tick();
        channel.emitPacket(await response('guest'));
        await tick();
        expect(mesh.imported).toEqual([]);
        expect(errors).toHaveLength(1);
        expect(channel.closedWith).toEqual([4000]);
        expect(mesh.listenerCount()).toBe(0);
    });

    test('a new peer-joined on the host forgets the joiner of the last invite: the next guest ends the pairing', async () => {
        const { mesh, channel } = await pairedHost('guest-a');
        channel.emitPeerJoined();
        await tick();
        channel.emitPacket(await response('guest-b'));
        await tick();
        mesh.set('guest-b');
        expect(channel.closedWith).toEqual([1000]);
    });
});
