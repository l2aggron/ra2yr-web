import { pageUrl } from '../lib/config.mjs';
import { caption, markAction } from '../lib/game.mjs';

// Run with E2E_DSF=1 and 1.5 and the runner's audio tap enabled.
export const boot = 'menu';
export const description = 'ALL1 at speed 6, queued radar movies and the action 117 pause';

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    expect(Number(config.gameSpeed) === 6, 'speed 6');
    await page.goto(pageUrl('?campaign=ALL1&speed=6&movies=1'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('.mission-movie') ||
        [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
        null, { timeout });
    const ok = page.getByRole('button', { name: /^OK$/i });
    if (await ok.isVisible()) await ok.click();
    await page.locator('.mission-movie video').waitFor({ state: 'visible', timeout });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__ra2debug?.game?.currentTick > 0, null, { timeout });

    // Isolate the three scripted actions from the mission's own camera and movie triggers.
    const speed = await page.evaluate(async () => {
        const { game, gameScreen: screen } = window.__ra2debug;
        game.triggers.update = () => {};
        screen.playerUi.worldInteraction.setInputLocked(false);
        const { TriggerExecutorFactory } = await import('/src/game/trigger/TriggerExecutorFactory.ts');
        const { ChannelType } = await import('/src/engine/sound/ChannelType.ts');
        const trace = window.radarTest = { open: false, runs: [], frames: [], previous: '' };
        Object.defineProperty(screen.sidebarModel, 'radarEnabled', { get: () => trace.open, configurable: true });
        trace.fire = (type, index) => {
            const tick = game.currentTick;
            new TriggerExecutorFactory().create({ type, params: [0, String(index)] }, {}).execute(game);
            return tick;
        };
        const audio = window.__ra2debug.audioSystem;
        trace.music = () => audio.musicState?.source.mediaElement;
        trace.sample = () => {
            const { phase, frame, movie } = screen.radar;
            if (trace.previous !== phase) {
                trace.previous = phase;
                trace.frames.push({ phase, first: frame, last: frame });
                if (movie) trace.runs.push({ tick: game.currentTick, src: movie.video.src, start: performance.now() });
            }
            trace.frames.at(-1).last = frame;
            if (!movie) return;
            const run = trace.runs.at(-1);
            run.last = game.currentTick;
            run.seconds = (performance.now() - run.start) / 1000;
            run.time = movie.video.currentTime;
            run.music = trace.music()?.currentTime;
            run.gain = audio.getChannel(ChannelType.Effect).gain.value;
            run.setting = screen.mixer.getVolume(ChannelType.Effect);
        };
        screen.renderer.onFrame.subscribe(trace.sample);
        return game.gameOpts.gameSpeed;
    });
    expect(speed === 6, 'ALL1 speed 6');
    await page.waitForFunction(() => window.radarTest.music()?.currentTime > 0, null, { timeout: 60000 });
    await markAction(page, { lead: 0, caption: 'Radar AC-8 AC-15 | Open a closed cover and queue a second movie' });
    await page.evaluate(() => {
        window.radarTest.fire(100, 2);
        window.radarTest.fire(100, 4);
    });
    const waitMovie = n => page.waitForFunction(i => window.radarTest.runs.length === i &&
        window.radarTest.runs.at(-1).time > 0.15, n, { timeout: 90000 });
    await waitMovie(1);
    await caption(page, 'Radar AC-11 AC-17 AC-21 AC-22 | Movie over the minimap, game running, music paused');
    const first = await page.evaluate(() => {
        const { gameScreen: s } = window.__ra2debug;
        const { mesh, video } = s.radar.movie;
        const trace = window.radarTest;
        trace.first = video;
        trace.hud = s.hud;
        const sidebar = s.hud.sidebarRadar;
        const center = mesh.getWorldPosition(mesh.position.clone());
        const local = sidebar.getUiObject().get3DObject().worldToLocal(center.clone());
        const { width, height } = mesh.geometry.parameters;
        const point = center.project(s.uiScene.camera);
        const rect = s.renderer.getCanvas().getBoundingClientRect();
        return { x: local.x - width / 2, y: local.y - height / 2, width, height,
            click: [rect.left + rect.width * (1 + point.x) / 2, rect.top + rect.height * (1 - point.y) / 2],
            ...trace.runs[0] };
    });
    expect(first.x === 13 && first.y === 0 && first.width === 140 && first.height === 110, 'AC-11 scene rectangle');
    expect(first.setting > 0 && Math.abs(first.gain - first.setting / 2) < 0.00001, 'AC-22 effect gain');
    await page.mouse.click(...first.click);
    await caption(page, 'Radar AC-25 AC-26 | Click and Escape leave the movie in place while the menu holds it');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__ra2debug.gameScreen.pausedAtSpeed, null, { timeout: 3000 });
    const paused = await page.evaluate(() => window.radarTest.first.currentTime);
    await page.waitForTimeout(600);
    const held = await page.evaluate(() => {
        const { gameScreen: s } = window.__ra2debug;
        const video = window.radarTest.first;
        const held = video.paused && s.radar.movie?.video === video;
        const time = video.currentTime;
        s.menu.close();
        return { held, time };
    });
    expect(held.held && held.time === paused, 'AC-25 AC-26 same video stopped under menu');
    await caption(page, 'Radar AC-30 | Resize during playback and keep the same video');
    const size = await page.evaluate(() => ({ width: innerWidth - 64, height: innerHeight - 32 }));
    await page.setViewportSize(size);
    await page.waitForFunction(() => {
        const { gameScreen: s } = window.__ra2debug;
        return s.hud !== window.radarTest.hud && s.radar.movie?.mesh?.parent ===
            s.hud.sidebarRadar.minimapContainer.get3DObject();
    }, null, { timeout: 5000 });
    expect(await page.evaluate(position => {
        const v = window.radarTest.first;
        return window.__ra2debug.gameScreen.radar.movie.video === v && v.currentTime >= position;
    }, paused) && paused >= first.time, 'AC-30 same playback after resize');
    await waitMovie(2);
    await caption(page, 'Radar AC-13 AC-15 | Second movie followed by full closure');
    const idle = () => page.waitForFunction(() => window.__ra2debug.gameScreen.radar.phase === 'idle',
        null, { timeout: 90000 });
    await idle();
    const closed = await page.evaluate(() => {
        const trace = window.radarTest;
        trace.open = true;
        return { frames: trace.frames, runs: trace.runs };
    });
    const [one, two] = closed.runs;
    expect(one.src.endsWith('a01_p01e.webm') && two.src.endsWith('a01_p03e.webm'), 'AC-15 FIFO');
    expect(one.last > one.tick && two.last > two.tick, 'AC-17 simulation advances');
    expect(first.music > 0 && first.music === one.music && first.music === two.music, 'AC-21 music position');
    expect(closed.frames.some(f => f.phase === 'opening' && f.first === 0), 'AC-8 closed start');
    expect(closed.frames.some(f => f.phase === 'closing' && f.first === 32) &&
        closed.frames.at(-1).last === 0, 'AC-13 closed return');
    await page.waitForFunction(() => window.__ra2debug.gameScreen.hud.sidebarRadar.minimapContainer.isVisible());
    await caption(page, 'Radar AC-7 AC-19 | Static over an open radar while the game advances');
    const before = await page.evaluate(() => window.radarTest.fire(117, 3));
    await waitMovie(3);
    await caption(page, 'Radar AC-18 AC-20 | Frozen simulation, Escape cannot open the menu');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => !window.__ra2debug.gameScreen.pausedAtSpeed), 'AC-20 menu stays closed');
    await idle();
    await page.waitForFunction(() => window.__ra2debug.gameScreen.hud.sidebarRadar.minimapContainer.isVisible());
    const end = await page.evaluate(() => {
        const { gameScreen: s } = window.__ra2debug;
        const trace = window.radarTest;
        s.renderer.onFrame.unsubscribe(trace.sample);
        return { frames: trace.frames, runs: trace.runs, visible: s.hud.sidebarRadar.minimapContainer.isVisible() };
    });
    const three = end.runs[2];
    expect(three.tick > before && three.tick === three.last && three.time > 1, 'AC-18 AC-19 pause from first frame');
    expect(end.frames.findLast(f => f.phase === 'opening').first === 25, 'AC-7 static');
    expect(end.frames.findLast(f => f.phase === 'closing').first === 25 && end.visible, 'AC-12 minimap restored');
    for (const r of end.runs) log('speed 6, DSF ' + config.dsf + ', ' + r.src + ' ticks ' + r.tick + ' -> ' +
        r.last + ' in ' + r.seconds.toFixed(2) + ' s, media ' + r.time.toFixed(2) + ' s');
}
