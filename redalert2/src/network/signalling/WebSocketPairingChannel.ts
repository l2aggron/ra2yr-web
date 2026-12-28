import { parseIceServers } from '../../../signalling/protocol';
import type { IceServerEntry } from '@/network/lan/IceServersConfig';
import type { PairingChannel } from './PairingChannel';

export interface RoomInfo {
    code: string;
    role: 'host' | 'guest';
    expiresAt: number;
    iceServers?: IceServerEntry[];
}

/** The server (or the network) closed the socket; `code` is the WebSocket close code, 1006 when it never opened. */
export class SignallingClosedError extends Error {
    constructor(readonly code: number) {
        super(`The signalling room closed with code ${code}.`);
        this.name = 'SignallingClosedError';
    }
}

type SocketCtor = new (url: string) => WebSocket;

/** A PairingChannel over the signalling server's WebSocket (see kflow/specs/netplay-signalling.md). */
export class WebSocketPairingChannel implements PairingChannel {
    private readonly packetListeners: Array<(text: string) => void> = [];
    private readonly joinedListeners: Array<() => void> = [];
    private readonly closedListeners: Array<(code: number) => void> = [];
    private readonly backlog: string[] = [];
    private ready?: { resolve(info: RoomInfo): void; reject(error: Error): void };

    private constructor(private readonly socket: WebSocket) {
        socket.onmessage = (event) => this.handle(event.data);
        socket.onclose = (event) => {
            this.ready?.reject(new SignallingClosedError(event.code));
            this.ready = undefined;
            this.closedListeners.forEach((listener) => listener(event.code));
        };
    }

    /**
     * Open the socket and wait for the server's `room` message. Rejects when the server closes first.
     * An abort of `signal` before the room arrives closes the socket with 1000.
     */
    static open(url: string, Socket: SocketCtor = WebSocket, signal?: AbortSignal): Promise<{ channel: WebSocketPairingChannel; room: RoomInfo }> {
        return new Promise((resolve, reject) => {
            const channel = new WebSocketPairingChannel(new Socket(url));
            channel.ready = { resolve: (room) => resolve({ channel, room }), reject };
            signal?.addEventListener('abort', () => {
                if (channel.ready) {
                    channel.close(1000);
                }
            }, { once: true });
        });
    }

    send(text: string): void {
        this.socket.send(JSON.stringify({ t: 'signal', data: text }));
    }

    onPacket(listener: (text: string) => void): void {
        this.packetListeners.push(listener);
        for (const text of this.backlog.splice(0)) {
            listener(text);
        }
    }

    onPeerJoined(listener: () => void): void {
        this.joinedListeners.push(listener);
    }

    onClosed(listener: (code: number) => void): void {
        this.closedListeners.push(listener);
    }

    close(code = 1000): void {
        this.socket.close(code);
    }

    private handle(raw: unknown): void {
        let message: any;
        try {
            message = JSON.parse(String(raw));
        } catch {
            console.warn('[pairing] the server sent text that is not JSON');
            return;
        }
        switch (message?.t) {
            case 'room':
                this.ready?.resolve({
                    code: message.code, role: message.role, expiresAt: message.expiresAt,
                    iceServers: message.iceServers === undefined ? undefined : parseIceServers(message.iceServers),
                });
                this.ready = undefined;
                break;
            case 'peer-joined':
                this.joinedListeners.forEach((listener) => listener());
                break;
            case 'signal':
                if (typeof message.data !== 'string') {
                    return;
                }
                if (this.packetListeners.length === 0) {
                    this.backlog.push(message.data);
                }
                this.packetListeners.forEach((listener) => listener(message.data));
                break;
            default:
                // peer-left and unknown types: nothing to do in the pairing flow.
                break;
        }
    }
}
