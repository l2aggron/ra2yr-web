// A unit that takes a hit turns on whoever fired it -- task
// yr-auto-acquire-range, SPEC-TGT-15/16/16a/27/28/29. Grouped: one corridor,
// one fixed view, four phases.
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
// Phase 3 `fraidycat` (task 5.3zz yr-fraidycat-receive-damage, AC-24, AC-25,
//   SPEC-CRUSH-42) -- a neutral CIV1 (Fraidycat=yes) hit once by a frozen
//   Grizzly 4 tiles east of it. Retail InfantryClass::ReceiveDamage 0x517FA0
//   sends it away from the attacker: the first tile it runs to is not east of
//   where it stood. The panic counter then holds at 300 and drops one a tick;
//   InfantryClass::ProcessIdleDeploy 0x5200B0 sends it off again each time it
//   stands with the counter above 50, so it takes more than one ScatterTask
//   within 250 ticks. This hit goes through Warhead.inflictDamage (the
//   Grizzly's own warhead), the path a landed shot takes; phases 1-2 call
//   healthTrait.inflictDamage, which skips the warhead's scatter block.
//   Red without the fix, only some of the time: the pre-5.3zz engine gives
//   the CIV1 one random ScatterTask, and after it only the idle action's
//   1-in-11 roll can add a second one (not a reliable red since 5.5cd). Since task 5.5cd the idle action
//   (InfantryClass::ProcessIdleAction 0x51CDB0) runs the same neutral CIV1
//   with the same empty-coordinate ScatterTask (counter above 50, or a roll
//   of 8 on Range(0, 10)), so AC-25 counts every ScatterTask together.
//
// Phase 4 `prone` (task 5.5cc yr-prone-from-panic-counter, AC-13, AC-14) --
//   three E1 (Fraidycat=no) in turn at corridor +8, each hit once through the
//   warhead of a frozen Grizzly 4 tiles east of it: an idle AI E1, an idle
//   human E1, and a human E1 that gets a Move order 4 tiles west 10 ticks
//   after it lies down. The hit sets the panic counter to 100; retail
//   InfantryClass::ProcessIdleDeploy 0x5200B0 lays a non-Fraidycat down
//   (sequence 5) WHILE the counter is 50 or more and stands it up (sequence 7)
//   below 50, so the AI E1 lies for 50 ticks. A move order stands a prone
//   human-house infantryman up (asm:502384-502407), so the ordered E1 walks
//   upright with its counter still above 50. Every write of PanicTrait.prone
//   is recorded with its tick.
//   Red without the fix: the pre-5.5cc engine has no PanicTrait.prone, and
//   its 30-tick SuppressionTrait timer lays the E1 down for 30 ticks.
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
const FRAIDYCAT = 'CIV1';
const FRAIDYCAT_AT = 8;            // corridor column of the CIV1; the Grizzly stands 4 tiles east
const FRAIDYCAT_WINDOW_TICKS = 250; // retail's run lasts about 250 frames (300 down to 50)
const FRAIDYCAT_ROWS = 8;          // rows framed above and below the corridor for the run
const PRONE_INFANTRY = 'E1';       // GI: Fraidycat=no, Fearless=no, Crawls=yes (artmd [GISequence] Down=260,2,2)
const PRONE_AT = 8;                // corridor column of the E1; the Grizzly stands 4 tiles east
const PRONE_WINDOW_TICKS = 120;    // 0x5200B0 holds it down from 100 to 50: 50 ticks, plus margin
const PRONE_MOVE_DELAY = 10;       // ticks after it lies down before the Move order
const PRONE_MOVE_TILES = 4;        // the Move order sends the E1 this far west
const PRONE_STANCE = 2;            // StanceType.Prone
const PRONE_ROWS = 2;              // rows framed above and below the corridor: the E1 walks one row only

/** Retail's adjacency table 0x89F688 as (drx, dry): N, NE, E, SE, S, SW, W, NW (ScatterPositionHelper.ts). */
const ADJACENT_CELLS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
/** A copy of crush.ts fleeFacing8: the sweep's first index for a roll (InfantryClass::Scatter 0x51D0D0). */
const fleeFacing8 = (self, attacker, roll) => {
    const angle = Math.atan2(Math.floor(attacker.y) - Math.floor(self.y), Math.floor(self.x) - Math.floor(attacker.x));
    const dir16 = Math.trunc((angle - Math.PI / 2) * -10430.06004058427) & 0xffff;
    return ((((dir16 >> 12) + 1) >> 1) + roll - 2) & 7;
};
/**
 * The cells a directed run may start on: the sweep's first cell for each roll
 * of Random::Range(0, 4), as "drx,dry". The corridor rows are free ground, so
 * the first cell tried is the one taken; a blocked one moves the sweep on and
 * turns the check red, never green.
 */
const fleeStartCells = (self, attacker) => [0, 1, 2, 3, 4]
    .map((roll) => ADJACENT_CELLS[fleeFacing8(self, attacker, roll)].join(','));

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

/**
 * Phase 3: a neutral CIV1 at corridor +8, a frozen Grizzly at +12, one hit
 * through the Grizzly's warhead. Every ScatterTask that reaches the CIV1's
 * queue is recorded with its tick and its flee coordinate.
 */
const fraidycatRow = (page, corridor, windowTicks) =>
    page.evaluate(async ([rx, ry, civName, attackerName, at, limit]) => {
        const api = window.__aq;
        const victim = api.spawn(civName, api.game.getCivilianPlayer(), rx + at, ry);
        const attacker = api.spawn(attackerName, api.enemy, rx + at + 4, ry);
        api.freeze(attacker);
        api.cast({ victim, attacker });
        await api.waitTicks(30);
        const orders = victim.unitOrderTrait;
        const scatters = [];
        for (const method of ['addTask', 'addTaskNext', 'addTaskToFront']) {
            const original = orders[method].bind(orders);
            orders[method] = (task) => {
                if (task?.constructor?.name === 'ScatterTask') scatters.push({ task, tick: api.tick() });
                return original(task);
            };
        }
        const start = { rx: victim.tile.rx, ry: victim.tile.ry };
        const tasksBefore = orders.getTasks().map((task) => task.constructor.name).join('>');
        const weapon = attacker.primaryWeapon;
        const t0 = api.tick();
        weapon.warhead.inflictDamage(10, victim, { obj: attacker, player: attacker.owner, weapon }, api.game, true);
        const panicAtHit = victim.panicTrait?.frames ?? null;
        const victimAt = { x: victim.position.worldPosition.x, y: victim.position.worldPosition.z };
        const panickedAtHit = !!victim.isPanicked;
        let firstMoveTick = null;
        let firstMove = null;
        // The first ScatterTask's move target, read while it runs: a finished
        // task no longer holds its child.
        let target = null;
        const box = { minDrx: 0, maxDrx: 0, minDry: 0, maxDry: 0 };
        while (api.tick() - t0 < limit) {
            await api.sleep(20);
            if (!victim.tile) break;
            target ??= scatters[0]?.task?.children?.[0]?.targetTile ?? null;
            const drx = victim.tile.rx - start.rx;
            const dry = victim.tile.ry - start.ry;
            if (firstMove === null && (drx || dry)) {
                firstMove = { drx, dry };
                firstMoveTick = api.tick() - t0;
            }
            box.minDrx = Math.min(box.minDrx, drx);
            box.maxDrx = Math.max(box.maxDrx, drx);
            box.minDry = Math.min(box.minDry, dry);
            box.maxDry = Math.max(box.maxDry, dry);
        }
        const elapsed = api.tick() - t0;
        const first = scatters[0]?.task;
        const out = {
            tasksBefore, panicAtHit, panickedAtHit, panicAtEnd: victim.panicTrait?.frames ?? null,
            hp: victim.healthTrait.health, owner: victim.owner.name, ownerIsNeutral: !!victim.owner.isNeutral,
            scatterCount: scatters.filter((entry) => entry.tick - t0 <= limit).length,
            scatterTicks: scatters.map((entry) => entry.tick - t0).join(','),
            firstAwayFrom: first?.options?.awayFrom ?? null,
            attackerAt: { x: attacker.position.worldPosition.x, y: attacker.position.worldPosition.z }, victimAt,
            firstTargetDrx: target ? target.rx - start.rx : null,
            firstTargetDry: target ? target.ry - start.ry : null,
            firstMove, firstMoveTick, elapsed, ...box,
        };
        api.kill(victim);
        api.kill(attacker);
        return out;
    }, [corridor.rx, corridor.ry, FRAIDYCAT, UNIT, FRAIDYCAT_AT, windowTicks]);

/**
 * Phase 4: an E1 at corridor +8 and a frozen Grizzly at +12, one hit through
 * the Grizzly's warhead. Every change of PanicTrait.prone is recorded with its
 * tick, the panic counter and MoveTrait.isIdle. `moveDelay` (null: no order)
 * is the wait in ticks after the E1 lies down before a Move order sends it
 * PRONE_MOVE_TILES west; samples taken while it moves count how often its
 * stance reads Prone.
 */
const proneRow = (page, corridor, victimIsAi, moveDelay, windowTicks) =>
    page.evaluate(async ([rx, ry, name, attackerName, at, isAi, delay, limit, proneStance, moveOrder, moveTiles]) => {
        const api = window.__aq;
        const victim = api.spawn(name, isAi ? api.enemy : api.me, rx + at, ry);
        const attacker = api.spawn(attackerName, isAi ? api.me : api.enemy, rx + at + 4, ry);
        api.freeze(attacker);
        api.cast({ victim, attacker });
        await api.waitTicks(30);
        const panic = victim.panicTrait;
        const hasProneFlag = !!panic && 'prone' in panic;
        let prone = !!panic?.prone;
        const flips = [];
        if (panic) {
            Object.defineProperty(panic, 'prone', {
                configurable: true,
                get: () => prone,
                set: (value) => {
                    if (value !== prone) {
                        flips.push({ prone: value, tick: api.tick(), frames: panic.frames, idle: victim.moveTrait.isIdle() });
                    }
                    prone = value;
                },
            });
        }
        const start = { rx: victim.tile.rx, ry: victim.tile.ry };
        const weapon = attacker.primaryWeapon;
        const t0 = api.tick();
        weapon.warhead.inflictDamage(10, victim, { obj: attacker, player: attacker.owner, weapon }, api.game, true);
        const panicAtHit = panic?.frames ?? null;
        let orderTick = null;
        let movingSamples = 0;
        let movingProneSamples = 0;
        let proneStanceSamples = 0;
        const box = { minDrx: 0, maxDrx: 0, minDry: 0, maxDry: 0 };
        while (api.tick() - t0 < limit) {
            await api.sleep(10);
            if (!victim.tile) break;
            const stanceProne = victim.stance === proneStance;
            if (stanceProne) proneStanceSamples++;
            if (victim.moveTrait.isMoving()) {
                movingSamples++;
                if (stanceProne) movingProneSamples++;
            }
            const drx = victim.tile.rx - start.rx;
            const dry = victim.tile.ry - start.ry;
            box.minDrx = Math.min(box.minDrx, drx);
            box.maxDrx = Math.max(box.maxDrx, drx);
            box.minDry = Math.min(box.minDry, dry);
            box.maxDry = Math.max(box.maxDry, dry);
            if (delay !== null && orderTick === null && flips[0]?.prone && api.tick() - flips[0].tick >= delay) {
                window.__ra2debug.actionsApi.orderUnits([victim.id], moveOrder, start.rx - moveTiles, start.ry);
                orderTick = api.tick() - t0;
            }
        }
        const down = flips.find((flip) => flip.prone);
        const up = down ? flips.find((flip) => !flip.prone && flip.tick >= down.tick) : undefined;
        const out = {
            ownerIsAi: victim.owner.isAi, hasProneFlag, panicAtHit, panicAtEnd: panic?.frames ?? null,
            downTick: down ? down.tick - t0 : null,
            upTick: up ? up.tick - t0 : null,
            proneTicks: down && up ? up.tick - down.tick : null,
            panicAtUp: up ? up.frames : null,
            idleAtUp: up ? up.idle : null,
            flips: flips.map((flip) => `${flip.prone ? 'down' : 'up'}@${flip.tick - t0}(p${flip.frames}${flip.idle ? '' : ',moving'})`).join(' '),
            orderTick, movingSamples, movingProneSamples, proneStanceSamples,
            endDrx: victim.tile ? victim.tile.rx - start.rx : null,
            elapsed: api.tick() - t0, ...box,
        };
        api.kill(victim);
        api.kill(attacker);
        return out;
    }, [corridor.rx, corridor.ry, PRONE_INFANTRY, UNIT, PRONE_AT, victimIsAi, moveDelay, windowTicks,
        PRONE_STANCE, OrderType.Move, PRONE_MOVE_TILES]);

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

    section('phase 3 -- fraidycat: a neutral CIV1 hit once by a frozen Grizzly 4 tiles east (AC-24, AC-25)');
    // The run is a random walk after its first step: frame and reveal more
    // rows around the corridor so the CIV1 stays on screen. The centre stays
    // where it was, so the camera zooms out rather than pans.
    const rows = [];
    for (let k = 0; k <= CORRIDOR; k += 4) {
        rows.push({ rx: corridor.rx + k, ry: corridor.ry - FRAIDYCAT_ROWS }, { rx: corridor.rx + k, ry: corridor.ry + FRAIDYCAT_ROWS });
    }
    rows.push({ rx: corridor.rx + CORRIDOR, ry: corridor.ry - FRAIDYCAT_ROWS }, { rx: corridor.rx + CORRIDOR, ry: corridor.ry + FRAIDYCAT_ROWS });
    await page.evaluate(() => window.__aq.cast({}));
    const runReveal = await revealCast(page, [], { extraTiles: rows });
    let runFrame;
    for (const padding of [0.85, 0.7, 0.55, 0.45]) {
        runFrame = await frameCast(page, [], { extraTiles: rows, padding });
        if (runFrame.visible) break;
    }
    log(`  fraidycat frame: zoom ${runFrame.zoom.got}, box ${JSON.stringify(runFrame.box)}, `
        + `visible ${runFrame.visible}, shrouded ${runReveal.shrouded.length}`);
    await caption(page, 'ai-unit-returns-fire / fraidycat: neutral CIV1 hit once by a Grizzly 4 tiles east\n'
        + 'AC-24: first run tile is not east of the start; AC-25: two or more runs within 250 ticks; speed 6');
    const fraidycat = await fraidycatRow(page, corridor, FRAIDYCAT_WINDOW_TICKS);
    fraidycat.allowedFirst = fleeStartCells(fraidycat.victimAt, fraidycat.attackerAt).join(' ');
    fraidycat.firstTarget = fraidycat.firstTargetDrx === null ? null : `${fraidycat.firstTargetDrx},${fraidycat.firstTargetDry}`;
    table('  fraidycat run', [{
        ...fraidycat, firstMove: JSON.stringify(fraidycat.firstMove), firstAwayFrom: JSON.stringify(fraidycat.firstAwayFrom),
        attackerAt: JSON.stringify(fraidycat.attackerAt), victimAt: JSON.stringify(fraidycat.victimAt), elapsedS: seconds(fraidycat.elapsed), firstMoveS: seconds(fraidycat.firstMoveTick),
    }], ['ownerIsNeutral', 'panicAtHit', 'panickedAtHit', 'panicAtEnd', 'scatterCount',
        'scatterTicks', 'firstTargetDrx', 'firstTargetDry', 'firstTarget', 'allowedFirst', 'firstMove', 'firstMoveTick',
        'firstMoveS', 'firstAwayFrom', 'attackerAt', 'victimAt',
        'minDrx', 'maxDrx', 'minDry', 'maxDry', 'elapsed', 'elapsedS']);

    section('phase 4 -- prone: an E1 hit once by a frozen Grizzly 4 tiles east (AC-13, AC-14)');
    // Its own, smaller box: the E1 never leaves the corridor row, so frame only the columns it
    // and its Grizzly cover (from the Move destination to the Grizzly) and PRONE_ROWS rows either
    // side. The wide phase-3 box reaches the map edge and the camera pan clamps.
    const proneRows = [];
    for (const ry of [corridor.ry - PRONE_ROWS, corridor.ry + PRONE_ROWS]) {
        for (let k = PRONE_AT - PRONE_MOVE_TILES; k <= PRONE_AT + 4; k += 4) proneRows.push({ rx: corridor.rx + k, ry });
    }
    await page.evaluate(() => window.__aq.cast({}));
    const proneReveal = await revealCast(page, [], { extraTiles: proneRows });
    let proneFrame;
    for (const padding of [0.85, 0.7, 0.55, 0.45]) {
        proneFrame = await frameCast(page, [], { extraTiles: proneRows, padding });
        if (proneFrame.visible) break;
    }
    log(`  prone frame: zoom ${proneFrame.zoom.got}, box ${JSON.stringify(proneFrame.box)}, `
        + `visible ${proneFrame.visible}, shrouded ${proneReveal.shrouded.length}`);
    const prone = [];
    await caption(page, 'ai-unit-returns-fire / prone: idle AI E1 hit once by a Grizzly 4 tiles east\n'
        + 'AC-13: lies down for 48-52 ticks (panic 100 -> 50); speed 6');
    prone.push({ victim: 'ai idle', ...(await proneRow(page, corridor, true, null, PRONE_WINDOW_TICKS)) });
    await caption(page, 'ai-unit-returns-fire / prone: idle human E1 hit once by a Grizzly 4 tiles east\n'
        + 'F1: a move-idle human E1 lies down too; speed 6');
    prone.push({ victim: 'human idle', ...(await proneRow(page, corridor, false, null, PRONE_WINDOW_TICKS)) });
    await caption(page, `ai-unit-returns-fire / prone: prone human E1 ordered ${PRONE_MOVE_TILES} tiles west\n`
        + 'AC-14: the Move order stands it up, it walks upright; speed 6');
    prone.push({ victim: 'human move', ...(await proneRow(page, corridor, false, PRONE_MOVE_DELAY, PRONE_WINDOW_TICKS)) });
    table('  prone rows', prone.map((row) => ({
        ...row, downS: seconds(row.downTick), upS: seconds(row.upTick), proneS: seconds(row.proneTicks), orderS: seconds(row.orderTick),
    })), ['victim', 'ownerIsAi', 'hasProneFlag', 'panicAtHit', 'downTick', 'downS', 'upTick', 'upS', 'proneTicks', 'proneS',
        'panicAtUp', 'idleAtUp', 'orderTick', 'orderS', 'movingSamples', 'movingProneSamples', 'proneStanceSamples',
        'endDrx', 'flips', 'panicAtEnd', 'elapsed']);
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
    expect(runReveal.clear, 'fraidycat: the framed rows are out of the shroud', { shrouded: runReveal.shrouded });
    expect(runFrame.visible, 'fraidycat: the framed rows are in the viewport', runFrame);
    expect(fraidycat.ownerIsNeutral, 'fraidycat: the CIV1 belongs to the neutral house', { owner: fraidycat.owner });
    expect(fraidycat.firstAwayFrom !== null,
        "AC-24: the CIV1's first ScatterTask is a directed run (it carries the attacker's coordinate)",
        { firstAwayFrom: fraidycat.firstAwayFrom, attackerAt: fraidycat.attackerAt });
    expect(fraidycat.firstTargetDrx !== null && fraidycat.firstTargetDrx <= 0,
        "AC-24: the CIV1's first scatter tile has rx at most its start rx (it runs away from the attacker in the east)",
        { firstTargetDrx: fraidycat.firstTargetDrx, firstTargetDry: fraidycat.firstTargetDry, firstMove: fraidycat.firstMove,
            firstAwayFrom: fraidycat.firstAwayFrom, attackerAt: fraidycat.attackerAt });
    expect(fraidycat.firstTarget !== null && fraidycat.allowedFirst.split(' ').includes(fraidycat.firstTarget),
        "AC-24: the CIV1's first scatter tile is one retail's sweep can start on (fleeFacing8 for a roll of 0..4)",
        { firstTarget: fraidycat.firstTarget, allowedFirst: fraidycat.allowedFirst,
            victimAt: fraidycat.victimAt, attackerAt: fraidycat.attackerAt });
    expect(fraidycat.scatterCount >= 2,
        `AC-25: the CIV1 takes at least two ScatterTasks within ${FRAIDYCAT_WINDOW_TICKS} ticks`,
        { scatterCount: fraidycat.scatterCount,
            scatterTicks: fraidycat.scatterTicks, panicAtHit: fraidycat.panicAtHit, panicAtEnd: fraidycat.panicAtEnd });
    expect(fraidycat.minDrx >= -FRAIDYCAT_AT && fraidycat.maxDrx <= CORRIDOR - FRAIDYCAT_AT
        && fraidycat.minDry >= -FRAIDYCAT_ROWS && fraidycat.maxDry <= FRAIDYCAT_ROWS,
        'fraidycat: the CIV1 stayed inside the framed rows', fraidycat);
    expect(proneReveal.clear, 'prone: the framed rows are out of the shroud', { shrouded: proneReveal.shrouded });
    expect(proneFrame.visible, 'prone: the framed rows are in the viewport', proneFrame);
    for (const row of prone) {
        expect(row.ownerIsAi === (row.victim === 'ai idle'), `prone ${row.victim}: the E1 belongs to the intended house`, row);
        expect(row.hasProneFlag && row.panicAtHit === 100, `prone ${row.victim}: the hit sets the panic counter to 100`,
            { hasProneFlag: row.hasProneFlag, panicAtHit: row.panicAtHit });
        expect(row.minDrx >= -PRONE_AT && row.maxDrx <= CORRIDOR - PRONE_AT
            && row.minDry >= -PRONE_ROWS && row.maxDry <= PRONE_ROWS,
            `prone ${row.victim}: the E1 stayed inside the framed rows`, row);
    }
    const proneAi = prone.find((row) => row.victim === 'ai idle');
    expect(proneAi.downTick !== null && proneAi.downTick <= 2,
        'AC-13: the idle AI E1 lies down on the first tick after the hit',
        { downTick: proneAi.downTick, flips: proneAi.flips });
    expect(proneAi.proneTicks !== null && proneAi.proneTicks >= 48 && proneAi.proneTicks <= 52,
        'AC-13: the idle AI E1 stays prone for 48 to 52 ticks (0x5200B0: the counter falls from 100 below 50)',
        { proneTicks: proneAi.proneTicks, proneS: seconds(proneAi.proneTicks), panicAtUp: proneAi.panicAtUp, flips: proneAi.flips });
    const proneHuman = prone.find((row) => row.victim === 'human idle');
    expect(proneHuman.downTick !== null,
        'F1: the idle human E1 lies down too',
        { downTick: proneHuman.downTick, proneTicks: proneHuman.proneTicks, flips: proneHuman.flips });
    const proneMove = prone.find((row) => row.victim === 'human move');
    expect(proneMove.downTick !== null && proneMove.orderTick !== null,
        'AC-14: the human E1 lay down before it got the Move order',
        { downTick: proneMove.downTick, orderTick: proneMove.orderTick, flips: proneMove.flips });
    expect(proneMove.upTick !== null && proneMove.upTick >= proneMove.orderTick && proneMove.panicAtUp >= 50
        && proneMove.idleAtUp === false,
        'AC-14: the Move order stands the human E1 up while its counter is still 50 or more',
        { orderTick: proneMove.orderTick, upTick: proneMove.upTick, panicAtUp: proneMove.panicAtUp,
            idleAtUp: proneMove.idleAtUp, flips: proneMove.flips });
    expect(proneMove.movingSamples > 0 && proneMove.movingProneSamples === 0
        && proneMove.endDrx !== null && proneMove.endDrx <= 1 - PRONE_MOVE_TILES,
        'AC-14: the human E1 walks to its destination upright (no moving sample reads Prone)',
        { movingSamples: proneMove.movingSamples, movingProneSamples: proneMove.movingProneSamples,
            endDrx: proneMove.endDrx, flips: proneMove.flips });
    const human = ordered.find((entry) => entry.victim === 'human');
    expect(human.firedTick === null && human.turnedTo <= human.underWayAt + 1 && human.endRx <= 2,
        'AC-9: a human unit on a Move order, hit from outside its Sight, keeps driving to its destination',
        { underWayAt: human.underWayAt, turnedTo: human.turnedTo, firedTick: human.firedTick, endRx: human.endRx });
}
