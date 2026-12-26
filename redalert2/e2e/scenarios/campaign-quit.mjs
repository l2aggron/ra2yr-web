import path from 'node:path';
import { atMenu, toSkirmish } from '../lib/browser.mjs';
import { pageUrl } from '../lib/config.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'Campaign quit AC-1,2,4..7 | Restart ALL1 on Hard at speed 6, leave for the main menu, leave a skirmish for its lobby';
export const boot = 'menu';

export async function run({ page, config, expect, log }) {
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    const timeout = config.bootTimeoutMs;
    await page.goto(pageUrl('?campaign=ALL1&difficulty=hard&speed=6'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ra2debug?.game ||
        [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
        null, { timeout });
    const ok = page.getByRole('button', { name: /^OK$/i });
    if (await ok.isVisible()) await ok.click();

    /** Record the EVA lines of this game: a restart and a quit both dispose its EVA. */
    const tapEva = () => page.evaluate(() => {
        const { eva } = window.__ra2debug;
        const play = eva.play.bind(eva);
        window.__quitVox = [];
        eva.play = (name, ...rest) => { window.__quitVox.push(name); return play(name, ...rest); };
    });
    const terminated = () => page.evaluate(() => window.__quitVox.includes('EVA_BattleControlTerminated'));

    async function openDialog(part) {
        const mission = part !== 'skirmish';
        await page.waitForFunction(() => {
            const debug = window.__ra2debug;
            return debug?.worldScene && debug.helpers && debug.game?.currentTick > 150 &&
                !debug.gameScreen.playerUi.worldInteraction.inputLocked;
        }, null, { timeout });
        const anchor = await page.evaluate(() => {
            window.__e2eCast = { scene: [] };
            const home = window.__ra2debug.game.map.getStartViewLocation();
            return { rx: home.x, ry: home.y };
        });
        const tiles = { extraTiles: [anchor] };
        const reveal = await revealCast(page, ['scene'], tiles);
        const framed = await frameCast(page, ['scene'], tiles);
        expect(reveal.clear && framed.visible, 'HomeCell visible and clear');
        if (part === 'restart') await markAction(page, { caption: 'Campaign quit AC-4 AC-6 | Restart ALL1 on Hard at speed 6' });
        else await caption(page, mission ? 'Campaign quit AC-1 | Leave ALL1 for the main menu without a score table'
            : 'Campaign quit AC-2 AC-5 | Leave a skirmish for its lobby without a score table');
        await tapEva();
        await page.evaluate(() => window.__ra2debug.gameScreen.pointer.unlock());
        await page.waitForFunction(() => !document.pointerLockElement, null, { timeout });
        const point = await page.evaluate(() => {
            const { renderer, gameScreen: { hud, strings } } = window.__ra2debug;
            const rect = renderer.getCanvas().getBoundingClientRect();
            const scale = rect.width / hud.viewport.width;
            const button = hud.getImage('optbtn.shp');
            const x = hud.viewport.width - hud.sidebarWidth + 12 + hud.getImage('diplobtn.shp').width + button.width / 2;
            const y = hud.getImage('credits.shp').height + 4 + button.height / 2;
            return {
                x: rect.left + x * scale, y: rect.top + y * scale,
                abort: strings.get('GUI:AbortMission'), restart: strings.get('GUI:Restart'),
                leave: strings.get(strings.has('GUI:Leave') ? 'GUI:Leave' : 'GUI:Quit'),
            };
        });
        await page.mouse.move(point.x, point.y, { steps: 3 });
        await page.mouse.click(point.x, point.y);
        await page.getByText(point.abort, { exact: true }).last().click({ timeout });
        const leave = page.getByText(point.leave, { exact: true }).last();
        await leave.waitFor({ state: 'visible', timeout });
        const restart = page.getByText(point.restart, { exact: true }).last();
        if (mission) await restart.waitFor({ state: 'visible', timeout });
        else expect(!await restart.isVisible(), 'AC-5 no Restart in a skirmish');
        await page.screenshot({ path: path.join(config.outDir, `campaign-quit-${part}.png`) });
        return part === 'restart' ? restart : leave;
    }

    const restart = await openDialog('restart');
    const previous = await page.evaluateHandle(() => window.__ra2debug.game);
    const readMission = () => page.evaluate(() => {
        const { gameOpts, currentTick } = window.__ra2debug.game;
        return { tick: currentTick, speed: gameOpts.gameSpeed, ...gameOpts.campaign };
    });
    const before = await readMission();
    expect(before.scenario.toLowerCase() === 'all01umd.map' && before.difficulty === 2 && before.speed === 6,
        'ALL1 on Hard at speed 6');
    await restart.click({ timeout });
    await page.waitForFunction(old => {
        const game = window.__ra2debug?.game;
        return game && game !== old && game.currentTick > 0;
    }, previous, { timeout });
    await previous.dispose();
    expect(!await terminated(), 'AC-7 Restart is silent');
    const after = await readMission();
    log(`AC-6 ${after.scenario} restarted from tick ${before.tick} to ${after.tick} at speed ${after.speed}`);
    expect(after.tick < before.tick && after.scenario === before.scenario &&
        after.difficulty === before.difficulty && after.speed === before.speed, 'AC-6 fresh mission with the same settings');

    const leave = await openDialog('leave');
    await leave.click({ timeout });
    await atMenu(page, timeout);
    expect(await page.locator('.score-table, .mission-score').count() === 0, 'AC-1 main menu without scores');
    expect(await terminated(), 'AC-1 the termination line was called');

    await toSkirmish(page, { frame: false });
    const quit = await openDialog('skirmish');
    await page.evaluate(() => { window.__ra2debug.skirmishLobby = undefined; });
    await quit.click({ timeout });
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout });
    expect(await page.locator('.score-table').count() === 0, 'AC-2 the lobby without scores');
}
