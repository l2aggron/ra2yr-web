// The Magnetron's beam is a CHANNELLED attack, and the drop point is a cell
// beside the Magnetron -- never the Magnetron itself (SPEC-MAG-4/9/13/26).
//
// Discharges yr-magnetron-lift AC-1 (the lift), AC-2 in its observable half
// (the victim closes on the lifter while it hangs), AC-3 (the beam stops, the
// victim falls) and AC-5 (the beam is drawn in [AudioVisual] MagnaBeamColor,
// SPEC-MAG-16/19). The other half of AC-2 -- that the victim neither moves nor
// fires on its own -- is not decided here: `magnetronState` reads `tasks` and
// `target` off the LIFTER, so there is no victim-side order state to assert on
// from a scenario; the unit tests in src/test/game/Magnetron.test.ts pin it.
//
// Retail: the hold is opened by TechnoClass::ImbueLocomotor 0x710000 and closed
// only by TechnoClass::ReleaseLocomotor 0x70FEE0, whose callers are the ends of
// an attack -- UnitClass::EnterIdleMode 0x7389BF (Stop), FootClass::
// AssignDestination 0x4D9509 (a move order), BulletClass::Detonate 0x4695FD (a
// beam at somebody else) and the Cruising handler 0x54BFF0 (arrival). The pull
// destination comes from JumpjetLocomotionClass::MoveTo 0x54B1C0, which replaces
// the Magnetron's coordinate with MapClass::NearByLocation 0x56DC20 over
// SpeedType::Hover / MovementZone::Fly -- and that refuses the Magnetron's own,
// occupied, cell (CellClass::IsClearToMove 0x4834A0, ignoreVehicles = false).
import {
    ObjectType, spawnCast, castAttack, castStop, castSelect, markAction,
    revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { magnetronState, beamState } from '../lib/magnetron.mjs';

export const description =
    'Magnetron hold: the beam lifts a tank, the attack task runs for the whole hold, Stop drops it '
    + 'where it hangs, and never onto the Magnetron cell';

const HOLD_SAMPLES = 20;
const POLL_MS = 250;
// The tint the renderer must use is MagnaBeamColor / 255; a shader uniform is a
// float, so the comparison needs a tolerance rather than equality.
const COLOR_EPS = 1e-3;

/** Chebyshev tile distance between the victim and the lifter in one sample. */
const gap = (state) => Math.max(
    Math.abs(state.vic[0] - state.lift[0]),
    Math.abs(state.vic[1] - state.lift[1]),
);

export async function run({ page, config, expect, table, section, log }) {
    // The harness set the lobby to E2E_GAME_SPEED before the game started; the
    // multiplier read here is what proves the setting took.
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        victim: ['HTNK', ObjectType.Vehicle, 9, 6],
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
        caption: 'magnetron-hold-and-release\nthe beam lifts a tank, Stop drops it where it hangs (AC-1, AC-2, AC-3, AC-5)',
    });

    const weapon = await castAttack(page, 'lifter', 'victim');
    expect(weapon === 'MagneticBeam', 'the Magnetron opens with its magnetic beam', { weapon });

    await caption(page, 'magnetron-hold-and-release\nAC-1 lift, AC-2 pull: the tank leaves the ground and closes on the lifter (SPEC-MAG-4)');
    const held = [];
    const beams = [];
    for (let i = 0; i < 60 && held.length < HOLD_SAMPLES; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held) held.push(state);
        // Sampled from inside the hold loop, because by the time the loop has
        // its 20 samples the beam may already be off: the wave has to be read
        // while `beam !== null`, not after.
        if (state.held && state.beam !== null && beams.length < 6) beams.push(await beamState(page));
    }
    table('  while held', held,
        ['t', 'hp', 'elev', 'held', 'vic', 'lift', 'tasks', 'target', 'magnetronVictim']);

    section('the hold');
    expect(held.length > 0, 'the beam lifts the tank', held[0]);
    expect(held.some((state) => state.elev > 1), 'the tank leaves the ground',
        { maxElevation: Math.max(...held.map((state) => state.elev)) });

    // Channelling is the window with a BEAM, not the window off the ground.
    // Retail ends the engagement at the drop (the Cruising handler releases with
    // the target flag set, so ReleaseLocomotor finishes on SetTarget(NULL)), and
    // MagnetizedTrait.getLifter() stops answering at that same moment -- so
    // `beam !== null` is "still channelled" and `held && beam === null` is
    // "already falling, nobody attacking it". The two clauses below are about
    // the channel and must be read off it.
    const channelled = held.filter((state) => state.beam !== null);
    expect(channelled.length > 0 && channelled.every((state) => state.tasks >= 1),
        'the attack task runs for the whole channel',
        { channelled: channelled.length, of: held.length,
            tasks: channelled.map((state) => state.tasks).join('') });
    expect(channelled.every((state) => state.target === state.magnetronVictim && state.target !== null),
        'the Magnetron keeps the tank as its target while the beam is on', channelled.at(-1));
    // AC-2, the half a scenario can decide: the victim is dragged toward the
    // lifter -- the Chebyshev tile gap shrinks across the channel. The other
    // half (the victim issues no orders of its own) has no victim-side state on
    // this probe and lives in the unit tests.
    expect(channelled.length >= 2 && gap(channelled.at(-1)) < gap(channelled[0]),
        'AC-2: the held tank closes on the Magnetron while it hangs',
        { first: { at: channelled[0]?.vic, lifter: channelled[0]?.lift, gap: channelled[0] && gap(channelled[0]) },
            last: { at: channelled.at(-1)?.vic, lifter: channelled.at(-1)?.lift,
                gap: channelled.at(-1) && gap(channelled.at(-1)) },
            samples: channelled.length });
    if (channelled.length) {
        const span = channelled.at(-1).t - channelled[0].t;
        log(`  the channel spans ${span} ticks (~${(span / 60).toFixed(1)} s at 60 ticks/s, speed 6)`);
    }

    section('AC-5: the beam is drawn in MagnaBeamColor');
    await caption(page, 'magnetron-hold-and-release\nAC-5: beam drawn in MagnaBeamColor (SPEC-MAG-16/19)');
    // One more live read under the AC-5 caption, so the recording shows the wave
    // while the assertion is being made; it only counts while the beam is on.
    for (let i = 0; i < 6 && beams.length < 10; i++) {
        const state = await magnetronState(page);
        if (state.beam === null) break;
        beams.push(await beamState(page));
        await page.waitForTimeout(POLL_MS);
    }
    const wanted = beams[0] ? beams[0].magnaBeamColor.map((component) => component / 255) : null;
    table('  the wave meshes while the beam is on', beams.map((sample) => ({
        t: sample.t, waves: sample.waves.length,
        color: sample.waves.map((wave) => wave.color
            ? [wave.color.r, wave.color.g, wave.color.b].map((c) => +c.toFixed(3)).join(',')
            : 'none').join(' | ') || '-',
    })), ['t', 'waves', 'color']);
    log(`  [AudioVisual] MagnaBeamColor=${beams[0]?.magnaBeamColor.join(',') ?? 'unread'}`
        + ` -> shader ${wanted ? wanted.map((c) => c.toFixed(3)).join(',') : 'unread'}`);
    expect(beams.length > 0, 'the beam was sampled while it was on', { samples: beams.length });
    // >= 1, never === 1: Projectile.ts draws a second per-shot wave for 40
    // frames off the IsMagBeam weapon flag (a known divergence, SPEC-MAG-60).
    expect(beams.every((sample) => sample.waves.length >= 1),
        'AC-5: a magnetic wave is drawn for the whole hold',
        beams.find((sample) => sample.waves.length < 1) ?? { samples: beams.length });
    expect(beams.every((sample) => sample.waves.every((wave) => wave.color
        && Math.abs(wave.color.r - wanted[0]) < COLOR_EPS
        && Math.abs(wave.color.g - wanted[1]) < COLOR_EPS
        && Math.abs(wave.color.b - wanted[2]) < COLOR_EPS)),
        'AC-5: every wave is tinted with [AudioVisual] MagnaBeamColor / 255',
        { wanted, seen: beams.flatMap((sample) => sample.waves.map((wave) => wave.color)) });

    section('Stop (the S key) releases it on the spot');
    await caption(page, 'magnetron-hold-and-release\nAC-3 release: Stop ends the beam and the tank falls from where it hangs (SPEC-MAG-9/13)');
    const beforeStop = held.at(-1);
    await castStop(page, 'lifter');
    let released = null;
    for (let i = 0; i < 12 && !released; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (!state.held) released = state;
    }
    expect(!!released, `Stop releases the hold within ${(12 * POLL_MS) / 1000} s`,
        { stoppedOver: beforeStop.vic, releasedAtTick: released?.t });
    expect(released.magnetronVictim === null, 'the Magnetron drops its victim link',
        { magnetronVictim: released.magnetronVictim });
    expect(released.vic[0] === beforeStop.vic[0] && released.vic[1] === beforeStop.vic[1],
        'it falls from where it was, not from over the Magnetron',
        { stoppedOver: beforeStop.vic, fellAt: released.vic });

    await caption(page, 'magnetron-hold-and-release\nAC-5: the wave ends with the hold -- nothing drawn after the release (SPEC-MAG-16/19)');
    // A second of grace: the persistent band goes with MagnetizedTrait.getLifter(),
    // the per-shot wave of the last beam shot retracts over 40 frames (~0.7 s at
    // speed 6), and both have to be gone.
    await page.waitForTimeout(1200);
    const quiet = await beamState(page);
    log(`  after the release: ${quiet.waves.length} wave meshes at tick ${quiet.t}`);
    expect(quiet.waves.length === 0, 'AC-5: no magnetic wave is drawn once the beam is off', quiet);

    section('the landing');
    await caption(page, 'magnetron-hold-and-release\nAC-3: it comes down beside the Magnetron, never onto its own cell (SPEC-MAG-26)');
    let landed = null;
    for (let i = 0; i < 20 && !landed; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.elev === 0) landed = state;
    }
    expect(!!landed, 'it comes down', landed);
    expect(!(landed.vic[0] === landed.lift[0] && landed.vic[1] === landed.lift[1]),
        'the drop cell is NOT the Magnetron cell', { victim: landed.vic, lifter: landed.lift });
    expect(landed.hp > 0, 'the tank survives its own drop', { hp: landed.hp });
    expect(landed.inGroundLayer === true, 'it is back in the ground layer', landed);
    log(`  lift to landing: ${landed.t - held[0].t} ticks (~${((landed.t - held[0].t) / 60).toFixed(1)} s at 60 ticks/s, speed 6)`);

    await caption(page, 'Done: lifted, held in a MagnaBeamColor beam, dropped on Stop\nand landed intact beside the Magnetron (AC-1, AC-2, AC-3, AC-5)');
}
