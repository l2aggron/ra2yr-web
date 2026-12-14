// Atomic: a forced desync stops both peers and leaves two reports that the diff
// tool reads (yr-port 8.4a, task two-browser-e2e, AC-7, AC-7a, AC-8, AC-8a, AC-9).
//
// The firing branch of SPEC-NET-HASH-4 and SPEC-NET-DESYNC-10, exercised live: the
// guest's tap (lib/lan.mjs `armLanTap`, `perturbAt`) adds 1 credit to the guest's
// own player right after the update of checkpoint tick T, before the turn manager
// hashes T. No product flag does this; it is the console edit the spec already
// names as a desync (netplay-determinism.md). `Player.getHash` folds `credits`, so
// checkpoint T differs on the guest only. Asserted: both pages show
// `Desync at tick T`; both freeze their game tick for at least FREEZE_MS with the
// turn manager in its error state; each page wrote its report under `desync/` (the
// path the message prints, read back from OPFS, whose root is the app storage
// root); and `scripts/desync-diff.ts` on the two reports names the guest player's
// `credits` at T, one apart. The reports are copied to `out/lan-forced-desync-<stamp>/`
// and removed from the profiles.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
    LAN_NAMES, LAN_PROFILES, captionBoth, closeLanPair, expectedMultiplier, lanLive, lanMatchFacts, lanTap, pairedRoom,
    readAppFile, runOutDir, startLanGame,
} from '../lib/lan.mjs';
import { frameGame } from '../lib/browser.mjs';
import { config as e2eConfig } from '../lib/config.mjs';

export const description = 'A forced desync at checkpoint T stops both peers, each writes a report, the diff names credits (AC-7..AC-8a)';
export const boot = 'self';
export const profiles = LAN_PROFILES;

const NAME = 'lan-forced-desync';
/** A checkpoint tick (a multiple of 30), 5 s of game time in at speed 6. */
const T = 300;
const FREEZE_MS = 3500;
const DESYNC_WAIT_MS = 60_000;

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function run({ launch, config, expect, table, section, log }) {
    const holder = {};
    let markAt = null;
    let endAt = null;
    try {
        const opened = await pairedRoom({ launch, log }, NAME, holder, { taps: { guest: { perturbAt: T } } });
        markAt = opened.markAt;
        const { pair } = opened;
        await startLanGame(pair.host, pair.guest);
        await Promise.all([pair.host, pair.guest].map((side) => frameGame(side.page)));
        await captionBoth(pair, NAME, `AC-7..AC-8a: guest +1 credit at tick ${T}`);
        const facts = await lanMatchFacts(pair.host.page);
        log(`  game ${facts.gameId}: turnTicks ${facts.turnTicks}, k ${facts.inputDelayTicks}, speed ${facts.gameSpeed} (x${facts.speed})`);

        // Both pages show the message.
        const started = Date.now();
        let live;
        for (;;) {
            live = { host: await lanLive(pair.host.page), guest: await lanLive(pair.guest.page) };
            if (live.host.desync && live.guest.desync) break;
            if (Date.now() - started > DESYNC_WAIT_MS) break;
            await settle(200);
        }
        const shownAt = Date.now();
        await captionBoth(pair, NAME, `AC-7: tick frozen after the desync at ${T}`);
        await settle(FREEZE_MS);
        const after = { host: await lanLive(pair.host.page), guest: await lanLive(pair.guest.page) };
        const taps = { host: await lanTap(pair.host.page), guest: await lanTap(pair.guest.page) };
        endAt = Date.now();

        const message = (line) => /^Desync at tick (\d+)(?:\. Report: (\S+?\.json))?/.exec(line ?? '');
        const shown = { host: message(live.host.desync), guest: message(live.guest.desync) };

        section('desync');
        log(`  perturbed: ${JSON.stringify(taps.guest.perturbed)}`);
        table('  per page', ['host', 'guest'].map((side) => ({
            page: side, message: live[side].desync ?? live[side].ui.slice(0, 80), tickAtMessage: live[side].tick,
            tickAfter: after[side].tick, frozenMs: Date.now() - shownAt, errorState: after[side].errorState,
            mismatches: taps[side].compares.filter((row) => row.local !== row.remote).map((row) => row.tick).join(','),
        })), ['page', 'message', 'tickAtMessage', 'tickAfter', 'errorState', 'mismatches']);
        log(`  the desync stopped the match ${(T / facts.ticksPerSecond).toFixed(1)} s of game time in (tick ${T});`
            + ` the message showed ${((shownAt - taps.host.firstTickAtMs) / 1000).toFixed(1)} s of wall time after tick 0`);

        // The reports: read each from its page's OPFS, keep a copy, drop the original.
        const outDir = runOutDir(NAME);
        fs.mkdirSync(outDir, { recursive: true });
        const reports = {};
        for (const side of ['host', 'guest']) {
            const reportPath = shown[side]?.[2] ?? null;
            if (!reportPath) continue;
            try {
                const text = await readAppFile(pair[side].page, reportPath, { remove: true });
                const file = path.join(outDir, `${side}-${path.basename(reportPath)}`);
                fs.writeFileSync(file, text);
                reports[side] = { path: reportPath, file, report: JSON.parse(text) };
            } catch (error) {
                reports[side] = { path: reportPath, error: String(error).slice(0, 300) };
            }
        }
        let diff = null;
        if (reports.host?.file && reports.guest?.file) {
            const tool = path.resolve(e2eConfig.e2eDir, '..', '..', 'scripts', 'desync-diff.ts');
            const result = spawnSync(process.execPath, [tool, reports.host.file, reports.guest.file], { encoding: 'utf8' });
            diff = { status: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
            fs.writeFileSync(path.join(outDir, 'desync-diff.txt'), `${diff.out}\n`);
            log(`  desync-diff (exit ${diff.status}): ${diff.out}`);
        }
        log(`  reports: ${outDir}`);

        section('expectations');
        expect(taps.guest.perturbed?.tick === T && taps.guest.perturbed.after === taps.guest.perturbed.before + 1,
            `the guest's tap added 1 credit to ${LAN_NAMES.guest} at tick ${T}`, taps.guest.perturbed);
        expect(!taps.host.perturbed, 'the host page was not perturbed', taps.host.perturbed);
        expect(facts.gameSpeed === config.gameSpeed && facts.speed === expectedMultiplier(),
            `AC-9: the game runs at speed ${config.gameSpeed}`, facts);
        for (const side of ['host', 'guest']) {
            expect(Number(shown[side]?.[1]) === T, `AC-7a: the ${side} page shows "Desync at tick ${T}"`,
                { message: live[side].desync, ui: live[side].ui });
            expect(after[side].tick === live[side].tick && after[side].tick !== null,
                `AC-7: the ${side} game tick stays frozen for ${FREEZE_MS} ms`, { at: live[side].tick, after: after[side].tick });
            expect(after[side].errorState === true, `AC-7: the ${side} turn manager is in its error state`, after[side]);
            const earlier = taps[side].compares.filter((row) => row.tick < T);
            expect(earlier.length > 0 && earlier.every((row) => row.local === row.remote),
                `the ${side} page compared every checkpoint before ${T} equal`, { compared: earlier.length });
            expect(/^desync\/desync-.+-t\d+-.+\.json$/.test(reports[side]?.path ?? ''),
                `AC-8: the ${side} page wrote its report under desync/`, { path: reports[side]?.path ?? null });
            expect(!!reports[side]?.report && reports[side].report.tick === T,
                `AC-8: the ${side} report reads back and names tick ${T}`,
                { error: reports[side]?.error ?? null, tick: reports[side]?.report?.tick ?? null });
        }
        expect(reports.host?.report?.localPlayer === LAN_NAMES.host && reports.guest?.report?.localPlayer === LAN_NAMES.guest,
            'AC-8: one report per peer', { host: reports.host?.report?.localPlayer, guest: reports.guest?.report?.localPlayer });
        const values = /: (\d+) vs (\d+)\s*$/.exec(diff?.out ?? '');
        expect(diff?.status === 0
            && /first difference in players/.test(diff.out)
            && diff.out.includes(`player ${LAN_NAMES.guest}`)
            && /field credits/.test(diff.out)
            && values && Math.abs(Number(values[1]) - Number(values[2])) === 1,
        `AC-8a: desync-diff names ${LAN_NAMES.guest}'s credits at tick ${T}, one apart`, diff);
    } finally {
        endAt = endAt ?? Date.now();
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt, log });
        for (const file of saved) log(`  recording: ${file}`);
    }
}
