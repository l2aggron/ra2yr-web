import path from 'node:path';
import { pageUrl } from '../lib/config.mjs';
import { caption, frameCast, markAction, revealCast, spawnCast } from '../lib/game.mjs';

export const description = 'Mission score AC-5,8,13,15 | ALL01 at speed 6, pause, destroy three enemies and continue';
export const boot = 'menu';

export async function run({ page, config, expect, log }) {
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    const timeout = config.bootTimeoutMs;
    await page.goto(pageUrl('?campaign=ALL1&speed=6'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__ra2debug?.game ||
        [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
        null, { timeout });
    const ok = page.getByRole('button', { name: /^OK$/i });
    if (await ok.isVisible()) await ok.click();

    await page.waitForFunction(() => {
        const debug = window.__ra2debug;
        return debug?.worldScene && debug.helpers && debug.game?.currentTick > 0;
    }, null, { timeout });
    const mission = await page.evaluate(async () => {
        const { Engine } = await import('/src/engine/Engine.ts');
        const { IniFile } = await import('/src/data/IniFile.ts');
        const { ObjectType } = await import('/src/engine/type/ObjectType.ts');
        const { game, gameScreen } = window.__ra2debug;
        // The clock starts when the loading screen goes; the first frames come later.
        const lead = gameScreen.missionTimer.elapsed();
        const start = performance.now() - lead;
        const map = new IniFile(Engine.vfs.openFile('all01umd.map'));
        const ranking = map.getSection('Ranking');
        const get = key => gameScreen.strings.get(key);
        const home = game.map.getStartViewLocation();
        return {
            start, lead, tick: game.currentTick, speed: game.gameOpts.gameSpeed, scenario: game.gameOpts.campaign.scenario,
            anchor: { rx: home.x, ry: home.y }, infantry: ObjectType.Infantry,
            title: get(ranking.getString('UnderParTitle')), message: get(ranking.getString('UnderParMessage')),
            parLabel: get('GUI:ParTime'), yourLabel: get('GUI:YourTime'),
            heads: get('GUI:HeadsTaken'), back: get('GUI:Return'), next: get('GUI:Continue'),
        };
    });
    expect(mission.speed === 6 && mission.scenario.toLowerCase() === 'all01umd.map', 'ALL01 at speed 6');
    {
        await page.evaluate(() => window.__e2eCast = { scene: [] });
        const tiles = { extraTiles: [mission.anchor] };
        const reveal = await revealCast(page, ['scene'], tiles);
        const framed = await frameCast(page, ['scene'], tiles);
        expect(reveal.clear && framed.visible, 'HomeCell visible and clear');
    }
    // The opening of ALL01 locks the player's input, and a locked HUD takes no click and no key.
    const unlocked = await page.waitForFunction(() => {
        const { game, gameScreen } = window.__ra2debug;
        return game.currentTick > 150 && !gameScreen.playerUi.worldInteraction.inputLocked && game.currentTick;
    }, null, { timeout });
    log(`input free at tick ${await unlocked.jsonValue()}`);
    await markAction(page, { caption: 'Mission score AC-5 | Pause in the briefing for three seconds' });
    await page.evaluate(() => window.__ra2debug.gameScreen.pointer.unlock());
    await page.waitForFunction(() => !document.pointerLockElement, null, { timeout });
    const point = await page.evaluate(() => {
        const { renderer, gameScreen: { hud } } = window.__ra2debug;
        const rect = renderer.getCanvas().getBoundingClientRect();
        const button = hud.getImage('diplobtn.shp');
        const x = hud.viewport.width - hud.sidebarWidth + 12 + button.width / 2;
        const y = hud.getImage('credits.shp').height + 4 + button.height / 2;
        // The HUD counts logical pixels; the display scale makes them differ from CSS pixels.
        const scale = rect.width / hud.viewport.width;
        return { x: rect.left + x * scale, y: rect.top + y * scale };
    });
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.mouse.click(point.x, point.y);
    const body = page.locator('.campaign-briefing > div:last-child');
    await body.waitFor({ state: 'visible', timeout: 15_000 });
    const clock = () => page.evaluate(() => ({ now: performance.now(), tick: window.__ra2debug.game.currentTick }));
    // The turn that opened the menu may still finish.
    await page.waitForTimeout(250);
    const pause = await clock();
    await page.waitForTimeout(3000);
    const resume = await clock();
    expect(resume.tick === pause.tick, 'AC-5 briefing paused the game');
    await page.getByText(mission.back, { exact: true }).last().click({ timeout });
    await body.waitFor({ state: 'hidden', timeout });

    await caption(page, 'Mission score AC-8 | Destroy three enemy conscripts for the player');
    await spawnCast(page, { victims: [-1, 0, 1].map(dx => ['E2', mission.infantry, dx, 2, 'enemy']) },
        { anchor: mission.anchor, freeze: ['victims'] });
    const reveal = await revealCast(page, ['victims']);
    const framed = await frameCast(page, ['victims']);
    expect(reveal.clear && framed.visible, 'AC-8 victims visible and clear');
    const win = await page.evaluate(() => {
        const { game, localPlayer, gameScreen } = window.__ra2debug;
        // The clock stops after the savour delay and the EVA line, just before the result text goes.
        const hide = gameScreen.hideGameResult.bind(gameScreen);
        gameScreen.hideGameResult = () => {
            window.__clockStop ??= performance.now();
            window.__missionKills = game.getAllPlayers().filter(p => p.isInPlayerControl)
                .reduce((sum, p) => sum + p.getMissionKills(), 0);
            hide();
        };
        // The base of the player may shoot a victim first; that is a kill of the player too.
        for (const victim of window.__e2eCast.victims) {
            if (!victim.isDestroyed) game.destroyObject(victim, { player: localPlayer });
        }
        const now = performance.now();
        game.flagToWin();
        return { now, tick: game.currentTick };
    });
    await page.waitForFunction(() => window.__clockStop, null, { timeout });
    const { stop, kills } = await page.evaluate(() => ({ stop: window.__clockStop, kills: window.__missionKills }));
    expect(stop - win.now > 1000, 'AC-4 the clock runs through the savour delay', stop - win.now);
    const seconds = Math.floor((stop - mission.start - (resume.now - pause.now)) / 960);
    log(`AC-5 the clock led the first sample by ${Math.round(mission.lead)} ms`);
    expect(mission.lead < 5000, 'AC-5 the clock starts with the mission', mission.lead);
    log(`AC-5 speed 6, ticks ${mission.tick} to ${win.tick}, pause at ${pause.tick}, expected ${seconds} score seconds`);
    await page.locator('.mission-score').waitFor({ state: 'visible', timeout });
    // The in-game caption needs a running game, and it ended.
    await page.evaluate(() => {
        const label = document.createElement('div');
        label.id = 'score-test-caption';
        label.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:black;color:white;font:16px sans-serif;pointer-events:none';
        label.textContent = 'Mission score AC-15 | Rank, message, kills, par and active time';
        document.body.append(label);
    });
    await page.waitForFunction(({ title, message, heads, parLabel, yourLabel }) => {
        const text = name => document.querySelector('.mission-score .' + name)?.textContent;
        return text('rank') === title && text('message') === message && text('your-time')?.length === 8 &&
            text('heads') === heads && text('par-label') === parLabel && text('your-label') === yourLabel;
    }, mission, { timeout });
    const text = name => page.locator('.mission-score .' + name).textContent();
    expect(kills >= 3 && await text('kills') === String(kills), 'AC-8 kills of the houses under control', kills);
    expect(await text('par-time') === '00:20:00', 'AC-15 normal par time');
    const actual = (await text('your-time')).split(':').reduce((n, part) => n * 60 + Number(part), 0);
    expect(Math.abs(actual - seconds) <= 1, 'AC-5 active time within one second', { actual, seconds });
    await page.screenshot({ path: path.join(config.outDir, 'campaign-score.png') });
    await page.evaluate(() => document.getElementById('score-test-caption').remove());
    await page.getByText(mission.next, { exact: true }).last().click({ timeout });
    await page.waitForFunction(() => {
        const game = window.__ra2debug?.game;
        return game?.currentTick > 0 && game.gameOpts.campaign?.scenario.toLowerCase() === 'all02umd.map';
    }, null, { timeout });
    await caption(page, 'Mission score AC-13 | Continue loaded ALL02 at speed 6');
}
