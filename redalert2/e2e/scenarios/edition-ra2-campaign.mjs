import { atMenu, click, dismissAudioPrompt, openSinglePlayer, toMenu, waitForShell } from '../lib/browser.mjs';
import { caption, markAction } from '../lib/game.mjs';
import { saveMenu } from './campaign-save.mjs';

export const boot = 'menu';
export const description = 'Classic campaigns at speed 6 | AC-12 AC-14 AC-19 AC-20';

async function banner(page, text) {
    await page.evaluate(line => {
        const label = document.getElementById('edition-caption') ?? document.createElement('div');
        label.id = 'edition-caption';
        label.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:#000c;color:white;padding:5px;font:16px sans-serif;pointer-events:none';
        label.textContent = line;
        document.body.append(label);
    }, text);
}

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    const errors = [];
    const onError = error => errors.push(error.message);
    const name = 'Test campaign save RA2 ' + Date.now();
    await toMenu(page, { edition: 'ra2' });
    expect(new URL(page.url()).searchParams.get('movies') === '0', 'Films disabled');
    const starts = await page.evaluate(async () => {
        const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
        const store = await campaignStorage();
        const files = [];
        for await (const id of store.dir.keys()) {
            if (!/^auto-(all|sov)01t\.map\.ra2save$/i.test(id)) continue;
            const file = await (await store.dir.getFileHandle(id)).getFile();
            files.push([id, Array.from(new Uint8Array(await file.arrayBuffer()))]);
        }
        return files;
    });
    const previousSpeed = await page.evaluate(() => localStorage.getItem('_r_campSpeed'));
    page.on('pageerror', onError);
    try {
        await markAction(page);
        for (const [id, map, palette] of [['SOV1', 'sov01t.map', 'ldscrns.pal'], ['ALL1', 'all01t.map', 'ldscrna.pal']]) {
            if (id === 'ALL1') await toMenu(page, { edition: 'ra2' });
            await banner(page, 'AC-12 | Allied, Boot Camp and Soviet emblems');
            await openSinglePlayer(page);
            expect(await click(page, 'New Campaign'), 'AC-12 New Campaign');
            const speed = page.locator('.campaign-speed input[type=range]');
            await speed.press('End', { timeout });
            const boxes = await page.locator('[data-campaign]').evaluateAll(nodes => nodes.map(node =>
                [node.dataset.campaign, node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight]));
            expect(JSON.stringify(boxes) === JSON.stringify([
                ['ALL1', 30, 26, 570, 135], ['TUT1', 82, 187, 468, 108], ['SOV1', 98, 298, 444, 149],
            ]), 'AC-12 classic hit rectangles');
            await page.evaluate(async () => {
                const { JsxRenderer } = await import('/src/gui/jsx/JsxRenderer.ts');
                const get = JsxRenderer.prototype.getPalette;
                JsxRenderer.prototype.getPalette = function (key) {
                    const result = get.call(this, key);
                    if (/^ldscrn[as]\.pal$/i.test(key)) {
                        window.__loadPalette = key;
                        JsxRenderer.prototype.getPalette = get;
                    }
                    return result;
                };
            });
            await banner(page, 'AC-14 | Load ' + map + ' with ' + palette);
            await page.locator('[data-campaign="' + id + '"]').click();
            await page.waitForFunction(() => window.__ra2debug?.worldScene && window.__ra2debug.game.currentTick > 0, null, { timeout });
            const entry = await page.evaluate(() => {
                document.getElementById('edition-caption').remove();
                const { gameOpts, currentTick } = window.__ra2debug.game;
                return { ...gameOpts.campaign, speed: gameOpts.gameSpeed, tick: currentTick, palette: window.__loadPalette };
            });
            expect(entry.palette === palette, 'AC-14 ' + palette);
            expect(entry.speed === 6 && entry.campaignId === id && entry.scenario.toLowerCase() === map, 'AC-19 ' + map);
            await caption(page, 'AC-19 | ' + map + ' at speed 6 for 600 ticks (10 game seconds)');
            await page.waitForFunction(tick => window.__ra2debug.game.currentTick >= tick + 600, entry.tick, { timeout });
            log(map + ' ran 600 ticks (10 game seconds) from tick ' + entry.tick);
            expect(!errors.length, 'AC-19 ' + errors.join('\n'));
        }
        const menu = await saveMenu(page, expect, timeout);
        await caption(page, 'AC-20 | Save the Allied mission and reload the page');
        await menu.open();
        const tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        const slot = await menu.save(name);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitForShell(page, timeout);
        await dismissAudioPrompt(page);
        await atMenu(page, timeout);
        await banner(page, 'AC-20 | Restore the Allied mission at tick ' + tick);
        await openSinglePlayer(page);
        await menu.click('LoadSavedGame');
        await page.evaluate(async () => {
            const { GameScreen } = await import('/src/gui/screen/game/GameScreen.ts');
            const start = GameScreen.prototype.onGameStart;
            GameScreen.prototype.onGameStart = function (...args) {
                GameScreen.prototype.onGameStart = start;
                window.__restoredTick = args[1].currentTick;
                return start.apply(this, args);
            };
        });
        await page.locator('[data-save-id="' + slot + '"]').click();
        await menu.click('LoadGame');
        await page.waitForFunction(saved => window.__ra2debug?.game?.currentTick > saved, tick, { timeout });
        expect(await page.evaluate(saved => {
            document.getElementById('edition-caption').remove();
            return window.__restoredTick === saved && window.__ra2debug.game.gameOpts.campaign.campaignId === 'ALL1';
        }, tick), 'AC-20 resumed from tick ' + tick);
        await caption(page, 'AC-20 | Allied mission continued from tick ' + tick);
        expect(!errors.length, errors.join('\n'));
    } finally {
        page.off('pageerror', onError);
        await page.evaluate(async ({ starts, name, previousSpeed }) => {
            if (previousSpeed === null) localStorage.removeItem('_r_campSpeed');
            else localStorage.setItem('_r_campSpeed', previousSpeed);
            const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
            const store = await campaignStorage();
            for (const row of await store.list()) {
                if (row.header.name === name || /^auto-(all|sov)01t\.map\.ra2save$/i.test(row.name)) await store.delete(row.name);
            }
            for (const [id, bytes] of starts) await store.write(id, new Uint8Array(bytes));
        }, { starts, name, previousSpeed });
    }
}
