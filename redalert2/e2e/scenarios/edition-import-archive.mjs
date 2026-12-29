// AC-1 through AC-6. Menu only, no simulation ticks.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { DataStream } from '../../src/data/DataStream.ts';
import { IniFile } from '../../src/data/IniFile.ts';
import { MixFile } from '../../src/data/MixFile.ts';
import { mixDatabase } from '../../src/engine/mixDatabase.ts';
import { mediaNames, requiredFiles } from '../../src/engine/gameRes/installFiles.ts';
import { atMenu, dismissAudioPrompt, retryNoWebgl, uiText, waitForShell } from '../lib/browser.mjs';
import { pageUrl } from '../lib/config.mjs';
import { profileDir } from '../lib/profileStore.mjs';
import { stage } from './edition-import.mjs';

export const description = 'Import RA2 zip and YR 7z archives and play the converted media';
export const boot = 'self';

const timeout = 20 * 60_000;
const tar = promisify(execFile);

async function pack(dir, archive, entries, report) {
    const format = archive.endsWith('.zip') ? ['-a'] : ['--format', '7zip', '--options', '7zip:compression-level=1'];
    // A dot here would prefix the required names with "./" in the archive.
    await tar('C:/Windows/System32/tar.exe', [...format, '-cf', archive, '-C', dir, '--', ...entries], {timeout});
    report(path.basename(archive) + ' packed ' + entries.length + ' entries, ' + (await fs.stat(archive)).size + ' bytes');
}

async function expectedTracks(dir, classic, report) {
    const open = async name => new MixFile(new DataStream(await Bun.file(path.join(dir, name)).arrayBuffer()));
    const tracks = new Set();
    async function collect(name, listed) {
        const mix = await open(name);
        const found = listed.filter(wav => mix.containsFile(wav));
        if (!found.length) throw Error(name + ' contains no listed tracks');
        for (const wav of found) tracks.add(wav.toLowerCase().replace(/\.wav$/, '.mp3'));
        report(name + ' contains ' + found.length + '/' + listed.length + ' listed tracks');
    }
    await collect('theme.mix', mixDatabase.get('theme.mix'));
    if (!classic) {
        const core = await open('ra2md.mix');
        const local = new MixFile(core.openFile('localmd.mix').stream);
        const ini = new IniFile(local.openFile('thememd.ini'));
        const listed = new Set();
        for (const section of ini.getOrderedSections()) {
            const sound = section.getString('Sound');
            if (sound && !/[\\/]/.test(sound)) listed.add(sound.toLowerCase() + '.wav');
        }
        await collect('thememd.mix', [...listed]);
    }
    return [...tracks].sort();
}

async function checkMusic(page, expected, expect, report) {
    const tracks = await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('music');
        const audio = new AudioContext();
        const result = [];
        try {
            for await (const [name, handle] of dir.entries()) {
                if (!/\.mp3$/i.test(name)) continue;
                const file = await handle.getFile();
                const decoded = await audio.decodeAudioData(await file.arrayBuffer())
                    .catch(error => { throw Error(name + ' decode failed ' + error.message); });
                result.push({name, size: file.size, duration: decoded.duration});
            }
            return result;
        } finally {
            await audio.close();
        }
    });
    const names = tracks.map(track => track.name.toLowerCase()).sort();
    report('AC-4 decoded ' + names.length + '/' + expected.length + ' tracks ' + JSON.stringify(tracks));
    expect(JSON.stringify(names) === JSON.stringify(expected), 'AC-4 stored tracks match source', {names, expected});
    for (const track of tracks) {
        expect(track.size > 0 && track.duration > 1, 'AC-4 playable ' + track.name, track);
    }
}

async function checkVideo(page, name, expect, report) {
    const info = await page.evaluate(async ({name, timeout}) => {
        const root = await navigator.storage.getDirectory();
        const file = await (await root.getFileHandle(name)).getFile();
        const video = document.createElement('video');
        video.muted = true;
        const url = URL.createObjectURL(file);
        video.src = url;
        document.body.append(video);
        let timer;
        try {
            const frame = new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(Error(name + ' frame timed out')), timeout);
                video.onerror = () => reject(Error(name + ' ' + video.error.message));
                video.play().then(() => {
                    video.requestVideoFrameCallback((_, data) => resolve(data.presentedFrames));
                }, reject);
            });
            const frames = await frame;
            return {name, size: file.size, frames, width: video.videoWidth, height: video.videoHeight};
        } finally {
            clearTimeout(timer);
            video.pause();
            video.remove();
            URL.revokeObjectURL(url);
        }
    }, {name, timeout});
    report('AC-5 video ' + JSON.stringify(info));
    expect(info.width > 0 && info.frames > 0, 'AC-5 menu video presents a frame', info);
}

export async function run({launch, config, expect, log}) {
    const retail = process.env.E2E_RETAIL_DIR;
    if (!retail) throw Error('Set E2E_RETAIL_DIR to the retail folder containing theme.mix and thememd.mix');
    const files = await fs.readdir(retail, {withFileTypes: true});
    const music = ['theme.mix', 'thememd.mix'].map(name => {
        const entry = files.find(file => file.isFile() && file.name.toLowerCase() === name);
        if (!entry) throw Error('E2E_RETAIL_DIR is missing ' + name + ' in ' + retail);
        return {name, source: path.join(retail, entry.name)};
    });
    await fs.mkdir(config.outDir, {recursive: true});
    for (const edition of ['ra2', 'yr']) await retryNoWebgl(async () => {
        const classic = edition === 'ra2';
        const ac = classic ? 'AC-1' : 'AC-2';
        const profile = 'edition-import-archive-test-' + randomUUID();
        const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'edition-import-archive-test-'));
        const dir = path.join(temp, 'test-files');
        const archive = path.join(temp, classic ? 'test-ra2.zip' : 'test-yr.7z');
        const bad = path.join(temp, 'test-incomplete.zip');
        let last = Date.now();
        function report(message) {
            const now = Date.now();
            log(edition + ' +' + ((now - last) / 1000).toFixed(1) + ' s ' + message);
            last = now;
        }
        let context;
        try {
            await stage(config.gameresDir, dir, classic, false);
            for (const {name, source} of music.slice(0, classic ? 1 : 2)) {
                const dest = path.join(dir, name);
                // Unlink any staged hard link before copying across volumes.
                await fs.rm(dest, {force: true});
                await fs.link(source, dest).catch(() => fs.copyFile(source, dest, fs.constants.COPYFILE_EXCL));
            }
            const required = requiredFiles(classic);
            const sizes = {};
            for (const name of required) sizes[name] = (await fs.stat(path.join(dir, name))).size;
            report('staged ' + required.length + ' required files ' + JSON.stringify(sizes));
            const small = (await fs.readdir(dir, {recursive: true})).map(name => name.replaceAll('\\', '/').toLowerCase())
                .filter(name => /^taunts\/.+\.wav$/.test(name) || /^maps(?:md)?\d\d\.mix$/.test(name)).sort();
            if (!small.some(name => name.startsWith('taunts/'))) throw Error('No taunts in ' + config.gameresDir);
            const tracks = await expectedTracks(dir, classic, report);
            if (classic) await pack(dir, bad, required.filter(name => name !== 'ra2.mix'), report);
            await pack(dir, archive, await fs.readdir(dir), report);

            const browser = await launch({profile, record: false, resetState: false});
            context = browser.context;
            const {page} = browser;
            page.setDefaultTimeout(timeout);
            await context.route('**/gameres/**', route => route.fulfill({status: 404}));
            await context.route('**/general*.csf*', route => route.fulfill({status: 404}));
            await page.addInitScript(() => { delete window.showOpenFilePicker; });
            const browse = page.locator('.browse-buttons button').nth(1);
            const box = page.locator('.basic-error-box');
            async function choose(file) {
                const [picker] = await Promise.all([page.waitForEvent('filechooser'), browse.click()]);
                await picker.setFiles(file);
                report('selected ' + path.basename(file));
            }
            async function shot(name, caption) {
                await page.evaluate(text => {
                    const label = document.createElement('div');
                    label.id = 'archive-caption';
                    label.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:black;color:white;padding:6px;font:16px sans-serif;pointer-events:none';
                    label.textContent = text;
                    document.body.append(label);
                }, edition.toUpperCase() + ' archive import | ' + caption);
                await page.screenshot({path: path.join(config.outDir, 'edition-import-archive-' + edition + '-' + name + '.png')});
                await page.locator('#archive-caption').evaluate(node => node.remove());
            }
            await page.goto(pageUrl('?edition=' + edition));
            await browse.waitFor();
            report('archive picker ready');
            if (classic) {
                await choose(bad);
                await box.waitFor();
                const error = await box.innerText();
                expect(/ra2\.mix/i.test(error), 'AC-6 missing ra2.mix named', error);
                await shot('missing', 'AC-6 Missing ra2.mix reported');
                await box.getByText(/^OK$/i).click();
                report('AC-6 missing file reported');
            }
            await choose(archive);
            await waitForShell(page, timeout);
            report('import and conversion finished');
            expect(!await box.isVisible() && !await browse.isVisible(), ac + ' no import error', await uiText(page));
            await dismissAudioPrompt(page);
            await atMenu(page, timeout);
            const labels = await uiText(page);
            expect(/Single Player/i.test(labels) && !/\b(?:GUI|TXT|TS):/i.test(labels), ac + ' translated menu', labels);
            await shot('menu', ac + ' Translated menu after ' + (classic ? 'zip' : '7z') + ' import');
            report(ac + ' translated menu');
            const stored = await page.evaluate(async names => {
                const root = await navigator.storage.getDirectory();
                const result = {};
                for (const name of names) {
                    const file = await (await root.getFileHandle(name)).getFile();
                    result[file.name] = file.size;
                }
                return result;
            }, required);
            report('AC-3 stored ' + Object.keys(stored).length + ' required files ' + JSON.stringify(stored));
            for (const name of required) expect(stored[name] === sizes[name], 'AC-3 ' + name, {stored, sizes});
            const storedSmall = await page.evaluate(async () => {
                const root = await navigator.storage.getDirectory();
                const names = [];
                for await (const name of root.keys()) if (/^maps(?:md)?\d\d\.mix$/i.test(name)) names.push(name.toLowerCase());
                const taunts = await root.getDirectoryHandle('taunts').catch(() => null); // Absent: the list below then differs.
                if (taunts) for await (const name of taunts.keys()) names.push('taunts/' + name.toLowerCase());
                return names.sort();
            });
            report('AC-3 stored ' + storedSmall.length + '/' + small.length + ' taunts and map archives');
            expect(JSON.stringify(storedSmall) === JSON.stringify(small), 'AC-3 taunts and map archives', {storedSmall, small});
            await checkMusic(page, tracks, expect, report);
            await checkVideo(page, mediaNames(classic).menuVideoFileName, expect, report);
        } finally {
            try {
                await context?.close();
            } finally {
                await Promise.all([temp, profileDir(profile)].map(folder =>
                    fs.rm(folder, {recursive: true, force: true, maxRetries: 10, retryDelay: 250})));
            }
        }
    });
}
