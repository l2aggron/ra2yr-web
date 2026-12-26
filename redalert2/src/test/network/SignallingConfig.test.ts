import { describe, expect, spyOn, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { DEV_SIGNALLING_URL, parseSignallingUrl } from '@/network/signalling/SignallingConfig';

// SPEC-NET-SIG-23..24: the signalling server url comes from [Signalling] of config.ini.
// Task kflow/tasks/ACTIVE/online-lobby-ui (queue item 8.3e).

function section(body: string) {
    return new IniFile().fromString(`[Signalling]\n${body}\n`, { keepEmpty: true }).getSection('Signalling');
}

describe('signalling url from config', () => {
    test('AC-1: a ws:// url is exposed as written', () => {
        expect(parseSignallingUrl(section('url=ws://sig.example:8787'), false)).toBe('ws://sig.example:8787');
    });

    test('AC-1: a wss:// url is exposed as written', () => {
        expect(parseSignallingUrl(section('url=wss://sig.example'), false)).toBe('wss://sig.example');
    });

    test('AC-2: an absent key in a dev build gives the local dev server', () => {
        expect(parseSignallingUrl(section('# url=wss://x'), true)).toBe(DEV_SIGNALLING_URL);
        expect(parseSignallingUrl(undefined, true)).toBe('ws://127.0.0.1:8787');
    });

    test('AC-3: an absent key in a production build gives no url', () => {
        expect(parseSignallingUrl(section('# url=wss://x'), false)).toBeUndefined();
        expect(parseSignallingUrl(undefined, false)).toBeUndefined();
    });

    test('AC-3: an empty key gives no url, even in a dev build', () => {
        expect(parseSignallingUrl(section('url='), true)).toBeUndefined();
    });

    test('AC-3: another scheme gives no url and a warning', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(parseSignallingUrl(section('url=http://sig.example'), true)).toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });
});
