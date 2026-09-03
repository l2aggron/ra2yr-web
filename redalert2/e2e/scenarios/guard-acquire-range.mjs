// How far an idle unit reaches out for a target, measured live (SPEC-TGT-17/18).
//
// Retail: the periodic scan in TechnoClass::Update 0x6F9E50 passes
// ThreatType::Range, so a plain-guard unit with no GuardRange gets
// GetGuardRange(0) == 0 and CanAutoTargetObject 0x6F7CA0 falls through to the
// weapon-range test. Area guard (FootClass::Mission_AreaGuard 0x4D6AA0) passes
// ThreatType::Area, which is GetGuardRange(1) 0x707E60 -- the weapon range
// doubled and capped at 4096 leptons (16 tiles).
//
// A Grizzly (MTNK) fires 90mm at Range=5, so: idle reach 5, area-guard reach 10.
import { installProbe } from '../lib/targeting.mjs';

export const description =
    'Auto-acquire reach: an idle Grizzly engages out to its weapon range, on area guard out to twice it';

const UNIT = 'MTNK';
const IDLE_REACH = 5;    // = the 90mm weapon range
const GUARD_REACH = 10;  // = min(16, 2 x 5)

/**
 * Spawn a hostile at exactly `distance` tiles and report whether `guard` mode
 * engages it. The whole sweep runs in the page: 25 polls of 200 ms across the
 * bridge would measure the bridge.
 */
const sweep = (page, corridor, unit, guard, distance) =>
    page.evaluate(async ([rx, ry, name, onGuard, d]) => {
        const api = window.__aq;
        const mine = api.spawn(name, api.me, rx, ry);
        if (onGuard) {
            mine.guardMode = true;
            mine.guardArea = { tile: mine.tile, onBridge: false };
        }
        const foe = api.spawn(name, api.enemy, rx + d, ry);
        let acquiredAt = null;
        for (let i = 0; i < 25 && acquiredAt === null; i++) {
            await api.sleep(200);
            if (api.engaged(mine)) acquiredAt = api.dist(mine, foe);
        }
        const scanRange = mine.armedTrait.computeGuardScanRange();
        api.kill(mine);
        api.kill(foe);
        return { acquiredAt, scanRange };
    }, [corridor.rx, corridor.ry, unit, guard, distance]);

export async function run({ page, expect, table, section, log }) {
    const corridor = await installProbe(page, 20);
    log(`  free corridor at ${corridor.rx},${corridor.ry}; hostile house ${corridor.enemy}`);

    const rows = [];
    section(`${UNIT} idle (no guard mode): expected reach ${IDLE_REACH}`);
    for (const d of [IDLE_REACH - 1, IDLE_REACH, IDLE_REACH + 1, IDLE_REACH + 3]) {
        const { acquiredAt, scanRange } = await sweep(page, corridor, UNIT, false, d);
        rows.push({ mode: 'idle', d, engaged: acquiredAt !== null, acquiredAt, scanRange });
    }
    section(`${UNIT} on area guard: expected reach ${GUARD_REACH}`);
    for (const d of [GUARD_REACH, GUARD_REACH - 2, GUARD_REACH + 1, GUARD_REACH + 3]) {
        const { acquiredAt, scanRange } = await sweep(page, corridor, UNIT, true, d);
        rows.push({ mode: 'guard', d, engaged: acquiredAt !== null, acquiredAt, scanRange });
    }
    table('  sweeps', rows, ['mode', 'd', 'engaged', 'acquiredAt', 'scanRange']);

    section('expectations');
    const guardRows = rows.filter((row) => row.mode === 'guard');
    expect(guardRows[0].scanRange === GUARD_REACH,
        `computeGuardScanRange() is the doubled weapon range (${GUARD_REACH})`,
        { scanRange: guardRows[0].scanRange });

    for (const row of rows) {
        const reach = row.mode === 'idle' ? IDLE_REACH : GUARD_REACH;
        const want = row.d <= reach;
        expect(row.engaged === want,
            `${row.mode} d=${row.d}: ${want ? 'engages' : 'ignores'} (reach ${reach})`,
            { engaged: row.engaged, acquiredAt: row.acquiredAt });
    }
}
