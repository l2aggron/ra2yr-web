import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { toSkirmish } from '../lib/browser.mjs';
import { caption, markAction, revealCast, frameCast } from '../lib/game.mjs';
import { setUiScale } from '../lib/layout.mjs';
import { expectClose, expectEqual } from '../lib/report.mjs';

export const boot = 'menu';
export const shell = false;
export const description = 'Independent menu, HUD and map sizes at speed 6';

const menu = page => page.evaluate(() => {
    const canvas = document.querySelector('#ra2web-root canvas');
    const rect = canvas.getBoundingClientRect();
    return {
        width: 800 * rect.width / canvas.clientWidth,
        height: 600 * rect.height / canvas.clientHeight,
        backing: canvas.width / canvas.clientWidth,
        filter: getComputedStyle(canvas).imageRendering,
        window: [innerWidth, innerHeight],
    };
});

const map = page => page.evaluate(() => {
    const { worldScene, renderer, gameScreen, game } = window.__ra2debug;
    const ratio = renderer.constructor.activePixelRatio;
    return {
        tick: game.currentTick, ratio,
        texel: worldScene.cameraZoom.getZoom() * ratio,
        sidebar: gameScreen.hud.sidebarWidth * ratio,
    };
});

export async function run({ page, config, expect, log }) {
    await mkdir(config.outDir, { recursive: true });
    const label = text => caption(page, 'UI comfort scale | ' + text);
    const shot = async name => {
        await page.waitForTimeout(350);
        await page.screenshot({ path: join(config.outDir, 'ui-comfort-' + name + '.png') });
    };
    const dpr = await page.evaluate(() => devicePixelRatio);
    // Leave room for a full 2x HUD and a fractional menu at every display scale.
    await page.setViewportSize({ width: Math.ceil(1920 / dpr), height: Math.ceil(1320 / dpr) });
    await label('AC-7 Original menu');
    await shot('menu-before');
    await page.evaluate(() => {
        const debug = window.__ra2debug;
        const g = debug.generalOptions.graphics;
        g.fillMenu.value = true;
        g.uiScale.value = 1.5;
        // Observe the first world draw, before toSkirmish waits for steady play.
        // The match sets `renderer` last, right before that draw; `worldScene` comes earlier, without it.
        Object.defineProperty(debug, 'renderer', {
            configurable: true,
            set(renderer) {
                Object.defineProperty(debug, 'renderer', { configurable: true, writable: true, enumerable: true, value: renderer });
                const draw = renderer.renderScene;
                renderer.renderScene = function (current) {
                    if (current === debug.worldScene) {
                        window.__firstComfortFrame = [this.constructor.activePixelRatio,
                            debug.gameScreen.viewport.value.hudScale, current.cameraZoom.getZoom()];
                        this.renderScene = draw;
                    }
                    return draw.call(this, current);
                };
            },
        });
    });
    await label('AC-7 Filled menu, original proportions');
    await shot('menu-after');
    const filled = await menu(page);
    const fit = Math.min(filled.window[0] / 800, filled.window[1] / 600);
    expectClose(filled.width, 800 * fit, 0.1, 'AC-7 menu width');
    expectClose(filled.height, 600 * fit, 0.1, 'AC-7 menu height');
    expectEqual(filled.backing, Math.ceil(fit * dpr), 'AC-7 whole backing ratio');
    expect(filled.filter !== 'pixelated', 'AC-7 smooth minification');

    await label('AC-9 First map frame uses the HUD layout');
    await toSkirmish(page, { speed: 6, frame: false });
    const first = await page.evaluate(() => window.__firstComfortFrame);
    expectEqual(first?.slice(0, 2), [1.5, 1.5], 'AC-9 first draw and HUD');
    expectClose(first?.[2] * 1.5, 1, 1e-5, 'AC-9 first map texels');
    // Only ground tiles participate. Open the radar without staging a base.
    const extraTiles = await page.evaluate(() => {
        const { game, gameScreen, minimap } = window.__ra2debug;
        Object.defineProperty(gameScreen.sidebarModel, 'radarEnabled', { configurable: true, value: true });
        window.__e2eCast = { game };
        return [-5, 5].map(offset => {
            const { rx, ry } = minimap.canvasCoordsToTile(minimap.size.width / 2 + offset, minimap.size.height / 2);
            return { rx, ry };
        });
    });
    expect((await revealCast(page, [], { extraTiles })).clear, 'AC-11/12 both targets revealed');
    expect((await frameCast(page, [], { extraTiles, maxZoom: 1 })).visible, 'AC-11/12 both targets framed');
    await markAction(page, { caption: 'UI comfort scale | AC-2 HUD at 150%' });
    const start = Date.now();
    const before = await map(page);
    await shot('hud-before');
    await label('AC-2 HUD at 200%, same map texels');
    await setUiScale(page, 2);
    const hud = await map(page);
    expectEqual(hud.ratio, 2, 'AC-2 effective HUD scale');
    expect(hud.sidebar > before.sidebar, 'AC-2 wider sidebar');
    expectClose(hud.texel, before.texel, 1e-5, 'AC-2 unchanged map');
    await shot('hud-after');
    await label('AC-3 Map at 200%, same sidebar');
    await page.evaluate(() => { window.__ra2debug.generalOptions.graphics.mapScale.value = 2; });
    await shot('map-after');
    const enlarged = await map(page);
    expectEqual(enlarged.sidebar, hud.sidebar, 'AC-3 fixed sidebar');
    expectClose(enlarged.texel, 2 * hud.texel, 1e-5, 'AC-3 enlarged map');
    await page.evaluate(() => {
        window.__ra2debug.generalOptions.graphics.mapScale.value = 1;
        document.exitPointerLock();
    });
    await page.waitForTimeout(500);
    await label('AC-11 Hover the projected tile centre at 200% HUD');
    const points = await page.evaluate(([ground, target]) => {
        const { game, renderer, worldScene, minimap, uiScene, worldInteraction } = window.__ra2debug;
        const canvas = renderer.getCanvas();
        const rect = canvas.getBoundingClientRect();
        const project = (p, scene) => {
            p.project(scene.getCamera?.() ?? scene.camera);
            const v = scene.viewport;
            if (Math.abs(p.x) >= 1 || Math.abs(p.y) >= 1) throw new Error('Target outside viewport');
            return [rect.left + (v.x + (1 + p.x) * v.width / 2) * rect.width / canvas.clientWidth,
                rect.top + (v.y + (1 - p.y) * v.height / 2) * rect.height / canvas.clientHeight];
        };
        const tile = game.map.tiles.getByMapCoords(ground.rx, ground.ry);
        const point = worldScene.camera.position.clone().set((tile.rx + 0.5) * 256,
            tile.z * 128 * Math.sqrt(2 / 3), (tile.ry + 0.5) * 256);
        const wrapper = minimap.wrapperObj;
        const radar = wrapper.localToWorld(wrapper.position.clone().set(
            minimap.size.width / 2 + 5, minimap.size.height / 2, 0));
        const pan = worldInteraction.minimapHandler.mapPanningHelper.computeCameraPanFromTile(target.rx, target.ry);
        return { ground: project(point, worldScene), radar: project(radar, uiScene), pan,
            before: worldScene.cameraPan.getPan() };
    }, extraTiles);
    await page.mouse.move(...points.ground);
    await page.waitForFunction(({ rx, ry }) => {
        const tile = window.__ra2debug.worldInteraction.getCurrentHover()?.tile;
        return tile?.rx === rx && tile?.ry === ry;
    }, extraTiles[0]);
    await shot('hover');
    await label('AC-12 Click radar to centre the camera');
    await page.mouse.click(...points.radar);
    await page.waitForTimeout(500);
    const pan = await page.evaluate(() => window.__ra2debug.worldScene.cameraPan.getPan());
    expect(Math.abs(pan.x - points.before.x) > 1, 'AC-12 camera moved');
    // A CSS click rounds to a pixel. Allow one radar pixel of ground distance.
    expectClose(pan.x, points.pan.x, 60, 'AC-12 radar column');
    expectClose(pan.y, points.pan.y, 30, 'AC-12 radar row');
    await shot('radar');
    log('Speed 6, ' + ((await map(page)).tick - before.tick) + ' ticks in ' + ((Date.now() - start) / 1000) + ' s');
    await label('AC-10 Quit to the filled menu');
    await page.evaluate(() => {
        const menu = window.__ra2debug.gameScreen.menu;
        menu._onQuit.dispatch(menu);
    });
    await page.waitForFunction(() => !window.__ra2debug.gameScreen);
    await shot('menu-return');
    expectEqual(await menu(page), filled, 'AC-10 menu geometry restored');
}
