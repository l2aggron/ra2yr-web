/** A line to the other player that carries one pairing text each way. */
export interface PairingChannel {
    send(text: string): void;
    onPacket(listener: (text: string) => void): void;
    /** Host side: a guest arrived in the room. */
    onPeerJoined(listener: () => void): void;
    onClosed(listener: (code: number) => void): void;
    close(code?: number): void;
}
