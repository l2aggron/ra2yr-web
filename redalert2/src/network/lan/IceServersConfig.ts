import type { IniSection } from '@/data/IniSection';

/**
 * ICE servers for the WebRTC mesh (SPEC-NETPLAY-ICE-1..8).
 *
 * Read from the `[WebRTC]` section of the application config (`public/config.ini`):
 *
 *   stunUrls=stun:stun.l.google.com:19302   ; comma-separated; empty = no STUN (LAN only)
 *   turnUrls=turn:turn.example.com:3478     ; comma-separated; empty or absent = no TURN
 *   turnUsername=...
 *   turnCredential=...
 *
 * No section, or no `stunUrls` key, gives DEFAULT_STUN_URLS. A TURN entry is added only when
 * `turnUrls` is non-empty and both `turnUsername` and `turnCredential` are set; browsers reject a
 * TURN url without credentials, so a half-filled TURN block is dropped with a warning rather than
 * breaking every peer connection.
 */

/** Google's public STUN server: free, no account, no SLA (netplay-study § 3, option c). */
export const DEFAULT_STUN_URLS: readonly string[] = ['stun:stun.l.google.com:19302'];

export const ICE_CONFIG_SECTION = 'WebRTC';

export interface IceServerEntry {
    urls: string[];
    username?: string;
    credential?: string;
}

function splitUrls(value: string, key: string, schemes: readonly string[]): string[] {
    return value
        .split(',')
        .map((url) => url.trim())
        .filter((url) => url.length > 0)
        .filter((url) => {
            // A url of the wrong scheme makes `new RTCPeerConnection` throw, which would break LAN play too.
            if (schemes.some((scheme) => url.startsWith(scheme))) {
                return true;
            }
            console.warn(`[IceServersConfig] [${ICE_CONFIG_SECTION}] ${key}: '${url}' does not start with ${schemes.join(' or ')}; skipped`);
            return false;
        });
}

function readString(section: IniSection, key: string): string | undefined {
    if (!section.has(key)) {
        return undefined;
    }
    const value = section.get(key);
    if (Array.isArray(value)) {
        console.warn(`[IceServersConfig] [${ICE_CONFIG_SECTION}] key '${key}' is repeated, using the first value`);
        return (value[0] ?? '').trim();
    }
    return (value ?? '').trim();
}

export function defaultIceServers(): IceServerEntry[] {
    return [{ urls: [...DEFAULT_STUN_URLS] }];
}

export function parseIceServers(section: IniSection | undefined): IceServerEntry[] {
    if (!section) {
        return defaultIceServers();
    }
    const servers: IceServerEntry[] = [];

    const stunValue = readString(section, 'stunUrls');
    const stunUrls = stunValue === undefined ? [...DEFAULT_STUN_URLS] : splitUrls(stunValue, 'stunUrls', ['stun:', 'stuns:']);
    if (stunUrls.length > 0) {
        servers.push({ urls: stunUrls });
    }

    const turnUrls = splitUrls(readString(section, 'turnUrls') ?? '', 'turnUrls', ['turn:', 'turns:']);
    if (turnUrls.length > 0) {
        const username = readString(section, 'turnUsername') ?? '';
        // ceiling: IniParser cuts a value at ';' or '#', so such a credential arrives truncated and the
        // TURN login fails silently; static credentials in config.ini are public anyway, and 8.3d
        // replaces them with short-lived ones passed to LanMeshSession directly.
        const credential = readString(section, 'turnCredential') ?? '';
        if (username.length > 0 && credential.length > 0) {
            servers.push({ urls: turnUrls, username, credential });
        }
        else {
            console.warn(`[IceServersConfig] [${ICE_CONFIG_SECTION}] turnUrls is set but turnUsername or turnCredential is empty; TURN is skipped`);
        }
    }
    return servers;
}
