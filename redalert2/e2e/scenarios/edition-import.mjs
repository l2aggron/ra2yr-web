// AC-21/22, 24–26, 28/29, 31. Menu only, no simulation ticks.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pageUrl } from '../lib/config.mjs';
import { profileDir } from '../lib/profileStore.mjs';
import { atMenu, dismissAudioPrompt, retryNoWebgl, uiText, waitForShell } from '../lib/browser.mjs';
import { requiredFiles, optionalFile, tauntsDir } from '../../src/engine/gameRes/installFiles.ts';

export const description = 'Import both editions through the folder picker without a seed or bundled strings';
export const boot = 'self';

export async function stage(source, dest, classic, incomplete) {
    await fs.mkdir(dest);
    async function link(name) {
        const from = path.join(source, name);
        const to = path.join(dest, name);
        await fs.link(from, to).catch(() => fs.copyFile(from, to));
    }
    for (const entry of await fs.readdir(source, { withFileTypes: true })) {
        const name = entry.name.toLowerCase();
        if (incomplete && /^ra2(md)?\.mix$/.test(name)) continue;
        if (entry.isFile() && (requiredFiles(classic).includes(name) || optionalFile(name, classic))) {
            await link(entry.name);
        } else if (entry.isDirectory() && name === tauntsDir) {
            await fs.mkdir(path.join(dest, entry.name));
            for (const file of await fs.readdir(path.join(source, entry.name))) {
                if (/\.wav$/i.test(file)) await link(path.join(entry.name, file));
            }
        }
    }
}

export async function run({launch, config, expect, log}) {
    const timeout = config.bootTimeoutMs;
    await fs.mkdir(config.outDir, {recursive: true});
    for (const edition of ['yr', 'ra2']) await retryNoWebgl(async () => {
        const profile = 'edition-import-test-' + randomUUID();
        const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'edition-import-test-'));
        const classic = edition === 'ra2';
        const ac = classic ? 'AC-25' : 'AC-24';
        const bad = path.join(temp, 'test-incomplete');
        const good = path.join(temp, 'test-complete');
        let context;
        try {
            await stage(config.gameresDir, bad, classic, true);
            await stage(config.gameresDir, good, classic, false);
            const browser = await launch({profile, record: false, resetState: false});
            context = browser.context;
            const {page} = browser;
            // The dev server seeds every page from /gameres/; a player's build has no such folder.
            await context.route('**/gameres/**', route => route.fulfill({status: 404}));
            await context.route('**/general*.csf*', route => route.fulfill({status: 404}));
            await context.route('https://unpkg.com/**', route => route.abort());
            const browse = page.locator('.browse-buttons button').first();
            const box = page.locator('.basic-error-box');
            const ok = box.getByText(/^OK$/i);
            async function choose() {
                const [picker] = await Promise.all([page.waitForEvent('filechooser'), browse.click()]);
                return picker;
            }
            async function shot(name, caption) {
                await page.evaluate(text => {
                    const label = document.createElement('div');
                    label.id = 'edition-import-caption';
                    label.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:black;color:white;padding:6px;font:16px sans-serif;pointer-events:none';
                    label.textContent = text;
                    document.body.append(label);
                }, edition.toUpperCase() + ' folder import | ' + caption);
                await page.screenshot({path: path.join(config.outDir, 'edition-import-' + edition + '-' + name + '.png')});
                await page.locator('#edition-import-caption').evaluate(node => node.remove());
            }
            async function menu() {
                await waitForShell(page, timeout);
                expect(!await box.isVisible() && !await browse.isVisible(), ac + ' no import dialog', await uiText(page));
                await dismissAudioPrompt(page);
                await atMenu(page, timeout);
                const labels = await uiText(page);
                expect(/Single Player/i.test(labels) && !/\b(?:GUI|TXT|TS):/i.test(labels), 'AC-31 translated menu', labels);
            }
            await page.goto(pageUrl('?edition=' + edition));
            await browse.waitFor({timeout: 60_000}).catch(async error => {
                await shot('no-prompt', 'The folder dialog did not show');
                throw error;
            });
            await shot('prompt', 'AC-28 Empty storage asks for the game folder');
            const picker = await choose();
            await picker.element().dispatchEvent('cancel');
            expect(await browse.isVisible() && await browse.isEnabled(), 'AC-29 Cancel leaves the picker usable');
            await (await choose()).setFiles(bad);
            await box.waitFor({timeout});
            const error = await box.innerText();
            expect(error.includes('ra2.mix') && (classic || error.includes('ra2md.mix')), 'AC-21 All missing names', error);
            const mixes = await page.evaluate(async () => {
                const root = await navigator.storage.getDirectory();
                const files = [];
                for await (const name of root.keys()) if (/\.mix$/i.test(name)) files.push(name);
                return files;
            });
            expect(!mixes.length, 'AC-22 No archives written', mixes);
            await shot('missing', 'AC-21/22 Missing archives leave storage empty');
            await ok.click();
            await (await choose()).setFiles(good);
            await box.waitFor({timeout});
            const notice = await box.innerText();
            expect(/music/i.test(notice) && /menu video/i.test(notice), 'AC-26 Missing media notice', notice);
            await shot('media', 'AC-26 The game works without music and menu video');
            await ok.click();
            await menu();
            await shot('menu', ac + ' / AC-31 Menu labels from the installation');
            await page.reload();
            await menu();
            if (classic) {
                await page.goto(pageUrl('?edition=yr'));
                await browse.waitFor({timeout});
                expect(!await box.isVisible(), 'AC-28 Expansion needs more files');
                await shot('switch', 'AC-28 Switching to Yuri’s Revenge asks for a folder');
            }
            log(edition + ' imported and reloaded');
        } finally {
            try {
                await context?.close();
            } finally {
                for (const dir of [temp, profileDir(profile)]) {
                    await fs.rm(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 250});
                }
            }
        }
    });
}
