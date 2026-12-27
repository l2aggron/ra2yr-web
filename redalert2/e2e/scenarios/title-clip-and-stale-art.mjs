// The plain desktop URL, the one the player opens, heals stale art in storage
// and plays the title clip. menu-art-stale-and-title-loop AC-1 and AC-2.
//
// AC-1: a truncated loading-screen picture is put into origin-private storage;
//       one load of the plain URL (no `?shell=1`) brings the bundle's file back.
// AC-2: on the main menu the clip is visible, runs, and shows changing pixels.
//       A paused clip keeps one frame, so the pixels are the real proof.
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { atMenu, dismissAudioPrompt, waitForShell } from '../lib/browser.mjs';
import { pageUrl } from '../lib/config.mjs';
import { markAction } from '../lib/game.mjs';

export const description = 'The plain URL restores a stale loading screen in storage and plays the title clip';
export const boot = 'menu';

const PICTURE = /(^|\/)glsl\.png$/i;

async function banner(page, text) {
    await page.evaluate((line) => {
        const box = document.getElementById('title-clip-caption') ?? document.createElement('div');
        box.id = 'title-clip-caption';
        box.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:#000c;color:white;padding:5px;font:16px sans-serif;pointer-events:none';
        box.textContent = line;
        document.body.append(box);
    }, text);
}

/** The size of a stored file; with `cut`, the file is first cut to that many bytes. */
const stored = (page, file, cut = null) => page.evaluate(async ([name, bytes]) => {
    const segments = name.split('/');
    const leaf = segments.pop();
    let dir = await navigator.storage.getDirectory();
    for (const segment of segments) dir = await dir.getDirectoryHandle(segment);
    const handle = await dir.getFileHandle(leaf);
    if (bytes !== null) {
        const old = await (await handle.getFile()).slice(0, bytes).arrayBuffer();
        const out = await handle.createWritable();
        await out.write(old);
        await out.close();
    }
    return (await handle.getFile()).size;
}, [file, cut]);

/** The clip's state and a coarse picture of the frame it shows. */
const clipProbe = () => {
    const video = document.querySelector('.video-wrapper video');
    if (!video) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0, 32, 32);
    const box = video.getBoundingClientRect();
    return {
        paused: video.paused, time: video.currentTime, width: box.width, height: box.height,
        pixels: [...context.getImageData(0, 0, 32, 32).data],
    };
};

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    const picture = await page.evaluate(async (source) => {
        const manifest = await (await fetch('/gameres/manifest.json')).json();
        return manifest.files.find((file) => new RegExp(source, 'i').test(file.path)) ?? null;
    }, PICTURE.source);
    expect(!!picture, 'the bundle holds the loading-screen picture', picture);
    if (!picture) return;
    const stale = await stored(page, picture.path, 1000);
    expect(stale === 1000, 'the stored picture is stale before the load', { stale, bundle: picture.size });

    await page.goto(pageUrl('?movies=0'), { waitUntil: 'domcontentloaded' });
    await waitForShell(page, timeout);
    await dismissAudioPrompt(page);
    await atMenu(page, timeout);
    const plain = await page.evaluate(() => !new URLSearchParams(location.search).has('shell'));
    const healed = await stored(page, picture.path);
    expect(plain && healed === picture.size, 'AC-1 one load of the plain URL restores the bundle\'s picture',
        { plain, healed, bundle: picture.size });

    await banner(page, 'AC-2 | the title clip on the main menu is running');
    await markAction(page);
    const first = await page.evaluate(clipProbe);
    expect(!!first && first.width > 0 && first.height > 0, 'AC-2 the title clip is on the menu',
        first && { width: first.width, height: first.height });
    if (!first) return;
    const samples = [first];
    for (let i = 0; i < 6; i++) {
        await page.waitForTimeout(500);
        samples.push(await page.evaluate(clipProbe));
    }
    const moved = samples.slice(1).map((sample, i) => sample.pixels
        .filter((value, k) => Math.abs(value - samples[i].pixels[k]) > 12).length);
    log(`  clip times ${samples.map((sample) => sample.time.toFixed(2)).join(' ')}; changed values ${moved.join(' ')}`);
    expect(samples.every((sample) => !sample.paused), 'AC-2 the clip is never paused');
    expect(new Set(samples.map((sample) => sample.time)).size === samples.length, 'AC-2 the clip time advances at every sample');
    expect(moved.filter((count) => count > 0).length >= 3, 'AC-2 the picture of the clip changes', { moved });
    await mkdir(config.outDir, { recursive: true });
    await page.screenshot({ path: path.join(config.outDir, 'title-clip-menu.png') });
}
