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
import { NetworkRooms, cleanHostName, networkKey } from './networkRooms';
import type { ListedRoom, Role } from './protocol';
import { SignallingRoom, type Attachment, type RoomPort, type RoomSocket } from './room';
import { generateRoomCode } from './roomCode';
import { createHostRoom, routeRequest } from './router';

export interface HibernatableSocket extends RoomSocket {
    serializeAttachment(value: unknown): void;
    deserializeAttachment(): unknown;
}

export interface DurableObjectStateLike {
    waitUntil?(task: Promise<void>): void;
    acceptWebSocket(ws: HibernatableSocket): void;
    getWebSockets(): HibernatableSocket[];
    storage: {
        get<T>(key: string): Promise<T | undefined>;
        put(key: string, value: unknown): Promise<void>;
        list<T>(options: { prefix: string }): Promise<Map<string, T>>;
        delete(key: string): Promise<boolean>;
        deleteAll(): Promise<void>;
        setAlarm(at: number): Promise<void>;
        deleteAlarm(): Promise<void>;
    };
}

interface DurableObjectStubLike {
    fetch(request: Request): Promise<Response>;
}

export interface Env extends TurnEnv {
    NETWORK_ROOMS?: Env['ROOMS'];
    ROOMS_LIMITER?: Env['RATE_LIMITER'];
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
        const ip = request.headers.get('CF-Connecting-IP') ?? '';
        const network = networkKey(ip);
        const lists = env.NETWORK_ROOMS;
        if (route.kind === 'rooms' && !lists) return new Response('not found', { status: 404 });
        const limiter = route.kind === 'rooms' ? env.ROOMS_LIMITER : env.RATE_LIMITER;
        if (limiter && !(await limiter.limit({ key: ip || 'unknown' })).success) {
            return new Response('too many requests', { status: 429 });
        }
        if (route.kind === 'rooms' && lists) {
            // An unidentifiable listener gets a private, permanently empty list.
            const id = lists.idFromName(network ?? crypto.randomUUID());
            return lists.get(id).fetch(new Request(INTERNAL_ORIGIN + '/listen', request));
        }
        const forward = (role: Role, code: string): Promise<Response> => {
            const target = new URL('/' + role + '/' + code, INTERNAL_ORIGIN);
            if (role === 'host' && network && lists) {
                target.searchParams.set('network', network);
                target.searchParams.set('name', cleanHostName(url.searchParams.get('name') ?? ''));
            }
            return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(target.href, request));
        };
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
        env: TurnEnv & Pick<Env, 'NETWORK_ROOMS'> = {},
        private readonly createPair: () => SocketPair = () => new WebSocketPair(),
        private readonly respond: UpgradeResponse = upgradeResponse,
    ) {
        const lists = env.NETWORK_ROOMS;
        const update = async (network: string, action: 'add' | 'remove', body: ListedRoom | string) => {
            if (!lists) return;
            const response = await lists.get(lists.idFromName(network)).fetch(new Request(INTERNAL_ORIGIN + '/' + action, {
                method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
            }));
            if (!response.ok) throw Error('room list update failed: ' + response.status);
        };
        const port: RoomPort<HibernatableSocket> = {
            waitUntil: this.state.waitUntil?.bind(this.state),
            rooms: lists && {
                add: (network, entry) => update(network, 'add', entry),
                remove: (network, code) => update(network, 'remove', code),
            },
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
        const query = new URL(request.url).searchParams;
        const network = query.get('network');
        await this.room.accept(pair[1], role, code, network ? { network, name: query.get('name') ?? '' } : undefined);
        return this.respond(pair[0]);
    }

    webSocketMessage(ws: HibernatableSocket, message: unknown): Promise<void> {
        return this.room.onMessage(ws, message);
    }

    webSocketClose(ws: HibernatableSocket, code: number, reason: string): Promise<void> {
        replyClose(ws, code, reason);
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

function replyClose(ws: HibernatableSocket, code: number, reason: string): void {
    try {
        ws.close(code, reason);
    } catch (error) {
        // Expected when the socket is already closed, or when the client sent a code that may not
        // be sent back (1005, 1006). The room still has to forget the socket, so go on.
        console.warn('[signalling] close reply refused', error);
    }
}

export class NetworkRoomsDO {
    private readonly core: NetworkRooms;

    constructor(
        private readonly state: DurableObjectStateLike,
        _env: unknown,
        private readonly createPair: () => SocketPair = () => new WebSocketPair(),
        private readonly respond: UpgradeResponse = upgradeResponse,
    ) {
        this.core = new NetworkRooms({
            sockets: () => state.getWebSockets(),
            storage: state.storage,
            setAlarm: (at) => state.storage.setAlarm(at),
            now: Date.now,
        });
    }

    async fetch(request: Request): Promise<Response> {
        const path = new URL(request.url).pathname;
        if (request.method === 'POST' && path === '/add') {
            await this.core.add(await request.json() as ListedRoom);
        } else if (request.method === 'POST' && path === '/remove') {
            await this.core.remove(await request.json() as string);
        } else if (request.method === 'GET' && path === '/listen' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
            const pair = this.createPair();
            this.state.acceptWebSocket(pair[1]);
            await this.core.accept(pair[1]);
            return this.respond(pair[0]);
        } else {
            return new Response('bad internal request', { status: 400 });
        }
        return new Response(null, { status: 204 });
    }

    webSocketMessage(ws: HibernatableSocket): void {
        this.core.onMessage(ws);
    }

    webSocketClose(ws: HibernatableSocket, code: number, reason: string): void {
        replyClose(ws, code, reason);
    }

    alarm(): Promise<void> {
        return this.core.onAlarm();
    }
}
