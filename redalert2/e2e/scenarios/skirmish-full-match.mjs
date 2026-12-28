// A whole skirmish, one human against the built-in bot on a small map at game
// speed 6, played to the score screen (task skirmish-full-match; yr-port 0.5;
// SPEC-END-*). The guard for every later change to the game loop.
//
// Phases, each captioned on the recording:
//   A  setup        the local MCV deploys, the camera is framed on the bot's
//                   yard and the tiles the force will use, the shroud is lifted
//   B  liveness     5400 ticks (90 s) of the bot alone: it must own a
//                   construction yard by tick 1800, reach 4 buildings and
//                   produce at least one unit             AC-3 AC-4 AC-5
//   C  decisive     the force is spawned next to the bot and sent through ordinary Attack
//                   orders (actionsApi): first at the bot's armed ground units within
//                   6 tiles of the force (threat first, nearest wins), else at the bot's
//                   nearest qualifying building, until the ENGINE ends the match      AC-6 (win)
//                   -- or, with E2E_MATCH_OUTCOME=lose, nobody orders anything
//                   and the bot's own attack waves must defeat the player
//                                                          AC-14 (lose)
//                   In the lose branch an end inside phase B's window also counts, when the
//                   bot defeated the player AND destroyed at least one of its buildings
//                   (the engine's kill count; a spurious defeat credits no kill).
//   D  end          `game.onResultFlagged` and the result popup, `game.onEnd`
//                   SavourDelay x 900 = 90 ticks later, then the score screen
//                   within 3 s of `onEnd`              AC-7..AC-10, AC-15,
//                                                      5.5ck AC-2 AC-8 AC-9
//                   `game.localResult` and the popup type   5.5ch AC-8
//
// The outcome is read ONLY from the engine: the `defeated` flags, `game.onEnd`
// and the score screen's DOM. The scenario never calls `game.end()`, never
// writes `defeated`, never resigns, never removes or damages a bot asset and
// never uses `castAttack` (it skips the order path); `getVictoryBlockers` only
// picks WHICH asset to order the force at, it never decides the result.
//
// Framing deviation (decided by the orchestrator, see e2e/README.md): a whole
// match does not fit in one frame, so ONE shot is held on the base the action
// happens at (the bot's, or the player's for outcome=lose). The other base is
// off-camera and is checked through the engine's `defeated` flag only.
//
// Parameters (env): E2E_MATCH_PLAYER / E2E_MATCH_BOT (country name or id),
// E2E_MATCH_DIFFICULTY (brutal|medium|easy|normal; default easy for win, normal for lose), E2E_MATCH_START /
// E2E_MATCH_BOT_START (start positions), E2E_MATCH_OUTCOME (win|lose),
// E2E_MATCH_WINDOW_TICKS (5400), E2E_MATCH_BUDGET_TICKS (9000, win) /
// E2E_MATCH_LOSE_BUDGET_TICKS (24000, lose), E2E_MAP (riverram.map),
// E2E_MATCH_FORCE (the decisive force, e.g. APOC:6,HTNK:8; default: the units the
// player's side owns, lib/matchMatrix.mjs SIDE_FORCES).
// `playMatch` is the whole match as a function: the match-matrix scenario (5.7)
// calls it once per side pairing.
// Deliberate breaks, each of which must turn the run red:
// E2E_MATCH_BREAK=end (the end check is silenced), =bot (the bot's tick is
// silenced once its construction yard stands) and =freeze (the sim stops at the
// start of phase C; the stall check must fail the run, naming the stuck tick).
import {
    OrderType, markAction, caption, revealCast, revealMap, frameCast, orderUnits, shroudOnScreen,
} from '../lib/game.mjs';
import {
    toMatch, installMatchTap, matchState, matchTick, pickTarget, breakEngine,
    scoreScreenState, spawnForce, deployLocalMcv,
} from '../lib/match.mjs';
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';
import { sideForces, parseForce } from '../lib/matchMatrix.mjs';

export const description =
    'A full skirmish against the built-in bot at speed 6 to the score screen: bot liveness, a decisive attack, the engine ends the match, the score table shows it';
export const boot = 'menu';
// Three times the speed-6 budget (5,400 window + 24,000 loss ticks at 60 ticks/s), rounded up.
export const wallLimitMinutes = 25;
export const map = 'riverram.map';

const GAME_ENDED = 2; // GameStatus.Ended (src/game/Game.ts:49)
const env = process.env;
const POLL_MS = 100;
const DIFFICULTY = { brutal: AiDifficulty.Brutal, medium: AiDifficulty.Medium, easy: AiDifficulty.Easy, normal: AiDifficulty.Normal };

/**
 * The match parameters: `over` wins over the env knob, which wins over the
 * default. The one place the defaults (window 5400, budgets 9000 / 24000) live;
 * match-matrix builds each cell's parameters through it. `over.broken` is read
 * even when null, so a matrix cell never inherits E2E_MATCH_BREAK.
 */
export const buildParams = (over = {}) => {
    const outcome = (over.outcome ?? env.E2E_MATCH_OUTCOME ?? 'win').toLowerCase();
    if (outcome !== 'win' && outcome !== 'lose') throw new Error(`E2E_MATCH_OUTCOME=${outcome}: win|lose`);
    // The default difficulty follows the outcome. A Normal bot launches its first
    // wave at about tick 6000 and wrecks the undefended player base by tick
    // 6800 -- measured: one run in two lost the race to the player's own attack
    // (the force needs about 1100 ticks). An Easy bot holds its first offensive
    // for 235 s (botProfiles.ts firstAttackDelaySeconds), so the win run is not a
    // race; the lose run needs the bot that does attack.
    const difficultyName = (over.difficulty ?? env.E2E_MATCH_DIFFICULTY ?? (outcome === 'win' ? 'easy' : 'normal')).toLowerCase();
    if (!(difficultyName in DIFFICULTY)) throw new Error(`E2E_MATCH_DIFFICULTY=${difficultyName}: brutal|medium|easy|normal`);
    const broken = ('broken' in over ? over.broken : env.E2E_MATCH_BREAK) ?? null;
    if (broken && !['end', 'bot', 'freeze'].includes(broken)) throw new Error(`E2E_MATCH_BREAK=${broken}: end|bot|freeze`);
    return {
        player: over.player ?? env.E2E_MATCH_PLAYER ?? 0,
        bot: over.bot ?? env.E2E_MATCH_BOT ?? 1,
        forceOverride: env.E2E_MATCH_FORCE ? parseForce(env.E2E_MATCH_FORCE) : null,
        difficultyName, difficulty: DIFFICULTY[difficultyName],
        playerStart: Number(over.playerStart ?? env.E2E_MATCH_START ?? 0),
        botStart: Number(over.botStart ?? env.E2E_MATCH_BOT_START ?? 1),
        outcome, broken,
        windowTicks: Number(env.E2E_MATCH_WINDOW_TICKS ?? 5400),
        budgetTicks: Number(outcome === 'lose'
            ? env.E2E_MATCH_LOSE_BUDGET_TICKS ?? 24000
            : env.E2E_MATCH_BUDGET_TICKS ?? 9000),
    };
};

const param = () => buildParams();

const sec = (ticks) => `${ticks} ticks (~${(ticks / 60).toFixed(1)} s at 60 ticks/s, speed 6)`;

/** Poll until the game is at `tick`, or the match has ended; returns the tick reached. */
const waitUntilTick = async (page, tick) => {
    for (let i = 0; i < 6000; i++) {
        const now = await matchTick(page);
        if (now >= tick) return now;
        if ((await matchState(page)).ended) return now;
        await page.waitForTimeout(POLL_MS);
    }
    throw new Error(`the game never reached tick ${tick}`);
};

const STALL_MS = 10_000;

/**
 * Phase C's wait: poll once a second until the engine ends the match or the
 * tick deadline passes, calling `each(now)` per poll. A game loop that stops
 * advancing (the regression this scenario guards) fails early when
 * the tick has not moved for STALL_MS of wall time, naming the tick it stuck at.
 */
const waitForEnd = async (page, expect, deadline, each = async () => {}) => {
    let lastTick = await matchTick(page);
    let movedAt = Date.now();
    while (true) {
        const state = await matchState(page);
        const now = await matchTick(page);
        if (state.ended || now >= deadline) return;
        if (now !== lastTick) {
            lastTick = now;
            movedAt = Date.now();
        } else {
            expect(Date.now() - movedAt < STALL_MS,
                `the game loop advances: tick ${now} has not moved for ${STALL_MS / 1000} s of wall time`, { stuckAtTick: now, deadline });
            // A recording expect (match-matrix) does not throw, so stop the loop here.
            if (Date.now() - movedAt >= STALL_MS) throw new Error(`the game loop stalled at tick ${now}`);
        }
        await each(now);
        await page.waitForTimeout(1000);
    }
};

export async function run(ctx) {
    return playMatch(ctx, param());
}

/**
 * One whole match for the parameters `p` (see buildParams). `label` replaces the
 * `skirmish-full-match (<outcome>)` head of every caption; `mark` false keeps the
 * recording's action mark where an earlier match put it (the runner trims the
 * clip to the last mark) and only captions. Returns what a matrix row needs.
 */
export async function playMatch({ page, config, expect, table, section, log }, p, { label = null, mark = true } = {}) {
    const head = label ?? `skirmish-full-match (${p.outcome})`;
    const win = p.outcome === 'win';
    const mapName = config.map ?? map;
    log(`  parameters ${JSON.stringify({ ...p, map: mapName })}`);

    // ---- A: setup -----------------------------------------------------
    const { speed, seat } = await toMatch(page, log, {
        map: mapName, player: p.player, bot: p.bot, difficulty: p.difficulty,
        playerStart: p.playerStart, botStart: p.botStart,
    });
    log(`  skirmish running at speed ${config.gameSpeed}`
        + ` (lobby ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);

    section('AC-1 / AC-2: the speed and the lobby the engine started');
    expect(config.gameSpeed === 6 && speed.lobbySpeed === 6 && speed.speed === 4,
        'AC-1: the match runs at game speed 6 (x4 = 60 ticks/s)', speed);
    expect(seat.maxSlots === 2, `the map ${seat.map} is a two-player map`, seat);
    expect(seat.ai.length === 1 && seat.ai[0].difficulty === p.difficulty && seat.bot?.isAi === true,
        `AC-2: exactly one AI player, difficulty ${p.difficultyName} (${p.difficulty})`, seat.ai);
    expect(seat.player.startLocation === p.playerStart && seat.bot.startLocation === p.botStart,
        'both start positions took the requested seat', { player: seat.player, bot: seat.bot });
    log(`  short game: ${seat.shortGame}; player ${seat.player.country}, bot ${seat.bot.country}`);
    // The player's side from the engine: Country.side (src/game/Country.ts:26) is
    // the country's SideType (src/game/SideType.ts; CountryRules.ts reads it from `Side=`).
    const sideType = await page.evaluate(() => window.__ra2debug.localPlayer.country.side);
    const side = sideForces(sideType);
    const forceSpec = p.forceOverride ?? side.force;
    log(`  side ${side.key} (SideType ${sideType}): force ${JSON.stringify(forceSpec)}, home guard ${JSON.stringify(side.guard)}`
        + `${p.forceOverride ? ' (force from E2E_MATCH_FORCE)' : ''}`);

    // The resolved column labels, read through the game's own `strings` before the
    // game screen is left (5.5cw AC-1 compares the rendered header with them).
    const scoreLabels = await page.evaluate(() => {
        const strings = window.__ra2debug.gameScreen.strings;
        return {
            ...Object.fromEntries(['Player', 'Kills', 'Losses', 'Built', 'Score'].map((k) => [k, strings.get('GUI:' + k)])),
            TXT_GAME: strings.get('TXT_GAME'),
            TXT_TIME_FORMAT_HOURS: strings.get('TXT_TIME_FORMAT_HOURS'),
            TXT_COMPUTER: strings.get('TXT_COMPUTER'),
        };
    });
    log(`  score labels ${JSON.stringify(scoreLabels)}`);
    expect(['Player', 'Kills', 'Losses', 'Built', 'Score'].every((k) => scoreLabels[k] && !scoreLabels[k].startsWith('GUI:')),
        'the game resolves the five score column labels', scoreLabels);
    const tap = await installMatchTap(page);
    log(`  tap installed at tick ${tap.tick} (${tap.baseline} bot objects at the baseline), bot ${tap.bot}`);
    const deployed = await deployLocalMcv(page);
    log(`  local MCV -> ${deployed.cy.name} at ${deployed.cy.rx},${deployed.cy.ry} after ${deployed.ticks} ticks`);

    // The scene base: where the action is. In the win branch it is the bot's
    // start waypoint and the force will stand 10 tiles from it, on the player's
    // side. The force is spawned only at phase C (a force parked next to a Normal
    // bot for 90 s is hunted down -- measured on the first full run), so the
    // frame is computed now over the bot's yard and the tiles the force will use.
    const scene = win ? seat.bot.at : seat.player.at;
    let keys;
    let forceAt = null;
    let force = { ids: [] };
    const extra = [];
    if (win) {
        const from = seat.player.at;
        const to = seat.bot.at;
        const len = Math.hypot(from.rx - to.rx, from.ry - to.ry) || 1;
        forceAt = {
            rx: Math.round(to.rx + ((from.rx - to.rx) / len) * 10),
            ry: Math.round(to.ry + ((from.ry - to.ry) / len) * 10),
        };
        for (const [dx, dy] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) extra.push({ rx: forceAt.rx + dx, ry: forceAt.ry + dy });
        for (let i = 0; i < 600 && !(await matchState(page)).cyTick; i++) await page.waitForTimeout(POLL_MS);
        await page.evaluate(() => {
            const debug = window.__ra2debug;
            const bot = debug.game.playerList.getCombatants().find((c) => c.name === window.__e2eMatch.botName);
            window.__e2eCast = window.__e2eCast ?? { game: debug.game };
            window.__e2eCast.botBase = bot.getOwnedObjects().find((o) => o.isBuilding?.() && o.rules.constructionYard);
        });
        keys = ['botBase'];
        // A home guard: an undefended player base does not survive the 90 s
        // window even against an Easy bot (its engineer and dogs reach the yard),
        // and a defeat of the player there would end the match before the
        // attack. The guard fights with the engine's own auto-acquire.
        const guard = await spawnForce(page, seat.player.at, side.guard, 'guard');
        log(`  home guard ${JSON.stringify(guard.landed)} around ${seat.player.at.rx},${seat.player.at.ry}`);
        expect(guard.ids.length >= 4, 'the home guard stands at the player base', guard.landed);
    } else {
        keys = ['home'];
    }
    // A box of tiles around the base, so the frame holds the base as it grows.
    const around = [[-6, -6], [6, -6], [-6, 6], [6, 6], [0, 0]].map(([dx, dy]) => ({ rx: scene.rx + dx, ry: scene.ry + dy })).concat(extra);
    await revealMap(page);
    const revealed = await revealCast(page, keys, { extraTiles: around });
    const framed = await frameCast(page, keys, { extraTiles: around });
    log(`  framed ${JSON.stringify(framed)}`);
    section('AC-11: framing');
    // revealMap lifts the whole shroud, so revealCast.clear alone is nearly vacuous;
    // the coverage check counts the shrouded tiles actually inside the viewport.
    const coverage = await shroudOnScreen(page);
    expect(coverage.onScreen > 0 && coverage.shrouded === 0,
        'AC-11: shroudOnScreen: tiles are on screen and none of them is shrouded', coverage);
    expect(revealed.clear, 'revealCast.clear: every participant of the shot is out of the shroud', revealed.shrouded);
    expect(framed.visible, 'frameCast.visible: every participant of the shot is on screen', framed);
    const announce = (args) => (mark ? markAction(page, args) : caption(page, args.caption));
    await announce({
        caption: `${head}\nA: ${win ? 'the force waits near the bot base' : 'the player base waits for the bot'} (AC-11)`,
    });

    // ---- B: liveness window -------------------------------------------
    const startTick = await matchTick(page);
    const windowEnd = startTick + p.windowTicks;
    section('B: the bot alone');
    await caption(page, `${head}\nB: the bot builds and produces, ${p.windowTicks} ticks (AC-3 AC-4 AC-5)`);
    if (p.broken === 'bot') {
        // Silence the bot only once its yard stands, so the red run lands on
        // AC-4 / AC-5 (a bot that never started would fail AC-3 instead).
        for (let i = 0; i < 6000 && (await matchState(page)).cyTick === null; i++) await page.waitForTimeout(POLL_MS);
        log(`  E2E_MATCH_BREAK=bot: silencing the bot tick at tick ${await breakEngine(page, 'bot').then(() => matchTick(page))}`);
    }
    await waitUntilTick(page, windowEnd);
    const live = await matchState(page);
    const windowTick = await matchTick(page);
    log(`  window ${startTick}..${windowTick}: ${sec(windowTick - startTick)}; tap ${JSON.stringify({
        cyTick: live.cyTick, maxBuildings: live.maxBuildings, newUnits: live.newUnits.length,
    })}`);
    table('  bot buildings (first tick each count was seen)', live.buildingsAt);
    table('  bot units absent at the baseline', live.newUnits.slice(0, 12));
    // In the lose branch the bot may finish the idle player inside the window: that is
    // the outcome sought, not a broken match (measured 2026-12-06, match-matrix cell 11:
    // a Normal Russians bot's conscripts razed a lone Yuri yard at tick 4904). The
    // liveness checks below then judge what the bot built up to the end.
    const localBeaten = !win && live.ended
        && (live.defeatedAtEnd ?? []).some((q) => q.local && q.defeated)
        && (live.defeatedAtEnd ?? []).some((q) => !q.local && !q.defeated && q.buildingsKilled >= 1);
    if (localBeaten) log(`  the bot defeated the player inside the window, at tick ${live.endTick}`);
    expect(!live.ended || localBeaten,
        win ? 'the match is still running at the end of the liveness window'
            : 'the match is still running at the end of the liveness window, or the bot has already defeated the player',
        { endTick: live.endTick, defeats: live.defeats, defeatedAtEnd: live.defeatedAtEnd });
    expect(live.cyTick !== null && live.cyTick <= 1800,
        'AC-3: the bot owned a construction yard by tick 1800', { cyTick: live.cyTick });
    expect(live.maxBuildings >= 4,
        'AC-4: the bot reached at least 4 buildings by the end of the window', { maxBuildings: live.maxBuildings });
    expect(live.newUnits.length >= 1,
        'AC-5: the bot produced at least one unit that was absent at the baseline', { newUnits: live.newUnits.length });
    // Only the win branch frames the bot's yard, and only it still has a running game here
    // (a lose run ended by the bot has left the game screen: __ra2debug.game is gone).
    const cyTile = win ? await page.evaluate(() => {
        const bot = window.__ra2debug.game.playerList.getCombatants().find((c) => c.name === window.__e2eMatch.botName);
        const cy = bot.getOwnedObjects().find((o) => o.isBuilding?.() && o.rules.constructionYard);
        return cy ? { rx: cy.tile.rx, ry: cy.tile.ry } : null;
    }) : null;
    if (win && cyTile) {
        const b = framed.box;
        expect(cyTile.rx >= b.minRx && cyTile.rx <= b.maxRx && cyTile.ry >= b.minRy && cyTile.ry <= b.maxRy,
            "the bot's construction yard is inside the framed box (the shot holds the bot's base)", { cyTile, box: b });
    }

    // ---- C: decisive phase --------------------------------------------
    if (p.broken === 'end') {
        log(`  E2E_MATCH_BREAK=end: the engine's end-of-game check is silenced at tick ${windowTick}`);
        await breakEngine(page, 'end');
    }
    if (p.broken === 'freeze') {
        log(`  E2E_MATCH_BREAK=freeze: the sim stops at tick ${windowTick}`);
        await breakEngine(page, 'freeze');
    }
    const deadline = windowTick + p.budgetTicks;
    let sent = 0;
    let sentAtThreats = 0;
    let lastTarget = null;
    let forceLeft = null;
    let polls = 0;
    if (win) {
        section('C: the force arrives and attacks through the order path');
        force = await spawnForce(page, forceAt, forceSpec);
        log(`  force ${JSON.stringify(force.landed)} around ${forceAt.rx},${forceAt.ry} (bot start ${seat.bot.at.rx},${seat.bot.at.ry}) at tick ${await matchTick(page)}`);
        expect(force.ids.length >= 10, 'the decisive force stands', force.landed);
        const reframed = await frameCast(page, ['botBase', 'force'], { extraTiles: around });
        const coverageC = await shroudOnScreen(page);
        expect(reframed.visible && reframed.shrouded.length === 0 && coverageC.onScreen > 0 && coverageC.shrouded === 0,
            'AC-11: the force and the bot yard are on screen and the screen holds no shrouded tile when the attack starts',
            { visible: reframed.visible, shrouded: reframed.shrouded, coverage: coverageC });
        await caption(page, `${head}\nC: the force attacks the bot's base by Attack orders (AC-6)`);
        await waitForEnd(page, expect, deadline, async (now) => {
            const pick = await pickTarget(page, force.ids);
            forceLeft = pick.force; // the last poll before the end is the surviving force
            if (pick.target && (!lastTarget || pick.target.id !== lastTarget || polls % 5 === 0)) {
                await orderUnits(page, pick.alive, OrderType.Attack, pick.target.id);
                sent++;
                if (pick.threat) sentAtThreats++;
                if (pick.target.id !== lastTarget) {
                    log(`  tick ${now}: ${pick.force} force units -> Attack${pick.threat ? ' (threat)' : ''} ${pick.target.name}#${pick.target.id}`
                        + ` at ${pick.target.rx},${pick.target.ry} (${pick.targets} qualifying assets left)`);
                    lastTarget = pick.target.id;
                }
            }
            polls++;
        });
        log(`  ${sent} Attack orders sent in ${polls} polls, ${sentAtThreats} at threats`);
    } else {
        section('C: nobody orders anything; the bot must defeat the player');
        // The caption writes into the running game, which is gone after an early defeat.
        if (!localBeaten) await caption(page, `${head}\nC: the bot attacks the player base on its own (AC-14)`);
        await waitForEnd(page, expect, deadline);
    }

    // ---- D: the end ----------------------------------------------------
    const end = await matchState(page);
    const lastTick = await matchTick(page);
    section('D: the engine ends the match');
    expect(end.ended,
        end.ended ? 'the engine ended the match within the budget' : `no end within budget: the engine did not end the match within ${sec(deadline - windowTick)} of the window`,
        { lastTick, deadline, defeats: end.defeats });
    expect(end.ended && end.endTick <= deadline,
        `${win ? 'AC-6' : 'AC-14'}: onEnd fired by the tick deadline (${p.budgetTicks} ticks after the window)`, { endTick: end.endTick, deadline });
    // No end: the cell is already failed above; the reads below would only crash on null.
    if (!end.ended) return { endTick: end.endTick ?? null, forceLeft, outcome: p.outcome, side: side.key, playerCountry: seat.player.country, botCountry: seat.bot.country, forceLanded: force.landed ?? null };
    // The page's own clock at onEnd; Date.now() here reads the same system clock.
    const endAt = end.endAtMs ?? Date.now();
    // The score screen can replace the match before this line runs. GameScreen.onLeave
    // then clears the debug references, and there is no frame left to caption.
    const inMatch = await page.evaluate((text) => {
        const { game, runtimeVars } = window.__ra2debug;
        if (!game || !runtimeVars) return false;
        runtimeVars.debugText.value = true;
        game.debugText.value = text;
        return true;
    }, `${head}\nD: result flagged at tick ${end.flagTick}, onEnd at tick ${end.endTick}; `
        + `the score screen is GUI, not world (${win ? 'AC-7..AC-10' : 'AC-14 AC-15 AC-9'}, 5.5ck AC-2 AC-8 AC-9, 5.5ch AC-8)`);
    if (!inMatch) log('  the score screen is already open: no caption for phase D');
    log(`  onEnd at tick ${end.endTick}: ${sec(end.endTick - windowTick)} after the window, ${sec(end.endTick - startTick)} from the mark`);
    log(`  result flagged at tick ${end.flagTick}, popup shown at tick ${end.popupTick}, onEnd ${end.endTick - end.flagTick} ticks after the flag`);
    // yr-savour-delay-end-wait (5.5ck), SPEC-END-22: retail flags the result, keeps the
    // match running RoundToInt(SavourDelay x 900) frames (Flag_To_Win 0x4FC9E0,
    // c:213655-213661), then ends it. Stock SavourDelay=.1 gives 90; a skirmish has no
    // network rounding.
    expect(end.flagTick !== null && end.endTick - end.flagTick === 90,
        '5.5ck AC-2: onEnd fires 90 ticks (SavourDelay=.1 x 900) after onResultFlagged',
        { flagTick: end.flagTick, endTick: end.endTick });
    expect(end.popupTick !== null && end.popupTick < end.endTick,
        '5.5ck AC-8: the result popup is shown on a tick before onEnd',
        { popupTick: end.popupTick, flagTick: end.flagTick, endTick: end.endTick });
    // yr-last-human-defeat-ends-match (5.5ch), SPEC-END-23: Game decides the result of
    // the local player at the flag (game.localResult), and the popup follows it.
    log(`  localResult at onEnd ${end.localResult}, popup type ${end.popupType}`);
    expect(end.localResult === (win ? 'win' : 'lose'),
        `5.5ch: game.localResult at onEnd is ${win ? 'win' : 'lose'}`,
        { localResult: end.localResult, outcome: p.outcome });
    expect(end.popupType === (win ? 'victory' : 'defeat'),
        '5.5ch AC-8: the result popup type matches the outcome',
        { popupType: end.popupType, localResult: end.localResult, outcome: p.outcome });
    log(`  defeated at end ${JSON.stringify(end.defeatedAtEnd)}; PlayerDefeated ${JSON.stringify(end.defeats)}; stalemate ${end.stalemate}`);
    const local = end.defeatedAtEnd.find((q) => q.local);
    const botEnd = end.defeatedAtEnd.find((q) => !q.local);
    expect(end.endStatus === GAME_ENDED, 'onEnd fired with the game status Ended', end.endStatus);
    expect(end.stalemate === false, 'the end is a victory or a defeat, not the stalemate draw', end.stalemate);
    if (win) {
        expect(botEnd.defeated === true && end.defeats.some((d) => d.player === botEnd.name),
            'AC-6: the engine flagged the bot defeated (flag and PlayerDefeated event)', { botEnd, defeats: end.defeats });
        expect(local.defeated === false, 'AC-7: the local player is not defeated when onEnd fires', local);
    } else {
        expect(local.defeated === true && end.defeats.some((d) => d.player === local.name),
            'AC-14: the engine flagged the local player defeated (flag and PlayerDefeated event)', { local, defeats: end.defeats });
        expect(botEnd.defeated === false, 'the bot is not defeated when the player is', botEnd);
        expect(botEnd.buildingsKilled >= 1,
            "AC-14: the bot destroyed at least one of the player's buildings (the defeat is earned, not a spurious flag)", { botEnd });
    }

    // GameScreen.onGameEnd waits while EVA speaks, at most 2000 ms, then routes to the
    // score screen (SPEC-END-11). The loop still allows 15 s, so AC-8 reports on its own.
    let score = { present: false };
    for (let i = 0; i < 300 && Date.now() - endAt < 15_000; i++) {
        score = await scoreScreenState(page);
        if (score.present && score.rows.length >= 2) break;
        await page.waitForTimeout(100);
    }
    // The page's watcher timed the table (match.mjs); the poll's clock is the fallback.
    const scoreAt = (await matchState(page)).scoreAtMs;
    const routeMs = (scoreAt ?? Date.now()) - endAt;
    log(`  score screen after ${routeMs} ms: ${JSON.stringify(score)}`);
    section(win ? 'AC-8 / AC-9 / AC-10: the score screen' : 'AC-15 / AC-9: the score screen');
    expect(score.present && score.rows.length === 2 && routeMs <= 15_000,
        `${win ? 'AC-8' : 'AC-15'}: table.score-table shows two player rows within 15 s of onEnd`,
        { present: score.present, rows: score.rows?.length, routeMs });
    expect(score.present && routeMs <= 3000,
        '5.5ck AC-9: the score screen is shown within 3000 ms of wall time after onEnd',
        { present: score.present, routeMs });
    // 5.5cw AC-5: retail's score dialog has no result title, so a skirmish shows no
    // `.game-result`. The match outcome is the in-match popup (`popupType`, checked above).
    expect(score.result === null,
        '5.5cw AC-5: the score screen shows no result title (.game-result)',
        { rendered: score.result });
    expect(JSON.stringify(score.headers) === JSON.stringify(['Player', 'Kills', 'Losses', 'Built', 'Score'].map((k) => scoreLabels[k])),
        '5.5cw AC-1: the header row reads Player, Kills, Losses, Built, Score in that order',
        { headers: score.headers });
    // A missing score screen has no `rows` (match.mjs scoreScreenState); a recording
    // expect (match-matrix) does not throw at AC-8, so the reads below must not crash.
    const scoreRows = score.rows ?? [];
    const localRow = scoreRows.find((r) => r.local);
    const botRow = scoreRows.find((r) => !r.local);
    expect(Boolean(localRow) && Boolean(botRow), 'the table has one local row and one other row', scoreRows);
    if (!localRow || !botRow) return { endTick: end.endTick, forceLeft, outcome: p.outcome, side: side.key, playerCountry: seat.player.country, botCountry: seat.bot.country, forceLanded: force.landed ?? null };
    expect(botRow.name === scoreLabels.TXT_COMPUTER && !String(botRow.name).startsWith('TXT_'),
        '5.5cw AC-3: the bot row reads the resolved TXT_COMPUTER', { name: botRow.name, TXT_COMPUTER: scoreLabels.TXT_COMPUTER });
    // The text before %d, e.g. "Game: " from "Game: %d".
    const gamePrefix = String(scoreLabels.TXT_GAME ?? '').split('%d')[0].trim();
    expect(Boolean(gamePrefix) && typeof score.header === 'string' && score.header.includes(gamePrefix) && !score.header.includes('TXT_GAME'),
        '5.5cw AC-6: the score header carries the TXT_GAME text, not the bare key', { header: score.header, TXT_GAME: scoreLabels.TXT_GAME });
    expect(typeof localRow.color === 'string' && localRow.color.length > 0,
        '5.5cw AC-4: the local row carries its house colour', { color: localRow.color });
    if (win) {
        expect(localRow.kills > 0, 'AC-10: the local player shows Kills above 0', localRow);
        expect(botRow.defeated && !localRow.defeated, 'the bot row is marked defeated, the local row is not', score.rows);
    } else {
        expect(botRow.kills > 0, 'the bot shows Kills above 0', botRow);
        expect(localRow.defeated && !botRow.defeated, 'the local row is marked defeated, the bot row is not', score.rows);
    }
    log(`  summary: window ticks ${startTick}..${windowTick}, end tick ${end.endTick}, score screen ${routeMs} ms after onEnd`);
    return {
        endTick: end.endTick, outcome: p.outcome, side: side.key,
        playerCountry: seat.player.country, botCountry: seat.bot.country,
        forceLanded: force.landed ?? null, forceLeft, scoreMs: routeMs,
    };
}
