import path from 'node:path';
import { StorageKey } from '../../src/LocalPrefs.ts';
import { toSkirmish } from '../lib/browser.mjs';
import { caption, markAction } from '../lib/game.mjs';

export const boot = 'menu';
export const description = 'Yuri game menu AC-1 AC-3 | Menu sprite and save validation dialog at speed 6';

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    const bootBackdrop = await page.evaluate(async key => {
        const { Engine } = await import('/src/engine/Engine.ts');
        const { Rules } = await import('/src/game/rules/Rules.ts');
        const countries = new Rules(Engine.getRules()).getMultiplayerCountries();
        const id = countries.findIndex(country => country.name === 'YuriCountry');
        if (id < 0) throw Error('YuriCountry unavailable');
        localStorage.setItem(key, String(id));
        return document.getElementById('ra2web-root').style.getPropertyValue('--res-dlg-bgn');
    }, StorageKey.LastPlayerCountry);
    const speed = await toSkirmish(page, { speed: 6, startPos: config.startPos ?? 1 });
    await page.waitForFunction(() => {
        const ui = window.__ra2debug.gameScreen?.playerUi;
        return ui?.worldInteraction && !ui.worldInteraction.inputLocked;
    }, null, { timeout });
    await page.evaluate(() => window.__ra2debug.gameScreen.pointer.unlock());
    await page.waitForFunction(() => !document.pointerLockElement, null, { timeout });
    const point = await page.evaluate(() => {
        const { renderer, gameScreen: { hud, strings }, game, localPlayer } = window.__ra2debug;
        const rect = renderer.getCanvas().getBoundingClientRect();
        const scale = rect.width / hud.viewport.width;
        const button = hud.getImage('optbtn.shp');
        const x = hud.viewport.width - hud.sidebarWidth + 12 + hud.getImage('diplobtn.shp').width + button.width / 2;
        const y = hud.getImage('credits.shp').height + 4 + button.height / 2;
        return { x: rect.left + x * scale, y: rect.top + y * scale, tick: game.currentTick,
            country: localPlayer.country.name, save: strings.get('GUI:SaveGame') };
    });
    expect(point.country === 'YuriCountry', 'Local player is Yuri', point);
    log(`Speed 6, tick ${point.tick} (${(point.tick / speed.ticksPerSecond).toFixed(2)} s)`);
    await markAction(page, { caption: 'Yuri game menu AC-1 | Open the purple menu' });
    await page.mouse.move(point.x, point.y, { steps: 3 });
    await page.mouse.click(point.x, point.y);
    const save = page.getByText(point.save, { exact: true }).last();
    await save.waitFor({ state: 'visible', timeout });
    const sprite = await page.evaluate(() => {
        const { hud } = window.__ra2debug.gameScreen;
        const { width, height } = hud.viewport;
        const size = width < 800 || height < 600 ? 'sm' : width < 1024 || height < 768 ? 'md' : 'lg';
        const name = `bkgd${size}y.shp`;
        const children = hud.menuContentContainerInner.container.getChildren();
        const builder = children.find(child => child.builder?.shpFile)?.builder;
        return { name, visible: hud.menuContentContainer.isVisible(),
            image: !!builder && builder.shpFile === hud.images.get(name),
            palette: !!builder && builder.palette === hud.palettes.get('uibkgdy.pal') };
    });
    expect(sprite.visible && sprite.image && sprite.palette, 'AC-1 visible Yuri sprite and palette', sprite);
    await page.screenshot({ path: path.join(config.outDir, 'yuri-game-menu.png') });

    // Abort opens a sidebar. An empty description opens a message box without writing a save.
    await caption(page, 'Yuri game menu AC-3 | Empty save description opens a Yuri dialog');
    await save.click({ timeout });
    const input = page.locator('.campaign-saves input');
    await input.fill('', { timeout });
    await input.press('Enter');
    const box = page.locator('.message-box:visible');
    await box.waitFor({ timeout });
    const result = await box.evaluate(async element => {
        const { Engine } = await import('/src/engine/Engine.ts');
        const { shpToPng } = await import('/src/engine/gameRes/shpToPng.ts');
        const style = getComputedStyle(element);
        const css = style.getPropertyValue('--res-dlg-bgn').trim();
        const url = /^url\("([^"]+)"\)$/.exec(style.backgroundImage)?.[1];
        if (!url || !url.startsWith('blob:')) throw Error('Missing dialog blob');
        const actual = new Uint8Array(await (await fetch(url)).arrayBuffer());
        const expected = new Uint8Array(await (await shpToPng(Engine.vfs, 'pudlgbgy.shp', 'dialogy.pal')).arrayBuffer());
        return { css, background: style.backgroundImage,
            matches: actual.length === expected.length && expected.every((value, i) => actual[i] === value) };
    });
    expect(bootBackdrop && result.css !== bootBackdrop && result.css === result.background && result.matches,
        'AC-3 message box uses the Yuri dialog PNG', result);
    await page.screenshot({ path: path.join(config.outDir, 'yuri-game-dialog.png') });
}
