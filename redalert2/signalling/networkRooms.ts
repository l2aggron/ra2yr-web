import { CLOSE, type ListedRoom, type ServerMessage } from './protocol';
import type { RoomSocket } from './room';

export function networkKey(ip: string): string | undefined {
    if (!ip.includes(':')) {
        const parts = ip.split('.');
        return parts.length === 4 && parts.every((v) => /^(0|[1-9]\d{0,2})$/.test(v) && Number(v) <= 255)
            ? ip : undefined;
    }
    if (/[^a-fA-F0-9:.]/.test(ip)) return undefined;
    // URL validates IPv6 (including dotted tails) and canonicalizes it to compressed hex.
    let hex: string;
    try {
        hex = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
    } catch {
        // Not an address: no network key, so the caller lists nothing. Silence is correct.
        return undefined;
    }
    const [left, right] = hex.split('::');
    const words = left ? left.split(':') : [];
    const tail = right ? right.split(':') : [];
    while (words.length + tail.length < 8) words.push('0');
    words.push(...tail);
    if (words.slice(0, 6).join(':') === '0:0:0:0:0:ffff') {
        return words.slice(6).flatMap((word) => {
            const value = parseInt(word, 16);
            return [value >> 8, value & 255];
        }).join('.');
    }
    return words.slice(0, 4).join(':');
}

export function cleanHostName(text: string): string {
    return Array.from(text.replace(/[\p{Cc}\p{Cf}]/gu, '').trim()).slice(0, 24).join('') || 'Player';
}

interface NetworkRoomsPort {
    sockets(): RoomSocket[];
    storage: {
        put(key: string, value: ListedRoom): Promise<void>;
        delete(key: string): Promise<boolean>;
        list(options: { prefix: string }): Promise<Map<string, ListedRoom>>;
    };
    setAlarm(at: number): Promise<void>;
    now(): number;
}

const prefix = 'room:';

export class NetworkRooms {
    constructor(private readonly port: NetworkRoomsPort) {}

    async accept(socket: RoomSocket): Promise<void> {
        if (this.port.sockets().length > 64) return socket.close(CLOSE.FULL);
        await this.publish(socket);
    }

    onMessage(socket: RoomSocket): void {
        socket.close(CLOSE.POLICY);
    }

    async add({ code, name, expiresAt }: ListedRoom): Promise<void> {
        await this.port.storage.put(prefix + code, { code, name: cleanHostName(name), expiresAt });
        await this.publish();
    }

    async remove(code: string): Promise<void> {
        await this.port.storage.delete(prefix + code);
        await this.publish();
    }

    async onAlarm(): Promise<void> {
        const records = await this.port.storage.list({ prefix });
        const now = this.port.now();
        await Promise.all([...records].filter(([, room]) => room.expiresAt <= now)
            .map(([key]) => this.port.storage.delete(key)));
        await this.publish();
    }

    private async publish(single?: RoomSocket): Promise<void> {
        const records = await this.port.storage.list({ prefix });
        const now = this.port.now();
        // All codes have the same lifetime, so the latest expiry is the newest room.
        const sorted = [...records.values()].filter((room) => room.expiresAt > now)
            .sort((a, b) => b.expiresAt - a.expiresAt);
        const text = JSON.stringify({ t: 'rooms', rooms: sorted.slice(0, 20) } satisfies ServerMessage);
        for (const ws of single ? [single] : this.port.sockets()) {
            try {
                ws.send(text);
            } catch (error) {
                console.warn('[signalling] room list send failed', error);
            }
        }
        if (!single && sorted.length) await this.port.setAlarm(sorted[sorted.length - 1].expiresAt);
    }
}
