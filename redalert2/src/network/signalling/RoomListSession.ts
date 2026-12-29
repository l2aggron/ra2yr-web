import { EventDispatcher } from '@/util/event';
import { CLOSE, type ListedRoom } from '../../../signalling/protocol';
import { CODE_PATTERN } from '../../../signalling/roomCode';
import { OPEN_TIMEOUT_MS, realClock, type RoomCodeClock } from './RoomCodeSession';

export interface RoomListSnapshot {
    state: 'off' | 'idle' | 'connecting' | 'open' | 'unavailable';
    rooms: ListedRoom[];
}

interface Options {
    url?: string;
    socket?: new (url: string) => WebSocket;
    clock?: RoomCodeClock;
}

function decode(data: unknown): ListedRoom[] | undefined {
    if (typeof data !== 'string') return;
    let frame;
    try {
        frame = JSON.parse(data);
    } catch (error) {
        console.warn('[RoomListSession] the server sent text that is not JSON', error);
        return;
    }
    if (frame?.t !== 'rooms' || !Array.isArray(frame.rooms)) return;
    const rooms: ListedRoom[] = [];
    for (const entry of frame.rooms) {
        if (typeof entry?.code !== 'string' || !CODE_PATTERN.test(entry.code)
            || typeof entry.name !== 'string' || !Number.isFinite(entry.expiresAt)) continue;
        rooms.push({ code: entry.code, name: [...entry.name].slice(0, 24).join(''), expiresAt: entry.expiresAt });
        if (rooms.length === 20) break;
    }
    return rooms;
}

export class RoomListSession {
    readonly onChange = new EventDispatcher<this, RoomListSnapshot>();
    private snapshot: RoomListSnapshot;
    private socket?: WebSocket;
    private receivedList = false;
    private timer?: unknown;
    private readonly clock: RoomCodeClock;

    constructor(private readonly options: Options) {
        this.clock = options.clock ?? realClock;
        this.snapshot = { state: options.url ? 'idle' : 'off', rooms: [] };
    }

    getSnapshot(): RoomListSnapshot {
        return this.snapshot;
    }

    start(): void {
        if (!this.options.url || this.socket || this.timer !== undefined) return;
        this.receivedList = false;
        this.connect(this.options.url);
    }

    private connect(url: string): void {
        const Socket = this.options.socket ?? WebSocket;
        let socket: WebSocket;
        try {
            socket = new Socket(url + '/v1/rooms');
        } catch (error) {
            console.warn('[RoomListSession] cannot open the room list', error);
            this.failed(url);
            return;
        }
        this.socket = socket;
        socket.onmessage = ({ data }) => {
            if (socket !== this.socket) return;
            const rooms = decode(data);
            if (!rooms) return;
            this.clearTimer();
            this.receivedList = true;
            this.set('open', rooms);
        };
        socket.onclose = ({ code }) => {
            if (socket !== this.socket) return;
            this.socket = undefined;
            this.clearTimer();
            if (code === CLOSE.FULL) return this.set('unavailable');
            this.failed(url);
        };
        this.timer = this.clock.setTimeout(() => {
            if (socket !== this.socket) return;
            this.socket = undefined;
            this.timer = undefined;
            socket.close(1000);
            this.failed(url);
        }, OPEN_TIMEOUT_MS);
        this.set('connecting');
    }

    private failed(url: string): void {
        if (!this.receivedList) return this.set('unavailable');
        this.timer = this.clock.setTimeout(() => {
            this.timer = undefined;
            this.connect(url);
        }, 5000);
        this.set('connecting');
    }

    stop(): void {
        this.end(this.options.url ? 'idle' : 'off');
    }

    private end(state: RoomListSnapshot['state']): void {
        this.clearTimer();
        const socket = this.socket;
        this.socket = undefined;
        socket?.close(1000);
        this.set(state);
    }

    private clearTimer(): void {
        if (this.timer !== undefined) this.clock.clearTimeout(this.timer);
        this.timer = undefined;
    }

    private set(state: RoomListSnapshot['state'], rooms: ListedRoom[] = []): void {
        this.snapshot = { state, rooms };
        this.onChange.dispatch(this, this.snapshot);
    }
}
