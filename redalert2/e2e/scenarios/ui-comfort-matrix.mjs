// The three sizes at the window sizes people play at, with a frame of each.
//
// Before and after of ui-comfort-scale: the menu at its original size and
// filled, then the match at 100% and with the automatic HUD. The windows are
// stated in device pixels, so one run covers one display scale (E2E_DSF).
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { toSkirmish } from '../lib/browser.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';
import { layoutState, resizeDevice } from '../lib/layout.mjs';
import { expectClose, expectEqual } from '../lib/report.mjs';

export const boot = 'menu';
export const shell = false;
export const description = 'Menu, HUD and map sizes at 720p, 1080p, 1440p and 4K, speed 6';

const WINDOWS = [[1280, 720, 1], [1920, 1080, 1.5], [2560, 1440, 2], [3840, 2160, 3]];

/** The menu buttons slide in again after every size change; wait until they rest and take clicks. */
async function menuAtRest(page) {
    await page.waitForFunction(() => {
        // A hidden button has no width: while they slide, all of them are hidden.
        const now = [...document.querySelectorAll('.menu-button')].filter(node => node.getBoundingClientRect().width).map((node) => {
            const { x, y, width } = node.getBoundingClientRect();
            return [node.textContent, Math.round(x), Math.round(y), Math.round(width)].join();
        }).join(';');
        const rest = window.__menuRest?.now === now ? window.__menuRest : (window.__menuRest = { now, since: performance.now() });
        return now && performance.now() - rest.since > 800;
    }, null, { polling: 100, timeout: 30_000 });
}

/** Click with the real mouse, so the test crosses the scaled root the way a player does. */
async function mouseClick(page, label) {
    const box = await page.evaluate((wanted) => {
        const node = [...document.querySelectorAll('*')]
            .filter(el => !el.children.length && (el.textContent ?? '').trim().toLowerCase() === wanted)
            .pop();
        const rect = node?.getBoundingClientRect();
        if (!rect) return null;
        const at = [rect.x + rect.width / 2, rect.y + rect.height / 2];
        const top = document.elementFromPoint(...at);
        return { at, hit: top === node, top: top?.outerHTML.slice(0, 160), node: node.outerHTML.slice(0, 160) };
    }, label.toLowerCase());
    if (!box) throw new Error(`No "${label}" on screen`);
    if (!box.hit) throw new Error(`"${label}" is covered: ${JSON.stringify(box)}`);
    await page.mouse.click(...box.at);
}

export async function run({ page, config, expect, table }) {
    await mkdir(config.outDir, { recursive: true });
    const dpr = await page.evaluate(() => devicePixelRatio);
    const shot = name => page.screenshot({ path: join(config.outDir, `ui-comfort-${name}-dpr${dpr}.png`) });
    const resize = ([width, height]) => resizeDevice(page, width, height);
    const set = values => page.evaluate((wanted) => {
        const graphics = window.__ra2debug.generalOptions.graphics;
        for (const [key, value] of Object.entries(wanted)) graphics[key].value = value;
    }, values);
    const rows = [];

    for (const size of WINDOWS) {
        await resize(size);
        for (const fillMenu of [false, true]) {
            await set({ fillMenu });
            await caption(page, `UI comfort sizes | AC-7 menu ${fillMenu ? 'fills the screen' : 'original'} at ${size[0]}x${size[1]}`);
            await menuAtRest(page);
            const state = await layoutState(page);
            // The renderer's debug handle exists only in a match.
            const ratio = state.backing[0] / state.logical[0];
            const fit = Math.min(state.inner[0] * dpr / 800, state.inner[1] * dpr / 600);
            const drawn = (await page.evaluate(() => {
                const canvas = document.querySelector('#ra2web-root canvas');
                return canvas.getBoundingClientRect().width / canvas.clientWidth;
            })) * dpr;
            rows.push({ window: size.slice(0, 2).join('x'), what: fillMenu ? 'menu fill' : 'menu 1:1', scale: drawn.toFixed(3), 'canvas / texel': ratio.toFixed(3) });
            expectClose(drawn, fillMenu ? fit : 1, 0.01, `AC-7 menu scale at ${size[0]}`);
            expectClose(ratio, fillMenu ? Math.ceil(fit - 1e-6) : 1, 0.01, `AC-7 menu canvas ratio at ${size[0]}`);
            expect(state.rootTop >= -0.5 && state.rootBottom <= state.inner[1] + 0.5, `AC-7 menu not cropped at ${size[0]}`);
            await shot(`menu-${size[1]}-${fillMenu ? 'fill' : 'original'}`);
        }
    }

    await resize(WINDOWS[1]);
    await caption(page, 'UI comfort sizes | AC-7 the settings, opened with the mouse in a filled menu');
    await menuAtRest(page);
    await mouseClick(page, 'Options');
    await page.getByText(/^Menu Size$/).waitFor({ state: 'visible' });
    await page.waitForTimeout(1000);
    await shot('options-fill');
    await mouseClick(page, 'Reset Sizes');
    await page.waitForTimeout(500);
    expectEqual(await page.evaluate(() => {
        const { fillMenu, uiScale, mapScale } = window.__ra2debug.generalOptions.graphics;
        return [fillMenu.value, uiScale.value, mapScale.value];
    }), [false, 1, 1], 'AC-15 the reset button');
    await menuAtRest(page);
    await shot('options-original');
    await mouseClick(page, 'Back');
    await page.getByText(/^Single Player$/i).last().waitFor({ state: 'visible' });

    await toSkirmish(page, { speed: 6, frame: false });
    const extraTiles = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        window.__e2eCast = { game };
        const own = [...localPlayer.getOwnedObjects()][0].tile;
        return [{ rx: own.rx, ry: own.ry }];
    });
    expect((await revealCast(page, [], { extraTiles })).clear, 'the start is out of the shroud');
    for (const [index, size] of WINDOWS.entries()) {
        await resize(size);
        await set({ uiScale: 1, mapScale: 1 });
        await page.waitForTimeout(500);
        expect((await frameCast(page, [], { extraTiles, maxZoom: 1 })).visible, `the start is in view at ${size[0]}`);
        if (!index) await markAction(page, { caption: 'UI comfort sizes | AC-2 the match' });
        let classic;
        for (const uiScale of [1, -1]) {
            await set({ uiScale });
            await caption(page, `UI comfort sizes | AC-2 HUD ${uiScale === 1 ? '100%' : 'Auto'} at ${size[0]}x${size[1]}`);
            await page.waitForTimeout(700);
            const state = await layoutState(page);
            const texel = state.zoom * state.ratio;
            const sidebar = await page.evaluate(() => window.__ra2debug.gameScreen.hud.sidebarWidth) * state.ratio;
            rows.push({ window: size.slice(0, 2).join('x'), what: uiScale === 1 ? 'HUD 100%' : 'HUD Auto', scale: state.ratio, 'canvas / texel': texel.toFixed(4), 'sidebar, px': sidebar });
            expectClose(texel, 1, 1e-4, `AC-2 one device pixel per map texel at ${size[0]}`);
            expectEqual(state.ratio, uiScale === 1 ? 1 : Math.min(size[2], size[0] / 800, size[1] / 600), `AC-5 HUD scale at ${size[0]}`);
            if (uiScale === 1) classic = sidebar;
            else expectClose(sidebar, classic * state.ratio, 1, `AC-5 the sidebar grows by the scale at ${size[0]}`);
            await shot(`game-${size[1]}-${uiScale === 1 ? 'classic' : 'auto'}`);
        }
    }
    table('  sizes', rows);
}
