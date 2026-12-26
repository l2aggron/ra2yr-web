import path from 'node:path';
import { pageUrl } from '../lib/config.mjs';
import { markAction } from '../lib/game.mjs';

export const boot = 'menu';
export const description = 'ALL1 at speed 6, intro input and action 10 pause';

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    const video = page.locator('.mission-movie video');
    async function label(text) {
        await video.evaluate((element, line) => {
            const caption = document.createElement('div');
            caption.style.cssText = 'position:fixed;bottom:0;left:0;background:black;color:white;font:16px sans-serif';
            caption.textContent = line;
            element.parentNode.append(caption);
        }, text);
    }
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    await page.goto(pageUrl('?campaign=ALL1&speed=6&movies=1'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('.mission-movie') ||
        [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
        null, { timeout });
    const ok = page.getByRole('button', { name: /^OK$/i });
    if (await ok.isVisible()) await ok.click();
    await video.waitFor({ state: 'visible', timeout });
    await label('Mission movies AC-6 AC-11 AC-12 | Intro before loading, release Escape to skip');
    await markAction(page, { lead: 0 });
    expect(await video.evaluate(v => v.src.endsWith('/a01_f00e.webm')), 'AC-6 ALL1 intro');
    await page.mouse.click(100, 100);
    await page.keyboard.press('a');
    await page.waitForFunction(() => document.querySelector('.mission-movie video')?.currentTime > 0.5);
    await page.keyboard.down('Escape');
    expect(await video.isVisible(), 'AC-12 click, A and Esc down leave the intro playing');
    expect(await page.locator('.campaign-loading').count() === 0, 'AC-6 no loading screen during intro');
    await page.keyboard.up('Escape');
    await video.waitFor({ state: 'detached', timeout: 3000 });
    await page.waitForFunction(() => window.__ra2debug?.game?.currentTick > 0, null, { timeout });
    const start = await page.evaluate(async () => {
        const { TriggerMovieEvent } = await import('/src/game/event/TriggerScreenEvents.ts');
        const { ChannelType } = await import('/src/engine/sound/ChannelType.ts');
        const { game, gameScreen, eva } = window.__ra2debug;
        const muted = gameScreen.mixer.isMuted(ChannelType.Master);
        const pauses = eva.pauseCount;
        game.events.dispatch(new TriggerMovieEvent(5));
        return { tick: game.currentTick, speed: game.gameOpts.gameSpeed, muted, pauses };
    });
    expect(start.speed === 6, 'AC-11 mission started at speed 6');
    await label('Mission movies AC-14 AC-16 | Action 10 holds the tick and silences EVA and effects');
    const time = await video.evaluate(v => v.currentTime);
    await page.waitForFunction(t => document.querySelector('.mission-movie video')?.currentTime > t + 1, time);
    const sample = () => page.evaluate(async () => {
        const { ChannelType } = await import('/src/engine/sound/ChannelType.ts');
        const { game, gameScreen, eva } = window.__ra2debug;
        return { tick: game.currentTick, muted: gameScreen.mixer.isMuted(ChannelType.Master), pauses: eva.pauseCount };
    });
    const held = await sample();
    const clip = await video.evaluate(v => ({ src: v.src, time: v.currentTime }));
    expect(clip.src.endsWith('/a01_f04e.webm') && held.tick === start.tick, 'AC-14 action 10 holds simulation');
    expect(held.muted && held.pauses === start.pauses + 1, 'AC-16 master muted and EVA paused');
    await page.screenshot({ path: path.join(config.outDir, 'mission-movies.png') });
    await page.keyboard.press('Escape');
    await page.waitForFunction(t => window.__ra2debug.game.currentTick > t, held.tick, { timeout: 5000 });
    const end = await sample();
    expect(end.muted === start.muted && end.pauses === start.pauses, 'AC-16 sound restored');
    log('AC-14 speed 6, ticks ' + [start.tick, held.tick, end.tick].join(' -> ') +
        ', movie advanced ' + (clip.time - time).toFixed(2) + ' seconds');
}
