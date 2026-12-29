// AC-32..36. Menu only, no simulation ticks.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pageUrl } from '../lib/config.mjs';
import { profileDir } from '../lib/profileStore.mjs';
import { atMenu, click, dismissAudioPrompt, retryNoWebgl, uiText, waitForShell } from '../lib/browser.mjs';
import { StorageKey } from '../../src/LocalPrefs.ts';
import { GameResSource } from '../../src/engine/gameRes/GameResSource.ts';

export const description = 'Choose an edition, switch twice, recover from missing files and migrate an older profile';
export const boot = 'self';

async function markers(page, write) {
    return page.evaluate(async ([key, write]) => {
        if (write) localStorage.setItem(key, '6');
        const values = [localStorage.getItem(key)];
        const root = await navigator.storage.getDirectory();
        for (const name of ['saves-ra2', 'replays-ra2']) {
            const dir = await root.getDirectoryHandle(name, {create: write});
            const file = await dir.getFileHandle('edition-choice-test.txt', {create: write});
            if (write) {
                const stream = await file.createWritable();
                await stream.write(name);
                await stream.close();
            }
            values.push(await (await file.getFile()).text());
        }
        return values;
    }, [StorageKey.CampSpeed, write]);
}

export async function run({launch, config, expect, log}) {
    const timeout = config.bootTimeoutMs;
    const desktop = {width: 1024, height: 768};
    const url = pageUrl('?shell=1&movies=0');
    for (const older of [false, true]) await retryNoWebgl(async () => {
        const profile = 'edition-choice-test-' + randomUUID();
        let context;
        try {
            const browser = await launch({profile, record: false, resetState: false, edition: null});
            context = browser.context;
            const {page} = browser;
            await page.setViewportSize(desktop);
            const chooser = page.locator('dialog.edition-chooser');
            const classic = chooser.getByRole('button', {name: 'Red Alert 2'});
            const browse = page.locator('.browse-buttons button').first();
            async function shot(name, caption) {
                await page.evaluate(text => {
                    const label = document.createElement('div');
                    label.id = 'choice-caption';
                    label.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:black;color:white;padding:6px;font:16px sans-serif;pointer-events:none';
                    label.textContent = text;
                    (document.querySelector('dialog.edition-chooser') ?? document.body).append(label);
                }, caption);
                await page.screenshot({path: path.join(config.outDir, 'edition-choice-' + name + '.png')});
                await page.locator('#choice-caption').evaluate(node => node.remove());
            }
            async function menu(edition, action, name, caption, saved = edition) {
                const csf = edition === 'ra2' ? 'general.csf' : 'generalmd.csf';
                await Promise.all([
                    page.waitForEvent('console', {timeout, predicate: msg => msg.text().includes('CSF file "' + csf + '" loaded.')}),
                    action(),
                ]);
                await waitForShell(page, timeout);
                await dismissAudioPrompt(page);
                await atMenu(page, timeout);
                const stored = await page.evaluate(key => localStorage.getItem(key), StorageKey.Edition);
                expect(stored === saved && !await chooser.isVisible() && !await browse.isVisible(),
                    caption, {stored, csf, ui: await uiText(page)});
                await shot(name, caption);
            }
            if (older) {
                await page.goto(pageUrl('gameres/manifest.json'));
                await page.evaluate(([key, value]) => localStorage.setItem(key, value),
                    [StorageKey.GameRes, String(GameResSource.Local)]);
                await menu('yr', () => page.goto(url), 'migration', 'AC-33 Earlier profile opens Yuri’s Revenge');
                return;
            }

            await page.goto(url);
            await classic.waitFor({timeout});
            expect(!await browse.isVisible() && !/Single Player/i.test(await uiText(page)),
                'AC-32 Chooser precedes folder and menu', await uiText(page));
            for (const size of [desktop, {width: 390, height: 844}]) {
                await page.setViewportSize(size);
                const boxes = await chooser.locator('button').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
                expect(boxes.length === 2 && boxes.every(b => b.height >= 44 && b.width >= 44 &&
                    b.left >= 0 && b.right <= size.width && b.top >= 0 && b.bottom <= size.height),
                    'AC-32 Both buttons fit', boxes);
                await shot('chooser-' + size.width, 'AC-32 Choose a game at ' + size.width + ' x ' + size.height);
            }
            await page.setViewportSize(desktop);
            await page.keyboard.press('Escape');
            await page.keyboard.press('Escape');
            // The browser closes the dialog and the page opens it again a moment later.
            await page.waitForTimeout(500);
            expect(await classic.isVisible(), 'AC-32 Esc keeps the question');
            await page.reload();
            await classic.waitFor({timeout});
            log('AC-32 a reload without a choice asks again');
            expect(await classic.evaluate(node => node === document.activeElement), 'AC-32 Classic has focus');
            await menu('ra2', () => page.keyboard.press('Enter'), 'classic', 'AC-32 Enter opens Red Alert 2');
            await menu('ra2', () => page.reload(), 'reload', 'AC-34 Reload remembers Red Alert 2');
            const before = await markers(page, true);
            await menu('yr', () => click(page, "Yuri's Revenge"), 'expansion', 'AC-35 Switch to Yuri’s Revenge');
            await menu('ra2', () => click(page, 'Red Alert 2'), 'return', 'AC-35/36 Switch back to Red Alert 2');
            const after = await markers(page, false);
            expect(JSON.stringify(before) === JSON.stringify(after), 'AC-36 Speed, save and replay survive', {before, after});

            // Keep the next seed from repairing the missing expansion archive.
            await page.evaluate(async () => {
                const root = await navigator.storage.getDirectory();
                const manifest = await (await fetch('/gameres/manifest.json')).json();
                const parts = manifest.files.find(f => /(^|\/)ra2md\.mix$/i.test(f.path)).path.split('/');
                const file = parts.pop();
                let dir = root;
                for (const part of parts) dir = await dir.getDirectoryHandle(part);
                await dir.removeEntry(file);
            });
            await context.route('**/gameres/manifest.json', route => route.fulfill({status: 404}));
            await click(page, "Yuri's Revenge");
            const back = page.getByRole('button', {name: 'Choose another game'});
            await back.waitFor({timeout});
            await shot('missing', 'AC-35 Missing expansion files open the folder dialog');
            await back.click();
            await classic.waitFor({timeout});
            expect(await page.evaluate(key => localStorage.getItem(key), StorageKey.Edition) === 'yr',
                'AC-35 Opening the chooser keeps the current edition');
            await shot('back', 'AC-35 Choose another game from the folder dialog');
            await menu('ra2', () => classic.click(), 'recovered', 'AC-35 Return to Red Alert 2 without importing');
            await page.evaluate(keys => keys.forEach(key => localStorage.removeItem(key)), [StorageKey.Edition, StorageKey.GameRes]);
            await menu('ra2', () => page.goto(url + '&edition=ra2'), 'link', 'AC-38 A link opens Red Alert 2 and stores no choice', null);
            await page.goto(url);
            await classic.waitFor({timeout});
            log('AC-32 a profile opened only through a link is still asked');
            log('Edition round trip and folder recovery complete');
        } finally {
            try {
                await context?.close();
            } finally {
                await fs.rm(profileDir(profile), {recursive: true, force: true, maxRetries: 10, retryDelay: 250});
            }
        }
    });
}
