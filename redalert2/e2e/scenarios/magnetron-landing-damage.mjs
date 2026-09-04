// A dropped vehicle crushes what it lands on (SPEC-MAG-29/30).
//
// Retail: FootClass/UnitClass::LocomotorFallDamage 0x41BC30 / 0x746100, gated on
// IsAttackedByLocomotor, spend `trunc(FallingDamageMultiplier x
// (CurrentStrengthDamage ? Health : Type->Strength))` through two bullets
// ([CombatDamage] CrushWarhead and C4Warhead, both absolute damage) detonated on the
// landing spot and owned by TechnoClass::BeingManipulatedBy -- the Magnetron.
//
// The port's defect this pins: the only drop point used to be the Magnetron's
// own cell, whose only occupant was the Magnetron, and the Magnetron is excluded
// from the damage -- so the landing-cell loop always ran over an empty list and
// nothing was ever crushed.
import { ObjectType, spawnCast, castAttack, castStop, castSelect, markAction } from '../lib/game.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'A tank dropped out of the magnetic beam crushes the rifleman it lands on and leaves his neighbours alone';

const POLL_MS = 200;

/** Hit points of each rifleman, and which cell each stands on. */
const squadState = (page) => page.evaluate(() => window.__e2eCast.squad.map((man) => ({
    id: man.id,
    at: man.isSpawned ? [man.tile.rx, man.tile.ry] : null,
    hp: man.isSpawned && !man.isDestroyed ? man.healthTrait.getHitPoints() : 0,
    dead: !man.isSpawned || !!man.isDestroyed,
})));

/** Which rifleman, if any, the hanging tank is currently over. */
const victimOverSquadIndex = (page) => page.evaluate(() =>
    window.__e2eCast.squad.findIndex((man) =>
        man.isSpawned && !man.isDestroyed && man.tile === window.__e2eCast.victim.tile));

export async function run({ page, expect, table, section, log }) {
    await markAction(page);
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        victim: ['HTNK', ObjectType.Vehicle, 9, 6],
        // Three riflemen strung along the pull path, so the tank passes over one.
        squad: [
            ['E1', ObjectType.Infantry, 5, 6],
            ['E1', ObjectType.Infantry, 4, 6],
            ['E1', ObjectType.Infantry, 6, 6],
        ],
    });
    log(`  cast ${JSON.stringify(cast)}`);
    // Selected, so their health bars show which one the landing hits.
    await castSelect(page, 'squad');

    const before = await squadState(page);
    table('  squad before', before, ['id', 'at', 'hp', 'dead']);
    expect(before.every((man) => man.hp > 0), 'the squad starts intact', before);

    await castAttack(page, 'lifter', 'victim');

    // Stop the Magnetron the moment its catch is over one of the riflemen.
    let dropped = null;
    let overIndex = -1;
    for (let i = 0; i < 90 && overIndex < 0; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        const over = await victimOverSquadIndex(page);
        if (state.held && state.elev > 3 && over >= 0) {
            overIndex = over;
            dropped = state;
            await castStop(page, 'lifter');
            log(`  stopped over squad member ${over}: ${JSON.stringify(state)}`);
        }
    }
    section('the drop');
    expect(overIndex >= 0, 'the tank was stopped while hanging over a rifleman',
        { overIndex, dropped });

    let landed = null;
    for (let i = 0; i < 30 && !landed; i++) {
        await page.waitForTimeout(250);
        const state = await magnetronState(page);
        if (!state.held && state.elev === 0) landed = state;
    }
    expect(!!landed, 'it lands', landed);

    await page.waitForTimeout(600);
    const after = await squadState(page);
    table('  squad after', after, ['id', 'at', 'hp', 'dead']);

    section('the landing damage');
    expect(after[overIndex].hp === 0 || after[overIndex].dead,
        'the rifleman under it is crushed', after[overIndex]);
    const bystandersBefore = before.filter((_, index) => index !== overIndex);
    const bystandersAfter = after.filter((_, index) => index !== overIndex);
    expect(bystandersAfter.every((man, index) => man.hp === bystandersBefore[index].hp),
        'the riflemen a cell away are untouched',
        { before: bystandersBefore.map((man) => man.hp), after: bystandersAfter.map((man) => man.hp) });
    expect(landed.hp === dropped.hp, 'the faller itself takes nothing from the drop',
        { beforeFall: dropped.hp, afterLanding: landed.hp });
}
