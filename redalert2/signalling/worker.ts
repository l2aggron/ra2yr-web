// Cloudflare adapter: a Worker that routes, and a Durable Object that holds one room on
// the WebSocket Hibernation API. The rules live in room.ts and router.ts. This file only
// maps the runtime onto the room port. The runtime types are declared here by hand on
// purpose: no @cloudflare/workers-types and no wrangler dependency.
//
// RATE_LIMITER (wrangler.toml) limits opens and joins per IP, because each accepted socket mints
//   TURN credentials. ceiling: the binding counts per Cloudflare location and is approximate, and
//   an Origin header is not proof of a browser. Upgrade path: a counter in a Durable Object.
// test/dev-server.test.ts runs against this adapter in workerd too: see SIGNALLING_URL there.
import { mintIceServers, type TurnEnv } from './turn';
import type { Role } from './protocol';
import { SignallingRoom, type Attachment, type RoomPort, type RoomSocket } from './room';
import { generateRoomCode } from './roomCode';
import { createHostRoom, routeRequest } from './router';

export interface HibernatableSocket extends RoomSocket {
    serializeAttachment(value: unknown): void;
    deserializeAttachment(): unknown;
}

export interface DurableObjectStateLike {
    acceptWebSocket(ws: HibernatableSocket): void;
    getWebSockets(): HibernatableSocket[];
    storage: {
        get<T>(key: string): Promise<T | undefined>;
        put(key: string, value: unknown): Promise<void>;
        deleteAll(): Promise<void>;
        setAlarm(at: number): Promise<void>;
        deleteAlarm(): Promise<void>;
    };
}

interface DurableObjectStubLike {
    fetch(request: Request): Promise<Response>;
}

export interface Env extends TurnEnv {
    RATE_LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> };
    ROOMS: {
        idFromName(name: string): unknown;
        get(id: unknown): DurableObjectStubLike;
    };
    /** Comma-separated list of exact Origin values. */
    ALLOWED_ORIGINS: string;
}

type SocketPair = { 0: HibernatableSocket; 1: HibernatableSocket };

/** Builds the 101 answer that hands the client end to the runtime. Bun cannot build it, so tests inject one. */
type UpgradeResponse = (client: HibernatableSocket) => Response;

const upgradeResponse: UpgradeResponse = (client) =>
    new Response(null, { status: 101, webSocket: client } as ResponseInit);

declare const WebSocketPair: new () => SocketPair;

const INTERNAL_ORIGIN = 'https://room.internal';

export function allowedOrigins(env: Pick<Env, 'ALLOWED_ORIGINS'>): string[] {
    return env.ALLOWED_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);
        const route = routeRequest({
            method: request.method,
            path: url.pathname,
            upgrade: request.headers.get('Upgrade'),
            origin: request.headers.get('Origin'),
        }, allowedOrigins(env));
        if (route.kind === 'error') {
            return new Response(route.body, { status: route.status });
        }
        if (env.RATE_LIMITER) {
            const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
            if (!(await env.RATE_LIMITER.limit({ key })).success) {
                return new Response('too many requests', { status: 429 });
            }
        }
        const forward = (role: Role, code: string): Promise<Response> =>
            env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(`${INTERNAL_ORIGIN}/${role}/${code}`, request));
        if (route.kind === 'join') {
            return forward('guest', route.code);
        }
        let upgraded: Response | undefined;
        const result = await createHostRoom(generateRoomCode, async (code) => {
            const response = await forward('host', code);
            upgraded = response;
            return response;
        });
        return result.ok && upgraded ? upgraded : new Response('could not open a room', { status: result.status });
    },
};

export class SignallingRoomDO {
    private readonly room: SignallingRoom<HibernatableSocket>;

    constructor(
        private readonly state: DurableObjectStateLike,
        env: TurnEnv = {},
        private readonly createPair: () => SocketPair = () => new WebSocketPair(),
        private readonly respond: UpgradeResponse = upgradeResponse,
    ) {
        const port: RoomPort<HibernatableSocket> = {
            sockets: (role) => this.state.getWebSockets().filter((ws) => this.attachmentOf(ws)?.role === role),
            attachment: (ws) => this.attachmentOf(ws),
            setAttachment: (ws, attachment) => ws.serializeAttachment(attachment),
            storage: this.state.storage,
            setAlarm: (at) => this.state.storage.setAlarm(at),
            now: () => Date.now(),
            iceServers: () => mintIceServers(env),
        };
        this.room = new SignallingRoom(port);
    }

    async fetch(request: Request): Promise<Response> {
        const [, role, code] = new URL(request.url).pathname.split('/');
        if ((role !== 'host' && role !== 'guest') || !code || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
            return new Response('bad internal request', { status: 400 });
        }
        if (role === 'host' && !(await this.room.hostAvailable())) {
            return new Response('code taken', { status: 409 });
        }
        const pair = this.createPair();
        this.state.acceptWebSocket(pair[1]);
        await this.room.accept(pair[1], role, code);
        return this.respond(pair[0]);
    }

    webSocketMessage(ws: HibernatableSocket, message: unknown): Promise<void> {
        return this.room.onMessage(ws, message);
    }

    webSocketClose(ws: HibernatableSocket, code: number, reason: string): Promise<void> {
        try {
            ws.close(code, reason);
        } catch (error) {
            // Expected when the socket is already closed, or when the client sent a code that may not
            // be sent back (1005, 1006). The room still has to forget the socket, so go on.
            console.warn('[signalling] close reply refused', error);
        }
        return this.room.onClose(ws);
    }

    webSocketError(ws: HibernatableSocket): Promise<void> {
        return this.room.onClose(ws);
    }

    alarm(): Promise<void> {
        return this.room.onAlarm();
    }

    private attachmentOf(ws: HibernatableSocket): Attachment | null {
        return (ws.deserializeAttachment() as Attachment | null) ?? null;
    }
}
