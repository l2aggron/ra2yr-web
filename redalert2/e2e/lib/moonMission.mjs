// The player of FirstMissionPlay.test.ts in the browser: it acts before each game turn and
// only through the action queue, as a human's clicks do. Nothing here changes the game.
import { caption, markAction, panTo } from './game.mjs';

export function beforeMission(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => {
        // GameLoader looks for xmas.mix or halloween.mix by the calendar. The dev server has neither, the game goes on.
        if (message.type() === 'error' && !message.text().startsWith("Couldn't load festive assets")) errors.push(message.text());
    });
    return errors;
}

/** Keep the listeners active through game teardown. */
export async function playMoon(page, goal, { log, label, limitTicks, errors }) {
    await page.evaluate(async goal => {
        const { missionPlayer, moonHouses, moonObjectives } = await import('/src/test/support/missionPlayer.ts');
        const { GameStatus } = await import('/src/game/Game.ts');
        const debug = window.__ra2debug;
        const { game, localPlayer } = debug;
        const play = missionPlayer(game, localPlayer.name, debug.actionFactory, debug.actionQueue, goal);
        const turns = debug.gameScreen.gameTurnMgr;
        const doGameTurn = turns.doGameTurn.bind(turns);
        let popupSnapshot;
        turns.doGameTurn = (...args) => {
            play();
            const advanced = doGameTurn(...args);
            if (debug.resultPopupType) popupSnapshot ??= window.__moon();
            return advanced;
        };
        // Hold the game across disposal and check whether another popup replaced the first.
        window.__moonEnd = () => ({
            ended: game.status === GameStatus.Ended, tick: game.currentTick, popup: debug.resultPopupType,
        });
        window.__moon = () => {
            if (popupSnapshot) return popupSnapshot;
            const owned = localPlayer.getOwnedObjects();
            const units = owned.filter(o => !o.isBuilding()), yard = owned.find(o => o.name === 'NACNST');
            const army = units.filter(o => o.name !== 'LUNR');
            const focus = game.currentTick < 24600 && yard ? [yard] : army.length ? army : owned;
            // The unit in the middle of the army, never an empty cell between two groups.
            const mx = focus.reduce((s, o) => s + o.tile.rx, 0) / focus.length, my = focus.reduce((s, o) => s + o.tile.ry, 0) / focus.length;
            const near = o => Math.hypot(o.tile.rx - mx, o.tile.ry - my);
            const middle = [...focus].sort((a, b) => near(a) - near(b))[0];
            return {
                tick: game.currentTick, credits: localPlayer.credits, units: units.length, buildings: owned.length - units.length,
                left: moonHouses.map(name => game.getPlayerByName(name).getOwnedObjects().filter(o => moonObjectives.includes(o.name)).length),
                flags: [1, 2, 3].map(id => +game.triggers.getLocalVariable(id)).join(''),
                result: game.localResult, popup: debug.resultPopupType, popupTick: debug.resultPopupTick,
                at: middle && { rx: middle.tile.rx, ry: middle.tile.ry },
            };
        };
    }, goal);
    await markAction(page, { caption: label('The mission begins.') });
    const rows = [];
    let shown = 0;
    let last = await page.evaluate(() => window.__moon());
    let moved = Date.now();
    while (!last.popup && last.tick < limitTicks) {
        try {
            if (last.at) await panTo(page, last.at);
            await caption(page, label(`Tick ${last.tick}. Units ${last.units}, buildings ${last.buildings}, credits ${last.credits}. Key buildings left: ${last.left.join(', ')}`));
        } catch (error) {
            // The screen can close between the poll and either camera operation.
            if (!await page.evaluate(() => window.__moonEnd().ended && !window.__ra2debug.game)) throw error;
            last = await page.evaluate(() => window.__moon());
            break;
        }
        if (last.tick >= shown) {
            log(`  ${last.tick}: credits ${last.credits}, units ${last.units}, buildings ${last.buildings}, left ${last.left.join('/')}, flags ${last.flags}`);
            shown = last.tick - last.tick % 3000 + 3000;
        }
        rows.push(last);
        await page.waitForTimeout(1500);
        const next = await page.evaluate(() => window.__moon());
        // A loaded machine can hold one tick longer than a poll; only a long stop is a stall.
        if (next.tick !== last.tick) moved = Date.now();
        if (Date.now() - moved > 30000 && !next.popup) throw new Error(`the game stands still at tick ${next.tick}: ${JSON.stringify(next)}, errors ${errors.join(' | ')}`);
        last = next;
    }
    if (last.popup) {
        await page.waitForFunction(() => window.__moonEnd().ended, null, { timeout: 30000 });
        if (last.popup === 'defeat') {
            // A lost mission asks to replay before it leaves (SPEC-HSCN-93). No opens the main menu.
            const no = await page.evaluate(() => window.__ra2debug.gameScreen.strings.get('TXT_NO'));
            await page.locator('.message-box').getByRole('button', { name: no, exact: true }).click({ timeout: 30000 });
        }
        await page.waitForFunction(() => !window.__ra2debug.game, null, { timeout: 30000 });
        await page.waitForTimeout(500);
        Object.assign(last, await page.evaluate(() => window.__moonEnd()));
    }
    return { last, rows, errors };
}
