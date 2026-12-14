import type { PairingChannel } from './PairingChannel';

/** The part of LanMeshSession this module uses. */
export interface PairingMesh {
    createRoomInvite(): Promise<void>;
    importPayload(text: string): Promise<void>;
    getSnapshot(): { activeQrPayloadText: string; members: Array<{ isSelf: boolean; status: string }> };
    onSnapshotChange: {
        subscribe(listener: (snapshot: { members: Array<{ isSelf: boolean; status: string }> }) => void): void;
        unsubscribe(listener: (snapshot: { members: Array<{ isSelf: boolean; status: string }> }) => void): void;
    };
}

export interface PairingHooks {
    onError?: (error: Error) => void;
    onClosed?: (code: number) => void;
}

/**
 * Host side. A guest joining the room makes the mesh build an invite and the channel
 * carry it. The guest's answer goes into the mesh as if it had been pasted.
 */
export function hostPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): void {
    watchConnection(mesh, channel, hooks);
    channel.onPeerJoined(() => {
        run(hooks, async () => {
            await mesh.createRoomInvite();
            channel.send(mesh.getSnapshot().activeQrPayloadText);
        });
    });
    channel.onPacket((text) => run(hooks, () => mesh.importPayload(text)));
}

/** Guest side. The host's invite goes into the mesh and the join response goes back. */
export function joinPairing(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks = {}): void {
    watchConnection(mesh, channel, hooks);
    channel.onPacket((text) => {
        run(hooks, async () => {
            await mesh.importPayload(text);
            channel.send(mesh.getSnapshot().activeQrPayloadText);
        });
    });
}

/** Close the channel with 1000 once the mesh lists a peer as connected, and stop listening. */
function watchConnection(mesh: PairingMesh, channel: PairingChannel, hooks: PairingHooks): void {
    const onSnapshot = (snapshot: { members: Array<{ isSelf: boolean; status: string }> }) => {
        if (snapshot.members.some((member) => !member.isSelf && member.status === 'connected')) {
            mesh.onSnapshotChange.unsubscribe(onSnapshot);
            channel.close(1000);
        }
    };
    mesh.onSnapshotChange.subscribe(onSnapshot);
    channel.onClosed((code) => {
        mesh.onSnapshotChange.unsubscribe(onSnapshot);
        hooks.onClosed?.(code);
    });
}

function run(hooks: PairingHooks, work: () => Promise<void>): void {
    work().catch((error) => {
        console.warn('[pairing]', error);
        hooks.onError?.(error instanceof Error ? error : new Error(String(error)));
    });
}
