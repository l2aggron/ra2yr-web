// Boots the app in Chromium and walks it to a running skirmish.
//
// Headed by default with --use-angle=d3d11: headless Chromium falls back to
// SwiftShader, which answers renderer questions (shadow maps, normalize(0))
// differently from the user's machine. Screenshots of the WebGL canvas come
// out black here, so scenarios read the scene graph and the sim, not pixels.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { config, pageUrl } from './config.mjs';
import { GameSpeed } from './game.mjs';

/**
 * Launch a persistent-profile Chromium. The profile keeps the OPFS copy of
 * gameres-export seeded by ?shell=1, so only the first run pays the ~1 min.
 *
 * `window` and `dsf` default to the environment (E2E_WINDOW / E2E_DSF); a
 * `boot: 'self'` scenario overrides them per launch, which is the only way to
 * measure a layout across display scales or window sizes in one run.
 */
export async function launch({
    profile = 'default', log = null, window = config.window, dsf = config.dsf,
    record = true, attempts = 3,
} = {}) {
    const profileDir = path.join(config.profilesDir, profile);
    fs.mkdirSync(profileDir, { recursive: true });
    const args = [
        `--window-size=${window}`,
        '--window-position=0,0',
        '--use-angle=d3d11',
    ];
    if (dsf) args.push(`--force-device-scale-factor=${dsf}`);
    const [videoWidth, videoHeight] = window.split(',').map(Number);
    const recordVideo = config.video && record
        ? { dir: path.join(config.outDir, profile), size: { width: videoWidth, height: videoHeight } }
        : undefined;

    let lastError = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
        const context = await chromium.launchPersistentContext(profileDir, {
            headless: config.headless,
            viewport: null,
            args,
            ...(recordVideo ? { recordVideo } : {}),
            ...(config.headless ? {} : { ignoreDefaultArgs: ['--headless'] }),
        });
        const page = context.pages()[0] ?? (await context.newPage());
        try {
            // Prove the browser is really up before handing it over. A Chromium
            // that lost the race for the profile lock -- the previous scenario's
            // process has not finished dying -- starts and exits immediately,
            // and the only symptom is a closed target on the scenario's first
            // navigation, which reads as a defect in the scenario.
            await page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 15_000 });
            await page.evaluate(() => 1);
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
                if (log.test(text)) console.log('  [page]', text.slice(0, 400));
            });
        }
        page.on('pageerror', (error) => console.log('  [pageerror]', String(error).slice(0, 300)));
        return { context, page, video: page.video() ?? null };
    }
    throw lastError;
}

/**
 * Move the recording Playwright wrote for this context to
 * `out/<name>-<timestamp>.webm`. Called AFTER the context is closed -- the file
 * is only finalised then.
 */
export async function saveVideo(video, name, log = console.log) {
    if (!video) return null;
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
    fs.mkdirSync(config.outDir, { recursive: true });
    fs.renameSync(source, target);
    const dir = path.dirname(source);
    // Playwright writes into a per-context directory; drop it once it is empty
    // so `out/` holds recordings and nothing else.
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    log(`  video: ${target} (${(fs.statSync(target).size / 1e6).toFixed(1)} MB)`);
    return target;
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
async function dismissAudioPrompt(page) {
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

const atMenu = (page, timeout) => page.waitForFunction(
    () => /Skirmish/i.test(document.getElementById('ra2web-root')?.innerText ?? ''), null, { timeout });

/**
 * Wait for the shell to reach the menu (or its audio prompt), saying how long it
 * has been at it. The first run of a fresh profile seeds gameres-export into
 * OPFS and legitimately takes minutes; without this line that is
 * indistinguishable from a hang for whoever is looking at the window.
 */
async function waitForShell(page, timeout) {
    const started = Date.now();
    const ticker = setInterval(() => console.log(
        `  (still booting after ${Math.round((Date.now() - started) / 1000)} s`
        + ' -- a cold profile seeds gameres-export into OPFS on its first run)'), 30_000);
    try {
        await page.waitForFunction(
            () => /Skirmish|OK/.test(document.getElementById('ra2web-root')?.innerText ?? ''),
            null, { timeout });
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
export async function toMenu(page, { shell = true } = {}) {
    await page.goto(pageUrl(), { waitUntil: 'domcontentloaded' });
    await waitForShell(page, config.bootTimeoutMs);
    await page.waitForTimeout(4000);
    await dismissAudioPrompt(page);
    await atMenu(page, 120_000);
    if (!shell) {
        await page.goto(pageUrl(''), { waitUntil: 'domcontentloaded' });
        await waitForShell(page, config.bootTimeoutMs);
        await page.waitForTimeout(3000);
        await dismissAudioPrompt(page);
        await atMenu(page, 120_000);
    }
    return uiText(page);
}

/**
 * Put the running game on `speed` (the lobby's 0..6 scale).
 *
 * The lobby cannot take it: `__ra2debug.skirmishLobby.gameOpts` is a clone
 * (`PregameController.getSnapshot`), so writing `gameSpeed` there reaches
 * nothing and `startGame()` uses the controller's own opts. The live knob is
 * `game.desiredSpeed`, which `SoloPlayTurnManager` copies into `game.speed` at
 * the top of every turn -- so this is set right after the game starts and holds
 * from the next turn on. `game.speed` is the TICK MULTIPLIER, not the 0..6
 * number, which is why the conversion goes through the engine's own
 * `GameSpeed.computeGameSpeed` rather than a mirrored table.
 */
export async function setGameSpeed(page, speed = config.gameSpeed) {
    const multiplier = GameSpeed.computeGameSpeed(speed);
    await page.evaluate((wanted) => { window.__ra2debug.game.desiredSpeed.value = wanted; }, multiplier);
    return { speed, multiplier };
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

/** From the main menu into a started skirmish with __ra2debug fully wired. */
export async function toSkirmish(page, { speed = config.gameSpeed } = {}) {
    await click(page, 'Skirmish');
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    await page.evaluate(() => window.__ra2debug.skirmishLobby.startGame());
    await page.waitForFunction(
        () => !!window.__ra2debug?.worldScene && !!window.__ra2debug?.game && !!window.__ra2debug?.helpers,
        null, { timeout: config.bootTimeoutMs });
    await setGameSpeed(page, speed);
    // The settle also covers the turn that copies desiredSpeed into speed, so
    // the state read back below is the speed the scenario will actually see.
    await page.waitForTimeout(8000);
    return gameSpeedState(page);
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
