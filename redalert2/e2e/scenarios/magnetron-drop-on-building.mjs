// A Magnetron drop onto a building: the faller dies, the building takes the
// faller's hit points (yr-magnetron-drop-on-building AC-1, AC-2, AC-5).
//
// Retail: the Crashing handler of the piggybacked jumpjet locomotor
// (JumpjetLocomotionClass 0x54CA90) destroys a dropped vehicle outright when a
// Building or a Unit already holds the landing cell, and the landing spends
// `trunc(FallingDamageMultiplier x (CurrentStrengthDamage ? Health : Strength))`
// through [CombatDamage] CrushWarhead -- absolute damage, 100 % against every
// armour -- on everything in that cell (LocomotorFallDamage 0x41BC30 / 0x746100).
// The C&C wiki (Magnetron, Yuri's Revenge): a lifted vehicle can be dropped
// "onto a building or another vehicle (which may also take damage or even be
// destroyed based on the current hit point of the dropped vehicle)".
//
// One arm: the Magnetron (the local player) pulls a frozen ENEMY Apocalypse
// across a hostile power plant; an in-page watch Stops the Magnetron on the
// first sample that has the tank hanging over one of the plant's foundation
// cells, and the fall is read after touchdown:
//
//   AC-1  the faller is destroyed on touchdown (dead, 0 hp);
//   AC-2  the plant takes exactly ONE hit of trunc(faller hp at the drop x
//         multiplier), both read from the rules in-page, and stays standing.
//         The hit is recorded by an in-page spy on the plant's health trait,
//         not diffed from hit points: the AI house repairs its damaged plant
//         (AutoRepairTrait, 8 hp a step) and a bridge poll after the
//         touchdown already read 750 -> 368 for a 400-hp drop on 2026-09-05.
//         The hp table stays, with the recorded heals next to it, so the
//         recording's numbers explain themselves; the repair is real gameplay
//         and is left running;
//   AC-5  speed 6, every actor revealed and framed, the caption on-frame.
//
// Geometry: the Magnetron sits on the anchor, the tank 9 cells east on the same
// row, and the plant -- GAPOWR, Strength 750 > the Apocalypse's 400, a 2x2
// foundation -- is put with its top-left cell 6 cells east of the Magnetron on
// that row, so its foundation is columns 6-7 of rows 6-7 (anchor-relative).
// The pull does not follow the row: `findPullDestination` ends it on a FREE
// Hover-passable ring-1 cell around the lifter, so the drag is a straight line
// from the tank to any cell of that ring. Every such line is within 3.5/8 of a
// cell of the row at columns 6-7 (the slope is at most 1.5 rows over 8 columns
// and the tank starts on the row), which keeps it inside the plant's row -- a
// single 1x1 could be skirted diagonally, a 2x2 spanning two columns cannot
// (the shore scenario's "two water cells" argument). The plant sits outside the
// lifter's ring-1 neighbourhood, so it never steals the pull destination.
// One free cell (column 8) separates the tank from the plant's east edge; the
// tank still reaches cruise height before it moves, because the locomotor
// holds horizontal speed at zero below half the jumpjet height.
//
// Speed: the harness runs the game at speed 6 (E2E_GAME_SPEED, 60 ticks/s);
// the tables carry sim ticks next to seconds.
import {
    ObjectType, spawnCast, spawnOnTile, orFail, castAttack, castSelect,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import {
    magnetronState, stopWhenOver, addToCast, buildingState, spyBuildingDamage, buildingHits, healsLine,
} from '../lib/magnetron.mjs';

export const description =
    'An enemy tank dropped onto an enemy power plant dies on touchdown; the plant loses the tank\'s hit points and stands';

const POLL_MS = 100;
/** Give up waiting for the touchdown. */
const FALL_POLLS = 60;
/** How long the in-page watch waits for the tank to hang over the plant. */
const CROSSING_MS = 30_000;
/** Samples kept from the crossing watch, for the table and the failure line. */
const KEEP_SAMPLES = 10;
/** Sim ticks per wall second at speed 6. */
const TICKS_PER_SECOND = 60;

const BUILDING = 'GAPOWR';
/** Cast offsets from the anchor (lifter, tank) and the plant's top-left cell relative to the lifter. */
const LIFTER = [0, 6];
const VICTIM = [9, 6];
const PLANT_FROM_LIFTER = [6, 0];

const seconds = (ticks) => (ticks / TICKS_PER_SECOND).toFixed(2);

/** Wait for the hold to end, on the ground or in a destruction. */
async function waitForTouchdown(page) {
    for (let poll = 0; poll < FALL_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (!state.held && (state.elev === 0 || state.dead)) return state;
    }
    return null;
}

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'AC-5: the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // ------------------------------------------------------------- the cast
    // The enemy tank is frozen in the same call that spawns it: an unfrozen
    // Apocalypse 9 cells from a Magnetron fires first, and the Magnetron's
    // retaliation lifts it before the scenario has ordered anything.
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, ...LIFTER],
        victim: ['HTNK', ObjectType.Vehicle, ...VICTIM, 'enemy'],
    }, { freeze: ['victim'] });
    log(`  cast ${JSON.stringify(cast)}`);
    // spawnCast's report carries each member's absolute tile: [id, name, rx, ry, owner].
    const lifterTile = { rx: cast.lifter[2], ry: cast.lifter[3] };
    const victimTile = { rx: cast.victim[2], ry: cast.victim[3] };
    const plantTile = { rx: lifterTile.rx + PLANT_FROM_LIFTER[0], ry: lifterTile.ry + PLANT_FROM_LIFTER[1] };
    const spawned = orFail(await spawnOnTile(page, BUILDING, ObjectType.Building, plantTile, { house: 'enemy' }),
        `spawn ${BUILDING}`);
    const plant = await addToCast(page, 'plant', spawned.id);
    log(`  plant ${JSON.stringify(plant)}`);
    log(`  geometry: lifter at ${lifterTile.rx},${lifterTile.ry}, tank at ${victimTile.rx},${victimTile.ry},`
        + ` plant ${plant.foundation.width}x${plant.foundation.height} from ${plant.tile.rx},${plant.tile.ry}`);
    expect(plant.foundation.width >= 2,
        'the plant spans at least two columns, so the drag line cannot skirt it diagonally', plant);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing (AC-5)');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);
    await markAction(page, {
        caption: 'magnetron-drop-on-building\nthe tank falls onto the building: it dies, the building takes its hit points (AC-1, AC-2)',
    });
    await castSelect(page, ['plant', 'victim', 'lifter']);

    // ------------------------------------------------------------ the drop
    section('the drop');
    const start = await magnetronState(page);
    const plantBefore = await buildingState(page, 'plant');
    table('  before the pull', [
        { what: 'tank', id: cast.victim[0], at: start.vic.join(','), hp: start.hp, dead: start.dead },
        { what: 'plant', id: plantBefore.id, at: plantBefore.at.join(','), hp: plantBefore.hp, dead: plantBefore.dead },
    ], ['what', 'id', 'at', 'hp', 'dead']);
    log(`  rules: FallingDamageMultiplier=${plantBefore.multiplier}, CurrentStrengthDamage=${plantBefore.currentStrengthDamage},`
        + ` CrushWarhead=${plantBefore.crushWarhead}, ${BUILDING} Strength=${plantBefore.strength}`);
    expect(!start.dead && !start.held && start.target === null && start.tasks === 0,
        'the tank starts alive, unlifted, and the Magnetron holds no target before the order',
        { held: start.held, target: start.target, tasks: start.tasks, hp: start.hp });
    expect(plantBefore.strength > start.hp && plantBefore.hp === plantBefore.strength,
        `the plant is stronger than the tank's blow (${plantBefore.strength} > ${start.hp}), so it survives with a readable hp drop`,
        { strength: plantBefore.strength, hp: plantBefore.hp, fallerHp: start.hp });

    const spy = await spyBuildingDamage(page, 'plant');
    log(`  recording the plant's hits and heals from tick ${spy.tick}`);
    await caption(page, 'Pulling the enemy Apocalypse across the power plant (AC-1, AC-2)\nStopped over the plant, it falls onto it');
    const weapon = await castAttack(page, 'lifter', 'victim');
    log(`  the Magnetron opens with ${weapon}`);
    const crossing = await stopWhenOver(page, 'plant', { maxMs: CROSSING_MS, keep: KEEP_SAMPLES });
    const atDrop = crossing.stopped;
    table(`  the pull, the last ${crossing.recent.length} of ${crossing.taken} in-page samples (~15 ms apart)`, crossing.recent,
        ['t', 'held', 'elev', 'vic', 'lift', 'hp', 'dead', 'over']);
    expect(!!atDrop,
        `the Magnetron was Stopped while the tank hung over a plant cell [${crossing.cells.join(' ')}]`,
        atDrop ?? { cellsSeen: crossing.seen, plantCells: crossing.cells, samples: crossing.taken, lastSamples: crossing.recent });
    const pullTicks = atDrop.t - start.t;
    log(`  stopped over ${atDrop.vic} at elevation ${atDrop.elev}, faller hp ${atDrop.hp};`
        + ` the pull took ${pullTicks} ticks (${seconds(pullTicks)} s at ${TICKS_PER_SECOND} ticks/s), lifter at ${atDrop.lift}`);

    const landed = await waitForTouchdown(page);
    expect(!!landed, 'the fall ends', landed);
    const fallTicks = landed.t - atDrop.t;
    log(`  touchdown after ${fallTicks} ticks (${seconds(fallTicks)} s)`);
    await page.waitForTimeout(600);
    const faller = await magnetronState(page);
    const plantAfter = await buildingState(page, 'plant');
    const recorded = await buildingHits(page, 'plant');
    const expected = Math.trunc(atDrop.hp * plantBefore.multiplier);
    table('  after the drop', [
        { what: 'tank', id: cast.victim[0], at: faller.vic.join(','), hp: faller.hp, dead: faller.dead, ticks: fallTicks, seconds: seconds(fallTicks), hits: '-', heals: '-' },
        { what: 'plant', id: plantAfter.id, at: plantAfter.at.join(','), hp: plantAfter.hp, dead: plantAfter.dead, ticks: fallTicks, seconds: seconds(fallTicks),
          hits: recorded.hits.map((h) => `${h.amount}@${h.tick} by ${h.source}`).join('; ') || 'none', heals: healsLine(recorded.heals) },
    ], ['what', 'id', 'at', 'hp', 'dead', 'ticks', 'seconds', 'hits', 'heals']);

    section('the verdicts');
    expect(faller.dead && faller.hp === 0,
        'AC-1: the tank set down on a building is destroyed on touchdown',
        { dead: faller.dead, hp: faller.hp, at: faller.vic, plantCells: crossing.cells });
    log(`  the plant: ${plantBefore.hp} -> ${plantAfter.hp}; hits ${JSON.stringify(recorded.hits)}, heals ${healsLine(recorded.heals)}`
        + ` (expected one hit of ${expected} = trunc(${atDrop.hp} x ${plantBefore.multiplier}))`);
    expect(recorded.hits.length === 1 && recorded.hits[0].amount === expected,
        `AC-2: the plant takes exactly one hit of trunc(faller hp x FallingDamageMultiplier) = ${expected}`,
        { hits: recorded.hits, heals: recorded.heals, before: plantBefore.hp, after: plantAfter.hp, fallerHpAtDrop: atDrop.hp, multiplier: plantBefore.multiplier, expected });
    expect(!plantAfter.dead && plantAfter.hp > 0,
        'AC-2: the plant is still standing', { hp: plantAfter.hp, dead: plantAfter.dead });

    await caption(page, `Done: the tank died on the plant, the plant took one hit of ${recorded.hits[0]?.amount ?? '?'} hp and stands`);
}
