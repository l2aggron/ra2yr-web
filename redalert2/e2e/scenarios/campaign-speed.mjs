import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { atMenu, click, dismissAudioPrompt, openSinglePlayer, waitForShell } from '../lib/browser.mjs';
import { frameCast, markAction, revealCast, spawnCast } from '../lib/game.mjs';
import { keepSaves, saveMenu } from './campaign-save.mjs';

export const boot = 'menu';
export const description = 'Campaign speed AC-1..4,6,7,10 | Test speed itself at 4, 2 and 6 in ALL1';

const key = '_r_campSpeed';
const rates = { 4: 30, 2: 15, 6: 60 };

async function label(page, text) {
    await page.evaluate(line => {
        const el = document.getElementById('speed-test') ?? document.createElement('div');
        el.id = 'speed-test';
        el.style.cssText = 'position:fixed;top:0;left:0;background:#000c;color:white;padding:5px;font:16px sans-serif;pointer-events:none;z-index:2147483647';
        el.textContent = 'Campaign speed | ' + line;
        document.body.append(el);
    }, text);
}

async function setPosition(slider, position) {
    await slider.press('Home');
    for (let i = 0; i < position; i++) await slider.press('ArrowRight');
    if (Number(await slider.inputValue()) !== position) throw Error('Speed slider did not reach ' + position);
}

async function stage(page, expect) {
    const anchor = await page.evaluate(async () => {
        const { ObjectType } = await import('/src/engine/type/ObjectType.ts');
        const { game } = window.__ra2debug;
        const home = game.map.getStartViewLocation();
        const rules = game.rules.getObject('ENGINEER', ObjectType.Infantry);
        for (let r = 0; r <= 40; r++) {
            for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) {
                if (Math.max(Math.abs(x), Math.abs(y)) !== r) continue;
                const tile = game.map.tiles.getByMapCoords(home.x + x, home.y + y);
                if (tile && !game.map.tileOccupation.getObjectsOnTile(tile).length &&
                    game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0)
                    return { rx: tile.rx, ry: tile.ry, type: rules.type };
            }
        }
        throw Error('No open tile near ALL1 HomeCell');
    });
    const { engineer } = await spawnCast(page, { engineer: ['ENGINEER', anchor.type, 0, 0] }, { anchor });
    const reveal = await revealCast(page);
    const frame = await frameCast(page);
    expect(reveal.clear && frame.visible, 'AC-10 engineer visible and clear');
    return engineer[0];
}

// Count display callbacks separately from completed game renders. A skipped render
// cannot be the first frame that shows the selection.
async function measure(page, id, position, expect, log) {
    await label(page, `ALL1 AC-6 AC-10 | Speed ${position} | Tick rate, frames and click delay`);
    await page.evaluate(id => {
        const d = window.__ra2debug;
        const renderer = d.gameScreen.renderer;
        const render = renderer.render;
        const delays = [];
        let start, tick, frames = 0, raf, pressed, locked = false;
        const down = event => { if (event.isTrusted && event.button === 0) pressed = event.timeStamp; };
        window.addEventListener('pointerdown', down, true);
        renderer.render = function (...args) {
            const result = render.apply(this, args);
            if (pressed !== undefined && d.helpers.getSelectedUnitIds().includes(id)) {
                delays.push(performance.now() - pressed);
                pressed = undefined;
            }
            return result;
        };
        const sample = () => {
            if (start === undefined) {
                start = performance.now();
                tick = d.game.currentTick;
            } else frames++;
            locked ||= d.worldInteraction.inputLocked || d.gameScreen.menu.blocked() || d.game.speed.value === Number.EPSILON;
            raf = requestAnimationFrame(sample);
        };
        raf = requestAnimationFrame(sample);
        window.__speedTest = {
            delays,
            ready: () => performance.now() - start >= 10000,
            finish() {
                cancelAnimationFrame(raf);
                renderer.render = render;
                window.removeEventListener('pointerdown', down, true);
                const seconds = (performance.now() - start) / 1000;
                const ticks = d.game.currentTick - tick;
                delays.sort((a, b) => a - b);
                return { ticks, seconds, tps: ticks / seconds, fps: frames / seconds, locked,
                    clicks: delays.length, medianMs: delays[5] };
            },
        };
    }, id);
    let stats;
    try {
        for (let i = 0; i < 11; i++) {
            const point = await page.evaluate(id => {
                const d = window.__ra2debug;
                d.unitSelection.deselectAll();
                return d.helpers.getOwnedUnitClickPointById(id);
            }, id);
            await page.mouse.move(point.x, point.y);
            await page.waitForTimeout(100);
            await page.mouse.click(point.x, point.y);
            await page.waitForFunction(n => window.__speedTest.delays.length > n, i, { timeout: 2500 });
            await page.waitForTimeout(500);
        }
        await page.waitForFunction(() => window.__speedTest.ready(), null, { timeout: 15000 });
    } finally {
        stats = await page.evaluate(() => {
            const result = window.__speedTest.finish();
            delete window.__speedTest;
            return result;
        });
    }
    log(`ALL1 speed ${position} ${JSON.stringify(stats)}`);
    expect(!stats.locked && stats.seconds >= 10 && stats.clicks === 11, 'AC-10 uninterrupted measurement with 11 clicks');
    await rate(page, position, expect, log);
    return stats;
}

// The game loop gives the ticks of one frame a time budget and drops the rest. A machine that draws in
// software (55 ms per frame on the laptop) drops ticks at 60 ticks/s, whatever the speed control does.
// So the tick rate has its own window, with the game's Frame Limit option at 5 frames/s.
async function rate(page, position, expect, log) {
    await label(page, `ALL1 AC-6 | Speed ${position} | Tick rate with few drawn frames`);
    const result = await page.evaluate(async () => {
        const { game, gameScreen } = window.__ra2debug;
        const { frameLimit } = gameScreen.generalOptions.graphics;
        const previous = frameLimit.value;
        const wait = ms => new Promise(done => setTimeout(done, ms));
        frameLimit.value = 5;
        try {
            await wait(500);
            const start = performance.now(), tick = game.currentTick;
            await wait(10000);
            const seconds = (performance.now() - start) / 1000;
            return { ticks: game.currentTick - tick, seconds, tps: (game.currentTick - tick) / seconds };
        } finally {
            frameLimit.value = previous;
        }
    });
    log(`ALL1 speed ${position} tick rate ${JSON.stringify(result)}`);
    expect(Math.abs(result.tps / rates[position] - 1) <= 0.05, `AC-6 speed ${position} within 5% of ${rates[position]} ticks/s`);
}

export async function run({ page, config, expect, log }) {
    const timeout = config.bootTimeoutMs;
    const cleanup = await keepSaves(page);
    const previous = await page.evaluate(key => localStorage.getItem(key), key);
    const slider = page.locator('.campaign-speed input[type=range]');
    const options = page.locator('.general-opts .game-speed input[type=range]');
    const shot = name => page.screenshot({ path: path.join(config.outDir, 'campaign-speed-' + name + '.png') });
    async function campaign() {
        await openSinglePlayer(page);
        expect(await click(page, 'New Campaign'), 'New Campaign available');
        await slider.waitFor({ timeout });
    }
    async function running(position, reason) {
        await page.waitForFunction(() => {
            const d = window.__ra2debug;
            return d?.game && d.game !== window.__previousSpeedGame && d.worldScene && d.helpers &&
                d.game.currentTick > 0 && d.gameScreen.gameAnimationLoop && d.game.speed.value !== Number.EPSILON;
        }, null, { timeout });
        const probe = await page.evaluate(() => {
            const { game } = window.__ra2debug;
            window.__previousSpeedGame = game;
            return [game.gameOpts.campaign.campaignId, game.gameOpts.gameSpeed, game.speed.value];
        });
        expect(probe[0] === 'ALL1' && probe[1] === position && probe[2] === rates[position] / 15,
            `${reason} ALL1 position ${position} and multiplier`);
    }
    try {
        await mkdir(config.outDir, { recursive: true });
        await page.evaluate(key => {
            localStorage.removeItem(key);
            const url = new URL(location.href);
            url.searchParams.set('movies', '0');
            history.replaceState(history.state, '', url);
        }, key);
        await label(page, 'AC-1 AC-2 | No preference: position 4, classic');
        await markAction(page);
        await campaign();
        expect(await slider.inputValue() === '4', 'AC-2 default 4');
        const text = page.locator('.campaign-speed input[type=text]');
        expect((await text.inputValue()).endsWith(' (classic)'), 'AC-1 classic label');
        await shot('classic');
        await label(page, 'AC-3 | Pick 5 and reload');
        await setPosition(slider, 5);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await waitForShell(page, timeout);
        await dismissAudioPrompt(page);
        await atMenu(page, timeout);
        await label(page, 'AC-3 | After the reload: 5 is kept, launch ALL1 at 4');
        await campaign();
        expect(await slider.inputValue() === '5', 'AC-3 persisted position');
        await setPosition(slider, 4);
        await page.locator('[data-campaign="ALL1"]').click();
        await running(4, 'AC-3');
        await page.waitForFunction(() => {
            const d = window.__ra2debug;
            return d.game.currentTick >= 909 && !d.worldInteraction.inputLocked && !d.gameScreen.menu.blocked();
        }, null, { timeout });
        const id = await stage(page, expect);
        const menu = await saveMenu(page, expect, timeout);
        const button = async key => page.getByText(await page.evaluate(key =>
            window.__ra2debug.gameScreen.strings.get('GUI:' + key), key), { exact: true }).last().click({ timeout });
        async function change(from, to) {
            await label(page, `AC-4 AC-6 | Options from ${from} to ${to}`);
            await menu.open();
            await button('Options');
            await options.waitFor({ timeout });
            expect(await options.inputValue() === String(from), 'AC-4 current position ' + from);
            if (from === 4) await shot('options');
            await setPosition(options, to);
            await menu.click('Back');
            await button('ResumeMission');
            await page.waitForFunction(rate => window.__ra2debug.game.speed.value === rate / 15, rates[to], { timeout });
            expect(await page.evaluate(key => localStorage.getItem(key), key) === String(to), 'AC-3 pause preference');
        }
        await measure(page, id, 4, expect, log);
        await change(4, 2);
        const slow = await measure(page, id, 2, expect, log);
        await change(2, 6);
        const fast = await measure(page, id, 6, expect, log);
        expect(slow.medianMs <= fast.medianMs + 1000 / fast.fps, 'AC-10 speed 2 delay within one frame of speed 6');
        await change(6, 2);
        await label(page, 'AC-7 | Save and load at 2');
        await menu.open();
        const manual = await menu.save('Test campaign save speed ' + Date.now());
        await menu.click('Back');
        await menu.click('LoadGame');
        await page.locator(`[data-save-id="${manual}"]`).click();
        await menu.click('LoadGame');
        await menu.answer();
        await running(2, 'AC-7 load');
        await label(page, 'AC-7 | Restart at 2');
        await menu.open();
        await menu.click('AbortMission');
        await menu.click('Restart');
        await running(2, 'AC-7 restart');
        // The restart writes its start slot asynchronously. Wait before restoring the original file.
        await page.waitForFunction(async () => {
            const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
            const rows = await (await campaignStorage()).list();
            return rows.some(({ header }) => header.kind === 'start' &&
                header.entry.scenario.toLowerCase() === 'all01umd.map' && header.entry.speed === 2);
        }, null, { timeout, polling: 200 });
    } finally {
        try {
            await cleanup();
        } finally {
            await page.evaluate(([key, value]) => {
                if (value === null) localStorage.removeItem(key);
                else localStorage.setItem(key, value);
                document.getElementById('speed-test')?.remove();
                delete window.__previousSpeedGame;
            }, [key, previous]);
        }
    }
}
