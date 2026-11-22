// A unit that takes a hit turns on whoever fired it -- task
// yr-auto-acquire-range, SPEC-TGT-15/16/16a/27/28/29. Grouped: one corridor,
// one fixed view, two phases.
//
// Retail TechnoClass::ReceiveDamage 0x701900 asks CanRetaliate 0x7087C0 and,
// when it passes, calls Override_Mission(Attack, attacker) (vtable +0x1F4):
// the running mission is suspended, the attack runs as a full one, and the
// order resumes afterwards. Beyond weapon range only a house that
// IsControlledByHuman 0x50B730 gives up, and only past Sight + 0.5 tiles; an AI
// house has no distance limit. CanRetaliate looks at the mission only for a
// human house with [CombatDamage] PlayerReturnFire=no (retail value): such a
// unit answers on Guard / Area_Guard / Patrol and not on a Move.
//
// Phase 1 (AC-3, AC-4, AC-5) -- idle victims, hit once from d tiles.
// Phase 2 (AC-7, AC-8, AC-9) -- the owner's case: a unit of the RUNNING bot,
//   on an order the bot's own ActionsApi gave it (Move, then AttackMove, the
//   order the bot's combat squads use), hit once from outside its Sight. It
//   must turn round, close in and fire, and after the attacker is gone resume
//   the same order. A human-owned unit on the same Move keeps driving.
//
// Every hit is one call of healthTrait.inflictDamage credited to the
// attacker's weapon, and the attacker is frozen (no move, no fire), so the
// measurement is the retaliation alone. Ticks are printed beside seconds; the
// harness runs the match at speed 6 (the scenario logs the tick rate).
//
// Red without the fix: E2E_RETALIATE_BREAK=override drops the suspension
// (busy units answer by held-ground opportunity fire, the pre-fix code path),
// and phase 2's AI rows fail; =reach puts the human Sight cut-off back on the
// AI house, and phase 1's far AI rows fail.
import { installProbe, stageCorridor } from '../lib/targeting.mjs';
import { OrderType, caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description =
    'Retaliation: an AI unit answers a hit from any distance and, on a bot order, turns round, '
    + 'closes in and then resumes the order; a human unit answers only within Sight and not on a Move';

const UNIT = 'MTNK';    // Grizzly: 90mm Range=5, Sight=8
const HUMAN_REACH = 8;  // Sight; 8.5 rounds down to the same whole tile
const CORRIDOR = 21;
const BREAK = process.env.E2E_RETALIATE_BREAK ?? '';
const WINDOW_TICKS = Number(process.env.E2E_RETALIATE_WINDOW_TICKS ?? 720); // 720 ticks: long enough for a 16-tile approach

/** Install the break knob in the page: it patches the trait the victims use. */
const installBreak = (page, corridor, mode) => page.evaluate(([how, rx, ry]) => {
    if (!how) return 'none';
    const api = window.__aq;
    const sample = api.spawn('MTNK', api.enemy, rx, ry);
    const proto = Object.getPrototypeOf(sample.attackTrait);
    api.kill(sample);
    if (how === 'override') {
        proto.canOverrideOrder = () => false;
    } else if (how === 'reach') {
        const original = proto.canReachAttacker;
        proto.canReachAttacker = function (unit, attacker, weapon, world) {
            const isAi = unit.owner.isAi;
            Object.defineProperty(unit.owner, 'isAi', { value: false, configurable: true });
            try {
                return original.call(this, unit, attacker, weapon, world);
            } finally {
                Object.defineProperty(unit.owner, 'isAi', { value: isAi, configurable: true });
            }
        };
    } else {
        throw new Error(`unknown E2E_RETALIATE_BREAK=${how}`);
    }
    return how;
}, [mode, corridor.rx, corridor.ry]);

/** Phase 1: an idle victim of the given house, hit once from `d` tiles. */
const idleRow = (page, corridor, victimIsAi, d, windowTicks) =>
    page.evaluate(async ([rx, ry, name, isAi, distance, limit]) => {
        const api = window.__aq;
        const victim = api.spawn(name, isAi ? api.enemy : api.me, rx, ry);
        const attacker = api.spawn(name, isAi ? api.me : api.enemy, rx + distance, ry);
        api.freeze(attacker);
        api.cast({ victim, attacker });
        await api.waitTicks(30);
        // Any order reaching the victim (the bot's included) would make the
        // answer the bot's, not the unit's own retaliation.
        const orders = api.countOrders(victim);
        const attackerHp = attacker.healthTrait.health;
        const t0 = api.tick();
        api.hit(victim, attacker);
        let answeredTick = null;
        let firedTick = null;
        let nearest = api.dist(victim, attacker);
        let maxRx = victim.tile.rx;
        let minRx = victim.tile.rx;
        while (api.tick() - t0 < limit && firedTick === null) {
            await api.sleep(50);
            if (answeredTick === null && victim.attackTrait.currentTarget?.obj === attacker) answeredTick = api.tick() - t0;
            if (attacker.healthTrait.health < attackerHp) firedTick = api.tick() - t0;
            nearest = Math.min(nearest, api.dist(victim, attacker));
            maxRx = Math.max(maxRx, victim.tile.rx);
            minRx = Math.min(minRx, victim.tile.rx);
        }
        const out = {
            answeredTick, firedTick, closed: distance - nearest, nearest,
            sight: victim.sight, range: victim.primaryWeapon?.range, ownerIsAi: victim.owner.isAi,
            minRx: minRx - rx, maxRx: maxRx - rx,
            ordersSeen: orders.count, orderTypes: orders.types.join(','),
        };
        api.kill(victim);
        api.kill(attacker);
        return out;
    }, [corridor.rx, corridor.ry, UNIT, victimIsAi, d, windowTicks]);

/**
 * Phase 2: a victim at corridor +10 is ordered back to +0 (away from the
 * attacker at +20), and hit once as soon as it is under way. Did it turn
 * round and fire, and did it then finish the order?
 */
const orderedRow = (page, corridor, victimIsAi, orderType, windowTicks) =>
    page.evaluate(async ([rx, ry, name, isAi, order, limit]) => {
        const api = window.__aq;
        const victim = api.spawn(name, isAi ? api.enemy : api.me, rx + 10, ry);
        const attacker = api.spawn(name, isAi ? api.me : api.enemy, rx + 20, ry);
        api.freeze(attacker);
        api.cast({ victim, attacker });
        await api.waitTicks(30);
        const orders = api.countOrders(victim);
        if (isAi) {
            api.botOrder([victim], order, rx, ry);
        } else {
            window.__ra2debug.actionsApi.orderUnits([victim.id], order, rx, ry);
        }
        // Under way: the order has become a running move task.
        const tOrder = api.tick();
        while (!victim.moveTrait.isMoving() && api.tick() - tOrder < 120) await api.sleep(50);
        const underWayAt = victim.tile.rx - rx;
        const tasksAtHit = victim.unitOrderTrait.getTasks().map((task) => task.constructor.name);
        const attackerHp = attacker.healthTrait.health;
        const t0 = api.tick();
        api.hit(victim, attacker);
        let answeredTick = null;
        let firedTick = null;
        let farthest = victim.tile.rx - rx;
        let nearestRx = victim.tile.rx - rx;
        while (api.tick() - t0 < limit && firedTick === null) {
            await api.sleep(50);
            if (answeredTick === null && victim.attackTrait.currentTarget?.obj === attacker) answeredTick = api.tick() - t0;
            if (attacker.healthTrait.health < attackerHp) firedTick = api.tick() - t0;
            farthest = Math.min(farthest, victim.tile.rx - rx);
            nearestRx = Math.max(nearestRx, victim.tile.rx - rx);
        }
        // The attacker is gone; does the suspended order pick up again?
        const ordersBeforeKill = orders.count;
        const tasksAfterFire = victim.unitOrderTrait.getTasks().map((task) => task.constructor.name);
        api.kill(attacker);
        const tKill = api.tick();
        let resumedTick = null;
        while (api.tick() - tKill < limit) {
            await api.sleep(50);
            if (victim.tile.rx - rx <= 2 && !victim.unitOrderTrait.hasTasks()) {
                resumedTick = api.tick() - tKill;
                break;
            }
        }
        const out = {
            ownerIsAi: victim.owner.isAi, underWayAt, tasksAtHit: tasksAtHit.join('>'),
            answeredTick, firedTick, turnedTo: nearestRx, ranTo: farthest,
            tasksAfterFire: tasksAfterFire.join('>'), resumedTick, endRx: victim.tile.rx - rx,
            ordersSeen: ordersBeforeKill, ordersTotal: orders.count, orderTypes: orders.types.join(','),
        };
        api.kill(victim);
        return out;
    }, [corridor.rx, corridor.ry, UNIT, victimIsAi, orderType, windowTicks]);

// Sim ticks per wall second at the running speed (GameSpeed x 15), read once from the page.
let ticksPerSecond = 60;
const seconds = (ticks) => (ticks === null ? null : +(ticks / ticksPerSecond).toFixed(2));

export async function run({ page, expect, table, section, log }) {
    const corridor = await installProbe(page, CORRIDOR);
    ticksPerSecond = await page.evaluate(() => window.__ra2debug.game.speed.value * 15);
    log(`  sim rate ${ticksPerSecond} ticks/s`);
    log(`  free corridor at ${corridor.rx},${corridor.ry} (+0..+${CORRIDOR}); hostile house ${corridor.enemy}`);
    const enemyIsBot = await page.evaluate(() => {
        const api = window.__aq;
        const bot = api.game.botManager?.bots?.get(api.enemy);
        return { isAi: !!api.enemy.isAi, bot: !!bot?.actionsApi, botClass: bot?.constructor?.name ?? null, botName: bot?.name ?? null };
    });
    log(`  hostile house is AI: ${enemyIsBot.isAi}, has a running bot: ${enemyIsBot.bot} (${enemyIsBot.botClass} "${enemyIsBot.botName}")`);
    const broken = await installBreak(page, corridor, BREAK);
    if (broken !== 'none') log(`  BREAK=${broken}: this run is expected to go red`);

    const staged = await stageCorridor(page, corridor, CORRIDOR, { revealCast, frameCast });
    log(`  framed: zoom ${staged.frame.zoom.got}, box ${JSON.stringify(staged.frame.box)}, `
        + `visible ${staged.frame.visible}, shrouded ${staged.reveal.shrouded.length}`);
    expect(staged.reveal.clear, 'the whole corridor is out of the shroud', { shrouded: staged.reveal.shrouded });
    expect(staged.frame.visible, 'the whole corridor is in the viewport', staged.frame);
    expect(enemyIsBot.isAi && enemyIsBot.bot, 'the hostile house is a running built-in bot', enemyIsBot);
    await markAction(page, { caption: 'ai-unit-returns-fire: retaliation reach and order override\nGrizzly range 5, sight 8; speed 6' });

    section('phase 1 -- idle victims, hit once from d tiles (AC-3, AC-4, AC-5)');
    const idle = [];
    for (const d of [4, 9, 16]) {
        await caption(page, `AC-3 AC-5: idle AI Grizzly hit from ${d} tiles\nexpect: answers at any distance`);
        idle.push({ victim: 'ai', d, ...(await idleRow(page, corridor, true, d, WINDOW_TICKS)) });
    }
    for (const d of [4, HUMAN_REACH, HUMAN_REACH + 1, HUMAN_REACH + 4]) {
        const want = d <= HUMAN_REACH ? 'answers (inside Sight 8)' : 'stays put (past Sight + 0.5)';
        await caption(page, `AC-4 AC-5: idle human Grizzly hit from ${d} tiles\nexpect: ${want}`);
        idle.push({ victim: 'human', d, ...(await idleRow(page, corridor, false, d, d <= HUMAN_REACH ? WINDOW_TICKS : 300)) });
    }
    table('  idle hits', idle.map((row) => ({
        ...row, answeredS: seconds(row.answeredTick), firedS: seconds(row.firedTick),
    })), ['victim', 'd', 'answeredTick', 'answeredS', 'firedTick', 'firedS', 'closed', 'range', 'sight', 'ordersSeen']);

    section('phase 2 -- a unit on an order, hit from outside its Sight (AC-7, AC-8, AC-9)');
    const ordered = [];
    await caption(page, 'AC-7 AC-8: bot Grizzly on a bot Move order, hit from 10 tiles\nexpect: turns round, fires, then resumes the move');
    ordered.push({ victim: 'ai', order: 'Move', ...(await orderedRow(page, corridor, true, OrderType.Move, WINDOW_TICKS)) });
    await caption(page, 'AC-7 AC-8: bot Grizzly on a bot AttackMove order, hit from 10 tiles\nexpect: turns round, fires, then resumes');
    ordered.push({ victim: 'ai', order: 'AttackMove', ...(await orderedRow(page, corridor, true, OrderType.AttackMove, WINDOW_TICKS)) });
    await caption(page, 'AC-9: human Grizzly on a Move order, hit from 10 tiles\nexpect: keeps driving (PlayerReturnFire=no)');
    ordered.push({ victim: 'human', order: 'Move', ...(await orderedRow(page, corridor, false, OrderType.Move, 300)) });
    table('  ordered hits', ordered.map((row) => ({
        ...row, answeredS: seconds(row.answeredTick), firedS: seconds(row.firedTick), resumedS: seconds(row.resumedTick),
    })), ['victim', 'order', 'underWayAt', 'tasksAtHit', 'answeredTick', 'answeredS', 'firedTick', 'firedS',
        'turnedTo', 'tasksAfterFire', 'resumedTick', 'resumedS', 'endRx', 'ordersSeen', 'orderTypes']);
    await caption(page, 'ai-unit-returns-fire: done');

    section('expectations');
    for (const row of idle) {
        expect(row.ownerIsAi === (row.victim === 'ai'), `d=${row.d} ${row.victim}: the victim belongs to the intended house`, row);
        expect(row.minRx >= 0 && row.maxRx <= CORRIDOR, `d=${row.d} ${row.victim}: the victim stayed inside the framed corridor`, row);
    }
    for (const row of idle.filter((entry) => entry.victim === 'ai')) {
        expect(row.ordersSeen === 0, `AC-3: idle AI victim hit from d=${row.d} got no order (the answer is the unit's own)`,
            { ordersSeen: row.ordersSeen, orderTypes: row.orderTypes });
        expect(row.firedTick !== null, `AC-3: idle AI victim hit from d=${row.d} answers and fires back`,
            { answeredTick: row.answeredTick, firedTick: row.firedTick, closed: row.closed });
        if (row.d > row.range) {
            expect(row.closed > 0, `AC-3: idle AI victim hit from d=${row.d} closes on the attacker`, { closed: row.closed });
        }
    }
    for (const row of idle.filter((entry) => entry.victim === 'human')) {
        const want = row.d <= HUMAN_REACH;
        expect((row.firedTick !== null) === want,
            want
                ? `AC-4/AC-5: idle human victim hit from d=${row.d} answers (inside Sight ${HUMAN_REACH})`
                : `AC-4: idle human victim hit from d=${row.d} stays put, as retail's Sight cut-off says`,
            { answeredTick: row.answeredTick, firedTick: row.firedTick, closed: row.closed });
    }
    for (const row of ordered.filter((entry) => entry.victim === 'ai')) {
        expect(row.ordersSeen === 1, `${row.order}: only the scenario's bot order reached the victim (the bot issued none of its own)`,
            { ordersSeen: row.ordersSeen, orderTypes: row.orderTypes });
        expect(row.firedTick !== null && row.turnedTo > row.underWayAt,
            `AC-7: bot unit on ${row.order}, hit from outside Sight, turns round and fires back`,
            { underWayAt: row.underWayAt, turnedTo: row.turnedTo, answeredTick: row.answeredTick, firedTick: row.firedTick });
        expect(row.resumedTick !== null && row.endRx <= 2,
            `AC-8: bot unit on ${row.order} resumes the same order once the attacker is gone`,
            { resumedTick: row.resumedTick, endRx: row.endRx, tasksAfterFire: row.tasksAfterFire });
    }
    const human = ordered.find((entry) => entry.victim === 'human');
    expect(human.firedTick === null && human.turnedTo <= human.underWayAt + 1 && human.endRx <= 2,
        'AC-9: a human unit on a Move order, hit from outside its Sight, keeps driving to its destination',
        { underWayAt: human.underWayAt, turnedTo: human.turnedTo, firedTick: human.firedTick, endRx: human.endRx });
}
