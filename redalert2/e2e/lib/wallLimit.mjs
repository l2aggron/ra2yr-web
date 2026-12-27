import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

const currentRun = new AsyncLocalStorage();
export const runExpired = () => currentRun.getStore()?.expired === true;

const elapsed = Symbol('elapsed');

async function withDeadline(work, ms) {
    let timer;
    const deadline = new Promise(resolve => { timer = setTimeout(resolve, ms, elapsed); });
    try {
        // race keeps a rejection handler on work even after the deadline wins.
        return await Promise.race([Promise.resolve().then(work), deadline]);
    } finally {
        clearTimeout(timer);
    }
}

async function gameState(page) {
    const read = () => page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug?.game;
        if (!game || !Number.isFinite(game.currentTick)) return null;
        const paused = debug.gameScreen?.pausedAtSpeed !== undefined
            || game.speed?.value === Number.EPSILON || game.desiredSpeed?.value === Number.EPSILON;
        return { tick: game.currentTick, paused, localResult: game.localResult ?? null };
    });
    const first = await read();
    if (!first) return null;
    await sleep(1000);
    const last = await read();
    if (!last) return null;
    return `tick=${first.tick} -> ${last.tick} advanced=${last.tick > first.tick} paused=${last.paused} localResult=${last.localResult}`;
}

export async function runWithWallLimit(module, args, closeContext) {
    const source = module.wallLimitMinutes == null ? 'E2E_WALL_LIMIT_MIN' : 'wallLimitMinutes';
    const minutes = module.wallLimitMinutes ?? args.config.wallLimitMinutes;
    const ms = minutes * 60_000;
    if (!Number.isFinite(ms) || ms <= 0 || ms > 2_147_483_647) {
        throw new Error(`Invalid ${source}: ${minutes} minutes`);
    }
    const state = { expired: false };
    const browsers = new Map();
    const close = context => closeContext(context, { log: args.log });
    const launch = async (...options) => {
        if (state.expired) throw new Error('Scenario expired');
        const browser = await args.launch(...options);
        if (state.expired) {
            await close(browser.context);
            throw new Error('Scenario expired during launch');
        }
        browsers.set(browser.context, browser.page);
        browser.context.once?.('close', () => browsers.delete(browser.context));
        return browser;
    };
    const expect = (...values) => {
        if (!state.expired) return args.expect(...values);
    };
    const result = await withDeadline(() => currentRun.run(state, () => module.run({ ...args, launch, expect })), ms);
    if (result !== elapsed) return result;

    state.expired = true;
    const pages = [args.page, ...browsers.values()].filter(Boolean);
    const readings = await Promise.all(pages.map(page => withDeadline(() => gameState(page), 2500).catch(() => null)));
    const details = readings.filter(value => value && value !== elapsed).join(' | ');
    await Promise.allSettled([...browsers.keys()].map(close));
    throw new Error(`Scenario exceeded ${source}=${minutes} min, ${details || 'game state unavailable'}`);
}
