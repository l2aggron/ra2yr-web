// Boots the app in Chromium and walks it to a running skirmish.
//
// Always the full Chromium with --use-angle=d3d11: the headless shell falls back to
// SwiftShader, which answers renderer questions (shadow maps, normalize(0))
// differently from the user's machine. Screenshots of the WebGL canvas come
// out black here, so scenarios read the scene graph and the sim, not pixels.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { installStaging } from './staging.mjs';
import { chromium } from 'playwright';
import { config, pageUrl } from './config.mjs';
import { profileDir } from './profileStore.mjs';
// The engine's own key, not a mirrored string, so a rename cannot desync the harness.
import { StorageKey } from '../../src/LocalPrefs.ts';
import { GeneralOptions } from '../../src/gui/screen/options/GeneralOptions.ts';
import { PreferredHostOpts } from '../../src/gui/screen/mainMenu/lobby/PreferredHostOpts.ts';
import { GameSpeed, panTo } from './game.mjs';
import {
    AUDIO_BINDING, AUDIO_MIME, AUDIO_TIMESLICE_MS, AudioCapture, CLOCK_MS, END_FLASH_MS, END_MARK_GAP_MS, MARKER, VIDEO_END_ANCHOR,
    VIDEO_END_PAD_MS, audioWindow, cutArgs, cutPlan, describeStream, fileZero, flashOnsets, installAudioTap,
    END_MARK_WINDOW_S, markedPlan, pickEndFlash, readFrameLevels, readMarkerOnsets, videoEndWall,
} from './audio.mjs';

/**
 * The working areas of the screens, as `{ primary, secondary }`, each
 * `{ x, y, width, height }` in logical pixels or null (no such screen, or this
 * is not Windows). `secondary` is the first non-primary screen.
 * Asked of the OS once per process: the answer costs a PowerShell start.
 */
let screens;
function findScreens(log) {
    if (screens !== undefined) return screens;
    screens = { primary: null, secondary: null };
    if (process.platform !== 'win32') {
        log('  (E2E_WINDOW_POS=secondary is only resolved on Windows; using the primary screen)');
        return screens;
    }
    const script = 'Add-Type -AssemblyName System.Windows.Forms; '
        + '[System.Windows.Forms.Screen]::AllScreens | ForEach-Object { '
        + '"$($_.Primary),$($_.WorkingArea.X),$($_.WorkingArea.Y),$($_.WorkingArea.Width),$($_.WorkingArea.Height)" }';
    const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
    for (const line of (result.stdout ?? '').trim().split(/\r?\n/)) {
        const match = /^(True|False),(-?\d+),(-?\d+),(\d+),(\d+)$/.exec(line.trim());
        if (!match) continue;
        const area = { x: +match[2], y: +match[3], width: +match[4], height: +match[5] };
        if (match[1] === 'True') screens.primary = screens.primary ?? area;
        else screens.secondary = screens.secondary ?? area;
    }
    if (result.error || result.status !== 0 || !screens.secondary) {
        const why = result.error?.message
            || (result.stderr ?? '').trim().slice(0, 120)
            || 'no non-primary screen';
        log(`  (could not place the window on a secondary screen: ${why}; using the primary)`);
    }
    return screens;
}

/**
 * The working area a window placed by `windowPos` (an E2E_WINDOW_POS value)
 * lands in: the secondary screen's for `secondary` (the primary's when there is
 * no second screen), the primary's for `primary`, null for an explicit `x,y`
 * or when the OS could not be asked. A scenario that opens several windows
 * reads it to lay them out side by side.
 */
export function screenArea(windowPos = config.windowPos, log = console.log) {
    if (/^-?\d+,-?\d+$/.test(windowPos)) return null;
    const found = findScreens(log);
    if (windowPos === 'primary') return found.primary;
    if (windowPos !== 'secondary') throw new Error(`E2E_WINDOW_POS must be secondary, primary or x,y; got ${windowPos}`);
    return found.secondary ?? found.primary;
}

/**
 * Where the window goes and how big it is: `position` for `--window-position`
 * and the `window` size that fits there. On the secondary screen a window
 * larger than the working area is shrunk to it (Chromium would otherwise let
 * it hang past the screen's edge), and the run says so. `offset` (`[dx, dy]`)
 * moves the window from the place `windowPos` resolves to, so two windows of
 * one run can stand side by side instead of on top of each other.
 */
function placeWindow(windowPos, window, log, offset = [0, 0]) {
    const [dx, dy] = offset;
    const at = (x, y) => `${x + dx},${y + dy}`;
    if (/^-?\d+,-?\d+$/.test(windowPos)) {
        const [x, y] = windowPos.split(',').map(Number);
        return { position: at(x, y), window };
    }
    if (windowPos === 'primary') return { position: at(0, 0), window };
    if (windowPos !== 'secondary') throw new Error(`E2E_WINDOW_POS must be secondary, primary or x,y; got ${windowPos}`);
    const screen = findScreens(log).secondary;
    if (!screen) return { position: at(0, 0), window };
    const [width, height] = window.split(',').map(Number);
    const fitted = `${Math.min(width, screen.width)},${Math.min(height, screen.height)}`;
    if (fitted !== window) {
        log(`  (window ${window} shrunk to ${fitted}, the secondary screen's working area)`);
    }
    return { position: at(screen.x, screen.y), window: fitted };
}

/**
 * Chromium flags that keep a page's timers and frames running while its window
 * is covered or not focused. Two game windows of one run (a LAN match) would
 * otherwise throttle each other: Chromium's occlusion tracking marks a covered
 * window hidden, and `GameAnimationLoop` drops a hidden page to one background
 * frame per second, which stalls the lockstep peer waiting on it.
 */
export const KEEP_RUNNING_ARGS = [
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
];

/** The renderer's own message (Renderer.ts) when Chromium gives it no WebGL context. */
export const NO_WEBGL = /Failed to initialize WebGL renderer/;
/** Run one pass of a `boot: 'self'` scenario, once more when Chromium gave it no WebGL; the runner retries only its own boots. */
export async function retryNoWebgl(pass) {
    try {
        return await pass();
    } catch (error) {
        if (!NO_WEBGL.test(String(error))) throw error;
        console.log('  (the browser has no WebGL; running this pass once more)');
        return pass();
    }
}
/** Pages that threw it: such a page never reaches the menu, see `waitForShell`. */
const pagesWithoutWebgl = new WeakSet();

/**
 * Launch a persistent-profile Chromium. The profile keeps the OPFS copy of
 * gameres-export seeded by ?shell=1, so only the first run pays the ~1 min.
 *
 * `window` and `dsf` default to the environment (E2E_WINDOW / E2E_DSF); a
 * `boot: 'self'` scenario overrides them per launch, which is the only way to
 * measure a layout across display scales or window sizes in one run.
 *
 * A recorded launch also returns `audio`, the `AudioCapture` of the page's
 * audio tap (lib/audio.mjs); an unrecorded one returns `audio: null` and
 * installs no tap.
 *
 * `windowPos` (an E2E_WINDOW_POS value, default the environment's) and
 * `windowOffset` (`[dx, dy]` from that place) position this one window;
 * `extraArgs` are added to the Chromium command line (`KEEP_RUNNING_ARGS` for
 * several game windows at once).
 */
export async function launch({
    profile = 'default', country = config.country, log = null, window = config.window, dsf = config.dsf,
    record = true, attempts = 3, resetState = true, freshOptions = false, edition = 'yr',
    windowPos = config.windowPos, windowOffset = [0, 0], extraArgs = [],
} = {}) {
    // `<name>-<port>`: one profile holds the OPFS copy of one origin (AC-9).
    const userDataDir = profileDir(profile);
    fs.mkdirSync(userDataDir, { recursive: true });
    const placed = placeWindow(windowPos, window, console.log, windowOffset);
    const args = [
        `--window-size=${placed.window}`,
        `--window-position=${placed.position}`,
        '--use-angle=d3d11',
        // Cap the HTTP disk cache to nothing (AC-10). The seed downloads the whole
        // 721 MB bundle into OPFS, and the cache kept a second 150-300 MB copy of
        // the same responses in every profile (measured 2026-12-01); nothing reads
        // it back, since a seeded profile never fetches /gameres/ again.
        //
        // 1 byte, not 1 MB: the cap only refuses entries above 1/8 of it, and the
        // eviction that should hold the rest under it did not run within a
        // session. Measured 2026-12-01 on a scratch server (one 40 MB file plus
        // 200 of 100 KB): 1 MB left 21.1 MB in Default/Cache, 64 KB left 1.6 MB,
        // 1 byte 0.6 MB (the empty index); a seeded game profile at 1 MB held 25.8 MB.
        // The dev server is local, so refetching a module costs nothing.
        '--disk-cache-size=1',
    ];
    if (dsf) args.push(`--force-device-scale-factor=${dsf}`);
    if (config.disableWebgl) args.push('--disable-3d-apis');
    args.push(...extraArgs);
    const [videoWidth, videoHeight] = placed.window.split(',').map(Number);
    const recordVideo = config.video && record
        ? { dir: path.join(config.outDir, profile), size: { width: videoWidth, height: videoHeight } }
        : undefined;

    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
        // Inside the retry, not above it: a Chromium that loses the race for the
        // profile lock can die before launchPersistentContext returns, and that
        // throw used to walk straight out of the retry loop it was written for.
        // Measured 2026-09-21 - browser-zoom-invariance, which wipes its profile
        // and opens four browsers back to back, failed a whole run on
        // "persistentContext: Target page, context or browser has been closed"
        // without a single retry.
        let context;
        let page;
        let audio = null;
        try {
            context = await chromium.launchPersistentContext(userDataDir, {
                headless: config.headless,
                // The full Chromium without a window draws on the GPU; the default
                // headless shell falls back to SwiftShader.
                ...(config.headless ? { channel: 'chromium' } : {}),
                viewport: null,
                args,
                ...(recordVideo ? { recordVideo } : {}),
                ...(config.headless ? {} : { ignoreDefaultArgs: ['--headless'] }),
            });
            page = context.pages()[0] ?? (await context.newPage());
            // The audio tap rides with the recording and only with it (AC-22):
            // with video off the page keeps the AudioContext it always had.
            if (recordVideo) {
                audio = new AudioCapture();
                const capture = audio;
                await context.exposeBinding(AUDIO_BINDING, (_source, message) => capture.receive(message));
                await context.addInitScript(installAudioTap,
                    {
                        binding: AUDIO_BINDING, timesliceMs: AUDIO_TIMESLICE_MS, mimeType: AUDIO_MIME,
                        markerHz: MARKER.hz, markerS: MARKER.seconds, markerGain: MARKER.gain,
                        clockMs: CLOCK_MS, flashMs: END_FLASH_MS, markGapMs: END_MARK_GAP_MS,
                    });
            }
        } catch (error) {
            lastError = error;
            console.log(`  (launch attempt ${attempt + 1} never opened a context: `
                + `${String(error).slice(0, 120)})`);
            if (context) await closeContext(context);
            await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
            continue;
        }
        try {
            // Prove the browser is really up before handing it over. A Chromium
            // that lost the race for the profile lock -- the previous scenario's
            // process has not finished dying -- starts and exits immediately,
            // and the only symptom is a closed target on the scenario's first
            // navigation, which reads as a defect in the scenario.
            await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 15_000 });
            await page.evaluate(() => 1);
            if (resetState) await resetProfileState(page, country, freshOptions);
            if (edition !== null) {
                await context.addInitScript(([key, value]) => {
                    if (location.origin !== 'null' && localStorage.getItem(key) === null) localStorage.setItem(key, value);
                }, [StorageKey.Edition, edition]);
            }
        } catch (error) {
            lastError = error;
            console.log(`  (launch attempt ${attempt + 1} did not come up: `
                + `${String(error).slice(0, 120)})`);
            await closeContext(context);
            await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
            continue;
        }
        if (log) {
            page.on('console', (message) => {
                const text = message.text();
                if (!text.startsWith('[staging] ') && log.test(text)) console.log('  [page]', text.slice(0, 400));
            });
        }
        page.on('pageerror', (error) => {
            console.log('  [pageerror]', String(error).slice(0, 300));
            if (NO_WEBGL.test(String(error))) pagesWithoutWebgl.add(page);
        });
        return { context, page, video: page.video() ?? null, windowSize: placed.window, audio };
    }
    throw lastError;
}

/**
 * Clear the profile's localStorage, so every scenario starts from the same
 * lobby state, and only the OPFS seed survives from the run before.
 *
 * Only 9 of 43 scenarios declare a `map`; the rest open on whatever
 * `_r_lastMap` remembers, else the first Battle map (`PregameController.
 * initOptions`). With a profile per scenario that was harmless-ish -- a fresh
 * profile meant the first Battle map. Sharing one profile made it the PREVIOUS
 * scenario's map, and the sweep of 2026-09-21 01:00 caught it immediately:
 * boris-airstrike, which had passed the night before, opened on a map where its
 * MCV sat at 136,218 and reported `maxPlanes: 0`.
 *
 * Clearing restores the fresh-profile default for every scenario, every run,
 * whichever order they ran in -- which is stronger than what the per-scenario
 * profiles gave, since those remembered across runs too. A scenario that needs
 * a particular map says so (`export const map`); a scenario that needs to keep
 * state across launches passes `resetState: false`.
 *
 * Done on a page of the same ORIGIN that is not the app: `/gameres/manifest.json`
 * is served by the dev middleware and boots nothing, so the clear lands before
 * anything has read a preference.
 */
async function resetProfileState(page, country, freshOptions) {
    await page.goto(pageUrl('gameres/manifest.json'), { waitUntil: 'domcontentloaded', timeout: 15_000 });
    // The retail lobby defaults are 10 start units and crates. A stage needs neither: the units take cells
    // the spawn helpers want and shoot at the props.
    const hostOpts = Object.assign(new PreferredHostOpts(), { gameSpeed: 5, unitCount: 0, cratesAppear: false }).serialize();
    // Most scenarios measure a 1:1 picture. Only first-launch scenarios need the new defaults.
    let options;
    if (!freshOptions) {
        const general = new GeneralOptions();
        general.graphics.useClassicSizes();
        general.graphics.resolution.value = { width: 1024, height: 768 };
        options = general.serialize();
    }
    await page.evaluate(([countryKey, country, optsKey, hostOpts, optionsKey, options, introKeys]) => {
        localStorage.clear();
        sessionStorage.clear();
        if (options !== undefined) localStorage.setItem(optionsKey, options);
        // Else every run waits out the whole intro film, 4 minutes (measured 2026-12-29). game-intro drops the mark itself.
        for (const key of introKeys) localStorage.setItem(key, 'true');
        // The default country IS a die roll (config.country says why).
        localStorage.setItem(countryKey, country);
        localStorage.setItem(optsKey, hostOpts);
    }, [StorageKey.LastPlayerCountry, String(country), StorageKey.PreferredGameOpts, hostOpts, StorageKey.Options, options,
        [StorageKey.IntroPlayed, StorageKey.IntroPlayedRa2]]);
}

/**
 * The crop that keeps the canvas and drops the band the window chrome leaves.
 *
 * Playwright records the page's viewport (`window.inner*`, the window minus
 * Chromium's own chrome) scaled to fit the requested size and padded below --
 * so a 1366x768 recording of a 1366,768 window holds a 1352x674 frame scaled
 * by 1.0104 over a grey band. It never scales up past the page's physical
 * pixels: at a display scale of 1 the page stays 1:1 (measured on the laptop,
 * 2026-12-27). libvpx wants even dimensions.
 */
export function canvasCrop(inner, size) {
    const [innerW, innerH, dpr = Infinity] = inner;
    const [width, height] = size.split(',').map(Number);
    const scale = Math.min(width / innerW, height / innerH, dpr);
    const even = (value) => Math.floor(value / 2) * 2;
    return `crop=${even(innerW * scale)}:${even(innerH * scale)}:0:0`;
}

// Margin before the action mark, so the footage opens on the framed, still
// scene rather than on the first movement. `frameOn` settles for longer than
// this after its pan, so the camera jump stays out of the cut.
const CUT_LEAD_S = 0.8;

/**
 * Of `raw`, keep `plan.duration` seconds starting `plan.seekFromEnd` seconds
 * before its end, cropped, as `target` -- with `audio` (`{ file, seek, tempo }`)
 * muxed in on the same clock.
 *
 * `plan` comes from the end mark when the page made one (`markedPlan`: the
 * white frame in the video, the beep in the audio, so both sit on marks inside
 * the media), else from the END of the file: the recording ends
 * around the context's close, a span the runner has a clock for (which end of
 * it is VIDEO_END_ANCHOR, measured by e2e-audio-sync), whereas its start
 * trails the launch by an unmeasured amount (the context comes up first, the
 * screencast attaches later -- a cut counted from the launch missed the first
 * second of the action). The recording is wall-clock paced (a 52.6 s run
 * gives a 52.56 s file), so seconds before the close are seconds before the
 * end. `duration` stops the footage where the scenario returned, so the seconds
 * the browser takes to close are not in it. Re-encodes, because a stream
 * copy can only cut on a keyframe.
 */
function cutRecording(raw, target, { plan, crop, audio, log }) {
    const result = spawnSync(config.ffmpeg, cutArgs({ raw, target, plan, crop, audio }), { encoding: 'utf8' });
    if (result.error) {
        log(`  (recording not cut: ${config.ffmpeg} did not run -- ${result.error.message}; `
            + 'set E2E_FFMPEG or put ffmpeg on PATH)');
        return false;
    }
    if (result.status !== 0) {
        log(`  (recording not cut${audio ? ' with its audio' : ''}: ${config.ffmpeg} exited ${result.status}: `
            + `${(result.stderr ?? '').trim().slice(0, 300)})`);
        return false;
    }
    return true;
}

/**
 * The end mark's white page in the raw video: the pts of its first frame,
 * searched in the file's last END_MARK_SEARCH_S (the mark goes up after the
 * scenario returned, so the last flash there is it). Null, logged, when the
 * page made no mark or no white frame is found.
 */
const END_MARK_SEARCH_S = 15;
function videoMark(audio, raw, close, log) {
    if (!audio?.videoMarker) {
        log('  (no end mark: the page did not put it up -- the cut is counted back from the file\'s end, without sound)');
        return null;
    }
    const levels = readFrameLevels(config.ffmpeg, raw, { lastS: END_MARK_SEARCH_S });
    if (levels.error) {
        log(`  (the end mark could not be read from the raw video -- ${levels.error}; cut from the end, without sound)`);
        return null;
    }
    const onsets = flashOnsets(levels.frames);
    // The last frame is the file's end; the close clock says how far before it the mark went up.
    const lastS = levels.frames.at(-1)?.t;
    const expectedS = lastS === undefined ? null : lastS - (close.endWall - audio.videoMarker.wall) / 1000;
    const flashS = expectedS === null ? null : pickEndFlash(onsets, expectedS);
    if (flashS === null) {
        log(`  (no white frame within ${END_MARK_WINDOW_S} s of where the close puts the end mark`
            + ` (${expectedS?.toFixed(3) ?? '-'} s; flashes at ${onsets.map((t) => t.toFixed(3)).join(', ') || 'none'})`
            + ' -- the cut is counted back from the file\'s end, without sound)');
        return null;
    }
    return { flashS, wall: audio.videoMarker.wall };
}

/**
 * The audio of the cut, written next to the recording: the tap's stream that
 * covers it, its t=0 on the context clock from its beeps (`fileZero`), and
 * the seek and stretch that put it under the cut's frames (`audioWindow`).
 * Null, with the reason logged, when there is none to mux or it cannot be
 * placed: a track that is not placed is not muxed.
 */
function audioForCut(audio, plan, rawAudio, log) {
    if (!audio) {
        log('  (audio: no tap on this launch)');
        return null;
    }
    const endWall = plan.startWall + plan.duration * 1000;
    const { chosen, others, covers } = audio.pick(plan.startWall, endWall);
    for (const stream of others) log(`  (audio: not muxed -- ${describeStream(stream)})`);
    if (!chosen) {
        log('  (audio: the page recorded nothing -- no AudioContext reached `running` with its destination read;'
            + ' the video is saved without a sound track)');
        return null;
    }
    const written = AudioCapture.write(chosen, rawAudio);
    const found = readMarkerOnsets(config.ffmpeg, rawAudio);
    if (found.error) {
        log(`  (audio not muxed: the marker beeps could not be read -- ${found.error})`);
        return null;
    }
    const zero = fileZero(chosen.markers, found.onsets);
    const clock = [...chosen.clock].sort((a, b) => a[0] - b[0]);
    if (zero.ctxZero === null || clock.length < 2) {
        log(`  (audio not muxed: ${zero.beeps} marker beep(s) found and ${clock.length} clock sample(s) --`
            + ' the track cannot be placed under the picture)');
        return null;
    }
    const { seek, tempo } = audioWindow({ clock, ctxZero: zero.ctxZero, startWall: plan.startWall, durationS: plan.duration });
    // How far the context clock trailed the wall clock over the take: what a
    // wall-clock placement would have been off by.
    const lagMs = (from, to) => Math.round((to[0] - from[0]) - (to[1] - from[1]) * 1000);
    log(`  audio: ${describeStream(chosen)}; ${zero.beeps} beep(s) at ${found.onsets.map((t) => t.toFixed(3)).join(', ')} s`
        + ` put t=0 at context ${zero.ctxZero.toFixed(3)} s (start beep ${zero.fromStart?.toFixed(3) ?? '-'}:`
        + ` ${zero.dropMs ?? '?'} ms of frames lost between them); the context clock trailed the wall by`
        + ` ${lagMs(clock[0], clock.at(-1))} ms over ${((clock.at(-1)[0] - clock[0][0]) / 1000).toFixed(1)} s;`
        + ` cut starts ${seek.toFixed(3)} s into the file, tempo ${tempo}`
        + (covers ? '' : ' (the recorder began after the cut start; the gap is silence)')
        + (written.gaps ? `; ${written.gaps} chunk(s) missing from the sequence` : ''));
    return {
        file: rawAudio, seek, tempo, stream: chosen.key, covers, ctxZero: zero.ctxZero, beeps: zero.beeps,
        dropMs: zero.dropMs, beginWall: chosen.beginWall, startedWall: chosen.startedWall,
    };
}

/**
 * Rename `from` to `to`, waiting out a lock for up to `waitMs`. A browser that
 * had to be killed over CDP (closeContext) leaves Playwright's encoder still
 * writing the recording for a while, and an immediate rename then threw EBUSY
 * out of the runner (measured 2026-12-14, yr-sounds). Gives up with a log line
 * rather than a throw: a lost recording must not take the verdict with it. A
 * 45-minute mission left 244 MB that stayed locked past 60 s (2026-12-26).
 */
async function renameWhenFree(from, to, log, waitMs = 600_000) {
    const started = Date.now();
    for (;;) {
        try {
            fs.renameSync(from, to);
            const waited = Date.now() - started;
            if (waited >= 1000) log(`  (the recording was locked for ${(waited / 1000).toFixed(1)} s after the close)`);
            return true;
        } catch (error) {
            if (error?.code !== 'EBUSY' && error?.code !== 'EPERM') throw error;
            if (Date.now() - started > waitMs) {
                log(`  (recording not saved: ${from} stayed locked for ${waitMs / 1000} s -- ${error.code})`);
                return false;
            }
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
    }
}

/**
 * Save the recording Playwright wrote for this context as
 * `out/<name>-<timestamp>.webm`. Called AFTER the context is closed -- the file
 * is only finalised then.
 *
 * With `actionAt` (the wall time of the scenario's action mark), `endAt`
 * (of its return), `closing` and `closedAt` (just before the close started
 * and just after it returned), `inner` (the page's inner size) and `size` (the
 * recording's, i.e. the window's as launched) the saved file is the action
 * only, cropped to the canvas; the raw recording is deleted unless
 * E2E_VIDEO=raw, or kept uncut when the cut fails, which is reported rather
 * than hidden. With `audio` (the launch's `AudioCapture`, flushed: it holds
 * the end mark) the cut is placed by the mark's white frame and carries the
 * game's sound placed by the mark's beep (lib/audio.mjs); without the mark it
 * is counted back from the file's end (VIDEO_END_ANCHOR + VIDEO_END_PAD_MS)
 * and saved without sound. The raw audio is kept whenever it did not make it
 * into the cut, and under E2E_VIDEO=raw.
 *
 * Returns `{ file, plan, audio, close }`: `plan` is the cut in wall-clock terms
 * (`markedPlan` or `cutPlan`; null when uncut), `audio` what was muxed (null
 * when nothing), `close` the close's times.
 */
export async function saveVideo(video, name, {
    log = console.log, actionAt = null, endAt = null, inner = null, size = config.window,
    closing = null, closedAt = null, audio = null,
} = {}) {
    if (!video) return null;
    const close = {
        closing: closing ?? closedAt ?? Date.now(),
        closedAt: closedAt ?? closing ?? Date.now(),
        anchor: VIDEO_END_ANCHOR,
        padMs: VIDEO_END_PAD_MS,
    };
    close.ms = close.closedAt - close.closing;
    close.endWall = videoEndWall(close);
    log(`  close: ${close.ms} ms from the close call to its return`);
    const tail = actionAt ? (close.endWall - actionAt) / 1000 : 0;
    const keep = actionAt && endAt ? (endAt - actionAt) / 1000 : 0;
    let source;
    try {
        source = await video.path();
    } catch (error) {
        log(`  (no recording to save: ${String(error).slice(0, 150)})`);
        return null;
    }
    if (!fs.existsSync(source)) {
        log(`  (the recording Playwright promised is not on disk: ${source})`);
        return null;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const target = path.join(config.outDir, `${name}-${stamp}.webm`);
    const raw = path.join(config.outDir, `${name}-${stamp}-raw.webm`);
    const rawAudio = path.join(config.outDir, `${name}-${stamp}-audio.webm`);
    fs.mkdirSync(config.outDir, { recursive: true });
    if (!(await renameWhenFree(source, raw, log))) return null;
    const dir = path.dirname(source);
    // Playwright writes into a per-context directory; drop it once it is empty
    // so `out/` holds recordings and nothing else.
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);

    const mb = (file) => `${(fs.statSync(file).size / 1e6).toFixed(1)} MB`;
    let cut = false;
    let plan = null;
    let muxed = null;
    if (tail > 0) {
        const mark = audio ? videoMark(audio, raw, close, log) : null;
        if (mark) {
            plan = markedPlan({
                flashS: mark.flashS, markerWall: mark.wall, startWall: actionAt - CUT_LEAD_S * 1000,
                duration: keep + CUT_LEAD_S,
            });
            log(`  end mark: white frame at ${mark.flashS.toFixed(3)} s of the raw video; the cut starts at`
                + ` ${plan.startS.toFixed(3)} s (${((close.endWall - mark.wall) / 1000).toFixed(3)} s after the mark`
                + ` would have been the file's end by \`${VIDEO_END_ANCHOR}\` + ${VIDEO_END_PAD_MS} ms)`);
        } else {
            plan = cutPlan({ endWall: close.endWall, tail, keep, lead: CUT_LEAD_S });
        }
        const crop = inner ? canvasCrop(inner, size) : null;
        muxed = plan.by === 'marker' ? audioForCut(audio, plan, rawAudio, log) : null;
        cut = cutRecording(raw, target, { plan, crop, audio: muxed, log });
        if (!cut && muxed) {
            log('  (cutting again without the audio, so the video is not lost with it)');
            muxed = null;
            cut = cutRecording(raw, target, { plan, crop, audio: null, log });
        }
    } else {
        log('  (recording not cut: the scenario never reached its action)');
    }
    // Kept when asked for, and when it did not make it into the saved file.
    const keepAudio = config.videoRaw || !cut || !muxed;
    if (fs.existsSync(rawAudio)) {
        if (keepAudio) log(`  raw audio kept: ${rawAudio} (${mb(rawAudio)})`);
        else fs.unlinkSync(rawAudio);
    }
    if (!cut) {
        fs.renameSync(raw, target);
        log(`  video: ${target} (${mb(target)}, uncut)`);
        return { file: target, plan: null, audio: null, close };
    }
    const span = `${keep.toFixed(1)} s of the run, `
        + (plan.by === 'marker' ? `from ${plan.startS.toFixed(3)} s of the raw file (end mark)` : `from ${tail.toFixed(1)} s before its end`)
        + (muxed ? ', with its audio' : ', no audio');
    if (config.videoRaw) {
        log(`  video: ${target} (${mb(target)}, ${span}); raw kept: ${raw} (${mb(raw)})`);
    } else {
        fs.unlinkSync(raw);
        log(`  video: ${target} (${mb(target)}, ${span})`);
    }
    return { file: target, plan, audio: muxed, close };
}

const uiText = (page) =>
    page.evaluate(() =>
        (document.getElementById('ra2web-root')?.innerText ?? '').replace(/\n+/g, ' | ').slice(0, 500));

export { uiText };

/** Click a leaf element whose whole text is `label`, via synthetic events. */
export const click = (page, label) =>
    page.evaluate((wanted) => {
        const element = [...document.querySelectorAll('*')]
            .filter((node) => !node.children.length
                && new RegExp(`^${wanted}$`, 'i').test((node.textContent ?? '').trim()))
            .pop();
        if (!element) return false;
        const box = element.getBoundingClientRect();
        const clientX = box.x + box.width / 2;
        const clientY = box.y + box.height / 2;
        for (const type of ['pointerdown', 'pointerup']) {
            element.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY }));
        }
        element.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }));
        return true;
    }, label);

/** The audio-permission OK is gated on a trusted gesture -- a synthetic click
 *  does not satisfy it, so this one goes through the real mouse. */
export async function dismissAudioPrompt(page) {
    const okPoint = await page.evaluate(() => {
        const element = [...document.querySelectorAll('*')]
            .filter((node) => !node.children.length && /^OK$/i.test((node.textContent ?? '').trim()))
            .pop();
        if (!element) return null;
        const box = element.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    if (okPoint) {
        await page.mouse.click(okPoint.x, okPoint.y);
        await page.waitForTimeout(3000);
    }
}

export const atMenu = (page, timeout) => page.waitForFunction(
    () => /Single Player/i.test(document.getElementById('ra2web-root')?.innerText ?? ''), null, { timeout });

export async function openSinglePlayer(page) {
    if (!await click(page, 'Single Player')) throw new Error('Single Player button missing');
    await page.getByText(/^New Campaign$/i).last().waitFor({ state: 'visible' });
}

export async function openSkirmish(page) {
    await openSinglePlayer(page);
    if (!await click(page, 'Skirmish')) throw new Error('Skirmish button missing');
}

const mb = (bytes) => (bytes / 1048576).toFixed(0);

/** The boot's state in one line, for a progress tick or a failure message. */
const seedLine = (seed) => {
    if (!seed) return 'the seed has not started (no window.__ra2seed yet)';
    if (seed.done) return `the seed is done (${mb(seed.totalBytes)} MB, ${seed.wroteFiles} written); the app is loading`;
    return `the seed is at ${mb(seed.copiedBytes)} / ${mb(seed.totalBytes)} MB, on ${seed.file}`;
};

/**
 * Wait for the shell to reach the menu (or its audio prompt), and fail by the
 * seed standing still rather than by the blanket timeout.
 *
 * A cold profile copies 720 MB into OPFS, so a boot that takes a while is not by
 * itself a defect -- but neither was there any way to tell one from a hang:
 * `waitForFunction` waited out E2E_BOOT_TIMEOUT_MS whatever happened, and on
 * 2026-09-20 that turned a starved dev server into 20 scenarios' worth of
 * identical 300 s timeouts with nothing said about why. The seed now publishes a
 * byte counter that advances chunk by chunk (`window.__ra2seed`, iosSeed.ts), so
 * "has not copied a byte in E2E_SEED_STALL_MS" is a real, named verdict. The
 * counter only gates while a seed is actually running: once it reports done the
 * app is loading the resources, which moves nothing and can take its time.
 */
export async function waitForShell(page, timeout) {
    const started = Date.now();
    let copied = -1;
    let advancedAt = Date.now();
    let seed = null;
    const ticker = setInterval(() => console.log(
        `  (still booting after ${Math.round((Date.now() - started) / 1000)} s -- ${seedLine(seed)})`), 30_000);
    try {
        for (;;) {
            // A page that is navigating (the seed reloads once after a fresh
            // copy) answers nothing for a moment; that is not a verdict.
            const state = await page.evaluate(() => ({
                ui: document.getElementById('ra2web-root')?.innerText ?? '',
                seed: window.__ra2seed ?? null,
            })).catch(() => null);
            if (state && /Single Player|OK/.test(state.ui)) return;
            if (pagesWithoutWebgl.has(page)) {
                throw new Error('Failed to initialize WebGL renderer: the page will not reach the menu');
            }
            seed = state?.seed ?? seed;
            const seeding = !!seed && !seed.done;
            // Any change counts, not just growth: the seed reloads the page once
            // after a fresh copy (iosSeed resets the memory high-water mark), and
            // the counter on the new window starts from zero.
            const now = state?.seed?.copiedBytes ?? null;
            if (!seeding || (now !== null && now !== copied)) {
                if (now !== null) copied = now;
                advancedAt = Date.now();
            } else if (Date.now() - advancedAt > config.seedStallMs) {
                const stood = Math.round((Date.now() - advancedAt) / 1000);
                throw new Error(`the OPFS seed is stuck: ${seedLine(seed)}, and has not advanced for ${stood} s`
                    + ` (E2E_SEED_STALL_MS=${config.seedStallMs}). A dev server whose watcher is choking on the`
                    + ' profile store serves /gameres/ at a couple of MB/s; check it before blaming the scenario.');
            }
            if (Date.now() - started > timeout) {
                throw new Error(`the shell did not reach the menu within ${Math.round(timeout / 1000)} s`
                    + ` (E2E_BOOT_TIMEOUT_MS): ${seedLine(seed)}`);
            }
            await page.waitForTimeout(1000);
        }
    } finally {
        clearInterval(ticker);
    }
}

/**
 * Load the shell and get past the audio-permission dialog to the main menu.
 *
 * `?shell=1` is what seeds gameres-export into the browser's OPFS, so the first
 * pass always goes through it. It also makes `isNativeShell()` true, and
 * `FullScreen.isFullScreen()` then answers true UNCONDITIONALLY -- which
 * silently disables the windowed layout branch. A scenario that asks about the
 * window (`export const shell = false`) therefore gets a second load of the
 * plain URL on the already-seeded profile.
 */
export async function toMenu(page, { shell = true, edition } = {}) {
    const query = edition ? `?shell=1&edition=${encodeURIComponent(edition)}` : '?shell=1';
    await page.goto(pageUrl(query), { waitUntil: 'domcontentloaded' });
    await waitForShell(page, config.bootTimeoutMs);
    await page.waitForTimeout(4000);
    await dismissAudioPrompt(page);
    await atMenu(page, 120_000);
    if (!shell) {
        await page.goto(pageUrl(edition ? `?edition=${encodeURIComponent(edition)}` : ''), { waitUntil: 'domcontentloaded' });
        await waitForShell(page, config.bootTimeoutMs);
        await page.waitForTimeout(3000);
        await dismissAudioPrompt(page);
        await atMenu(page, 120_000);
    }
    return uiText(page);
}

/**
 * Put the skirmish lobby on `speed` (the 0..6 scale) before the game starts.
 *
 * `__ra2debug.skirmishLobby.gameOpts` is a clone (`PregameController.
 * getSnapshot`), so writing there reaches nothing; the slider the host drags
 * is the one entry point, and its React `onChange` is what calls
 * `PregameController.applyGameOption`. React ignores a plain `.value = x`
 * (its value tracker sees no change), so the value goes in through the
 * prototype setter and an `input` event, the way a drag would deliver it. The
 * game then starts at that speed from tick 0, and the lobby a recording shows
 * says so.
 */
export async function setLobbySpeed(page, speed = config.gameSpeed) {
    const result = await page.evaluate((wanted) => {
        const slider = document.querySelector('input[type=range][name=gameSpeed]');
        if (!slider) return { error: 'no GameSpeed slider in the lobby form' };
        if (slider.disabled) return { error: 'the GameSpeed slider is disabled (this side is not the host)' };
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(wanted));
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        return { value: Number(slider.value) };
    }, speed);
    if (result.error) throw new Error(result.error);
    await page.waitForFunction(
        (wanted) => window.__ra2debug?.skirmishLobby?.gameOpts?.gameSpeed === wanted, speed, { timeout: 5000 });
    return speed;
}

/**
 * Set the lobby's "Superweapons allowed" option. The skirmish default is on,
 * as in retail (`PreferredHostOpts.superWeapons`); a profile that saved a
 * lobby choice (`_r_hostOpts`) restores that choice instead. With it off a house can build no
 * structure whose super weapon is `DisableableFromShell=yes`, which is every
 * main superweapon (`Production.isSuperWeaponBuildingBanned`). The checkbox's
 * own click is the entry point: it calls `onToggleSuperWeapons`.
 */
export async function setLobbySuperWeapons(page, wanted) {
    const result = await page.evaluate((on) => {
        const box = document.querySelector('input[type=checkbox][name=superWeapons]');
        if (!box) return { error: 'no superWeapons checkbox in the lobby form' };
        if (box.disabled) return { error: 'the superWeapons checkbox is disabled (this side is not the host)' };
        if (box.checked !== on) box.click();
        return { checked: box.checked };
    }, wanted);
    if (result.error) throw new Error(result.error);
    await page.waitForFunction(
        (on) => window.__ra2debug?.skirmishLobby?.gameOpts?.superWeapons === on, wanted, { timeout: 5000 });
    return wanted;
}

/**
 * Put the local player on start position `pos` (1-based, the label the lobby's
 * Start column shows) before the game starts. Like the speed, the snapshot on
 * `__ra2debug` is a clone, so the host's own control is the entry point: the
 * first `.player-start-pos-select` is the local player's row, and its option
 * click calls `PregameController.handleStartPosSelect`.
 */
export async function setLobbyStartPos(page, pos) {
    await page.click('.player-start-pos-select .select-value');
    const option = page.locator('.player-start-pos-select .select-layer .option', { hasText: new RegExp(`^${pos}$`) });
    if (await option.count() === 0) throw new Error(`the lobby offers no start position ${pos}`);
    await option.first().click();
    await page.waitForFunction(
        (wanted) => window.__ra2debug?.skirmishLobby?.gameOpts?.humanPlayers?.[0]?.startPos === wanted,
        pos - 1, { timeout: 5000 });
    return pos;
}

/**
 * Choose the map the skirmish lobby opens on, BEFORE entering it.
 *
 * The lobby has no map api on `__ra2debug`; `PregameController.initOptions`
 * (src/gui/screen/mainMenu/lobby/PregameController.ts) resolves the map from
 * `localPrefs.getItem(StorageKey.LastMap)` -- the localStorage key `_r_lastMap`
 * (src/LocalPrefs.ts) -- through `MapList.getByName`, and falls back to the
 * first Battle map when the name resolves to nothing. So the name goes into
 * localStorage while the page sits in the main menu (same origin), and
 * `toSkirmish` checks `gameOpts.mapName` once the lobby is up, because a
 * misspelt name silently boots the wrong map otherwise.
 */
export async function setLobbyMap(page, map) {
    await page.evaluate(([key, fileName]) => {
        localStorage.setItem(key, fileName);
        return fileName;
    }, [StorageKey.LastMap, map]);
    return map;
}

/** What the running game is actually ticking at, read back rather than assumed. */
export const gameSpeedState = (page) => page.evaluate(() => {
    const game = window.__ra2debug.game;
    return {
        lobbySpeed: game.gameOpts?.gameSpeed ?? null,
        desired: game.desiredSpeed.value,
        speed: game.speed.value,
        ticksPerSecond: game.speed.value * 15,
    };
});

/**
 * Zoom the camera in and put it on the MCV, the moment the game screen
 * exists -- before its first frame is worth watching, so whoever watches the
 * run or its recording never sees the view change mid-match. At zoom 1 on a
 * 1366-wide window the lit area around the start is a patch on a black map;
 * at zoom 2 it fills the view, so the shroud stays as the game has it. The
 * sim does not care about the camera.
 *
 * The pan is set again after the zoom on purpose. `WorldView.init` centres
 * on the start location, but clamped to the pan limits of the zoom-1
 * viewport, which near a map corner leaves the MCV far off-centre (measured:
 * pan 749,1448 for a wanted 1350,1260); the zoom change recomputes the
 * limits and re-clamps the CURRENT pan rather than re-centring, which at
 * zoom 2 puts the MCV outside the view altogether. Centring again under the
 * zoom-2 limits gets it as close to the middle as the map edge allows.
 *
 * The target is the first spawned vehicle the local player owns -- the MCV,
 * and the tile the spawn helpers anchor on -- not the start waypoint: in one
 * run of three the waypoint `startingLocations[localPlayer.startLocation]`
 * was 65,20 while the MCV and the spawns were around 50,95.
 */
export async function frameGame(page, zoom = config.zoom) {
    const start = await page.evaluate((wanted) => {
        const debug = window.__ra2debug;
        debug.worldScene.cameraZoom.setZoom(wanted);
        const mcv = debug.localPlayer.getOwnedObjects()
            .find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
        const location = debug.game.map.startingLocations[debug.localPlayer.startLocation];
        return {
            zoom: debug.worldScene.cameraZoom.getZoom(),
            on: mcv ? mcv.name : 'start location',
            tile: mcv ? { rx: mcv.tile.rx, ry: mcv.tile.ry } : { rx: location.x, ry: location.y },
        };
    }, zoom);
    const { wanted, pan } = await panTo(page, start.tile);
    return { zoom: start.zoom, on: start.on, start: start.tile, wanted, pan };
}

/**
 * From the main menu into a started skirmish at `speed`, with __ra2debug
 * fully wired and, unless `frame` is off, the camera zoomed for watching (see
 * `frameGame`). `game.speed` is the TICK MULTIPLIER, not the 0..6 number, so
 * the read-back is checked through the engine's own `GameSpeed.computeGameSpeed`
 * rather than a mirrored table.
 */
export async function toSkirmish(page, { speed = config.gameSpeed, frame = true, map = null, startPos = config.startPos } = {}) {
    if (map) await setLobbyMap(page, map);
    await openSkirmish(page);
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    // Say which side this run played. The index goes in before the lobby exists
    // (resetProfileState), so this is the read-back, and a run that somehow got
    // RANDOM is worth seeing in the log rather than inferring from the MCV.
    const country = await page.evaluate(() => {
        const lobby = window.__ra2debug.skirmishLobby;
        const id = lobby.gameOpts?.humanPlayers?.[0]?.countryId;
        // formModel.availablePlayerCountries is the UI list: Random, Observer,
        // then the countries the id indexes into.
        const names = lobby.formModel?.availablePlayerCountries ?? [];
        const { unitCount, cratesAppear } = lobby.gameOpts;
        return { id, name: id >= 0 ? (names[id + 2] ?? null) : null, unitCount, cratesAppear };
    });
    console.log(`  start units: ${country.unitCount}, crates: ${country.cratesAppear}`);
    console.log(`  country: ${country.name ?? `id ${country.id}`}`
        + (country.id < 0 ? ' (RANDOM -- this run is not reproducible)' : ''));
    if (map) {
        const loaded = await page.evaluate(() => window.__ra2debug.skirmishLobby.gameOpts?.mapName ?? null);
        if ((loaded ?? '').toLowerCase() !== map.toLowerCase()) {
            throw new Error(`the lobby opened on map "${loaded}", not the requested "${map}"`
                + ' (the name must be one MapList.getByName accepts, e.g. bayopigs.map)');
        }
        console.log(`  map: ${loaded} (requested)`);
    }
    await setLobbySpeed(page, speed);
    if (startPos !== null) {
        await setLobbyStartPos(page, startPos);
        console.log(`  start position: ${startPos}${startPos === config.startPos ? ' (E2E_START_POS)' : ' (the scenario\'s own)'}`);
    }
    await page.evaluate(() => window.__ra2debug.skirmishLobby.startGame());
    await page.waitForFunction(
        () => !!window.__ra2debug?.worldScene && !!window.__ra2debug?.game && !!window.__ra2debug?.helpers,
        null, { timeout: config.bootTimeoutMs });
    if (frame) {
        const framed = await frameGame(page);
        console.log(`  camera: zoom ${framed.zoom}, on ${framed.on} ${framed.start.rx},${framed.start.ry}`
            + ` (pan ${framed.pan.x},${framed.pan.y}${framed.pan.x !== framed.wanted.x || framed.pan.y !== framed.wanted.y
                ? `, clamped from ${framed.wanted.x},${framed.wanted.y} by the map edge` : ''})`);
    }
    // Let the map, the renderables and the first turns settle before a
    // scenario touches anything.
    await page.waitForTimeout(8000);
    const state = await gameSpeedState(page);
    const multiplier = GameSpeed.computeGameSpeed(speed);
    if (state.speed !== multiplier) {
        throw new Error(`the game runs at multiplier ${state.speed}, not the x${multiplier} of speed ${speed}`
            + ` (${JSON.stringify(state)})`);
    }
    await installStaging(page);
    return state;
}

/**
 * From a seeded profile straight into a single-player mission, through the
 * developer entry `?mission=<file>.map&speed=N` (`Gui.startMissionFromUrl`,
 * URL parsed by `parseMissionEntry` in src/game/gameopts/CampaignGameOpts.ts).
 * No lobby: the house comes from the map's `[Basic] Player=`.
 *
 * Call it after `toMenu`, which seeds OPFS through `?shell=1`; this load is the
 * plain URL on that seed, like `toMenu({ shell: false })`. The audio prompt
 * comes before the entry is read (Gui.ts), so it is dismissed on the way. A
 * refused entry shows a message box and opens the main menu instead -- that is
 * reported as such rather than waited out.
 *
 * The camera is left where the game opens it (`WorldView` centres on
 * `GameMap.getStartViewLocation`, the `[Basic] HomeCell` waypoint for a
 * campaign house) and only zoomed; the scenario frames its own cast. The speed
 * read-back is the same check `toSkirmish` makes.
 */
export async function toMission(page, { mission, speed = config.gameSpeed, difficulty, timestamp, gameId, frame = true } = {}) {
    if (!mission) throw new Error('toMission: no mission file name (export const mission = "<file>.map")');
    const query = new URLSearchParams({ mission, speed });
    if (difficulty) query.set('difficulty', difficulty);
    if (timestamp !== undefined) query.set('timestamp', timestamp);
    if (gameId !== undefined) query.set('gameId', gameId);
    await page.goto(pageUrl(`?${query}`), { waitUntil: 'domcontentloaded' });
    const started = Date.now();
    for (;;) {
        // A navigating page answers nothing for a moment; that is not a verdict.
        const state = await page.evaluate(() => ({
            game: !!(window.__ra2debug?.worldScene && window.__ra2debug?.game && window.__ra2debug?.helpers),
            ui: document.getElementById('ra2web-root')?.innerText ?? '',
        })).catch(() => null);
        if (state?.game) break;
        if (state && /Single Player/i.test(state.ui)) {
            throw new Error(`the mission entry for "${mission}" fell back to the main menu: ${state.ui.replace(/\n+/g, ' | ').slice(0, 300)}`);
        }
        if (state && /(^|\n)\s*OK\s*($|\n)/.test(state.ui)) await dismissAudioPrompt(page);
        if (Date.now() - started > config.bootTimeoutMs) {
            throw new Error(`the mission "${mission}" did not start within ${Math.round(config.bootTimeoutMs / 1000)} s`
                + ` (E2E_BOOT_TIMEOUT_MS): ${(state?.ui ?? '').replace(/\n+/g, ' | ').slice(0, 300)}`);
        }
        await page.waitForTimeout(1000);
    }
    if (frame) {
        const zoom = await page.evaluate((wanted) => {
            const cameraZoom = window.__ra2debug.worldScene.cameraZoom;
            cameraZoom.setZoom(wanted);
            return cameraZoom.getZoom();
        }, config.zoom);
        console.log(`  camera: zoom ${zoom}, left where the mission opened it`);
    }
    // Let the map, the renderables and the first turns settle, as toSkirmish does.
    await page.waitForTimeout(8000);
    const state = await gameSpeedState(page);
    const multiplier = GameSpeed.computeGameSpeed(speed);
    if (state.speed !== multiplier) {
        throw new Error(`the mission runs at multiplier ${state.speed}, not the x${multiplier} of speed ${speed}`
            + ` (${JSON.stringify(state)})`);
    }
    await installStaging(page);
    return state;
}

const DEADLINE = Symbol('deadline');

/** Resolve to DEADLINE if `promise` has not settled within `ms`. */
function withDeadline(promise, ms) {
    let timer;
    const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(DEADLINE), ms); });
    return Promise.race([
        promise.then((value) => value, (error) => error),
        deadline,
    ]).finally(() => clearTimeout(timer));
}

/**
 * Close a context without letting a browser that refuses to exit hang the run.
 *
 * `context.close()` has no timeout of its own, and a Chromium stuck on teardown
 * then stops the runner dead -- which reaches the operator as a window nobody
 * closed rather than as a failing scenario. Past the deadline the browser is
 * asked to quit over CDP instead, and a failure to do even that is reported and
 * stepped over so the run can end.
 */
export async function closeContext(context, { log = console.log, timeoutMs = config.closeTimeoutMs } = {}) {
    const closed = await withDeadline(context.close(), timeoutMs);
    if (closed === undefined) return;
    if (closed !== DEADLINE) {
        log(`  (closing the browser failed: ${String(closed).slice(0, 200)})`);
        return;
    }
    log(`  (the browser did not exit within ${timeoutMs} ms; asking it to quit over CDP)`);
    const page = context.pages()[0];
    if (!page) {
        log('  (no page left to reach the browser through; it may survive this run)');
        return;
    }
    const killed = await withDeadline(
        context.newCDPSession(page).then((cdp) => cdp.send('Browser.close')), timeoutMs);
    if (killed === DEADLINE || killed instanceof Error) {
        log(`  (CDP Browser.close did not take either: ${killed === DEADLINE ? 'timed out' : killed})`);
    }
}
