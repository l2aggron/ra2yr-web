// The premise behind the in-app HUD scale: the browser's own page zoom CANNOT
// drive a Native layout, and the OS display scale cannot be recovered from the
// DOM to work around that.
//
// Native measures the logical viewport in DEVICE pixels -- `innerWidth x
// devicePixelRatio` -- and page zoom moves those two by exactly reciprocal
// factors, so the product never changes. Every other window/screen metric is
// either device-independent (invariant under zoom) or CSS (proportional to
// 1/zoom), and only `devicePixelRatio` carries the product `osScale x zoom`, so
// no pair of them separates the two. If this scenario ever fails, a design that
// anchors the layout to the OS scale becomes possible and the in-app HUD scale
// can be reconsidered.
//
// Real page zoom is driven the only way it can be from Playwright: by writing
// Chromium's per-host zoom level into the profile before launch. Synthetic
// Ctrl+wheel never reaches the browser's zoom, and `Emulation.setPageScaleFactor`
// is PINCH zoom (it moves `visualViewport.scale` and nothing else). The level is
// read at launch, so each zoom needs its own browser -- hence `boot: 'self'`.
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as e2eConfig, pageUrl } from '../lib/config.mjs';
import { closeContext } from '../lib/browser.mjs';
import { profileDir } from '../lib/profileStore.mjs';
import { expectClose } from '../lib/report.mjs';

export const description =
    'Page zoom moves devicePixelRatio and innerWidth reciprocally, so a Native layout cannot see it';

export const boot = 'self';

const PROFILE = 'browser-zoom-invariance';
// The runner dedupes the OPFS of the profiles a `boot: 'self'` scenario declares.
export const profiles = [PROFILE];
const ZOOMS = [1, 1.25, 1.5, 0.8];
// Chromium stores a zoom FACTOR as log(factor) / log(1.2).
const zoomLevel = (factor) => Math.log(factor) / Math.log(1.2);

function writeZoom(factor) {
    const prefs = resolve(profileDir(PROFILE), 'Default', 'Preferences');
    if (!existsSync(prefs)) return false;
    const data = JSON.parse(readFileSync(prefs, 'utf-8'));
    data.partition = data.partition ?? {};
    // Keyed by the host this run will NAVIGATE to, not by a fixed name.
    // Chromium's per-host zoom is keyed by the host string, and `localhost` and
    // `127.0.0.1` are two different keys: this was hardcoded to `localhost`
    // when config.host still defaulted to it, and d0b19ad7 (2026-09-05) moved
    // the default to `127.0.0.1` so the probe would find a server whatever
    // localhost resolved to. From that commit the zoom was written under a host
    // the scenario never opened, so no zoom was ever applied and the scenario
    // has been reporting `devicePixelRatio scales with the page zoom` as a
    // failure ever since -- a rotted scenario reading as a finding about the
    // engine.
    data.partition.per_host_zoom_levels = {
        x: { [e2eConfig.host]: { last_modified: '13431824062114040', zoom_level: zoomLevel(factor) } },
    };
    writeFileSync(prefs, JSON.stringify(data), 'utf-8');
    return true;
}

// Chromium holds a lock on the profile directory until its process is really
// gone, and a launch against a still-locked profile starts a browser that exits
// immediately -- the symptom is a closed target on the first navigation. Every
// close is followed by a settle, and a launch that lost the race is retried with
// a longer one rather than failing the run: how long the previous Chromium takes
// to die is machine load, not a fact about the page zoom.
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SETTLE_MS = 2500;
const ATTEMPTS = 3;

const read = (page) => page.evaluate(() => ({
    dpr: window.devicePixelRatio,
    inner: [window.innerWidth, window.innerHeight],
    outer: [window.outerWidth, window.outerHeight],
    screen: [screen.width, screen.height],
    avail: [screen.availWidth, screen.availHeight],
}));

/** One launch, one navigation, one read -- closing the browser whatever happens. */
async function launchAndRead(launch, log, attempt) {
    // record: false -- this one opens four browsers on a page that never boots
    // the game, so a recording of it would show four blank loading screens.
    const { context, page } = await launch({ profile: PROFILE, record: false });
    try {
        await page.goto(pageUrl(''), { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1500);
        return await read(page);
    } finally {
        // Bounded: this scenario measured a Chromium that took the profile with
        // it and never exited, which stopped the whole run rather than failing
        // this one.
        await closeContext(context, { log });
        await settle(SETTLE_MS + attempt * 2000);
    }
}

export async function run({ launch, expect, table, section, log }) {
    // A fresh profile each run: the whole point is a known starting zoom.
    const dir = profileDir(PROFILE);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });

    const rows = [];
    for (const zoom of ZOOMS) {
        // The first launch creates the Preferences file the zoom is written to,
        // so seed once before the measured runs.
        if (!writeZoom(zoom)) {
            await launchAndRead(launch, log, 0);
            expect(writeZoom(zoom),
                'the profile exposes a per-host zoom level to write');
        }
        let measured = null;
        let lastError = null;
        for (let attempt = 0; attempt < ATTEMPTS && !measured; attempt++) {
            try {
                measured = await launchAndRead(launch, log, attempt);
            } catch (error) {
                lastError = error;
                log(`  (zoom ${zoom}: launch attempt ${attempt + 1} lost the profile lock: `
                    + `${String(error).slice(0, 120)})`);
            }
        }
        if (!measured) throw lastError;
        rows.push({ zoom, ...measured });
    }
    table('  metrics per page zoom', rows, ['zoom', 'dpr', 'inner', 'outer', 'screen', 'avail']);

    section('expectations');
    const base = rows.find((row) => row.zoom === 1);
    expect(!!base, 'the unzoomed baseline was measured');

    for (const row of rows) {
        const tag = `zoom ${row.zoom}`;
        // The zoom really applied: dpr is the display scale times the zoom.
        expectClose(row.dpr / base.dpr, row.zoom, 1e-3,
            `${tag}: devicePixelRatio scales with the page zoom`);
        expectClose(base.inner[0] / row.inner[0], row.zoom, 2e-3,
            `${tag}: innerWidth scales with 1/zoom`);
        // ... and nothing else moves, so nothing else can reveal the zoom.
        for (const key of ['screen', 'avail', 'outer']) {
            expect(JSON.stringify(row[key]) === JSON.stringify(base[key]),
                `${tag}: ${key} is unchanged by page zoom`,
                { actual: row[key], base: base[key] });
        }
        // The consequence: a Native layout sees the same device box at any zoom.
        expectClose(row.inner[0] * row.dpr, base.inner[0] * base.dpr, 2,
            `${tag}: innerWidth x devicePixelRatio (the Native viewport) is invariant`);
        expectClose(row.inner[1] * row.dpr, base.inner[1] * base.dpr, 2,
            `${tag}: innerHeight x devicePixelRatio is invariant`);
    }
}
