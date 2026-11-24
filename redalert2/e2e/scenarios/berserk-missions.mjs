// The mission a berserk unit gets when its berserk ends -- task
// yr-berserk-retail-gaps, SPEC-BSRK-9/10. Atomic: one corridor, one fixed
// view, one berserk episode for two units.
//
// Retail TechnoClass::Update 0x6F9E50:62-73: when BerzerkDurationLeft runs
// out, `Berzerk = 0; SetTarget(0); QueueMission(Owner->IsHumanPlayer ? Guard
// : Hunt)`. An AI unit therefore goes hunting -- the map-wide GreatestThreat
// 0x6F8DF0 scan, now with the alliance filter back on -- while a human
// player's unit stays where it is, on Guard. On the rising edge
// (ReceiveDamage 0x701900, loc_701DA0) both got Mission::Hunt.
//
// The row, left to right (offsets in tiles from the corridor start):
//   +0  E  AI-house MCV, frozen      -- the AI unit's own-house victim while berserk
//   +2  A  AI-house Grizzly          -- made berserk (AC-12)
//   +12 T  human MCV, frozen         -- A's nearest enemy, 10 tiles away (> 8)
//   +18 D  human MCV, frozen         -- the human unit's own-house victim while berserk
//   +20 H  human Grizzly             -- made berserk (AC-13)
// While berserk each of A and H hunts its nearest techno, which is its own
// house's frozen neighbour 2 tiles away, inside the Grizzly's range 5: neither
// moves. When the berserk ends, A (not human) hunts again: its own house is
// off limits now, so it drives at T. H (human) is left idle on its cell.
// Frozen units neither move nor shoot (the probe's `freeze`). The threat
// score is what picks the victim, so the extras are chosen to win it by
// distance: E, T and D are MCVs like the human player's own start MCV, which
// outbids a Grizzly next door ([AMCV] SpecialThreatValue=1 at
// TargetSpecialThreatCoefficientDefault=200; the hunt scan's distance term is
// -10 a lepton past the weapon's range, retail 0x70CD10) -- a staging
// with Grizzlies sent the berserk H 15 tiles off camera to that MCV. E takes
// no orders either, so the AI house's bot cannot deploy it.
//
// Red: E2E_BERSERK_BREAK=expiry puts the old expiry back (cancel the berserk
// attack, queue nothing), and AC-12 fails while AC-13 still holds.
import { installProbe, stageCorridor } from '../lib/targeting.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description =
    'Berserk expiry: an AI unit hunts its nearest enemy (10 tiles off) once its berserk ends, '
    + 'a human player\'s unit stays on its cell';

const UNIT = 'MTNK';
const MCV = 'AMCV';
const CORRIDOR = 20;
const BERSERK_TICKS = Number(process.env.E2E_BERSERK_TICKS ?? 180);
const WINDOW_TICKS = Number(process.env.E2E_BERSERK_WINDOW_TICKS ?? 360);
const BREAK = process.env.E2E_BERSERK_BREAK ?? '';

/** Stage the row and the berserk, wait for expiry, then sample A and H. */
const episode = (page, corridor, mode) => page.evaluate(async ([rx, ry, name, berserkTicks, windowTicks, how, MCV]) => {
    const api = window.__aq;
    const game = api.game;
    const E = api.spawn(MCV, api.enemy, rx + 0, ry);
    const A = api.spawn(name, api.enemy, rx + 2, ry);
    const T = api.spawn(MCV, api.me, rx + 12, ry);
    const D = api.spawn(MCV, api.me, rx + 18, ry);
    const H = api.spawn(name, api.me, rx + 20, ry);
    for (const frozen of [E, T, D]) api.freeze(frozen);
    E.unitOrderTrait.addOrder = () => undefined;
    api.cast({ E, A, T, D, H });
    if (how === 'expiry') {
        const proto = Object.getPrototypeOf(A.berserkTrait);
        proto.restoreControl = function () {
            this.remainingTicks = 0;
            const hunt = this.huntTask;
            this.huntTask = undefined;
            if (hunt && !hunt.isCancelling()) hunt.cancel();
        };
    } else if (how) {
        throw new Error(`unknown E2E_BERSERK_BREAK=${how}`);
    }
    await api.waitTicks(30);
    const tasks = (unit) => unit.unitOrderTrait.getTasks().filter((task) => !task.isCancelling()).map((task) => task.constructor.name);
    const cell = (unit) => ({ rx: unit.tile.rx - rx, ry: unit.tile.ry - ry });

    const spawnedAt = { A: cell(A), H: cell(H), T: cell(T) };
    const t0 = api.tick();
    A.berserkTrait.refresh(berserkTicks, game);
    H.berserkTrait.refresh(berserkTicks, game);
    const atStart = { A: tasks(A), H: tasks(H) };
    window.__bsrkPhase = 'berserk';
    const victimOf = (unit) => {
        const obj = unit.attackTrait.currentTarget?.obj;
        return obj ? `${obj.name}/${obj.owner.name}@${obj.tile.rx - rx},${obj.tile.ry - ry}` : null;
    };
    const berserkVictims = { A: new Set(), H: new Set() };
    // Installed before the expiry poll, so no order slips in between the
    // expiry frame and the poll noticing it. `orders` counts the whole run; an
    // order is "after expiry" when A's berserk is already over as it arrives.
    const orders = api.countOrders(A);
    const afterExpiry = { count: 0, types: [] };
    const countedAddOrder = A.unitOrderTrait.addOrder;
    A.unitOrderTrait.addOrder = (order, queued) => {
        if (!A.berserkTrait.isActive()) {
            afterExpiry.count++;
            afterExpiry.types.push(order.orderType);
        }
        return countedAddOrder(order, queued);
    };
    while (A.berserkTrait.isActive() || H.berserkTrait.isActive()) {
        await api.sleep(20);
        const a = victimOf(A);
        const h = victimOf(H);
        if (a) berserkVictims.A.add(a);
        if (h) berserkVictims.H.add(h);
    }
    const tExpiry = api.tick();
    window.__bsrkPhase = 'expired';
    // The nearest techno A's hunt may take (a combatant house hostile to A,
    // admitted by the passive-acquire filter), measured when the berserk ends.
    const hostiles = game.getAllPlayers().flatMap((player) => player.getOwnedObjects())
        .filter((obj) => obj.isTechno() && obj.isSpawned && obj !== A && !game.areFriendly(A, obj)
            && obj.owner.isCombatant() && A.attackTrait.canPassiveAcquire(obj, game));
    // api.dist is the tile Chebyshev distance, so the player's start MCV can tie
    // with T (measured: both at 10 when the MCV sits one row off the corridor);
    // the straight-line distance breaks the tie, as the hunt's distance3 does.
    const straight = (p) => Math.hypot(A.tile.rx - p.tile.rx, A.tile.ry - p.tile.ry);
    hostiles.sort((p, q) => api.dist(A, p) - api.dist(A, q) || straight(p) - straight(q));
    const nearest = hostiles[0];
    const nearestDist = nearest ? api.dist(A, nearest) : null;
    const aStart = cell(A);
    const hStart = cell(H);
    const dist0 = api.dist(A, T);
    let minDist = dist0;
    let aFirstMoveTick = null;
    let hMovedTick = null;
    let hMaxShift = 0;
    let aTasksAfter = null;
    let aHuntTarget = null;
    let aHuntObj = null;
    while (api.tick() - tExpiry < windowTicks) {
        await api.sleep(50);
        const dt = api.tick() - tExpiry;
        if (aTasksAfter === null && dt >= 2) aTasksAfter = tasks(A);
        if (aHuntTarget === null && dt >= 2) {
            aHuntTarget = victimOf(A);
            aHuntObj = A.attackTrait.currentTarget?.obj ?? null;
        }
        if (A.isSpawned) {
            minDist = Math.min(minDist, api.dist(A, T));
            const c = cell(A);
            if (aFirstMoveTick === null && (c.rx !== aStart.rx || c.ry !== aStart.ry)) aFirstMoveTick = dt;
        }
        const h = cell(H);
        const shift = Math.max(Math.abs(h.rx - hStart.rx), Math.abs(h.ry - hStart.ry));
        if (shift > 0 && hMovedTick === null) hMovedTick = dt;
        hMaxShift = Math.max(hMaxShift, shift);
    }
    const out = {
        berserkTicks: tExpiry - t0, atStart, spawnedAt, aHuntTarget, aHuntIsT: aHuntObj === T,
        berserkVictimsA: [...berserkVictims.A].join(' '), berserkVictimsH: [...berserkVictims.H].join(' '),
        nearestIsT: nearest === T, nearestName: nearest?.name ?? null, nearestOwner: nearest?.owner?.name ?? null,
        nearestDist,
        dist0, minDist, aFirstMoveTick, aStart, aEnd: cell(A), aTasksAfter,
        aOrders: afterExpiry.count, aOrderTypes: afterExpiry.types.join(','),
        aOrdersWholeRun: orders.count,
        hStart, hEnd: cell(H), hMovedTick, hMaxShift, hTasks: tasks(H), hGuardMode: H.guardMode,
        aIsAi: !!A.owner.isAi, hIsHuman: !H.owner.isAi && !H.owner.isNeutral,
    };
    for (const unit of [E, A, T, D, H]) api.kill(unit);
    return out;
}, [corridor.rx, corridor.ry, UNIT, BERSERK_TICKS, WINDOW_TICKS, mode, MCV]);

let ticksPerSecond = 60;
const seconds = (ticks) => (ticks === null ? null : +(ticks / ticksPerSecond).toFixed(2));

export async function run({ page, expect, table, section, log }) {
    const corridor = await installProbe(page, CORRIDOR);
    const { speed, rate } = await page.evaluate(() => ({
        speed: window.__ra2debug.game.gameOpts.gameSpeed,
        rate: window.__ra2debug.game.speed.value * 15,
    }));
    ticksPerSecond = rate;
    log(`  game speed ${speed}, sim rate ${ticksPerSecond} ticks/s`);
    log(`  free corridor at ${corridor.rx},${corridor.ry} (+0..+${CORRIDOR}); AI house ${corridor.enemy}`);
    if (BREAK) log(`  BREAK=${BREAK}: this run is expected to go red`);

    const staged = await stageCorridor(page, corridor, CORRIDOR, { revealCast, frameCast });
    log(`  framed: zoom ${staged.frame.zoom.got}, box ${JSON.stringify(staged.frame.box)}, `
        + `visible ${staged.frame.visible}, shrouded ${staged.reveal.shrouded.length}`);
    expect(staged.reveal.clear, 'the whole corridor is out of the shroud', { shrouded: staged.reveal.shrouded });
    expect(staged.frame.visible, 'the whole corridor is in the viewport', staged.frame);
    expect(speed === 6, 'the match runs at game speed 6', { speed });
    await markAction(page, {
        caption: 'berserk-missions: the mission after a berserk ends (SPEC-BSRK-9)\n'
            + 'AI Grizzly (left) and human Grizzly (right) go berserk; speed 6',
    });

    // The caption follows the phase the page reports.
    const run = episode(page, corridor, BREAK);
    let shown = '';
    const captions = {
        berserk: `Berserk for ${BERSERK_TICKS} ticks: both hunt their own neighbour (AC-1)\nleft: AI unit, right: human unit`,
        expired: 'Berserk over. AC-12: the AI unit hunts its nearest enemy, 10 tiles off\nAC-13: the human unit stays on its cell',
    };
    let done = false;
    // The rejection itself is re-raised by `await run` below, which fails the
    // scenario; this branch only ends the caption loop without leaving an
    // unhandled rejection behind.
    run.finally(() => { done = true; }).catch(() => undefined);
    while (!done) {
        const phase = await page.evaluate(() => window.__bsrkPhase ?? '').catch((err) => {
            // A failed poll costs one caption update; a dead page fails `run` too.
            log(`  caption poll failed: ${err?.message ?? err}`);
            return '';
        });
        if (phase && phase !== shown && captions[phase]) {
            shown = phase;
            await caption(page, captions[phase]);
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const row = await run;
    await caption(page, 'berserk-missions: done');

    section('episode');
    table('  berserk', [{
        berserkTicks: row.berserkTicks, berserkS: seconds(row.berserkTicks),
        tasksA: row.atStart.A.join('>'), tasksH: row.atStart.H.join('>'),
    }], ['berserkTicks', 'berserkS', 'tasksA', 'tasksH']);
    table('  after expiry', [
        {
            unit: 'A (AI)', start: JSON.stringify(row.aStart), end: JSON.stringify(row.aEnd),
            firstMoveTick: row.aFirstMoveTick, firstMoveS: seconds(row.aFirstMoveTick),
            distToT: `${row.dist0} -> ${row.minDist}`, tasks: (row.aTasksAfter ?? []).join('>'), orders: row.aOrders,
        },
        {
            unit: 'H (human)', start: JSON.stringify(row.hStart), end: JSON.stringify(row.hEnd),
            firstMoveTick: row.hMovedTick, firstMoveS: seconds(row.hMovedTick),
            distToT: '', tasks: row.hTasks.join('>'), orders: '',
        },
    ], ['unit', 'start', 'end', 'firstMoveTick', 'firstMoveS', 'distToT', 'tasks', 'orders']);
    log(`  spawned at ${JSON.stringify(row.spawnedAt)}; berserk victims A: ${row.berserkVictimsA || '-'}, H: ${row.berserkVictimsH || '-'}`);
    log(`  A's hunt target after expiry: ${row.aHuntTarget ?? '-'}; orders to A over the whole run: ${row.aOrdersWholeRun}`);
    log(`  window ${WINDOW_TICKS} ticks (${seconds(WINDOW_TICKS)} s) after expiry; `
        + `nearest hostile of A at expiry: ${row.nearestName} of ${row.nearestOwner} at ${row.nearestDist} tiles`);

    section('expectations');
    expect(row.aIsAi && row.hIsHuman, 'A belongs to an AI house and H to the human player', { aIsAi: row.aIsAi, hIsHuman: row.hIsHuman });
    const inFrame = (c) => c.rx >= 0 && c.rx <= CORRIDOR && Math.abs(c.ry) <= 2;
    expect([row.aStart, row.aEnd, row.hStart, row.hEnd].every(inFrame), 'A and H stay inside the framed corridor',
        { aStart: row.aStart, aEnd: row.aEnd, hStart: row.hStart, hEnd: row.hEnd });
    expect(row.atStart.A.join() === 'HuntTask' && row.atStart.H.join() === 'HuntTask',
        'AC-1: on the rising edge both units hold exactly one task, a HuntTask', row.atStart);
    expect(row.nearestIsT && row.nearestDist > 8,
        'AC-12 setup: A\'s nearest enemy at expiry is T, more than 8 tiles away',
        { nearest: row.nearestName, owner: row.nearestOwner, dist: row.nearestDist });
    expect(row.aOrders === 0, 'AC-12: no order reached A after expiry (the motion is its own hunt)',
        { orders: row.aOrders, types: row.aOrderTypes });
    expect(row.aHuntIsT, "AC-12: after expiry the AI unit's hunt takes T", { target: row.aHuntTarget, tasks: row.aTasksAfter });
    expect(row.minDist < row.dist0, 'AC-12: after expiry the AI unit closes on its nearest enemy',
        { dist0: row.dist0, minDist: row.minDist, firstMoveTick: row.aFirstMoveTick, tasks: row.aTasksAfter });
    expect(row.hMaxShift === 0, 'AC-13: after expiry the human unit stays on its cell',
        { start: row.hStart, end: row.hEnd, movedTick: row.hMovedTick, maxShift: row.hMaxShift });
    expect(row.hTasks.length === 0 && row.hGuardMode === false, 'AC-13: the human unit has no task and is not on area guard',
        { tasks: row.hTasks, guardMode: row.hGuardMode });
}
