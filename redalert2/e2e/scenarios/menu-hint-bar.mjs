// The bar under the main menu picture: its frame is drawn, and it shows the hint
// of the button under the mouse. Chromium left it black beside the menu video.
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { caption, markAction } from '../lib/game.mjs';
import { resizeDevice } from '../lib/layout.mjs';

export const boot = 'menu';
export const shell = false;
export const description = 'Main menu hint bar at the original and the filled size (AC-1, AC-2, AC-3)';

/** Brightness (0-255) of points given in the menu's 800 x 600 pixels, read from a real screenshot. */
async function brightness(page, file, points) {
    const png = await page.screenshot({ path: file });
    return page.evaluate(async ([data, wanted]) => {
        const bar = document.querySelector('#ra2web-root .menu-tooltip').parentElement.getBoundingClientRect();
        const scale = bar.width / 632;
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext('2d');
        context.drawImage(image, 0, 0);
        const ratio = image.width / innerWidth;
        return wanted.map(([x, y]) => Math.max(...context.getImageData(
            Math.floor((bar.x + (x + 0.5) * scale) * ratio), Math.floor((bar.y + (y - 568 + 0.5) * scale) * ratio), 1, 1).data.slice(0, 3)));
    }, [png.toString('base64'), points]);
}

export async function run({ page, config, expect }) {
    await mkdir(config.outDir, { recursive: true });
    await resizeDevice(page, 1280, 720, 1);
    await markAction(page, { caption: 'Menu hint bar | the bar under the menu picture' });
    for (const fillMenu of [false, true]) {
        await page.evaluate((fill) => { window.__ra2debug.generalOptions.graphics.fillMenu.value = fill; }, fillMenu);
        const name = fillMenu ? 'fill' : 'original';
        await caption(page, `Menu hint bar | ${fillMenu ? 'AC-2' : 'AC-1'} the frame of the bar, menu size ${name}`);
        await page.mouse.move(5, 300);
        await page.waitForTimeout(2500);
        // Columns 2 and 629 of the frame are grey in lwscrnl.shp, the middle is black.
        const [left, right, middle] = await brightness(page, join(config.outDir, `menu-hint-bar-${name}.png`), [[2, 584], [629, 584], [300, 590]]);
        expect(left > 60 && right > 40 && middle < 30, `${fillMenu ? 'AC-2' : 'AC-1'}: the grey frame and the black middle are on screen, ${name}`, { left, right, middle });
        await caption(page, `Menu hint bar | AC-3 the hint of the button under the mouse, menu size ${name}`);
        const button = page.locator('.menu-button', { hasText: 'Options' });
        const box = await button.boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
        await page.waitForTimeout(1000);
        const hint = await page.evaluate(() => {
            const node = document.querySelector('#ra2web-root .menu-tooltip');
            return { text: node.innerText.trim(), fits: node.scrollWidth <= node.clientWidth };
        });
        expect(hint.text.length > 0 && hint.fits, `AC-3: the bar shows the hint, ${name}`, hint);
        await page.screenshot({ path: join(config.outDir, `menu-hint-bar-${name}-hover.png`) });
    }
}
