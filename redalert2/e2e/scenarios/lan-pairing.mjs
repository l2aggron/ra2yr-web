// Atomic: two browsers pair into one LAN room by pasted text (yr-port 8.4a,
// task two-browser-e2e, AC-1, AC-9).
//
// The host opens a room on River Rampage at speed 6, the guest pastes the host's
// invite into its join dialog, the host pastes the guest's join response back.
// Nothing else carries the offer and the answer: no signalling server, no
// clipboard, no camera. The run asserts that both meshes list two members, the
// other one `connected`, that the host may start, and that the room holds speed 6.
// It reports the three leg times: the invite's ICE gathering on the host, the join
// response's on the guest, and the link coming up. ICE uses the shipped config.ini
// (the default STUN entry), so a slow or unreachable STUN shows here as a long leg.
//
// Two persistent profiles (`lan-host`, `lan-guest`) in two windows side by side.
// The grouped run is lan-two-browser-match; this one isolates the pairing.
import { LAN_PROFILES, closeLanPair, pairedRoom } from '../lib/lan.mjs';

export const description = 'Two browsers pair into one LAN room by the pasted invite and join response (AC-1)';
export const boot = 'self';
export const profiles = LAN_PROFILES;

const NAME = 'lan-pairing';

export async function run({ launch, config, expect, table, section, log }) {
    const holder = {};
    let markAt = null;
    let endAt = null;
    try {
        const opened = await pairedRoom({ launch, log }, NAME, holder);
        markAt = opened.markAt;
        const { pairing, room } = opened;
        endAt = Date.now();

        section('pairing');
        table('  legs (ms)', [{
            invite: pairing.inviteMs, joinResponse: pairing.joinMs, connect: pairing.connectMs, total: pairing.totalMs,
        }], ['invite', 'joinResponse', 'connect', 'total']);
        table('  members', ['host', 'guest'].flatMap((side) => pairing[side].members.map((member) => ({ page: side, ...member }))),
            ['page', 'name', 'status', 'isSelf']);

        section('expectations');
        for (const side of ['host', 'guest']) {
            const members = pairing[side].members;
            expect(members.length === 2, `AC-1: the ${side} mesh lists two members`, { members });
            expect(members.filter((member) => !member.isSelf).every((member) => member.status === 'connected'),
                `AC-1: the ${side} mesh lists the other member as connected`, { members });
        }
        expect(pairing.host.canStart === true, 'AC-1: the host room allows the start', pairing.host);
        expect(new Set(pairing.host.members.map((member) => member.name)).size === 2,
            'the two players have different names', pairing.host.members);
        expect(room.gameOpts.gameSpeed === config.gameSpeed,
            `AC-9: the room holds game speed ${config.gameSpeed}`, room.gameOpts);
        expect(room.gameOpts.aiPlayers === 0, 'the room has no bot', room.gameOpts);
    } finally {
        endAt = endAt ?? Date.now();
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt, log });
        for (const file of saved) log(`  recording: ${file}`);
    }
}
