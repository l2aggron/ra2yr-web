// Bots play a whole skirmish against each other while the local player observes
// (task bot-full-game, yr-port 5.6a; AC-1..AC-16 of its doc; AC-17 and AC-18 from
// task bot-superweapon-tech, yr-port 5.6e). A measuring run: a red per-bot
// criterion is a defect of the bot, recorded with its numbers.
//
// The scene: the local player is an observer; N bots (default two, Brutal,
// Americans against Russians) on riverram.map at game speed 6. The free camera
// is zoomed out over every bot's start area padded by the 15-cell intrusion
// radius, and every 600 ticks the run re-checks that every object of every bot
// is in the frame and out of the black, zooming out when one is not. A tap
// (botMatch.installBotTap) records per bot, every 30 ticks and on the engine's
// own events: the construction yard, the buildings, the refineries (a Yuri
// bot's deployed Slave Miners included: YAREFN carries Refinery through its
// Enslaves= key), the ore collectors (Harvester=yes or ResourceGatherer=yes:
// HARV, CMIN, SMIN, SLAV), the ore income at the unload point, the units out of
// its factories, its superweapons (built, SuperWeaponReady, SuperWeaponActivate),
// the first combat unit within 15 cells of an enemy's first construction yard,
// aimed damage on enemy structures (the attacker's own target, at impact or at
// its last shot, was the hurt building of a hostile bot), damage between allies
// (aimed or splash, as in ai-team-alliance), and its defeat.
//
// Phases, each captioned on the recording with the criteria in play:
//   economy       ticks 0..7200: yard, refinery, two collectors, income  AC-3..AC-6
//   army          the factories produce                                  AC-7
//   superweapons  from the first superweapon building                    AC-8 AC-18
//   assault       from the first intrusion near an enemy yard            AC-9 AC-10 (AC-13)
//   end           onEnd and the score screen                             AC-11 AC-12
// AC-17 (lobby): the match carries the lobby's Superweapons option (E2E_BOT_SUPERWEAPONS).
// AC-18 (per bot): a main superweapon within 15000 ticks of the first battle
// lab stand that lasted 15000 ticks without a loss, judged when the bank held
// 2500 credits in that window (botVerdicts.judgeMainSuperweapon). A base with no
// site for it is reported, not judged: retail stops the same way on River Ram.
// The verdict table (PASS / FAIL / UNJUDGED with the numbers, botVerdicts.mjs)
// is printed and written as JSON to the output directory before the
// expectations run; UNJUDGED is reported, never asserted.
//
// Knobs (env):
//   E2E_BOT_SIDES        countries, comma-separated, name regex or id   (Americans,Russians)
//   E2E_BOT_TEAMS        team ids, comma-separated, empty = no teams     (none)
//   E2E_BOT_STARTS       start positions, comma-separated                (0,1,...)
//   E2E_BOT_DIFFICULTY   brutal | normal | easy | medium                 (brutal)
//   E2E_BOT_BUDGET_TICKS ticks before the run stops                      (43200 = 12 min at speed 6)
//   E2E_BOT_BREAK        bot:<n> silences the bot in AI slot n from its first tick (AC-16)
//   E2E_MAP              the map                                         (riverram.map)
//   E2E_BOT_SUPERWEAPONS 1 | 0: the lobby's Superweapons option          (1)
//   E2E_BOT_PROBE        ticks between logged looks inside each bot's structure choice and attacks,
//                        plus the damage counters on the log line, 0 = off (0)
// The 2-on-2 run of AC-13: E2E_MAP=mojosprt.map
//   E2E_BOT_SIDES=Americans,Russians,YuriCountry,Americans E2E_BOT_TEAMS=0,0,1,1
import fs from 'node:fs';
import path from 'node:path';
import { GameSpeed, caption, markAction } from '../lib/game.mjs';
import { breakEngine, scoreScreenState } from '../lib/match.mjs';
import { toBotMatch, frameBots, recheckFrame, installBotTap, pollBotState, botTapState, botMatchTick, botBuildProbe, botAttackProbe } from '../lib/botMatch.mjs';
import { judgeBot, judgeEnd, judgeAllies, lateFor, LIMITS, PASS, FAIL, UNJUDGED } from '../lib/botVerdicts.mjs';
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';
import { NO_TEAM_ID } from '../../src/game/gameopts/constants.ts';

export const description = 'Bots play a whole match against each other under an observer at speed 6: economy, army, superweapons, assault, end (per-bot verdicts)';
export const boot = 'menu';
// Three times the speed-6 budget (43,200 ticks at 60 ticks/s), rounded up.
export const wallLimitMinutes = 36;
export const map = 'riverram.map';
// Page console lines the run log keeps: the engine's "Handled error:" from
// ErrorHandler and the bot manager's caught errors.
export const consoleFilter = /Handled error|\[BotManager\]|Uncaught|exception/;

const env = process.env;
const DEFAULT_BUDGET = LIMITS.match;
// AC-9's radius around an enemy yard; the frame pads every start by it plus the
// yard's own offset from the start tile, so an intrusion happens on screen.
const INTRUSION_RADIUS = 15;
const FRAME_PAD = INTRUSION_RADIUS + 2;
// The in-run framing re-check (AC-14): every ~600 ticks (10 s at speed 6).
const RECHECK_TICKS = 600;
const DIFFICULTY = { brutal: AiDifficulty.Brutal, normal: AiDifficulty.Normal, easy: AiDifficulty.Easy, medium: AiDifficulty.Medium };
const STALL_MS = 20_000;
const POLL_MS = 4000;
const PHASES = [
    { name: 'economy', acs: 'AC-3 AC-4 AC-5 AC-6' },
    { name: 'army', acs: 'AC-7' },
    { name: 'superweapons', acs: 'AC-8 AC-18' },
    { name: 'assault', acs: 'AC-9 AC-10 AC-13' },
    { name: 'end', acs: 'AC-11 AC-12' },
];

const list = (value) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const param = () => {
    const sides = list(env.E2E_BOT_SIDES ?? 'Americans,Russians');
    if (sides.length < 2) throw new Error(`E2E_BOT_SIDES=${env.E2E_BOT_SIDES}: at least two bots`);
    const teams = list(env.E2E_BOT_TEAMS).map(Number);
    if (teams.length && teams.length !== sides.length) throw new Error(`E2E_BOT_TEAMS needs ${sides.length} entries`);
    const starts = list(env.E2E_BOT_STARTS).map(Number);
    const difficultyName = (env.E2E_BOT_DIFFICULTY ?? 'brutal').toLowerCase();
    if (!(difficultyName in DIFFICULTY)) throw new Error(`E2E_BOT_DIFFICULTY=${difficultyName}: ${Object.keys(DIFFICULTY).join('|')}`);
    const broken = env.E2E_BOT_BREAK ?? null;
    if (broken && !/^bot:\d+$/.test(broken)) throw new Error(`E2E_BOT_BREAK=${broken}: bot:<n>`);
    return {
        bots: sides.map((country, i) => ({
            country: /^\d+$/.test(country) ? Number(country) : country,
            difficulty: DIFFICULTY[difficultyName],
            start: starts[i] ?? i,
            team: teams.length ? teams[i] : NO_TEAM_ID,
        })),
        sides, teams, difficultyName, broken,
        superWeapons: (env.E2E_BOT_SUPERWEAPONS ?? '1') !== '0',
        budget: Number(env.E2E_BOT_BUDGET_TICKS ?? DEFAULT_BUDGET),
    };
};

/** One caption line per bot, short enough for the HUD's debug line. */
const botLine = (s) => {
    const sw = `SW ${s.swReady.length}r/${s.swActivated.length}f`;
    const types = Object.values(s.produced).filter((p) => p.combat).length;
    return `#${s.slot} ${s.country}: yard ${s.hasYard ? 'y' : 'n'} ref ${s.refineries} coll ${s.collectors}`
        + ` ore ${s.income.base} | ${types} types | ${sw} | near ${s.intrusion ? s.intrusion.tick : '-'}`
        + ` hits ${s.structureHits.hits}${s.defeatedTick !== null ? ' DEFEATED' : ''}`;
};

/** The compact state the loop reads every poll (the timeline stays in the page). */
const pollState = (page) => page.evaluate(() => {
    const tap = window.__e2eBots;
    const game = window.__ra2debug?.game;
    if (!tap) return null;
    const bots = Object.fromEntries(Object.entries(tap.bots).map(([name, s]) => [name, {
        slot: s.slot, country: s.country, hasYard: s.hasYard, buildings: s.buildings, refineries: s.refineries,
        collectors: s.collectors, income: s.income, produced: s.produced, swBuilt: s.swBuilt,
        swReady: s.swReady, swActivated: s.swActivated, intrusion: s.intrusion,
        structureHits: { hits: s.structureHits.hits, hp: s.structureHits.hp }, allyAimed: { count: s.allyAimed.count },
        structureDamage: s.structureDamage, unitDamage: s.unitDamage,
        defeatedTick: s.defeatedTick, credits: s.credits,
    }]));
    return { tick: game?.currentTick ?? tap.lastTick, status: game?.status ?? null, ended: tap.ended, bots };
});

export async function run({ page, config, expect, table, section, log }) {
    const p = param();
    const mapName = config.map ?? map;
    const ticksPerSecond = GameSpeed.computeGameSpeed(config.gameSpeed) * GameSpeed.BASE_TICKS_PER_SECOND;
    const secs = (ticks) => `${ticks} ticks (${(ticks / ticksPerSecond).toFixed(1)} s)`;
    log(`  parameters ${JSON.stringify({ ...p, map: mapName, speed: config.gameSpeed })}`);

    // ---- lobby and seat ------------------------------------------------
    section(`lobby: observer + ${p.bots.length} ${p.difficultyName} bots (${p.sides.join(' vs ')}) on ${mapName}`);
    let brokeAt = null;
    const { lobby, seat, saved, speed } = await toBotMatch(page, log, {
        bots: p.bots, map: mapName, speed: config.gameSpeed, superWeapons: p.superWeapons,
        onStart: p.broken ? async (pg) => {
            const what = await breakEngine(pg, p.broken);
            brokeAt = await botMatchTick(pg);
            log(`  E2E_BOT_BREAK: ${what} silenced at tick ${brokeAt}`);
        } : null,
    });
    log(`  skirmish running at speed ${config.gameSpeed} (lobby ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);

    section('AC-1 / AC-2 / AC-17: speed, seats and the Superweapons option');
    expect(config.gameSpeed === 6 && speed.lobbySpeed === 6 && speed.speed === GameSpeed.computeGameSpeed(6),
        'AC-1: the match runs at game speed 6 (x4 = 60 ticks/s)', speed);
    expect(lobby.map?.toLowerCase() === mapName.toLowerCase(), `the lobby is on ${mapName}`, lobby.map);
    expect(seat.observer.isObserver && !seat.observer.combatant, 'AC-2: the local player is an observer, not a combatant', seat.observer);
    const wantNames = saved.slice(1).map((b) => lobby.countryNames[b.c] ?? null);
    const gotNames = seat.bots.map((b) => b.country);
    expect(seat.combatants.length === p.bots.length && seat.bots.every((b) => b.isAi),
        `AC-2: exactly ${p.bots.length} combatants, all bots`, seat.combatants);
    expect(JSON.stringify(gotNames) === JSON.stringify(wantNames) && seat.bots.every((b) => b.difficulty === p.bots[0].difficulty),
        `AC-2: the bots play ${wantNames.join(', ')} at ${p.difficultyName}`, { got: gotNames, difficulties: seat.bots.map((b) => b.difficulty) });
    const sameTeam = (i, j) => p.bots[i].team !== NO_TEAM_ID && p.bots[i].team === p.bots[j].team;
    const hostileOk = seat.hostile.every((row, i) => row.every((h, j) => i === j || h === !sameTeam(i, j)));
    expect(hostileOk, `AC-2: bots are hostile across teams${p.teams.length ? ` (${p.teams.join(',')})` : ''} and allied within one`, seat.hostile);
    const gameSuperWeapons = await page.evaluate(() => window.__ra2debug.game.gameOpts.superWeapons);
    expect(gameSuperWeapons === p.superWeapons,
        `AC-17: the match has the Superweapons option ${p.superWeapons ? 'on' : 'off'} (E2E_BOT_SUPERWEAPONS)`, { lobby: lobby.superWeapons, game: gameSuperWeapons });
    const hasAlliance = p.bots.some((_, i) => p.bots.some((__, j) => i !== j && sameTeam(i, j)));

    const tap = await installBotTap(page, { radius: INTRUSION_RADIUS });
    log(`  tap installed at tick ${tap.tick}: ${JSON.stringify(tap.bots)}`);

    // ---- framing ---------------------------------------------------------
    const frame = await frameBots(page, { pad: FRAME_PAD });
    log(`  observer without a shroud: ${frame.observerShroud}`);
    log(`  framing ${JSON.stringify({ clear: frame.revealed.clear, visible: frame.framed.visible, fits: frame.framed.fits, zoom: frame.framed.zoom, box: frame.framed.box })}`);
    section('AC-14: framing');
    expect(frame.revealed.clear, 'AC-14: revealCast.clear: every bot base is out of the shroud', frame.revealed.shrouded);
    expect(frame.framed.visible, 'AC-14: frameCast.visible: every bot base is on screen', frame.framed);
    const title = `bot-full-game: ${seat.bots.map((b) => `${b.country}${p.teams.length ? `[${b.team}]` : ''}`).join(' vs ')}, ${p.difficultyName}, ${mapName}`;
    await markAction(page, { caption: `${title}\neconomy (AC-3 AC-4 AC-5 AC-6)` });

    // ---- the match -------------------------------------------------------
    section(`the match: budget ${secs(p.budget)} at speed ${config.gameSpeed}`);
    let phase = 0;
    let polls = 0;
    let last = null;
    let lastTick = await botMatchTick(page);
    let movedAt = Date.now();
    let stalled = null;
    const rechecks = [];
    let nextRecheck = lastTick + RECHECK_TICKS;
    const probeEvery = Number(env.E2E_BOT_PROBE ?? 0);
    let nextProbe = probeEvery > 0 ? lastTick + probeEvery : Infinity;
    const recheck = async () => {
        const row = await recheckFrame(page, { pad: FRAME_PAD });
        if (!row) return;
        rechecks.push(row);
        if (row.off || row.shrouded) {
            log(`  framing re-check t=${row.tick}: ${row.off} of ${row.objects} objects off the frame, ${row.shrouded} in the black`
                + ` ${JSON.stringify(row.offSample)}; zoom ${row.zoomBefore} -> ${row.zoomAfter}, after: ${row.offAfter} off, ${row.shroudedAfter} in the black`);
        }
    };
    for (;;) {
        const s = await pollBotState(() => pollState(page), lastTick);
        last = s;
        if (s.tick !== lastTick) {
            lastTick = s.tick;
            movedAt = Date.now();
        } else if (!s.ended && Date.now() - movedAt > STALL_MS) {
            stalled = s.tick;
            break;
        }
        const bots = Object.values(s.bots);
        let want = 0;
        if (s.tick >= LIMITS.collectors) want = 1;
        if (bots.some((b) => Object.keys(b.swBuilt).length)) want = 2;
        if (bots.some((b) => b.intrusion)) want = 3;
        if (s.ended) want = 4;
        phase = Math.max(phase, want);
        if (s.status !== null) {
            await caption(page, `${title}  t=${s.tick}\n${PHASES[phase].name} (${PHASES[phase].acs})\n${bots.map(botLine).join('\n')}`);
        }
        // A probe run (E2E_BOT_PROBE > 0) adds the diagnosis counters to each bot's part of the line.
        const logLine = (b) => probeEvery > 0
            ? `${botLine(b)} sdmg ${JSON.stringify(b.structureDamage)} udmg ${b.unitDamage.hits}/${b.unitDamage.hp}`
            : botLine(b);
        if (polls++ % 4 === 0) log(`  t=${s.tick} ${PHASES[phase].name}: ${bots.map(logLine).join(' || ')}`);
        if (s.ended || s.tick >= p.budget) break;
        if (s.status !== null && s.tick >= nextProbe) {
            const probe = await botBuildProbe(page);
            if (probe) for (const b of probe.bots) log(`  probe t=${probe.tick} ${JSON.stringify(b)}`);
            const attack = await botAttackProbe(page);
            if (attack) for (const b of attack.bots) log(`  attack-probe t=${attack.tick} ${JSON.stringify(b)}`);
            nextProbe = s.tick + probeEvery;
        }
        if (s.status !== null && s.tick >= nextRecheck) {
            await recheck();
            nextRecheck = s.tick + RECHECK_TICKS;
        }
        await page.waitForTimeout(POLL_MS);
    }
    // The last re-check, at the run's end (skipped once onEnd took the game screen away).
    await recheck();
    const updateErrors = await page.evaluate(() => window.__e2eBots?.updateErrors ?? []);
    for (const e of updateErrors) log(`  game.update threw at tick ${e.tick}: ${e.message}
${e.stack}`);
    expect(stalled === null, `the game loop advances (tick ${stalled} did not move for ${STALL_MS / 1000} s of wall time)`,
        { stalled, updateError: updateErrors[0]?.message ?? null });

    // ---- the end -----------------------------------------------------------
    let score = { present: false };
    let routeMs = null;
    const state0 = await botTapState(page);
    if (state0?.ended) {
        await caption(page, `${title}\nend (AC-11 AC-12): onEnd at tick ${state0.endTick}`).catch((error) => {
            // The game screen may already be gone (it clears __ra2debug); the caption is cosmetic.
            log(`  (end caption not drawn: ${String(error).slice(0, 120)})`);
        });
        const endAt = Date.now();
        for (let i = 0; i < 300 && Date.now() - endAt < 20_000; i++) {
            score = await scoreScreenState(page);
            if (score.present && score.rows.length >= 2) break;
            await page.waitForTimeout(100);
        }
        routeMs = Date.now() - endAt;
    }
    const state = state0 ?? {};
    const finalTick = state.lastTick ?? last?.tick ?? 0;
    // AC-11 can fail on "no end" only once the run reached the full match budget.
    const matchLate = finalTick >= DEFAULT_BUDGET;
    const late = {};

    section('verdicts');
    const verdicts = {};
    const rows = [];
    const bySlot = Object.fromEntries(Object.entries(state.bots ?? {}).map(([name, b]) => [name, b.slot]));
    const hostilePair = (a, b) => a !== b && Boolean(seat.hostile[bySlot[a] - 1]?.[bySlot[b] - 1]);
    for (const [name, b] of Object.entries(state.bots ?? {})) {
        const enemies = Object.keys(state.bots).filter((other) => hostilePair(name, other));
        late[name] = lateFor(b, finalTick, DEFAULT_BUDGET);
        const v = judgeBot(b, {
            lastTick: finalTick, budget: DEFAULT_BUDGET,
            enemyYard: enemies.some((e) => state.yards?.[e]),
            enemyBuilt: enemies.some((e) => state.bots[e].maxBuildings > 0),
        });
        verdicts[name] = v;
        for (const [ac, r] of Object.entries(v)) rows.push({ bot: `#${b.slot} ${b.country}`, ac, verdict: r.verdict, detail: r.detail });
    }
    const end = judgeEnd(state, p.budget, matchLate);
    const allies = judgeAllies(state, hasAlliance);
    const ac12 = state.ended
        ? { verdict: score.present && score.rows.length === p.bots.length && routeMs <= 15_000 ? PASS : FAIL,
            detail: `score table ${score.present ? `${score.rows.length} rows` : 'absent'} ${routeMs} ms after onEnd (want ${p.bots.length} rows within 15 s)` }
        : { verdict: UNJUDGED, detail: 'no onEnd in the run' };
    rows.push({ bot: 'match', ac: 'AC-11', verdict: end.verdict, detail: end.detail });
    rows.push({ bot: 'match', ac: 'AC-12', verdict: ac12.verdict, detail: ac12.detail });
    rows.push({ bot: 'match', ac: 'AC-13', verdict: allies.verdict, detail: allies.detail });
    table('  per-bot and match verdicts', rows, ['bot', 'ac', 'verdict', 'detail']);
    for (const [name, b] of Object.entries(state.bots ?? {})) {
        table(`  ${name} #${b.slot} ${b.country}: timeline`, b.timeline, ['tick', 'credits', 'buildings', 'refineries', 'collectors', 'income', 'combat']);
        log(`  ${name} produced ${JSON.stringify(b.produced)}`);
        log(`  ${name} superweapons built ${JSON.stringify(b.swBuilt)} ready ${JSON.stringify(b.swReady)} activated ${JSON.stringify(b.swActivated)}`);
        log(`  ${name} buildings now ${JSON.stringify(b.types)}; buildable combat ${b.buildable.combat}, side-exclusive ${b.buildable.exclusive}`);
        if (b.allyAimed.count || b.allySplash.count) log(`  ${name} damage to allies: aimed ${JSON.stringify(b.allyAimed)} splash ${JSON.stringify(b.allySplash)}`);
    }
    log(`  damage by house pair ${JSON.stringify(state.pairs ?? {})}`);
    log(`  score screen ${JSON.stringify(score)}`);
    const offRows = rechecks.filter((r) => r.off || r.shrouded);
    const unresolved = rechecks.filter((r) => r.offAfter || r.shroudedAfter);
    table('  framing re-checks with an object off the frame or in the black', offRows,
        ['tick', 'objects', 'off', 'shrouded', 'zoomBefore', 'reframed', 'zoomAfter', 'offAfter', 'shroudedAfter']);
    log(`  framing: ${rechecks.length} re-checks every ${RECHECK_TICKS} ticks, ${offRows.length} found an object off the frame or in the black, ${unresolved.length} left one there after the zoom-out`);

    const report = {
        scenario: 'bot-full-game', at: new Date().toISOString(), map: mapName, speed: config.gameSpeed,
        difficulty: p.difficultyName, sides: p.sides, teams: p.teams, budget: p.budget, broken: p.broken, brokeAt,
        finalTick, matchLate, late, frame: { pad: FRAME_PAD, every: RECHECK_TICKS, rechecks }, seat, verdicts, match: { 'AC-11': end, 'AC-12': ac12, 'AC-13': allies }, score, state,
    };
    fs.mkdirSync(config.outDir, { recursive: true });
    const stamp = report.at.replace(/[:.]/g, '-');
    const file = path.join(config.outDir, `bot-full-game-${p.sides.join('-')}${p.broken ? `-${p.broken.replace(':', '')}` : ''}-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    log(`  report ${file}`);

    section('expectations');
    expect(rechecks.length > 0 && unresolved.length === 0,
        `AC-14: every bot object stayed in the frame and out of the black through ${rechecks.length} re-checks (${offRows.length} needed a zoom-out)`,
        { rechecks: rechecks.length, zoomedOut: offRows.length, unresolved: unresolved.map((r) => ({ tick: r.tick, off: r.offAfter, sample: r.offAfterSample })) });
    // AC-16 first: in a break run the per-row expectations below stop at the
    // first FAIL unless E2E_KEEP_GOING=1, and the break's own check must run.
    if (p.broken) {
        const slot = Number(p.broken.slice(4));
        const economy = ['AC-3', 'AC-4', 'AC-5', 'AC-6'];
        const mine = rows.filter((r) => r.bot.startsWith(`#${slot} `));
        const failed = mine.filter((r) => economy.includes(r.ac) && r.verdict === FAIL).map((r) => r.ac);
        const otherRed = mine.filter((r) => !economy.includes(r.ac) && r.verdict === FAIL).map((r) => r.ac);
        log(`  AC-16: E2E_BOT_BREAK=${p.broken} turned ${failed.length ? failed.join(' ') : 'nothing'} of bot ${slot} red`
            + ` (also red, from its defeat: ${otherRed.join(' ') || 'none'})`);
        expect(JSON.stringify(failed) === JSON.stringify(economy),
            `AC-16: E2E_BOT_BREAK=${p.broken} turns exactly AC-3, AC-4, AC-5 and AC-6 of bot ${slot} FAIL`,
            { failed, verdicts: Object.fromEntries(mine.filter((r) => economy.includes(r.ac)).map((r) => [r.ac, r.verdict])) });
    }
    for (const r of rows) {
        if (r.verdict === UNJUDGED) {
            log(`  UNJUDGED  ${r.ac} ${r.bot}: ${r.detail}`);
            continue;
        }
        expect(r.verdict === PASS, `${r.ac} ${r.bot}: ${r.detail}`);
    }
}
