// The harness has to tell a stuck OPFS seed from a slow one, and an interrupted
// seed has to carry on where it stopped.
//
// Both were open questions on 2026-09-20, when a 42-scenario sweep collapsed into
// twenty identical 300 s timeouts. The cause was a dev server whose watcher was
// choking on the profile store, serving /gameres/ at 1.67 MB/s instead of 323 --
// but nothing in the run said so, because `waitForShell` waited out the boot
// timeout whatever happened, and the on-screen counter only moved between files.
// Two files carry 64% of the 720 MB bundle, so it parked on "16 / 720" for
// langmd.mix and "250 / 720" for ra2.mix and read as a hang even when healthy.
//
// This scenario pins the three behaviours that answer it, on a scratch profile of
// its own so it never disturbs the shared one:
//
//   AC-6  the byte counter advances WHILE one file copies
//   AC-2  an interrupted seed re-fetches only what is missing
//   AC-1  a counter that stands still fails the boot, by name, before the timeout
//
// AC-1 is exercised by freezing the counter on purpose rather than by waiting for
// a sick server: the branch that FIRES is the one worth testing, and it has to be
// reachable on demand.
import { existsSync, rmSync } from 'node:fs';
import { pageUrl, config as e2eConfig } from '../lib/config.mjs';
import { closeContext, waitForShell } from '../lib/browser.mjs';
import { profileDir } from '../lib/profileStore.mjs';

export const description =
    'The OPFS seed reports bytes as they copy, resumes where it stopped, and fails by name when it stalls';

export const boot = 'self';

// Its own profile: this one is deliberately wiped and half-seeded, which is the
// opposite of what every other scenario wants from the shared one.
const PROFILE = 'opfs-seed-probe';
// The runner dedupes the OPFS of the profiles a `boot: 'self'` scenario declares.
export const profiles = [PROFILE];

// Chromium keeps the profile lock for a moment after close().
const settle = (ms) => new Promise((done) => setTimeout(done, ms));
const SETTLE_MS = 2500;

const mb = (bytes) => (bytes / 1048576).toFixed(1);

/** Launch on the scratch profile, counting every /gameres/ request it makes. */
async function seedRun(launch, log, { onProgress = null, stopAfterMb = null } = {}) {
    // record: false -- a recording of a black "Preparing game files" screen shows
    // nothing a reader can judge; the numbers are the evidence here.
    const { context, page } = await launch({ profile: PROFILE, record: false });
    const fetched = [];
    page.on('request', (request) => {
        const mark = request.url().indexOf('/gameres/');
        if (mark < 0) return;
        const rel = decodeURIComponent(request.url().slice(mark + '/gameres/'.length).split('?')[0]);
        if (rel !== 'manifest.json') fetched.push(rel);
    });
    const samples = [];
    try {
        await page.goto(pageUrl(), { waitUntil: 'domcontentloaded' });
        const started = Date.now();
        for (;;) {
            const seed = await page.evaluate(() => window.__ra2seed ?? null).catch(() => null);
            if (seed) {
                samples.push(seed);
                if (onProgress) onProgress(seed);
                if (stopAfterMb !== null && seed.copiedBytes >= stopAfterMb * 1048576) break;
                if (seed.done) break;
            }
            if (Date.now() - started > e2eConfig.bootTimeoutMs) {
                throw new Error(`the seed did not finish within ${e2eConfig.bootTimeoutMs} ms`
                    + ` (last: ${seed ? `${mb(seed.copiedBytes)} MB on ${seed.file}` : 'never started'})`);
            }
            await page.waitForTimeout(250);
        }
        return { fetched, samples, page, context };
    } catch (error) {
        await closeContext(context, { log });
        await settle(SETTLE_MS);
        throw error;
    }
}

export async function run({ launch, expect, table, section, log }) {
    const dir = profileDir(PROFILE);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });

    // --- run 1: a cold profile, stopped part-way -------------------------------
    section('run 1 - a cold profile, interrupted part-way');
    // Stop by how far the seed got rather than at a wall-clock moment: the point
    // is to close with a file in flight, and how fast the server is varies.
    const STOP_AT_MB = 200;
    const withinFile = [];
    let lastSample = null;
    const first = await seedRun(launch, log, {
        stopAfterMb: STOP_AT_MB,
        onProgress: (seed) => {
            // A pair of samples on the SAME file with a different byte count is
            // what AC-6 is about: the counter moved without a file landing.
            if (lastSample && lastSample.file === seed.file && seed.copiedBytes > lastSample.copiedBytes) {
                withinFile.push({
                    file: seed.file,
                    from: +mb(lastSample.copiedBytes),
                    to: +mb(seed.copiedBytes),
                });
            }
            lastSample = seed;
        },
    });
    const stoppedAt = first.samples[first.samples.length - 1];
    log(`  stopped at ${mb(stoppedAt.copiedBytes)} / ${mb(stoppedAt.totalBytes)} MB,`
        + ` on ${stoppedAt.file}, after ${first.fetched.length} file requests`);
    await closeContext(first.context, { log });
    await settle(SETTLE_MS);

    table('  the counter advancing inside one file', withinFile.slice(0, 6), ['file', 'from', 'to']);

    // --- run 2: the same profile, same origin ----------------------------------
    section('run 2 - the same profile, same origin');
    const second = await seedRun(launch, log, {});
    const done = second.samples[second.samples.length - 1];
    log(`  finished at ${mb(done.copiedBytes)} / ${mb(done.totalBytes)} MB,`
        + ` ${done.wroteFiles} files written, after ${second.fetched.length} file requests`);

    // --- AC-1: a counter that stands still ends the boot with a named reason ----
    section('a frozen counter fails the boot by name');
    // The profile is fully seeded now, so nothing would be copied anyway: freeze
    // a synthetic in-progress counter and let waitForShell watch it stand still.
    const stallMs = 4000;
    await second.page.evaluate(() => {
        window.__ra2seed = {
            copiedBytes: 123 * 1048576, totalBytes: 720 * 1048576,
            file: 'ra2.mix', wroteFiles: 4, done: false, at: Date.now(),
        };
        // Nothing may put the real menu text on screen while the stall is timed.
        document.getElementById('ra2web-root')?.remove();
    });
    const savedStall = e2eConfig.seedStallMs;
    e2eConfig.seedStallMs = stallMs;
    let stallError = null;
    try {
        await waitForShell(second.page, 120_000);
    } catch (error) {
        stallError = error;
    } finally {
        e2eConfig.seedStallMs = savedStall;
    }
    log(`  waitForShell said: ${String(stallError?.message ?? '(it did not fail)').slice(0, 200)}`);
    await closeContext(second.context, { log });
    await settle(SETTLE_MS);

    section('expectations');
    expect(withinFile.length > 0,
        'AC-6: the byte counter advances while a single file copies',
        `${withinFile.length} sample pair(s) moved without the file changing`);
    expect(first.fetched.length > 0,
        'AC-2: the interrupted run fetched something to leave behind',
        `${first.fetched.length} files`);
    expect(second.fetched.length < first.fetched.length,
        'AC-2: the second run re-fetched only what was missing, not the whole bundle',
        `run 1 fetched ${first.fetched.length} files, run 2 fetched ${second.fetched.length}`);
    expect(second.fetched.length === 0 || second.fetched[0] === stoppedAt.file,
        'AC-2: the second run picked up at the file that was in flight',
        `run 1 stopped on ${stoppedAt.file}, run 2 started on ${second.fetched[0] ?? '(nothing)'}`);
    expect(done.done && done.copiedBytes === done.totalBytes,
        'AC-2: the second run completed the seed',
        `${mb(done.copiedBytes)} / ${mb(done.totalBytes)} MB`);
    expect(!!stallError,
        'AC-1: a counter standing still ends the boot instead of waiting out the timeout');
    expect(/OPFS seed is stuck/.test(stallError?.message ?? ''),
        'AC-1: and it says what it is, not just that it timed out');
    expect(/123 \/ 720 MB, on ra2\.mix/.test(stallError?.message ?? ''),
        "AC-1: naming the counter's last value and the file it stood on");
}
