// Atomic: the state-hash exchange of a running two-browser LAN match (yr-port 8.4a,
// task two-browser-e2e, AC-2, AC-3, AC-3a, AC-4, AC-9).
//
// The pair of lan-pairing starts a two-human room with no bot at speed 6 and lets
// it run idle for RUN_TICKS ticks. Each page's hash tap (lib/lan.mjs `armLanTap`,
// armed in the lobby, so it is in place before tick 0) logs every remote checkpoint
// its LanLockstepTurnManager judges and every local checkpoint hash it records.
// Asserted: both pages hold the same game id and turn schedule (turnTicks 5,
// inputDelayTicks >= 15) and tick at the multiplier of speed 6; every comparison on
// each page found local equal to remote; each page compared at least
// floor(tick / 30) - 2 checkpoints (>= 18 over 600 ticks); and every checkpoint
// tick both pages hashed carries the same local hash on both.
//
// Nobody orders anything, so equal hashes here say the two engines agree on an
// idle start; the grouped run lan-two-browser-match plays a whole match.
import {
    LAN_PROFILES, captionBoth, closeLanPair, expectedMultiplier, hashVerdict, lanMatchFacts, lanTap, pairedRoom,
    startLanGame, waitBothTick,
} from '../lib/lan.mjs';
import { frameGame } from '../lib/browser.mjs';

export const description = 'A two-browser LAN match exchanges state hashes; every checkpoint compares equal (AC-2..AC-4)';
export const boot = 'self';
export const profiles = LAN_PROFILES;

const NAME = 'lan-hash-exchange';
/** 10 s of game time at speed 6 (60 ticks/s): 20 checkpoints. */
const RUN_TICKS = 600;
const CHECKPOINT_INTERVAL = 30; // SPEC-NET-HASH-1, LAN_CHECKPOINT_INTERVAL

export async function run({ launch, config, expect, table, section, log }) {
    const holder = {};
    let markAt = null;
    let endAt = null;
    try {
        const opened = await pairedRoom({ launch, log }, NAME, holder);
        markAt = opened.markAt;
        const { pair, pairing } = opened;
        log(`  paired in ${pairing.totalMs} ms (invite ${pairing.inviteMs}, join response ${pairing.joinMs}, connect ${pairing.connectMs})`);

        const clickedAt = await startLanGame(pair.host, pair.guest);
        await Promise.all([pair.host, pair.guest].map((side) => frameGame(side.page)));
        await captionBoth(pair, NAME, 'AC-2..AC-4: idle match, hash checkpoints compared');
        const facts = { host: await lanMatchFacts(pair.host.page), guest: await lanMatchFacts(pair.guest.page) };
        log(`  started ${Date.now() - clickedAt} ms after the click; host ${JSON.stringify(facts.host)}`);

        const reached = await waitBothTick(pair.host, pair.guest, RUN_TICKS + CHECKPOINT_INTERVAL);
        const taps = { host: await lanTap(pair.host.page), guest: await lanTap(pair.guest.page) };
        endAt = Date.now();
        const verdict = hashVerdict(taps.host, taps.guest);
        const seconds = (taps.host.lastTick / facts.host.ticksPerSecond).toFixed(1);
        const wall = ((Date.now() - taps.host.firstTickAtMs) / 1000).toFixed(1);

        section('launch');
        table('  per page', ['host', 'guest'].map((side) => ({
            page: side, gameId: facts[side].gameId.slice(0, 8), turnTicks: facts[side].turnTicks,
            k: facts[side].inputDelayTicks, gameSpeed: facts[side].gameSpeed, multiplier: facts[side].speed,
            installTick: taps[side].installTick, local: facts[side].localPlayer,
        })), ['page', 'gameId', 'turnTicks', 'k', 'gameSpeed', 'multiplier', 'installTick', 'local']);
        section('hash exchange');
        log(`  stopped at host tick ${reached.host.tick}, guest tick ${reached.guest.tick}`
            + ` (${seconds} s of game time at 60 ticks/s, ${wall} s of wall time)`);
        table('  comparisons', ['host', 'guest'].map((side) => ({
            page: side, ...verdict[side], mismatches: verdict[side].mismatches.length,
        })), ['page', 'compares', 'uniqueTicks', 'mismatches', 'unjudged', 'firstTick', 'lastTick', 'checkpoints']);
        log(`  checkpoint ticks hashed on both pages: ${verdict.sharedTicks}, differing: ${verdict.crossMismatches.length}`);

        section('expectations');
        expect(facts.host.gameId === facts.guest.gameId, 'AC-2: both pages hold the same gameId',
            { host: facts.host.gameId, guest: facts.guest.gameId });
        for (const key of ['turnTicks', 'inputDelayTicks']) {
            expect(facts.host[key] === facts.guest[key], `AC-2: both pages hold the same ${key}`,
                { host: facts.host[key], guest: facts.guest[key] });
        }
        expect(facts.host.turnTicks === 5, 'AC-2: turnTicks is 5', facts.host);
        expect(facts.host.inputDelayTicks >= 15, 'AC-2: inputDelayTicks is at least 15', facts.host);
        expect(facts.host.aiPlayers === 0 && facts.host.players.length === 2, 'AC-2: two humans, no bot', facts.host.players);
        for (const side of ['host', 'guest']) {
            expect(facts[side].gameSpeed === config.gameSpeed && facts[side].speed === expectedMultiplier(),
                `AC-9: the ${side} game runs at speed ${config.gameSpeed} (x${expectedMultiplier()})`, facts[side]);
            expect(taps[side].installTick === 0, `the ${side} hash tap was installed before tick 0`, { installTick: taps[side].installTick });
            expect(verdict[side].mismatches.length === 0, `AC-3: every comparison on the ${side} page found local equal to remote`,
                { mismatches: verdict[side].mismatches.slice(0, 5) });
            const floor = Math.floor(RUN_TICKS / CHECKPOINT_INTERVAL) - 2;
            expect(verdict[side].uniqueTicks >= floor,
                `AC-3a: the ${side} page compared at least ${floor} checkpoints over ${RUN_TICKS} ticks`,
                { compared: verdict[side].uniqueTicks, floor });
        }
        expect(verdict.sharedTicks >= Math.floor(RUN_TICKS / CHECKPOINT_INTERVAL),
            'AC-4: both pages hashed the same checkpoint ticks', { shared: verdict.sharedTicks });
        expect(verdict.crossMismatches.length === 0, 'AC-4: the local hash of each checkpoint tick is equal on the two pages',
            { differing: verdict.crossMismatches.slice(0, 5) });
    } finally {
        endAt = endAt ?? Date.now();
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt, log });
        for (const file of saved) log(`  recording: ${file}`);
    }
}
