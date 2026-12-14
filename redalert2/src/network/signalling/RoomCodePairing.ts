import { decodeLanQrPacket } from '@/network/lan/LanQrPayload';
import type { PairingChannel } from './PairingChannel';

/** A mesh member as the pairing flow reads it. */
export interface PairingMember {
    id: string;
    isSelf: boolean;
    status: string;
}

type PairingSnapshotListener = (snapshot: { members: PairingMember[] }) => void;

/** The part of LanMeshSession this module uses. */
export interface PairingMesh {
    createRoomInvite(): Promise<void>;
    importPayload(text: string): Promise<void>;
    getSnapshot(): { activeQrPayloadText: string; members: PairingMember[] };
    onSnapshotChange: {
        subscribe(listener: PairingSnapshotListener): void;
        unsubscribe(listener: PairingSnapshotListener): void;
    };
}

export interface PairingHooks {
    onError?: (error: Error) => void;
    onClosed?: (code: number) => void;
}

/** Close code for a pairing step that failed. Browsers accept only 1000 and 3000-4999 from script. */
const PAIRING_FAILED = 4000;

/**
 * Host side. A guest joining the room makes the mesh build an invite and the channel
 * carry it. The guest's answer goes into the mesh as if it had been pasted. Only an
 * answer to the invite this channel sent is taken, and only its joiner ends the pairing.
 */
export function hostPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): void {
    const watch = watchConnection(mesh, channel, hooks);
    let sentInviteId: string | undefined;
    channel.onPeerJoined(() => {
        run(hooks, channel, watch.stop, async () => {
            await mesh.createRoomInvite();
            const text = mesh.getSnapshot().activeQrPayloadText;
            const packet = await decodeLanQrPacket(text);
            if (packet.kind !== 'invite') {
                throw new Error('The mesh built no invite for the room-code guest.');
            }
            sentInviteId = packet.inviteId;
            channel.send(text);
        });
    });
    channel.onPacket((text) => run(hooks, channel, watch.stop, async () => {
        const packet = await decodeLanQrPacket(text);
        if (packet.kind !== 'join-response' || !sentInviteId || packet.inviteId !== sentInviteId) {
            throw new Error('The room-code guest did not answer the invite this room sent.');
        }
        await mesh.importPayload(text);
        watch.arm(packet.joiner.id);
    }));
}

/** Guest side. The host's invite goes into the mesh and the join response goes back. Only the inviter ends the pairing. */
export function joinPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): void {
    const watch = watchConnection(mesh, channel, hooks);
    channel.onPacket((text) => {
        run(hooks, channel, watch.stop, async () => {
            const packet = await decodeLanQrPacket(text);
            if (packet.kind !== 'invite') {
                throw new Error('The room-code host sent no invite.');
            }
            await mesh.importPayload(text);
            watch.arm(packet.inviter.id);
            channel.send(mesh.getSnapshot().activeQrPayloadText);
        });
    });
}

/**
 * Close the channel with 1000 once the mesh lists as connected the peer named by `arm`: the
 * peer paired over this channel (SPEC-NET-SIG-18). A peer that pairs any other way (the QR
 * dialog, a paste, a mesh link to another member) does not count. `arm` runs once the peer
 * id is known: on the host after the guest's answer to this channel's invite, on the guest
 * after the host's invite.
 */
function watchConnection(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks): { stop(): void; arm(peerId: string): void } {
    let peerId: string | undefined;
    let closed = false;
    const onSnapshot: PairingSnapshotListener = (snapshot) => {
        if (snapshot.members.some((member) => member.id === peerId && !member.isSelf && member.status === 'connected')) {
            stop();
            channel.close(1000);
        }
    };
    const stop = () => mesh.onSnapshotChange.unsubscribe(onSnapshot);
    channel.onClosed((code) => {
        closed = true;
        stop();
        hooks.onClosed?.(code);
    });
    return {
        stop,
        arm: (id) => {
            if (closed || peerId !== undefined) {
                return;
            }
            peerId = id;
            mesh.onSnapshotChange.subscribe(onSnapshot);
            onSnapshot(mesh.getSnapshot());
        },
    };
}

/** Run one mesh step. A failure is reported, then the channel closes with 4000 and the mesh listener goes. */
function run(hooks: PairingHooks, channel: PairingChannel, stop: () => void, work: () => Promise<void>): void {
    work().catch((error) => {
        console.warn('[pairing]', error);
        hooks.onError?.(error instanceof Error ? error : new Error(String(error)));
        stop();
        channel.close(PAIRING_FAILED);
    });
}
