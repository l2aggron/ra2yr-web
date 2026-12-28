// The room core: one signalling room behind a port. The Durable Object adapter and
// the Bun dev server both implement the port, so the rules are tested once under bun.
import type { IceServerEntry } from '../src/network/lan/IceServersConfig';
import {
    CLOSE, MAX_SIGNALS_PER_SOCKET, MAX_SOCKETS_PER_ROOM, ROOM_TTL_MS, parseClientFrame,
    type Role, type ServerMessage,
} from './protocol';

export interface RoomSocket {
    send(text: string): void;
    close(code: number, reason?: string): void;
}

/** Per-socket state that survives a Durable Object hibernation. */
export interface Attachment {
    role: Role;
    sent: number;
}

export interface RoomPort<S extends RoomSocket> {
    /** Live sockets of one role. May include a socket that is closing: the core filters by identity. */
    sockets(role: Role): S[];
    attachment(ws: S): Attachment | null;
    setAttachment(ws: S, attachment: Attachment): void;
    storage: {
        get<T>(key: string): Promise<T | undefined>;
        put(key: string, value: unknown): Promise<void>;
        deleteAll(): Promise<void>;
        deleteAlarm(): Promise<void>;
    };
    setAlarm(at: number): Promise<void>;
    now(): number;
    iceServers?(): Promise<IceServerEntry[] | undefined>;
}

interface StoredRoom {
    code: string;
    expiresAt: number;
}

const ROOM_KEY = 'room';

const reasons: Record<number, string> = {
    [CLOSE.EXPIRED]: 'room expired',
    [CLOSE.NO_ROOM]: 'no such room',
    [CLOSE.FULL]: 'room is full',
    [CLOSE.HOST_GONE]: 'host left',
    [CLOSE.UNSUPPORTED]: 'text frames only',
    [CLOSE.POLICY]: 'frame refused',
    [CLOSE.TOO_LARGE]: 'frame too large',
};

function closeWith(ws: RoomSocket, code: number): void {
    ws.close(code, reasons[code] ?? '');
}

function say(ws: RoomSocket, message: ServerMessage): void {
    ws.send(JSON.stringify(message));
}

export class SignallingRoom<S extends RoomSocket> {
    constructor(private readonly port: RoomPort<S>) {}

    /** True when no host holds this room: the adapters answer 409 before they upgrade otherwise. */
    async hostAvailable(): Promise<boolean> {
        return (await this.port.storage.get<StoredRoom>(ROOM_KEY)) === undefined;
    }

    /** `ws` is already registered with the runtime. A refused socket is closed here. */
    async accept(ws: S, role: Role, code: string): Promise<void> {
        const stored = await this.port.storage.get<StoredRoom>(ROOM_KEY);
        if (role === 'host') {
            await this.acceptHost(ws, code, stored);
        } else {
            await this.acceptGuest(ws, stored);
        }
    }

    private async acceptHost(ws: S, code: string, stored: StoredRoom | undefined): Promise<void> {
        if (stored) {
            closeWith(ws, CLOSE.FULL);
            return;
        }
        const expiresAt = this.port.now() + ROOM_TTL_MS;
        await this.port.storage.put(ROOM_KEY, { code, expiresAt } satisfies StoredRoom);
        await this.port.setAlarm(expiresAt);
        this.port.setAttachment(ws, { role: 'host', sent: 0 });
        await this.sendRoom(ws, 'host', { code, expiresAt });
    }

    private async sendRoom(ws: S, role: Role, room: StoredRoom): Promise<boolean> {
        const iceServers = await this.port.iceServers?.();
        const current = await this.port.storage.get<StoredRoom>(ROOM_KEY);
        if (!current || current.expiresAt !== room.expiresAt || !this.port.sockets(role).includes(ws)) return false;
        if (this.port.now() >= room.expiresAt) {
            closeWith(ws, CLOSE.EXPIRED);
            return false;
        }
        say(ws, { t: 'room', ...room, role, iceServers });
        return true;
    }

    private async acceptGuest(ws: S, stored: StoredRoom | undefined): Promise<void> {
        if (!stored || this.others('host', ws).length === 0) {
            closeWith(ws, CLOSE.NO_ROOM);
            return;
        }
        if (this.port.now() >= stored.expiresAt) {
            closeWith(ws, CLOSE.EXPIRED);
            return;
        }
        if (this.others('guest', ws).length + this.others('host', ws).length >= MAX_SOCKETS_PER_ROOM) {
            closeWith(ws, CLOSE.FULL);
            return;
        }
        this.port.setAttachment(ws, { role: 'guest', sent: 0 });
        if (!(await this.sendRoom(ws, 'guest', stored))) return;
        for (const host of this.others('host', ws)) {
            say(host, { t: 'peer-joined' });
        }
    }

    async onMessage(ws: S, raw: unknown): Promise<void> {
        const attachment = this.port.attachment(ws);
        if (!attachment) {
            closeWith(ws, CLOSE.POLICY);
            return;
        }
        if (!(await this.port.storage.get<StoredRoom>(ROOM_KEY))) {
            closeWith(ws, CLOSE.NO_ROOM);
            return;
        }
        if (attachment.sent >= MAX_SIGNALS_PER_SOCKET) {
            closeWith(ws, CLOSE.POLICY);
            return;
        }
        const checked = parseClientFrame(raw, attachment.role);
        if (!checked.ok) {
            closeWith(ws, checked.code);
            return;
        }
        this.port.setAttachment(ws, { ...attachment, sent: attachment.sent + 1 });
        const otherRole: Role = attachment.role === 'host' ? 'guest' : 'host';
        for (const peer of this.others(otherRole, ws)) {
            say(peer, { t: 'signal', data: checked.data });
        }
    }

    async onClose(ws: S): Promise<void> {
        const role = this.port.attachment(ws)?.role;
        if (role === 'host') {
            await this.port.storage.deleteAll();
            await this.port.storage.deleteAlarm();
            for (const guest of this.others('guest', ws)) {
                closeWith(guest, CLOSE.HOST_GONE);
            }
        } else if (role === 'guest' && (await this.port.storage.get<StoredRoom>(ROOM_KEY))) {
            for (const host of this.others('host', ws)) {
                say(host, { t: 'peer-left' });
            }
        }
    }

    async onAlarm(): Promise<void> {
        for (const role of ['host', 'guest'] as const) {
            for (const ws of this.port.sockets(role)) {
                closeWith(ws, CLOSE.EXPIRED);
            }
        }
        await this.port.storage.deleteAll();
    }

    private others(role: Role, except: S): S[] {
        return this.port.sockets(role).filter((ws) => ws !== except);
    }
}
