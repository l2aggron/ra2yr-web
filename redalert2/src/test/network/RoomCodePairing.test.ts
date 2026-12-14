import { describe, expect, test } from 'bun:test';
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

class FakeMesh implements PairingMesh {
    text = '';
    imported: string[] = [];
    members: PairingMember[] = [{ id: 'me', isSelf: true, status: 'self' }];
    private listeners = new Set<(snapshot: any) => void>();
    failImport = false;
    onSnapshotChange = {
        subscribe: (l: (snapshot: any) => void) => { this.listeners.add(l); },
        unsubscribe: (l: (snapshot: any) => void) => { this.listeners.delete(l); },
    };
    constructor(private readonly outText: string) {}
    async createRoomInvite() { this.text = this.outText; }
    async importPayload(text: string) {
        if (this.failImport) throw new Error('bad payload');
        this.imported.push(text);
        if (text.includes('invite')) this.text = this.outText;
    }
    getSnapshot() { return { activeQrPayloadText: this.text, members: this.members }; }
    connect() {
        this.members = [{ id: 'me', isSelf: true, status: 'self' }, { id: 'peer', isSelf: false, status: 'connected' }];
        this.listeners.forEach((l) => l(this.getSnapshot()));
    }
    emit() { this.listeners.forEach((l) => l(this.getSnapshot())); }
    listenerCount() { return this.listeners.size; }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('RoomCodePairing', () => {
    test('AC-16: peer-joined makes the host send the mesh invite text', async () => {
        const mesh = new FakeMesh('ra2lan:json:{"kind":"invite"}');
        const channel = new FakeChannel();
        hostPairing(mesh, channel);
        expect(channel.sent).toEqual([]);
        channel.emitPeerJoined();
        await tick();
        expect(channel.sent).toEqual(['ra2lan:json:{"kind":"invite"}']);
    });

    test('the host imports the guest packet into the mesh', async () => {
        const mesh = new FakeMesh('x');
        const channel = new FakeChannel();
        hostPairing(mesh, channel);
        channel.emitPacket('ra2lan:json:{"kind":"join-response"}');
        await tick();
        expect(mesh.imported).toEqual(['ra2lan:json:{"kind":"join-response"}']);
    });

    test('AC-17: an invite from the channel makes the guest send the join-response text', async () => {
        const mesh = new FakeMesh('ra2lan:json:{"kind":"join-response"}');
        const channel = new FakeChannel();
        joinPairing(mesh, channel);
        channel.emitPacket('ra2lan:json:{"kind":"invite"}');
        await tick();
        expect(mesh.imported).toEqual(['ra2lan:json:{"kind":"invite"}']);
        expect(channel.sent).toEqual(['ra2lan:json:{"kind":"join-response"}']);
    });

    test('AC-18: when the peer is connected the channel closes with 1000 and the mesh listener is gone', async () => {
        const mesh = new FakeMesh('x');
        const channel = new FakeChannel();
        hostPairing(mesh, channel);
        expect(mesh.listenerCount()).toBe(1);
        expect(channel.closedWith).toEqual([]);
        mesh.connect();
        expect(channel.closedWith).toEqual([1000]);
        expect(mesh.listenerCount()).toBe(0);
        mesh.connect();
        expect(channel.closedWith).toEqual([1000]);
    });

    test('AC-18: the guest closes too, and a snapshot with a peer still connecting does not close', () => {
        const mesh = new FakeMesh('x');
        const channel = new FakeChannel();
        joinPairing(mesh, channel);
        mesh.members = [{ id: 'me', isSelf: true, status: 'self' }, { id: 'peer', isSelf: false, status: 'connecting' }];
        (mesh as any).listeners.forEach((l: any) => l(mesh.getSnapshot()));
        expect(channel.closedWith).toEqual([]);
        mesh.connect();
        expect(channel.closedWith).toEqual([1000]);
    });

    test('a mesh error is reported to onError and does not send', async () => {
        const mesh = new FakeMesh('x');
        mesh.failImport = true;
        const channel = new FakeChannel();
        const errors: string[] = [];
        joinPairing(mesh, channel, { onError: (error) => errors.push(error.message) });
        channel.emitPacket('ra2lan:json:{"kind":"invite"}');
        await tick();
        expect(errors).toEqual(['bad payload']);
        expect(channel.sent).toEqual([]);
        expect(channel.closedWith).toEqual([4000]);
        expect(mesh.listenerCount()).toBe(0);
    });

    test('a failed invite on the host closes the channel with 4000 and drops the mesh listener', async () => {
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

    test('AC-18: a member already connected before pairing does not close the channel, a new one does', () => {
        const mesh = new FakeMesh('x');
        mesh.members = [{ id: 'me', isSelf: true, status: 'self' }, { id: 'old', isSelf: false, status: 'connected' }];
        const channel = new FakeChannel();
        hostPairing(mesh, channel);
        mesh.emit();
        expect(channel.closedWith).toEqual([]);
        expect(mesh.listenerCount()).toBe(1);
        mesh.members = [...mesh.members, { id: 'new', isSelf: false, status: 'connected' }];
        mesh.emit();
        expect(channel.closedWith).toEqual([1000]);
        expect(mesh.listenerCount()).toBe(0);
    });

    test('when the channel closes before pairing the mesh listener is removed and onClosed hears the code', () => {
        const mesh = new FakeMesh('x');
        const channel = new FakeChannel();
        const codes: number[] = [];
        hostPairing(mesh, channel, { onClosed: (code) => codes.push(code) });
        channel.emitClosed(4408);
        expect(codes).toEqual([4408]);
        expect(mesh.listenerCount()).toBe(0);
    });
});
