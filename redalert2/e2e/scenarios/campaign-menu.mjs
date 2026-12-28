import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { atMenu, click, dismissAudioPrompt, openSinglePlayer, waitForShell } from '../lib/browser.mjs';
import { caption, markAction } from '../lib/game.mjs';

export const description = 'Start both campaigns from Single Player at speed 6 and retain Hard across reload';
export const boot = 'menu';

// The in-game debug caption needs a running game. Use the same text on the menu.
async function menuCaption(page, line) {
    await page.evaluate(text => {
        const banner = document.getElementById('campaign-menu-caption') ?? document.createElement('div');
        banner.id = 'campaign-menu-caption';
        banner.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:#000c;color:white;padding:5px;font:16px sans-serif;pointer-events:none';
        banner.textContent = text;
        document.body.append(banner);
    }, line);
}

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    for (const [id, scenario, ac] of [['ALL1', 'all01umd.map', 'AC-5'], ['SOV1', 'sov01umd.map', 'AC-6']]) {
        if (id === 'SOV1') {
            await page.reload({ waitUntil: 'domcontentloaded' });
            await waitForShell(page, timeout);
            await dismissAudioPrompt(page);
            await atMenu(page, timeout);
        }
        await menuCaption(page, 'Campaign menu AC-4 | Single Player then New Campaign');
        if (id === 'ALL1') await markAction(page);
        await openSinglePlayer(page);
        expect(await click(page, 'New Campaign'), 'AC-4 New Campaign is available');
        const slider = page.locator('.campaign-slider input[type=range]');
        await slider.waitFor({ state: 'visible', timeout });
        if (id === 'ALL1') await slider.press('End');
        expect(await slider.inputValue() === '2', `${ac} AC-7 Hard selected`);
        // The screen opens at the classic speed; this run is at the network speed.
        await page.locator('.campaign-speed input[type=range]').press('End');
        await menuCaption(page, `Campaign menu ${ac} AC-7 | Start ${id} on Hard`);
        const emblem = page.locator(`[data-campaign="${id}"]`);
        await emblem.hover();
        await page.waitForTimeout(750);
        if (id === 'ALL1') {
            await mkdir(config.outDir, { recursive: true });
            await page.screenshot({ path: path.join(config.outDir, 'campaign-menu-allied.png') });
        }
        await emblem.click();
        await page.waitForFunction(() => window.__ra2debug?.game?.currentTick > 0 && window.__ra2debug.worldScene,
            null, { timeout });
        const probe = await page.evaluate(() => {
            document.getElementById('campaign-menu-caption')?.remove();
            const { currentTick, gameOpts } = window.__ra2debug.game;
            return { tick: currentTick, speed: gameOpts.gameSpeed, ...gameOpts.campaign };
        });
        log(`${ac} ${probe.scenario} tick ${probe.tick}, speed ${probe.speed}`);
        expect(probe.campaignId === id && probe.scenario.toLowerCase() === scenario, `${ac} loaded ${scenario} in ${id}`);
        expect(probe.difficulty === 2 && probe.speed === 6, 'AC-7 AC-8 Hard at speed 6');
        await caption(page, `Campaign menu ${ac} AC-7 | ${scenario} on Hard at speed 6`);
        await page.waitForTimeout(1500);
    }
}
