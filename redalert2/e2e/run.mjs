#!/usr/bin/env bun
// Runner for the live scenarios: `bun run e2e [--list] [name ...]`.
//
// It drives a browser against a dev server it does NOT start -- the server is
// the operator's (or the agent's) and is shared with a live session, so the
// runner only checks that E2E_PORT answers and prints the command otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runWithWallLimit } from './lib/wallLimit.mjs';
import { config, hostCandidates, pageUrl, serverCommand, useHost } from './lib/config.mjs';
import { setStaging, stagingSummary } from './lib/staging.mjs';
import { launch, NO_WEBGL, toMenu, toSkirmish, toMission, closeContext, saveVideo } from './lib/browser.mjs';
import { sample, actionMark } from './lib/game.mjs';
import { expect, table, section, log, takeFailures, scenarioVerdict, runGuarded } from './lib/report.mjs';
import { profileDir, pruneStores, dedupeProfile, gcBlobs } from './lib/profileStore.mjs';

const scenariosDir = path.join(config.e2eDir, 'scenarios');

const discover = () =>
    fs.readdirSync(scenariosDir)
        .filter((file) => file.endsWith('.mjs'))
        .map((file) => ({ name: file.slice(0, -4), file: path.join(scenariosDir, file) }))
        .sort((a, b) => a.name.localeCompare(b.name));

/** The module as the wall limit runs it: a crashed game tick ends the run at once, the limit ends a silent hang. */
const guarded = (module) => ({
    wallLimitMinutes: module.wallLimitMinutes,
    run: (args) => runGuarded(module.run, args, closeContext),
});
const load = async (entry) => ({ ...entry, module: await import(pathToFileURL(entry.file).href) });

async function serverIsUp() {
    // One dev server, several names for it: a vite bound to 0.0.0.0 answers on
    // 127.0.0.1 and not on ::1, and `localhost` picks the wrong one first on
    // Windows. Try each, keep the one that answers.
    const failures = [];
    for (const host of hostCandidates()) {
        try {
            const response = await fetch(pageUrl('', host), { signal: AbortSignal.timeout(5000) });
            if (response.ok) {
                useHost(host);
                return true;
            }
            failures.push(`${host}: HTTP ${response.status}`);
        } catch (error) {
            failures.push(`${host}: ${error}`);
        }
    }
    for (const failure of failures) log(`  (${failure.split(':')[0]}:${config.port} did not answer: ${failure.split(': ').slice(1).join(': ')})`);
    return false;
}

const recordings = [];

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Playwright's wording when the browser went away under it. */
const BROWSER_DIED = /Target (page, )?context or browser has been closed|Target closed|browser has been closed/i;

/** The profile names a scenario runs in: its declared ones, else the run's default. */
const profilesOf = (module) => {
    if ((module.boot ?? 'skirmish') === 'self') return module.profiles ?? [];
    return [module.profile ?? config.profile];
};

/**
 * Hard-link the big OPFS files of the profiles a scenario used to the shared
 * blob store (AC-11), once its browser is gone. A failure here costs disk, not
 * a result: it is logged and the run goes on.
 */
async function dedupeAfter(names) {
    for (const name of names) {
        try {
            await dedupeProfile(profileDir(name), { log });
        } catch (error) {
            log(`  (dedupe of profile ${name} failed: ${String(error?.message ?? error).slice(0, 200)})`);
        }
    }
}

/** Print the scenario's verdict line and return whether it passed. */
function conclude(name, error) {
    const verdict = scenarioVerdict(name, error, takeFailures());
    console.log(verdict.line);
    return verdict.ok;
}

async function runScenario(entry) {
    const { name, module } = entry;
    setStaging(name, module.staging);
    const boot = module.boot ?? 'skirmish';
    console.log(`\n=== ${name} — ${module.description}`);

    // `boot: 'self'` means the scenario varies a launch parameter the runner
    // fixes (page zoom lives in the profile, and is read at launch), so it opens
    // and closes every browser it needs itself.
    if (boot === 'self') {
        takeFailures();
        try {
            await runWithWallLimit(guarded(module), { launch, config, expect, table, section, log, sample }, closeContext);
            return conclude(name, null);
        } catch (error) {
            return conclude(name, error);
        } finally {
            // The same settle the managed path gets. Without it two `boot: 'self'`
            // scenarios in a row start the second one into the moment the first
            // one's Chromium is still dying, and the profile-lock race that
            // settleBetweenMs exists for takes the second scenario down --
            // measured 2026-09-21, opfs-seed-resume after browser-zoom-invariance,
            // "goto: Target page, context or browser has been closed".
            await settle(config.settleBetweenMs);
            await dedupeAfter(profilesOf(module));
        }
    }

    // A Chromium that dies while the app is booting is an environment failure,
    // not a result: it has produced no measurement to report. Observed on this
    // machine with a full suite in sequence -- each scenario's browser carries
    // a ~900 MB OPFS profile and its own GPU process, and roughly one boot in
    // ten does not survive. The boot alone is retried; once module.run has
    // started, anything that happens is the scenario's answer.
    // Measured 2026-12-27 on the laptop: two boots in a row without WebGL stopped 4 of 13 scenario runs, so one retry is too few.
    const BOOTS = 4;
    for (let attempt = 0; attempt < BOOTS; attempt++) {
        // One seeded profile for everyone, unless the scenario asks for its own
        // (`export const profile = '<name>'`): see config.profile. The scenario
        // name used to be the default here, which meant 42 copies of the 720 MB
        // OPFS bundle on disk and a full reseed for every scenario that had never
        // run before.
        const { context, page, video, windowSize, audio } = await launch({
            freshOptions: module.freshOptions,
            profile: module.profile ?? config.profile, country: module.country, log: module.consoleFilter ?? null,
        });
        let booted = false;
        // The recording keeps what follows the action mark -- where the
        // scenario's `markAction` / `frameOn` put it, else the start of `run`
        // -- cropped to the page's inner size; neither exists if the boot
        // failed, and saveVideo says so.
        let runAt = null;
        let inner = null;
        let endAt = null;
        let failure = null;
        let reboot = false;
        let ran = false;
        let missionErrors;
        try {
            if (boot !== 'none') {
                const menu = await toMenu(page, { shell: module.shell ?? true });
                log(`  menu: ${menu.slice(0, 100)}`);
                if (boot === 'skirmish') {
                    // E2E_MAP wins over the scenario's own `map` export; neither
                    // set, the lobby opens on whatever it remembers.
                    const map = config.map ?? module.map ?? null;
                    // Likewise E2E_START_POS over the scenario's `startPos`
                    // (1-based); neither set, the lobby rolls the seat.
                    const startPos = config.startPos ?? module.startPos ?? null;
                    const speed = await toSkirmish(page, { frame: module.frame ?? true, map, startPos });
                    log(`  skirmish running at speed ${config.gameSpeed}`
                        + ` (lobby ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
                } else if (boot === 'mission') {
                    // `export const mission = '<file>.map'`: the developer
                    // entry `?mission=`, no lobby (toMission); an optional
                    // `export const difficulty = 'easy|normal|hard'` is the slider.
                    missionErrors = await module.beforeMission?.(page);
                    const { mission, difficulty, timestamp, gameId } = module;
                    const speed = await toMission(page, { mission, difficulty, timestamp, gameId, frame: module.frame ?? true });
                    if (timestamp !== undefined || gameId !== undefined) {
                        const actual = await page.evaluate(() => {
                            const game = window.__ra2debug.game;
                            return { timestamp: game.startTimestamp, gameId: game.id };
                        });
                        log(`  timestamp=${actual.timestamp} gameId=${actual.gameId}`);
                        if (timestamp !== undefined && actual.timestamp !== timestamp) {
                            throw new Error(`mission timestamp mismatch: expected ${timestamp}, got ${actual.timestamp}`);
                        }
                        if (gameId !== undefined && actual.gameId !== gameId) {
                            throw new Error(`mission game ID mismatch: expected ${gameId}, got ${actual.gameId}`);
                        }
                    }
                    log(`  mission ${module.mission} running at speed ${config.gameSpeed}`
                        + ` (gameOpts ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
                }
            }
            booted = true;
            inner = await page.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]);
            const placed = await page.evaluate(() => [window.screenX, window.screenY]);
            log(`  window at ${placed.join(',')}, inner ${inner.join('x')}`);
            actionMark.at = null;
            runAt = Date.now();
            takeFailures();
            await runWithWallLimit(guarded(module), { page, context, missionErrors, config, expect, table, section, log, sample, launch }, closeContext);
            ran = true;
        } catch (error) {
            const noWebgl = NO_WEBGL.test(String(error));
            if (!booted && (noWebgl || BROWSER_DIED.test(String(error))) && attempt < BOOTS - 1) {
                log(`  (the browser ${noWebgl ? 'has no WebGL' : 'died before the scenario started'}; booting it once more)`);
                reboot = true;
            } else {
                failure = error;
            }
        }
        endAt = Date.now();
        // The recorders stop while the page is still there, so the last chunk
        // reaches Node before the close tears the page down.
        if (audio) await audio.flush(page, { log });
        // Both ends of the close go to saveVideo: the video file ends somewhere
        // between them, and it logs the span and places the cut on one of them.
        const closing = Date.now();
        await closeContext(context, { log });
        const closedAt = Date.now();
        if (closedAt - closing > 5000) log(`  (the browser took ${((closedAt - closing) / 1000).toFixed(1)} s to close)`);
        const recording = await saveVideo(video, name, {
            log, inner, size: windowSize, closing, closedAt, audio, actionAt: actionMark.at ?? runAt, endAt,
        });
        if (recording) recordings.push(recording.file);
        // A scenario that asserts on the saved recording (its audio track, say)
        // does it here, after the save and before the verdict. `recording` is
        // null when the run did not record.
        if (ran && module.afterRecording) {
            try {
                await module.afterRecording({ recording, config, expect, table, section, log });
            } catch (error) {
                failure = error;
            }
        }
        // After the settle: Chromium holds its files for a moment past close().
        await settle(config.settleBetweenMs);
        await dedupeAfter(profilesOf(module));
        if (reboot) continue;
        return conclude(name, failure);
    }
    console.log(`=== ${name}: FAIL — the browser did not survive two boots`);
    return false;
}

const argv = process.argv.slice(2);

if (argv.includes('--help') || argv.includes('-h')) {
    console.log(`usage: bun run e2e [--list] [scenario ...]

Runs live scenarios against a dev server on E2E_PORT (default ${config.port}).
No argument runs every scenario, one browser at a time.

env: E2E_PORT E2E_HOST E2E_DSF E2E_WINDOW E2E_WINDOW_POS E2E_HEADLESS E2E_SAMPLE_MS
     E2E_GAME_SPEED E2E_ZOOM E2E_VIDEO E2E_FFMPEG E2E_OUT_DIR E2E_BOOT_TIMEOUT_MS
     E2E_CLOSE_TIMEOUT_MS E2E_SETTLE_BETWEEN_MS E2E_PROFILES_DIR E2E_PROFILE
     E2E_SEED_STALL_MS E2E_MIN_SERVE_MBPS E2E_GAMERES_DIR E2E_KEEP_GOING
     E2E_STAGING (enforce by default | report)
     E2E_PRUNE (on|dry|off) E2E_BLOBS_DIR E2E_DISABLE_WEBGL`);
    process.exit(0);
}

const all = discover();

if (argv.includes('--list')) {
    for (const entry of await Promise.all(all.map(load))) {
        console.log(`${entry.name.padEnd(24)} ${entry.module.description}`);
    }
    process.exit(0);
}

const wanted = argv.filter((arg) => !arg.startsWith('-'));
const unknown = wanted.filter((name) => !all.some((entry) => entry.name === name));
if (unknown.length) {
    console.error(`unknown scenario(s): ${unknown.join(', ')}`);
    console.error(`known: ${all.map((entry) => entry.name).join(', ')}`);
    process.exit(2);
}

const selected = wanted.length ? all.filter((entry) => wanted.includes(entry.name)) : all;

console.log(`e2e: ${selected.length} scenario(s) against ${pageUrl('')} `
    + `(dsf=${config.dsf ?? 'os'}, window=${config.window}, headless=${config.headless}, `
    + `speed=${config.gameSpeed})`);

if (!(await serverIsUp())) {
    console.error(`\nNo dev server on ${pageUrl('')}.`);
    console.error('Start one from redalert2/ (detached, stdout to a file) and re-run:\n');
    console.error(`  ${serverCommand()}\n`);
    console.error('Port 4000 is the operator\'s server; pick your own with E2E_PORT.');
    process.exit(1);
}

/**
 * What the dev server actually serves `/gameres/` at, in MB/s.
 *
 * Not a nicety: a vite whose watcher is choking (the profile store used to sit
 * unignored inside its root) keeps answering every request and just goes 100x
 * slower, so the only symptom reaching the runner was every cold profile timing
 * out mid-seed. Measured 2026-09-21: healthy 250-370 MB/s, choking 1.67-3.75.
 * The probe file is the biggest one under 20 MB, read from the manifest rather
 * than hardcoded, so it costs a fraction of a second when the server is well.
 */
async function serveRate() {
    const manifest = await (await fetch(`${pageUrl('')}gameres/manifest.json`)).json();
    const probe = manifest.files
        .filter((file) => file.size < 20 * 1024 * 1024)
        .sort((a, b) => b.size - a.size)[0];
    if (!probe) return null;
    // Time the SECOND read. The first one carries a cold connection and the
    // server's first touch of the file, which measured 1.12 s against a server
    // that then did the same 17.8 MB in 0.055 s -- a 20x error, right across the
    // threshold, in the direction that stops a healthy run.
    const url = `${pageUrl('')}gameres/${probe.path}`;
    await (await fetch(url)).arrayBuffer();
    const started = Date.now();
    const body = await (await fetch(url)).arrayBuffer();
    const seconds = (Date.now() - started) / 1000;
    return { path: probe.path, mb: body.byteLength / 1048576, mbps: body.byteLength / 1048576 / seconds, seconds };
}

const rate = await serveRate().catch((error) => {
    log(`  (could not measure the server's throughput: ${String(error).slice(0, 160)})`);
    return null;
});
if (rate) {
    console.log(`server: ${rate.mbps.toFixed(0)} MB/s on /gameres/`
        + ` (${rate.mb.toFixed(1)} MB in ${rate.seconds.toFixed(2)} s)`);
    if (rate.mbps < config.minServeMbps) {
        console.error(`\nThe dev server serves /gameres/ at ${rate.mbps.toFixed(1)} MB/s,`
            + ` under the ${config.minServeMbps} MB/s floor (E2E_MIN_SERVE_MBPS).`);
        const seedSeconds = Math.round(720 / rate.mbps);
        console.error(`At that rate the 720 MB OPFS seed alone takes ${seedSeconds} s`
            + (seedSeconds * 1000 > config.bootTimeoutMs
                ? `, past E2E_BOOT_TIMEOUT_MS (${config.bootTimeoutMs} ms): every cold profile times out mid-seed.`
                : `, and the boot on top of it is what E2E_BOOT_TIMEOUT_MS (${config.bootTimeoutMs} ms) has to cover.`));
        console.error('Restart it — a long-lived dev server degrades, and one watching the profile store');
        console.error('degrades permanently:\n');
        console.error(`  ${serverCommand()}\n`);
        process.exit(1);
    }
}

/**
 * Rotate the profile stores and drop unlinked blobs before the first scenario
 * (AC-7, AC-8, AC-14). The profiles this run will use are spared whatever their
 * age, so the import below is only to read the scenarios' `profile`/`profiles`
 * exports; one that fails to import is reported by the loop that follows.
 */
async function rotateStores() {
    const keep = new Set([config.profile]);
    for (const entry of selected) {
        try {
            for (const name of profilesOf((await load(entry)).module)) keep.add(name);
        } catch {
            // Reported as FAILED TO LOAD by the scenario loop, with the stack.
        }
    }
    log(`profiles: ${config.profilesDir} (E2E_PRUNE=${config.prune}, blobs ${config.blobsDir})`);
    try {
        pruneStores({ keepProfiles: [...keep].map((name) => profileDir(name)), log });
        gcBlobs({ log });
    } catch (error) {
        log(`  (profile rotation failed: ${String(error?.stack ?? error).slice(0, 300)})`);
    }
}

await rotateStores();

const failed = [];
for (const entry of selected) {
    // A scenario that does not even import used to throw straight out of this loop,
    // so one unparseable file killed the whole sweep: every scenario after it was
    // skipped and the summary never printed. Measured 2026-09-20 - a duplicate
    // `const` in slave-miner-relocation-cancel took superweapon-cursors down with
    // it, and the run read as a crash rather than as one red scenario.
    let loaded;
    try {
        loaded = await load(entry);
    } catch (error) {
        log(`\n=== ${entry.name}: FAILED TO LOAD`);
        log(`  ${error?.stack ?? error}`);
        failed.push(entry.name);
        continue;
    }
    const ok = await runScenario(loaded);
    if (!ok) failed.push(entry.name);
}

console.log(`\ne2e: ${selected.length - failed.length}/${selected.length} passed`
    + (failed.length ? `, failed: ${failed.join(', ')}` : ''));
if (recordings.length) {
    console.log(`recordings (${recordings.length}):`);
    for (const file of recordings) console.log(`  ${file}`);
}
stagingSummary();
process.exit(failed.length ? 1 : 0);
