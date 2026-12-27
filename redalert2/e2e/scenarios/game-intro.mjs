import { atMenu } from '../lib/browser.mjs';
import { pageUrl } from '../lib/config.mjs';
import { markAction } from '../lib/game.mjs';

export const boot = 'menu';
export const description = 'Game intro at speed 6, logo on each load and intro only on the first';

export async function run({ page, config, expect }) {
    const timeout = config.bootTimeoutMs;
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    const video = page.locator('.mission-movie video');
    async function skip(name, line) {
        const clip = page.locator(`.mission-movie video[src$="/${name}.webm"]`);
        await clip.waitFor({ state: 'visible', timeout });
        await clip.evaluate((element, text) => {
            const caption = document.createElement('div');
            caption.style.cssText = 'position:fixed;bottom:0;left:0;background:black;color:white;font:16px sans-serif';
            caption.textContent = text;
            element.parentNode.append(caption);
        }, line);
        await page.waitForFunction(id => {
            const v = document.querySelector('.mission-movie video');
            return v?.src.endsWith('/' + id + '.webm') && v.currentTime > 0.75;
        }, name, { timeout });
        await page.keyboard.down('Escape');
        expect(await clip.isVisible(), 'AC-8 Escape down keeps ' + name + ' playing');
        await page.keyboard.up('Escape');
        await clip.waitFor({ state: 'detached', timeout: 3000 });
    }

    // The install may lack the logo or carry a repack's own: a mission clip stands in for it.
    await page.route('**/movies/md/ea_wwlogo.webm', route =>
        route.continue({ url: route.request().url().replace('ea_wwlogo', 'a01_f00e') }));
    // The runner reuses the browser profile across scenarios.
    const key = await page.evaluate(async () => (await import('/src/LocalPrefs.ts')).StorageKey.IntroPlayed);
    const previous = await page.evaluate(k => localStorage.getItem(k), key);
    try {
        await page.evaluate(k => localStorage.removeItem(k), key);
        for (const reload of [false, true]) {
            if (reload) await page.reload({ waitUntil: 'domcontentloaded' });
            else await page.goto(pageUrl('?movies=1'), { waitUntil: 'domcontentloaded' });
            await page.waitForFunction(() => document.querySelector('.mission-movie') ||
                [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
                null, { timeout });
            const ok = page.getByRole('button', { name: /^OK$/i });
            if (await ok.isVisible()) await ok.click();
            if (!reload) await markAction(page, { lead: 0 });
            await skip('ea_wwlogo', reload ? 'AC-1 AC-3 | Reload: logo then main menu' :
                'AC-1 AC-8 | First launch: release Escape to skip the logo');
            if (!reload) await skip('a00_f00e', 'AC-2 AC-8 | First launch: release Escape to skip the intro');
            await page.waitForFunction(() => document.querySelector('.mission-movie') ||
                /Single Player/i.test(document.getElementById('ra2web-root')?.innerText ?? ''), null, { timeout });
            expect(await video.count() === 0, 'AC-3 no further movie before the menu');
            await atMenu(page, timeout);
            await page.waitForTimeout(1000);
        }
    } finally {
        await page.unroute('**/movies/md/ea_wwlogo.webm');
        await page.evaluate(([k, value]) => {
            if (value === null) localStorage.removeItem(k);
            else localStorage.setItem(k, value);
        }, [key, previous]);
    }
}
