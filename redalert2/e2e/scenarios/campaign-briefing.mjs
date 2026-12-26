import path from 'node:path';
import { pageUrl } from '../lib/config.mjs';
import { frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description = 'ALL1 loading objectives, briefing and pause at speed 6';
export const boot = 'menu';

// The HUD does not exist during loading and hides its debug text in a menu.
function caption(page, line) {
    return page.evaluate(text => {
        const label = document.getElementById('briefing-test-caption') ?? document.createElement('div');
        label.id = 'briefing-test-caption';
        label.style.cssText = 'position:fixed;bottom:0;left:0;z-index:2147483647;background:black;color:white;font:16px sans-serif;pointer-events:none';
        label.textContent = text;
        document.body.append(label);
    }, line);
}

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    // The map can load before a screenshot is taken: hold the loader at its last paint (100%).
    await page.addInitScript(() => {
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = callback => {
            if (window.__releaseLoading !== undefined || !/requestAnimationFrame\(\(\) => resolve\(\)\)/.test(String(callback))) {
                return raf(callback);
            }
            window.__releaseLoading = () => raf(callback);
            return 0;
        };
    });
    await page.goto(pageUrl('?campaign=ALL1&speed=6'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('.campaign-loading') ||
        [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
        null, { timeout });
    const ok = page.getByRole('button', { name: /^OK$/i });
    if (await ok.isVisible()) await ok.click();
    const loading = page.locator('.campaign-loading');
    await loading.waitFor({ state: 'visible', timeout });
    await page.waitForFunction(() => window.__releaseLoading, null, { timeout });
    await caption(page, 'Campaign briefing AC-3 AC-4 AC-5 AC-6 | Loading screen: image, title, objectives, colour');
    const boxes = await loading.evaluate(root => {
        const area = root.getBoundingClientRect();
        function measure(selector) {
            const element = root.querySelector(selector);
            const box = element.getBoundingClientRect();
            return {
                text: element.textContent, lines: element.innerText.split('\n').filter(s => s.trim()).length,
                x: Math.round((box.x - area.x) * 800 / area.width),
                y: Math.round((box.y - area.y) * 600 / area.height),
                width: Math.round(box.width * 800 / area.width),
            };
        }
        return [measure('.mission-title'), measure('.mission-objectives'), getComputedStyle(root).color];
    });
    await page.screenshot({ path: path.join(config.outDir, 'campaign-briefing-loading.png') });
    await page.evaluate(() => { window.__releaseLoading(); });
    await page.waitForFunction(() => {
        const debug = window.__ra2debug;
        return debug?.worldScene && debug.helpers && debug.game?.currentTick > 0;
    }, null, { timeout });
    const mission = await page.evaluate(async () => {
        const { Engine } = await import('/src/engine/Engine.ts');
        const { game, gameScreen } = window.__ra2debug;
        const section = Engine.getIni('missionmd.ini').getSection('ALL01UMD.MAP');
        const text = key => gameScreen.strings.get(section.getString(key));
        const home = game.map.getStartViewLocation();
        window.__e2eCast = { scene: [] };
        return {
            home: { rx: home.x, ry: home.y }, speed: game.gameOpts.gameSpeed,
            id: game.gameOpts.campaign.campaignId, title: text('LSLoadMessage'),
            objectives: text('LSLoadBriefing'), briefing: text('Briefing'),
            back: gameScreen.strings.get('GUI:Return'),
            color: game.rules.colors.get('SovietLoad').asHexString(),
            tips: ['Tip:BriefingButton', 'Tip:DiplomacyButton'].map(key => {
                let shown = false;
                gameScreen.hud.get3DObject().traverse(node => {
                    if (node.userData.tooltip === gameScreen.strings.get(key)) shown = true;
                });
                return shown;
            }),
        };
    });
    expect(mission.speed === 6 && mission.id === 'ALL1', 'ALL1 at speed 6');
    const [title, objectives, color] = boxes;
    const rgb = mission.color.match(/[0-9a-f]{2}/gi).map(part => parseInt(part, 16)).join(', ');
    expect(color === `rgb(${rgb})`, 'AC-6 SovietLoad colour', { color, rgb });
    expect(mission.tips[0] && !mission.tips[1], 'AC-14 briefing hint on the sidebar button', mission.tips);
    expect(title.text === mission.title && title.x === 10 && title.y === 10, 'AC-4 mission title', title);
    expect(objectives.text === mission.objectives && objectives.x === 20 && objectives.y === 60 &&
        objectives.width === 400 && objectives.lines > 1 &&
        objectives.lines === mission.objectives.split('\n').filter(s => s.trim()).length,
        'AC-5 multiline objectives', objectives);

    const tiles = { extraTiles: [mission.home] };
    const reveal = await revealCast(page, ['scene'], tiles);
    const framed = await frameCast(page, ['scene'], tiles);
    expect(reveal.clear && framed.visible, 'HomeCell visible and clear');
    const tick = () => page.evaluate(() => window.__ra2debug.game.currentTick);
    const noMenu = () => page.evaluate(() => !window.__ra2debug.gameScreen.menu.getCurrentScreen());
    // The opening of ALL01 locks the player's input, and a locked HUD takes no click and no key.
    const unlocked = await page.waitForFunction(() => {
        const { game, gameScreen } = window.__ra2debug;
        return game.currentTick > 150 && !gameScreen.playerUi.worldInteraction.inputLocked && game.currentTick;
    }, null, { timeout });
    log(`input free at tick ${await unlocked.jsonValue()}`);
    await caption(page, 'Campaign briefing AC-15 | Tab leaves the mission running');
    await markAction(page);
    expect(await noMenu(), 'AC-10 no automatic briefing');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(400);
    expect(await noMenu(), 'AC-15 no diplomacy screen');
    await caption(page, 'Campaign briefing AC-10 | Click the sidebar briefing button');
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
    await page.screenshot({ path: path.join(config.outDir, 'campaign-briefing-open.png') });
    expect(await body.textContent() === mission.briefing, 'AC-10 mission briefing');
    await caption(page, 'Campaign briefing AC-12 | The tick stays fixed for 1.5 seconds');
    await page.waitForTimeout(250);
    const paused = await tick();
    await page.waitForTimeout(1500);
    const after = await tick();
    log(`AC-12 speed 6, 1.5 s, ticks ${paused} to ${after}`);
    expect(after === paused, 'AC-12 paused');
    await caption(page, 'Campaign briefing AC-13 | Return resumes the mission');
    await page.getByText(mission.back, { exact: true }).last().click({ timeout });
    await body.waitFor({ state: 'hidden', timeout });
    await page.waitForTimeout(1500);
    const resumed = await tick();
    log(`AC-13 speed 6, 1.5 s, ticks ${after} to ${resumed}`);
    expect(await noMenu() && resumed > after, 'AC-13 game resumed');
    await page.evaluate(() => document.getElementById('briefing-test-caption')?.remove());
}
