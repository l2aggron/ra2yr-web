// The Magnetron's beam is a CHANNELLED attack, and the drop point is a cell
// beside the Magnetron -- never the Magnetron itself (SPEC-MAG-4/9/13/26).
//
// Two id spaces meet in this file, so every assertion says which one it is in:
//
//   * the LIFT criteria (yr-magnetron-lift AC-1 the lift, AC-2 the pull, AC-3
//     the release and the drop cell) -- unchanged, labelled `AC-n`;
//   * the BEAM criteria (yr-magnetron-beam-continuity) -- labelled `beam AC-n`.
//     beam AC-1 one band per firer from the shot to the end of the attack,
//     beam AC-2 the retraction happens at the end of the attack and nowhere
//     else, beam AC-3 the band extends once over 20 frames then stands,
//     beam AC-5 exactly one band on every tick of the first 40 of the pull,
//     beam AC-6 the band is retail's background modulation (CustomBlending,
//     DstColor/One) with no MagnaBeamColor tint.
//
// beam AC-6 REPLACES the lift's old AC-5 colour check. Retail's WaveClass never
// reads [AudioVisual] MagnaBeamColor (its only reader is the RadBeam eruption
// @0x6FD620): the magnetic wave brightens the BACKGROUND it covers per channel
// and has no colour of its own (SPEC-MAG-75, superseding SPEC-MAG-19's tint).
// The key is still parsed and still reported next to the blend factors, so a
// regression that re-introduces a tint is visible in the same table.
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
    ObjectType, spawnCast, castSelect, markAction,
    revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { magnetronState, beamState, beamCountPerTick, beamGroups, stopAndSample, attackAndSample, BLEND } from '../lib/magnetron.mjs';

export const description =
    'Magnetron hold: one continuous band lifts a tank from the shot to the Stop, the attack task runs for '
    + 'the whole hold, and Stop drops it where it hangs -- never onto the Magnetron cell';

/**
 * The hold loop's budget. The channel is SHORT -- the pull ends itself on
 * arrival about 200 ticks (3.3 s) after the shot, and the release the Stop is
 * supposed to cause has to happen inside it: a loop of 20 quarter-second polls
 * left the Stop 800 ticks after the beam was already off, which is how the
 * first run of this rewrite found the band gone before it ever pressed S.
 */
const HOLD_SAMPLES = 6;
const HOLD_POLL_MS = 60;
/**
 * The hold loop ends this many ticks after the band opened, whatever the poll
 * cadence did: under load a poll costs far more than its 60 ms, and the Stop
 * still has to land inside the ~200-tick channel.
 */
const HOLD_TICKS = 110;
/** The polls the landing phases may take, where there is no hurry. */
const POLL_MS = 250;
/**
 * Ticks the per-tick sampler records once the band exists. beam AC-5 is about
 * the first 40; the extra rows show the band standing at full length past the
 * 20-frame extension, and every tick spent here is a tick of the channel the
 * Stop still has to fit into.
 */
const OPENING_TICKS = 45;
/** Retail extends 0.05 a frame: full length in 20 frames, plus a frame of slack. */
const EXTEND_DEADLINE = 25;
/** beam AC-5's window: the count must be 1 on every one of these. */
const OPENING_WINDOW = 40;
/**
 * Rows the window must hold. A row is a rendered frame and one frame can catch
 * up several ticks, so this asks for a row on at least every other tick: a
 * window of a handful of rows would pass the count check on almost nothing.
 */
const MIN_OPENING_ROWS = OPENING_WINDOW / 2;
/**
 * How long the sampler waits for the shot: the victim is 9 cells away and the
 * Magnetron drives into range before it fires.
 */
const APPROACH_MS = 20_000;
/** Ticks sampled after the Stop, and the deadline the band must be gone by. */
const RETRACT_TICKS = 60;
/**
 * Retail retracts 0.05 a frame, so a full-length band is gone in 20 frames; the
 * slack covers the frame the end of the attack is noticed on.
 */
const RETRACT_DEADLINE = 30;
/**
 * The tail the last retracting row must reach: the band is removed when the tail
 * meets the head, so its last drawn frame has the tail within a frame or two of 1.
 * ceiling: 0.15 is three frames of retraction; a render under about 15 fps can
 * skip more than that and turn a correct band red. Read the frame rate first.
 */
const RETRACT_LAST_TAIL = 0.85;
/**
 * How far the frozen near end may sit from the victim's position on the tick of
 * the Stop: the frame that notices the end can come a tick later, and the pull
 * drags the victim about 14 leptons a tick.
 */
const NEAR_END_REACH = 64;
/** The far end is the muzzle, raised 50: its FLH plus the lift stay inside this, in leptons. */
const FAR_END_REACH = 300;

/** Chebyshev tile distance between the victim and the lifter in one sample. */
const gap = (state) => Math.max(
    Math.abs(state.vic[0] - state.lift[0]),
    Math.abs(state.vic[1] - state.lift[1]),
);

/** `1111111...` -- the per-tick counts as one readable cell. */
const countsLine = (rows) => rows.map((row) => row.count).join('');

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
        caption: 'magnetron-hold-and-release\none band from the shot to the Stop, then the tank falls'
            + ' (AC-1, AC-2, AC-3; beam AC-1, AC-2, AC-3, AC-5, AC-6)',
    });

    // ------------------------------------------------- the opening 40 ticks
    await caption(page, 'magnetron-hold-and-release\nbeam AC-5, AC-1, AC-3: the pull opens with ONE band,'
        + ' extending once over 20 frames (SPEC-MAG-70, SPEC-MAG-74)');
    section('beam AC-5: one band on every tick of the first 40 of the pull');
    // The order and the sampling share ONE evaluate: with the caption's round
    // trip between them the first row landed 31 frames after the shot, past the
    // whole extension, and the opening frames are the window beam AC-5 is about.
    // The sampler starts counting on the tick the band appears, which is the
    // shot -- not the tick the order was given, in case the firer has to close.
    const { attack, rows: opening } = await attackAndSample(page, 'lifter', 'victim', OPENING_TICKS,
        { waitMs: APPROACH_MS });
    expect(attack.weapon === 'MagneticBeam', 'the Magnetron opens with its magnetic beam', attack);
    expect(opening.length > 0,
        `a band was drawn within ${APPROACH_MS / 1000} s of the attack order`, { rows: opening.length });
    // A row is a rendered frame, and one frame can catch up several ticks, so
    // the window is counted in ticks and never in rows.
    const openingTick = opening[0].tick;
    expect(opening.at(-1).tick - openingTick >= OPENING_WINDOW - 1,
        `the sampler spans at least ${OPENING_WINDOW} ticks of it`,
        { rows: opening.length, span: opening.at(-1).tick - openingTick });
    table('  the first ticks of the band, every 4th row', opening.filter((_, i) => i % 4 === 0),
        ['tick', 'count', 'groups', 'head', 'tail', 'ending', 'phase']);
    log(`  per-tick band count from tick ${opening[0].tick}: ${countsLine(opening)}`);
    const opened = opening.filter((row) => row.tick - openingTick < OPENING_WINDOW);
    expect(opened.length >= MIN_OPENING_ROWS,
        `beam AC-5: the window holds at least ${MIN_OPENING_ROWS} rows, so the count below is read on most ticks`,
        { rows: opened.length, ticks: OPENING_WINDOW });
    expect(opened.every((row) => row.count === 1),
        `beam AC-5: exactly one band on every one of the first ${OPENING_WINDOW} ticks -- never two`,
        { bad: opened.filter((row) => row.count !== 1).slice(0, 5), counts: countsLine(opened) });
    expect(opening.every((row) => row.count === 1),
        'beam AC-1: and it stays exactly one for every tick sampled',
        { bad: opening.filter((row) => row.count !== 1).slice(0, 5), counts: countsLine(opening) });
    const groups = beamGroups(opening);
    log(`  first fx_magwave group at tick ${groups.firstGroupTick}`);
    expect(!groups.bad, 'one fx_magwave group per band from the first render onward', groups);

    section('beam AC-3: the band extends once over 20 frames, then stands');
    const heads = opening.map((row) => row.head);
    const fullAt = opening.find((row) => row.head === 1);
    expect(heads[0] < 1,
        'beam AC-3: the band is caught extending -- the first tick of it is not already full length',
        { firstHead: heads[0], heads: heads.slice(0, 25).join(' ') });
    expect(fullAt && fullAt.tick - opening[0].tick <= EXTEND_DEADLINE,
        `beam AC-3: it reaches full length within ${EXTEND_DEADLINE} ticks (retail: 0.05 a frame, 20 frames)`,
        { ticks: fullAt ? fullAt.tick - opening[0].tick : null, heads: heads.slice(0, 30).join(' ') });
    expect(heads.every((head, i) => i === 0 || head >= heads[i - 1]),
        'beam AC-3: head only ever grows -- the band extends once, it does not restart',
        { heads: heads.join(' '), fellBack: opening.filter((row, i) => i > 0 && row.head < heads[i - 1]).slice(0, 5) });
    expect(heads.at(-1) === 1,
        `beam AC-3: it stands at full length by tick ${opening.at(-1).tick}`
        + ` (${opening.at(-1).tick - opening[0].tick} ticks after the shot)`,
        { head: heads.at(-1), heads: heads.join(' ') });
    expect(opening.every((row) => row.tail === 0 && row.ending === false),
        'beam AC-2: nothing retracts while the attack is alive',
        opening.find((row) => row.tail !== 0 || row.ending !== false) ?? { rows: opening.length });

    // ------------------------------------------------------------- the hold
    // One caption for the whole hold window: the channel is ~200 ticks end to
    // end and every caption costs a round trip out of it, so the lift half and
    // the band half of this phase are read off the same frames.
    await caption(page, 'magnetron-hold-and-release\nAC-1 lift, AC-2 pull, beam AC-1, beam AC-6:'
        + ' the tank hangs and closes on the lifter under ONE band,\nblend DstColor/One, no MagnaBeamColor tint (SPEC-MAG-4, SPEC-MAG-75)');
    const held = [];
    const beams = [];
    // The loop ends as soon as it has its samples OR the channel does -- the
    // Stop below must land while the beam is still on, and the pull ends itself
    // on arrival.
    for (let i = 0; i < 40 && held.length < HOLD_SAMPLES; i++) {
        await page.waitForTimeout(HOLD_POLL_MS);
        const state = await magnetronState(page);
        if (state.t - openingTick >= HOLD_TICKS) {
            if (state.held) held.push(state);
            break;
        }
        if (state.held) held.push(state);
        // Sampled from inside the hold loop, because the wave has to be read
        // while `beam !== null`, not after.
        if (state.held && state.beam !== null && beams.length < 6) beams.push(await beamState(page));
        if (held.length && state.beam === null) break;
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

    // ------------------------------- the band through the hold, and its blend
    // The reads themselves happened inside the hold loop above, under the
    // caption that names these two: the assertions are made here, but nothing
    // is polled, because the Stop below still has to land inside the channel.
    section('beam AC-1 and AC-6: one band, drawn as retail background modulation');
    table('  the band while the beam is on', beams.map((sample) => ({
        t: sample.t, bands: sample.waves.length, groups: sample.groups,
        meshes: sample.waves.map((wave) => wave.meshes).join('|') || '-',
        head: sample.waves.map((wave) => wave.head).join('|') || '-',
        tail: sample.waves.map((wave) => wave.tail).join('|') || '-',
        blend: sample.waves.map((wave) => `${wave.blending}:${wave.blendSrc}/${wave.blendDst}`).join('|') || '-',
        tint: sample.waves.map((wave) => (wave.color ? 'TINTED' : 'none')).join('|') || '-',
    })), ['t', 'bands', 'groups', 'meshes', 'head', 'tail', 'blend', 'tint']);
    log(`  wanted blend: blending=${BLEND.custom} (CustomBlending), src=${BLEND.dstColor} (DstColor),`
        + ` dst=${BLEND.one} (One), equation=${BLEND.add} (AddEquation)`);
    log(`  [AudioVisual] MagnaBeamColor=${beams[0]?.magnaBeamColor.join(',') ?? 'unread'}`
        + ' -- parsed, and NOT read by the wave (SPEC-MAG-75)');
    expect(beams.length > 0, 'the beam was sampled while it was on', { samples: beams.length });
    expect(beams.every((sample) => sample.waves.length === 1),
        'beam AC-1: exactly one band is drawn for the whole hold',
        beams.find((sample) => sample.waves.length !== 1) ?? { samples: beams.length });
    expect(beams.every((sample) => sample.waves.every((wave) => wave.meshes === 2)),
        'the one band is two draws of one quad (retail gain needs the pair)',
        beams.find((sample) => sample.waves.some((wave) => wave.meshes !== 2)) ?? { samples: beams.length });
    expect(beams.every((sample) => sample.waves.every((wave) => wave.tail === 0 && wave.ending === false)),
        'beam AC-2: no retraction anywhere in the hold',
        beams.find((sample) => sample.waves.some((wave) => wave.tail !== 0)) ?? { samples: beams.length });
    expect(beams.every((sample) => sample.waves.every((wave) =>
        wave.blending === BLEND.custom
        && wave.blendSrc === BLEND.dstColor
        && wave.blendDst === BLEND.one
        && wave.blendEquation === BLEND.add)),
        'beam AC-6: the band multiplies the background -- CustomBlending, DstColor x One',
        { wanted: { blending: BLEND.custom, blendSrc: BLEND.dstColor, blendDst: BLEND.one, blendEquation: BLEND.add },
            seen: beams.flatMap((sample) => sample.waves.map((wave) => ({
                blending: wave.blending, blendSrc: wave.blendSrc, blendDst: wave.blendDst, blendEquation: wave.blendEquation }))) });
    expect(beams.every((sample) => sample.waves.every((wave) => wave.color === null)),
        'beam AC-6: the shader carries no colour uniform -- MagnaBeamColor tints nothing',
        { magnaBeamColor: beams[0]?.magnaBeamColor,
            seen: beams.flatMap((sample) => sample.waves.map((wave) => wave.color)) });

    // ---------------------------------------------------------- the release
    section('Stop (the S key) releases it on the spot, and the band retracts');
    await caption(page, 'magnetron-hold-and-release\nAC-3 release, beam AC-2: Stop ends the attack --'
        + ' the band freezes and retracts 0.05/frame, the tank falls (SPEC-MAG-9/13)');
    const beforeStop = await magnetronState(page);
    // The Stop only decides anything while the attack is still on: retail ends
    // the wave on arrival too, and a Stop pressed after that would be watching
    // an end it did not cause.
    expect(beforeStop.held && beforeStop.beam !== null,
        'the Stop lands inside the channel -- the beam is still on when S is pressed',
        beforeStop);
    const { stopTick, bandsAtStop, atStop, rows: retract } = await stopAndSample(page, 'lifter', RETRACT_TICKS);
    expect(bandsAtStop === 1, 'beam AC-2: the band is standing on the tick of the Stop', { bandsAtStop, stopTick });
    table('  after the Stop, every 2nd row', retract.filter((_, i) => i % 2 === 0),
        ['tick', 'count', 'groups', 'head', 'tail', 'ending', 'phase']);
    log(`  per-tick band count from the Stop at tick ${stopTick}: ${countsLine(retract)}`);
    const retracting = retract.filter((row) => row.count === 1 && row.tail > 0);
    const gone = retract.find((row) => row.count === 0);
    expect(retract.every((row) => row.count <= 1),
        'beam AC-2: the ending band is still the one band -- the Stop draws nothing new',
        retract.find((row) => row.count > 1) ?? { rows: retract.length });
    expect(retracting.length > 0,
        'beam AC-2: the band retracts on the Stop',
        { tails: retract.map((row) => row.tail).join(' ') });
    // Which end it withdraws from, and that it withdraws all the way: the frozen
    // near end is the victim (SPEC-MAG-91), the far end the muzzle, and the tail
    // only rises until it meets the head.
    const dist = (a, b) => (a && b ? Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])) : null);
    const tails = retracting.map((row) => row.tail);
    const ends = {
        victimAtStop: atStop.victim, lifterAtStop: atStop.lifter,
        near: retracting[0]?.near, far: retracting[0]?.far,
        nearFromVictim: retracting.map((row) => dist(row.near, atStop.victim)),
        farFromLifter: retracting.map((row) => dist(row.far, atStop.lifter)),
        tails: tails.join(' '),
        frozen: retracting.every((row) => JSON.stringify([row.near, row.far])
            === JSON.stringify([retracting[0].near, retracting[0].far])),
    };
    log(`  the retracting band's ends: near ${JSON.stringify(ends.near)}, far ${JSON.stringify(ends.far)};`
        + ` victim at the Stop ${JSON.stringify(atStop.victim)}, lifter ${JSON.stringify(atStop.lifter)}`);
    expect(retracting.length > 0 && ends.frozen
        && ends.nearFromVictim.every((gap) => gap !== null && gap <= NEAR_END_REACH)
        && ends.farFromLifter.every((gap) => gap !== null && gap <= FAR_END_REACH),
        'beam AC-2: it withdraws from the victim, its near end, toward the muzzle (SPEC-MAG-91), on frozen ends',
        ends);
    expect(tails.every((tail, i) => i === 0 || tail >= tails[i - 1]) && tails.at(-1) >= RETRACT_LAST_TAIL,
        `beam AC-2: the tail only rises, and reaches ${RETRACT_LAST_TAIL} before the band is removed`, ends);
    expect(!!gone && gone.tick - stopTick <= RETRACT_DEADLINE,
        `beam AC-2: and it is gone within ${RETRACT_DEADLINE} ticks of the Stop (retail: 20 frames at 0.05 a frame)`,
        { stopTick, goneTick: gone?.tick,
            ticks: gone ? gone.tick - stopTick : null, counts: countsLine(retract) });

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

    const quiet = await beamState(page);
    log(`  after the release: ${quiet.waves.length} bands, ${quiet.groups} fx_magwave groups at tick ${quiet.t}`);
    expect(quiet.waves.length === 0 && quiet.groups === 0,
        'beam AC-2: nothing is drawn once the attack is over', quiet);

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

    await caption(page, 'Done: one band from the shot to the Stop, retracted once on the Stop,'
        + '\nand the tank landed intact beside the Magnetron (AC-1, AC-2, AC-3; beam AC-1, AC-2, AC-3, AC-5, AC-6)');
}
