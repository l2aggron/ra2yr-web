// What a dropped vehicle's landing actually kills (SPEC-MAG-29/30, SPEC-MAG-48..53).
//
// Why this exists: `magnetron-landing-damage` asserts one case -- a rifleman
// directly under the drop is crushed -- and it passes. But on 2026-09-04, watching
// the recording, the user reported "урон от падения, похоже, не наносится"
// (BACKLOG/yr-magnetron-landing-kill). Two readings fit that: the damage is real
// and the recording simply does not show it, or the damage only lands on infantry
// and the vehicle case does nothing. One scenario decides between them by dropping
// the same tank twice -- once onto a vehicle, once onto infantry -- and tabling what
// each took, so the answer is a number rather than an impression.
//
// Grouped on purpose: one scene, one camera, two drops, and the Gattlings that
// shred the tank while it hangs are the same Gattlings whose spin-up the hold
// exercises. The atomic scenarios (`magnetron-landing-damage`,
// `magnetron-lifted-takes-fire`) stay as the instruments for isolating a failure.
//
// Retail reference: FootClass/UnitClass::LocomotorFallDamage 0x41BC30 / 0x746100,
// gated on IsAttackedByLocomotor, spending
// `trunc(FallingDamageMultiplier x (CurrentStrengthDamage ? Health : Type->Strength))`
// through [CombatDamage] CrushWarhead and C4Warhead on the landing spot.
import {
    ObjectType, spawnCast, castAttack, castStop, castSelect,
    markAction, caption, frameCast,
} from '../lib/game.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'A dropped tank lands twice -- on a vehicle, then on infantry -- and the table says what each took';

const POLL_MS = 200;
/** Give up on a hold that never gets over the intended target. */
const HOLD_POLLS = 150;
/** Give up waiting for the drop to touch down. */
const FALL_POLLS = 40;

/** Hit points and cell of every ground target we might land on. */
const targetState = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const read = (unit, label) => ({
        what: label,
        id: unit.id,
        at: unit.isSpawned ? `${unit.tile.rx},${unit.tile.ry}` : '-',
        hp: unit.isSpawned && !unit.isDestroyed ? unit.healthTrait.getHitPoints() : 0,
        dead: !unit.isSpawned || !!unit.isDestroyed,
    });
    return [
        read(cast.bystander, 'vehicle'),
        ...cast.squad.map((man, index) => read(man, `rifleman ${index}`)),
    ];
});

/** The cast member the hanging victim is currently over, or null. */
const victimOver = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const tile = cast.victim.tile;
    if (cast.bystander.isSpawned && !cast.bystander.isDestroyed && cast.bystander.tile === tile) {
        return 'bystander';
    }
    const index = cast.squad.findIndex((man) =>
        man.isSpawned && !man.isDestroyed && man.tile === tile);
    return index >= 0 ? 'squad' : null;
});

/**
 * Lift the victim, hold until it hangs over `want`, then Stop so it falls there.
 * Returns the state at the moment of the drop, or null if it never got over it.
 */
async function dropOnto(page, want, log, { fireGuns = false } = {}) {
    await castAttack(page, 'lifter', 'victim');
    let firing = false;
    // What the hold actually flew over, for when it never reaches `want`.
    const seen = new Set();
    let last = null;
    for (let poll = 0; poll < HOLD_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        last = state;
        if (!state.held || state.elev <= 3) continue;
        // The Gattlings only open up once the tank is actually hanging: their
        // spin-up stages are then measured against a target that cannot move.
        if (fireGuns && !firing) {
            await castAttack(page, 'guns', 'victim');
            firing = true;
            log('  gattlings opened fire on the held tank');
        }
        const over = await victimOver(page);
        seen.add(over === null ? '-' : over);
        if (over !== want) continue;
        // Cease fire BEFORE the drop, or the hit points the faller loses on the
        // way down are Gattling fire and the landing cannot be told from it.
        if (firing) await castStop(page, 'guns');
        await castStop(page, 'lifter');
        const atDrop = await magnetronState(page);
        log(`  stopped over ${over} at elevation ${atDrop.elev}, faller hp ${atDrop.hp}`);
        return atDrop;
    }
    log(`  never got over ${want}; passed over [${[...seen].join(', ')}], last state ${JSON.stringify(last)}`);
    return null;
}

/** Wait for the victim to be back on the ground. */
async function waitForLanding(page) {
    for (let poll = 0; poll < FALL_POLLS; poll++) {
        await page.waitForTimeout(250);
        const state = await magnetronState(page);
        if (!state.held && state.elev === 0) return state;
    }
    return null;
}

export async function run({ page, expect, table, section, log }) {
    await markAction(page, { caption: 'Magnetron landing lethality\nsetting up the cast' });

    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        victim: ['HTNK', ObjectType.Vehicle, 10, 6],
        // On the pull path, nearest the victim, so the first hold passes over it.
        // An IFV (Strength=200), deliberately weaker than the Apocalypse that
        // lands on it: the landing spends the FALLER's current strength, so a
        // 400-hit-point target under a 400-hit-point faller survives on a
        // sliver and proves nothing about lethality.
        bystander: ['FV', ObjectType.Vehicle, 7, 6],
        // Further along the pull, for the second drop. Two rows, because the
        // drag does not hold the lifter's row: the first run of this scenario
        // watched the tank travel back along ry+1 and pass over nobody. The
        // scenario asserts that exactly one of them dies rather than naming
        // which, so it does not depend on a path it cannot control.
        squad: [
            ['E1', ObjectType.Infantry, 5, 6],
            ['E1', ObjectType.Infantry, 4, 6],
            ['E1', ObjectType.Infantry, 3, 6],
            ['E1', ObjectType.Infantry, 5, 7],
            ['E1', ObjectType.Infantry, 4, 7],
            ['E1', ObjectType.Infantry, 3, 7],
        ],
        // Two Gattlings: the hold is also their spin-up, and their fire is what
        // the held tank takes while it hangs.
        guns: [
            ['YTNK', ObjectType.Vehicle, 7, 3],
            ['YTNK', ObjectType.Vehicle, 7, 9],
        ],
    });
    log(`  cast ${JSON.stringify(cast)}`);

    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(framed.fits, 'the whole cast fits in the viewport at the zoom that took', framed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);

    await castSelect(page, 'squad');
    const before = await targetState(page);
    table('  targets before', before, ['what', 'id', 'at', 'hp', 'dead']);
    expect(before.every((row) => row.hp > 0), 'every target starts intact', before);

    // ---------------------------------------------------------------- drop 1
    await caption(page, 'Drop 1 of 2: onto a vehicle\nthe tank is stopped while it hangs over another tank');
    const heldStartHp = (await magnetronState(page)).hp;
    const dropped1 = await dropOnto(page, 'bystander', log, { fireGuns: true });
    section('drop 1 - onto a vehicle');
    expect(!!dropped1, 'the victim was stopped while hanging over the IFV', dropped1);
    const landed1 = await waitForLanding(page);
    expect(!!landed1, 'it lands', landed1);
    await page.waitForTimeout(600);
    const afterVehicle = await targetState(page);
    table('  targets after drop 1', afterVehicle, ['what', 'id', 'at', 'hp', 'dead']);

    const vehicleBefore = before.find((row) => row.what === 'vehicle');
    const vehicleAfter = afterVehicle.find((row) => row.what === 'vehicle');
    log(`  the vehicle underneath: ${vehicleBefore.hp} -> ${vehicleAfter.hp}`);
    expect(vehicleAfter.hp < vehicleBefore.hp,
        'the vehicle under the drop takes the landing damage',
        { before: vehicleBefore.hp, after: vehicleAfter.hp });
    // The point of the whole scenario: zero hit points has to mean destroyed.
    // Before the crush went through a warhead it did not, and the older check
    // (`hp === 0 || dead`) passed on exactly that state.
    expect(vehicleAfter.dead,
        'and is destroyed by it, not left standing at zero hit points',
        { after: vehicleAfter.hp, dead: vehicleAfter.dead });
    expect(landed1.hp === dropped1.hp,
        'the faller itself takes nothing from the landing (SPEC-MAG-48: diverges from retail, which destroys it here)',
        { beforeFall: dropped1.hp, afterLanding: landed1.hp });
    log(`  the held tank under Gattling fire: ${heldStartHp} -> ${dropped1.hp}`);
    expect(dropped1.hp < heldStartHp,
        'the held tank took Gattling fire while it hung there',
        { atLift: heldStartHp, atDrop: dropped1.hp });

    // ---------------------------------------------------------------- drop 2
    await caption(page, 'Drop 2 of 2: onto infantry\nthe same tank, stopped over a rifleman');
    const dropped2 = await dropOnto(page, 'squad', log);
    section('drop 2 - onto infantry');
    expect(!!dropped2, 'the victim was stopped while hanging over a rifleman', dropped2);
    const landed2 = await waitForLanding(page);
    expect(!!landed2, 'it lands again', landed2);
    await page.waitForTimeout(600);
    const afterInfantry = await targetState(page);
    table('  targets after drop 2', afterInfantry, ['what', 'id', 'at', 'hp', 'dead']);

    const riflemen = (rows) => rows.filter((row) => row.what.startsWith('rifleman'));
    const killed = riflemen(afterInfantry).filter((row) => row.dead);
    log(`  riflemen destroyed by the landing: ${killed.length} (${killed.map((r) => r.what).join(', ') || 'none'})`);
    expect(killed.length === 1,
        'exactly one rifleman is destroyed by the landing',
        riflemen(afterInfantry));

    const survivors = riflemen(afterInfantry).filter((row) => !row.dead);
    const untouched = survivors.every((row) =>
        row.hp === riflemen(afterVehicle).find((was) => was.what === row.what).hp);
    expect(untouched, 'every other rifleman is untouched',
        survivors.map((row) => ({ what: row.what, hp: row.hp })));

    await caption(page, 'Done: the table above says what each landing took');
}
