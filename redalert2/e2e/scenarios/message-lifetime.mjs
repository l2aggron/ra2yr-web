// How long an in-game message stays listed, and the colour of a text trigger --
// task message-lifetime (yr-port 1.8b). The lifetime is a wall-clock one: retail
// MessageListClass::AddMessage 0x5D3BA0 sets the expiry to RoundToInt(MessageDelay x 900)
// ticks of retail's global 16 ms timer (timeGetTime >> 4, asm:1230666-1230671), so
// MessageDelay=.6 gives 540 x 16 = 8640 ms whatever the game speed. Action 11 colours its
// text by the scenario side (0x69A310): sov06lmd is a Soviet mission, so DarkRed.
//
// The page opens `/?mission=sov06lmd.map&speed=6`. The scenario cheats nothing: it waits
// until a trigger fires action 11 with MISSION:DestroyLunarCommand (tick ~3002, see
// mission-text-speech.mjs). The removal is stamped at its source: the page wraps
// `prune` of the live `__ra2debug.messageList` instance and stamps the wall time
// (Date.now, the clock MessageList uses) of the prune call that drops that message
// object. The HUD calls prune at most at 30 Hz, so the stamp trails the expiry by at
// most one prune gap; the AC-15 window is 8640-8715 ms. IF the gap between the
// removing prune call and the one before it exceeds 75 ms, THEN AC-15 is
// reported as unmeasurable with the numbers, not as a plain fail: the bound then
// says nothing about the lifetime. The largest prune gap and the largest frame gap
// (a requestAnimationFrame loop) in the last second before the removal are printed
// as diagnostics only.
//
// Phases, captioned:
//   A  the mission runs at speed 6, opening view framed            AC-17
//   B  wait for the objective text; stamp its arrival               AC-16
//   C  wait for the text to leave the list; stamp its removal       AC-15
//
// Red: put `MessageDuration`/10 s back in MessageList (or a game-tick lifetime): AC-15
// fails; give action 11 the local player's house colour again: AC-16 fails. One run with
// E2E_KEEP_GOING=1 shows both.
//
// Env: E2E_ML_MAX_TICKS (default 4500) caps the wait for the text;
//      E2E_ML_MAX_LIFE_MS (default 20000) caps the wait for its removal.
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'sov06lmd at speed 6: a text trigger message stays listed 8640 ms of wall time and is DarkRed';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

const OBJECTIVE = "Objective: Locate and destroy Yuri's Lunar Command Center";
const RETAIL_LIFETIME_MS = 540 * 16;
// The largest prune gap that still measures the lifetime; also the AC-15 slack.
const PRUNE_GAP_LIMIT_MS = 75;
const SLACK_MS = PRUNE_GAP_LIMIT_MS;
const DIAG_WINDOW_MS = 1000;
const MAX_TICKS = Number(process.env.E2E_ML_MAX_TICKS ?? 4500);
const MAX_LIFE_MS = Number(process.env.E2E_ML_MAX_LIFE_MS ?? 20000);

export async function run({ page, config, expect, table, section, log }) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error?.message ?? error).slice(0, 300)));

    section('A: the mission runs');
    const start = await page.evaluate(({ objective, windowMs }) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        window.__e2eCast = {}; // no spawned cast: the opening view and the HUD message area are the scene
        // Page-side watch. The source of truth is the live list's prune: a wrapper on the
        // instance stamps the wall time of the prune call that drops the objective message.
        // The rAF loop only finds the message and samples frame times for the diagnostic.
        const list = debug.messageList;
        const watch = window.__e2eMessageWatch = {
            msg: null, seenWall: null, seenTick: null, goneWall: null, goneTick: null, goneBy: null,
            frames: 0, frameTimes: [], pruneTimes: [], maxFrameGapMs: null, maxPruneGapMs: null, lastPruneGapMs: null,
        };
        const keepRecent = (times, now) => {
            times.push(now);
            while (times.length > 2 && now - times[1] > windowMs) times.shift();
        };
        const maxGap = (times, end) => {
            let max = 0;
            for (let i = 1; i < times.length; i++) {
                if (end - times[i] <= windowMs) max = Math.max(max, times[i] - times[i - 1]);
            }
            return max;
        };
        const stampGone = (now, by) => {
            watch.goneWall = now;
            watch.goneTick = game.currentTick;
            watch.goneBy = by;
            watch.maxPruneGapMs = maxGap(watch.pruneTimes, now);
            const n = watch.pruneTimes.length;
            watch.lastPruneGapMs = n >= 2 ? watch.pruneTimes[n - 1] - watch.pruneTimes[n - 2] : null;
            watch.maxFrameGapMs = maxGap(watch.frameTimes, now);
        };
        const prune = list.prune;
        list.prune = function (...args) {
            const had = watch.msg !== null && watch.goneWall === null && this.messages.includes(watch.msg);
            const result = prune.apply(this, args);
            const now = Date.now();
            if (watch.goneWall === null) {
                keepRecent(watch.pruneTimes, now);
                if (had && !this.messages.includes(watch.msg)) stampGone(now, 'prune');
            }
            return result;
        };
        const step = () => {
            watch.frames++;
            const now = Date.now();
            keepRecent(watch.frameTimes, now);
            const all = list.getAll();
            if (!watch.msg) {
                const found = all.find((m) => m.text === objective);
                if (found) {
                    watch.msg = found;
                    watch.seenWall = now;
                    watch.seenTick = game.currentTick;
                }
            }
            else if (watch.goneWall === null && !all.includes(watch.msg)) {
                // Gone without a prune dropping it: the six-slot cap evicted it on an add.
                stampGone(now, 'evicted');
            }
            if (watch.goneWall === null) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
        const home = game.map.getStartViewLocation();
        return { tick: game.currentTick, speed: game.speed.value, home: home ? { rx: home.x, ry: home.y } : null };
    }, { objective: OBJECTIVE, windowMs: DIAG_WINDOW_MS });
    const reveal = await revealCast(page, [], { extraTiles: [start.home] });
    const framed = await frameCast(page, [], { extraTiles: [start.home] });
    expect(reveal.clear && framed.visible, 'the opening view is out of the shroud and on screen',
        `shrouded ${reveal.shrouded.join(',')}, zoom ${framed.zoom.got}`);
    await markAction(page, {
        caption: `message-lifetime: ${mission} at speed ${config.gameSpeed}, tick ${start.tick}\n`
            + `waiting for the objective text trigger  AC-17`,
    });
    expect(start.speed === 4, 'AC-17 the game runs at the multiplier of speed 6 (x4, 60 ticks/s)', `game.speed ${start.speed}`);

    section(`B: wait up to tick ${MAX_TICKS} for the objective text`);
    await caption(page, `message-lifetime: waiting (up to tick ${MAX_TICKS}) for "${OBJECTIVE}"  AC-16`);
    const wall0 = Date.now();
    let lastReport = 0;
    let seen;
    for (;;) {
        seen = await page.evaluate(() => ({
            tick: window.__ra2debug.game.currentTick,
            seen: window.__e2eMessageWatch.seenWall !== null,
        }));
        if (seen.seen || seen.tick > MAX_TICKS) break;
        if (Date.now() - lastReport > 30000) {
            lastReport = Date.now();
            log(`  tick ${seen.tick}, ${((Date.now() - wall0) / 1000).toFixed(0)} s: no objective text yet`);
        }
        await page.waitForTimeout(200);
    }
    const arrival = await page.evaluate((objective) => {
        const debug = window.__ra2debug;
        const watch = window.__e2eMessageWatch;
        const logged = debug.messageLog.find((m) => m.text === objective) ?? null;
        return {
            logged,
            addedWall: watch.msg?.time ?? null,
            expiresAt: watch.msg?.expiresAt ?? null,
            seenWall: watch.seenWall,
            seenTick: watch.seenTick,
            darkRed: debug.game.rules.colors.get('DarkRed')?.asHexString() ?? null,
        };
    }, OBJECTIVE);
    expect(!!arrival.logged, `the message list received "${OBJECTIVE}"`, `tick ${seen.tick}`);
    if (!arrival.logged) {
        expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
        return;
    }
    await caption(page, `message-lifetime: the objective text arrived at tick ${arrival.logged.tick}, `
        + `colour ${arrival.logged.color} (DarkRed is ${arrival.darkRed})  AC-16`);
    expect(arrival.logged.color === arrival.darkRed,
        'AC-16 the action-11 text has the DarkRed colour of a Soviet-side scenario',
        `color ${arrival.logged.color}, DarkRed ${arrival.darkRed}`);

    section('C: wait for the text to leave the list');
    await caption(page, `message-lifetime: the objective text must stay ${RETAIL_LIFETIME_MS} ms of wall time `
        + `(540 ticks of 16 ms), not game ticks  AC-15`);
    let gone;
    for (;;) {
        gone = await page.evaluate(() => ({
            goneWall: window.__e2eMessageWatch.goneWall,
            goneTick: window.__e2eMessageWatch.goneTick,
            goneBy: window.__e2eMessageWatch.goneBy,
            maxPruneGapMs: window.__e2eMessageWatch.maxPruneGapMs,
            lastPruneGapMs: window.__e2eMessageWatch.lastPruneGapMs,
            maxFrameGapMs: window.__e2eMessageWatch.maxFrameGapMs,
            frames: window.__e2eMessageWatch.frames,
            tick: window.__ra2debug.game.currentTick,
        }));
        if (gone.goneWall !== null || Date.now() - arrival.addedWall > MAX_LIFE_MS) break;
        await page.waitForTimeout(100);
    }
    const lifeMs = gone.goneWall !== null ? gone.goneWall - arrival.addedWall : null;
    const lifeTicks = gone.goneTick !== null ? gone.goneTick - arrival.logged.tick : null;
    // Game ticks run at 60 per second at speed 6, so seconds are the tick over 60.
    const sec = (ticks) => (ticks === null ? null : Number((ticks / 60).toFixed(2)));
    table('lifetime', [{
        text: JSON.stringify(OBJECTIVE),
        addedTick: arrival.logged.tick,
        addedWall: arrival.addedWall,
        expiresAtMinusAdded: arrival.expiresAt - arrival.addedWall,
        firstSeenAfterMs: arrival.seenWall - arrival.addedWall,
        goneTick: gone.goneTick,
        lifeMs,
        lifeGameTicks: lifeTicks,
        lifeGameTickSeconds: sec(lifeTicks),
        removedBy: gone.goneBy,
        maxPruneGapLastSecMs: gone.maxPruneGapMs,
        maxFrameGapLastSecMs: gone.maxFrameGapMs,
        rafFrames: gone.frames,
    }]);
    log(`  diagnostic, last ${DIAG_WINDOW_MS} ms before the removal: largest prune gap `
        + `${gone.maxPruneGapMs ?? '?'} ms, largest rAF frame gap ${gone.maxFrameGapMs ?? '?'} ms`);
    await caption(page, `message-lifetime: the text left the list after ${lifeMs ?? 'NEVER'} ms of wall time, `
        + `${lifeTicks ?? '?'} game ticks (${sec(lifeTicks) ?? '?'} s at 60 ticks/s); retail ${RETAIL_LIFETIME_MS} ms  AC-15`);
    expect(arrival.expiresAt - arrival.addedWall === RETAIL_LIFETIME_MS,
        `the list set the expiry ${RETAIL_LIFETIME_MS} ms after the add`, `expiresAt - time = ${arrival.expiresAt - arrival.addedWall}`);
    const numbers = `${lifeMs ?? 'not gone'} ms, ${lifeTicks ?? '?'} game ticks (${sec(lifeTicks) ?? '?'} s), `
        + `removed by ${gone.goneBy ?? '-'}, last prune gap ${gone.lastPruneGapMs ?? '?'} ms, `
        + `largest prune gap ${gone.maxPruneGapMs ?? '?'} ms, `
        + `frame gap ${gone.maxFrameGapMs ?? '?'} ms; read at tick ${gone.tick}`;
    if (gone.goneBy === 'prune' && gone.lastPruneGapMs > PRUNE_GAP_LIMIT_MS) {
        expect(false, `AC-15 unmeasurable (last prune gap ${gone.lastPruneGapMs} ms > ${PRUNE_GAP_LIMIT_MS} ms)`, numbers);
    }
    else {
        expect(gone.goneBy === 'prune' && lifeMs >= RETAIL_LIFETIME_MS && lifeMs <= RETAIL_LIFETIME_MS + SLACK_MS,
            `AC-15 a prune drops the text ${RETAIL_LIFETIME_MS}-${RETAIL_LIFETIME_MS + SLACK_MS} ms of wall time after it came`,
            numbers);
    }
    expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(2500);
}
