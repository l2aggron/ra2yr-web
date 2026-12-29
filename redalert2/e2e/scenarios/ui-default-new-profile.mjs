// What a player sees who never touched the sizes: a filled menu, then a match
// with the automatic HUD and the map at 1:1. A saved choice survives a reload.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { StorageKey } from '../../src/LocalPrefs.ts';
import { toMenu, toSkirmish } from '../lib/browser.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';
import { layoutState, resizeDevice } from '../lib/layout.mjs';
import { expectClose, expectEqual } from '../lib/report.mjs';

export const boot = 'menu';
export const shell = false;
export const freshOptions = true;
export const description = 'Sizes of a new profile: menu, reload, match, small windows; speed 6 (AC-15, AC-17, AC-19, AC-20)';

const NEW_PROFILE = [true, -1, 1];
const sizes = page => page.evaluate(() => {
    const { fillMenu, uiScale, mapScale } = window.__ra2debug.generalOptions.graphics;
    return [fillMenu.value, uiScale.value, mapScale.value];
});

export async function run({ page, config, expect }) {
    await mkdir(config.outDir, { recursive: true });
    const dpr = await page.evaluate(() => devicePixelRatio);
    const shot = name => page.screenshot({ path: join(config.outDir, `ui-default-${name}-dpr${dpr}.png`) });
    const stored = () => page.evaluate(key => localStorage.getItem(key), StorageKey.Options);

    expectEqual(await stored(), null, 'AC-17 the profile has no saved options');
    expectEqual(await sizes(page), NEW_PROFILE, 'AC-17 sizes of a new profile');
    await markAction(page, { caption: 'New profile | AC-17 the menu fills the window' });
    for (const [width, height] of [[1920, 1080], [3840, 2160], [640, 480]]) {
        await resizeDevice(page, width, height);
        await caption(page, `New profile | ${width < 800 ? 'AC-20' : 'AC-17'} menu at ${width}x${height}`);
        await page.waitForTimeout(2000);
        const state = await layoutState(page);
        const box = await page.evaluate(() => {
            const canvas = document.querySelector('#ra2web-root canvas');
            const rect = canvas.getBoundingClientRect();
            return { x: rect.width / canvas.clientWidth, y: rect.height / canvas.clientHeight };
        });
        const fit = Math.min(width / 800, height / 600);
        const ac = width < 800 ? 'AC-20' : 'AC-17';
        expectClose(box.x * dpr, fit, 0.01, `${ac} menu scale at ${width}`);
        expectClose(box.x, box.y, 0.005, `${ac} no stretching at ${width}`);
        expect(state.rootTop >= -0.5 && state.rootBottom <= state.inner[1] + 0.5, `${ac} menu not cropped at ${width}`, state);
        await shot(`menu-${width}`);
    }

    await resizeDevice(page, 1920, 1080);
    await page.evaluate(() => {
        const graphics = window.__ra2debug.generalOptions.graphics;
        graphics.fillMenu.value = false;
        graphics.uiScale.value = 1;
    });
    expect(await stored() !== null, 'AC-19 the choice is saved');
    await toMenu(page, { shell: false });
    expectEqual(await sizes(page), [false, 1, 1], 'AC-19 the saved classic sizes survive a reload');
    await page.evaluate(() => window.__ra2debug.generalOptions.graphics.resetSizes());
    expectEqual(await sizes(page), NEW_PROFILE, 'AC-15 reset gives the sizes of a new profile');

    await page.evaluate(key => localStorage.removeItem(key), StorageKey.Options);
    await toMenu(page, { shell: false });
    expectEqual(await sizes(page), NEW_PROFILE, 'AC-17 sizes before the match');
    await toSkirmish(page, { speed: 6, frame: false });
    const extraTiles = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        window.__e2eCast = { game };
        const { rx, ry } = [...localPlayer.getOwnedObjects()][0].tile;
        return [{ rx, ry }];
    });
    expect((await revealCast(page, [], { extraTiles })).clear, 'the start is out of the shroud');
    for (const [width, height, scale] of [[1920, 1080, 1.5], [3840, 2160, 3], [1024, 700, 1]]) {
        await resizeDevice(page, width, height);
        await page.waitForTimeout(700);
        // `visible` compares the clamp in map texels with a margin in HUD pixels; under a scaled HUD they differ by the zoom.
        const { fits, clampOffset, margin, zoom } = await frameCast(page, [], { extraTiles, maxZoom: 1 });
        expect(fits && clampOffset.x * zoom.got <= margin.x && clampOffset.y * zoom.got <= margin.y,
            `the start is in view at ${width}`, { fits, clampOffset, margin, zoom });
        const ac = scale === 1 ? 'AC-20' : 'AC-17';
        await caption(page, `New profile | ${ac} the match at ${width}x${height}, sidebar ${scale * 100}%`);
        await page.waitForTimeout(700);
        const state = await layoutState(page);
        expectClose(state.ratio, scale, 1e-6, `${ac} HUD factor at ${width}`);
        expectClose(state.zoom * state.ratio, 1, 1e-4, `${ac} the map stays 1:1 at ${width}`);
        await shot(`match-${width}`);
    }
    expectEqual(await sizes(page), NEW_PROFILE, 'AC-17 nothing changed the sizes');
}
