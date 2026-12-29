// Wire protocol of the signalling room (SPEC-NET-SIG). The room forwards one opaque
// pairing text per side. It never reads SDP, it only checks the envelope.

import type { IceServerEntry } from '../src/network/lan/IceServersConfig';

function isOptionalString(value: unknown): value is string | undefined {
    return value === undefined || typeof value === 'string';
}

export function parseIceServers(value: unknown): IceServerEntry[] {
    if (!Array.isArray(value)) return [];
    const servers: IceServerEntry[] = [];
    for (const entry of value) {
        if (!isRecord(entry)) continue;
        const { urls, username, credential } = entry;
        if (!Array.isArray(urls) || !urls.length ||
            !urls.every((url) => typeof url === 'string' && /^(stuns?|turns?):\S+$/.test(url)) ||
            !isOptionalString(username) || !isOptionalString(credential)) continue;
        servers.push({ urls, username, credential });
    }
    return servers;
}

export type Role = 'host' | 'guest';

export const MAX_FRAME_BYTES = 16384;
export const MAX_SIGNALS_PER_SOCKET = 8;
export const ROOM_TTL_MS = 600_000;
export const MAX_SOCKETS_PER_ROOM = 2;
export const MAX_HOST_ATTEMPTS = 3;

export const CLOSE = {
    NORMAL: 1000,
    UNSUPPORTED: 1003,
    POLICY: 1008,
    TOO_LARGE: 1009,
    EXPIRED: 4408,
    NO_ROOM: 4404,
    FULL: 4409,
    HOST_GONE: 4410,
} as const;

export interface ListedRoom {
    code: string;
    name: string;
    expiresAt: number;
}

export type ServerMessage =
    | { t: 'rooms'; rooms: ListedRoom[] }
    | { t: 'room'; code: string; role: Role; expiresAt: number; iceServers?: IceServerEntry[] }
    | { t: 'peer-joined' }
    | { t: 'peer-left' }
    | { t: 'signal'; data: string };

/** The only packet kinds each role may send, as LanQrPayload.ts names them. */
const KIND_BY_ROLE: Record<Role, string> = { host: 'invite', guest: 'join-response' };
const JSON_PREFIX = 'ra2lan:json:';

export type FrameCheck = { ok: true; data: string } | { ok: false; code: number };

const encoder = new TextEncoder();

/**
 * Validate one client frame. Returns the signal text to forward, or the close code.
 * Anything that fails is never forwarded. The checks run cheapest first so an
 * oversize frame is never parsed.
 */
export function parseClientFrame(raw: unknown, role: Role): FrameCheck {
    if (typeof raw !== 'string') {
        const size = raw instanceof ArrayBuffer || ArrayBuffer.isView(raw) ? raw.byteLength : Infinity;
        return { ok: false, code: size > MAX_FRAME_BYTES ? CLOSE.TOO_LARGE : CLOSE.UNSUPPORTED };
    }
    // A UTF-16 unit is at least one byte, so a longer string is certainly too large.
    if (raw.length > MAX_FRAME_BYTES || encoder.encode(raw).length > MAX_FRAME_BYTES) {
        return { ok: false, code: CLOSE.TOO_LARGE };
    }
    const frame = parseJson(raw);
    if (!isRecord(frame) || frame.t !== 'signal' || typeof frame.data !== 'string') {
        return { ok: false, code: CLOSE.POLICY };
    }
    if (!frame.data.startsWith(JSON_PREFIX)) {
        return { ok: false, code: CLOSE.POLICY };
    }
    const packet = parseJson(frame.data.slice(JSON_PREFIX.length));
    if (!isRecord(packet) || packet.version !== 1 || packet.kind !== KIND_BY_ROLE[role]) {
        return { ok: false, code: CLOSE.POLICY };
    }
    return { ok: true, data: frame.data };
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        // Not JSON: the caller closes the socket with a policy code, so silence here is correct.
        return undefined;
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
