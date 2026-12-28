import { describe, test, expect } from 'bun:test';
import { judgeBot, judgeSuperweapons, judgeEnd, judgeAllies, lateFor, LIMITS, PASS, FAIL, UNJUDGED } from './botVerdicts.mjs';

// Task bot-full-game: the verdict rules of the bot-full-game scenario, judged
// without a browser.

const bot = (over = {}) => ({
    cyTick: 300, firstRefineryTick: 2000, twoCollectorsTick: 2100,
    income: { base: 500, credited: 1000, unloads: 2, firstTick: 3000 },
    produced: {
        E1: { count: 5, combat: true, exclusive: true },
        MTNK: { count: 3, combat: true, exclusive: false },
        FV: { count: 1, combat: true, exclusive: true },
        HARV: { count: 1, combat: false, exclusive: true },
    },
    buildable: { combat: 12, exclusive: 10 },
    swBuilt: {}, swReady: [], intrusion: { tick: 9000, unit: 'MTNK', dist: 12, yardOf: 'b' },
    structureHits: { hits: 4, hp: 300, firstTick: 9100 },
    defeatedTick: null,
    ...over,
});

test('AC-3..AC-10: a bot that does everything in time passes, AC-8 waits for a superweapon', () => {
    const v = judgeBot(bot(), { lastTick: 43200 });
    for (const ac of ['AC-3', 'AC-4', 'AC-5', 'AC-6', 'AC-7', 'AC-9', 'AC-10']) expect([ac, v[ac].verdict]).toEqual([ac, PASS]);
    expect(v['AC-8'].verdict).toBe(UNJUDGED);
});

test('AC-3..AC-6: a silenced bot fails every economy deadline it outlived', () => {
    const silent = bot({ cyTick: null, firstRefineryTick: null, twoCollectorsTick: null,
        income: { base: 0, credited: 0, unloads: 0, firstTick: null } });
    const v = judgeBot(silent, { lastTick: 7200 });
    for (const ac of ['AC-3', 'AC-4', 'AC-5', 'AC-6']) expect([ac, v[ac].verdict]).toEqual([ac, FAIL]);
});

test('AC-3..AC-6: a bot defeated before the limit without the event fails', () => {
    const silent = bot({ cyTick: null, firstRefineryTick: null, twoCollectorsTick: null,
        income: { base: 0, credited: 0, unloads: 0, firstTick: null }, defeatedTick: 4769 });
    const v = judgeBot(silent, { lastTick: 4769 });
    for (const ac of ['AC-3', 'AC-4', 'AC-5', 'AC-6']) expect([ac, v[ac].verdict]).toEqual([ac, FAIL]);
});

test('AC-3..AC-6: a deadline the run never reached is not judged', () => {
    const v = judgeBot(bot({ firstRefineryTick: null }), { lastTick: 3000 });
    expect(v['AC-4'].verdict).toBe(UNJUDGED);
    expect(v['AC-3'].verdict).toBe(PASS);
});

test('AC-4: a refinery that comes after the limit fails', () => {
    expect(judgeBot(bot({ firstRefineryTick: 5401 }), { lastTick: 43200 })['AC-4'].verdict).toBe(FAIL);
});

test('AC-5: retail\'s latest second ore miner (6510) passes, one after 7200 fails', () => {
    expect(judgeBot(bot({ twoCollectorsTick: 6510 }), { lastTick: 43200 })['AC-5'].verdict).toBe(PASS);
    expect(judgeBot(bot({ twoCollectorsTick: 7201 }), { lastTick: 43200 })['AC-5'].verdict).toBe(FAIL);
});

test('AC-7: two combat types, or no side-exclusive one, fail a judged run and stay open in a short one', () => {
    const two = bot({ produced: { E1: { count: 5, combat: true, exclusive: true }, MTNK: { count: 1, combat: true, exclusive: true } } });
    expect(judgeBot(two, { lastTick: 43200 })['AC-7'].verdict).toBe(FAIL);
    expect(judgeBot(two, { lastTick: 3000 })['AC-7'].verdict).toBe(UNJUDGED);
    const shared = bot({ produced: { A: { count: 1, combat: true, exclusive: false }, B: { count: 1, combat: true, exclusive: false }, C: { count: 1, combat: true, exclusive: false } } });
    expect(judgeBot(shared, { lastTick: 43200 })['AC-7'].verdict).toBe(FAIL);
});

test('AC-9 / AC-10: no intrusion and no structure hit fail a judged run', () => {
    const v = judgeBot(bot({ intrusion: null, structureHits: { hits: 0, hp: 0, firstTick: null } }), { lastTick: 43200 });
    expect(v['AC-9'].verdict).toBe(FAIL);
    expect(v['AC-10'].verdict).toBe(FAIL);
});

test('AC-8: fired within 1500 ticks passes, later fails, an open window or a lost weapon is not judged', () => {
    const ready = (tick, activatedTick, lostTick = null) => ({ name: 'NUKE', type: 0, tick, activatedTick, lostTick });
    expect(judgeSuperweapons(bot({ swReady: [ready(10000, 10075)] }), 43200).verdict).toBe(PASS);
    expect(judgeSuperweapons(bot({ swReady: [ready(10000, 11501)] }), 43200).verdict).toBe(FAIL);
    expect(judgeSuperweapons(bot({ swReady: [ready(10000, null)] }), 43200).verdict).toBe(FAIL);
    expect(judgeSuperweapons(bot({ swReady: [ready(42000, null)] }), 43200).verdict).toBe(UNJUDGED);
    expect(judgeSuperweapons(bot({ swReady: [ready(10000, null, 10500)] }), 43200).verdict).toBe(UNJUDGED);
    expect(judgeSuperweapons(bot({ swReady: [ready(10000, 10075), ready(20000, null)] }), 43200).verdict).toBe(FAIL);
    const curtain = (tick, activatedTick) => ({ name: 'IRONCURTAIN', type: 1, tick, activatedTick, lostTick: null });
    expect(judgeSuperweapons(bot({ swReady: [curtain(10000, null)] }), 43200).verdict).toBe(UNJUDGED);
    // Session decision: a conditional superweapon is reported, never judged,
    // even when it fires late; its wait is in the detail.
    const late = judgeSuperweapons(bot({ swReady: [curtain(10000, 30000)] }), 43200);
    expect(late.verdict).toBe(UNJUDGED);
    expect(late.detail).toContain('IRONCURTAIN ready@10000 fired +20000');
    expect(judgeSuperweapons(bot({ swReady: [curtain(10000, 10075)] }), 43200).verdict).toBe(UNJUDGED);
    // A conditional row does not mask the verdict of a plain one beside it.
    expect(judgeSuperweapons(bot({ swReady: [curtain(10000, 30000), ready(20000, 20075)] }), 43200).verdict).toBe(PASS);
});

test('AC-11: an end within budget after a defeat passes; no end fails a judged run', () => {
    const base = { defeats: [{ player: 'b', tick: 30000 }], ended: true, endTick: 30001, lastTick: 30001, stalemate: false };
    expect(judgeEnd(base, 43200, true).verdict).toBe(PASS);
    expect(judgeEnd({ ...base, ended: false, endTick: null, defeats: [], lastTick: 43200 }, 43200, true).verdict).toBe(FAIL);
    expect(judgeEnd({ ...base, ended: false, endTick: null, defeats: [], lastTick: 4000 }, 4000, false).verdict).toBe(UNJUDGED);
});

test('AC-13: any aimed hit between allies fails; splash alone passes; no alliance is not judged', () => {
    const quiet = { count: 0, hp: 0, rows: [] };
    const state = (aimed) => ({ bots: {
        a: { allyAimed: { count: aimed, hp: aimed * 10, rows: [] }, allySplash: { count: 3, hp: 30, rows: [] } },
        b: { allyAimed: quiet, allySplash: quiet },
    } });
    expect(judgeAllies(state(0), true).verdict).toBe(PASS);
    expect(judgeAllies(state(1), true).verdict).toBe(FAIL);
    expect(judgeAllies(state(0), false).verdict).toBe(UNJUDGED);
});

test('AC-9 / AC-10: against an enemy that never stood a yard or a building there is nothing to judge', () => {
    const v = judgeBot(bot({ intrusion: null, structureHits: { hits: 0, hp: 0, firstTick: null } }),
        { lastTick: 5565, enemyYard: false, enemyBuilt: false });
    expect(v['AC-9'].verdict).toBe(UNJUDGED);
    expect(v['AC-10'].verdict).toBe(UNJUDGED);
});

describe('AC-7 / AC-9 / AC-10 in a run shorter than the match budget', () => {
    const idle = { produced: { E1: { count: 2, combat: true, exclusive: true } }, intrusion: null,
        structureHits: { hits: 0, hp: 0, firstTick: null } };

    test('a condition met in a short run passes: the winner of a short match is not failed', () => {
        const v = judgeBot(bot(), { lastTick: 6494 });
        for (const ac of ['AC-7', 'AC-9', 'AC-10']) expect([ac, v[ac].verdict]).toEqual([ac, PASS]);
    });

    test('a condition not met by the full budget fails', () => {
        const v = judgeBot(bot(idle), { lastTick: 43200 });
        for (const ac of ['AC-7', 'AC-9', 'AC-10']) expect([ac, v[ac].verdict]).toEqual([ac, FAIL]);
    });

    test('a condition not met by a bot defeated in a short run fails', () => {
        const v = judgeBot(bot({ ...idle, defeatedTick: 5564 }), { lastTick: 5564 });
        for (const ac of ['AC-7', 'AC-9', 'AC-10']) expect([ac, v[ac].verdict]).toEqual([ac, FAIL]);
    });

    test('a condition not met by a bot still standing when a short run stops is not judged', () => {
        const v = judgeBot(bot(idle), { lastTick: 6000 });
        for (const ac of ['AC-7', 'AC-9', 'AC-10']) expect([ac, v[ac].verdict]).toEqual([ac, UNJUDGED]);
    });

    test('a shortened E2E_BOT_BUDGET_TICKS is not the match budget', () => {
        expect(lateFor(bot(), 5400)).toBe(false);
        expect(lateFor(bot(), 43200)).toBe(true);
        expect(lateFor(bot({ defeatedTick: 100 }), 200)).toBe(true);
    });
});

describe(`AC-18 (task bot-superweapon-tech, AC-6): a main superweapon within LIMITS.mainSw (${LIMITS.mainSw}) ticks of the battle lab`, () => {
    // Every tick below that sits on a window edge is derived from LIMITS.mainSw,
    // so each case keeps its branch when the window changes.
    const W = LIMITS.mainSw;
    // A timeline sample every 600 ticks, as the tap writes it, with a flat bank.
    const timeline = (from, to, credits) => {
        const rows = [];
        for (let tick = from; tick <= to; tick += 600) rows.push({ tick, credits });
        return rows;
    };
    const yuri = (swBuilt, credits = 7555) => bot({ swBuilt, timeline: timeline(0, 43200, credits) });

    test('PASS: YAPPET 4890 ticks after YATECH, through judgeBot', () => {
        const v = judgeBot(yuri({ YATECH: 9540, YAPPET: 14430 }), { lastTick: 43200 })['AC-18'];
        expect(v.verdict).toBe(PASS);
        expect(v.detail).toContain('YAPPET@14430 (+4890 after YATECH@9540)');
    });

    test('PASS: a main superweapon exactly at the window end; the Allied pair is named by its first one', () => {
        expect(judgeBot(yuri({ GATECH: 9060, GAWEAT: 9060 + W }), { lastTick: 43200 })['AC-18'].verdict).toBe(PASS);
        const v = judgeBot(yuri({ GATECH: 9060, GACSPH: 17640, GAWEAT: 14880 }), { lastTick: 43200 })['AC-18'];
        expect(v.detail.indexOf('GAWEAT@14880')).toBeLessThan(v.detail.indexOf('GACSPH@17640'));
    });

    test('FAIL: the window closed inside the run, the bank held 2500 or more in it, no main superweapon', () => {
        // Measure 2: YATECH at 15540, then NACLON only, with 7555..13790 credits.
        const v = judgeBot(yuri({ YATECH: 15540 }), { lastTick: 43323 })['AC-18'];
        expect(v.verdict).toBe(FAIL);
        expect(v.detail).toContain('YATECH@15540');
        expect(v.detail).toContain('7555 credits');
        // A main superweapon after the window does not save the verdict; it is named.
        const late = judgeBot(yuri({ YATECH: 15540, YAGNTC: 15540 + W + 1 }), { lastTick: 43323 })['AC-18'];
        expect(late.verdict).toBe(FAIL);
        expect(late.detail).toContain(`later: YAGNTC@${15540 + W + 1}`);
        // A defeat after the window closes the observation as the run's end does.
        expect(judgeBot({ ...yuri({ NATECH: 10000 }), defeatedTick: 10000 + W + 1000 }, { lastTick: 10000 + W + 1000 })['AC-18'].verdict).toBe(FAIL);
    });

    test('UNJUDGED: the base has no site for the main superweapon to the end of the window; a single or an early refusal is no excuse', () => {
        const judge = (swNoSite) => judgeBot({ ...yuri({ NATECH: 10000 }), swNoSite }, { lastTick: 43200 })['AC-18'];
        const v = judge({ NAIRON: [12000, 10000 + W - 1, 10000 + W + 1] });
        expect(v.verdict).toBe(UNJUDGED);
        expect(v.detail).toContain(`NAIRON@${10000 + W - 1} built after NATECH@10000, but the base had no site`);
        const G = LIMITS.swNoSiteGap;
        expect(judge({ NAIRON: [12000, 10000 + W - G] }).verdict).toBe(UNJUDGED);
        expect(judge({ NAIRON: [12000, 10000 + W - G - 1] }).verdict).toBe(FAIL);
        expect(judge({ NAIRON: [10000 + W - 1] }).verdict).toBe(FAIL);
        expect(judge({ NAIRON: [10000 + W + 1] }).verdict).toBe(FAIL);
        expect(judge({ NAFLAK: [12000, 10000 + W - 1] }).verdict).toBe(FAIL);
    });

    test('UNJUDGED: no battle lab', () => {
        const v = judgeBot(yuri({ AMRADR: 5490 }), { lastTick: 43200 })['AC-18'];
        expect(v.verdict).toBe(UNJUDGED);
        expect(v.detail).toContain('no battle lab');
    });

    test('UNJUDGED: the lab is younger than LIMITS.mainSw ticks at the end of observation (run end or defeat)', () => {
        const run = judgeBot(yuri({ YATECH: 43200 - W + 1 }), { lastTick: 43200 })['AC-18'];
        expect(run.verdict).toBe(UNJUDGED);
        expect(run.detail).toContain(`younger than ${W} ticks`);
        expect(judgeBot({ ...yuri({ YATECH: 10500 }), defeatedTick: 10500 + W - 1 }, { lastTick: 43200 })['AC-18'].verdict).toBe(UNJUDGED);
    });

    test('UNJUDGED: the bank stayed under 2500 at every sample of the window', () => {
        // Measure 4, AI3: YATECH at 10500, credits 0..361 for the rest of the match.
        const v = judgeBot(yuri({ YATECH: 10500 }, 361), { lastTick: Math.max(30066, 10500 + W) })['AC-18'];
        expect(v.verdict).toBe(UNJUDGED);
        expect(v.detail).toContain('under 2500');
        // A rich sample outside the window does not count.
        const outside = bot({ swBuilt: { YATECH: 10500 }, timeline: [...timeline(10500, 10500 + W, 361), { tick: 10500 + W + 600, credits: 9000 }] });
        expect(judgeBot(outside, { lastTick: Math.max(30066, 10500 + W + 600) })['AC-18'].verdict).toBe(UNJUDGED);
    });

    // swLost[name] = [{ tick, rebuiltTick }], as the tap writes it: the loss of
    // every building of that name, and the sample where one stood again.
    const lossy = (swBuilt, swLost, credits = 7555) => bot({ swBuilt, swLost, timeline: timeline(0, 43200, credits) });

    test('UNJUDGED: the lab was lost 1000 ticks after it stood and never rebuilt, whatever the bank', () => {
        const v = judgeBot(lossy({ GATECH: 9000 }, { GATECH: [{ tick: 10000, rebuiltTick: null }] }), { lastTick: 43200 })['AC-18'];
        expect(v.verdict).toBe(UNJUDGED);
        expect(v.detail).toContain('GATECH@9000 stood only 1000 ticks before its loss at 10000');
    });

    test('a rebuilt lab opens a new window: FAIL when it stood LIMITS.mainSw ticks with a rich bank, PASS on a superweapon inside it', () => {
        const swLost = { GATECH: [{ tick: 10000, rebuiltTick: 15000 }] };
        const v = judgeBot(lossy({ GATECH: 9000 }, swLost), { lastTick: 43200 })['AC-18'];
        expect(v.verdict).toBe(FAIL);
        expect(v.detail).toContain(`GATECH@15000 (window to ${15000 + W})`);
        expect(v.detail).toContain('GATECH@9000 stood only 1000 ticks');
        // GAWEAT 10000 ticks after the rebuild: inside the rebuilt lab's window, past the first one's.
        const ok = judgeBot(lossy({ GATECH: 9000, GAWEAT: 25000 }, swLost), { lastTick: 43200 })['AC-18'];
        expect(ok.verdict).toBe(PASS);
        expect(ok.detail).toContain('GAWEAT@25000 (+10000 after GATECH@15000)');
        // The rebuilt lab lost again after LIMITS.mainSw ticks still closes its window.
        const again = judgeBot(lossy({ GATECH: 9000 }, { GATECH: [{ tick: 10000, rebuiltTick: 15000 }, { tick: 15000 + W + 1000, rebuiltTick: null }] }), { lastTick: 43200 })['AC-18'];
        expect(again.verdict).toBe(FAIL);
    });

    test('a lab captured late counts from the tick it was first seen, like a lab built then', () => {
        // Its own NATECH lost early; a captured GATECH (first seen at 20000) stands to the end.
        const swLost = { NATECH: [{ tick: 6000, rebuiltTick: null }] };
        const v = judgeBot(lossy({ NATECH: 5000, GATECH: 20000 }, swLost), { lastTick: 43200 })['AC-18'];
        expect(v.verdict).toBe(FAIL);
        expect(v.detail).toContain(`GATECH@20000 (window to ${20000 + W})`);
        const ok = judgeBot(lossy({ NATECH: 5000, GATECH: 20000, NAIRON: 30000 }, swLost), { lastTick: 43200 })['AC-18'];
        expect(ok.verdict).toBe(PASS);
        expect(ok.detail).toContain('NAIRON@30000 (+10000 after GATECH@20000)');
    });

    test('PASS: a main superweapon held before the first lab (captured) still owns the clause', () => {
        const v = judgeBot(lossy({ GACSPH: 4000, GATECH: 9000 }, {}), { lastTick: 43200 })['AC-18'];
        expect(v.verdict).toBe(PASS);
        expect(v.detail).toContain('GACSPH@4000 before the first lab GATECH@9000');
    });

    test('two labs standing at once count as one stand: the loss of one does not end it', () => {
        const v = judgeBot(lossy({ GATECH: 9000, NATECH: 9600 }, { GATECH: [{ tick: 10000, rebuiltTick: null }] }), { lastTick: 43200 })['AC-18'];
        expect(v.verdict).toBe(FAIL);
        expect(v.detail).toContain(`GATECH@9000 (window to ${9000 + W})`);
    });
});

test('missing tap leaves match verdicts unjudged even after the budget', () => {
    for (const state of [null, undefined, {}]) {
        for (const result of [judgeEnd(state, 5400, true), judgeAllies(state, true)]) {
            expect(result.verdict).toBe(UNJUDGED);
            expect(result.detail).toMatch(/tap/i);
        }
    }
});
