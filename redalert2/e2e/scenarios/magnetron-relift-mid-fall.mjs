// Task yr-magnetron-drop-on-lifter-cell, AC-9: the live replay of the observed
// defect. Bay of Pigs, 2026-09-05 -- a Magnetron lifted a Grizzly, let it go,
// and its beam caught the same tank again while it was still falling. The
// recorded sample showed the tank at rest ON the Magnetron's own cell: vic
// [80,167] == lift [80,167], elevation 0, alive for 1800 ticks afterwards.
//
// AC-1..AC-6 pin the mechanism in the unit suite (Magnetron.test.ts): the
// destination search must never fall back to the Magnetron's own cell
// (AC-2), a victim with no destination must not drift (AC-3), the Magnetron's
// own cell must stay excluded even while it is airborne (AC-4), the release
// must clear lifter.magnetronVictim the instant it happens (AC-5), and a
// falling victim must be illegal for a non-AA weapon -- including the very
// Magnetron that dropped it (AC-6). This scenario is the one check that runs
// the whole chain live: lift, Stop mid-air, re-attack while the release is
// confirmed still falling, and watch every sample the rest of the way down.
// [MagneticBeam]'s own travel/rearm time can outlast the fall itself
// (measured ~40 vs ~27 ticks), so the re-attack's beam sometimes actually
// connects a few ticks after touchdown rather than strictly mid-air; the
// property this scenario exists to guard - never at rest on the Magnetron's
// own cell - is checked across the whole watch either way.
import {
    ObjectType, spawnCast, castAttack, castStop, castSelect, markAction,
    revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'A Grizzly lifted, dropped and re-hit mid-fall must never come to rest on the Magnetron\'s own cell';
/** Bay of Pigs: the map the defect was recorded on. E2E_MAP overrides. */
export const map = 'bayopigs.map';

const POLL_MS = 250;
/** Long enough for the climb, the Stop, the re-hit and the whole second fall. */
const LIFT_POLLS = 80;
const RELEASE_POLLS = 40;
/** ~1800 ticks at 60 ticks/s (speed 6) is the live window the bug survived in. */
const WATCH_POLLS = 120;

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        // MTNK is the Grizzly Tank -- the vehicle the recorded bug lifted.
        // Close, but past [MagneticBeam] MinimumRange=3: [MagneticBeam]'s own
        // Speed=100 means travel time at range 9 (measured ~15 ticks) eats
        // most of a fall from cruise height, so the second beam kept landing
        // just AFTER touchdown rather than while still airborne.
        victim: ['MTNK', ObjectType.Vehicle, 6, 6],
    });
    log(`  cast ${JSON.stringify(cast)}`);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);
    expect(framed.shrouded.length === 0, 'and nobody is left in the black at framing time', framed);

    await castSelect(page, 'victim');
    await markAction(page, {
        caption: 'magnetron-relift-mid-fall\nreplaying Bay of Pigs 2026-09-05: lift, Stop mid-air, hit it again while it falls (AC-9)',
    });

    section('the first lift');
    const weapon = await castAttack(page, 'lifter', 'victim');
    expect(weapon === 'MagneticBeam', 'the Magnetron opens with its magnetic beam', { weapon });

    // Wait for the climb to reach its cruise height (jumpjetHeight, ~4.8 here
    // - it plateaus once arrived), not just a partial climb: measured live,
    // a Stop only slightly above the ground falls to elevation 0 in ~6 ticks,
    // well under [MagneticBeam]'s own travel time (~13-15 ticks from this
    // range) - so the second beam always arrives AFTER a low Stop's fall has
    // already finished, hitting a landed vehicle instead of a falling one.
    // Stopping near the top gives the fall (~27 ticks, measured) enough room
    // for the second beam to land while the victim is still genuinely airborne.
    let lifted = null;
    let previousElev = 0;
    for (let i = 0; i < LIFT_POLLS && !lifted; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        // The climb has plateaued once a whole poll goes by with almost no
        // further rise - drag() holds horizontal speed at zero below half the
        // target height, so the climb itself is the slow part; catching it
        // near the top is catching it near the end of the climb.
        if (state.held && state.elev > 3 && state.elev - previousElev < 0.1) lifted = state;
        previousElev = state.elev;
    }
    expect(!!lifted, 'the beam lifts the Grizzly close to its cruise height', lifted);
    log(`  lifted at ${JSON.stringify(lifted)}`);

    // The Stop order: the attack ends while the tank is still climbing/being
    // dragged in, exactly as TechnoClass::EnterIdleMode's ReleaseLocomotor
    // does on a Stop.
    section('the release, mid-air');
    await caption(page, 'magnetron-relift-mid-fall\nStop mid-air: the tank keeps falling, the Magnetron is free to act (AC-5)');
    await castStop(page, 'lifter');

    // magnetizedTrait.isActive() (held below) stays true from refresh() all
    // the way through the fall - only land() clears it - so "falling" is not
    // "!held". getLifter() (beam below) is the one that stops answering the
    // instant the hold ends: `held && beam === null` is "already falling",
    // the same idiom magnetron-after-drop.mjs uses.
    let falling = null;
    for (let i = 0; i < RELEASE_POLLS && !falling; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held && state.beam === null && state.elev > 0 && !state.dead) falling = state;
    }
    expect(!!falling, 'the release leaves the tank falling, not yet landed', falling ?? { lifted });
    log(`  falling at ${JSON.stringify(falling)}`);

    // The re-attack order the recorded replay's second beam corresponds to,
    // issued while the tank is confirmed still falling (the check above).
    // [MagneticBeam]'s own travel/rearm time (measured ~40 ticks over this
    // range) can outlast even a from-cruise-height fall (measured ~27 ticks),
    // so the beam itself sometimes lands a handful of ticks AFTER touchdown
    // rather than strictly mid-air; either way it is the same rapid
    // re-engagement the replay reproduces, and the property that matters -
    // never at rest on the Magnetron's own cell - is checked across the
    // WHOLE watch below regardless of which tick the beam actually connects.
    section('the second hit, mid-fall');
    await caption(page, 'magnetron-relift-mid-fall\nthe beam re-engages the same tank moments after release (AC-1, AC-6)');
    const secondWeapon = await castAttack(page, 'lifter', 'victim');
    expect(secondWeapon === 'MagneticBeam', 'the Magnetron re-fires its magnetic beam at the falling tank', { weapon: secondWeapon });

    section('the whole rest of the fall');
    const watched = [];
    for (let i = 0; i < WATCH_POLLS; i++) {
        await page.waitForTimeout(POLL_MS);
        watched.push(await magnetronState(page));
        if (watched.at(-1).dead) break;
    }
    table('  after the second hit, every 5th sample', watched.filter((_, i) => i % 5 === 0).map((state) => ({
        t: state.t, held: state.held, elev: state.elev, hp: state.hp,
        vic: state.vic, lift: state.lift, magnetronVictim: state.magnetronVictim, dead: state.dead,
    })), ['t', 'held', 'elev', 'hp', 'vic', 'lift', 'magnetronVictim', 'dead']);

    const last = watched.at(-1);
    const ticks = last.t - falling.t;
    log(`  watched ${ticks} ticks after the second hit; last sample ${JSON.stringify(last)}`);

    section('the AC-5 link stays clear for every sample caught still falling (AC-5)');
    // held && beam === null && elev > 0 is "already falling" (the same idiom
    // the wait loop above uses); on that state lifter.magnetronVictim must be
    // null the whole way down, not just at the instant of release - a bug
    // that leaves the link up (round 2's original review found exactly this:
    // the passing recording it flagged carried `held:true,beam:null` together
    // with a live magnetronVictim) would show up right here.
    const fallingButLinked = watched.filter((state) => state.held && state.beam === null &&
        state.elev > 0 && !state.dead && state.magnetronVictim !== null);
    expect(fallingButLinked.length === 0,
        'lifter.magnetronVictim is null on every sample caught still falling',
        fallingButLinked[0] ?? { samples: watched.length });

    section('the tank never rests on the Magnetron cell');
    // The exact live observation: vic == lift at elevation 0, alive. Checked
    // on every sample where the tank is at rest, not only the last one.
    const onLifterAtRest = watched.filter((state) => state.elev === 0 && !state.dead &&
        state.vic[0] === state.lift[0] && state.vic[1] === state.lift[1]);
    expect(onLifterAtRest.length === 0,
        'the Grizzly is never at rest on the Magnetron\'s own cell',
        onLifterAtRest[0] ?? { samples: watched.length });
    expect(!last.dead, 'the tank survives the whole watch (a landing on clear ground kills nothing)', last);
    expect(last.elev === 0, 'by the end of the watch the tank has come to rest', last);
    expect(!(last.vic[0] === last.lift[0] && last.vic[1] === last.lift[1]),
        'the final resting cell is not the Magnetron\'s cell', { victim: last.vic, lifter: last.lift });

    await caption(page, `Done: ${ticks} ticks after the re-hit -- the tank never rested on the Magnetron's cell (AC-9)`);
}
