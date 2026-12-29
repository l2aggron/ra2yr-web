// Request routing shared by the Worker and the Bun dev server. It is a pure
// function: every refusal happens here, before any room is touched (SPEC-NET-SIG-12).
import { MAX_HOST_ATTEMPTS } from './protocol';
import { CODE_PATTERN, normalizeCode } from './roomCode';

export interface RouteRequest {
    method: string;
    path: string;
    upgrade: string | null;
    origin: string | null;
}

export type Route =
    | { kind: 'host' }
    | { kind: 'rooms' }
    | { kind: 'join'; code: string }
    | { kind: 'error'; status: 400 | 403 | 404 | 426; body: string };

const fail = (status: 400 | 403 | 404 | 426, body: string): Route => ({ kind: 'error', status, body });

export function routeRequest(request: RouteRequest, allowedOrigins: readonly string[]): Route {
    const parts = request.path.split('/');
    const isRooms = request.path === '/v1/rooms';
    const isHost = request.path === '/v1/host';
    const isJoin = parts.length === 4 && parts[0] === '' && parts[1] === 'v1' && parts[2] === 'join';
    if (request.method !== 'GET' || (!isRooms && !isHost && !isJoin)) {
        return fail(404, 'not found');
    }
    if (request.upgrade?.toLowerCase() !== 'websocket') {
        return fail(426, 'websocket upgrade required');
    }
    if (request.origin === null || !allowedOrigins.includes(request.origin)) {
        return fail(403, 'origin not allowed');
    }
    if (isRooms) return { kind: 'rooms' };
    if (isHost) {
        return { kind: 'host' };
    }
    const code = normalizeCode(decodeSegment(parts[3]));
    if (!CODE_PATTERN.test(code)) {
        return fail(400, 'bad room code');
    }
    return { kind: 'join', code };
}

function decodeSegment(segment: string): string {
    try {
        return decodeURIComponent(segment);
    } catch {
        // A malformed escape is a bad code: the empty string fails the code pattern.
        return '';
    }
}

export type HostResult = { ok: true; code: string; status: number } | { ok: false; status: number };

/**
 * Open a host room under a fresh code. A 409 means the code is taken, so a new one
 * is drawn, up to MAX_HOST_ATTEMPTS tries in all. Any other status ends the loop.
 */
export async function createHostRoom(
    generate: () => string,
    open: (code: string) => Promise<{ status: number }>,
): Promise<HostResult> {
    for (let attempt = 0; attempt < MAX_HOST_ATTEMPTS; attempt += 1) {
        const code = generate();
        const { status } = await open(code);
        if (status === 409) {
            continue;
        }
        return status === 101 ? { ok: true, code, status } : { ok: false, status };
    }
    return { ok: false, status: 503 };
}
