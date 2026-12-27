// skirmish-roster-live -- every type of the Infantry, Vehicles, Aircraft and Buildings
// tables of kflow/wiki/skirmish-roster.md, watched in a running skirmish at speed 6
// (task skirmish-roster-live, queue item yr-port 5.1b).
//
// Per type, three checks, in this order and on one stage of at most 10 subjects:
//   appear  AC-6   the type's own renderable paints >= 30 pixels within 240 ticks
//   move    AC-7   a Move order 6 cells away; the type is >= 2 cells from its start
//                  within its budget (n/a only for Speed=0 and buildings)
//   fire    AC-8/9 an Attack order on a frozen enemy dummy of a class the engine's own
//                  weapon test accepts; an InflictDamage event credited to the type
//                  (or its mark on the dummy for an effect weapon) within the budget
//                  (n/a only for a type with no Primary key)
//
// Grouped by default: one map, one framed scene per stage, every type of the stage at
// once. The atomic slices are filters, not files (126 files would repeat one staging):
//   E2E_ROSTER_ONLY=infantry,vehicle,naval,aircraft,building
//   E2E_ROSTER_SIDE=Allied|Soviet|Yuri
//   E2E_ROSTER_IDS=HTNK,MTNK
// With E2E_KEEP_GOING=1 every type is judged after a fail. The verdicts go to
// E2E_OUT_DIR/skirmish-roster-live.json, which `scripts/skirmish-roster.py --apply-live`
// reads.
import {
    OrderType, EventType, LandType, orderUnitsAtTile, orderUnits,
    markAction, frameCast, revealCast, revealMap,
} from '../lib/game.mjs';
import { setCastLabels, clearCastLabels } from '../lib/castLabels.mjs';
import { toSkirmish } from '../lib/browser.mjs';
import { objectPixelProbe } from '../lib/buildingPixels.mjs';
import { untilTick, readTick } from '../lib/slaveMiner.mjs';
import { ZoneType } from '../../src/game/gameobject/unit/ZoneType.ts';
import {
    rosterTypes, installRoster, stageClass, onlyName, budgets, chunk, layout, dummyDistance, dummyClasses,
    writeVerdicts, BUDGET, ROSTER_PAGE,
} from '../lib/roster.mjs';

// Pinned like crush-matrix: the block search needs the same ground every run.
export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;
const TICKS_PER_SECOND = 60;
const PIXELS = 30;
const MOVE_CELLS = 6;
const BASE = ['NANRCT', 'GAROBO', 'GAAIRC'];
const GAPS = [14, 8, 4];
const POLL_MS = Number(process.env.E2E_POLL_MS ?? 100);
const list = (name) => process.env[name]?.split(/[,|]/).map((part) => part.trim()).filter(Boolean) ?? null;
const ONLY = list('E2E_ROSTER_ONLY');
const SIDE = list('E2E_ROSTER_SIDE');
const IDS = list('E2E_ROSTER_IDS');

// The page console lines that explain a stalled or crashed tick.
export const consoleFilter = /rror|xception|desync|stall/i;

export const description =
    'Every skirmish roster type appears, moves if mobile and fires if armed, at speed 6 (AC-1..AC-13)';

// Types that stop the simulation when they stand on the field (a game defect, found 2026-11-24):
// each is staged alone at the very end, so the stall costs no other type its verdict.
// GAGAP: Building.setAnimationVisibility reads an ACTIVE anim slot that does not exist, the
// error handler fires and the game stops ticking at the next frame (reproduced alone, E2E_ROSTER_IDS=GAGAP).
// DTRUCK: its blast (DemobombWH, CellSpread=8) reached the FV two lanes away on the tick of the FV's first hit.
// A mind controller takes the dummy of its neighbour, who then has no enemy to shoot (LTNK beside MIND, 2026-12-27).
const LAST = new Set(['GAGAP', 'DTRUCK']);
const alone = (info) => LAST.has(info.id) || info.takesOver;
// Warheads that act without damage and have no field mark here: the Spy's disguise snapshot.
const NO_DAMAGE_WARHEADS = /^snapshot$/i;
const STAGE_ORDER = ['infantry', 'vehicle', 'vehicle-air', 'naval', 'aircraft', 'building', 'building-water'];
const STAGE_LIMITS = { building: { max: 6, maxWidth: 34 }, 'building-water': { max: 6, maxWidth: 34 }, naval: { max: 5 }, aircraft: { max: 10 } };

export async function run({ page, expect, section, log, table }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), SCENE_START_POS);
    const speed = await toSkirmish(page, { map: process.env.E2E_MAP ?? SCENE_MAP });
    log(`  skirmish running at speed 6 (x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    expect(speed.ticksPerSecond === TICKS_PER_SECOND, 'AC-1: the game runs at speed 6 (60 ticks per second)', speed);
    const doc = {
        speed: 6, ticksPerSecond: speed.ticksPerSecond, map: SCENE_MAP, page: ROSTER_PAGE,
        filters: { only: ONLY, side: SIDE, ids: IDS }, rows: [],
    };
    try {
        await body({ page, expect, section, log, table, doc });
    } finally {
        const file = writeVerdicts(doc);
        log(`  wrote ${file} (${doc.rows.length} rows)`);
    }
}

async function body({ page, expect, section, log, table, doc }) {
    await page.evaluate(installRoster, { water: LandType.Water, damage: EventType.InflictDamage, destroy: EventType.ObjectDestroy, zoneAir: ZoneType.Air });
    await revealMap(page);
    // 2026-12-27: in the 270 s of the full run the live bot razed the base, the power went and the game ended.
    const muted = await page.evaluate(() => window.__roster.muteBots());
    expect(muted > 0, 'the bot is silent: it may not attack the cast or the base', { muted });

    const wanted = rosterTypes({ sides: SIDE, ids: IDS });
    const infos = await page.evaluate((rows) => window.__roster.classify(rows), wanted.map((row) => [row.id, row.kind]));
    const byId = new Map(wanted.map((row) => [row.id, row]));
    const classes = new Map();
    for (const info of infos) {
        info.stage = stageClass(info);
        if (ONLY && !ONLY.includes(onlyName(info.stage))) continue;
        if (!classes.has(info.stage)) classes.set(info.stage, []);
        classes.get(info.stage).push(info);
    }
    const staged = [...classes.values()].flat();
    log(`  ${staged.length} types to stage: ${STAGE_ORDER.map((cls) => `${cls} ${classes.get(cls)?.length ?? 0}`).join(', ')}`);
    if (!staged.length) return;

    const placed = await page.evaluate((names) => window.__roster.placeBase(names), BASE);
    log(`  support base ${JSON.stringify(placed)}`);
    await page.waitForTimeout(500);

    // A Slave Miner on a block with ore beyond SlaveMinerShortScan packs up within ten ticks of its build-up and drives
    // to it (SPEC-SLAV-14), so its row read "construction did not finish" (5.5br). Equal scans keep it in place.
    await page.evaluate(() => {
        const general = window.__ra2debug.game.rules.general;
        general.slaveMinerShortScan = general.slaveMinerLongScan;
    });

    // Stage queue: chunks, split further when the map has no block big enough.
    const queue = [];
    for (const cls of STAGE_ORDER) {
        const members = (classes.get(cls) ?? []).filter((info) => !alone(info)).sort((a, b) => a.id.localeCompare(b.id));
        chunk(members, STAGE_LIMITS[cls] ?? {}).forEach((subjects, i) => queue.push({ cls, name: `${cls}-${i + 1}`, subjects }));
    }
    for (const cls of STAGE_ORDER) {
        for (const info of (classes.get(cls) ?? []).filter(alone)) {
            queue.push({ cls, name: `${cls}-alone-${info.id}`, subjects: [info] });
        }
    }
    let marked = false;
    let group = 0;
    while (queue.length) {
        const stage = queue.shift();
        const lay = layout(stage.subjects);
        const mode = stage.cls === 'naval' || stage.cls === 'building-water' ? 'water' : 'land';
        let block = null;
        for (const gap of GAPS) {
            block = await page.evaluate((args) => window.__roster.findBlock(args), { mode, w: lay.w, h: lay.h, gap, buildRows: stage.cls === 'building' ? Math.max(...lay.lanes.map((lane) => lane.h)) : 0 });
            if (block) break;
        }
        if (!block) {
            if (process.env.E2E_ROSTER_DEBUG) {
                const rows = await page.evaluate((args) => window.__roster.probeBlock(args), { x0: 118, y0: 208, w: 30, h: 18 });
                log(`  probe of 118,208 (. buildable, x not, digit = objects):`);
                for (const line of rows) log(`    ${line}`);
            }
            if (stage.subjects.length === 1) {
                log(`  no ${mode} block ${lay.w}x${lay.h} for ${stage.subjects[0].id}`);
                doc.rows.push(row(stage.subjects[0], byId, stage, { reason: `no ${mode} block ${lay.w}x${lay.h} on the map`, verdict: 'unjudged' }));
                continue;
            }
            const half = Math.ceil(stage.subjects.length / 2);
            queue.unshift({ ...stage, name: `${stage.name}b`, subjects: stage.subjects.slice(half) });
            queue.unshift({ ...stage, name: `${stage.name}a`, subjects: stage.subjects.slice(0, half) });
            log(`  no ${mode} block ${lay.w}x${lay.h} for ${stage.name}; split in two`);
            continue;
        }
        // A split adds a group only when the map rejects the larger block.
        group++;
        const heading = `Skirmish roster, group ${group} of ${group + queue.length}: ${GROUP_NAMES[stage.cls]}`;
        const result = await runStage({ page, heading, expect, section, log, table, doc, stage, lay, block, byId, marked });
        marked = result.marked;
        const lost = await page.evaluate(() => window.__roster.baseLost());
        if (lost.length) { expect(false, `the support base stands after ${stage.name}`, lost); break; }
        if (result.stalled) { log(`  the run ends here: ${result.stalled}`); break; }
    }

    // One verdict per staged id (AC-11), and one expectation per type (AC-13: all judged).
    section('verdicts');
    expect(doc.rows.length === staged.length, 'AC-11: one row per staged id', { rows: doc.rows.length, staged: staged.length });
    for (const r of doc.rows) {
        expect(r.verdict !== 'fail', `${r.id} (${r.stage}): ${r.verdict}${r.reason ? ` - ${r.reason}` : ''}`);
    }
    const count = (verdict) => doc.rows.filter((r) => r.verdict === verdict).length;
    log(`  pass ${count('pass')}, fail ${count('fail')}, unjudged ${count('unjudged')}`);
}

const row = (info, byId, stage, extra) => ({
    id: info.id, kind: info.kind, sides: byId.get(info.id)?.sides ?? [], stage: stage.name,
    appear: null, move: null, fire: null, ...extra,
});

const GROUP_NAMES = {
    infantry: 'infantry', vehicle: 'vehicles', 'vehicle-air': 'airborne vehicles',
    naval: 'ships', aircraft: 'aircraft', building: 'buildings', 'building-water': 'water buildings',
};

function showPhase(page, heading, phase) {
    return page.evaluate(text => {
        let box = document.getElementById('roster-caption');
        if (!box) {
            box = document.createElement('div');
            box.id = 'roster-caption';
            box.style.cssText = 'position:fixed;top:8px;left:8px;z-index:2147483647;pointer-events:none;'
                + 'background:rgba(0,0,0,.8);color:white;font:bold 15px/1.35 sans-serif;padding:6px 9px;white-space:pre;';
            document.body.appendChild(box);
        }
        box.textContent = text;
    }, heading + '\n' + phase);
}

function showResults(page, live, targets = []) {
    const labels = live.map(({ name, spawn, row }) => {
        const lines = [name];
        if (row.appear) lines.push(row.appear.ok ? 'appears ok' : 'appears FAIL');
        if (row.move) lines.push({ ok: 'moves ok', na: 'cannot move', fail: 'moves FAIL' }[row.move.state]);
        if (row.fire) lines.push({ ok: 'fires ok', na: 'no weapon', fail: 'fires FAIL', unjudged: 'not judged' }[row.fire.state]);
        if (row.verdict === 'fail' && !lines.some(line => line.endsWith('FAIL'))) lines.push('FAIL');
        return { objectId: spawn.objectId, text: lines.join('\n') };
    });
    for (const objectId of targets) labels.push({ objectId, text: 'target' });
    return setCastLabels(page, labels);
}

async function runStage({ page, heading, expect, section, log, table, doc, stage, lay, block, byId, marked }) {
    const { x0, y0 } = { x0: block.rx, y0: block.ry };
    section(`${stage.name}: ${stage.subjects.map((s) => s.id).join(' ')}`);
    log(`  block ${lay.w}x${lay.h} at ${x0},${y0}, ${block.score} tiles from the start`);
    const spawnArgs = {
        x0, y0,
        subjects: stage.subjects.map((s, i) => ({ id: s.id, kind: s.kind, dx: lay.lanes[i].dx, w: s.w, h: s.h })),
    };
    // The shroud is lifted again for every stage: a placement is refused on a shrouded tile.
    await revealMap(page);
    const spawned = await page.evaluate((args) => window.__roster.spawnSubjects(args), spawnArgs);
    const rows = stage.subjects.map((info, i) => {
        const r = row(info, byId, stage, {});
        if (spawned[i].error) {
            r.verdict = 'fail';
            r.reason = `spawn: ${spawned[i].error}`;
        }
        return r;
    });
    let stalled = null;
    const live = stage.subjects.map((info, i) => ({ info, row: rows[i], spawn: spawned[i], index: i })).filter((s) => !s.spawn.error);
    for (const s of spawned.filter((entry) => entry.error)) log(`  ${s.id}: ${s.error}`);
    if (live.length) {
        const keys = live.map((s) => `s${s.index}`);
        const extraTiles = [{ rx: x0, ry: y0 }, { rx: x0 + lay.w - 1, ry: y0 + lay.h - 1 }];
        const revealed = await revealCast(page, keys, { extraTiles });
        expect(revealed.clear, `AC-3: ${stage.name} every cast member is out of the shroud`, revealed.shrouded);
        let framed = await frameCast(page, keys, { extraTiles });
        // A stage at the map edge: the pan limit pushes it off screen; the free camera (maxZoom above 2) lifts the limit.
        if (!framed.visible) framed = await frameCast(page, keys, { extraTiles, maxZoom: 2.01 });
        log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
        expect(framed.visible, `AC-4: ${stage.name} every cast member is on screen`, { box: framed.box, margin: framed.margin, clampOffset: framed.clampOffset });
        const names = await page.evaluate(keys => {
            const { strings } = window.__ra2debug.gameScreen;
            return keys.map(key => {
                const uiName = window.__e2eCast[key].rules.uiName;
                return uiName && (strings.has(uiName) || /^NOSTR:/i.test(uiName)) ? strings.get(uiName) : null;
            });
        }, keys);
        live.forEach((s, i) => { s.name = names[i] || s.info.id; });
        await showResults(page, live);
        await showPhase(page, heading, '1/3 every unit appears (AC-6)');
        if (!marked) {
            marked = true;
            await markAction(page);
        }
        try {
            await appearPhase({ page, live, log, stage });
            await showResults(page, live);
            await showPhase(page, heading, '2/3 every mobile unit moves 6 cells (AC-7)');
            await movePhase({ page, live, log });
            await showResults(page, live);
            await showPhase(page, heading, '3/3 every armed unit damages its target (AC-8, AC-9)');
            await firePhase({ page, live, log, stage, lay, block });
        } catch (error) {
            // A stalled simulation cannot be driven on: record it against this stage and end the run.
            if (!/simulation stalled/.test(String(error))) throw error;
            stalled = String(error).split('\n')[0];
            log(`  ${stalled}`);
        }
    }
    for (const r of rows) {
        if (stalled && r.verdict !== 'fail') { r.verdict = 'fail'; r.reason = `the game stopped ticking while this stage ran (${stalled})`; } else finish(r);
    }
    if (live.length) {
        await showResults(page, live, live.filter(s => s.dummy).map(s => s.dummy.id));
        await page.waitForTimeout(1000);
        await clearCastLabels(page);
        await page.evaluate(() => document.getElementById('roster-caption')?.remove());
    }
    doc.rows.push(...rows);
    table(`${stage.name}`, rows.map((r) => ({
        id: r.id, appear: r.appear ? `${r.appear.pixels}px/${r.appear.ticks}t` : '-',
        move: r.move ? (r.move.state === 'ok' ? `ok ${r.move.ticks}t` : r.move.state === 'na' ? `n/a ${r.move.key}` : r.move.state) : '-',
        fire: r.fire ? (r.fire.state === 'ok' ? `ok ${r.fire.ticks}t ${r.fire.weapon ?? ''}` : r.fire.state === 'na' ? `n/a ${r.fire.key}` : r.fire.state) : '-',
        verdict: r.verdict, reason: r.reason ?? '',
    })));
    if (stalled) return { marked, stalled };
    // Twice: a refinery's free harvester appears a tick or two after its building goes.
    let removed = await page.evaluate((args) => window.__roster.cleanup(args), { x0, y0, w: lay.w, h: lay.h });
    await page.waitForTimeout(400);
    const again = await page.evaluate((args) => window.__roster.cleanup(args), { x0, y0, w: lay.w, h: lay.h });
    removed = { removed: removed.removed + again.removed, left: again.left };
    log(`  cleanup: ${removed.removed} objects${removed.left.length ? `, left on the block: ${removed.left.join(' ')}` : ''}`);
    await page.waitForTimeout(600);
    return { marked, stalled: null };
}

/** pass / fail / unjudged from the three phase results. */
function finish(r) {
    if (r.verdict === 'fail' && r.reason?.startsWith('spawn')) return;
    const bad = [];
    if (!r.appear?.ok) bad.push(`appear ${r.appear?.pixels ?? 0}px < ${PIXELS}`);
    if (r.move?.state === 'fail') bad.push(`move ${r.move.reason ?? 'did not move'}`);
    if (r.fire?.state === 'fail') bad.push(`fire ${r.fire.reason ?? 'no damage credited'}`);
    if (bad.length) { r.verdict = 'fail'; r.reason = bad.join('; '); return; }
    if (r.fire?.state === 'unjudged') { r.verdict = 'unjudged'; r.reason = r.fire.reason; return; }
    r.verdict = 'pass';
}

async function appearPhase({ page, live, log }) {
    await page.evaluate(() => window.__roster.beginPhase({ move: false }));
    const start = await readTick(page);
    const pending = new Map(live.map((s) => [s.index, s]));
    for (const s of live) s.row.appear = { pixels: 0, ticks: BUDGET.appear, ok: false };
    const result = await untilTick(page, BUDGET.appear, {
        pollMs: POLL_MS,
        each: async () => {
            for (const [index, s] of pending) {
                const probe = await page.evaluate(objectPixelProbe, s.spawn.objectId);
                if (probe.error) { s.row.appear.error = probe.error; continue; }
                s.row.appear.pixels = Math.max(s.row.appear.pixels, probe.pixels);
                if (probe.pixels >= PIXELS) {
                    s.row.appear.ok = true;
                    s.row.appear.ticks = (await readTick(page)) - start;
                    pending.delete(index);
                }
            }
            return pending.size === 0;
        },
    });
    log(`  appear: ${live.length - pending.size}/${live.length} in ${result.ticks} ticks (${(result.ticks / TICKS_PER_SECOND).toFixed(1)} s)`);
}

async function movePhase({ page, live, log }) {
    const movers = [];
    for (const s of live) {
        if (s.info.kind === 'building') s.row.move = { state: 'na', key: 'BuildingTypes' };
        else if (!(s.info.speed > 0)) s.row.move = { state: 'na', key: 'Speed' };
        else movers.push(s);
    }
    if (!movers.length) return;
    await page.evaluate(() => window.__roster.beginPhase({ move: true }));
    const budget = Math.max(...movers.map((s) => budgets(s.info).move));
    for (const s of movers) {
        const from = s.spawn.tile;
        s.to = { rx: from.rx, ry: from.ry + MOVE_CELLS };
        await orderUnitsAtTile(page, [s.spawn.objectId], OrderType.Move, s.to);
    }
    const done = async () => {
        const status = await page.evaluate(() => window.__roster.moveStatus());
        return movers.every((s) => status[s.index].moveTick !== null || !status[s.index].alive);
    };
    const result = await untilTick(page, budget, { pollMs: POLL_MS, each: done });
    const status = await page.evaluate(() => window.__roster.moveStatus());
    for (const s of movers) {
        const now = status[s.index];
        const own = budgets(s.info).move;
        const ok = now.moveTick !== null && now.moveTick <= own;
        s.row.move = {
            state: ok ? 'ok' : 'fail', ticks: now.moveTick, budget: own, dist: now.dist,
            from: s.spawn.tile, to: s.to, at: { rx: now.rx, ry: now.ry },
            ...(ok ? {} : { reason: `moved ${now.dist} cells in ${result.ticks} ticks (budget ${own})` }),
        };
        s.at = { rx: now.rx, ry: now.ry };
    }
    log(`  move: ${movers.filter((s) => s.row.move.state === 'ok').length}/${movers.length} within budget, ${result.ticks} ticks`);
}

// The mark an effect weapon leaves on its dummy, by the warhead flag that makes it. A mark the subject's own
// warhead cannot make came from someone else on the stage; `destroyed` and `unspawned` fit no warhead flag.
// ceiling: a mark says what happened to the dummy, not who did it, so two subjects with the same
// flag in one stage (IVAN and CIVAN for `bomb`; mind controllers stage alone) could pass on each
// other's effect. No instance is reproduced (second review of 5.1b, 2026-11-24). Upgrade path: store
// the controller id (MindControllableTrait.getController) or the bomb's planter with the mark and
// accept it only when that id is the subject's, or never stage two subjects of one flag together.
const MARK_FLAG = { warped: 'temporal', owner: 'mindControl', berserk: 'psychedelic', lifted: 'isLocomotor' };
function ownEffect(s, f) {
    const mark = f.effect?.mark;
    if (!mark) return null;
    const own = mark === 'bomb' ? s.dummy.ivan : (s.dummy.effect ?? []).includes(MARK_FLAG[mark]);
    return own ? f.effect : null;
}

async function firePhase({ page, live, log, stage, lay, block }) {
    const armed = [];
    for (const s of live) {
        // A gattling (YAGGUN) or a WeaponCount type (SREF) has Weapon1.. and no Primary key.
        if (s.info.primary === null && !(s.info.weaponCount > 0)) s.row.fire = { state: 'na', key: 'Primary' };
        else armed.push(s);
    }
    if (!armed.length) return;
    // Buildings finish their buildup first: a defence under construction does not shoot.
    if (armed.some((s) => s.info.kind === 'building')) {
        const ready = await untilTick(page, 600, {
            pollMs: POLL_MS,
            each: async () => Object.values(await page.evaluate(() => window.__roster.moveStatus())).every((m) => m.built),
        });
        log(`  buildings ready after ${ready.ticks} ticks (${ready.stopped ? 'all built' : 'budget out'})`);
    }
    const status = await page.evaluate(() => window.__roster.moveStatus());
    for (const s of armed) {
        if (status[s.index].built) continue;
        s.row.built = false;
        s.row.fire = { state: 'fail', reason: 'construction did not finish within 600 ticks, so the building never started to fire' };
    }
    for (const s of armed.filter((member) => !member.row.fire)) {
        s.at = status[s.index].alive ? { rx: status[s.index].rx, ry: status[s.index].ry } : s.spawn.tile;
        s.d = dummyDistance(s.spawn.range, s.spawn.minRange);
    }
    // Dummies: the first class the engine's own weapon test accepts, tried in order.
    const bottom = block.ry + lay.h - 1;
    const remaining = new Set(armed.filter((s) => !s.row.fire));
    for (const cls of dummyClasses(stage.cls)) {
        if (!remaining.size) break;
        const group = [...remaining];
        const targets = group.map((s) => ({
            index: s.index, rx: s.at.rx, ry: Math.min(bottom, s.at.ry + s.d + (s.info.kind === 'building' ? s.info.h - 1 : 0)),
        }));
        const spawned = await page.evaluate((args) => window.__roster.spawnDummies(args), { cls, targets });
        const targetsOnField = [...armed.filter(s => s.dummy).map(s => s.dummy.id), ...spawned.filter(d => d.id).map(d => d.id)];
        await showResults(page, live, targetsOnField);
        if (cls === 'air') {
            const cells = spawned.filter((d) => d.id).map((d) => ({ id: d.id, rx: d.rx, ry: d.ry + 2 }));
            const lift = await page.evaluate((args) => window.__roster.liftDummies(args), { cells, order: OrderType.Move });
            if (lift.error) log(`  air dummy: ${lift.error}`);
            else {
                // The order is repeated halfway: one dummy in six did not leave the ground within 240 ticks.
                let again = false;
                const start = await readTick(page);
                await untilTick(page, 600, {
                    pollMs: POLL_MS,
                    each: async () => {
                        const held = await page.evaluate(() => window.__roster.airStatus());
                        if (held.every((d) => d.air)) return true;
                        if (!again && (await readTick(page)) - start > 240) {
                            again = true;
                            for (const d of held) await page.evaluate((args) => window.__roster.liftDummies(args), { cells: cells.filter((c) => c.id === d.id), order: OrderType.Move });
                        }
                        return false;
                    },
                });
            }
            const held = await page.evaluate(() => window.__roster.holdAirDummies());
            log(`  air dummies: ${JSON.stringify(held)}`);
        }
        for (const d of spawned) {
            const s = group.find((member) => member.index === d.index);
            if (!d.id) { s.tried = [...(s.tried ?? []), `${cls}: ${d.error}`]; continue; }
            const verdict = await page.evaluate((args) => window.__roster.testDummy(args), { index: d.index, dummyId: d.id });
            if (verdict.weapon) {
                // A blocked lane can shift the dummy away from its requested cell.
                const front = s.at.ry + (s.info.kind === 'building' ? s.info.h - 1 : 0);
                s.d = Math.hypot(d.rx - s.at.rx, d.ry - front);
                s.dummy = { ...verdict, cls, id: d.id };
                remaining.delete(s);
            } else {
                s.tried = [...(s.tried ?? []), `${cls}: weapon test refuses${verdict.error ? ` (${verdict.error})` : ''}`];
                await page.evaluate((args) => window.__roster.dropDummy(args), { dummyId: d.id });
            }
        }
    }
    for (const s of remaining) {
        const flags = s.spawn.primary?.flags ?? [];
        s.row.fire = s.info.garrison
            ? { state: 'unjudged', reason: 'a CanBeOccupied building fires only with an occupant', tried: s.tried }
            : flags.length
                ? { state: 'unjudged', reason: `effect weapon (${flags.join(', ')}, warhead ${s.spawn.primary.warhead}) has no target among the dummies`, tried: s.tried }
                : { state: 'fail', reason: `no dummy class passes the engine's weapon test (${(s.tried ?? []).join('; ')})`, tried: s.tried };
    }
    const shooters = armed.filter((s) => s.dummy);
    if (!shooters.length) return;
    // A teleporter (CCOMAND, CLEG) is still warping in after the move stage's chrono jump:
    // ChronoLocomotor sets warpedOutTrait for distance / ChronoDistanceFactor ticks (6 cells:
    // 32 ticks), and OrderUnitsAction drops any order to a warped-out unit. CLEG hid the dropped
    // order by acquiring its dummy on its own; CCOMAND's 1% weapon may not acquire, so its fire
    // stage saw nothing (yr-chrono-commando-attack-heavy-armor). Order only materialised shooters.
    const shooterIds = shooters.map((s) => s.spawn.objectId);
    const warpIn = await untilTick(page, 300, {
        pollMs: POLL_MS,
        // World.getObjectById throws on an unknown id: a shooter that is gone does not wait.
        each: () => page.evaluate((ids) => {
            const game = window.__ra2debug.game;
            return ids.every((id) => !game.getWorld().hasObjectId(id) ||
                !game.getObjectById(id).warpedOutTrait?.isActive());
        }, shooterIds),
    });
    if (!warpIn.stopped) log(`  warning: a shooter is still warped out after ${warpIn.ticks} ticks`);
    else log(`  shooters warped in after ${warpIn.ticks} ticks`);
    await page.evaluate(() => window.__roster.beginPhase({ move: false }));
    for (const s of shooters) await orderUnits(page, [s.spawn.objectId], OrderType.Attack, s.dummy.id);
    const budget = Math.max(...shooters.map((s) => budgets(s.info).fire));
    const result = await untilTick(page, budget, {
        pollMs: POLL_MS,
        each: async () => {
            const fire = await page.evaluate(() => window.__roster.fireStatus());
            return shooters.every((s) => fire[s.index].own > 0 || ownEffect(s, fire[s.index]) || !fire[s.index].alive);
        },
    });
    const fire = await page.evaluate(() => window.__roster.fireStatus());
    for (const s of shooters) {
        const f = fire[s.index];
        const own = budgets(s.info).fire;
        const base = { dummy: s.dummy.cls, weapon: s.dummy.weapon, range: s.spawn.range, distance: s.d, budget: own };
        const effect = ownEffect(s, f);
        const foreign = f.effect && !effect ? { ignoredMark: f.effect.mark } : {};
        if (f.own > 0 && f.firstTick <= own) {
            s.row.fire = { state: 'ok', ...base, ticks: f.firstTick, from: f.from, fromName: f.fromName, hits: f.own };
        } else if (f.own > 0) {
            s.row.fire = { state: 'fail', ...base, reason: `first damage at tick ${f.firstTick}, budget ${own}`, ticks: f.firstTick, hits: f.own };
        } else if (effect && effect.tick <= own) {
            s.row.fire = { state: 'ok', ...base, ticks: effect.tick, effect: effect.mark };
        } else if (effect) {
            s.row.fire = { state: 'fail', ...base, reason: `effect ${effect.mark} at tick ${effect.tick}, budget ${own}`, ticks: effect.tick, effect: effect.mark };
        } else if (s.dummy.effect?.length || s.dummy.heal || s.dummy.ivan || NO_DAMAGE_WARHEADS.test(s.dummy.warhead ?? '')) {
            s.row.fire = {
                state: 'unjudged', ...base,
                reason: `effect weapon (${[...(s.dummy.effect ?? []), s.dummy.heal ? 'heal' : null, s.dummy.ivan ? 'bomb' : null, NO_DAMAGE_WARHEADS.test(s.dummy.warhead ?? '') ? s.dummy.warhead : null].filter(Boolean).join(', ')}) left no mark on the dummy`,
                anyHits: f.any, ...foreign,
            };
        } else {
            s.row.fire = { state: 'fail', ...base, reason: `no InflictDamage credited to ${s.info.id} on its dummy in ${result.ticks} ticks (any dummy: ${f.any})`, anyHits: f.any, tasks: f.tasks, ...foreign };
        }
    }
    log(`  fire: ${shooters.filter((s) => s.row.fire.state === 'ok').length}/${shooters.length} credited, ${result.ticks} ticks`);
}
