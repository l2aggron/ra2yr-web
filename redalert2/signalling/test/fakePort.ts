import type { Role } from '../protocol';
import type { Attachment, RoomPort, RoomSocket } from '../room';

export class FakeSocket implements RoomSocket {
    readonly sent: any[] = [];
    closed?: { code: number; reason?: string };
    attachment: Attachment | null = null;
    constructor(readonly label: string) {}
    send(text: string): void {
        this.sent.push(JSON.parse(text));
    }
    close(code: number, reason?: string): void {
        this.closed = { code, reason };
    }
    /** Messages of one type received so far. */
    of(type: string): any[] {
        return this.sent.filter((message) => message.t === type);
    }
}

/** One fake room: the sockets the "runtime" holds, an in-memory storage and a recorded alarm. */
export class FakePort implements RoomPort<FakeSocket> {
    readonly all: FakeSocket[] = [];
    readonly data = new Map<string, unknown>();
    alarmAt: number | undefined;
    clock = 1_000_000;
    readonly storage = {
        get: async <T>(key: string) => this.data.get(key) as T | undefined,
        put: async (key: string, value: unknown) => { this.data.set(key, value); },
        deleteAll: async () => { this.data.clear(); },
        deleteAlarm: async () => { this.alarmAt = undefined; },
    };
    sockets(role: Role): FakeSocket[] {
        return this.all.filter((socket) => socket.attachment?.role === role && !socket.closed);
    }
    attachment(ws: FakeSocket): Attachment | null {
        return ws.attachment;
    }
    setAttachment(ws: FakeSocket, attachment: Attachment): void {
        ws.attachment = attachment;
    }
    async setAlarm(at: number): Promise<void> {
        this.alarmAt = at;
    }
    now(): number {
        return this.clock;
    }
    /** The runtime registers a socket before the core sees it. */
    connect(label: string): FakeSocket {
        const socket = new FakeSocket(label);
        this.all.push(socket);
        return socket;
    }
}
