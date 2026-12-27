// How far an idle unit reaches out for a target, measured live -- task
// yr-auto-acquire-range, SPEC-TGT-17/18. Grouped: one corridor, one fixed
// view, three phases.
//
// Retail: the periodic scan in TechnoClass::Update 0x6F9E50 passes
// ThreatType::Range to TargetAndEstimateDamage 0x709820, so a unit with no
// GuardRange gets GetGuardRange(0) == 0 and CanAutoTargetObject 0x6F7CA0
// falls through to IsCloseEnough: the idle reach is the weapon range. The scan
// re-arms every NormalTargetingDelay (27) + 0..2 frames. Area guard
// (FootClass::Mission_AreaGuard 0x4D6AA0) scans GetGuardRange(1) 0x707E60:
// GuardRange, or the longer weapon slot when the type sets none, doubled and
// capped at 4096 leptons (16 tiles), every GuardAreaTargetingDelay (36) + 0..2.
//
// Phase 1 (AC-6) -- a Grizzly (105mm Range=5) with no guard mode: reach 5.
// Phase 2 (AC-1) -- the same Grizzly on area guard: reach min(16, 2 x 5) = 10.
// Phase 3 (AC-2) -- a Brute (Punch Range=1.4, GuardRange=2) on area guard:
//   reach 2 x 2 = 4, where the weapon range alone would give 2.8.
// Plus the radius the engine computes for MTNK, BRUTE and V3 (GuardRange=9:
// 18, capped to 16), read from the live rules (AC-1, AC-2).
//
// The hostile stand-in is frozen (no move, no fire), so a row measures the
// scan alone. Each row waits WINDOW_TICKS sim ticks -- more than two scan
// periods at speed 6 (60 ticks/s) -- and reports the tick it engaged at.
import { installProbe, stageCorridor } from '../lib/targeting.mjs';
import { caption, frameCast, markAction, revealCast } from '../lib/game.mjs';

export const description =
    'Auto-acquire reach: an idle Grizzly engages out to its weapon range (5), on area guard out to '
    + 'twice it (10); a Brute on area guard scans twice its GuardRange (4)';

const CORRIDOR = 14;
const WINDOW_TICKS = Number(process.env.E2E_ACQUIRE_WINDOW_TICKS ?? 90); // at least two scan periods (27-38 ticks)
const MAX_GUARD_TILES = 16;

const PHASES = [
    { ac: 'AC-6', unit: 'MTNK', guard: false, reach: 5, distances: [4, 5, 6, 8], what: 'idle Grizzly, no guard mode' },
    { ac: 'AC-1', unit: 'MTNK', guard: true, reach: 10, distances: [8, 10, 11, 13], what: 'Grizzly on area guard' },
    { ac: 'AC-2', unit: 'BRUTE', guard: true, reach: 4, distances: [3, 4, 5], what: 'Brute on area guard (GuardRange=2)' },
];

/** One row: spawn ours at +0 and a frozen hostile at +d; did ours engage within the window? */
const sweep = (page, corridor, unit, guard, distance, windowTicks) =>
    page.evaluate(async ([rx, ry, name, onGuard, d, limit]) => {
        const api = window.__aq;
        const mine = api.spawn(name, api.me, rx, ry);
        if (onGuard) {
            mine.guardMode = true;
            mine.guardArea = { tile: mine.tile, onBridge: false };
        }
        // Sub-cell 3 shifts infantry 1/4 tile west, putting d=3,4 inside four tiles of the guard tile centre and d=5 outside.
        const foe = api.spawn(name, api.enemy, rx + d, ry, 3);
        const offset = foe.position.getTileOffset();
        const guardLeptons = Number(Math.hypot(d * 256 + offset.x - 128, offset.y - 128).toFixed(2));
        api.freeze(foe);
        api.cast({ mine, foe });
        const t0 = api.tick();
        let engagedTick = null;
        let acquiredAt = null;
        while (api.tick() - t0 < limit && engagedTick === null) {
            await api.sleep(50);
            if (api.engaged(mine)) {
                engagedTick = api.tick() - t0;
                acquiredAt = api.dist(mine, foe);
            }
        }
        const out = {
            guardLeptons, engagedTick, acquiredAt,
            targetIsFoe: mine.attackTrait.currentTarget?.obj === foe || null,
            range: mine.primaryWeapon?.range, guardRange: mine.rules.guardRange,
            scanRange: mine.armedTrait.computeGuardScanRange(),
        };
        api.kill(mine);
        api.kill(foe);
        return out;
    }, [corridor.rx, corridor.ry, unit, guard, distance, windowTicks]);

/** The area-guard radius the engine computes for a type, from the live rules. */
const scanRadius = (page, corridor, name) => page.evaluate(([rx, ry, type]) => {
    const api = window.__aq;
    const unit = api.spawn(type, api.me, rx, ry);
    const weapons = [unit.primaryWeapon, unit.secondaryWeapon].filter(Boolean).map((w) => w.range);
    const out = { type, guardRange: unit.rules.guardRange, weapons, scanRange: unit.armedTrait.computeGuardScanRange() };
    api.kill(unit);
    return out;
}, [corridor.rx, corridor.ry, name]);

// Sim ticks per wall second at the running speed (GameSpeed x 15), read once from the page.
let ticksPerSecond = 60;
const seconds = (ticks) => (ticks === null ? null : +(ticks / ticksPerSecond).toFixed(2));

export async function run({ page, expect, table, section, log }) {
    const corridor = await installProbe(page, CORRIDOR);
    ticksPerSecond = await page.evaluate(() => window.__ra2debug.game.speed.value * 15);
    log(`  sim rate ${ticksPerSecond} ticks/s`);
    log(`  free corridor at ${corridor.rx},${corridor.ry} (+0..+${CORRIDOR}), height ${corridor.height}; hostile house ${corridor.enemy}`);

    const staged = await stageCorridor(page, corridor, CORRIDOR, { revealCast, frameCast });
    log(`  framed: zoom ${staged.frame.zoom.got}, box ${JSON.stringify(staged.frame.box)}, `
        + `visible ${staged.frame.visible}, shrouded ${staged.reveal.shrouded.length}`);
    expect(staged.reveal.clear, 'the whole corridor is out of the shroud', { shrouded: staged.reveal.shrouded });
    expect(staged.frame.visible, 'the whole corridor is in the viewport', staged.frame);
    await markAction(page, { caption: 'guard-acquire-range: how far an idle unit acquires\nspeed 6, hostile frozen at +d tiles' });

    const rows = [];
    for (const phase of PHASES) {
        section(`${phase.ac} -- ${phase.what}: expected reach ${phase.reach}`);
        for (const d of phase.distances) {
            const want = d <= phase.reach ? 'engages' : 'ignores';
            await caption(page, `${phase.ac}: ${phase.what}, hostile at ${d} tiles\nexpect: ${want} (reach ${phase.reach})`);
            const row = await sweep(page, corridor, phase.unit, phase.guard, d, WINDOW_TICKS);
            rows.push({ ac: phase.ac, unit: phase.unit, guard: phase.guard, reach: phase.reach, d, ...row, engagedS: seconds(row.engagedTick) });
        }
    }
    table('  sweeps', rows, ['ac', 'unit', 'guard', 'd', 'guardLeptons', 'reach', 'engagedTick', 'engagedS', 'acquiredAt', 'range', 'guardRange', 'scanRange']);

    section('area-guard radius from the live rules (AC-1, AC-2)');
    await caption(page, 'AC-1 AC-2: area-guard radius = min(16, 2 x (GuardRange or longest weapon))');
    const radii = [];
    for (const type of ['MTNK', 'BRUTE', 'V3']) radii.push(await scanRadius(page, corridor, type));
    table('  radii', radii, ['type', 'guardRange', 'weapons', 'scanRange']);
    await caption(page, 'guard-acquire-range: done');

    section('expectations');
    for (const row of rows) {
        const want = row.d <= row.reach;
        expect((row.engagedTick !== null) === want,
            `${row.ac}: ${row.unit}${row.guard ? ' on area guard' : ' idle'} d=${row.d} ${want ? 'engages' : 'ignores'} (reach ${row.reach})`,
            { engagedTick: row.engagedTick, acquiredAt: row.acquiredAt, scanRange: row.scanRange });
    }
    const idle = rows.find((row) => row.ac === 'AC-6');
    expect(idle.range === 5, 'AC-6: the idle reach under test is the Grizzly weapon range (105mm Range=5)', { range: idle.range });
    for (const radius of radii) {
        const base = radius.guardRange || Math.max(...radius.weapons);
        const want = Math.min(MAX_GUARD_TILES, 2 * base);
        expect(radius.scanRange === want,
            `${radius.guardRange ? 'AC-2' : 'AC-1'}: ${radius.type} area-guard radius is min(16, 2 x ${base}) = ${want}`,
            radius);
    }
}
