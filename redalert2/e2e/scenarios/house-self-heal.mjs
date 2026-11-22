// Tech Hospital / Tech Machine Shop house-wide heal, and the per-object
// SelfHealing= heal, in an assembled game (task yr-house-self-heal; SPEC-SHEAL-*).
//
// Grouped scenario: one map, one cast, every behaviour the setup reaches.
//
//   AC-5  nothing captured -> the army (Conscripts, Rhinos, an Orca) takes no
//         house heal, though enemy-owned CATHOSP / CAMACH stand on the field
//   AC-6  a SelfHealing=yes unit (Boris) heals one HP, only on ticks divisible
//         by trunc(RepairRate x 900) = 14 (lockstep, global frame modulo)
//   AC-2  one captured Tech Hospital -> every Conscript +SelfHealInfantryAmount
//         on ticks divisible by SelfHealInfantryFrames, far from the building;
//         one captured Tech Machine Shop -> every Rhino +SelfHealUnitAmount on
//         ticks divisible by SelfHealUnitFrames
//   AC-3  a second hospital / shop -> double step
//   AC-4  an aircraft is healed by neither building
//
// The numbers are read from the running rules, not typed in. The tick of every
// hit-point change is recorded inside the page by wrapping game.update, so
// "divisible by" is decided per tick, not per sampled poll.
import {
    ObjectType, spawnCast, spawnOnTile, castSelect, markAction,
    revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'A captured Tech Hospital / Machine Shop heals the whole army on the retail cadence; SelfHealing= units heal in lockstep';

const POLL_MS = 100;

const waitUntilTick = async (page, tick) => {
    for (let i = 0; i < 1200; i++) {
        const now = await page.evaluate(() => window.__ra2debug.game.currentTick);
        if (now >= tick) return now;
        await page.waitForTimeout(POLL_MS);
    }
    throw new Error(`the game never reached tick ${tick}`);
};

/** Wrap game.update so every hit-point change is logged with the tick that made it. */
const installRecorder = (page, keys) => page.evaluate((names) => {
    const game = window.__ra2debug.game;
    const cast = window.__e2eCast;
    const tracked = [];
    for (const key of names) {
        const member = cast[key];
        (Array.isArray(member) ? member : [member]).forEach((unit, idx) => {
            tracked.push({ key, idx, unit, last: unit.healthTrait.getHitPoints() });
        });
    }
    const rec = { log: [], tracked };
    const original = game.update.bind(game);
    game.update = () => {
        const tick = game.currentTick;
        original();
        for (const row of rec.tracked) {
            const hp = row.unit.isSpawned && !row.unit.isDestroyed ? row.unit.healthTrait.getHitPoints() : 0;
            if (hp !== row.last) {
                rec.log.push({ tick, key: row.key, idx: row.idx, delta: hp - row.last });
                row.last = hp;
            }
        }
    };
    window.__hsh = rec;
    return { tick: game.currentTick };
}, keys);

/** The recorded log, copied across the bridge (the tracked units stay in the page). */
const readLog = (page) => page.evaluate(() => window.__hsh.log.slice());

/** Set hit points of a cast key (every member) without the recorder seeing a delta. */
const setHp = (page, key, hp) => page.evaluate(([name, value]) => {
    const member = window.__e2eCast[name];
    const rec = window.__hsh;
    (Array.isArray(member) ? member : [member]).forEach((unit) => {
        unit.healthTrait.setHitPoints(value);
        const row = rec.tracked.find((r) => r.unit === unit);
        if (row) row.last = unit.healthTrait.getHitPoints();
    });
    return true;
}, [key, hp]);

const hpOf = (page, key) => page.evaluate((name) => {
    const member = window.__e2eCast[name];
    return (Array.isArray(member) ? member : [member]).map((unit) => unit.healthTrait.getHitPoints());
}, key);

/** Hand cast members to the local player, as a capture does. */
const capture = (page, keys) => page.evaluate((names) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    for (const name of names) {
        game.changeObjectOwner(window.__e2eCast[name], debug.localPlayer);
    }
    return { tick: game.currentTick, owners: names.map((n) => window.__e2eCast[n].owner.name) };
}, keys);

const readRules = (page) => page.evaluate(() => {
    const g = window.__ra2debug.game.rules.general;
    return {
        infFrames: g.selfHealInfantryFrames, infAmount: g.selfHealInfantryAmount,
        unitFrames: g.selfHealUnitFrames, unitAmount: g.selfHealUnitAmount,
        repairRate: g.repair.repairRate,
    };
});

const entries = (log, key, from, to) => log.filter((e) => e.key === key && e.tick >= from && e.tick < to);
/** How many multiples of `period` lie in [from, to). */
const multiples = (period, from, to) => Math.floor((to - 1) / period) - Math.floor((from - 1) / period);
const sec = (ticks) => `${ticks} ticks (~${(ticks / 60).toFixed(1)} s at 60 ticks/s, speed 6)`;

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    const rules = await readRules(page);
    const { infFrames, infAmount, unitFrames, unitAmount } = rules;
    const period = Math.trunc(rules.repairRate * 900);
    log(`  rules ${JSON.stringify(rules)} -> self-heal period ${period}`);

    // The start position is random and the playfield is a rotated rectangle,
    // so the scene is mirrored toward the side of the MCV where every offset
    // used below (nudges of up to 2 tiles included) lands on a real tile.
    const anchor = await page.evaluate(() => {
        const game = window.__ra2debug.game;
        const first = window.__ra2debug.localPlayer.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned);
        const offsets = [[2, 6], [4, 6], [2, 8], [4, 8], [6, 7], [3, 10], [-8, 5], [-8, 9], [12, 5], [12, 9]];
        const fits = (sx, sy) => offsets.every(([dx, dy]) => [-2, 0, 2].every((n) =>
            game.map.tiles.getByMapCoords(first.tile.rx + (dx + n) * sx, first.tile.ry + (dy + n) * sy)));
        const combo = [[1, 1], [1, -1], [-1, 1], [-1, -1]].find(([sx, sy]) => fits(sx, sy));
        return { rx: first.tile.rx, ry: first.tile.ry, sx: combo ? combo[0] : null, sy: combo ? combo[1] : null };
    });
    expect(anchor.sx !== null, 'a mirror of the scene fits on the map around the MCV', anchor);
    const { sx, sy } = anchor;
    log(`  anchor ${JSON.stringify(anchor)}`);

    // The army stands in the middle; the buildings are well away from it on
    // both sides, so no unit is anywhere near the building that heals it.
    const at = (dx, dy) => [dx * sx, dy * sy];
    const cast = await spawnCast(page, {
        conscripts: [['E2', ObjectType.Infantry, ...at(2, 6)], ['E2', ObjectType.Infantry, ...at(3, 6)], ['E2', ObjectType.Infantry, ...at(4, 6)]],
        rhinos: [['HTNK', ObjectType.Vehicle, ...at(2, 8)], ['HTNK', ObjectType.Vehicle, ...at(4, 8)]],
        boris: ['BORIS', ObjectType.Infantry, ...at(6, 7)],
        orca: ['ORCA', ObjectType.Aircraft, ...at(3, 10)],
    }, { freeze: ['conscripts', 'rhinos', 'boris', 'orca'] });
    log(`  cast ${JSON.stringify(cast)}`);

    // Four enemy-owned buildings, registered as cast members so they are
    // revealed and framed with the rest. A site that does not take the
    // building (terrain) is nudged by a tile or two before the run gives up.
    const sites = {
        hospital1: ['CATHOSP', -8, 5], hospital2: ['CATHOSP', -8, 9],
        shop1: ['CAMACH', 12, 5], shop2: ['CAMACH', 12, 9],
    };
    const nudges = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]];
    const placed = {};
    for (const [key, [name, dx, dy]] of Object.entries(sites)) {
        let out = { error: 'no site tried' };
        for (const [nx, ny] of nudges) {
            out = await spawnOnTile(page, name, ObjectType.Building,
                { rx: anchor.rx + (dx + nx) * sx, ry: anchor.ry + (dy + ny) * sy }, { house: 'enemy' });
            if (!out.error) break;
        }
        expect(!out.error, `${key} (${name}) is placed for the enemy`, out);
        placed[key] = out.id;
    }
    await page.evaluate((ids) => {
        const game = window.__ra2debug.game;
        for (const [key, id] of Object.entries(ids)) window.__e2eCast[key] = game.getObjectById(id);
    }, placed);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen', framed);
    expect(framed.shrouded.length === 0, 'and nobody is left in the black at framing time', framed);

    await castSelect(page, ['conscripts', 'rhinos', 'boris', 'orca']);
    await markAction(page, {
        caption: 'house-self-heal\nthe Tech Hospital / Machine Shop heal and the SelfHealing= heal (AC-2..AC-6)',
    });

    // Damage everything and start the per-tick recorder.
    await page.evaluate(() => {
        const c = window.__e2eCast;
        for (const unit of c.conscripts) unit.healthTrait.setHitPoints(25);
        for (const unit of c.rhinos) unit.healthTrait.setHitPoints(100);
        c.boris.healthTrait.setHitPoints(100);
        c.orca.healthTrait.setHitPoints(100);
    });
    const start = await installRecorder(page, ['conscripts', 'rhinos', 'boris', 'orca']);
    log(`  damaged start from tick ${start.tick}: ${JSON.stringify({
        conscripts: await hpOf(page, 'conscripts'), rhinos: await hpOf(page, 'rhinos'),
        boris: await hpOf(page, 'boris'), orca: await hpOf(page, 'orca'),
    })}`);

    // ---- behaviour a: nothing captured --------------------------------
    await caption(page, 'house-self-heal\nAC-5: no hospital or shop captured -> the army takes no house heal');
    await waitUntilTick(page, start.tick + 300);
    const cap1 = await capture(page, ['hospital1', 'shop1']);
    const log1 = await readLog(page);
    section('AC-5: before any capture');
    log(`  window ${sec(cap1.tick - start.tick)}`);
    for (const key of ['conscripts', 'rhinos', 'orca']) {
        const rows = entries(log1, key, start.tick, cap1.tick);
        expect(rows.length === 0,
            `${key}: no hit-point change before the capture (enemy-owned CATHOSP/CAMACH stand on the field)`, rows);
    }

    // ---- behaviour c: SelfHealing= lockstep ----------------------------
    section('AC-6: SelfHealing= is a global modulo of trunc(RepairRate x 900)');
    await caption(page, `house-self-heal\nAC-6: Boris (SelfHealing=yes) +1 HP only on ticks divisible by ${period}`);
    const boris = entries(log1, 'boris', start.tick, cap1.tick);
    const expectedBoris = multiples(period, start.tick, cap1.tick);
    table('  boris heal ticks', boris.map((e) => ({ tick: e.tick, delta: e.delta, mod: e.tick % period })));
    expect(boris.length === expectedBoris && boris.length > 0,
        `Boris healed exactly once per multiple of ${period} in the window`,
        { healed: boris.length, expectedBoris });
    expect(boris.every((e) => e.delta === 1), 'each step is exactly 1 HP', boris.map((e) => e.delta));
    expect(boris.every((e) => e.tick % period === 0),
        `every heal tick is divisible by ${period}`, boris.map((e) => e.tick));

    // ---- behaviour b: one hospital and one shop captured ----------------
    await caption(page, `house-self-heal\nAC-2: Tech Hospital + Machine Shop captured: infantry +${infAmount} every ${infFrames}, tanks +${unitAmount} every ${unitFrames}`);
    section('AC-2 / AC-4: one hospital and one shop captured');
    expect(cap1.owners.every((n) => n === cap1.owners[0]), 'both buildings changed hands to the local house', cap1);
    const win2To = cap1.tick + Math.max(infFrames * 4, unitFrames * 3) + 10;
    await waitUntilTick(page, win2To + 2);
    const cap2 = await capture(page, ['hospital2', 'shop2']);
    const log2 = await readLog(page);
    const end2 = Math.min(win2To, cap2.tick);
    log(`  window ${sec(end2 - cap1.tick)}`);
    const conscripts2 = entries(log2, 'conscripts', cap1.tick, end2);
    const rhinos2 = entries(log2, 'rhinos', cap1.tick, end2);
    table('  conscript steps', conscripts2.map((e) => ({ tick: e.tick, who: e.idx, delta: e.delta, mod: e.tick % infFrames })));
    table('  rhino steps', rhinos2.map((e) => ({ tick: e.tick, who: e.idx, delta: e.delta, mod: e.tick % unitFrames })));
    expect(conscripts2.length === 3 * multiples(infFrames, cap1.tick, end2) && conscripts2.length > 0,
        `every Conscript healed once per multiple of ${infFrames}`,
        { steps: conscripts2.length, expected: 3 * multiples(infFrames, cap1.tick, end2) });
    expect(conscripts2.every((e) => e.delta === infAmount),
        `each infantry step is exactly SelfHealInfantryAmount = ${infAmount}`, conscripts2.map((e) => e.delta));
    expect(conscripts2.every((e) => e.tick % infFrames === 0),
        `infantry steps land only on ticks divisible by ${infFrames}`, conscripts2.map((e) => e.tick));
    expect(rhinos2.length === 2 * multiples(unitFrames, cap1.tick, end2) && rhinos2.length > 0,
        `every Rhino healed once per multiple of ${unitFrames}`,
        { steps: rhinos2.length, expected: 2 * multiples(unitFrames, cap1.tick, end2) });
    expect(rhinos2.every((e) => e.delta === unitAmount),
        `each vehicle step is exactly SelfHealUnitAmount = ${unitAmount}`, rhinos2.map((e) => e.delta));
    expect(rhinos2.every((e) => e.tick % unitFrames === 0),
        `vehicle steps land only on ticks divisible by ${unitFrames}`, rhinos2.map((e) => e.tick));
    const dist = await page.evaluate(() => {
        const c = window.__e2eCast;
        const d = (a, b) => Math.max(Math.abs(a.tile.rx - b.tile.rx), Math.abs(a.tile.ry - b.tile.ry));
        return {
            conscriptToHospital: Math.min(...c.conscripts.map((u) => d(u, c.hospital1))),
            rhinoToShop: Math.min(...c.rhinos.map((u) => d(u, c.shop1))),
        };
    });
    expect(dist.conscriptToHospital >= 8 && dist.rhinoToShop >= 8,
        'the healed units stand at least 8 tiles from the building (the heal is house-wide)', dist);
    expect(entries(log2, 'orca', cap1.tick, end2).length === 0,
        'AC-4: the Orca (aircraft) is healed by neither building', await hpOf(page, 'orca'));

    // ---- behaviour b2: a second hospital and shop ----------------------
    await caption(page, `house-self-heal\nAC-3: two hospitals and two shops: double step (+${2 * infAmount} / +${2 * unitAmount})`);
    section('AC-3: two of each');
    await setHp(page, 'conscripts', 5);
    await setHp(page, 'rhinos', 50);
    const win3From = await page.evaluate(() => window.__ra2debug.game.currentTick);
    const win3To = win3From + 110;
    await waitUntilTick(page, win3To + 2);
    const log3 = await readLog(page);
    log(`  window ${sec(win3To - win3From)}`);
    const conscripts3 = entries(log3, 'conscripts', win3From, win3To);
    const rhinos3 = entries(log3, 'rhinos', win3From, win3To);
    table('  conscript steps', conscripts3.map((e) => ({ tick: e.tick, who: e.idx, delta: e.delta, mod: e.tick % infFrames })));
    table('  rhino steps', rhinos3.map((e) => ({ tick: e.tick, who: e.idx, delta: e.delta, mod: e.tick % unitFrames })));
    expect(conscripts3.length === 3 * multiples(infFrames, win3From, win3To) && conscripts3.length > 0,
        'every Conscript healed once per cadence tick',
        { steps: conscripts3.length, expected: 3 * multiples(infFrames, win3From, win3To) });
    expect(conscripts3.every((e) => e.delta === 2 * infAmount && e.tick % infFrames === 0),
        `two hospitals: every infantry step is ${2 * infAmount}, on a multiple of ${infFrames}`,
        conscripts3.map((e) => [e.tick, e.delta]));
    expect(rhinos3.length === 2 * multiples(unitFrames, win3From, win3To) && rhinos3.length > 0,
        'every Rhino healed once per cadence tick',
        { steps: rhinos3.length, expected: 2 * multiples(unitFrames, win3From, win3To) });
    expect(rhinos3.every((e) => e.delta === 2 * unitAmount && e.tick % unitFrames === 0),
        `two shops: every vehicle step is ${2 * unitAmount}, on a multiple of ${unitFrames}`,
        rhinos3.map((e) => [e.tick, e.delta]));
    expect(entries(log3, 'orca', start.tick, win3To).length === 0,
        'the Orca was never healed in the whole run', await hpOf(page, 'orca'));

    await caption(page, 'Done: AC-2..AC-6 held in an assembled game at speed 6');
    log(`  whole run: ${sec(win3To - start.tick)}`);
}
