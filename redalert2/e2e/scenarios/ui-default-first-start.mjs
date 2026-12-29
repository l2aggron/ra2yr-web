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
export const description = 'The folder dialog of a new player at 640x480, 1080p and 4K (AC-17, AC-20)';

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
            for (const [width, height] of [[1920, 1080], [3840, 2160], [640, 480]]) {
                await resizeDevice(page, width, height);
                // Every size is a start of its own: the dialog is placed once, when it opens.
                await page.goto(pageUrl('?edition=yr'));
                await browse.waitFor({ timeout: 60_000 });
                const state = await browse.evaluate((node) => {
                    const { left, top, right, bottom } = node.getBoundingClientRect();
                    const root = document.getElementById('ra2web-root').getBoundingClientRect();
                    // The outermost element narrower than the page is the dialog.
                    let panel = node;
                    while (panel.parentElement && panel.parentElement.id !== 'ra2web-root' && panel.parentElement.getBoundingClientRect().width < root.width - 2) panel = panel.parentElement;
                    const box = panel.getBoundingClientRect();
                    const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
                    return {
                        button: [left, top, right, bottom], root: [root.left, root.top, root.right, root.bottom],
                        dialog: [box.left, box.top, box.right, box.bottom],
                        inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
                        centred: Math.abs((box.left + box.right) / 2 - innerWidth / 2) < 3,
                        whole: root.left >= -0.5 && root.top >= -0.5 && root.right <= innerWidth + 0.5 && root.bottom <= innerHeight + 0.5,
                        clickable: node === hit || node.contains(hit),
                    };
                });
                const ac = width < 800 ? 'AC-20' : 'AC-17';
                expect(state.inside && state.centred && state.whole && state.clickable, `${ac} the folder dialog is whole and clickable at ${width}`, state);
                await page.screenshot({ path: path.join(config.outDir, `ui-default-first-start-${width}.png`) });
            }
        } finally {
            await context?.close();
            await fs.rm(profileDir(profile), { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
        }
    });
}
