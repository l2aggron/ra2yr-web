// Two bots lose every refinery at 0 credits; each must build a refinery again
// and mine again (task bot-refinery-rebuild, yr-port 5.6d; AC-10..AC-13 of its
// doc; SPEC-BOT-18..21 in kflow/specs/skirmish-bot.md).
//
// The cause it covers: a bot that lost its only refinery at 0 credits never
// rebuilt it in bot-full-game runs 2 and 4. Its emergency sell counted a live
// ore collector as income, its sell ladder held only luxury buildings an early
// base does not own, and its unit queues drew the refinery's credits.
//
// The scene: the local player observes; two Brutal bots (default Americans
// against Russians) on riverram.map at game speed 6 (60 ticks/s). The free
// camera is zoomed out over both start areas (botMatch.frameBots) and re-checked
// every 600 ticks. The tap (botMatch.installBotTap) counts each bot's
// refineries, ore collectors and ore income at the unload point.
//
// Phases, each captioned on the recording:
//   setup    until each bot owns a refinery and two ore collectors (budget 9000 ticks)
//   loss     at one tick: both bots' credits set to 0, every refinery of both
//            destroyed (Game.destroyObject, silent: no death weapon to hurt the
//            collectors beside it), every combat unit of both bots destroyed
//            (the acts judge the rebuild, not a fight), credits set to 0 again
//            after the destroys. Act A's bot keeps its ore collectors, act B's
//            bot loses every one of them too.
//   rebuild  a refinery owned again within 5400 ticks of the loss   AC-10 (act A), AC-12 (act B)
//   income   ore income credited within 3000 ticks of that refinery  AC-11 (act A), AC-13 (act B)
// The rebuild and income ticks are sampled every 30 ticks, so each is late by
// at most 30. A verdict line (`VERDICT {json}`) and a JSON report go out before
// the expectations run; each failed expectation names its AC.
//
// Knobs (env):
//   E2E_BOT_SIDES        two countries, comma-separated, name regex or id  (Americans,Russians)
//   E2E_BOT_DIFFICULTY   brutal | normal | easy | medium                   (brutal)
//   E2E_REBUILD_SWAP     1 swaps the acts: act A = the second bot          (off: act A = the first)
//   E2E_MAP              the map                                           (riverram.map)
// Both sides go through both acts in two runs: the default and E2E_REBUILD_SWAP=1.
import fs from 'node:fs';
import path from 'node:path';
import { GameSpeed, caption, markAction } from '../lib/game.mjs';
import { toBotMatch, frameBots, recheckFrame, installBotTap, botTapState, botMatchTick } from '../lib/botMatch.mjs';
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';
import { NO_TEAM_ID } from '../../src/game/gameopts/constants.ts';

export const description = 'Two bots lose every refinery at 0 credits (one keeps its ore collectors, one does not); each builds a refinery again and mines again (AC-10..AC-13)';
export const boot = 'menu';
export const map = 'riverram.map';
export const consoleFilter = /Handled error|\[BotManager\]|Uncaught|exception/;

const env = process.env;
const READY_BUDGET = 9000;
const REBUILD_LIMIT = 5400;
// Income budget, from the first unload after the refinery stands: the time a
// collector needs from an EMPTY bin. Act B's one collector is the refinery's
// free unit and starts empty; act A's kept collectors carry whatever they held
// at the loss, which the scenario does not control (the act-A Russians held 2
// and 1 bales of 40 in the swap run of 2026-12-06 and unloaded 1800 ticks after
// the refinery). In the opening of bot-full-game (riverram, speed 6) the
// Russians' first unload came about 1900 ticks after their first refinery, the
// Americans' about 900. 1800 failed a fresh HARV; 3000 is about 1.5x that.
const INCOME_LIMIT = { A: 3000, B: 3000 };
const MAX_INCOME_LIMIT = Math.max(...Object.values(INCOME_LIMIT));
const WATCH_EVERY = 30;
const TIMELINE_EVERY = 150;
const FRAME_PAD = 17;
const RECHECK_TICKS = 600;
const STALL_MS = 20_000;
const POLL_MS = 2000;
const DIFFICULTY = { brutal: AiDifficulty.Brutal, normal: AiDifficulty.Normal, easy: AiDifficulty.Easy, medium: AiDifficulty.Medium };
const ACTS = {
    A: { keeps: true, rebuildAc: 'AC-10', incomeAc: 'AC-11', what: 'keeps its ore collectors' },
    B: { keeps: false, rebuildAc: 'AC-12', incomeAc: 'AC-13', what: 'loses its ore collectors too' },
};

const list = (value) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const param = () => {
    const sides = list(env.E2E_BOT_SIDES ?? 'Americans,Russians');
    if (sides.length !== 2) throw new Error(`E2E_BOT_SIDES=${env.E2E_BOT_SIDES}: exactly two bots`);
    const difficultyName = (env.E2E_BOT_DIFFICULTY ?? 'brutal').toLowerCase();
    if (!(difficultyName in DIFFICULTY)) throw new Error(`E2E_BOT_DIFFICULTY=${difficultyName}: ${Object.keys(DIFFICULTY).join('|')}`);
    const swap = env.E2E_REBUILD_SWAP === '1';
    return {
        bots: sides.map((country, i) => ({
            country: /^\d+$/.test(country) ? Number(country) : country,
            difficulty: DIFFICULTY[difficultyName],
            start: i,
            team: NO_TEAM_ID,
        })),
        sides, difficultyName, swap,
        // AI slot -> act.
        actOfSlot: swap ? { 1: 'B', 2: 'A' } : { 1: 'A', 2: 'B' },
    };
};

/** What the loop reads every poll: the tap's counters plus the loss watcher. */
const pollState = (page) => page.evaluate(() => {
    const tap = window.__e2eBots;
    const game = window.__ra2debug?.game;
    if (!tap) return null;
    const watch = window.__e2eRebuild ?? null;
    const bots = Object.fromEntries(Object.entries(tap.bots).map(([name, s]) => [name, {
        slot: s.slot, country: s.country, hasYard: s.hasYard, refineries: s.refineries, collectors: s.collectors,
        income: s.income.base, credits: s.credits, defeatedTick: s.defeatedTick,
        rebuiltTick: watch?.bots[name]?.rebuiltTick ?? null, incomeTick: watch?.bots[name]?.incomeTick ?? null,
    }]));
    return { tick: game?.currentTick ?? tap.lastTick, status: game?.status ?? null, ended: tap.ended, bots };
});

/**
 * The loss, at one tick (one page.evaluate runs between two game updates):
 * credits to 0 and every refinery destroyed for both bots, every ore collector
 * destroyed for act B's bot. Then a watcher on game.update records, per bot,
 * the first sample with a refinery again and the first sample after it whose
 * ore income (the tap's counter at the unload) exceeds the income at the
 * rebuild.
 */
const stageLoss = (page, actOfSlot, every, timelineEvery) => page.evaluate(([acts, sampleEvery, lineEvery]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const tap = window.__e2eBots;
    const tick = game.currentTick;
    const players = game.playerList.getCombatants().filter((p) => p !== debug.localPlayer && tap.bots[p.name]);
    const collectorRules = (r) => Boolean(r.harvester || r.resourceGatherer);
    const isUnit = (o) => o.isInfantry?.() || o.isVehicle?.() || o.isAircraft?.();
    const refineriesOf = (p) => p.getOwnedObjects().filter((o) => o.isBuilding?.() && !o.isDestroyed && o.rules.refinery);
    const collectorsOf = (p) => p.getOwnedObjects().filter((o) => isUnit(o) && !o.isDestroyed && collectorRules(o.rules));
    // Combat units: every unit that is not an ore collector and not the base unit (MCV).
    const baseUnits = game.rules.general.baseUnit ?? [];
    const armyOf = (p) => p.getOwnedObjects().filter((o) => isUnit(o) && !o.isDestroyed
        && !collectorRules(o.rules) && !baseUnits.includes(o.name));
    const errors = [];
    const destroy = (o) => {
        if (o.isDestroyed) return false;
        try {
            game.destroyObject(o, undefined, true);
            return true;
        } catch (error) {
            // Reported to the run (AC staging check), never swallowed.
            errors.push({ id: o.id, name: o.name, message: String(error?.message ?? error) });
            return false;
        }
    };
    const watch = { lossTick: tick, staged: {}, bots: {}, errors };
    for (const p of players) {
        const slot = tap.bots[p.name].slot;
        const act = acts[slot];
        const before = { credits: p.credits, refineries: refineriesOf(p).length, collectors: collectorsOf(p).length };
        const refineries = refineriesOf(p).filter(destroy).map((o) => o.name);
        const collectors = act === 'B' ? collectorsOf(p).filter(destroy).map((o) => o.name) : [];
        // Both armies go too: the acts judge the rebuild, not a fight. In the
        // first run the Russians' army defeated the act-A Americans 3356 ticks
        // after the loss, before AC-10 could be judged.
        const army = armyOf(p).filter(destroy).map((o) => o.name);
        // Last, after the destroys: losing the refinery cancels a queued
        // collector (Prerequisite=PROC) with a refund (290 credits in the
        // first run).
        p.credits = 0;
        const after = { credits: p.credits, refineries: refineriesOf(p).length, collectors: collectorsOf(p).length };
        watch.staged[p.name] = { slot, act, country: p.country.name, before, after, destroyed: { refineries, collectors, army: army.length } };
        watch.bots[p.name] = { slot, act, rebuiltTick: null, incomeAtRebuild: null, incomeTick: null, timeline: [] };
    }
    const lossTick = tick;
    const sample = () => {
        const now = game.currentTick;
        for (const p of players) {
            const w = watch.bots[p.name];
            const s = tap.bots[p.name];
            // Keep the arena a no-fight zone after the loss as well: a unit
            // finished from a queue that was running at the loss tick (one GGI
            // in the swap run of 2026-12-06) walked to the act-A Russians and
            // razed their base. A combat unit either bot gets after the loss
            // is removed at once; the refinery hold keeps the bots from buying
            // many of them anyway (SPEC-BOT-20).
            if (now > lossTick) {
                for (const o of armyOf(p)) destroy(o);
            }
            const refineries = refineriesOf(p).length;
            if (w.rebuiltTick === null && refineries > 0) {
                w.rebuiltTick = now;
                w.incomeAtRebuild = s.income.base;
            } else if (w.rebuiltTick !== null && w.incomeTick === null && s.income.base > w.incomeAtRebuild) {
                w.incomeTick = now;
            }
            if ((now - watch.lossTick) % lineEvery === 0) {
                const queue = p.production?.getAllQueues().map((q) => {
                    const first = q.getFirst();
                    // QueueType / QueueStatus order of ProductionQueue.ts.
                    const queueName = ['Structures', 'Armory', 'Infantry', 'Vehicles', 'Aircrafts', 'Ships'][q.type] ?? q.type;
                    const status = ['Idle', 'Active', 'OnHold', 'Ready'][q.status] ?? q.status;
                    return first ? `${queueName}:${first.rules.name}@${Math.round((first.progress ?? 0) * 100)}%/${status}` : null;
                }).filter(Boolean) ?? [];
                const types = {};
                for (const o of p.getOwnedObjects()) if (o.isBuilding?.() && !o.isDestroyed && !o.rules.insignificant) types[o.name] = (types[o.name] ?? 0) + 1;
                // The collectors' own state, for a refinery that stands while
                // no ore arrives: harvester status, load, cell, top task.
                const miners = collectorsOf(p).map((m) => {
                    const h = m.harvesterTrait;
                    const task = m.unitOrderTrait?.getTasks?.()[0];
                    return `${m.name}#${m.id}:${h?.status ?? '-'}/${(h?.ore ?? 0) + (h?.gems ?? 0)}@${m.tile?.rx},${m.tile?.ry}/${task?.constructor?.name ?? 'idle'}`;
                }).join(' ');
                w.timeline.push({ tick: now, credits: p.credits, refineries, collectors: collectorsOf(p).length, miners,
                    income: s.income.base, buildings: Object.entries(types).map(([n, c]) => (c > 1 ? `${n}x${c}` : n)).join(' '),
                    queues: queue.join(' ') });
            }
        }
    };
    const original = game.update.bind(game);
    game.update = () => {
        original();
        if ((game.currentTick - watch.lossTick) % sampleEvery === 0) sample();
    };
    sample();
    window.__e2eRebuild = watch;
    return JSON.parse(JSON.stringify({ lossTick: tick, staged: watch.staged, errors }));
}, [actOfSlot, every, timelineEvery]);

export async function run({ page, config, expect, table, section, log }) {
    const p = param();
    const mapName = config.map ?? map;
    const ticksPerSecond = GameSpeed.computeGameSpeed(config.gameSpeed) * GameSpeed.BASE_TICKS_PER_SECOND;
    const secs = (ticks) => (ticks === null ? 'never' : `${ticks} ticks (${(ticks / ticksPerSecond).toFixed(1)} s)`);
    log(`  parameters ${JSON.stringify({ ...p, map: mapName, speed: config.gameSpeed })}`);

    // ---- lobby and seat ------------------------------------------------
    section(`lobby: observer + 2 ${p.difficultyName} bots (${p.sides.join(' vs ')}) on ${mapName}`);
    const { lobby, seat, speed } = await toBotMatch(page, log, { bots: p.bots, map: mapName, speed: config.gameSpeed });
    log(`  skirmish running at speed ${config.gameSpeed} (lobby ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    expect(config.gameSpeed === 6 && speed.lobbySpeed === 6 && speed.speed === GameSpeed.computeGameSpeed(6),
        'the match runs at game speed 6 (x4 = 60 ticks/s)', speed);
    expect(lobby.map?.toLowerCase() === mapName.toLowerCase(), `the lobby is on ${mapName}`, lobby.map);
    expect(seat.observer.isObserver && !seat.observer.combatant && seat.combatants.length === 2 && seat.bots.every((b) => b.isAi),
        'the local player observes two bots', { observer: seat.observer, combatants: seat.combatants });
    const actName = (slot) => `act ${p.actOfSlot[slot]} (${seat.bots[slot - 1]?.country}, ${ACTS[p.actOfSlot[slot]].what})`;

    const tap = await installBotTap(page);
    log(`  tap installed at tick ${tap.tick}: ${JSON.stringify(tap.bots)}`);

    // ---- framing ---------------------------------------------------------
    const frame = await frameBots(page, { pad: FRAME_PAD, padding: 0.85 });
    log(`  framing ${JSON.stringify({ clear: frame.revealed.clear, visible: frame.framed.visible, fits: frame.framed.fits, zoom: frame.framed.zoom })}`);
    expect(frame.revealed.clear, 'framing: revealCast.clear: both bot bases are out of the shroud', frame.revealed.shrouded);
    expect(frame.framed.visible, 'framing: frameCast.visible: both bot bases are on screen', frame.framed);
    const title = `bot-refinery-rebuild: ${seat.bots.map((b) => b.country).join(' vs ')}, ${p.difficultyName}, speed ${config.gameSpeed}`
        + ` | act A = ${seat.bots[(p.swap ? 2 : 1) - 1]?.country}, act B = ${seat.bots[(p.swap ? 1 : 2) - 1]?.country}`;
    await markAction(page, { caption: `${title}\nsetup: each bot builds a refinery and two ore collectors (precondition of AC-10..AC-13)` });

    const rechecks = [];
    let nextRecheck = (await botMatchTick(page)) + RECHECK_TICKS;
    const recheck = async () => {
        const row = await recheckFrame(page, { pad: FRAME_PAD, padding: 0.85 });
        if (!row) return;
        rechecks.push(row);
        if (row.off || row.shrouded) {
            log(`  framing re-check t=${row.tick}: ${row.off} off the frame, ${row.shrouded} in the black; zoom ${row.zoomBefore} -> ${row.zoomAfter}, after: ${row.offAfter} off`);
        }
    };
    let lastTick = null;
    let movedAt = Date.now();
    let stalled = null;
    /** One poll: the stall guard, the framing re-check; returns the state or null when the loop must stop. */
    const poll = async () => {
        const s = await pollState(page);
        if (!s) return null;
        if (s.tick !== lastTick) {
            lastTick = s.tick;
            movedAt = Date.now();
        } else if (!s.ended && Date.now() - movedAt > STALL_MS) {
            stalled = s.tick;
            return null;
        }
        if (s.status !== null && s.tick >= nextRecheck) {
            await recheck();
            nextRecheck = s.tick + RECHECK_TICKS;
        }
        return s;
    };
    const line = (b) => `#${b.slot} ${b.country} [act ${p.actOfSlot[b.slot]}]: credits ${b.credits} ref ${b.refineries} coll ${b.collectors} ore ${b.income}`
        + `${b.rebuiltTick !== null ? ` rebuilt t=${b.rebuiltTick}` : ''}${b.incomeTick !== null ? ` mined t=${b.incomeTick}` : ''}${b.defeatedTick !== null ? ' DEFEATED' : ''}`;

    // ---- setup -----------------------------------------------------------
    section(`setup: until each bot owns a refinery and two ore collectors (budget ${secs(READY_BUDGET)})`);
    let ready = null;
    let polls = 0;
    for (;;) {
        const s = await poll();
        if (!s) break;
        const bots = Object.values(s.bots);
        if (s.status !== null) await caption(page, `${title}  t=${s.tick}\nsetup: a refinery and two ore collectors each (precondition)\n${bots.map(line).join('\n')}`);
        if (polls++ % 5 === 0) log(`  t=${s.tick} setup: ${bots.map(line).join(' || ')}`);
        if (bots.length === 2 && bots.every((b) => b.refineries >= 1 && b.collectors >= 2)) {
            ready = s;
            break;
        }
        if (s.ended || s.tick >= READY_BUDGET) break;
        await page.waitForTimeout(POLL_MS);
    }
    expect(stalled === null, `the game loop advances (tick ${stalled} did not move for ${STALL_MS / 1000} s of wall time)`, { stalled });
    expect(ready !== null, `precondition: each bot owns a refinery and two ore collectors by tick ${READY_BUDGET}`,
        { tick: lastTick, bots: (await pollState(page))?.bots });

    let staged = null;
    if (ready) {
        // ---- loss ------------------------------------------------------------
        section(`loss at tick ${ready.tick}`);
        staged = await stageLoss(page, p.actOfSlot, WATCH_EVERY, TIMELINE_EVERY);
        table('  the loss, per bot', Object.entries(staged.staged).map(([name, st]) => ({
            bot: `#${st.slot} ${st.country}`, act: st.act, name,
            before: `credits ${st.before.credits} ref ${st.before.refineries} coll ${st.before.collectors}`,
            destroyed: `${st.destroyed.refineries.join(',') || '-'} | ${st.destroyed.collectors.join(',') || '-'}`,
            after: `credits ${st.after.credits} ref ${st.after.refineries} coll ${st.after.collectors}`,
        })), ['bot', 'act', 'name', 'before', 'destroyed', 'after']);
        const stagedOk = staged.errors.length === 0 && Object.values(staged.staged).every((st) =>
            st.after.credits === 0 && st.after.refineries === 0
            && (st.act === 'B' ? st.after.collectors === 0 : st.after.collectors >= 1));
        expect(stagedOk, 'staging: both bots at 0 credits with no refinery; act A keeps at least one ore collector, act B has none',
            { staged: staged.staged, errors: staged.errors });

        // ---- rebuild and income --------------------------------------------
        section(`rebuild within ${secs(REBUILD_LIMIT)} of the loss, income within ${secs(INCOME_LIMIT.A)} (act A) / ${secs(INCOME_LIMIT.B)} (act B) of the refinery`);
        polls = 0;
        for (;;) {
            const s = await poll();
            if (!s) break;
            const bots = Object.values(s.bots);
            const since = s.tick - staged.lossTick;
            const phase = bots.every((b) => b.rebuiltTick !== null)
                ? `income (${bots.map((b) => ACTS[p.actOfSlot[b.slot]].incomeAc).join(' ')}): ore credited within ${INCOME_LIMIT.A} (act A) / ${INCOME_LIMIT.B} (act B) ticks of the new refinery`
                : `rebuild (${bots.map((b) => ACTS[p.actOfSlot[b.slot]].rebuildAc).join(' ')}): a refinery again within ${REBUILD_LIMIT} ticks of the loss`;
            if (s.status !== null) {
                await caption(page, `${title}  t=${s.tick} (loss +${since})\n${phase}\n${bots.map(line).join('\n')}`);
            }
            if (polls++ % 5 === 0) log(`  t=${s.tick} (+${since}): ${bots.map(line).join(' || ')}`);
            const settled = bots.every((b) => b.incomeTick !== null || b.defeatedTick !== null
                || (b.rebuiltTick === null && since > REBUILD_LIMIT)
                || (b.rebuiltTick !== null && s.tick - b.rebuiltTick > INCOME_LIMIT[p.actOfSlot[b.slot]]));
            if (s.ended || settled || since > REBUILD_LIMIT + MAX_INCOME_LIMIT) break;
            await page.waitForTimeout(POLL_MS);
        }
        expect(stalled === null, `the game loop advances after the loss (tick ${stalled} did not move for ${STALL_MS / 1000} s of wall time)`, { stalled });
    }
    await recheck();

    // ---- verdicts --------------------------------------------------------
    section('verdicts');
    const state = await botTapState(page);
    const watch = await page.evaluate(() => JSON.parse(JSON.stringify(window.__e2eRebuild ?? null)));
    const verdicts = [];
    for (const [name, w] of Object.entries(watch?.bots ?? {})) {
        const act = ACTS[w.act];
        const b = state?.bots?.[name] ?? {};
        const rebuild = w.rebuiltTick === null ? null : w.rebuiltTick - watch.lossTick;
        const income = w.rebuiltTick === null || w.incomeTick === null ? null : w.incomeTick - w.rebuiltTick;
        verdicts.push({
            bot: `#${w.slot} ${b.country}`, name, act: w.act, ac: act.rebuildAc, pass: rebuild !== null && rebuild <= REBUILD_LIMIT,
            detail: `refinery again ${rebuild === null ? 'never' : `${secs(rebuild)} after the loss`} (limit ${secs(REBUILD_LIMIT)}; sampled every ${WATCH_EVERY})`
                + `${b.defeatedTick !== null && b.defeatedTick !== undefined ? `; defeated at tick ${b.defeatedTick}` : ''}`,
            ticks: rebuild,
        });
        verdicts.push({
            bot: `#${w.slot} ${b.country}`, name, act: w.act, ac: act.incomeAc, pass: income !== null && income <= INCOME_LIMIT[w.act],
            detail: w.rebuiltTick === null
                ? 'no refinery again, so no income window'
                : `ore income ${income === null ? 'never' : `${secs(income)} after the new refinery`} (limit ${secs(INCOME_LIMIT[w.act])}; sampled every ${WATCH_EVERY})`,
            ticks: income,
        });
        table(`  ${name} #${w.slot} ${b.country} (act ${w.act}): after the loss`, w.timeline,
            ['tick', 'credits', 'refineries', 'collectors', 'income', 'buildings', 'queues', 'miners']);
    }
    table('  verdicts', verdicts.map((v) => ({ ...v, verdict: v.pass ? 'PASS' : 'FAIL' })), ['bot', 'act', 'ac', 'verdict', 'detail']);
    const offRows = rechecks.filter((r) => r.off || r.shrouded);
    const unresolved = rechecks.filter((r) => r.offAfter || r.shroudedAfter);
    log(`  framing: ${rechecks.length} re-checks every ${RECHECK_TICKS} ticks, ${offRows.length} needed a zoom-out, ${unresolved.length} left an object off the frame`);

    const report = {
        scenario: 'bot-refinery-rebuild', at: new Date().toISOString(), map: mapName, speed: config.gameSpeed, ticksPerSecond,
        difficulty: p.difficultyName, sides: p.sides, swap: p.swap, actOfSlot: p.actOfSlot,
        limits: { ready: READY_BUDGET, rebuild: REBUILD_LIMIT, income: INCOME_LIMIT, sampleEvery: WATCH_EVERY },
        readyTick: ready?.tick ?? null, staged, watch, verdicts, frame: { pad: FRAME_PAD, every: RECHECK_TICKS, rechecks }, seat, state,
    };
    fs.mkdirSync(config.outDir, { recursive: true });
    const stamp = report.at.replace(/[:.]/g, '-');
    const file = path.join(config.outDir, `bot-refinery-rebuild-${p.sides.join('-')}${p.swap ? '-swap' : ''}-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    log(`  report ${file}`);
    log(`VERDICT ${JSON.stringify({
        scenario: 'bot-refinery-rebuild', sides: p.sides, swap: p.swap, lossTick: watch?.lossTick ?? null,
        verdicts: verdicts.map(({ ac, bot, act, pass, ticks }) => ({ ac, bot, act, pass, ticks, seconds: ticks === null ? null : ticks / ticksPerSecond })),
    })}`);

    // ---- expectations ----------------------------------------------------
    section('expectations');
    expect(rechecks.length > 0 && unresolved.length === 0,
        `framing: every bot object stayed in the frame and out of the black through ${rechecks.length} re-checks (${offRows.length} needed a zoom-out)`,
        { unresolved: unresolved.map((r) => ({ tick: r.tick, off: r.offAfter, sample: r.offAfterSample })) });
    for (const slot of [1, 2]) {
        const act = ACTS[p.actOfSlot[slot]];
        for (const ac of [act.rebuildAc, act.incomeAc]) {
            const v = verdicts.find((row) => row.ac === ac);
            expect(Boolean(v?.pass), `${ac} ${actName(slot)}: ${v?.detail ?? 'not judged: the loss was never staged'}`, v ?? null);
        }
    }
}
