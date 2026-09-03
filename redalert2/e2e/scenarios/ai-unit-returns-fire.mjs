// A unit that takes a hit turns on whoever fired it (SPEC-TGT-15/16).
//
// Retail TechnoClass::ReceiveDamage 0x701900 (after CanRetaliate 0x7087C0
// passes): an attacker inside weapon range is always answered; beyond it only a
// house that IsControlledByHuman 0x50B730 gives up, and only past Sight + 0.5
// tiles. An AI house has no distance limit -- snipe a computer unit from across
// the map and it comes for you.
//
// The hit is delivered straight through healthTrait.inflictDamage so the
// measurement is the retaliation gate alone, with no weapon flight time, no
// approach, and no passive acquisition mixed in.
import { installProbe } from '../lib/targeting.mjs';

export const description =
    'Retaliation reach: an AI-owned unit answers a hit from any distance, a human-owned one only within Sight';

const UNIT = 'MTNK';    // Grizzly: 90mm Range=5, Sight=8
const HUMAN_REACH = 8;  // Sight; 8.5 rounds down to the same whole tile

/** Hit a victim of the given house from `d` tiles away; does it answer, and does it close in? */
const hitFrom = (page, corridor, unit, victimIsAi, distance) =>
    page.evaluate(async ([rx, ry, name, isAi, d]) => {
        const api = window.__aq;
        const victim = api.spawn(name, isAi ? api.enemy : api.me, rx, ry);
        const attacker = api.spawn(name, isAi ? api.me : api.enemy, rx + d, ry);
        await api.sleep(600);
        victim.healthTrait.inflictDamage(20,
            { obj: attacker, weapon: attacker.primaryWeapon }, api.game);
        const retaliateTargetSet = api.state(victim).retal !== null;
        let answered = false;
        let closed = null;
        for (let i = 0; i < 25 && !answered; i++) {
            await api.sleep(200);
            answered = api.engaged(victim);
        }
        if (answered) {
            const startDist = api.dist(victim, attacker);
            for (let i = 0; i < 15; i++) await api.sleep(200);
            closed = startDist - api.dist(victim, attacker);
        }
        const sight = victim.sight;
        const range = victim.primaryWeapon?.range;
        api.kill(victim);
        api.kill(attacker);
        return { retaliateTargetSet, answered, closed, sight, range };
    }, [corridor.rx, corridor.ry, unit, victimIsAi, distance]);

export async function run({ page, expect, table, section, log }) {
    const corridor = await installProbe(page, 20);
    log(`  free corridor at ${corridor.rx},${corridor.ry}; hostile house ${corridor.enemy}`);

    const probe = await hitFrom(page, corridor, UNIT, false, 1);
    log(`  ${UNIT}: weapon range ${probe.range}, sight ${probe.sight}`);

    const rows = [];
    for (const d of [4, 8, 9, 12, 16]) {
        rows.push({ victim: 'ai', d, ...(await hitFrom(page, corridor, UNIT, true, d)) });
    }
    for (const d of [4, HUMAN_REACH, HUMAN_REACH + 1, HUMAN_REACH + 4]) {
        rows.push({ victim: 'human', d, ...(await hitFrom(page, corridor, UNIT, false, d)) });
    }
    table('  hits', rows, ['victim', 'd', 'answered', 'retaliateTargetSet', 'closed', 'range', 'sight']);

    section('expectations');
    for (const row of rows.filter((entry) => entry.victim === 'ai')) {
        expect(row.answered, `AI victim hit from d=${row.d}: answers`,
            { retaliateTargetSet: row.retaliateTargetSet });
        if (row.d > probe.range) {
            expect(row.closed > 0, `AI victim hit from d=${row.d}: closes on the attacker`,
                { gainedTiles: row.closed });
        }
    }
    for (const row of rows.filter((entry) => entry.victim === 'human')) {
        const want = row.d <= HUMAN_REACH;
        expect(row.answered === want,
            want
                ? `human victim hit from d=${row.d}: answers (inside Sight ${HUMAN_REACH})`
                : `human victim hit from d=${row.d}: stays put, as retail's Sight cut-off says`,
            { answered: row.answered, retaliateTargetSet: row.retaliateTargetSet });
    }
}
