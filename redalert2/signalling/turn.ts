import type { IceServerEntry } from '../src/network/lan/IceServersConfig';
import { parseIceServers } from './protocol';

export interface TurnEnv {
    TURN_KEY_ID?: string;
    TURN_KEY_API_TOKEN?: string;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export async function mintIceServers(env: TurnEnv, request: Fetch = fetch): Promise<IceServerEntry[] | undefined> {
    const { TURN_KEY_ID: id, TURN_KEY_API_TOKEN: token } = env;
    if (!id || !token) {
        console.warn('[signalling] TURN not configured');
        return;
    }
    let status: number | undefined;
    try {
        const url = 'https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(id) + '/credentials/generate-ice-servers';
        const response = await request(url, {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ ttl: 21600 }),
            signal: AbortSignal.timeout(3000),
        });
        status = response.status;
        if (response.ok) {
            const body = await response.json() as { iceServers?: unknown };
            const servers = parseIceServers(body.iceServers)
                .map((server) => ({ ...server, urls: server.urls.filter((url) => !/:0*53(?:[?]|$)/.test(url)) }))
                .filter((server) => server.urls.length > 0);
            if (servers.length && !JSON.stringify(servers).includes(token)) return servers;
        }
    } catch {
        // Network and JSON errors may contain secrets.
    }
    console.warn('[signalling] TURN request failed', status ?? 'unavailable');
}
