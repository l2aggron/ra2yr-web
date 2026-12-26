import { toSkirmish } from '../lib/browser.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';
import { saveMenu } from './campaign-save.mjs';

export const boot = 'menu';
export const description = 'Skirmish save | speed 6 | AC-73 AC-74 AC-75';

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    await toSkirmish(page, { speed: 6, map: 'xeb5.map', frame: false });
    // Warm both paths on the same map. Two Easy allies against one Easy bot: alone or against two, the idle player dies before tick 9700.
    const freshMs = await page.evaluate(async () => {
        const { game, gameScreen: { controller } } = window.__ra2debug;
        const gameOpts = structuredClone(game.gameOpts);
        const countries = game.rules.getMultiplayerCountries().map(country => country.name);
        const seat = (country, index) => ({ countryId: countries.indexOf(country),
            colorId: index, startPos: index, teamId: index < 3 ? 0 : 1 });
        const playerName = gameOpts.humanPlayers[0].name;
        Object.assign(gameOpts, {
            gameMode: 1, credits: 10000, unitCount: 0, superWeapons: false, cratesAppear: false,
            humanPlayers: [{ ...seat('Americans', 0), name: playerName }],
            aiPlayers: ['Russians', 'YuriCountry', 'Americans'].map((country, i) =>
                ({ ...seat(country, i + 1), difficulty: 2 })),
        });
        const start = performance.now();
        await controller.goToScreenBlocking(controller.getCurrentScreenType(), {
            create: true, singlePlayer: true, playerName, gameOpts,
            gameId: 'determinism-double-run', timestamp: 1765670400000,
        });
        window.__ra2debug.gameScreen.gameTurnMgr.setMoviePlaying('skirmish-save', true);
        return performance.now() - start;
    });
    const menu = await saveMenu(page, expect, timeout);
    const name = 'Test skirmish save ' + Date.now();
    try {
        const speed = await page.evaluate(() => {
            const { game, gameScreen, localPlayer } = window.__ra2debug;
            const turns = gameScreen.gameTurnMgr;
            turns.setMoviePlaying('skirmish-save', false);
            for (let i = game.currentTick; i < 8999; i++) turns.doGameTurn(0);
            turns.setMoviePlaying('skirmish-save', true);
            window.__e2eCast = { mcv: localPlayer.getOwnedObjects()[0] };
            if (!window.__e2eCast.mcv) throw Error('The human player is dead at tick ' + game.currentTick);
            return game.speed.value;
        });
        expect(speed === 4, 'Speed 6 runs at 60 ticks/s');
        const revealed = await revealCast(page);
        const framed = await frameCast(page);
        expect(revealed.clear && framed.visible, 'Human MCV in view');
        await markAction(page, { caption: 'Skirmish | AC-73 | Save at tick 9000 (150 s at speed 6)' });
        const saved = await page.evaluate(() => {
            const { game, gameScreen } = window.__ra2debug;
            gameScreen.gameTurnMgr.setMoviePlaying('skirmish-save', false);
            gameScreen.menu.open();
            gameScreen.gameTurnMgr.doGameTurn(0);
            return { tick: game.currentTick, hash: game.getHash() };
        });
        expect(saved.tick === 9000, 'AC-75 save tick');
        await menu.click('SaveGame');
        await page.locator('.campaign-saves input').fill(name, { timeout });
        await menu.click('SaveGame');
        await menu.answer();
        const row = menu.rows.filter({ hasText: name });
        await row.waitFor({ timeout });
        const id = await row.getAttribute('data-save-id');
        await menu.click('Back');
        await page.locator('.campaign-saves').waitFor({ state: 'hidden', timeout });
        await caption(page, 'Skirmish | AC-74 | Original game after 600 ticks (10 s)');
        const original = await page.evaluate(() => {
            const { game, gameScreen } = window.__ra2debug;
            gameScreen.menu.close();
            for (let i = game.currentTick; i < 9600; i++) gameScreen.gameTurnMgr.doGameTurn(0);
            gameScreen.gameTurnMgr.setMoviePlaying('skirmish-save', true);
            return { tick: game.currentTick, hash: game.getHash() };
        });
        await caption(page, 'Skirmish | AC-75 | Compare load time with a fresh start');
        await page.evaluate(() => window.__ra2debug.gameScreen.gameTurnMgr.setMoviePlaying('skirmish-save', false));
        await menu.open();
        await menu.click('LoadGame');
        await page.locator('[data-save-id="' + id + '"]').click({ timeout });
        await menu.click('LoadGame');
        await page.locator('.message-box .dialog-button').first().waitFor({ timeout });
        await page.evaluate(() => {
            const { controller } = window.__ra2debug.gameScreen;
            const enter = controller.goToScreenBlocking;
            let start;
            document.querySelector('.message-box .dialog-button').addEventListener('click', () => {
                start = performance.now();
            }, { capture: true, once: true });
            controller.goToScreenBlocking = async function (...args) {
                controller.goToScreenBlocking = enter;
                await enter.apply(this, args);
                const { gameScreen, game } = window.__ra2debug;
                gameScreen.gameTurnMgr.setMoviePlaying('skirmish-save', true);
                window.__skirmishLoad = { ms: performance.now() - start, tick: game.currentTick, hash: game.getHash() };
            };
        });
        await menu.answer();
        await page.waitForFunction(() => window.__skirmishLoad, null, { timeout });
        const loaded = await page.evaluate(() => window.__skirmishLoad);
        log(JSON.stringify({ saved, loaded, freshMs, overheadMs: loaded.ms - freshMs }));
        expect(loaded.tick === saved.tick && loaded.hash === saved.hash, 'AC-74 loaded hash');
        expect(loaded.ms - freshMs <= 4000, 'AC-75 at most four extra seconds');
        await caption(page, 'Skirmish | AC-74 | Compare hashes at 600 ticks and count bot orders over 1800 ticks (30 s)');
        const result = await page.evaluate(async () => {
            const { ActionType } = await import('/src/game/action/ActionType.ts');
            const { game, gameScreen } = window.__ra2debug;
            const turns = gameScreen.gameTurnMgr;
            const queue = game.botManager.actionQueue;
            const dequeue = queue.dequeueAll;
            let orders = 0, production = 0, hash;
            queue.dequeueAll = function () {
                const actions = dequeue.call(this);
                for (const action of actions) {
                    if (action.actionType === ActionType.OrderUnits) orders++;
                    if (action.actionType === ActionType.UpdateQueue) production++;
                }
                return actions;
            };
            turns.setMoviePlaying('skirmish-save', false);
            try {
                for (let i = 1; i <= 1800; i++) {
                    turns.doGameTurn(0);
                    if (i === 600) hash = game.getHash();
                }
                return { tick: game.currentTick, hash, orders, production };
            } finally {
                delete queue.dequeueAll;
            }
        });
        log(JSON.stringify({ original, result, ticks: 1800, seconds: 30 }));
        expect(original.tick === 9600 && original.hash === result.hash, 'AC-74 same hash after 600 ticks');
        expect(result.tick === 10800 && result.orders > 0 && result.production > 0, 'AC-74 orders and production');
    } finally {
        await page.evaluate(async name => {
            const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
            const store = await campaignStorage();
            for (const row of await store.list()) if (row.header.name === name) await store.delete(row.name);
            window.__ra2debug?.gameScreen?.gameTurnMgr?.setMoviePlaying('skirmish-save', false);
            delete window.__skirmishLoad;
            delete window.__e2eCast;
        }, name);
    }
}
