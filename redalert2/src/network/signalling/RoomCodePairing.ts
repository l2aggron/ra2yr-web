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
 * carry it. The guest's answer goes into the mesh as if it had been pasted.
 */
export function hostPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): void {
    const stop = watchConnection(mesh, channel, hooks);
    channel.onPeerJoined(() => {
        run(hooks, channel, stop, async () => {
            await mesh.createRoomInvite();
            channel.send(mesh.getSnapshot().activeQrPayloadText);
        });
    });
    channel.onPacket((text) => run(hooks, channel, stop, () => mesh.importPayload(text)));
}

/** Guest side. The host's invite goes into the mesh and the join response goes back. */
export function joinPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): void {
    const stop = watchConnection(mesh, channel, hooks);
    channel.onPacket((text) => {
        run(hooks, channel, stop, async () => {
            await mesh.importPayload(text);
            channel.send(mesh.getSnapshot().activeQrPayloadText);
        });
    });
}

/**
 * Close the channel with 1000 once the mesh lists as connected a peer that was not connected
 * when pairing started: that is the peer paired over this channel. Returns the unsubscribe.
 */
function watchConnection(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks): () => void {
    const before = new Set(connectedPeers(mesh.getSnapshot().members));
    const onSnapshot: PairingSnapshotListener = (snapshot) => {
        if (connectedPeers(snapshot.members).some((id) => !before.has(id))) {
            mesh.onSnapshotChange.unsubscribe(onSnapshot);
            channel.close(1000);
        }
    };
    mesh.onSnapshotChange.subscribe(onSnapshot);
    channel.onClosed((code) => {
        mesh.onSnapshotChange.unsubscribe(onSnapshot);
        hooks.onClosed?.(code);
    });
    return () => mesh.onSnapshotChange.unsubscribe(onSnapshot);
}

function connectedPeers(members: PairingMember[]): string[] {
    return members.filter((member) => !member.isSelf && member.status === 'connected').map((member) => member.id);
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
