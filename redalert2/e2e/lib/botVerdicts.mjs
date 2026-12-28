// Verdicts for a bot-vs-bot match, drawn from the tap record of
// `botMatch.installBotTap` (task bot-full-game, AC-3..AC-11 and AC-13; task
// bot-superweapon-tech, AC-18).
// Pure: no page, no browser, so the judging is unit-tested on its own
// (botVerdicts.test.mjs).
//
// Every verdict is PASS, FAIL or UNJUDGED, with the numbers that decided it.
// UNJUDGED means the run never reached the point where the clause can be
// decided (the deadline lies past the last tick the tap saw, or the event the
// clause waits for never happened) -- it is reported, not asserted.

export const PASS = 'PASS';
export const FAIL = 'FAIL';
export const UNJUDGED = 'UNJUDGED';

/** The tick limits of the task doc's criteria. */
export const LIMITS = {
    yard: 1800, // AC-3
    economy: 5400, // AC-4, AC-6
    // AC-5. Retail's own second ore miner comes at 6060, 6080 and 6510 (Brutal, seed
    // 12345; kflow/sources/retail-oracle-river-ram-2026-12-28.md).
    collectors: 7200,
    swFire: 1500, // AC-8
    minCombatTypes: 3, // AC-7
    match: 43200, // the full match budget (12 min at speed 6): AC-7, AC-9, AC-10, AC-11
    // AC-18: ticks from the first battle lab to a main superweapon. Measured over
    // 9 bots at speed 6 on 2026-12-06: lab -> first main superweapon +3480..+12030.
    // The Yuri bots' Psychic Dominator waits on the bank (credits 0-1233 while
    // units drain it) and landed at +12000 and +12030, so 12000 had no margin.
    mainSw: 15000,
    // AC-18: two build cycles. Retail's base without a site builds and drops a NAIRON
    // every 1560 frames or so, F16440 to the end (scene ai-riverram).
    swNoSiteGap: 3200,
    mainSwBank: 2500, // AC-18: credits the bot held at some sample inside that window
};

/** SuperWeaponType ids the bot fires only on a condition: IronCurtain 1,
 * ChronoSphere 3, ChronoWarp 4, ForceShield 10 (src/game/type/SuperWeaponType.ts). */
export const CONDITIONAL_SW = new Set([1, 3, 4, 10]);

/** AC-18: the main superweapons of the three sides, and the battle labs that unlock them. */
export const MAIN_SW = ['NAMISL', 'NAIRON', 'GAWEAT', 'GACSPH', 'YAPPET', 'YAGNTC'];
export const LABS = ['GATECH', 'NATECH', 'YATECH'];

const by = (tick, limit) => tick !== null && tick !== undefined && tick <= limit;

/**
 * One tick-deadline clause: PASS if `tick` came by `limit`; FAIL once the run
 * saw the limit pass without it; FAIL when the bot was defeated (`defeatedTick`)
 * without the event, whatever the enemy's speed (session decision, task doc,
 * AC-16); UNJUDGED while the run ended earlier.
 */
const deadline = (tick, limit, lastTick, what, defeatedTick = null) => {
    if (by(tick, limit)) return { verdict: PASS, detail: `${what} at tick ${tick} (limit ${limit})` };
    if (defeatedTick !== null && defeatedTick !== undefined && (tick === null || tick === undefined)) {
        return { verdict: FAIL, detail: `no ${what.replace(/^an? /, '')} before the bot's defeat at tick ${defeatedTick} (limit ${limit})` };
    }
    if (lastTick >= limit || (tick !== null && tick !== undefined)) {
        return { verdict: FAIL, detail: tick === null || tick === undefined ? `no ${what.replace(/^an? /, '')} by tick ${limit} (run reached ${lastTick})` : `${what} only at tick ${tick} (limit ${limit})` };
    }
    return { verdict: UNJUDGED, detail: `the run ended at tick ${lastTick}, before the limit ${limit}` };
};

/**
 * AC-8 per ready instance: activated within `swFire` ticks of becoming ready.
 * An instance whose window runs past the run (or past the bot's defeat, or past
 * the loss of the weapon) without an activation is UNJUDGED, not FAIL.
 *
 * A conditional superweapon (`CONDITIONAL_SW`) is always UNJUDGED, fired or
 * not: the bot fires it only on a condition (superweapons.ts:171-250), so the
 * session decided to report its wait, not to judge it (task doc, AC-8).
 */
export function judgeSuperweapons(bot, horizon) {
    const rows = bot.swReady.map((r) => {
        const fired = r.activatedTick !== null && r.activatedTick !== undefined;
        const wait = fired ? r.activatedTick - r.tick : null;
        const until = Math.min(horizon, r.lostTick ?? Infinity);
        const conditional = CONDITIONAL_SW.has(r.type);
        let verdict;
        if (conditional) verdict = UNJUDGED;
        else if (fired && wait <= LIMITS.swFire) verdict = PASS;
        else if (fired) verdict = FAIL;
        else if (r.tick + LIMITS.swFire <= until) verdict = FAIL;
        else verdict = UNJUDGED;
        return { name: r.name, type: r.type, ready: r.tick, activated: fired ? r.activatedTick : null, wait, lost: r.lostTick ?? null, conditional, verdict };
    });
    const built = Object.entries(bot.swBuilt).map(([name, tick]) => `${name}@${tick}`).join(', ') || 'none';
    if (!rows.length) return { verdict: UNJUDGED, detail: `no superweapon became ready (built: ${built})`, rows };
    const cond = rows.filter((r) => r.conditional);
    const reported = cond.length
        ? `; conditional, reported: ${cond.map((r) => `${r.name} ready@${r.ready} ${r.activated !== null ? `fired +${r.wait}` : 'not fired'}`).join(', ')}`
        : '';
    if (rows.some((r) => r.verdict === FAIL)) {
        return { verdict: FAIL, detail: `ready but not fired within ${LIMITS.swFire} ticks: ${rows.filter((r) => r.verdict === FAIL).map((r) => `${r.name} ready@${r.ready} fired@${r.activated ?? '-'}`).join(', ')}${reported}`, rows };
    }
    if (rows.some((r) => r.verdict === PASS)) {
        return { verdict: PASS, detail: `${rows.filter((r) => r.verdict === PASS).map((r) => `${r.name} ready@${r.ready} fired +${r.wait}`).join(', ')}${reported}`, rows };
    }
    const open = rows.filter((r) => !r.conditional);
    const pending = open.length ? `ready, window not closed: ${open.map((r) => `${r.name} ready@${r.ready}`).join(', ')}` : 'only conditional superweapons became ready';
    return { verdict: UNJUDGED, detail: `${pending}${reported}`, rows };
}

/**
 * The stands of one superweapon building name: `[{ name, from, to, lost }]`,
 * from its first sighting (`bot.swBuilt`) through each loss and rebuild
 * (`bot.swLost`); `to` is the loss tick, or `horizon` while it still stands.
 */
const standsOf = (bot, name, horizon) => {
    const first = bot.swBuilt?.[name];
    if (first === undefined || first === null || first > horizon) return [];
    const stands = [];
    let from = first;
    for (const loss of bot.swLost?.[name] ?? []) {
        if (loss.tick > horizon) break;
        stands.push({ name, from, to: loss.tick, lost: true });
        if (loss.rebuiltTick === null || loss.rebuiltTick === undefined || loss.rebuiltTick > horizon) return stands;
        from = loss.rebuiltTick;
    }
    stands.push({ name, from, to: horizon, lost: false });
    return stands;
};

/**
 * AC-18 (task bot-superweapon-tech, AC-6): a main superweapon (`MAIN_SW`) within
 * `LIMITS.mainSw` ticks of a battle lab (`LABS`) that stood that long. The ticks
 * come from `bot.swBuilt` and `bot.swLost`: a lab carries
 * SuperWeapon=ForceShieldSpecial, so the tap records it there. A lab stand runs
 * from a lab's first sighting (built or captured alike) or its rebuild to the
 * loss of the last lab the bot held; two labs standing at once make one stand.
 * `horizon` is the bot's end of observation (its defeat or the run's last tick).
 *
 * The judged window starts with the first stand that lasted `LIMITS.mainSw`
 * ticks (a stand still up at the horizon counts once it is that old).
 * PASS: a main superweapon first seen within `LIMITS.mainSw` ticks of the start
 * of the judged stand or of any earlier one, or before the first lab (kept
 * generous: a captured superweapon owns the clause as well). FAIL: the judged
 * window lies inside the observation, a `bot.timeline` sample inside it showed
 * at least `LIMITS.mainSwBank` credits, and no main superweapon came. UNJUDGED
 * with the reason otherwise: no lab, no stand of `LIMITS.mainSw` ticks (each
 * lost too early, or the last one younger at the end), or a bank under
 * `LIMITS.mainSwBank` for the whole window (a broke bot spends on survival, not
 * on a superweapon), or main superweapons built and given back more than once,
 * because the base had no site for them (`bot.swNoSite`), the last time within
 * `LIMITS.swNoSiteGap` ticks of the end of the window. One refusal alone excuses
 * nothing. Retail's computer stops the same way on River Ram.
 */
export function judgeMainSuperweapon(bot, horizon) {
    const built = Object.entries(bot.swBuilt ?? {});
    const mains = built.filter(([name]) => MAIN_SW.includes(name)).sort((a, b) => a[1] - b[1]);
    const list = (rows) => rows.map(([name, tick]) => `${name}@${tick}`).join(', ');
    const stands = [];
    for (const s of LABS.flatMap((name) => standsOf(bot, name, horizon)).sort((a, b) => a.from - b.from)) {
        const prev = stands[stands.length - 1];
        if (prev && s.from <= prev.to) {
            if (s.to >= prev.to) Object.assign(prev, { to: s.to, lost: s.lost });
        } else {
            stands.push({ ...s });
        }
    }
    if (!stands.length) {
        return { verdict: UNJUDGED, detail: `no battle lab by tick ${horizon} (superweapon buildings: ${list(built) || 'none'})` };
    }
    const label = (s) => `${s.name}@${s.from}`;
    const judgedAt = stands.findIndex((s) => s.to - s.from >= LIMITS.mainSw);
    const counted = judgedAt < 0 ? stands : stands.slice(0, judgedAt + 1);
    const early = mains.filter(([, tick]) => tick < stands[0].from);
    if (early.length) {
        return { verdict: PASS, detail: `${list(early)} before the first lab ${label(stands[0])}` };
    }
    for (const s of counted) {
        const inWindow = mains.filter(([, tick]) => tick >= s.from && tick <= s.from + LIMITS.mainSw);
        if (inWindow.length) {
            return { verdict: PASS, detail: `${inWindow.map(([name, tick]) => `${name}@${tick} (+${tick - s.from} after ${label(s)})`).join(', ')} (limit +${LIMITS.mainSw})` };
        }
    }
    const later = mains.length ? `; later: ${list(mains)}` : '';
    const short = (s) => (s.lost
        ? `${label(s)} stood only ${s.to - s.from} ticks before its loss at ${s.to}`
        : `${label(s)} is younger than ${LIMITS.mainSw} ticks at the end of observation (tick ${horizon})`);
    if (judgedAt < 0) {
        return { verdict: UNJUDGED, detail: `${stands.map(short).join('; ')}; no main superweapon yet${later}` };
    }
    const judged = stands[judgedAt];
    const windowEnd = judged.from + LIMITS.mainSw;
    const lab = label(judged);
    const earlier = judgedAt > 0 ? `; earlier: ${stands.slice(0, judgedAt).map(short).join('; ')}` : '';
    const samples = (bot.timeline ?? []).filter((row) => row.tick >= judged.from && row.tick <= windowEnd);
    const richest = samples.reduce((best, row) => (best === null || row.credits > best.credits ? row : best), null);
    const bank = richest ? `${richest.credits} credits at tick ${richest.tick}` : 'no timeline sample';
    const noSite = Object.entries(bot.swNoSite ?? {})
        .flatMap(([name, ticks]) => (MAIN_SW.includes(name) ? ticks.map((tick) => [name, tick]) : []))
        .filter(([, tick]) => tick >= judged.from && tick <= windowEnd);
    // One refusal can be the bot's own units on the cells: the base has no room only if
    // the refusals repeat and the last one is near the end of the window.
    if (noSite.length > 1 && Math.max(...noSite.map(([, tick]) => tick)) >= windowEnd - LIMITS.swNoSiteGap) {
        return { verdict: UNJUDGED, detail: `${list(noSite)} built after ${lab}, but the base had no site for it${earlier}${later}` };
    }
    if (richest && richest.credits >= LIMITS.mainSwBank) {
        return { verdict: FAIL, detail: `no main superweapon within ${LIMITS.mainSw} ticks of ${lab} (window to ${windowEnd}), though the bank held ${bank}${earlier}${later}` };
    }
    return { verdict: UNJUDGED, detail: `the bank stayed under ${LIMITS.mainSwBank} in the window ${judged.from}..${windowEnd} after ${lab} (most: ${bank})${earlier}${later}` };
}

/**
 * Whether the whole-match clauses AC-7, AC-9 and AC-10 can FAIL for this bot:
 * the run reached the full match budget (`LIMITS.match`, not a shortened
 * `E2E_BOT_BUDGET_TICKS`), or this bot itself was defeated. A winner of a short
 * match, or a bot still standing when a short run stops, is not failed.
 */
export const lateFor = (bot, lastTick, budget = LIMITS.match) =>
    lastTick >= budget || (bot.defeatedTick !== null && bot.defeatedTick !== undefined);

/**
 * Per-bot verdicts, AC-3..AC-10 and AC-18. `run`: `{ lastTick, budget, enemyYard,
 * enemyBuilt }`. AC-7, AC-9 and AC-10 PASS whenever their condition was met;
 * FAIL only when `lateFor` holds; UNJUDGED otherwise. `enemyYard` /
 * `enemyBuilt` say whether a hostile bot ever stood a construction yard / any
 * building: without one AC-9 / AC-10 have nothing to reach or hit and stay
 * UNJUDGED (a silenced enemy).
 */
export function judgeBot(bot, { lastTick, budget = LIMITS.match, enemyYard = true, enemyBuilt = true }) {
    const horizon = Math.min(lastTick, bot.defeatedTick ?? Infinity);
    const late = lateFor(bot, lastTick, budget);
    const open = (what) => (late ? { verdict: FAIL, detail: what }
        : { verdict: UNJUDGED, detail: `the run stopped at tick ${lastTick} before the budget ${budget}, the bot still standing; ${what}` });
    const out = {};
    out['AC-3'] = deadline(bot.cyTick, LIMITS.yard, lastTick, 'a construction yard', bot.defeatedTick);
    out['AC-4'] = deadline(bot.firstRefineryTick, LIMITS.economy, lastTick, 'a refinery', bot.defeatedTick);
    out['AC-5'] = deadline(bot.twoCollectorsTick, LIMITS.collectors, lastTick, 'two ore collectors', bot.defeatedTick);
    out['AC-6'] = deadline(bot.income.firstTick, LIMITS.economy, lastTick, 'ore income', bot.defeatedTick);
    out['AC-6'].detail += `; income ${bot.income.base} base / ${bot.income.credited} credited in ${bot.income.unloads} unloads`;
    const combat = Object.entries(bot.produced).filter(([, p]) => p.combat);
    const exclusive = combat.filter(([, p]) => p.exclusive).map(([name]) => name);
    const ac7 = `${combat.length} combat types [${combat.map(([n, p]) => `${n}x${p.count}`).join(' ')}], side-exclusive [${exclusive.join(' ')}] of ${bot.buildable.exclusive} buildable`;
    if (combat.length >= LIMITS.minCombatTypes && exclusive.length > 0) out['AC-7'] = { verdict: PASS, detail: ac7 };
    else out['AC-7'] = open(ac7);
    out['AC-8'] = judgeSuperweapons(bot, horizon);
    out['AC-18'] = judgeMainSuperweapon(bot, horizon);
    if (bot.intrusion) out['AC-9'] = { verdict: PASS, detail: `${bot.intrusion.unit} ${bot.intrusion.dist} cells from ${bot.intrusion.yardOf}'s yard at tick ${bot.intrusion.tick}` };
    else if (!enemyYard) out['AC-9'] = { verdict: UNJUDGED, detail: `no enemy construction yard ever stood (tick ${horizon})` };
    else out['AC-9'] = open(`no combat unit within the radius of an enemy yard by tick ${horizon}`);
    const hits = bot.structureHits;
    const loose = hits.loose ? `; looser rule (any object of the house aimed at): ${hits.loose.hits} hits, ${hits.loose.hp} HP` : '';
    if (hits.hits > 0) out['AC-10'] = { verdict: PASS, detail: `${hits.hits} aimed hits, ${hits.hp} HP on enemy structures (strict: the attacker's own target at impact or at its last shot), first at tick ${hits.firstTick}${loose}` };
    else if (!enemyBuilt) out['AC-10'] = { verdict: UNJUDGED, detail: `no enemy structure ever stood (tick ${horizon})${loose}` };
    else out['AC-10'] = open(`no aimed hit on an enemy structure by tick ${horizon}${loose}`);
    return out;
}

/** AC-11: one bot defeated and `onEnd` fired within the budget. */
export function judgeEnd(state, budget, judgeLate) {
    if (!state?.defeats) return { verdict: UNJUDGED, detail: 'No bot tap state at match end' };
    const defeats = state.defeats.map((d) => `${d.player}@${d.tick}`).join(', ') || 'none';
    if (state.ended && state.endTick <= budget && state.defeats.length > 0) {
        const lastDefeat = Math.max(...state.defeats.map((d) => d.tick));
        return { verdict: PASS, detail: `defeated ${defeats}; onEnd at tick ${state.endTick} (${state.endTick - lastDefeat} ticks after the last defeat)` };
    }
    if (state.ended) return { verdict: FAIL, detail: `onEnd at tick ${state.endTick} (budget ${budget}), defeats ${defeats}, stalemate ${state.stalemate}` };
    return { verdict: judgeLate ? FAIL : UNJUDGED, detail: `no end within budget: tick ${state.lastTick} of ${budget}, defeats ${defeats}` };
}

/** AC-13: no aimed damage between allied bots. UNJUDGED when no two bots are allied. */
export function judgeAllies(state, hasAlliance) {
    if (!state?.bots) return { verdict: UNJUDGED, detail: 'No bot tap state at match end' };
    const bots = Object.entries(state.bots);
    const aimed = bots.reduce((n, [, b]) => n + b.allyAimed.count, 0);
    const aimedHp = bots.reduce((n, [, b]) => n + b.allyAimed.hp, 0);
    const splash = bots.reduce((n, [, b]) => n + b.allySplash.count, 0);
    const splashHp = bots.reduce((n, [, b]) => n + b.allySplash.hp, 0);
    const detail = `aimed ${aimed} hits / ${aimedHp} HP, splash ${splash} hits / ${splashHp} HP between allies`;
    if (!hasAlliance) return { verdict: UNJUDGED, detail: `no allied pair in this run; ${detail}` };
    return { verdict: aimed === 0 ? PASS : FAIL, detail };
}
