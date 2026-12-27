import { pageUrl } from '../lib/config.mjs';
import { caption, markAction, revealMap } from '../lib/game.mjs';

export const boot = 'menu';
export const description = 'ALL1 at speed 6, action 127 snapshots, white flash and input lock';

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

    const speed = await page.evaluate(async () => {
        const { game, gameScreen: screen, worldScene } = window.__ra2debug;
        game.triggers.update = () => {};
        const { TriggerExecutorFactory } = await import('/src/game/trigger/TriggerExecutorFactory.ts');
        const { chronoSource } = await import('/src/engine/gfx/ChronoScreenPass.ts');
        const { computeSceneViewport } = await import('/src/engine/gfx/Renderer.ts');
        const factory = new TriggerExecutorFactory();
        factory.create({ type: 47, params: [0, '0'] }, {}).execute(game);
        const { renderer, chronoEffect: fx } = screen;
        const canvas = renderer.getCanvas();
        const buffer = document.createElement('canvas');
        buffer.width = canvas.width;
        buffer.height = canvas.height;
        const ctx = buffer.getContext('2d', { willReadFrequently: true });
        const rect = computeSceneViewport(worldScene.viewport, renderer.pixelRatio, canvas.height);
        const { width, height } = rect;
        const top = canvas.height - rect.y - height;
        const points = [];
        for (let j = 0; j < 18; j++) for (let i = 0; i < 32; i++) {
            points.push({ x: Math.floor((i + 0.5) * width / 32), y: Math.floor((j + 0.5) * height / 18) });
        }
        function read() {
            renderer.render();
            ctx.drawImage(canvas, 0, 0);
            return ctx.getImageData(rect.x, top, width, height).data;
        }
        // Static outer bevel, two device pixels inside the right edge beside the radar.
        function strip() {
            const x = canvas.width - 2;
            if (x < rect.x + width) throw Error('No sidebar beside world');
            return ctx.getImageData(x, Math.round(45 * renderer.pixelRatio), 1,
                Math.round(60 * renderer.pixelRatio)).data;
        }
        const offset = ({ x, y }) => 4 * (y * width + x);
        const rgb = [0, 1, 2];
        const different = (a, b) => points.filter(p =>
            rgb.some(k => Math.abs(a[offset(p) + k] - b[offset(p) + k]) > 3)).length;
        const probe = window.chronoTest = { fx, read, different };
        probe.start = () => {
            read();
            probe.sidebar = strip();
            probe.tick = game.currentTick;
            probe.startTime = performance.now();
            factory.create({ type: 127, params: [0, '90'] }, {}).execute(game);
            fx.setHeld(true);
        };
        probe.swirl = () => {
            fx.framesLeft = fx.phase === 1 ? fx.totalFrames : 0;
            const reference = read();
            const changedView = probe.first && different(probe.first, reference);
            if (fx.phase === 1) probe.first = reference;
            fx.framesLeft = fx.phase === 1 ? fx.totalFrames - 20 : 20;
            const picture = read();
            const { strength, whiteness } = fx;
            const matches = (p, q) => rgb.every(k => {
                const expected = reference[offset(q) + k] * (1 - whiteness) + 255 * whiteness;
                return Math.abs(picture[offset(p) + k] - expected) <= 3;
            });
            return { phase: fx.phase, frame: fx.frame, count: points.length, changedView,
                matched: points.filter(p => matches(p, chronoSource(p.x, p.y, width, height, strength))).length,
                changed: different(picture, reference),
                rotated: points.filter(p => !matches(p, p)).length };
        };
        probe.flash = () => {
            fx.framesLeft = 1;
            fx.step();
            const white = read();
            const pan = worldScene.cameraPan;
            probe.home = pan.getPan();
            const limits = pan.getPanLimits();
            const sign = probe.home.x < limits.x + limits.width / 2 ? 1 : -1;
            pan.setPan({ ...probe.home, x: probe.home.x + sign * 180 });
            // The mission timer's plate is drawn over the world's bottom edge: those points are not the effect's.
            const world = points.filter(p => p.y < height - 40 * renderer.pixelRatio);
            return { phase: fx.phase, count: world.length,
                dark: world.filter(p => rgb.some(k => white[offset(p) + k] !== 255)),
                same: strip().every((v, i) => v === probe.sidebar[i]) };
        };
        probe.time = () => ({ tick: game.currentTick, ticks: game.currentTick - probe.tick,
            seconds: (performance.now() - probe.startTime) / 1000 });
        return game.gameOpts.gameSpeed;
    });
    expect(speed === 6, 'ALL1 speed 6');
    await revealMap(page);
    function check(result, phase) {
        const { count, matched, changed, rotated } = result;
        log('AC-5 ' + JSON.stringify(result));
        expect(result.phase === phase && result.frame === 20 && count >= 200, 'AC-5 phase ' + phase + ' frame 20');
        expect(matched >= count * 0.95, 'AC-5 RGB within three levels');
        expect(Math.min(changed, rotated) >= count * 0.30, 'AC-5 differs from both original and white blend alone');
    }
    await markAction(page, { lead: 0, caption: 'AC-5 AC-6 | Action 127, outgoing swirl and Escape' });
    check(await page.evaluate(() => {
        window.chronoTest.start();
        return window.chronoTest.swirl();
    }), 1);
    await page.keyboard.press('Escape');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    expect(await page.evaluate(() => {
        const { gameScreen: screen, worldInteraction } = window.__ra2debug;
        return screen.pausedAtSpeed === undefined && !screen.menu.getCurrentScreen() &&
            worldInteraction.isInputLocked();
    }), 'AC-6 Escape leaves the menu closed and input locked');

    await caption(page, 'AC-4 | White world, unchanged right sidebar bevel');
    const flash = await page.evaluate(() => window.chronoTest.flash());
    log('AC-4 ' + JSON.stringify(flash));
    expect(flash.phase === 2 && flash.count >= 500 && flash.dark.length === 0, 'AC-4 white view');
    expect(flash.same, 'AC-4 unchanged radar border');
    const settleCamera = () => page.evaluate(() => new Promise(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await settleCamera();
    await caption(page, 'AC-5 | Incoming swirl over the moved camera');
    const incoming = await page.evaluate(() => {
        const probe = window.chronoTest;
        for (let i = 0; i < 45; i++) probe.fx.step();
        return probe.swirl();
    });
    check(incoming, 3);
    expect(incoming.changedView > 0, 'AC-5 fresh snapshot after camera move');
    await settleCamera();
    await page.evaluate(() => window.chronoTest.fx.setHeld(false));
    await page.waitForFunction(() => !window.chronoTest.fx.isActive(), null, { timeout });
    await caption(page, 'AC-7 AC-8 | Input restored, camera returns and simulation advances');
    const end = await page.evaluate(() => {
        const { worldScene, worldInteraction } = window.__ra2debug;
        const probe = window.chronoTest;
        probe.before = probe.read();
        worldScene.cameraPan.setPan({ ...probe.home });
        return { locked: worldInteraction.isInputLocked(), ...probe.time() };
    });
    expect(!end.locked, 'AC-7 script input restored');
    await settleCamera();
    await page.waitForFunction(tick => window.__ra2debug.game.currentTick > tick, end.tick, { timeout });
    const after = await page.evaluate(() => {
        const probe = window.chronoTest;
        const result = { changed: probe.different(probe.before, probe.read()), ...probe.time() };
        delete window.chronoTest;
        return result;
    });
    expect(after.changed > 0 && after.tick > end.tick, 'AC-8 world redraws and ticks advance');
    log('Speed 6 including holds: ' + end.ticks + ' ticks in ' + end.seconds.toFixed(2) +
        ' s, then ' + (after.tick - end.tick) + ' ticks in ' + (after.seconds - end.seconds).toFixed(2) + ' s');
}
