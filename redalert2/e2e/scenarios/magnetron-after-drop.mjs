// What the Magnetron does AFTER it drops its victim (SPEC-MAG-9/28).
//
// Discharges the post-drop idle of yr-magnetron-lift, the check that used to be
// a human one: after one drop the Magnetron stands idle and the tank stays where
// it landed until ordered again (SPEC-MAG-31..35).
//
// Retail ends the engagement on arrival. The Cruising handler 0x54BFF0 releases
// with the target flag set (`mov ecx,[eax+2B0h]; push 1; call 0x70FEE0` at
// 0x54C1CB), and that flag makes TechnoClass::ReleaseLocomotor 0x70FEE0 finish
// on `this->SetTarget(NULL)` (vtable +0x3C8). With no Target,
// FootClass::Mission_Attack 0x4D4DC0 calls EnterIdleMode(false, true) ->
// UnitClass::EnterIdleMode 0x738970 -> QueueMission(Mission::Guard = 5), and
// [TELE] CanPassiveAquire=no (TechnoClass::CanPassiveAcquireTargets 0x7091D0,
// TechnoTypeClass+0xD99) keeps the idle Magnetron from picking the same tank
// back up. Without that the standing order survives the drop, the victim is
// inside [MagneticBeam] MinimumRange=3, and the pair walks across the map.
import {
    ObjectType, spawnCast, castAttack, castSelect, markAction,
    revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'After the drop the Magnetron is idle: no target, no task, and over ~1800 ticks it never lifts the tank again';

const POLL_MS = 250;
// ~30 s of wall clock after the drop at 60 ticks/s: long enough for several
// [MagneticBeam] ROF=20 cycles and for the pre-fix loop to have re-lifted half
// a dozen times.
const WATCH_SAMPLES = 120;

export async function run({ page, config, expect, table, section, log }) {
    // The harness set the lobby to E2E_GAME_SPEED before the game started; the
    // tick rate measured after the drop is what proves the setting took.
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
        caption: 'magnetron-after-drop\nthe old human check of yr-magnetron-lift: after one drop the Magnetron stands idle\nand the tank stays where it landed until ordered again (SPEC-MAG-31..35)',
    });

    const weapon = await castAttack(page, 'lifter', 'victim');
    expect(weapon === 'MagneticBeam', 'the Magnetron opens with its magnetic beam', { weapon });

    // Wait for the lift, then for the drop (the hold ending).
    await caption(page, 'magnetron-after-drop\nthe one engagement: the beam lifts the tank and carries it in (SPEC-MAG-9)');
    let lifted = null;
    for (let i = 0; i < 80 && !lifted; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held) lifted = state;
    }
    section('the pull');
    expect(!!lifted, 'the beam lifts the tank', lifted);

    let dropped = null;
    const during = [];
    for (let i = 0; i < 120 && !dropped; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held) during.push(state);
        else dropped = state;
    }
    expect(!!dropped, 'the pull ends in a drop', dropped);
    log(`  at the drop ${JSON.stringify(dropped)}`);

    // The channel is the samples with a beam: MagnetizedTrait.getLifter() stops
    // answering the moment the hold ends, so `beam !== null` is "still held" and
    // `held && beam === null` is "already falling". SPEC-MAG-9/28 apply to the
    // first window only -- the attack is over from arrival, and the tank spends
    // the rest of the fall with nobody attacking it.
    const channelled = during.filter((state) => state.beam !== null);
    const falling = during.filter((state) => state.beam === null);
    table('  the pull, by phase', [
        { phase: 'channelled', samples: channelled.length, tasks: channelled.map((s) => s.tasks).join(''),
            target: channelled.at(-1)?.target ?? null },
        { phase: 'falling', samples: falling.length, tasks: falling.map((s) => s.tasks).join('') || '-',
            target: falling.at(-1)?.target ?? null },
    ], ['phase', 'samples', 'tasks', 'target']);

    expect(channelled.length > 0 && channelled.every((state) => state.tasks === 1),
        'the attack task runs for the whole channel',
        { tasks: channelled.map((state) => state.tasks).join('') });
    expect(channelled.every((state) => state.target === state.magnetronVictim && state.target !== null),
        'the Magnetron keeps the tank as its target while the beam is on', channelled.at(-1));
    expect(falling.every((state) => state.target === null && state.tasks === 0),
        'the attack ends with the beam, not with the landing',
        falling.find((state) => state.target !== null || state.tasks !== 0) ?? { fallingSamples: falling.length });

    // Retail's SetTarget(NULL): the attack is over the moment the victim arrives.
    section('the drop');
    await caption(page, 'magnetron-after-drop\nthe arrival ends the engagement: no target, no task, no victim link (SPEC-MAG-31/32)');
    expect(dropped.target === null, 'the drop clears the Magnetron target', { target: dropped.target });
    expect(dropped.tasks === 0, 'the drop ends the attack task', { tasks: dropped.tasks });
    expect(dropped.magnetronVictim === null, 'the Magnetron drops its victim link',
        { magnetronVictim: dropped.magnetronVictim });

    await caption(page, 'magnetron-after-drop\nthe watch: ~30 s with nobody ordered -- the Magnetron must never lift it again (SPEC-MAG-33..35)');
    const after = [];
    for (let i = 0; i < WATCH_SAMPLES; i++) {
        await page.waitForTimeout(POLL_MS);
        after.push(await magnetronState(page));
    }
    const last = after.at(-1);
    const ticks = last.t - dropped.t;
    const seconds = (WATCH_SAMPLES * POLL_MS) / 1000;
    const ticksPerSecond = ticks / seconds;
    table('  after the drop, every 10th sample', after.filter((_, i) => i % 10 === 0).map((state) => ({
        t: state.t, held: state.held, elev: state.elev, hp: state.hp,
        vic: state.vic, lift: state.lift, target: state.target, tasks: state.tasks,
    })), ['t', 'held', 'elev', 'hp', 'vic', 'lift', 'target', 'tasks']);
    log(`  watched ${ticks} ticks (~${seconds} s) after the drop`);

    section('the speed the run actually ticked at');
    expect(ticksPerSecond > 50 && ticksPerSecond < 70,
        'it ran at speed 6 -- about 60 ticks a second, never the 45 of speed 5',
        { ticksPerSecond: +ticksPerSecond.toFixed(1) });
    expect(ticks >= 1500, 'it watched at least 1500 ticks after the drop', { ticks });

    section('the Magnetron stays out of it');
    expect(after.every((state) => !state.held), 'the Magnetron never lifts it again on its own',
        after.find((state) => state.held) ?? { samples: after.length });
    expect(after.every((state) => state.target === null && state.tasks === 0),
        'the Magnetron stays idle -- no target, no task',
        after.find((state) => state.target !== null || state.tasks !== 0) ?? { samples: after.length });
    expect(after.every((state) => state.lift[0] === dropped.lift[0] && state.lift[1] === dropped.lift[1]),
        'the Magnetron stays put', { at: dropped.lift, later: last.lift });
    expect(after.every((state) => state.vic[0] === last.vic[0] && state.vic[1] === last.vic[1]),
        'the tank stays where it landed', { landed: after[0].vic, later: last.vic });
    expect(last.elev === 0 && last.hp === 400, 'the tank is on the ground and undamaged',
        { elev: last.elev, hp: last.hp });
    expect(!(last.vic[0] === last.lift[0] && last.vic[1] === last.lift[1]),
        'the drop cell is NOT the Magnetron cell', { victim: last.vic, lifter: last.lift });

    await caption(page, `Done: ${ticks} ticks (~${seconds} s at speed 6) after the drop --\nthe Magnetron idle, the tank still where it landed (SPEC-MAG-31..35)`);
}
