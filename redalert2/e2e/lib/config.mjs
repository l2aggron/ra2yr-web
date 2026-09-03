// Runtime knobs for the live scenarios. Nothing here is a per-session constant:
// every value comes from the environment so the same scenario runs against any
// agent's dev server, on any display scale, headed or headless.
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const num = (value, fallback) =>
    value === undefined || value === '' ? fallback : Number(value);
const bool = (value) => /^(1|true|yes|on)$/i.test(value ?? '');

const e2eDir = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const repoRoot = path.resolve(e2eDir, '..', '..');

export const config = {
    host: process.env.E2E_HOST ?? 'localhost',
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
    // (?shell=1 reseeds from scratch otherwise, ~1 min per run).
    profilesDir: process.env.E2E_PROFILES_DIR ?? path.join(e2eDir, '.profiles'),
    // Boot from a cold profile has to unpack the game resources into OPFS --
    // a minute on a quiet machine, several when the disk is busy. Bounded so a
    // boot that is never going to happen ends as a failed scenario rather than
    // a browser window nobody closed, and `toMenu` prints its progress every
    // 30 s so a slow one is explained while it is still waiting.
    bootTimeoutMs: num(process.env.E2E_BOOT_TIMEOUT_MS, 300_000),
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
    outDir: process.env.E2E_OUT_DIR ?? path.join(e2eDir, 'out'),
    // Only used to print the dev-server command when the port does not answer.
    gameresDir: process.env.E2E_GAMERES_DIR ?? path.join(repoRoot, 'gameres-export'),
    repoRoot,
    e2eDir,
};

export const pageUrl = (query = '?shell=1') =>
    `http://${config.host}:${config.port}/${query}`;

export const serverCommand = () =>
    `RA2_HTTP=1 RA2_GAMERES_DIR="${config.gameresDir}" bun --bun vite --port ${config.port}`;
