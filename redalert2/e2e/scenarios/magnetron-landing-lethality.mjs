// What a dropped vehicle's landing actually kills (SPEC-MAG-29/30, SPEC-MAG-48..53),
// and what it does to the faller itself (yr-magnetron-faller-fate AC-3, AC-4, AC-5).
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
//
// The faller's own fate follows the landing cell, as in retail: a vehicle set
// down on another vehicle (or a building) is destroyed, one set down on clear
// ground passable for its SpeedType is unharmed -- infantry underneath is
// crushed and does not count as an occupant. So drop 1 kills BOTH tanks, and a
// second Apocalypse is the faller of drop 2.
//
// Two arms, staged one after the other, because the first has enemies on the
// field: the local player's own units open fire on an enemy in sight, and on
// 2026-09-05 the enemy IFV was dead (200 hp, six GIs and two Gattlings three
// tiles away) before the first table was read. Arm 1 is the Magnetron alone
// with two frozen ENEMY vehicles -- enemies do not shoot each other and the
// Magnetron is the only thing that kills them; arm 2 spawns the friendly cast
// (the second tank, the squad, the Gattlings) only once both are gone. The
// Magnetron cannot pick a target on its own in the meantime: [TELE]
// CanPassiveAquire=no (read back in-page), so nothing is between the frame
// checks and the `castAttack` that names its victim.
//
// Acceptance criteria discharged:
//   AC-3  the faller is destroyed when its landing cell holds another vehicle
//         (drop 1; the IFV underneath still takes the crush and dies);
//   AC-4  the faller is unharmed on ground passable for it (drop 2, onto infantry);
//   AC-5  a drop that kills a HOSTILE techno scores for the Magnetron's
//         VeteranTrait: both vehicles of drop 1 belong to the enemy house, the
//         Magnetron is put at 80 % of its promotion threshold before the drop,
//         and the kills promote it (VeteranTrait refuses friendly kills, so a
//         same-house victim would prove nothing here).
import {
    ObjectType, spawnCast, castAttack, castStop, castSelect, castFreeze, castRebind,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'Two dropped tanks: an enemy one lands on an enemy IFV and both die (the kills promote the Magnetron), a friendly one lands on infantry and survives';

const POLL_MS = 200;
/** Give up on a hold that never gets over the intended target. */
const HOLD_POLLS = 150;
/** Give up waiting for the drop to touch down. */
const FALL_POLLS = 40;

/** Hit points and cell of every ground target we might land on, whichever exist. */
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
        read(cast.lifter, 'magnetron'),
        ...(cast.bystander ? [read(cast.bystander, 'vehicle')] : []),
        ...(cast.squad ?? []).map((man, index) => read(man, `rifleman ${index}`)),
    ];
});

/** The cast member the hanging victim is currently over, or null. */
const victimOver = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const tile = cast.victim.tile;
    if (cast.bystander?.isSpawned && !cast.bystander.isDestroyed && cast.bystander.tile === tile) {
        return 'bystander';
    }
    const index = (cast.squad ?? []).findIndex((man) =>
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

/**
 * Wait for the victim to be back on the ground -- or destroyed on touchdown,
 * which ends the hold the same way (MagnetizedTrait resets on unspawn).
 */
async function waitForLanding(page) {
    for (let poll = 0; poll < FALL_POLLS; poll++) {
        await page.waitForTimeout(250);
        const state = await magnetronState(page);
        if (!state.held && (state.elev === 0 || state.dead)) return state;
    }
    return null;
}

/** Put the Magnetron at `share` of its promotion threshold; report xp and level. */
const primeLifter = (page, share) => page.evaluate((part) => {
    const { lifter } = window.__e2eCast;
    lifter.veteranTrait.setRelativeXP(part);
    return {
        xp: lifter.veteranTrait.xp, vet: lifter.veteranLevel, thresh: lifter.veteranTrait.promotionThresh,
        // Whether the Magnetron could pick a target by itself while it waits.
        canPassiveAquire: lifter.rules.canPassiveAquire,
    };
}, share);

/** Frame a set of cast keys for watching: reveal, zoom, and the two checks that matter. */
async function stage(page, keys, { expect, section, log }) {
    const revealed = await revealCast(page, keys);
    const framed = await frameCast(page, keys);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);
}

export async function run({ page, expect, table, section, log }) {
    // ------------------------------------------------------------------ arm 1
    // Only the Magnetron and two frozen enemy vehicles: nothing on the field
    // shoots anything, so the IFV is alive when the drop reaches it.
    const cast1 = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        victim: ['HTNK', ObjectType.Vehicle, 10, 6, 'enemy'],
        // On the pull path, nearest the victim, so the first hold passes over it.
        // An IFV (Strength=200), deliberately weaker than the Apocalypse that
        // lands on it: the landing spends the FALLER's current strength, so a
        // 400-hit-point target under a 400-hit-point faller survives on a
        // sliver and proves nothing about lethality. Owned by the ENEMY house,
        // so its death is a kill VeteranTrait will score for the Magnetron.
        bystander: ['FV', ObjectType.Vehicle, 7, 6, 'enemy'],
    });
    log(`  arm 1 cast ${JSON.stringify(cast1)}`);
    // Props: they stay put and shoot nobody (the Magnetron included).
    await castFreeze(page, 'victim');
    await castFreeze(page, 'bystander');
    await stage(page, ['lifter', 'victim', 'bystander'], { expect, section, log });
    await markAction(page, { caption: 'Magnetron landing lethality\nArm 1 (AC-3, AC-5): an enemy tank dropped onto an enemy IFV' });
    await castSelect(page, ['bystander', 'victim', 'lifter']);

    const before = await targetState(page);
    table('  arm 1 before', before, ['what', 'id', 'at', 'hp', 'dead']);
    expect(before.every((row) => row.hp > 0), 'the Magnetron and the IFV start intact', before);
    const primed = await primeLifter(page, 0.8);
    log(`  Magnetron primed at 80 % of its threshold: ${JSON.stringify(primed)}`);
    expect(primed.vet === 0 && primed.xp > 0, 'the Magnetron starts unpromoted, one kill short', primed);
    // [TELE] CanPassiveAquire=no: the Magnetron will not pick the props up on
    // its own guard scan, so the next order it gets is castAttack's.
    expect(primed.canPassiveAquire === false, 'the Magnetron cannot acquire a target on its own (CanPassiveAquire=no)', primed);

    await caption(page, 'Drop 1: onto an enemy IFV (AC-3, AC-5)\nboth tanks die; the kills promote the Magnetron');
    const dropped1 = await dropOnto(page, 'bystander', log);
    section('drop 1 - onto a vehicle');
    expect(!!dropped1, 'the victim was stopped while hanging over the IFV', dropped1);
    const landed1 = await waitForLanding(page);
    expect(!!landed1, 'it comes down', landed1);
    await page.waitForTimeout(600);
    const afterVehicle = await targetState(page);
    table('  arm 1 after drop 1', afterVehicle, ['what', 'id', 'at', 'hp', 'dead']);
    const faller1 = await magnetronState(page);
    log(`  the faller after drop 1: ${JSON.stringify({ hp: faller1.hp, dead: faller1.dead, land: faller1.land, at: faller1.vic })}`);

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
    // AC-3: the cell it came down on held a vehicle, so the faller is destroyed
    // too -- retail's landing, not a survivor standing on the wreck.
    expect(faller1.dead,
        'AC-3: the faller set down on a vehicle is destroyed on touchdown',
        { beforeFall: dropped1.hp, afterLanding: faller1.hp, dead: faller1.dead });
    // AC-5: both were hostile, so their deaths are the Magnetron's kills. The
    // arithmetic (VeteranTrait): thresh = TELE Cost 1000 x VeteranRatio 3 + 1 =
    // 3001; primed floor(0.8 x 3001) = 2400; the IFV kill adds its Cost 600 ->
    // 3000, which is NOT a promotion; the HTNK kill adds 900 -> 3900 -> level 1
    // with 3900 - 3001 = 899 left. So the level alone would pass on the IFV
    // plus any Cost/ratio drift; the 899 pins that BOTH kills were credited.
    expect(faller1.vet === 1 && primed.vet === 0 && faller1.xp === 899,
        'AC-5: the two drop kills promote the Magnetron (level 0 -> 1, xp 2400 + 600 + 900 - 3001 = 899)',
        { before: { xp: primed.xp, vet: primed.vet, thresh: primed.thresh }, after: { xp: faller1.xp, vet: faller1.vet } });
    const magnetronBefore = before.find((row) => row.what === 'magnetron');
    const magnetronAfter1 = afterVehicle.find((row) => row.what === 'magnetron');
    expect(!magnetronAfter1.dead && magnetronAfter1.hp === magnetronBefore.hp,
        'the Magnetron itself took no fire from the frozen props',
        { before: magnetronBefore.hp, after: magnetronAfter1.hp, dead: magnetronAfter1.dead });

    // ------------------------------------------------------------------ arm 2
    // The friendly cast, spawned only now that both enemies are gone: the
    // second Apocalypse, the squad the drop is aimed at, the Gattlings whose
    // fire the held tank takes while it hangs.
    const armTwo = 'Arm 2 (AC-4): a friendly tank, held under Gattling fire,\nis dropped onto a rifleman and lands unharmed';
    await caption(page, armTwo);
    const cast2 = await spawnCast(page, {
        victim2: ['HTNK', ObjectType.Vehicle, 10, 7],
        // Two rows, because the drag does not hold the lifter's row: the first
        // run of this scenario watched the tank travel back along ry+1 and
        // pass over nobody. The scenario asserts that exactly one of them dies
        // rather than naming which, so it does not depend on a path it cannot
        // control.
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
    }, { merge: true });
    log(`  arm 2 cast ${JSON.stringify(cast2)}`);
    // The probe reads `victim`; from here on that is the second Apocalypse.
    const secondId = await castRebind(page, 'victim', 'victim2');
    log(`  the faller of drop 2 is #${secondId}`);
    await stage(page, ['lifter', 'victim', 'squad', 'guns'], { expect, section, log });
    await markAction(page, { caption: armTwo, lead: 500 });
    await castSelect(page, ['squad', 'victim']);
    const squadBefore = await targetState(page);
    table('  arm 2 before', squadBefore, ['what', 'id', 'at', 'hp', 'dead']);
    // The IFV row is arm 1's kill and stays in the table as its record; arm 2's
    // own cast is what must start intact.
    expect(squadBefore.filter((row) => row.what !== 'vehicle').every((row) => row.hp > 0),
        'every arm 2 target starts intact', squadBefore);

    await caption(page, 'Drop 2: onto infantry (AC-4)\nstopped over a rifleman after the Gattlings have shredded it');
    const heldStartHp = (await magnetronState(page)).hp;
    const dropped2 = await dropOnto(page, 'squad', log, { fireGuns: true });
    section('drop 2 - onto infantry');
    expect(!!dropped2, 'the second victim was stopped while hanging over a rifleman', dropped2);
    log(`  the held tank under Gattling fire: ${heldStartHp} -> ${dropped2.hp}`);
    expect(dropped2.hp < heldStartHp,
        'the held tank took Gattling fire while it hung there',
        { atLift: heldStartHp, atDrop: dropped2.hp });
    const landed2 = await waitForLanding(page);
    expect(!!landed2, 'it lands', landed2);
    expect(!landed2.dead && landed2.elev === 0 && landed2.hp === dropped2.hp,
        'AC-4: the faller set down on passable ground takes nothing and stays alive',
        { beforeFall: dropped2.hp, afterLanding: landed2.hp, dead: landed2.dead, land: landed2.land });
    await page.waitForTimeout(600);
    const afterInfantry = await targetState(page);
    table('  arm 2 after drop 2', afterInfantry, ['what', 'id', 'at', 'hp', 'dead']);

    const riflemen = (rows) => rows.filter((row) => row.what.startsWith('rifleman'));
    const killed = riflemen(afterInfantry).filter((row) => row.dead);
    log(`  riflemen destroyed by the landing: ${killed.length} (${killed.map((r) => r.what).join(', ') || 'none'})`);
    expect(killed.length === 1,
        'exactly one rifleman is destroyed by the landing',
        riflemen(afterInfantry));

    const survivors = riflemen(afterInfantry).filter((row) => !row.dead);
    const untouched = survivors.every((row) =>
        row.hp === riflemen(squadBefore).find((was) => was.what === row.what).hp);
    expect(untouched, 'every other rifleman is untouched',
        survivors.map((row) => ({ what: row.what, hp: row.hp })));

    await caption(page, 'Done: drop 1 killed both enemy tanks and promoted the Magnetron,\ndrop 2 crushed one rifleman and the tank walked away');
}
