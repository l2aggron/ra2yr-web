// Runtime knobs for the live scenarios. Nothing here is a per-session constant:
// every value comes from the environment so the same scenario runs against any
// agent's dev server, on any display scale, headed or headless.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { runExpired } from './wallLimit.mjs';

const num = (value, fallback) =>
    value === undefined || value === '' ? fallback : Number(value);
const bool = (value) => /^(1|true|yes|on)$/i.test(value ?? '');

const e2eDir = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const repoRoot = path.resolve(e2eDir, '..', '..');

/**
 * Where recordings go: the MAIN checkout's `e2e/out`, from whichever worktree
 * the run happens in.
 *
 * Scenario work happens on branches in throwaway worktrees, and `out/` is
 * gitignored, so a recording written beside its scenario never reaches the tree
 * the operator watches - and dies with the worktree. That is not hypothetical:
 * removing a worktree on 2026-09-04 took a set of recordings with it, and a
 * second set sat unnoticed for an hour because nobody was looking in the right
 * directory.
 *
 * `git rev-parse --git-common-dir` resolves to the main checkout's `.git` from
 * anywhere, a linked worktree included, so the same relative path under the main
 * root is one collection point. Filenames already carry the scenario name and a
 * timestamp, so concurrent worktrees do not collide. Running in the main tree
 * resolves to exactly the directory it always did.
 *
 * `E2E_OUT_DIR` still wins, for a run that deliberately wants its own directory.
 */
function mainRepoRoot() {
    let commonDir;
    try {
        commonDir = execFileSync(
            'git',
            ['rev-parse', '--path-format=absolute', '--git-common-dir'],
            { cwd: e2eDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
        ).trim();
    } catch (error) {
        // No git on PATH, or not a checkout. Say so rather than quietly
        // scattering recordings - being findable is this function's whole job.
        console.warn(`[e2e/config] git could not locate the main worktree (${error.message}); using this tree's own e2e/`);
        return null;
    }
    if (!commonDir) {
        console.warn("[e2e/config] git returned no common dir; using this tree's own e2e/");
        return null;
    }
    return path.dirname(commonDir);
}

const mainRoot = mainRepoRoot();
// This tree's own layout mirrored under the main root rather than a hardcoded
// `redalert2/e2e`, so moving the app inside the repo cannot break it. Running in
// the main tree resolves to exactly `e2eDir`.
const mainE2eDir = mainRoot ? path.join(mainRoot, path.relative(repoRoot, e2eDir)) : e2eDir;

function sharedOutDir() {
    return path.join(mainE2eDir, 'out');
}

/**
 * Where the lane wrappers keep their state: the same rule as
 * scripts/e2e/e2e_state.py `wt_root()` -- `E2E_WT_ROOT`, else the
 * `ra2yr-web-wt/` this tree sits in, else the one beside it.
 */
function stateRoot() {
    if (process.env.E2E_WT_ROOT) return path.resolve(process.env.E2E_WT_ROOT);
    const parent = path.dirname(repoRoot);
    return path.basename(parent) === 'ra2yr-web-wt' ? parent : path.join(parent, 'ra2yr-web-wt');
}

/**
 * The hard-link blob store of OPFS files (profileStore.mjs `dedupeProfile`).
 *
 * ONE store for every tree on the volume, in the MAIN tree's e2e/ (located
 * through `git --git-common-dir`, as the recordings are): a blob is shared by
 * every profile that links to it, so a store per worktree would hold a copy per
 * worktree again, and would die with the worktree while its profiles live on.
 * `E2E_BLOBS_DIR` overrides it, but only with a directory named `.opfs-blobs`:
 * the store is a place `gcBlobs` deletes from, and an override pointing
 * anywhere else is refused rather than trusted.
 */
function blobsDir() {
    const fallback = path.join(mainE2eDir, '.opfs-blobs');
    const forced = process.env.E2E_BLOBS_DIR;
    if (!forced) return fallback;
    if (path.basename(path.resolve(forced)) !== '.opfs-blobs') {
        console.warn(`[e2e/config] E2E_BLOBS_DIR=${forced} is not named .opfs-blobs; using ${fallback}`);
        return fallback;
    }
    return path.resolve(forced);
}

function pruneMode() {
    const mode = (process.env.E2E_PRUNE || 'on').toLowerCase();
    if (['on', 'dry', 'off'].includes(mode)) return mode;
    console.warn(`[e2e/config] E2E_PRUNE must be on, dry or off; got ${process.env.E2E_PRUNE}, using dry`);
    return 'dry';
}

let keepGoing = bool(process.env.E2E_KEEP_GOING);
export const config = {
    wallLimitMinutes: num(process.env.E2E_WALL_LIMIT_MIN, 20),
    // 127.0.0.1, not `localhost`: on Windows the name resolves to ::1 first,
    // while vite binds IPv4 only — the probe then reports "no dev server" at a
    // URL a browser opens fine. `hostCandidates` below is the fallback for the
    // reverse case (a server bound to ::1 only).
    host: process.env.E2E_HOST ?? '127.0.0.1',
    port: num(process.env.E2E_PORT, 4060),
    // --force-device-scale-factor; unset means "whatever the OS says"
    dsf: process.env.E2E_DSF ? Number(process.env.E2E_DSF) : null,
    window: process.env.E2E_WINDOW ?? '1366,768',
    // Where the window goes: `secondary` (default) puts it on the first
    // non-primary screen so the run does not sit on top of whatever the
    // operator is doing (falls back to the primary, and says so, when there
    // is only one); `primary`; or an explicit `x,y`.
    windowPos: process.env.E2E_WINDOW_POS ?? 'secondary',
    headless: bool(process.env.E2E_HEADLESS),
    // Persistent profiles keep the OPFS seed of gameres-export between runs
    // (?shell=1 reseeds from scratch otherwise, ~26 s per run on a healthy server).
    profilesDir: process.env.E2E_PROFILES_DIR ?? path.join(e2eDir, '.profiles'),
    // ONE profile for every scenario that does not ask for its own.
    //
    // It used to be one per scenario, which meant 42 full copies of the 720 MB
    // bundle in OPFS: measured 2026-09-20, `.profiles` held 46.8 GB in 120 393
    // files, most of them half-seeded. Nothing wanted that isolation -- the
    // scenarios read a profile for its SEED, and the one that genuinely needs a
    // private profile (browser-zoom-invariance writes a zoom level into it and
    // wipes it every run) already names its own. What the seed is bound to is the
    // ORIGIN, not the scenario: changing E2E_PORT invalidates every profile's
    // OPFS, so a run on another port pays the seed again whatever this says.
    //
    // A Chromium locks its profile directory, so concurrent runs need their own:
    // that is what E2E_PROFILES_DIR is for (one per worktree), not a name per
    // scenario.
    profile: process.env.E2E_PROFILE || 'shared',
    // Profile rotation and OPFS dedupe (profileStore.mjs, AC-7/8/11/14).
    // E2E_PRUNE: `on` deletes idle stores and profiles and unlinked blobs before
    // a run, `dry` only logs what it would delete, `off` skips both.
    prune: pruneMode(),
    blobsDir: blobsDir(),
    mainE2eDir,
    stateRoot: stateRoot(),
    // The player's country, as the INDEX the lobby saves (`_r_lastCountry`).
    //
    // `PregameController.initOptions` falls back to RANDOM_COUNTRY_ID when
    // nothing is saved, so a profile with no memory of a country picks a
    // different side every run -- measured 2026-09-21: the same start tile
    // booted SMCV 8 times, AMCV 7 and PCV once across one sweep. Harmless so
    // far (all 43 scenarios were written side-independent, and none of the
    // sweep's failures tracked the side), but a reproducible harness does not
    // leave a die rolling: the index is written during the profile reset, so
    // every run gets the same side unless a scenario says otherwise.
    //
    // An index, not a name, because initOptions reads it BEFORE a lobby exists
    // to resolve a name against -- it only validates `index < countries.length`,
    // so 0 is always valid. `toSkirmish` logs the name it resolved to, so the
    // run states which side it played rather than leaving it to be inferred.
    country: process.env.E2E_COUNTRY ?? '0',
    // Boot from a cold profile has to unpack the game resources into OPFS --
    // a minute on a quiet machine, several when the disk is busy. Bounded so a
    // boot that is never going to happen ends as a failed scenario rather than
    // a browser window nobody closed, and `toMenu` prints its progress every
    // 30 s so a slow one is explained while it is still waiting.
    bootTimeoutMs: num(process.env.E2E_BOOT_TIMEOUT_MS, 300_000),
    // How long the OPFS seed may copy nothing at all before the boot is called
    // stuck. This is the number that separates a hang from a slow seed: the seed
    // publishes a byte counter (window.__ra2seed) that advances chunk by chunk, so
    // even the 269 MB ra2.mix keeps it moving -- 1-4 s per big file on a healthy
    // server. Standing still for this long is not slowness, and saying so beats
    // waiting out bootTimeoutMs with nothing to report.
    seedStallMs: num(process.env.E2E_SEED_STALL_MS, 45_000),
    // The floor the dev server has to clear on /gameres/ before a sweep starts.
    // A healthy vite serves it at 250-370 MB/s; one whose watcher is choking on
    // the profile store served the same file at 1.67-3.75 MB/s, which turns the
    // 720 MB seed into 7-12 minutes and times out every cold profile. Two orders
    // of magnitude apart, so the threshold does not have to be delicate.
    minServeMbps: num(process.env.E2E_MIN_SERVE_MBPS, 30),
    // Playwright's context.close() has no timeout of its own, and a Chromium
    // that refuses to exit then stops the whole run dead.
    closeTimeoutMs: num(process.env.E2E_CLOSE_TIMEOUT_MS, 30_000),
    // A Chromium keeps its profile and its GPU process for a moment after
    // close() returns; launching the next scenario into that moment produces a
    // browser that starts and dies, which surfaces as a closed target on the
    // next scenario's first navigation. Measured: back-to-back scenarios failed
    // this way roughly one run in three, and never when run singly.
    settleBetweenMs: num(process.env.E2E_SETTLE_BETWEEN_MS, 5_000),
    // Game speed every scenario runs at: 6 is the speed network games use, the
    // skirmish lobby's own default is not. GameSpeed.computeGameSpeed turns it
    // into the tick multiplier the sim actually carries.
    gameSpeed: num(process.env.E2E_GAME_SPEED, 6),
    // The map the skirmish boots, as the map list names it (`bayopigs.map`;
    // an .mmx/.yro ships a .pkt whose section name, lowercased, plus `.map` is
    // the name -- MapManifest.fromIni). Unset: the scenario's own `map` export,
    // else whatever the profile's lobby remembers (`_r_lastMap`) or the first
    // Battle map -- the scenarios that do not care keep that.
    map: process.env.E2E_MAP || null,
    // The local player's start position in the skirmish lobby, 1-based as the
    // lobby's Start column shows it. Unset: the lobby's default (random), so a
    // scenario whose staging depends on the terrain around the start can be
    // reproduced at the start that went red.
    startPos: process.env.E2E_START_POS ? Number(process.env.E2E_START_POS) : null,
    // Camera zoom the game is framed at from its first frame (CameraZoom.MAX_ZOOM
    // is 2); a scenario that measures the zoom itself exports `frame = false`.
    zoom: num(process.env.E2E_ZOOM, 2),
    // Sampling period the scenarios use unless they override it.
    sampleMs: num(process.env.E2E_SAMPLE_MS, 1000),
    // Record each scenario's browser to a .webm (Playwright's recordVideo).
    // `1` keeps the cut: from the scenario's action marker, cropped to the
    // canvas; `raw` keeps the uncut recording as well, for when the cut is
    // in doubt.
    video: bool(process.env.E2E_VIDEO) || /^raw$/i.test(process.env.E2E_VIDEO ?? ''),
    videoRaw: /^raw$/i.test(process.env.E2E_VIDEO ?? ''),
    // The ffmpeg that cuts and crops the recording; Playwright ships one too
    // (ms-playwright/ffmpeg-*/ffmpeg-win64.exe) if PATH has none.
    ffmpeg: process.env.E2E_FFMPEG ?? 'ffmpeg',
    outDir: process.env.E2E_OUT_DIR ?? sharedOutDir(),
    // A failed `expect` is recorded and the scenario carries on; the runner then
    // fails it with every failed label. One run per mechanism break, not per AC.
    // Direct report helpers must also stop collecting failures after timeout.
    get keepGoing() { return keepGoing && !runExpired(); },
    set keepGoing(value) { keepGoing = value; },
    // Starts Chromium without WebGL, to exercise the runner's fail-fast on it.
    disableWebgl: bool(process.env.E2E_DISABLE_WEBGL),
    // Only used to print the dev-server command when the port does not answer.
    gameresDir: process.env.E2E_GAMERES_DIR ?? path.join(repoRoot, 'gameres-export'),
    repoRoot,
    e2eDir,
};

export const pageUrl = (query = '?shell=1', host = config.host) =>
    `http://${host}:${config.port}/${query}` +
    (query.startsWith('?') && !query.includes('movies=') ? '&movies=0' : '');

/** Hosts the probe tries, in order, when E2E_HOST was not set explicitly. */
export const hostCandidates = () =>
    (process.env.E2E_HOST ? [process.env.E2E_HOST] : ['127.0.0.1', '[::1]', 'localhost']);

/** Pin the host the probe found, so every later pageUrl() uses it. */
export const useHost = (host) => { config.host = host; };

export const serverCommand = () =>
    `RA2_HTTP=1 RA2_GAMERES_DIR="${config.gameresDir}" bun --bun vite --port ${config.port}`;
