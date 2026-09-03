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

/**
 * Launch a persistent-profile Chromium. The profile keeps the OPFS copy of
 * gameres-export seeded by ?shell=1, so only the first run pays the ~1 min.
 */
export async function launch({ profile = 'default', log = null } = {}) {
    const profileDir = path.join(config.profilesDir, profile);
    fs.mkdirSync(profileDir, { recursive: true });
    const args = [
        `--window-size=${config.window}`,
        '--window-position=0,0',
        '--use-angle=d3d11',
    ];
    if (config.dsf) args.push(`--force-device-scale-factor=${config.dsf}`);
    const context = await chromium.launchPersistentContext(profileDir, {
        headless: config.headless,
        viewport: null,
        args,
        ...(config.headless ? {} : { ignoreDefaultArgs: ['--headless'] }),
    });
    const page = context.pages()[0] ?? (await context.newPage());
    if (log) {
        page.on('console', (message) => {
            const text = message.text();
            if (log.test(text)) console.log('  [page]', text.slice(0, 400));
        });
    }
    page.on('pageerror', (error) => console.log('  [pageerror]', String(error).slice(0, 300)));
    return { context, page };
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

/** Load the shell and get past the audio-permission dialog to the main menu. */
export async function toMenu(page) {
    await page.goto(pageUrl(), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
        () => /Skirmish|OK/.test(document.getElementById('ra2web-root')?.innerText ?? ''),
        null, { timeout: config.bootTimeoutMs });
    await page.waitForTimeout(4000);
    // The audio-permission OK is gated on a trusted gesture -- a synthetic
    // click does not satisfy it, so this one goes through the real mouse.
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
    await page.waitForFunction(
        () => /Skirmish/i.test(document.getElementById('ra2web-root')?.innerText ?? ''),
        null, { timeout: 120_000 });
    return uiText(page);
}

/** From the main menu into a started skirmish with __ra2debug fully wired. */
export async function toSkirmish(page) {
    await click(page, 'Skirmish');
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    await page.evaluate(() => window.__ra2debug.skirmishLobby.startGame());
    await page.waitForFunction(
        () => !!window.__ra2debug?.worldScene && !!window.__ra2debug?.game && !!window.__ra2debug?.helpers,
        null, { timeout: 300_000 });
    await page.waitForTimeout(8000);
}
