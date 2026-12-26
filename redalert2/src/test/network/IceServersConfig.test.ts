import { describe, expect, spyOn, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { Config } from '@/Config';
import { DEFAULT_STUN_URLS, parseIceServers } from '@/network/lan/IceServersConfig';

// SPEC-NETPLAY-ICE-1..6: the WebRTC mesh's iceServers come from [WebRTC] of config.ini.
// Task kflow/tasks/ACTIVE/ice-servers-config (queue item 8.3a).

function webRtcSection(body: string) {
    return new IniFile().fromString(`[WebRTC]\n${body}\n`, { keepEmpty: true }).getSection('WebRTC');
}

describe('ICE servers from config', () => {
    test('AC-1: no [WebRTC] section gives the default STUN server', () => {
        expect(parseIceServers(undefined)).toEqual([{ urls: [...DEFAULT_STUN_URLS] }]);
    });

    test('AC-1: a section without stunUrls gives the default STUN server', () => {
        expect(parseIceServers(webRtcSection('turnUrls='))).toEqual([{ urls: [...DEFAULT_STUN_URLS] }]);
    });

    test('AC-2: stunUrls is split on commas and trimmed', () => {
        expect(parseIceServers(webRtcSection('stunUrls=stun:a.example:3478, stun:b.example:19302'))).toEqual([
            { urls: ['stun:a.example:3478', 'stun:b.example:19302'] },
        ]);
    });

    test('AC-3: an empty stunUrls gives no STUN entry (LAN only)', () => {
        expect(parseIceServers(webRtcSection('stunUrls='))).toEqual([]);
    });

    test('AC-4: TURN with urls, username and credential is added after STUN', () => {
        const servers = parseIceServers(webRtcSection(
            'stunUrls=stun:a.example:3478\nturnUrls=turn:t.example:3478?transport=udp,turns:t.example:5349\nturnUsername=u1\nturnCredential=p1',
        ));
        expect(servers).toEqual([
            { urls: ['stun:a.example:3478'] },
            { urls: ['turn:t.example:3478?transport=udp', 'turns:t.example:5349'], username: 'u1', credential: 'p1' },
        ]);
    });

    test('AC-5: TURN without a credential is skipped with a warning', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const servers = parseIceServers(webRtcSection('turnUrls=turn:t.example:3478\nturnUsername=u1\nturnCredential='));
            expect(servers).toEqual([{ urls: [...DEFAULT_STUN_URLS] }]);
            expect(warn).toHaveBeenCalledTimes(1);
        }
        finally {
            warn.mockRestore();
        }
    });

    test('AC-9: a url of the wrong scheme is skipped with a warning', () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const servers = parseIceServers(webRtcSection(
                'stunUrls=stun:a.example:3478,turn:wrong.example:3478\nturnUrls=http://t.example\nturnUsername=u1\nturnCredential=p1',
            ));
            expect(servers).toEqual([{ urls: ['stun:a.example:3478'] }]);
            expect(warn).toHaveBeenCalledTimes(2);
        }
        finally {
            warn.mockRestore();
        }
    });

    test('AC-6: Config.load exposes the parsed servers; a fresh Config holds the default', () => {
        expect(new Config().iceServers).toEqual([{ urls: [...DEFAULT_STUN_URLS] }]);
        const config = new Config();
        config.load(new IniFile().fromString('[General]\nviewport.width=1024\nviewport.height=768\n[WebRTC]\nstunUrls=stun:x.example:1\n', { keepEmpty: true }));
        expect(config.iceServers).toEqual([{ urls: ['stun:x.example:1'] }]);
    });

    test('AC-7: the shipped public/config.ini yields Google STUN and no TURN', async () => {
        const ini = await Bun.file(new URL('../../../public/config.ini', import.meta.url)).text();
        const config = new Config();
        config.load(new IniFile().fromString(ini, { keepEmpty: true }));
        expect(config.iceServers).toEqual([{ urls: ['stun:stun.l.google.com:19302'] }]);
    });
});
