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
//
// Arm 3 (yr-magnetron-drop-on-building AC-1, AC-2): a third, hostile Apocalypse
// is dragged across a hostile power plant (GAPOWR, Strength 750 > the tank's
// 400, a 2x2 foundation on the pull line) and Stopped over it by an in-page
// watch: the faller dies on touchdown, the plant takes exactly ONE hit of
// trunc(faller hp at the drop x FallingDamageMultiplier) and stands. The hit
// is recorded by an in-page spy on the plant's health trait rather than diffed
// from hit points: the AI house repairs its damaged plant (AutoRepairTrait,
// 8 hp a step), and the first run of this arm on 2026-09-05 read 750 -> 368
// for a 400-hp drop, one bridge poll after the touchdown. The heals are tabled
// next to the hp so the numbers explain themselves; the repair stays on. The
// friendly cast of arm 2 is frozen first, or the Gattlings and GIs shoot the
// plant too. `magnetron-drop-on-building` is the atomic instrument for this arm.
import {
    ObjectType, spawnCast, spawnOnTile, orFail, castAttack, castStop, castSelect, castFreeze, castRebind,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import {
    magnetronState, stopWhenOver, addToCast, buildingState, spyBuildingDamage, buildingHits, healsLine,
} from '../lib/magnetron.mjs';

export const description =
    'Three dropped tanks: an enemy one lands on an enemy IFV and both die (the kills promote the Magnetron), a friendly one lands on infantry and survives, an enemy one lands on an enemy power plant and dies while the plant takes its hit points';

const POLL_MS = 200;
/** Give up on a hold that never gets over the intended target. */
const HOLD_POLLS = 150;
/** Give up waiting for the drop to touch down. */
const FALL_POLLS = 40;
/** Arm 3: the plant the third tank is dropped on, and how long the in-page watch waits for the crossing. */
const PLANT = 'GAPOWR';
const CROSSING_MS = 30_000;
/** Sim ticks per wall second at speed 6 (E2E_GAME_SPEED). */
const TICKS_PER_SECOND = 60;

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

    // ------------------------------------------------------------------ arm 3
    // An enemy tank dropped onto an enemy power plant. Everything friendly on
    // the field is frozen first: the Gattlings, the squad and the landed second
    // Apocalypse would otherwise open fire on the plant and the tank, and the
    // plant's hit-point delta would be gunfire plus the landing.
    const armThree = 'Arm 3 (drop-on-building AC-1, AC-2): an enemy tank dropped\nonto an enemy power plant dies; the plant takes its hit points';
    await caption(page, armThree);
    await castFreeze(page, 'guns');
    await castFreeze(page, 'squad');
    await castFreeze(page, 'victim2');
    // The plant's top-left cell is 7 east of the Magnetron on its row: the
    // 2x2 foundation covers columns 7-8 of rows 6-7, the arm 1 cells the IFV
    // and the first tank died on. Every straight line from the tank at 10,6 to
    // a ring-1 cell of the lifter at 0,6 is within 3.5/9 of a cell of row 6 at
    // those columns, so the drag cannot skirt the plant (the shore scenario's
    // "two cells" argument); the plant is nowhere near the lifter's ring 1, so
    // it never steals the pull destination.
    const cast3 = await spawnCast(page, {
        victim3: ['HTNK', ObjectType.Vehicle, 10, 6, 'enemy'],
    }, { merge: true, freeze: ['victim3'] });
    log(`  arm 3 cast ${JSON.stringify(cast3)}`);
    const plantTile = { rx: cast1.lifter[2] + 7, ry: cast1.lifter[3] };
    const spawnedPlant = orFail(await spawnOnTile(page, PLANT, ObjectType.Building, plantTile, { house: 'enemy' }),
        `spawn ${PLANT}`);
    const plant = await addToCast(page, 'plant', spawnedPlant.id);
    log(`  plant ${JSON.stringify(plant)}`);
    expect(plant.foundation.width >= 2,
        'the plant spans at least two columns, so the drag line cannot skirt it diagonally', plant);
    const thirdId = await castRebind(page, 'victim', 'victim3');
    log(`  the faller of drop 3 is #${thirdId}`);
    await stage(page, ['lifter', 'victim', 'plant', 'squad', 'guns'], { expect, section, log });
    await markAction(page, { caption: armThree, lead: 500 });
    await castSelect(page, ['plant', 'victim', 'lifter']);

    const start3 = await magnetronState(page);
    const plantBefore = await buildingState(page, 'plant');
    table('  arm 3 before', [
        { what: 'tank', id: thirdId, at: start3.vic.join(','), hp: start3.hp, dead: start3.dead },
        { what: 'plant', id: plantBefore.id, at: plantBefore.at.join(','), hp: plantBefore.hp, dead: plantBefore.dead },
    ], ['what', 'id', 'at', 'hp', 'dead']);
    log(`  rules: FallingDamageMultiplier=${plantBefore.multiplier}, CurrentStrengthDamage=${plantBefore.currentStrengthDamage},`
        + ` CrushWarhead=${plantBefore.crushWarhead}, ${PLANT} Strength=${plantBefore.strength}`);
    expect(!start3.dead && !start3.held && start3.target === null && start3.tasks === 0,
        'the third tank starts alive, unlifted, and the Magnetron holds no target before the order',
        { held: start3.held, target: start3.target, tasks: start3.tasks, hp: start3.hp });
    expect(plantBefore.strength > start3.hp && plantBefore.hp === plantBefore.strength,
        `the plant is stronger than the tank's blow (${plantBefore.strength} > ${start3.hp}), so it survives with a readable hp drop`,
        { strength: plantBefore.strength, hp: plantBefore.hp, fallerHp: start3.hp });

    const spy = await spyBuildingDamage(page, 'plant');
    log(`  recording the plant's hits and heals from tick ${spy.tick}`);
    await caption(page, 'Drop 3: onto an enemy power plant (drop-on-building AC-1, AC-2)\nStopped over the plant, the tank falls onto it');
    await castAttack(page, 'lifter', 'victim');
    const crossing = await stopWhenOver(page, 'plant', { maxMs: CROSSING_MS, keep: 10 });
    const dropped3 = crossing.stopped;
    section('drop 3 - onto a building');
    table(`  the pull, the last ${crossing.recent.length} of ${crossing.taken} in-page samples (~15 ms apart)`, crossing.recent,
        ['t', 'held', 'elev', 'vic', 'lift', 'hp', 'dead', 'over']);
    expect(!!dropped3,
        `the third tank was stopped while hanging over a plant cell [${crossing.cells.join(' ')}]`,
        dropped3 ?? { cellsSeen: crossing.seen, plantCells: crossing.cells, samples: crossing.taken, lastSamples: crossing.recent });
    const pullTicks = dropped3.t - start3.t;
    log(`  stopped over ${dropped3.vic} at elevation ${dropped3.elev}, faller hp ${dropped3.hp};`
        + ` the pull took ${pullTicks} ticks (${(pullTicks / TICKS_PER_SECOND).toFixed(2)} s at ${TICKS_PER_SECOND} ticks/s)`);
    const landed3 = await waitForLanding(page);
    expect(!!landed3, 'it comes down', landed3);
    const fallTicks = landed3.t - dropped3.t;
    log(`  touchdown after ${fallTicks} ticks (${(fallTicks / TICKS_PER_SECOND).toFixed(2)} s)`);
    await page.waitForTimeout(600);
    const faller3 = await magnetronState(page);
    const plantAfter = await buildingState(page, 'plant');
    const recorded = await buildingHits(page, 'plant');
    const expected3 = Math.trunc(dropped3.hp * plantBefore.multiplier);
    table('  arm 3 after drop 3', [
        { what: 'tank', id: thirdId, at: faller3.vic.join(','), hp: faller3.hp, dead: faller3.dead, hits: '-', heals: '-' },
        { what: 'plant', id: plantAfter.id, at: plantAfter.at.join(','), hp: plantAfter.hp, dead: plantAfter.dead,
          hits: recorded.hits.map((h) => `${h.amount}@${h.tick} by ${h.source}`).join('; ') || 'none', heals: healsLine(recorded.heals) },
    ], ['what', 'id', 'at', 'hp', 'dead', 'hits', 'heals']);
    expect(faller3.dead && faller3.hp === 0,
        'drop-on-building AC-1: the tank set down on a building is destroyed on touchdown',
        { dead: faller3.dead, hp: faller3.hp, at: faller3.vic, plantCells: crossing.cells });
    log(`  the plant: ${plantBefore.hp} -> ${plantAfter.hp}; hits ${JSON.stringify(recorded.hits)}, heals ${healsLine(recorded.heals)}`
        + ` (expected one hit of ${expected3} = trunc(${dropped3.hp} x ${plantBefore.multiplier}))`);
    expect(recorded.hits.length === 1 && recorded.hits[0].amount === expected3,
        `drop-on-building AC-2: the plant takes exactly one hit of trunc(faller hp x FallingDamageMultiplier) = ${expected3}`,
        { hits: recorded.hits, heals: recorded.heals, before: plantBefore.hp, after: plantAfter.hp, fallerHpAtDrop: dropped3.hp, multiplier: plantBefore.multiplier, expected: expected3 });
    expect(!plantAfter.dead && plantAfter.hp > 0,
        'drop-on-building AC-2: the plant is still standing', { hp: plantAfter.hp, dead: plantAfter.dead });

    await caption(page, 'Done: drop 1 killed both enemy tanks and promoted the Magnetron,\ndrop 2 crushed one rifleman and the tank walked away,\ndrop 3 killed the tank on the plant and the plant stands');
}
