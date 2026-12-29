// The first screen of a new player asks for the game folder. The menu is filled
// from the start, so this dialog is scaled too: it must stay whole and clickable.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pageUrl } from '../lib/config.mjs';
import { profileDir } from '../lib/profileStore.mjs';
import { retryNoWebgl } from '../lib/browser.mjs';
import { resizeDevice } from '../lib/layout.mjs';

export const boot = 'self';
export const description = 'First-start folder dialog at 640x480, 1080p and 4K (AC-17, AC-20), then dialog and splash on resize (import-dialog-not-relaid AC-1, AC-2)';

export async function run({ launch, config, expect }) {
    await fs.mkdir(config.outDir, { recursive: true });
    await retryNoWebgl(async () => {
        const profile = 'ui-default-first-start-test-' + randomUUID();
        let context;
        try {
            const browser = await launch({ profile, record: false, resetState: false });
            context = browser.context;
            const { page } = browser;
            // A player's build has no /gameres/ folder to seed from.
            await context.route('**/gameres/**', route => route.fulfill({ status: 404 }));
            await context.route('**/general*.csf*', route => route.fulfill({ status: 404 }));
            await context.route('https://unpkg.com/**', route => route.abort());
            const browse = page.locator('.browse-buttons button').first();
            function measure() {
                return browse.evaluate((node) => {
                    const { left, top, right, bottom } = node.getBoundingClientRect();
                    const rootEl = document.getElementById('ra2web-root');
                    const root = rootEl.getBoundingClientRect();
                    const splash = [...rootEl.children].find(el =>
                        el.style.position === 'relative' && el.style.backgroundPosition === '50% 50%'
                    )?.getBoundingClientRect();
                    const box = node.closest('.message-box').getBoundingClientRect();
                    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
                    return {
                        splash: splash && [splash.left, splash.top, splash.right, splash.bottom],
                        button: [left, top, right, bottom], root: [root.left, root.top, root.right, root.bottom],
                        dialog: [box.left, box.top, box.right, box.bottom],
                        inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
                        centred: Math.abs((box.left + box.right) / 2 - innerWidth / 2) < 3,
                        whole: root.left >= -0.5 && root.top >= -0.5 && root.right <= innerWidth + 0.5 && root.bottom <= innerHeight + 0.5,
                        fills: Math.abs(root.width - innerWidth) < 4 && Math.abs(root.height - innerHeight) < 4,
                        clickable: node === hit || node.contains(hit),
                    };
                });
            }
            const fresh = {};
            for (const [width, height] of [[1920, 1080], [3840, 2160], [640, 480], [1350, 669]]) {
                await resizeDevice(page, width, height);
                await page.goto(pageUrl('?edition=yr'));
                await browse.waitFor({ timeout: 60_000 });
                const state = await measure();
                fresh[width] = state.dialog;
                const ac = width < 800 ? 'AC-20' : 'AC-17';
                expect(state.inside && state.centred && state.whole && state.fills && state.clickable, `${ac} the folder dialog is whole and clickable at ${width}`, state);
                await page.screenshot({ path: path.join(config.outDir, `ui-default-first-start-${width}.png`) });
            }
            for (const [width, height] of [[1920, 1080], [640, 480], [1350, 669]]) {
                await resizeDevice(page, width, height);
                await page.waitForFunction(() => {
                    const root = document.getElementById('ra2web-root').getBoundingClientRect();
                    return Math.abs(root.width - innerWidth) < 4 && Math.abs(root.height - innerHeight) < 4;
                }, undefined, { timeout: 5_000 });
                const state = await measure();
                expect(state.inside && state.centred && state.whole && state.clickable,
                    `import-dialog-not-relaid AC-1 the folder dialog stays centred, whole and clickable at ${width}x${height}`, state);
                expect(state.dialog.every((edge, i) => Math.abs(edge - fresh[width][i]) <= 1),
                    `import-dialog-not-relaid AC-1 the folder dialog stands where a fresh start puts it at ${width}x${height}`, { dialog: state.dialog, fresh: fresh[width] });
                expect(!!state.splash && state.splash.every((edge, i) => Math.abs(edge - state.root[i]) <= 1),
                    `import-dialog-not-relaid AC-2 the splash covers the root at ${width}x${height}`, state);
                await page.screenshot({ path: path.join(config.outDir, `ui-default-first-start-resize-${width}.png`) });
            }
        } finally {
            await context?.close();
            await fs.rm(profileDir(profile), { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
        }
    });
}
