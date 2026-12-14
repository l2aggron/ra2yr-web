import type { RoomCodeSession } from '@/network/signalling/RoomCodeSession';

/** The part of the LAN room snapshot that decides whether the host's code may open. */
export interface HostRoomState {
    isHost: boolean;
    isRoomActive: boolean;
    canInvite: boolean;
}

/**
 * When the LAN screen's room code opens and closes on the host side. The mesh holds one
 * pending invite, so the room code and the QR Invite dialog never run at the same time
 * (SPEC-NET-SIG-38): the dialog closes the code, and the code opens again when the dialog closes.
 */
export class HostRoomCode {
    /** The code opens once per room by itself; a later `New Code` is the host's click (SPEC-NET-SIG-30). */
    private requested = false;
    private inviteDialogOpen = false;

    constructor(private readonly session: RoomCodeSession) {}

    /**
     * F1: open the code when the host room has a free slot, with no extra click. A room with no
     * free slot closes a code that is opening, waiting or in a host error, so no guest pairs into
     * a full room by code; the code opens again when a slot frees (SPEC-NET-SIG-41). A code whose
     * guest is pairing stays: that guest is the one taking the slot.
     */
    sync(room: HostRoomState): void {
        if (room.isHost && room.isRoomActive && !room.canInvite && this.requested && this.closesWhenFull()) {
            this.close();
            return;
        }
        if (this.requested || this.inviteDialogOpen || !room.isHost || !room.isRoomActive || !room.canInvite) {
            return;
        }
        if (this.session.getSnapshot().state === 'idle') {
            this.requested = true;
            this.session.host();
        }
    }

    /** End the code (close 1000, the server drops the room); the next host room opens a new one. */
    close(): void {
        this.session.dispose();
        this.requested = false;
    }

    /** The Invite dialog opened or closed. Open: the code closes. Closed: the code opens again by `sync`. */
    setInviteDialogOpen(open: boolean, room: HostRoomState): void {
        if (open === this.inviteDialogOpen) {
            return;
        }
        this.inviteDialogOpen = open;
        if (open) {
            this.close();
        }
        else {
            this.sync(room);
        }
    }

    private closesWhenFull(): boolean {
        const { state, role } = this.session.getSnapshot();
        return role === 'host' && (state === 'opening' || state === 'waiting' || state === 'error');
    }

    /** A guest is pairing over the code: the Invite dialog would replace the invite it is answering. */
    blocksInvite(): boolean {
        return this.session.getSnapshot().state === 'pairing';
    }
}
