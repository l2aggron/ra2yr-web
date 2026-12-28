// Atomic: two browsers pair into one LAN room by a room code on the signalling server
// (yr-port 8.3c, task signalling-room, AC-15).
//
// The scenario starts the Bun dev server of redalert2/signalling in this process on a
// free port and stops it in `finally`. The host opens a room on River Rampage at speed 6,
// `lanApi.hostByCode` opens a signalling room and returns its code, the guest's
// `lanApi.joinByCode` enters it. The server forwards the host's invite and the guest's
// join response, and the mesh does the rest. Nothing is pasted. The run logs both packet
// sizes and asserts each stays below 8192 characters. ICE uses the shipped config.ini.
import { startSignallingServer } from '../../signalling/dev-server.ts';
import { LAN_PROFILES, closeLanPair, domCaption, hostRoom, openLanPair, pairByCode } from '../lib/lan.mjs';

export const description = 'Two browsers pair into one LAN room by a room code on the signalling server (AC-15)';
export const boot = 'self';
export const profiles = LAN_PROFILES;

const NAME = 'lan-room-code-pairing';
const PACKET_LIMIT = 8192;

export async function run({ launch, config, expect, table, section, log }) {
    const holder = {};
    let server;
    let markAt = null;
    let endAt = null;
    try {
        const pair = await openLanPair(launch, log, holder);
        const origin = new URL(pair.host.page.url()).origin;
        // E2E_SIGNALLING_URL=wss://... pairs through a deployed server (turn-credentials AC-10). It must allow this
        // page's origin, so run it on the port the game uses: E2E_PORT=4000.
        const url = process.env.E2E_SIGNALLING_URL ?? (server = startSignallingServer({ port: 0, allowedOrigins: [origin] })).url;
        log(`  signalling server ${url}, page origin ${origin}`);
        const room = await hostRoom(pair.host.page);
        log(`  room: ${JSON.stringify(room.gameOpts)}`);
        const line = 'AC-15: pairing by a room code on the signalling server';
        await domCaption(pair.host.page, `${NAME} [host]\n${line}`);
        await domCaption(pair.guest.page, `${NAME} [guest]\n${line}`);
        markAt = Date.now();
        const pairing = await pairByCode(pair.host, pair.guest, url, log);
        endAt = Date.now();

        section('pairing');
        table('  legs (ms)', [{ connect: pairing.connectMs, total: pairing.totalMs }], ['connect', 'total']);
        table('  packets (chars)', [
            { side: 'host invite', sizes: pairing.hostPackets.join(',') },
            { side: 'guest join response', sizes: pairing.guestPackets.join(',') },
        ], ['side', 'sizes']);
        table('  members', ['host', 'guest'].flatMap((side) => pairing[side].members.map((member) => ({ page: side, ...member }))),
            ['page', 'name', 'status', 'isSelf']);

        section('expectations');
        expect(/^[2-9A-HJKMNP-Z]{6}$/.test(pairing.code), 'AC-1: the room code has 6 symbols of the alphabet', { code: pairing.code });
        for (const side of ['host', 'guest']) {
            const members = pairing[side].members;
            expect(members.length === 2, `AC-15: the ${side} mesh lists two members`, { members });
            expect(members.filter((member) => !member.isSelf).every((member) => member.status === 'connected'),
                `AC-15: the ${side} mesh lists the other member as connected`, { members });
        }
        expect(pairing.host.canStart === true, 'AC-15: the host room allows the start', pairing.host);
        expect(pairing.hostPackets.length === 1 && pairing.hostPackets[0] < PACKET_LIMIT,
            `AC-15: the host sent one packet below ${PACKET_LIMIT} chars`, pairing.hostPackets);
        expect(pairing.guestPackets.length === 1 && pairing.guestPackets[0] < PACKET_LIMIT,
            `AC-15: the guest sent one packet below ${PACKET_LIMIT} chars`, pairing.guestPackets);
        expect(room.gameOpts.gameSpeed === config.gameSpeed,
            `the room holds game speed ${config.gameSpeed}`, room.gameOpts);
    } finally {
        endAt = endAt ?? Date.now();
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt, log });
        for (const file of saved) log(`  recording: ${file}`);
        server?.stop();
    }
}
