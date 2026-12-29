// AC-39. Win the first mission of each classic campaign, then continue from the score to the second.
import path from 'node:path';
import { pageUrl } from '../lib/config.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'Classic campaigns at speed 6 | AC-39 win, score, next mission';
export const boot = 'menu';

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    async function loaded(id, map) {
        await page.waitForFunction(() => {
            const debug = window.__ra2debug;
            return debug?.worldScene && debug.helpers && debug.game?.currentTick > 0 && !window.__chainSeen?.has(debug.game);
        }, null, { timeout });
        const probe = await page.evaluate(() => {
            const { game, gameScreen } = window.__ra2debug;
            (window.__chainSeen ??= new WeakSet()).add(game);
            window.__e2eCast = { scene: [] };
            const home = game.map.getStartViewLocation();
            return {
                campaign: game.gameOpts.campaign, speed: game.gameOpts.gameSpeed, tick: game.currentTick,
                home: { rx: home.x, ry: home.y }, next: gameScreen.strings.get('GUI:Continue'),
            };
        });
        log(`AC-39 ${probe.campaign.scenario} tick ${probe.tick}, speed ${probe.speed}`);
        expect(probe.campaign.scenario.toLowerCase() === map && probe.campaign.campaignId === id && probe.speed === 6,
            `AC-39 ${map} loaded in ${id} at speed 6`, probe.campaign);
        // The missions stage themselves; only the start view is in the cast.
        const tiles = { extraTiles: [probe.home] };
        const reveal = await revealCast(page, ['scene'], tiles);
        const framed = await frameCast(page, ['scene'], tiles);
        expect(reveal.clear && framed.visible, `AC-39 ${map} start view visible and clear`);
        return probe;
    }

    for (const [id, first, second] of [['ALL1', 'all01t.map', 'all02s.map'], ['SOV1', 'sov01t.map', 'sov02t.map']]) {
        await page.goto(pageUrl(`?campaign=${id}&speed=6&edition=ra2`), { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__ra2debug?.game ||
            [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())), null, { timeout });
        const ok = page.getByRole('button', { name: /^OK$/i });
        if (await ok.isVisible()) await ok.click();

        const { next } = await loaded(id, first);
        if (id === 'ALL1') await markAction(page);
        await caption(page, `AC-39 | Win ${first} at speed 6, then press Continue`);
        await page.evaluate(() => window.__ra2debug.game.flagToWin());
        await page.locator('.mission-score').waitFor({ state: 'visible', timeout });
        await page.screenshot({ path: path.join(config.outDir, `edition-ra2-chain-${id}-score.png`) });
        await page.getByText(next, { exact: true }).last().click({ timeout });

        const { tick } = await loaded(id, second);
        await caption(page, `AC-39 | ${second} at speed 6 for 300 ticks`);
        await page.waitForFunction(from => window.__ra2debug.game.currentTick >= from + 300, tick, { timeout });
        await page.screenshot({ path: path.join(config.outDir, `edition-ra2-chain-${id}-next.png`) });
        expect(!errors.length, `AC-39 ${second} runs without an error`, errors);
    }
}
