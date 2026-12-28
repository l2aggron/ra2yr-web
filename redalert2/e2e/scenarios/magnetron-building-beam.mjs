// A Magnetron attacking a BUILDING draws the same single continuous band it
// draws for a lift, and holds it across shot after shot
// (yr-magnetron-beam-continuity AC-1, AC-2, AC-4).
//
// A building cannot be lifted, so the Magnetron fires MagneShake at it -- its
// secondary weapon, `IsMagBeam` like the primary. Retail creates ONE WaveClass
// for the firer on the shot that finds it without one (TechnoClass::Fire
// @0x6FDD50, `if (Weapon->IsMagBeam && this->Wave == NULL)`), and that wave
// lives while `Owner->Target` is unchanged and both sides are alive
// (WaveClass::Update @0x760F50) -- the following shots of the same attack add
// nothing. The wave's own `WaveEC` walks down one a frame and is reset 20 -> 64
// for the Magnetron alone (WaveClass::UpdateWave @0x762AF0), and it is the phase
// of the per-pixel ripple: that reset is the "waves of intensity" a player sees
// travelling along the beam, NOT a per-shot pulse. Nothing in Fire, Update or
// UpdateWave touches the wave on a repeat shot, so a band that restarted or
// flashed on each shot would be our invention (task, Decompile findings).
//
// What this run decides:
//
//   AC-1  the band count is exactly 1 on every sampled tick from the first shot
//         on -- one firer, one band, MagneShake included;
//   AC-4  the same band stands across at least three ROF shots, each shot
//         landing floor(Damage x Verses) on the plant, with the ripple phase
//         advancing (falling one a frame, resetting +44) and the band's `head`
//         never falling back -- no restart, no pulse;
//   AC-2  nothing retracts (`tail > 0`) before the Stop, and the Stop retracts
//         the one band once and removes it inside 20 frames.
//
// The weapon's ROF, Damage and Verses are read from the loaded rules in-page
// (`attackAndSample`), never hard-coded; the plant is selected so its health
// bar shows each hit to whoever watches the recording, and `spyBuildingDamage`
// records the hits themselves, because the AI house repairs its building
// between polls (AutoRepairTrait, 8 hp a step).
//
// Speed: the harness runs the game at speed 6 (E2E_GAME_SPEED, 60 ticks/s);
// the tables carry sim ticks next to seconds.
import {
    ObjectType, spawnCast, spawnOnTile, orFail, castSelect,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import {
    addToCast, buildingState, spyBuildingDamage, buildingHits, healsLine,
    beamGroups, attackAndSample, beamState, beamCountPerTick, stopAndSample,
} from '../lib/magnetron.mjs';

export const description =
    'A Magnetron shooting a building holds one continuous band across three ROF shots, each landing its '
    + 'damage, and retracts it only on the Stop';

const BUILDING = 'GAPOWR';
/** Cast offsets from the anchor, and the plant's top-left cell from the lifter. */
const LIFTER = [0, 6];
const PLANT_FROM_LIFTER = [4, 0];
/** Shots the band must survive (AC-4 asks for at least three). */
const SHOTS = 3;
/**
 * Ticks sampled from the first shot. MagneShake is ROF=110, so three shots land
 * inside 220 ticks and this leaves the band seen standing well past the third.
 * A constant, not `SHOTS * attack.rof`: the order and the sampling are one
 * evaluate, so the loop's length is fixed before the weapon's rules come back --
 * and the run asserts the span it actually covered against the ROF it read.
 */
const SAMPLE_TICKS = 380;
/** How long the sampler waits for the first shot (the Magnetron drives into range). */
const APPROACH_MS = 25_000;
/** Ticks sampled after the Stop, and the deadline the band must be gone by. */
const RETRACT_TICKS = 60;
/** Retail retracts 0.05 a frame: 20 frames end to end, plus the frame the end is noticed on. */
const RETRACT_DEADLINE = 30;
/**
 * WaveEC's reset: UpdateWave puts 20 back to 64, a rise of 44. The phase runs on
 * the wall clock, so a stalled frame across a reset reads 44 minus the stall:
 * only the upper bound decides. A wave RE-OPENING starts WaveEC at 100, so from a
 * phase p (20..64) it shows as a rise of 100 - p, between 36 and 80: this bound
 * catches a re-opening only from a phase under 53. The `settled` check below
 * catches the rest, because a re-opened wave stays above 64 for its first 36
 * frames.
 */
const PHASE_RESET = 44;
const PHASE_RESET_SLACK = 3;
/** Sim ticks per wall second at speed 6. */
const TICKS_PER_SECOND = 60;

const seconds = (ticks) => (ticks / TICKS_PER_SECOND).toFixed(2);

/** `1111111...` -- the per-tick counts as one readable cell. */
const countsLine = (rows) => rows.map((row) => row.count).join('');

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // ------------------------------------------------------------- the cast
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, ...LIFTER],
    });
    log(`  cast ${JSON.stringify(cast)}`);
    const lifterTile = { rx: cast.lifter[2], ry: cast.lifter[3] };
    const plantTile = {
        rx: lifterTile.rx + PLANT_FROM_LIFTER[0],
        ry: lifterTile.ry + PLANT_FROM_LIFTER[1],
    };
    const spawned = orFail(await spawnOnTile(page, BUILDING, ObjectType.Building, plantTile, { house: 'enemy' }),
        `spawn ${BUILDING}`);
    const plant = await addToCast(page, 'plant', spawned.id);
    log(`  plant ${JSON.stringify(plant)}`);
    log(`  geometry: Magnetron at ${lifterTile.rx},${lifterTile.ry}, plant`
        + ` ${plant.foundation.width}x${plant.foundation.height} from ${plant.tile.rx},${plant.tile.ry}`);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);
    expect(framed.shrouded.length === 0, 'and nobody is left in the black at framing time', framed);

    // The plant is selected so its health bar draws: the hits this run asserts
    // on have to be visible to whoever watches the recording.
    await castSelect(page, ['plant', 'lifter']);
    await markAction(page, {
        caption: 'magnetron-building-beam\none band across three shots on a building, retracted only on the Stop'
            + ' (AC-1, AC-2, AC-4)',
    });

    // -------------------------------------------------------- the attack
    section('the attack');
    const before = await buildingState(page, 'plant');
    const spy = await spyBuildingDamage(page, 'plant');
    log(`  recording the plant's hits and heals from tick ${spy.tick};`
        + ` ${BUILDING} Strength=${before.strength}, hp ${before.hp}`);
    await caption(page, 'magnetron-building-beam\nAC-1, AC-4: the Magnetron opens on the power plant --'
        + ' one band, held across every shot (SPEC-MAG-70, SPEC-MAG-76)');
    // The order and the sampling are ONE evaluate (`attackAndSample`): a round
    // trip between them costs ~30 frames of the opening, and `weapon: 'versus'`
    // is what makes the sim pick MagneShake for a building instead of the lift
    // beam the primary would force. The sampler starts counting on the tick the
    // band appears -- the first shot, after the drive into range.
    const { attack, rows } = await attackAndSample(page, 'lifter', 'plant', SAMPLE_TICKS, {
        weapon: 'versus',
        waitMs: APPROACH_MS,
        maxMs: (SAMPLE_TICKS + 120) * 25,
    });
    log(`  the Magnetron fires ${attack.weapon} (primary ${attack.primary}, secondary ${attack.secondary}):`
        + ` ROF=${attack.rulesRof} (effective ${attack.rof}), Damage=${attack.damage},`
        + ` Verses vs armour ${attack.armor} = ${attack.verses} -> ${attack.expectedHit} a hit,`
        + ` Range=${attack.range}, IsMagBeam=${attack.isMagBeam}`);
    expect(attack.isMagBeam,
        'the weapon the sim picks against a building is a magnetic-beam weapon (MagneShake)', attack);
    expect(rows.length > 0,
        `a band was drawn within ${APPROACH_MS / 1000} s of the attack order`, { rows: rows.length });
    const span = rows.at(-1).tick - rows[0].tick;
    log(`  sampled ${rows.length} ticks (${rows[0].tick} -> ${rows.at(-1).tick},`
        + ` ${seconds(span)} s at ${TICKS_PER_SECOND} ticks/s), asking for ${SAMPLE_TICKS}`);
    table('  the band across the shots, every 20th row', rows.filter((_, i) => i % 20 === 0),
        ['tick', 'count', 'groups', 'head', 'tail', 'ending', 'phase']);
    log(`  per-tick band count: ${countsLine(rows)}`);
    expect(span >= SHOTS * attack.rof,
        `the sample spans at least ${SHOTS} ROF periods (${SHOTS} x ${attack.rof} ticks)`,
        { span, wanted: SHOTS * attack.rof, rows: rows.length });

    section(`AC-1: one band, from the first shot through ${SHOTS} shots`);
    expect(rows.every((row) => row.count === 1),
        'AC-1: exactly one band on every sampled tick of the attack -- never two, never none',
        { bad: rows.filter((row) => row.count !== 1).slice(0, 5), counts: countsLine(rows) });
    const groups = beamGroups(rows);
    log(`  first fx_magwave group at tick ${groups.firstGroupTick}`);
    expect(!groups.bad, 'one fx_magwave group per band from the first render onward', groups);
    expect(rows.every((row) => row.tail === 0 && row.ending === false),
        'AC-2: nothing retracts while the attack is alive -- no tail before the Stop',
        rows.find((row) => row.tail !== 0 || row.ending !== false) ?? { rows: rows.length });
    const heads = rows.map((row) => row.head);
    expect(heads.every((head, i) => i === 0 || head >= heads[i - 1]),
        'AC-4: the band never restarts -- head only grows, and a shot does not reset it',
        { fellBack: rows.filter((row, i) => i > 0 && row.head < heads[i - 1]).slice(0, 5) });
    expect(heads.at(-1) === 1, 'and it stands at full length', { head: heads.at(-1) });

    // ------------------------------------------------------------ the shots
    section(`AC-4: ${SHOTS} shots of ${attack.expectedHit} at ROF spacing, one band throughout`);
    await caption(page, 'magnetron-building-beam\nAC-4: each ROF shot damages the plant while the SAME band'
        + ' stands -- the ripple travels, the beam does not restart');
    const recorded = await buildingHits(page, 'plant');
    const after = await buildingState(page, 'plant');
    const gaps = recorded.hits.slice(1).map((hit, i) => hit.tick - recorded.hits[i].tick);
    table('  the plant', [{
        id: after.id, at: after.at.join(','), hp: `${before.hp} -> ${after.hp}`,
        hits: recorded.hits.map((hit) => `${hit.amount}@${hit.tick}`).join('; ') || 'none',
        gaps: gaps.join(', ') || '-', heals: healsLine(recorded.heals),
    }], ['id', 'at', 'hp', 'hits', 'gaps', 'heals']);
    expect(recorded.hits.length >= SHOTS,
        `AC-4: the plant took at least ${SHOTS} hits while the band stood`,
        { hits: recorded.hits, sampledTicks: rows.length });
    expect(recorded.hits.every((hit) => hit.amount === attack.expectedHit),
        `AC-4: every shot lands floor(Damage ${attack.damage} x Verses ${attack.verses}) = ${attack.expectedHit}`,
        { expected: attack.expectedHit, amounts: recorded.hits.map((hit) => hit.amount) });
    // ROF spacing: the cooldown is `weapon.rof` ticks and the sim starts it on
    // the shot, so consecutive hits sit one ROF apart give or take the tick the
    // projectile spends in flight.
    const rofSlack = Math.max(4, Math.round(attack.rof * 0.1));
    expect(gaps.length >= SHOTS - 1 && gaps.every((one) => Math.abs(one - attack.rof) <= rofSlack),
        `AC-4: consecutive shots sit ROF=${attack.rof} ticks apart (+/-${rofSlack})`,
        { gaps, rof: attack.rof, ticks: recorded.hits.map((hit) => hit.tick) });
    expect(after.hp < before.hp && !after.dead,
        'the plant is taking the hits and still standing', { before: before.hp, after: after.hp, dead: after.dead });

    // ----------------------------------------------------------- the ripple
    section('AC-4: the ripple advances, and the band does not re-open');
    const phases = rows.map((row) => row.phase);
    const rises = phases.flatMap((phase, i) => i && phase > phases[i - 1]
        ? [phase - phases[i - 1] + rows[i].tick - rows[i - 1].tick] : []);
    const distinct = new Set(phases).size;
    log(`  WaveEC over the sample: ${phases[0]} -> ${phases.at(-1)},`
        + ` ${distinct} distinct values, ${rises.length} resets of ${[...new Set(rises.map((r) => r.toFixed(1)))].join('/')}`);
    expect(distinct > 10,
        'AC-4: the ripple phase (WaveEC) advances every frame -- the band is animated, not frozen',
        { distinct, first: phases[0], last: phases.at(-1) });
    expect(rises.length > 0 && rises.every((rise) => Math.abs(rise - PHASE_RESET) <= PHASE_RESET_SLACK),
        `AC-4: the rise plus elapsed ticks equals the ${PHASE_RESET} of WaveEC's 20 -> 64 reset`
        + ` (+/-${PHASE_RESET_SLACK}) -- a shot does not re-open the wave at 100`,
        { rises, wanted: PHASE_RESET });
    // WaveEC starts at 100 and never returns above 64 once it has cycled: a
    // value back at 100 would be a new wave wearing the old one's place.
    const settled = rows.filter((row) => row.tick - rows[0].tick > 85);
    expect(settled.length > 0 && settled.every((row) => row.phase <= 64.5),
        'AC-1/AC-4: WaveEC never climbs back to its 100 start -- no shot replaced the band',
        { over: settled.filter((row) => row.phase > 64.5).slice(0, 5), samples: settled.length });

    // ---------------------------------------------------------- the Stop
    section('AC-2: the Stop is what retracts it');
    await caption(page, 'magnetron-building-beam\nAC-2: Stop ends the attack -- the band freezes and retracts'
        + ' 0.05/frame, and only then (SPEC-MAG-73)');
    const { stopTick, bandsAtStop, rows: retract } = await stopAndSample(page, 'lifter', RETRACT_TICKS);
    expect(bandsAtStop === 1, 'AC-2: the band is standing on the tick of the Stop', { bandsAtStop, stopTick });
    table('  after the Stop, every 2nd row', retract.filter((_, i) => i % 2 === 0),
        ['tick', 'count', 'groups', 'head', 'tail', 'ending', 'phase']);
    log(`  per-tick band count from the Stop at tick ${stopTick}: ${countsLine(retract)}`);
    const retracting = retract.filter((row) => row.count === 1 && row.tail > 0);
    const gone = retract.find((row) => row.count === 0);
    expect(retract.every((row) => row.count <= 1),
        'AC-2: the ending band is still the one band -- the Stop draws nothing new',
        retract.find((row) => row.count > 1) ?? { rows: retract.length });
    expect(retracting.length > 0,
        'AC-2: the band retracts on the Stop (tail rises from the muzzle)',
        { tails: retract.map((row) => row.tail).join(' ') });
    expect(!!gone && gone.tick - stopTick <= RETRACT_DEADLINE,
        `AC-2: and it is gone within ${RETRACT_DEADLINE} ticks of the Stop (retail: 20 frames at 0.05 a frame)`,
        { stopTick, goneTick: gone?.tick,
            ticks: gone ? gone.tick - stopTick : null, counts: countsLine(retract) });

    const quiet = await beamState(page);
    log(`  after the Stop: ${quiet.waves.length} bands, ${quiet.groups} fx_magwave groups at tick ${quiet.t}`);
    expect(quiet.waves.length === 0 && quiet.groups === 0,
        'AC-2: nothing is drawn once the attack is over', quiet);

    await caption(page, `Done: one band across ${recorded.hits.length} shots of ${attack.expectedHit} hp,`
        + '\nretracted once on the Stop (AC-1, AC-2, AC-4)');
}
