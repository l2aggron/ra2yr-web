import { decodeLanQrPacket } from '@/network/lan/LanQrPayload';
import type { IceServerEntry } from '@/network/lan/IceServersConfig';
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
    setRoomIceServers(servers: IceServerEntry[]): void;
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
    /** `watching`: the channel is gone but the peer paired over it is known, so `onLinked` may still follow. */
    onClosed?: (code: number, watching: boolean) => void;
    /** The peer paired over the channel connected after the channel had closed (SPEC-NET-SIG-42). */
    onLinked?: () => void;
}

/** What the caller holds of a running pairing: `stop` drops its mesh listener. */
export interface PairingHandle {
    stop(): void;
}

/** Close code for a pairing step that failed. Browsers accept only 1000 and 3000-4999 from script. */
const PAIRING_FAILED = 4000;
/** The server closes the guest with this code when the host socket closes (SPEC-NET-SIG-11). */
const HOST_GONE = 4410;

/**
 * Host side. A guest joining the room makes the mesh build an invite and the channel
 * carry it. The guest's answer goes into the mesh as if it had been pasted. Only an
 * answer to the invite this channel sent is taken, and only its joiner ends the pairing.
 */
export function hostPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): PairingHandle {
    const watch = watchConnection(mesh, channel, hooks);
    let sentInviteId: string | undefined;
    /** Counts the guests: a step started for an earlier guest neither sends its invite nor reports its error. */
    let guest = 0;
    channel.onPeerJoined(() => {
        // A new guest in the room: the joiner of the last invite (a guest who left) no longer ends the pairing.
        // ceiling: an invite already on the wire when the guest changes reaches the new guest, whose answer to it
        // fails the pairing (about one round trip). Upgrade: the server tags each signal with its guest.
        // ceiling: `stop()` only removes the mesh listener; a dispose during `createRoomInvite` below still
        // leaves a pending invite in the mesh. Upgrade: a `stopped` flag checked after the await, before `send`.
        watch.reset();
        sentInviteId = undefined;
        const mine = ++guest;
        run(hooks, channel, watch.stop, async () => {
            await mesh.createRoomInvite();
            if (mine !== guest) {
                return;
            }
            const text = mesh.getSnapshot().activeQrPayloadText;
            const packet = await decodeLanQrPacket(text);
            if (mine !== guest) {
                return;
            }
            if (packet.kind !== 'invite') {
                throw new Error('The mesh built no invite for the room-code guest.');
            }
            sentInviteId = packet.inviteId;
            channel.send(text);
        }, () => mine === guest);
    });
    channel.onPacket((text) => {
        const mine = guest;
        run(hooks, channel, watch.stop, async () => {
            const packet = await decodeLanQrPacket(text);
            if (packet.kind !== 'join-response' || !sentInviteId || packet.inviteId !== sentInviteId) {
                throw new Error('The room-code guest did not answer the invite this room sent.');
            }
            if (mesh.getSnapshot().members.some((member) => member.id === packet.joiner.id)) {
                throw new Error(`The room-code guest ${packet.joiner.id} is a mesh member already.`);
            }
            await mesh.importPayload(text);
            if (mine === guest) {
                watch.arm(packet.joiner.id);
            }
        }, () => mine === guest);
    });
    return { stop: watch.stop };
}

/** Guest side. The host's invite goes into the mesh and the join response goes back. Only the inviter ends the pairing. */
export function joinPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): PairingHandle {
    const watch = watchConnection(mesh, channel, hooks, true);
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
    return { stop: watch.stop };
}

/**
 * Close the channel with 1000 once the mesh lists as connected the peer named by `arm`: the
 * peer paired over this channel (SPEC-NET-SIG-18). A peer that pairs any other way (the QR
 * dialog, a paste, a mesh link to another member) does not count. `arm` runs once the peer
 * id is known: on the host after the guest's answer to this channel's invite, on the guest
 * after the host's invite.
 *
 * Guest side (`outlivesHostGone`): a 4410 (the host left the room) that arrives once the peer
 * is known does not stop the watch: the host closes its socket as soon as its own side links, which can be before the
 * guest's side does. The watch then reports the link through `onLinked` (SPEC-NET-SIG-42).
 */
function watchConnection(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks, outlivesHostGone = false): { stop(): void; arm(peerId: string): void; reset(): void } {
    let peerId: string | undefined;
    let closed = false;
    const onSnapshot: PairingSnapshotListener = (snapshot) => {
        if (snapshot.members.some((member) => member.id === peerId && !member.isSelf && member.status === 'connected')) {
            stop();
            if (closed) {
                hooks.onLinked?.();
            }
            else {
                channel.close(1000);
            }
        }
    };
    const stop = () => mesh.onSnapshotChange.unsubscribe(onSnapshot);
    channel.onClosed((code) => {
        closed = true;
        const watching = outlivesHostGone && code === HOST_GONE && peerId !== undefined;
        if (!watching) {
            stop();
        }
        hooks.onClosed?.(code, watching);
        if (watching) {
            onSnapshot(mesh.getSnapshot());
        }
    });
    return {
        stop,
        reset: () => {
            stop();
            peerId = undefined;
        },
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

/**
 * Run one mesh step. A failure is reported, then the channel closes with 4000 and the mesh listener goes.
 * A step that is no longer `current` (its guest left) only logs its failure.
 */
function run(hooks: PairingHooks, channel: PairingChannel, stop: () => void, work: () => Promise<void>, current: () => boolean = () => true): void {
    work().catch((error) => {
        console.warn('[pairing]', error);
        if (!current()) {
            return;
        }
        hooks.onError?.(error instanceof Error ? error : new Error(String(error)));
        stop();
        channel.close(PAIRING_FAILED);
    });
}
