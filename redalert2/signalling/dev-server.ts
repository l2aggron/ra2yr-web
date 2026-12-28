// Local signalling server for the e2e scenarios and for hand tests: Bun.serve, rooms in
// memory, alarms as timers. It runs the same room core and router as the Worker.
import type { IceServerEntry } from '../src/network/lan/IceServersConfig';
import type { ServerWebSocket } from 'bun';
import type { Attachment, RoomPort } from './room';
import { SignallingRoom } from './room';
import type { Role } from './protocol';
import { generateRoomCode } from './roomCode';
import { createHostRoom, routeRequest } from './router';
import { MAX_FRAME_BYTES } from './protocol';

interface SocketData {
    role: Role;
    code: string;
    attachment: Attachment | null;
}

type DevSocket = ServerWebSocket<SocketData>;

class DevRoom {
    readonly sockets = new Set<DevSocket>();
    readonly store = new Map<string, unknown>();
    readonly core: SignallingRoom<DevSocket>;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly onEmpty: () => void, iceServers?: IceServerEntry[]) {
        const port: RoomPort<DevSocket> = {
            sockets: (role) => [...this.sockets].filter((ws) => ws.data.attachment?.role === role),
            attachment: (ws) => ws.data.attachment,
            setAttachment: (ws, attachment) => { ws.data.attachment = attachment; },
            storage: {
                get: async <T>(key: string) => this.store.get(key) as T | undefined,
                put: async (key, value) => { this.store.set(key, value); },
                deleteAll: async () => { this.store.clear(); },
                deleteAlarm: async () => {
                    clearTimeout(this.timer);
                    this.timer = undefined;
                },
            },
            setAlarm: async (at) => {
                clearTimeout(this.timer);
                this.timer = setTimeout(() => this.core.onAlarm().catch(logError), Math.max(0, at - Date.now()));
            },
            now: () => Date.now(),
            iceServers: async () => iceServers,
        };
        this.core = new SignallingRoom(port);
    }

    release(ws: DevSocket): void {
        this.sockets.delete(ws);
        if (this.sockets.size === 0 && this.store.size === 0) {
            clearTimeout(this.timer);
            this.onEmpty();
        }
    }
}

function logError(error: unknown): void {
    console.error('[signalling]', error);
}

export interface SignallingServer {
    port: number;
    url: string;
    /** Rooms held in memory: the tests read it to see that nothing leaks. */
    roomCount(): number;
    stop(): void;
}

export function startSignallingServer(options: { port: number; allowedOrigins: string[]; iceServers?: IceServerEntry[] }): SignallingServer {
    const rooms = new Map<string, DevRoom>();
    const roomFor = (code: string): DevRoom => {
        let room = rooms.get(code);
        if (!room) {
            room = new DevRoom(() => rooms.delete(code), options.iceServers);
            rooms.set(code, room);
        }
        return room;
    };

    const server = Bun.serve<SocketData>({
        port: options.port,
        hostname: '127.0.0.1',
        async fetch(request, srv) {
            const url = new URL(request.url);
            const route = routeRequest({
                method: request.method,
                path: url.pathname,
                upgrade: request.headers.get('Upgrade'),
                origin: request.headers.get('Origin'),
            }, options.allowedOrigins);
            if (route.kind === 'error') {
                return new Response(route.body, { status: route.status });
            }
            if (route.kind === 'join') {
                const ok = srv.upgrade(request, { data: { role: 'guest', code: route.code, attachment: null } });
                return ok ? undefined : new Response('upgrade failed', { status: 400 });
            }
            const result = await createHostRoom(generateRoomCode, async (code) => {
                const room = roomFor(code);
                if (!(await room.core.hostAvailable())) {
                    return { status: 409 };
                }
                if (srv.upgrade(request, { data: { role: 'host', code, attachment: null } })) {
                    return { status: 101 };
                }
                // No socket will ever open on this room, so nothing else would release it.
                if (room.sockets.size === 0 && room.store.size === 0) {
                    rooms.delete(code);
                }
                return { status: 400 };
            });
            return result.ok ? undefined : new Response('could not open a room', { status: result.status });
        },
        websocket: {
            // Bun drops an over-limit socket without a close code. A few frames of headroom lets the core answer 1009.
            maxPayloadLength: 4 * MAX_FRAME_BYTES,
            open(ws) {
                const room = roomFor(ws.data.code);
                room.sockets.add(ws);
                room.core.accept(ws, ws.data.role, ws.data.code).catch((error) => { logError(error); ws.close(1011); });
            },
            message(ws, message) {
                rooms.get(ws.data.code)?.core.onMessage(ws, message).catch((error) => { logError(error); ws.close(1011); });
            },
            close(ws) {
                const room = rooms.get(ws.data.code);
                if (!room) {
                    return;
                }
                room.sockets.delete(ws);
                room.core.onClose(ws).catch(logError).finally(() => room.release(ws));
            },
        },
    });
    return {
        port: server.port,
        url: `ws://127.0.0.1:${server.port}`,
        roomCount: () => rooms.size,
        stop: () => { server.stop(true); },
    };
}

if (import.meta.main) {
    const port = Number(process.env.SIGNALLING_PORT ?? 8787);
    const allowedOrigins = (process.env.SIGNALLING_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);
    const running = startSignallingServer({ port, allowedOrigins });
    console.log(`[signalling] listening on ${running.url}, origins ${allowedOrigins.join(' ')}`);
}
