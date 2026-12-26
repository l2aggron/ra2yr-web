// E2E_MISSION=all03umd E2E_GAME_SPEED=6 bun run e2e campaign-mission
import path from 'node:path';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';
import { beforeMission as collectErrors } from '../lib/moonMission.mjs';
import { paths } from '../../src/test/support/missionSteps.ts';

export const description = 'AC-9/10 | From campaign input lock to the mission score at speed 6';
export const boot = 'mission';
const map = (process.env.E2E_MISSION || 'all03umd').toLowerCase().replace(/\.map$/, '');
export const mission = map + '.map';
export const gameId = 'seed1';
export const timestamp = 1765670400000;
export const difficulty = 'normal';

export function beforeMission(page) {
    const errors = collectErrors(page);
    // toMission lets the renderer settle for eight seconds. Gate the very first
    // turn synchronously when GameScreen publishes itself, before the loop starts.
    const ready = page.addInitScript(() => {
        const debug = window.__ra2debug ??= {};
        Object.defineProperty(debug, 'gameScreen', {
            configurable: true,
            set(screen) {
                Object.defineProperty(debug, 'gameScreen', { value: screen, writable: true, configurable: true });
                const turns = screen.gameTurnMgr;
                window.__missionTurn = turns.doGameTurn.bind(turns);
                turns.doGameTurn = () => true;
            },
        });
    });
    return { errors, ready };
}

// Use the same retail files as the page. Keep only the timing evidence across disposal.
async function baseline(win, limit) {
    const { openMission, runMission } = await import('../../src/test/support/missionRun.ts');
    const game = await openMission(map);
    try {
        const { links, lockTicks, tick, kills } = runMission(game, win, 'win', limit);
        return { links, lock: lockTicks[0], unlock: lockTicks[1], tick, kills };
    } finally {
        game.dispose();
        Bun.gc(true);
    }
}

export async function run({ page, config, log, expect, missionErrors }) {
    const { ready, errors } = missionErrors;
    await ready;
    if (!Object.hasOwn(paths, map)) throw Error('Unknown E2E_MISSION ' + map);
    const { win, limitTicks = 4000 } = paths[map];
    const reference = await baseline(win, limitTicks);
    const label = (ac, id, text) => map + ' | ' + id + ' | AC-' + ac + ' | Speed 6\n' + text;
    // ceiling: the harness can trim the lead but cannot pause Playwright video between shots.
    const shot = name => page.screenshot({ path: path.join(config.outDir, map + '-' + name + '.png') });
    const settings = await page.evaluate(async ({ map, attacks }) => {
        const { livePump, walkMission } = await import('/src/test/support/missionWalk.ts');
        const { paths } = await import('/src/test/support/missionSteps.ts');
        const debug = window.__ra2debug;
        const { game, gameScreen, actionsApi } = debug;
        const { worldInteraction } = gameScreen.playerUi;
        const { win, limitTicks } = paths[map];
        const state = window.__missionState = { hold: 'start', links: [], locks: [], tick: game.currentTick };
        const ids = new Set(win.map(step => step.id));
        const walk = walkMission(game, actionsApi, win, 'win', limitTicks, 0, undefined, {
            lock(locked, tick) {
                state.locks.push({ locked, tick, ui: worldInteraction.isInputLocked() });
                if (state.locks.length === 1) state.hold = 'opening';
            },
            link(id, tick) {
                if (!ids.has(id)) return;
                state.links.push([id, tick]);
                if (!state.attack) game.debugText.value = map + ' | ' + id +
                    (state.locks.length < 2 ? ' | AC-9 | Opening' : ' | AC-10 | Mission progress');
            },
            attack(id, target, units) {
                if (--attacks) return;
                state.attack = { id, name: target.name, tick: game.currentTick, staged: units.length };
                // Some of the staged units can fall before the last order.
                window.__e2eCast = { target, units: units.filter(unit => unit.isSpawned && !unit.isDestroyed) };
                state.hold = 'attack';
            },
        });
        const pump = livePump(game, walk);
        const step = error => {
            try {
                const report = pump(error);
                if (report) state.end = { result: report.result, kills: report.kills };
            } catch (failure) {
                state.error = String(failure);
            }
        };
        window.addEventListener('error', event => step(Error(event.message)));
        window.addEventListener('unhandledrejection', event => step(Error(String(event.reason))));
        // Resume after each turn, even the last one in a frame or the mission.
        // actionsApi writes to the very queue the next call drains for mouse orders.
        gameScreen.gameTurnMgr.doGameTurn = stamp => {
            if (state.error || state.hold) return true;
            const advanced = window.__missionTurn(stamp);
            state.tick = game.currentTick;
            step();
            if (state.attack && !state.impact && window.__e2eCast.target.isDestroyed) state.impact = state.tick;
            // Half a second of play shows the explosion before the hold.
            if (state.impact && !state.shown && !state.end && state.tick >= state.impact + 30) {
                state.shown = true;
                state.hold = 'impact';
            }
            return advanced;
        };
        step();
        return { speed: game.gameOpts.gameSpeed, difficulty: game.gameOpts.campaign.difficulty,
            rate: game.speed.value * 15, tick: game.currentTick };
    }, { map, attacks: reference.kills.length });
    expect(Number(config.gameSpeed) === 6 && settings.speed === 6 && settings.difficulty === 1,
        'AC-9 speed 6 and normal difficulty', settings);
    expect(settings.tick === 0, 'AC-9 attached before tick zero', settings.tick);
    const time = tick => tick + ' ticks (' + (tick / settings.rate).toFixed(2) + ' s at speed 6)';
    const release = () => page.evaluate(() => { window.__missionState.hold = null; });
    const read = () => page.evaluate(() => window.__missionState);
    await markAction(page, { caption: label(9, win[0].id, 'Opening with player input locked') });
    await release();
    // Allow four times the nominal path duration for slow rendering, plus movies and score transitions.
    const deadline = Date.now() + 120000 + 4000 * limitTicks / settings.rate;
    let state = await read();
    let clear = false, visible = false, framing = null, seen = false, input = null;
    while (!state.error && !state.end && !errors.length && Date.now() < deadline) {
        if (state.hold === 'opening') {
            await page.waitForTimeout(350);
            await shot('opening');
            await release();
        } else if (state.hold === 'attack') {
            const { id, name, tick } = state.attack;
            const cast = await page.evaluate(() => window.__e2eCast.units.length);
            log('Last attack ' + id + ' at ' + time(tick) + ', ' + cast + ' of ' + state.attack.staged + ' staged units alive');
            await caption(page, label(10, id, 'Final attack on ' + name));
            // Read before the pan event below, which also ends a scripted camera move and its lock.
            input = await page.evaluate(() => {
                const { worldInteraction } = window.__ra2debug.gameScreen.playerUi;
                return { enabled: worldInteraction.isEnabled(), locked: worldInteraction.isInputLocked() };
            });
            seen = !(await frameCast(page, ['target'])).shrouded.length;
            const covered = (await frameCast(page)).shrouded;
            clear = !covered.length;
            if (!clear) {
                // A reveal is simulation state, so only a covered attacker gets one. The shroud applies it on a
                // turn, and the turns are held here: apply it by hand, then check.
                log('Revealed for the recording: ' + covered.join(', '));
                await revealCast(page);
                await page.evaluate(() => {
                    const { game, localPlayer } = window.__ra2debug;
                    game.mapShroudTrait.getPlayerShroud(localPlayer).update();
                });
                clear = (await revealCast(page)).clear;
            }
            // A scripted camera glide writes the pan on every render, even while the turns are held.
            // An instant pan event replaces it, as a later trigger would.
            await page.evaluate(async () => {
                const { TriggerCameraPanEvent } = await import('/src/game/event/TriggerScreenEvents.ts');
                window.__ra2debug.game.events.dispatch(new TriggerCameraPanEvent(window.__e2eCast.target.tile));
            });
            const framed = await frameCast(page);
            // The rectangle's centre is off the cast's when a corner is empty: centre on the drawn objects.
            await page.waitForTimeout(250);
            framed.pan = await page.evaluate(() => {
                const { worldScene: scene, renderableManager } = window.__ra2debug;
                const { target, units } = window.__e2eCast;
                const at = [target, ...units].map(object => (renderableManager.getRenderableByGameObject(object)?.getPosition?.()
                    ?? object.position.worldPosition).clone().project(scene.camera));
                const middle = values => (Math.min(...values) + Math.max(...values)) / 2;
                const zoom = scene.cameraZoom.getZoom(), pan = scene.cameraPan.getPan();
                // A flyer or a unit at the rim can still miss the margin the check below asks for: zoom out by that much,
                // with room for the zoom grid, which can round the wish up by a few per cent.
                const half = values => (Math.max(...values) - Math.min(...values)) / 2;
                const fit = Math.min((1 - 2 * 128 / scene.viewport.width) / half(at.map(p => p.x)),
                    (1 - 2 * 128 / scene.viewport.height) / half(at.map(p => p.y)));
                if (fit < 1) scene.cameraZoom.setZoom(zoom * fit);
                scene.cameraPan.setPan({
                    x: Math.round(pan.x + middle(at.map(p => p.x)) * scene.viewport.width / 2 / zoom),
                    y: Math.round(pan.y - middle(at.map(p => p.y)) * scene.viewport.height / 2 / zoom),
                });
                return scene.cameraPan.getPan();
            });
            await page.waitForTimeout(4000);
            await shot('attack');
            // framed.visible judges the tile rectangle around the cast, whose empty corners can leave the
            // screen while everyone in it is shown. Project each object where it is drawn instead.
            framing = await page.evaluate(() => {
                const { worldScene: scene, renderableManager } = window.__ra2debug;
                const { target, units } = window.__e2eCast;
                const outside = [target, ...units].filter(object => {
                    const position = renderableManager.getRenderableByGameObject(object)?.getPosition?.()
                        ?? object.position.worldPosition;
                    const at = position.clone().project(scene.camera);
                    const inset = object === target ? 96 : 24;
                    return !(Math.abs(at.x) <= 1 - 2 * inset / scene.viewport.width
                        && Math.abs(at.y) <= 1 - 2 * inset / scene.viewport.height);
                });
                return { cast: units.length + 1, outside: outside.map(object => object.name), pan: scene.cameraPan.getPan() };
            });
            visible = !framing.outside.length && framing.pan.x === framed.pan.x && framing.pan.y === framed.pan.y;
            Object.assign(framing, { framed: framed.pan, zoom: framed.zoom });
            await release();
        } else if (state.hold === 'impact') {
            log('Target destroyed at ' + time(state.impact));
            await caption(page, label(10, state.attack.id, state.attack.name + ' destroyed'));
            await page.waitForTimeout(1500);
            await release();
        }
        await page.waitForTimeout(250);
        state = await read();
    }
    log(map + ' stopped at ' + time(state.tick) + ', headless ' + time(reference.tick));
    const [lock, open] = state.locks;
    if (open) log('Input opened at ' + time(open.tick));
    expect(!state.error && state.end, 'AC-10 walk completed', state.error ?? errors[0] ?? time(state.tick));
    expect(lock?.locked && lock.ui, 'AC-9 player input locked', lock);
    expect(open?.locked === false && open.ui === false && lock?.tick < open.tick, 'AC-9 player input reopened', open);
    // Both probes run in the turn itself. Rendering can delay a frame but cannot cost a tick.
    expect(lock?.tick === reference.lock, 'AC-9 input locks at ' + time(reference.lock), lock);
    expect(open?.tick === reference.unlock, 'AC-9 input opens at ' + time(reference.unlock), open);
    expect(input?.enabled && !input.locked, 'AC-9 mouse and keyboard work at the last attack', input);
    for (const [index, [id, tick]] of reference.links.entries()) {
        const actual = state.links[index];
        expect(actual?.[0] === id && actual[1] === tick, 'AC-10 link ' + id + ' at ' + time(tick), actual);
    }
    expect(seen, 'AC-10 the player sees the final target before any reveal');
    expect(clear, 'AC-10 final attack out of shroud');
    expect(visible, 'AC-10 final attack inside viewport', framing);
    const kill = state.end?.kills.at(-1);
    expect(kill?.weapon && kill.target === state.attack?.name && kill.tick >= state.attack.tick,
        'AC-10 ordered weapon killed the final target', kill);
    expect(kill?.tick === reference.kills.at(-1).tick, 'AC-10 final kill at ' + time(reference.kills.at(-1).tick), kill);
    expect(state.end?.result === 'win', 'AC-10 ended in victory', state.end);
    expect(state.tick === reference.tick, 'AC-10 ended at ' + time(reference.tick), state.tick);
    const score = page.locator('.mission-score');
    if (state.end && !errors.length) {
        await score.waitFor({ state: 'visible', timeout: 60000 }).catch(error => log(String(error)));
    }
    const shown = await score.isVisible();
    expect(shown, 'AC-10 mission score opened');
    if (shown) {
        await page.evaluate(text => {
            const line = document.createElement('div');
            line.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:black;color:white;font:16px sans-serif;white-space:pre';
            line.textContent = text;
            document.body.append(line);
        }, label(10, win.at(-1).id, 'Victory and mission score'));
        await page.waitForTimeout(3000);
        await shot('score');
    }
    expect(errors.length === 0, 'AC-10 no page errors', errors.join(' | '));
}
