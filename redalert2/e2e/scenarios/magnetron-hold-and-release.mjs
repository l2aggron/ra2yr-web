// The Magnetron's beam is a CHANNELLED attack, and the drop point is a cell
// beside the Magnetron -- never the Magnetron itself (SPEC-MAG-4/9/13/26).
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
import { ObjectType, spawnCast, castAttack, castStop, castSelect, markAction } from '../lib/game.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'Magnetron hold: the beam lifts a tank, the attack task runs for the whole hold, Stop drops it '
    + 'where it hangs, and never onto the Magnetron cell';

const HOLD_SAMPLES = 20;
const POLL_MS = 250;

export async function run({ page, expect, table, section, log }) {
    await markAction(page);
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        victim: ['HTNK', ObjectType.Vehicle, 9, 6],
    });
    log(`  cast ${JSON.stringify(cast)}`);
    await castSelect(page, 'victim');

    const weapon = await castAttack(page, 'lifter', 'victim');
    expect(weapon === 'MagneticBeam', 'the Magnetron opens with its magnetic beam', { weapon });

    const held = [];
    for (let i = 0; i < 60 && held.length < HOLD_SAMPLES; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held) held.push(state);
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

    section('Stop (the S key) releases it on the spot');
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

    section('the landing');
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
}
