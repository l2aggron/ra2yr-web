// Bot-owned miners at a bot refinery in a real skirmish against the built-in
// bot at game speed 6: none may stand still holding a live task while there is
// work for it (yr-ai-harvester-unload-queue-stall, rework round 2).
//
// Why this exists: the play report has an AI harvester that "did not wait its
// turn" at the refinery and then stood still, even under fire; the owner
// reproduced it against BOT houses only. The crowd scene
// `harvester-unload-queue.mjs` (player-owned miners) never did: its miners get
// a Dock order, i.e. ReturnOreTask with explicitOrder=true, which skips the
// [General] HarvesterTooFarDistance=5 check. A bot never orders a miner, so
// its ReturnOreTask is the plain one: a miner farther than 5 cells from the
// dock "moves next to it instead of reserving it". The waiting-cell ring
// reached 6.4 cells from the pad and a waiter already on a valid ring cell
// stayed put, so a bot miner parked on an outer ring cell was too far on every
// poll and stayed put on every poll -- a live task, a full bin, a free dock,
// for ever. That is the one cause of the freeze: the capture shows a live
// ReturnOreTask with no bot mission and no bot order. The bot never orders a
// miner. Act A also pins a defensive guard on the AI side: aimd.ini names HARV
// and CMIN in TaskForces (stock: only in guard-script teams, which never become
// attack missions), and the bot's MissionController must never hand a working
// miner to a mission that asks for one by type -- retail never recruits a unit
// on the Harvest mission ([Harvest] Recruitable=no). On the stock wiring that
// half cannot fail; the probe makes it testable.
//
// The scene (one grouped run; the scenario never orders a bot unit):
//   A  skirmish against the bot (lib/match.mjs `toMatch`), a home guard for the
//      local player, wait for the bot's first refinery; the AI-side guard
//      (AC-13): a probe mission asks the bot's MissionController for miners by
//      type for 10 s and must get none; the bot's action queue is tapped for the
//      whole run for any action that selects a miner.
//   B  AC-11: ONE full bot miner on an outer ring cell (Chebyshev <= 4 from the
//      art QueueingCell, more than 5 cells from the pad), handed to the
//      LookingForRefinery scan exactly as an unordered bot miner would be. It
//      must unload within 60 s (3600 ticks).
//   C  AC-8 / AC-12: a crowd of full bot miners around the refinery, same
//      hand-over. Every one reaches ore 0; no waiter stands still beyond 5
//      cells of the pad; the stall detector stays quiet.
//   D  AC-9: a waiting bot miner is shot by a local Grizzly (removed after its
//      first hits so the miner survives): it keeps cycling and unloads.
//   E  AC-8 / AC-13: free observation window of the bot's own economy with the
//      stall detector running.
//
// Stall detector: per bot miner, a run of samples with the same tile and load
// (the status may flip: LookingForRefinery <-> MovingToRefinery every few
// seconds without moving) counted only while there is work for it -- loaded
// and a dock of an own refinery is free, or empty and claiming ore
// (MovingToOreSite/Harvesting). A run of 30 s (1800 ticks) while the miner
// holds a task is a stall; the capture is the triple the task doc asks for:
// harvesterTrait.status, the task tree, and the bot's side (mission holding the
// unit, every bot action that selected it).
//
// Parameters (env): E2E_BOTHARV_BOT (bot country, default Russia -> HARV at
// NAREFN), E2E_BOTHARV_DIFFICULTY (normal), E2E_BOTHARV_CROWD (6),
// E2E_BOTHARV_WINDOW_TICKS (act E, 10800 = 3 min at speed 6), E2E_MAP
// (riverram.map), E2E_BOTHARV_SOFT (1: log a failed expectation and go on).
import { caption, markAction, revealCast, frameCast, revealMap } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { toMatch, matchTick, deployLocalMcv, installMatchTap, matchState, spawnForce } from '../lib/match.mjs';
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';

export const description =
    'Bot-owned miners at a bot refinery, skirmish at speed 6: none stands still with a live task (AC-8 AC-9 AC-11 AC-12 AC-13)';
export const boot = 'menu';
// Three times the speed-6 budget (9,000 setup ticks + 10/60/240/120 s probes + 10,800 observation ticks at 60 ticks/s), rounded up.
export const wallLimitMinutes = 38;
export const map = 'riverram.map';

const env = process.env;
const DIFFICULTY = { brutal: AiDifficulty.Brutal, medium: AiDifficulty.Medium, easy: AiDifficulty.Easy, normal: AiDifficulty.Normal };
const BOT = env.E2E_BOTHARV_BOT ?? 'Russia';
const DIFF = (env.E2E_BOTHARV_DIFFICULTY ?? 'normal').toLowerCase();
const CROWD = Number(env.E2E_BOTHARV_CROWD ?? 6);
const WINDOW_TICKS = Number(env.E2E_BOTHARV_WINDOW_TICKS ?? 10800);
const STALL_SECONDS = 30;
const REFINERY_WAIT_TICKS = 9000;
const FAR_BUDGET_SECONDS = 60;
const CROWD_BUDGET_SECONDS = 240;
const FIRE_BUDGET_SECONDS = 120;
const TOO_FAR = 5; // rulesmd.ini [General] HarvesterTooFarDistance=5, read back live below
const POLL_MS = 1000;

/** The tap: samples, stall captures, waiter distances and the bot's actions on its miners. */
const installTap = (page, stallTicks) => page.evaluate((stall) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const botPlayer = game.playerList.getCombatants().find((p) => p !== me && !p.isObserver);
    const bot = game.botManager.bots.get(botPlayer);
    const taskTree = (task, depth = 0) => {
        if (!task || depth > 6) return null;
        const node = { t: task.constructor?.name ?? '?' };
        if (task.children?.length) node.c = task.children.map((child) => taskTree(child, depth + 1));
        return node;
    };
    const flat = (node) => node ? node.t + (node.c ? `(${node.c.map(flat).join(',')})` : '') : '';
    const miners = () => botPlayer.getOwnedObjects().filter((o) => o.isSpawned && o.harvesterTrait && !o.isDestroyed);
    const refineries = () => [...botPlayer.buildings].filter((b) => b.rules.refinery && b.dockTrait && b.isSpawned);
    const padOf = (r) => game.map.tiles.getByMapCoords(r.tile.rx + r.getFoundation().width - 1, r.tile.ry + Math.floor(r.getFoundation().height / 2));
    const rec = {
        bot: botPlayer.name, botClass: bot?.constructor?.name ?? null, stallTicks: stall,
        tooFar: game.rules.general.harvesterTooFarDistance,
        installTick: game.currentTick, lastTick: game.currentTick,
        actions: [], captures: [], timeline: [], unloads: {}, maxStill: {}, minersSeen: [], samples: 0,
        farWaits: {}, // miner id -> longest still run (ticks) while waiting (MovingToRefinery/LookingForRefinery) beyond tooFar of every pad
    };
    const still = new Map();
    const lastSelect = new Map();
    // Bot actions: SelectUnits carries unitIds, the OrderUnits that follows
    // carries the order. Recorded only when a miner is in the selection.
    const queue = game.botManager.actionQueue;
    const push = queue.push.bind(queue);
    queue.push = (...actions) => {
        for (const action of actions) {
            try {
                const owner = action.player?.name;
                const minerIds = new Set(miners().map((m) => m.id));
                if (action.unitIds) {
                    lastSelect.set(owner, action.unitIds.filter((id) => minerIds.has(id)));
                    if (lastSelect.get(owner).length) {
                        rec.actions.push({ tick: game.currentTick, kind: action.constructor?.name, miners: lastSelect.get(owner) });
                    }
                } else if (lastSelect.get(owner)?.length) {
                    rec.actions.push({ tick: game.currentTick, kind: action.constructor?.name, orderType: action.orderType, miners: lastSelect.get(owner) });
                }
            } catch (error) {
                rec.tapError = String(error);
            }
        }
        return push(...actions);
    };
    const describe = (m) => ({
        id: m.id, tile: `${m.tile.rx},${m.tile.ry}`, status: m.harvesterTrait.status,
        ore: m.harvesterTrait.ore, gems: m.harvesterTrait.gems, hp: m.healthTrait?.health,
        tasks: m.unitOrderTrait.getTasks().map((t) => flat(taskTree(t))),
        lastMoveResult: m.moveTrait?.lastMoveResult,
        mission: (bot?.innerBot ?? bot)?.missionController?.unitIdToMission?.get(m.id)?.getUniqueName?.() ?? null,
        botActions: rec.actions.filter((a) => a.miners.includes(m.id)).slice(-6),
        docks: refineries().map((r) => ({
            id: r.id, pad: `${padOf(r).rx},${padOf(r).ry}`,
            distToPad: Number(Math.hypot(m.tile.rx - padOf(r).rx, m.tile.ry - padOf(r).ry).toFixed(2)),
            reservedForMe: r.dockTrait.hasReservedDockForUnit(m), available: r.dockTrait.getAvailableDockCount(),
        })),
    });
    const original = game.update.bind(game);
    game.update = () => {
        original();
        rec.lastTick = game.currentTick;
        if (game.currentTick % 15 !== 0) return;
        rec.samples++;
        const refs = refineries();
        const dockFree = refs.some((r) => r.dockTrait.getAvailableDockCount() > 0);
        if (game.currentTick % 600 === 0) {
            rec.timeline.push({ t: game.currentTick, m: miners().map((m) => [m.id, `${m.tile.rx},${m.tile.ry}`, m.harvesterTrait.status,
                m.harvesterTrait.ore + m.harvesterTrait.gems]) });
        }
        for (const m of miners()) {
            if (!rec.minersSeen.includes(m.id)) rec.minersSeen.push(m.id);
            const h = m.harvesterTrait;
            const load = h.ore + h.gems;
            const key = `${m.tile.rx},${m.tile.ry}|${h.ore}|${h.gems}`;
            const prev = still.get(m.id);
            if (prev && prev.loaded && !load) rec.unloads[m.id] = (rec.unloads[m.id] ?? 0) + 1;
            if (!prev || prev.key !== key) {
                still.set(m.id, { key, since: game.currentTick, work: 0, captured: false, loaded: load > 0, statuses: [h.status] });
                continue;
            }
            if (!prev.statuses.includes(h.status)) prev.statuses.push(h.status);
            const run = game.currentTick - prev.since;
            rec.maxStill[m.id] = Math.max(rec.maxStill[m.id] ?? 0, run);
            const waiting = [4, 5].includes(h.status) && load > 0;
            if (waiting && refs.length && refs.every((r) => Math.hypot(m.tile.rx - padOf(r).rx, m.tile.ry - padOf(r).ry) > rec.tooFar)) {
                rec.farWaits[m.id] = Math.max(rec.farWaits[m.id] ?? 0, run);
            }
            const hasWork = (load > 0 && dockFree) || (!load && [2, 3].includes(h.status));
            if (hasWork) prev.work += 15;
            if (prev.work >= stall && !prev.captured && m.unitOrderTrait.hasTasks()) {
                prev.captured = true;
                rec.captures.push({ tick: game.currentTick, stillSince: prev.since, workTicks: prev.work, statusesWhileStill: prev.statuses, ...describe(m) });
            }
        }
    };
    rec.snapshot = () => miners().map(describe);
    window.__e2eBotHarv = rec;
    return { bot: rec.bot, botClass: rec.botClass, tick: game.currentTick, tooFar: rec.tooFar };
}, stallTicks);

// The snapshot reads live objects; once the match has ended only the record remains.
const tapState = (page) => page.evaluate(() => {
    const { snapshot, ...rest } = window.__e2eBotHarv;
    return { ...rest, now: window.__ra2debug?.game ? snapshot() : [], gameAlive: !!window.__ra2debug?.game };
});

/** AC-13 static half: TaskForces (Engine.ai = aimd.ini) that name a Harvester=yes unit. */
const harvesterTaskForces = (page) => page.evaluate(async () => {
    const { Engine } = await import('/src/engine/Engine.ts');
    const ai = Engine.ai;
    const rules = window.__ra2debug.game.rules;
    const list = ai?.getSection?.('TaskForces');
    if (!list) return { error: 'no Engine.ai TaskForces' };
    const hits = [];
    let count = 0;
    for (const [, id] of list.entries) {
        const section = ai.getSection(String(id));
        if (!section) continue;
        count++;
        for (const [key, value] of section.entries) {
            if (!/^\d+$/.test(key)) continue;
            const name = String(value).split(',')[1]?.trim();
            let harvester = false;
            try { harvester = !!rules.getObject(name, 7)?.harvester; } catch (error) { harvester = false; /* not a vehicle type */ }
            if (harvester) hits.push({ id: String(id), name });
        }
    }
    // Which teams and skirmish triggers carry those TaskForces (log only).
    const teams = [];
    for (const [, teamId] of ai.getSection('TeamTypes')?.entries ?? []) {
        const team = ai.getSection(String(teamId));
        const tf = team?.getString?.('TaskForce');
        if (tf && hits.some((h) => h.id === tf)) teams.push({ team: String(teamId), name: team.getString('Name'), taskForce: tf, script: team.getString('Script') });
    }
    const triggers = [];
    for (const [id, value] of ai.getSection('AITriggerTypes')?.entries ?? []) {
        const fields = String(Array.isArray(value) ? value.join(',') : value).split(',');
        if (teams.some((t) => t.team === fields[1]?.trim())) triggers.push({ id, name: fields[0], team: fields[1], skirmish: fields[10], startWeight: fields[7] });
    }
    return { count, hits, teams, triggers };
});

/** The bot's first refinery, once it stands. */
const botRefinery = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const botPlayer = game.playerList.getCombatants().find((p) => p !== debug.localPlayer && !p.isObserver);
    const r = [...botPlayer.buildings].find((b) => b.rules.refinery && b.dockTrait && b.isSpawned);
    if (!r) return null;
    const f = r.getFoundation();
    return { id: r.id, name: r.name, rx: r.tile.rx, ry: r.tile.ry, w: f.width, h: f.height,
        pad: { rx: r.tile.rx + f.width - 1, ry: r.tile.ry + Math.floor(f.height / 2) },
        queueingCell: r.art.queueingCell ? { rx: r.tile.rx + r.art.queueingCell.x, ry: r.tile.ry + r.art.queueingCell.y } : null };
});

/**
 * Spawn full miners for the BOT on the given cells (or the free cells nearest
 * the refinery) and hand each to the LookingForRefinery scan, the state an
 * unordered bot miner with a full bin is in. HarvesterTrait.onSpawn queues a
 * GatherOreTask through `afterTick`; that callback is the only one a miner's
 * spawn registers, so it is swallowed here and the trait's own scan issues the
 * plain ReturnOreTask (no order, explicitOrder=false) on its next tick.
 * `mode`: 'far' -- one cell Chebyshev <= 4 from the art QueueingCell and more
 * than tooFar from the pad; 'crowd' -- the free cells nearest the foundation.
 */
const spawnBotMiners = (page, refineryId, count, mode, castKey) => page.evaluate(([id, wanted, how, key]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const refinery = game.getObjectById(id);
    const owner = refinery.owner;
    const name = ['HARV', 'CMIN'].find((n) => game.rules.getObject(n, 7).dock.includes(refinery.name)) ?? 'HARV';
    const f = refinery.getFoundation();
    const pad = { rx: refinery.tile.rx + f.width - 1, ry: refinery.tile.ry + Math.floor(f.height / 2) };
    const qc = { rx: refinery.tile.rx + refinery.art.queueingCell.x, ry: refinery.tile.ry + refinery.art.queueingCell.y };
    const tooFar = game.rules.general.harvesterTooFarDistance;
    const inFoundation = (rx, ry) => rx >= refinery.tile.rx - 1 && rx <= refinery.tile.rx + f.width && ry >= refinery.tile.ry - 1 && ry <= refinery.tile.ry + f.height;
    const cells = [];
    for (let dx = -6; dx <= f.width + 6; dx++) {
        for (let dy = -6; dy <= f.height + 6; dy++) {
            const rx = refinery.tile.rx + dx;
            const ry = refinery.tile.ry + dy;
            if (inFoundation(rx, ry)) continue;
            if (how === 'far') {
                const cheb = Math.max(Math.abs(rx - qc.rx), Math.abs(ry - qc.ry));
                if (cheb > 4 || Math.hypot(rx - pad.rx, ry - pad.ry) <= tooFar) continue;
            }
            cells.push([rx, ry]);
        }
    }
    cells.sort((a, b) => Math.hypot(a[0] - pad.rx, a[1] - pad.ry) - Math.hypot(b[0] - pad.rx, b[1] - pad.ry));
    const units = [];
    for (const [rx, ry] of cells) {
        if (units.length >= wanted) break;
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        if (!tile || Math.abs(tile.z - refinery.tile.z) >= 2) continue;
        const unit = game.createUnitForPlayer(game.rules.getObject(name, 7), owner);
        if (!(game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, false, false) > 0)
            || game.map.terrain.findObstacles({ tile, onBridge: undefined }, unit).length) {
            owner.removeOwnedObject(unit);
            unit.dispose();
            continue;
        }
        const afterTick = game.afterTick;
        game.afterTick = () => undefined;
        try {
            game.spawnObject(unit, tile);
        } catch (error) {
            // The engine refused the cell (occupied); the next candidate is tried.
            owner.removeOwnedObject(unit);
            unit.dispose();
            continue;
        } finally {
            game.afterTick = afterTick;
        }
        const h = unit.harvesterTrait;
        h.ore = unit.rules.storage;
        h.status = 4; // HarvesterStatus.LookingForRefinery
        h.ticksSinceLastRefineryCheck = 10_000; // scanned on the next tick
        unit.__spawnTile = tile; // scenario bookkeeping: did it ever leave its cell
        units.push(unit);
    }
    window.__e2eCast = window.__e2eCast ?? { game };
    window.__e2eCast.refinery = refinery;
    window.__e2eCast[key] = units;
    return { name, pad, queueingCell: qc, tooFar, miners: units.map((u) => ({ id: u.id, rx: u.tile.rx, ry: u.tile.ry,
        distToPad: Number(Math.hypot(u.tile.rx - pad.rx, u.tile.ry - pad.ry).toFixed(2)) })) };
}, [refineryId, count, mode, castKey]);

/** Ore of the given miners (null once one is gone). */
const minerLoads = (page, ids) => page.evaluate((list) => {
    const game = window.__ra2debug.game;
    return { tick: game.currentTick, miners: list.map((id) => {
        const m = game.getObjectById(id);
        return m && m.isSpawned ? { id, load: m.harvesterTrait.ore + m.harvesterTrait.gems, status: m.harvesterTrait.status, tile: `${m.tile.rx},${m.tile.ry}` } : { id, gone: true };
    }) };
}, ids);

/** Wait until every listed miner has been seen at load 0 or the budget runs out. */
async function waitUnloaded(page, ids, budgetTicks, label) {
    const start = await matchTick(page);
    const emptiedAt = {};
    let last = null;
    while ((await matchTick(page)) - start < budgetTicks) {
        await page.waitForTimeout(POLL_MS);
        last = await minerLoads(page, ids);
        for (const m of last.miners) if (!m.gone && m.load === 0 && emptiedAt[m.id] === undefined) emptiedAt[m.id] = last.tick - start;
        await caption(page, `${label}\nunloaded ${Object.keys(emptiedAt).length}/${ids.length} after ${last.tick - start} ticks`);
        if (Object.keys(emptiedAt).length === ids.length) break;
    }
    return { emptiedAt, last, start };
}

export async function run({ page, expect: strictExpect, table, section, log }) {
    // E2E_BOTHARV_SOFT=1 (RED runs on an unfixed engine): a failed expectation
    // is logged and the run goes on, so one run shows every act's verdict; the
    // scenario still fails at the end.
    const softFailures = [];
    const expect = env.E2E_BOTHARV_SOFT === '1'
        ? (ok, label, detail) => {
            try { strictExpect(ok, label, detail); } catch (error) { softFailures.push(label); }
        }
        : strictExpect;
    const difficulty = DIFFICULTY[DIFF];
    if (difficulty === undefined) throw new Error(`E2E_BOTHARV_DIFFICULTY=${DIFF}: brutal|medium|easy|normal`);
    const { seat } = await toMatch(page, log, { map: env.E2E_MAP ?? map, player: 0, bot: BOT, difficulty });
    const speed = await gameSpeedState(page);
    const tps = speed.ticksPerSecond;
    const secs = (ticks) => Number((ticks / tps).toFixed(1));
    log(`  speed: ${JSON.stringify(speed)}`);
    const stallTicks = STALL_SECONDS * tps;
    await deployLocalMcv(page);
    // A home guard: an undefended player base falls to the bot's first
    // engineer and dogs within ~90 s, which would end the match before the
    // acts below. Twice skirmish-full-match's guard: 3 + 3 fell at tick 11619 (run green2).
    const guard = await spawnForce(page, seat.player.at, [['APOC', 6], ['HTNK', 6]], 'guard');
    log(`  home guard ${JSON.stringify(guard.landed)}`);
    await installMatchTap(page);
    const tap = await installTap(page, stallTicks);
    log(`  tap on bot ${tap.bot} (${tap.botClass}) at tick ${tap.tick}; HarvesterTooFarDistance=${tap.tooFar}`);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 300)));

    section('A  the bot builds its refinery; AI-side guard (AC-13)');
    const taskForces = await harvesterTaskForces(page);
    log(`  aimd.ini TaskForces: ${JSON.stringify(taskForces)}`);
    // aimd.ini does name miners (0ECCF03C-G: HARV, 0ECC96CC-G: CMIN), but only
    // in teams whose scripts are guard loops, so the stock wiring never turns
    // them into attack missions (aiTriggerDb now drops harvester TaskForces
    // outright). The probe below exercises the grant guard directly.
    expect(!taskForces.error && taskForces.count > 0, 'the bot parsed aimd.ini TaskForces (count, and those naming a miner, logged)', taskForces);
    expect(tap.tooFar === TOO_FAR, `the rules read HarvesterTooFarDistance=${TOO_FAR} (retail rulesmd.ini)`, { got: tap.tooFar });
    let refinery = null;
    const t0 = await matchTick(page);
    while (!refinery && (await matchTick(page)) - t0 < REFINERY_WAIT_TICKS) {
        await page.waitForTimeout(POLL_MS);
        refinery = await botRefinery(page);
    }
    expect(!!refinery && !!refinery.queueingCell, `the bot owns a refinery with an art QueueingCell within ${REFINERY_WAIT_TICKS} ticks (${secs(REFINERY_WAIT_TICKS)} s)`, { refinery });
    log(`  bot refinery ${JSON.stringify(refinery)} at tick ${await matchTick(page)}`);

    // AC-13 guard, live: a probe mission in the bot's own MissionController requests
    // every miner type by type at a priority above any attack mission, for
    // 10 s (600 ticks). The controller must grant it no miner. The probe
    // issues no order and leaves (isActive false) afterwards.
    const probe = await page.evaluate(async (tpsLive) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const botPlayer = game.playerList.getCombatants().find((p) => p !== debug.localPlayer && !p.isObserver);
        const adapter = game.botManager.bots.get(botPlayer);
        const controller = (adapter.innerBot ?? adapter).missionController;
        if (!controller) return { error: 'no missionController on the bot' };
        let active = true;
        const unitIds = [];
        const mission = {
            getUniqueName: () => 'e2e_probe_harvester_request',
            isActive: () => active,
            onAiUpdate: () => ({ type: 'request', unitNameToPriority: { HARV: 1000, CMIN: 1000, SMIN: 1000 } }),
            getUnitIds: () => unitIds,
            addUnit: (id) => unitIds.push(id),
            removeUnit: (id) => { const i = unitIds.indexOf(id); if (i >= 0) unitIds.splice(i, 1); },
            isUnitsLocked: () => true,
            getPriority: () => 1000,
            endMission: () => undefined,
            getGlobalDebugText: () => 'e2e probe',
        };
        const accepted = controller.addMission(mission);
        const granted = new Set();
        const start = game.currentTick;
        while (game.currentTick - start < 10 * tpsLive) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            for (const id of unitIds) granted.add(id);
        }
        active = false;
        const miners = botPlayer.getOwnedObjects().filter((o) => o.isSpawned && o.harvesterTrait).map((o) => o.id);
        return { accepted: !!accepted, ticks: game.currentTick - start, granted: [...granted], minersOwned: miners };
    }, tps);
    log(`  probe mission: ${JSON.stringify(probe)}`);
    expect(!probe.error && probe.accepted && probe.minersOwned.length > 0 && probe.granted.length === 0,
        `AC-13 (guard): a mission requesting HARV/CMIN by type for 10 s (${10 * tps} ticks) was granted none of the bot's ${probe.minersOwned?.length} miners`, probe);

    section('B  one full bot miner parked beyond HarvesterTooFarDistance (AC-11)');
    const far = await spawnBotMiners(page, refinery.id, 1, 'far', 'farMiner');
    log(`  far miner: ${JSON.stringify(far)}`);
    expect(far.miners.length === 1 && far.miners[0].distToPad > TOO_FAR,
        `a free cell within 4 of the QueueingCell and more than ${TOO_FAR} cells from the pad holds one full bot miner`, far);
    await revealMap(page);
    let reveal = await revealCast(page, ['refinery', 'farMiner']);
    let frame = await frameCast(page, ['refinery', 'farMiner'], { padding: 0.5 });
    log(`  framing: clear ${reveal.clear}, visible ${frame.visible}, zoom ${frame.zoom.got}`);
    expect(reveal.clear && frame.visible, 'every asserted actor is on screen and out of the shroud', { clear: reveal.clear, visible: frame.visible, zoom: frame.zoom.got });
    await markAction(page, { caption: `bot-harvester-stall B: a full bot miner ${far.miners[0].distToPad} cells from the pad\nAC-11: it must reach the dock and unload (no order is given)` });
    const farIds = far.miners.map((m) => m.id);
    const farRun = await waitUnloaded(page, farIds, FAR_BUDGET_SECONDS * tps, 'B  AC-11: far bot miner, no order');
    const farTicks = farRun.emptiedAt[farIds[0]];
    log(`  far miner: ${JSON.stringify(farRun.last)}`);
    for (const c of (await tapState(page)).captures) log(`  STALL ${JSON.stringify(c)}`);
    expect(farTicks !== undefined,
        `AC-11: the bot miner parked ${far.miners[0].distToPad} cells from the pad unloaded within ${FAR_BUDGET_SECONDS} s (${FAR_BUDGET_SECONDS * tps} ticks)`,
        { ticks: farTicks, seconds: farTicks === undefined ? null : secs(farTicks), last: farRun.last });

    section('C  a crowd of full bot miners at the bot refinery (AC-8, AC-12)');
    const crowd = await spawnBotMiners(page, refinery.id, CROWD, 'crowd', 'crowd');
    log(`  crowd: ${JSON.stringify(crowd.miners)}`);
    expect(crowd.miners.length >= Math.min(4, CROWD), `at least ${Math.min(4, CROWD)} full bot miners stand around the refinery`, { got: crowd.miners.length });
    reveal = await revealCast(page, ['refinery', 'crowd']);
    frame = await frameCast(page, ['refinery', 'crowd'], { padding: 0.5 });
    log(`  framing: clear ${reveal.clear}, visible ${frame.visible}, zoom ${frame.zoom.got}`);
    expect(reveal.clear && frame.visible, 'every asserted actor is on screen and out of the shroud', { clear: reveal.clear, visible: frame.visible, zoom: frame.zoom.got });
    const crowdIds = crowd.miners.map((m) => m.id);
    const farBefore = (await tapState(page)).farWaits;
    await caption(page, `bot-harvester-stall C: ${crowdIds.length} full bot miners crowd the refinery\nAC-8 AC-12: all unload, nobody waits beyond ${TOO_FAR} cells`);
    const crowdRun = await waitUnloaded(page, crowdIds, CROWD_BUDGET_SECONDS * tps, `C  AC-8 AC-12: ${crowdIds.length} bot miners`);
    const crowdTimes = crowdIds.map((id) => crowdRun.emptiedAt[id]);
    table('  crowd: ticks to ore 0', crowdIds.map((id) => ({ id, ticks: crowdRun.emptiedAt[id] ?? '-', seconds: crowdRun.emptiedAt[id] === undefined ? '-' : secs(crowdRun.emptiedAt[id]) })), ['id', 'ticks', 'seconds']);
    expect(crowdTimes.every((t) => t !== undefined),
        `AC-8: all ${crowdIds.length} crowd miners reached ore 0 within ${CROWD_BUDGET_SECONDS} s (${CROWD_BUDGET_SECONDS * tps} ticks)`,
        { maxTicks: Math.max(...crowdTimes.filter((t) => t !== undefined)), last: crowdRun.last });
    const afterCrowd = await tapState(page);
    const farWaitsCrowd = Object.fromEntries(Object.entries(afterCrowd.farWaits).filter(([id, run]) => crowdIds.includes(Number(id)) && run > (farBefore[id] ?? 0)));
    log(`  still runs beyond ${TOO_FAR} cells while waiting (ticks): ${JSON.stringify(farWaitsCrowd)}`);
    // A waiter crosses the outer cells on its way in; one sample period of
    // standing is a drive past, 5 s (300 ticks) is a parked waiter.
    expect(Object.values(farWaitsCrowd).every((run) => run < 5 * tps),
        `AC-12: no crowd miner waited standing more than ${TOO_FAR} cells from the pad for 5 s (${5 * tps} ticks)`, farWaitsCrowd);

    section('D  a waiting bot miner under fire (AC-9)');
    const fireCrowd = await spawnBotMiners(page, refinery.id, 3, 'crowd', 'fireCrowd');
    log(`  fresh full miners: ${JSON.stringify(fireCrowd.miners)}`);
    const setup = await page.evaluate(async ([ids, farId]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        // Three fresh full miners make a queue again; the shooter picks the
        // one that is waiting (MovingToRefinery). If act B's far miner still
        // holds its load on the cell it was spawned on (the unfixed engine: frozen),
        // it is the victim -- the report's "even if it is attacked it just stands".
        const far = game.getObjectById(farId);
        const frozen = far?.isSpawned && far.harvesterTrait.ore + far.harvesterTrait.gems > 0
            && far.tile === window.__e2eCast.farMiner?.[0]?.__spawnTile;
        const victimPick = () => (frozen ? far : null)
            ?? ids.map((id) => game.getObjectById(id)).find((m) => m?.isSpawned && m.harvesterTrait.status === 5);
        const start = game.currentTick;
        let victim = null;
        while (!victim && game.currentTick - start < 600) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            victim = victimPick();
        }
        if (!victim) return { error: 'no waiting miner to shoot' };
        const rules = game.rules.getObject('MTNK', 7);
        const tank = game.createUnitForPlayer(rules, debug.localPlayer);
        let placed = null;
        for (let r = 3; r <= 6 && !placed; r++) {
            for (let dx = -r; dx <= r && !placed; dx++) {
                for (const dy of [-r, r]) {
                    const tile = game.map.tiles.getByMapCoords(victim.tile.rx + dx, victim.tile.ry + dy);
                    if (!tile || !(game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0)
                        || game.map.terrain.findObstacles({ tile, onBridge: undefined }, tank).length) continue;
                    try { game.spawnObject(tank, tile); placed = tile; break; } catch (error) { placed = null; /* occupied: next cell */ }
                }
            }
        }
        if (!placed) { debug.localPlayer.removeOwnedObject(tank); tank.dispose(); return { error: 'no cell for the shooter' }; }
        // Off the map, out of the owner's list (unspawn may already have
        // done that), disposed: defeat processing must not meet it later.
        const dropTank = () => {
            if (tank.isSpawned) {
                tank.unitOrderTrait.cancelAllTasks();
                game.unspawnObject(tank);
            }
            if (debug.localPlayer.getOwnedObjects().includes(tank)) debug.localPlayer.removeOwnedObject(tank);
            tank.dispose();
        };
        window.__e2eCast.shooter = tank;
        window.__e2eCast.victim = victim;
        window.__e2eDropTank = dropTank;
        return { victimId: victim.id, wasFarMiner: victim === far, tankId: tank.id, tankAt: `${placed.rx},${placed.ry}` };
    }, [fireCrowd.miners.map((m) => m.id), farIds[0]]);
    log(`  shooter: ${JSON.stringify(setup)}`);
    // The shooter and its target join the framed cast before the first shot.
    const fireCast = setup.error ? ['refinery', 'fireCrowd'] : ['refinery', 'fireCrowd', 'shooter', 'victim'];
    reveal = await revealCast(page, fireCast);
    frame = await frameCast(page, fireCast, { padding: 0.5 });
    log(`  framing D: clear ${reveal.clear}, visible ${frame.visible}, zoom ${frame.zoom.got}`);
    expect(reveal.clear && frame.visible, 'every asserted actor is on screen and out of the shroud', { clear: reveal.clear, visible: frame.visible, zoom: frame.zoom.got });
    await caption(page, 'bot-harvester-stall D: a Grizzly shoots a waiting bot miner\nAC-9: it keeps its cycle and unloads');
    const fire = setup.error ? setup : await page.evaluate(async ([budget, tpsLive]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const { shooter: tank, victim } = window.__e2eCast;
        const far = window.__e2eCast.farMiner?.[0];
        const dropTank = window.__e2eDropTank;
        debug.actionsApi.orderUnits([tank.id], 2 /* OrderType.Attack */, victim.id);
        const before = { tile: `${victim.tile.rx},${victim.tile.ry}`, status: victim.harvesterTrait.status, hp: victim.healthTrait.health };
        const t0 = game.currentTick;
        let firstHit = null;
        let changedAt = null;
        let emptiedAt = null;
        let removedAt = null;
        let shotBack = false;
        while (game.currentTick - t0 < budget) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            if (!victim.isSpawned) break;
            if (victim.attackTrait?.opportunityFireTask || victim.isFiring) shotBack = true;
            if (firstHit === null && victim.healthTrait.health < before.hp) firstHit = game.currentTick;
            // The shooter leaves 3 s after its first hit so the miner survives.
            if (firstHit !== null && removedAt === null && game.currentTick - firstHit > 3 * tpsLive) {
                dropTank();
                removedAt = game.currentTick;
            }
            const now = `${victim.tile.rx},${victim.tile.ry}`;
            if (firstHit !== null && changedAt === null && (now !== before.tile || victim.harvesterTrait.status !== before.status)) changedAt = game.currentTick;
            if (firstHit !== null && emptiedAt === null && victim.harvesterTrait.ore + victim.harvesterTrait.gems === 0) emptiedAt = game.currentTick;
            if (emptiedAt !== null && removedAt !== null) break;
        }
        if (removedAt === null) dropTank();
        return { victimId: victim.id, wasFarMiner: victim === far, shotBack, before, hpAfter: victim.healthTrait?.health, alive: victim.isSpawned,
            firstHit: firstHit === null ? null : firstHit - t0, changed: changedAt === null ? null : changedAt - firstHit,
            emptied: emptiedAt === null ? null : emptiedAt - firstHit, removed: removedAt === null ? null : removedAt - t0 };
    }, [FIRE_BUDGET_SECONDS * tps, tps]);
    log(`  under fire: ${JSON.stringify(fire)}`);
    expect(!fire.error && fire.firstHit !== null, 'AC-9: the Grizzly hit the waiting bot miner', fire);
    expect(fire.alive === true, 'AC-9: the miner survived the exchange', fire);
    expect(fire.changed !== null && fire.changed <= stallTicks,
        `AC-9: the attacked miner changed tile or status within ${STALL_SECONDS} s (${stallTicks} ticks) of the first hit`,
        { ticks: fire.changed, seconds: fire.changed === null ? null : secs(fire.changed) });
    expect(fire.emptied !== null,
        `AC-9: the attacked miner unloaded within ${FIRE_BUDGET_SECONDS} s (${FIRE_BUDGET_SECONDS * tps} ticks)`,
        { ticks: fire.emptied, seconds: fire.emptied === null ? null : secs(fire.emptied) });

    section('E  free observation of the bot economy (AC-8, AC-13)');
    // Every bot miner, including the ones the bot builds during the window,
    // is re-framed on every poll (5 s, well inside a 30 s stall): the cast is
    // refreshed and the camera zooms out until all fit.
    const frameBotMiners = async () => {
        await page.evaluate(() => {
            const debug = window.__ra2debug;
            const botPlayer = debug.game.playerList.getCombatants().find((p) => p !== debug.localPlayer && !p.isObserver);
            window.__e2eCast.botMiners = botPlayer.getOwnedObjects().filter((o) => o.isSpawned && o.harvesterTrait);
        });
        const r = await revealCast(page, ['refinery', 'botMiners']);
        const f = await frameCast(page, ['refinery', 'botMiners'], { padding: 0.85, maxZoom: 4 });
        return { clear: r.clear, visible: f.visible, zoom: f.zoom.got };
    };
    const framings = [await frameBotMiners()];
    log(`  framing E: ${JSON.stringify(framings[0])}`);
    expect(framings[0].clear && framings[0].visible, 'every asserted actor is on screen and out of the shroud', framings[0]);
    const start = await matchTick(page);
    let state = await tapState(page);
    let lastSeenTick = state.lastTick;
    let lastAdvanceAt = Date.now();
    while ((await matchTick(page)) - start < WINDOW_TICKS) {
        await page.waitForTimeout(POLL_MS * 5);
        state = await tapState(page);
        if (!state.gameAlive) break;
        // A game that threw stops ticking; do not poll a dead page.
        if (state.lastTick !== lastSeenTick) {
            lastSeenTick = state.lastTick;
            lastAdvanceAt = Date.now();
        } else if (Date.now() - lastAdvanceAt > 60_000) {
            log(`  the game stopped ticking at ${state.lastTick}`);
            break;
        }
        framings.push(await frameBotMiners());
        const elapsed = state.lastTick - start;
        await caption(page, `bot-harvester-stall E: ${secs(elapsed)} s (${elapsed} ticks) of ${secs(WINDOW_TICKS)} s\n`
            + `bot miners ${state.now.length}, unloads ${Object.values(state.unloads).reduce((a, b) => a + b, 0)}, stalls ${state.captures.length}  AC-8 AC-13`);
    }
    state = await tapState(page);
    const elapsed = state.lastTick - start;
    log(`  window ${elapsed} ticks (${secs(elapsed)} s); samples ${state.samples}; bot miners seen ${state.minersSeen.length}; bot actions on miners ${state.actions.length}`);
    table('  bot miners now', state.now.map((m) => ({
        id: m.id, tile: m.tile, status: m.status, ore: m.ore, tasks: m.tasks.join(' | '), mission: m.mission,
        unloads: state.unloads[m.id] ?? 0, maxStillS: secs(state.maxStill[m.id] ?? 0),
    })), ['id', 'tile', 'status', 'ore', 'tasks', 'mission', 'unloads', 'maxStillS']);
    if (state.actions.length) log(`  bot actions on miners: ${JSON.stringify(state.actions.slice(-20))}`);
    for (const c of state.captures) log(`  STALL ${JSON.stringify(c)}`);
    if (state.tapError) log(`  tap error: ${state.tapError}`);
    if (pageErrors.length) log(`  page errors: ${JSON.stringify(pageErrors)}`);
    const match = await matchState(page);
    log(`  match: ended ${match.ended} at ${match.endTick}, defeats ${JSON.stringify(match.defeats)}`);

    const unframed = framings.filter((f) => !(f.clear && f.visible));
    section('expectations');
    expect(unframed.length === 0, `act E: every bot miner was on screen and out of the shroud on all ${framings.length} polls`,
        { polls: framings.length, unframed: unframed.length, zooms: [...new Set(framings.map((f) => Number(f.zoom.toFixed(2))))] });
    expect(elapsed >= WINDOW_TICKS, `the match ran the whole window of ${WINDOW_TICKS} ticks (${secs(WINDOW_TICKS)} s)`,
        { elapsed, ended: match.ended, defeats: match.defeats, pageErrors });
    expect(state.captures.length === 0,
        `AC-8: no bot miner stood still with a live task for ${STALL_SECONDS} s (${stallTicks} ticks) while there was work for it`,
        { stalls: state.captures.map((c) => ({ id: c.id, tick: c.tick, status: c.status, tasks: c.tasks, docks: c.docks })) });
    expect(state.actions.length === 0, 'AC-13 (guard): the bot issued no action that selected a miner, for the whole run', { actions: state.actions.slice(0, 10) });
    strictExpect(softFailures.length === 0, 'every expectation above held (the summary E2E_BOTHARV_SOFT=1 relies on)', { failed: softFailures });
}
