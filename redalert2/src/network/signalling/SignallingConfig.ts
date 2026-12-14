import type { IniSection } from '@/data/IniSection';

/**
 * Signalling server url for room-code pairing (SPEC-NET-SIG-23, SPEC-NET-SIG-24).
 *
 * Read from the `[Signalling]` section of `public/config.ini`:
 *
 *   url=wss://signal.example.com   ; ws:// or wss://; empty = room codes off
 *
 * No `url` key gives the local dev server in a dev build and no url in a production build.
 * An empty key or any other scheme gives no url, and the LAN screen falls back to pasted pairing text.
 */
export const SIGNALLING_CONFIG_SECTION = 'Signalling';
export const DEV_SIGNALLING_URL = 'ws://127.0.0.1:8787';

export function parseSignallingUrl(section: IniSection | undefined, isDev: boolean): string | undefined {
    if (!section?.has('url')) {
        return isDev ? DEV_SIGNALLING_URL : undefined;
    }
    const raw = section.get('url');
    const url = ((Array.isArray(raw) ? raw[0] : raw) ?? '').trim();
    if (url.length === 0) {
        return undefined;
    }
    if (!/^wss?:\/\//.test(url)) {
        console.warn(`[SignallingConfig] [${SIGNALLING_CONFIG_SECTION}] url: '${url}' does not start with ws:// or wss://; room codes are off`);
        return undefined;
    }
    return url;
}
