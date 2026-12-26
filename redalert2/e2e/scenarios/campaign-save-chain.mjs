// Menu boot seeds the profile. The mission boot helper always sends ?mission=.
import { keepSaves, saveMenu } from './campaign-save.mjs';
import { pageUrl } from '../lib/config.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'Campaign at speed 6, Hard. AC-50 to AC-56 | Restart and load ALL02, then win';
export const boot = 'menu';

export async function run({ page, config, expect, log }) {
    const cleanUp = await keepSaves(page);
    try {
        expect(Number(config.gameSpeed) === 6, 'speed 6');
        const timeout = config.bootTimeoutMs;
        await page.goto(pageUrl('?campaign=ALL1&speed=6&difficulty=hard&movies=0'), { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__ra2debug?.game ||
            [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
            null, { timeout });
        const ok = page.getByRole('button', { name: /^OK$/i });
        if (await ok.isVisible()) await ok.click();

        async function loaded(name, ac) {
            await page.waitForFunction(() => {
                const debug = window.__ra2debug;
                return debug?.worldScene && debug.helpers && debug.game?.currentTick > 0 &&
                    !window.__chainSeen?.has(debug.game);
            }, null, { timeout });
            const probe = await page.evaluate(() => {
                const { game, gameScreen } = window.__ra2debug;
                (window.__chainSeen ??= new WeakSet()).add(game);
                window.__e2eCast = { scene: [] };
                const home = game.map.getStartViewLocation();
                return {
                    campaign: game.gameOpts.campaign, speed: game.gameOpts.gameSpeed, tick: game.currentTick,
                    home: { rx: home.x, ry: home.y },
                    global49: game.triggers.getGlobalVariable('49'),
                    global48: game.triggers.getGlobalVariable('48'),
                    recording: !!gameScreen.replay,
                };
            });
            log(`${ac} ${probe.campaign.scenario} tick ${probe.tick}, speed ${probe.speed}`);
            expect(probe.campaign.scenario.toLowerCase() === name && probe.campaign.campaignId === 'ALL1',
                `${ac} loaded ${name} in ALL1`);
            expect(probe.speed === 6 && probe.campaign.difficulty === 2, `${ac} speed 6 and Hard`);
            // Only HomeCell is in the cast. The trigger actions have no unit target.
            const tiles = { extraTiles: [probe.home] };
            const reveal = await revealCast(page, ['scene'], tiles);
            const framed = await frameCast(page, ['scene'], tiles);
            expect(reveal.clear && framed.visible, `${ac} HomeCell visible and clear`);
            return probe;
        }


        await loaded('all01umd.map', 'AC-52');
        const menu = await saveMenu(page, expect, timeout);
        const win = async () => {
            await page.evaluate(() => window.__ra2debug.game.flagToWin());
            await page.locator('.mission-score').waitFor({ state: 'visible', timeout });
            await menu.click('Continue');
        };
        await markAction(page, { caption: 'AC-52 AC-55 | Win ALL01 with global 49 at speed 6' });
        await page.evaluate(() => window.__ra2debug.game.triggers.toggleGlobalVariable('49', true));
        await win();
        const second = await loaded('all02umd.map', 'AC-52');
        expect(second.global49 && second.campaign.carryOver.globals.includes(49), 'AC-52 global 49 reached ALL02');
        await caption(page, 'AC-52 AC-55 | Save ALL02 with a new global 48');
        await page.evaluate(() => window.__ra2debug.game.triggers.toggleGlobalVariable('48', true));
        await menu.open();
        const manual = await menu.save('Test campaign save ALL02');
        const start = await page.evaluate(async () => {
            const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
            const store = await campaignStorage();
            const rows = (await store.list()).filter(row => row.header.kind === 'start' &&
                /^all0[12]umd[.]map$/i.test(row.header.entry.scenario));
            const row = rows.find(row => row.header.entry.scenario.toLowerCase() === 'all02umd.map');
            return { count: rows.length, entry: (await store.read(row.name)).header.entry };
        });
        expect(start.count === 2 && start.entry.carryOver.globals.includes(49), 'AC-55 one start per mission with entry globals');
        await menu.click('Back');
        await menu.click('LoadGame');
        const manualRow = page.locator('[data-save-id="' + manual + '"]');
        await manualRow.dblclick();
        await menu.answer();
        const restored = await loaded('all02umd.map', 'AC-52');
        expect(restored.global49 && restored.global48 && !restored.recording, 'AC-52 AC-54 snapshot globals without a recorder');
        await caption(page, 'AC-50 | Restart ALL02 from the original entry at tick zero');
        await menu.open();
        await menu.click('AbortMission');
        await page.evaluate(() => {
            const screen = window.__ra2debug.gameScreen;
            const start = screen.onGameStart;
            screen.onGameStart = function (...args) {
                screen.onGameStart = start;
                start.apply(this, args);
                window.__restartTick = args[1].currentTick;
            };
        });
        await menu.click('Restart');
        const restart = await loaded('all02umd.map', 'AC-50');
        expect(await page.evaluate(() => window.__restartTick === 0) &&
            JSON.stringify(restart.campaign) === JSON.stringify(second.campaign) &&
            restart.global49 && !restart.global48, 'AC-50 restart discards changes since entry');
        await caption(page, 'AC-51 AC-53 | Leave, load ALL02 from the main menu and win');
        await menu.open();
        await menu.click('AbortMission');
        await menu.click('Leave');
        await menu.click('SinglePlayer');
        await menu.click('LoadSavedGame');
        // Enable movies only for the load. An intro would call MoviePlayer.play.
        await page.evaluate(async () => {
            const { MoviePlayer } = await import('/src/gui/screen/game/MoviePlayer.ts');
            window.__introCalls = [];
            const play = MoviePlayer.prototype.play;
            MoviePlayer.prototype.play = async name => { window.__introCalls.push(name); };
            window.__restorePlay = () => { MoviePlayer.prototype.play = play; };
            const url = new URL(location.href);
            url.searchParams.delete('movies');
            history.replaceState(null, '', url);
        });
        // No result is pending at the main menu. Load proceeds without a question.
        await manualRow.click();
        await menu.click('LoadGame');
        const replay = await loaded('all02umd.map', 'AC-51');
        expect(replay.global48 && !replay.recording, 'AC-54 no replay recorder after main menu load');
        expect(await page.evaluate(() => {
            window.__restorePlay();
            const url = new URL(location.href);
            url.searchParams.set('movies', '0');
            history.replaceState(null, '', url);
            return !window.__introCalls.length;
        }), 'AC-53 no intro after load');
        await win();
        const third = await loaded('all03umd.map', 'AC-51');
        expect(third.global48 && third.campaign.carryOver.globals.includes(48), 'AC-51 ALL03 inherits the loaded global');
        await caption(page, 'AC-51 | ALL03 inherited global 48 from the loaded mission');
    } finally {
        await cleanUp();
    }
}
