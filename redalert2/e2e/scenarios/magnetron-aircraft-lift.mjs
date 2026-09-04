// A Magnetron lifts aircraft (SPEC-MAG-54) and the cancel of the hold
// follows AirportBound, not a unit list (SPEC-MAG-55/56): a Harrier crashes,
// a NightHawk settles, and a Harrier that reaches the drop cell is set down
// intact. Grouped: one scene, three arms, every actor in the viewport.
import {
    ObjectType, spawnCast, castAttack, castStop, castSelect,
    markAction, caption, frameCast,
} from '../lib/game.mjs';

export const description =
    'Magnetron aircraft lift: a parked Harrier crashes if the beam is cancelled, '
    + 'a NightHawk does not, and a completed drop sets a Harrier down intact';

const POLL_MS = 200;
const HOLD_POLLS = 80;
const END_POLLS = 60;

const read = (page, key) => page.evaluate((name) => {
    const { lifter, game } = window.__e2eCast;
    const victim = window.__e2eCast[name];
    const spawned = !!victim.isSpawned && !victim.isDestroyed;
    return {
        t: game.currentTick,
        name: victim.name,
        hp: spawned ? victim.healthTrait.getHitPoints() : 0,
        elev: spawned ? +victim.position.tileElevation.toFixed(3) : 0,
        zone: victim.zone,
        held: !!victim.magnetizedTrait?.isActive(),
        crashing: !!victim.isCrashing,
        dead: !victim.isSpawned || !!victim.isDestroyed,
        vic: spawned ? [victim.tile.rx, victim.tile.ry] : null,
        lift: [lifter.tile.rx, lifter.tile.ry],
        airportBound: !!victim.rules.airportBound,
        magnetized: !!victim.magnetizedTrait,
    };
}, key);

const waitUntil = async (page, key, pred, polls) => {
    let last = null;
    for (let i = 0; i < polls; i++) {
        await page.waitForTimeout(POLL_MS);
        last = await read(page, key);
        if (pred(last)) return last;
    }
    return last;
};

export async function run({ page, expect, table, section, log }) {
    await markAction(page, {
        caption: 'magnetron-aircraft-lift\nparked jets, one scene',
    });
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        harrierCancel: ['ORCA', ObjectType.Aircraft, 8, 6],
        // SHAD / SCHP / ZEP / DISK are VehicleTypes with a jumpjet locomotor
        // and ConsideredAircraft=yes. The wiki calls them aircraft; the binary
        // does not. ObjectType.Aircraft is the AirportBound jets (ORCA, BEAG).
        nighthawk: ['SHAD', ObjectType.Vehicle, 8, 10],
        harrierDrop: ['ORCA', ObjectType.Aircraft, 8, 2],
    });
    log(`  cast ${JSON.stringify(cast)}`);

    const framed = await frameCast(page);
    expect(framed.fits, 'every actor is inside the viewport', framed);

    const before = {
        harrierCancel: await read(page, 'harrierCancel'),
        nighthawk: await read(page, 'nighthawk'),
        harrierDrop: await read(page, 'harrierDrop'),
    };
    expect(before.harrierCancel.magnetized && before.nighthawk.magnetized
        && before.harrierDrop.magnetized,
        'aircraft carry MagnetizedTrait', before);
    expect(before.harrierCancel.airportBound && !before.nighthawk.airportBound
        && before.harrierDrop.airportBound,
        'Harriers are AirportBound, the NightHawk is not', before);

    await castSelect(page, 'harrierCancel');

    section('AC-1 — lift a parked Harrier');
    await caption(page, 'magnetron-aircraft-lift AC-1\nlift a parked Harrier — it leaves the pad');
    const weapon = await castAttack(page, 'lifter', 'harrierCancel');
    expect(weapon === 'MagneticBeam', 'the Magnetron opens with its magnetic beam', { weapon });

    const heldHarrier = await waitUntil(page, 'harrierCancel',
        (row) => row.held && row.elev > 1, HOLD_POLLS);
    table('  harrier held', [heldHarrier],
        ['t', 'hp', 'elev', 'held', 'dead', 'crashing', 'vic']);
    expect(heldHarrier.held && heldHarrier.elev > 1,
        'AC-1: the Harrier leaves the pad and is dragged', heldHarrier);
    // Hold the AC-1 caption while the jet is visibly in the air; switching
    // to AC-2 before the lift reads as "there is no AC-1".
    await page.waitForTimeout(1500);

    section('AC-2 — Stop mid-pull, it crashes');
    await caption(page, 'magnetron-aircraft-lift AC-2\nStop a lifted Harrier — it crashes');
    await castStop(page, 'lifter');
    const crashed = await waitUntil(page, 'harrierCancel',
        (row) => row.dead || row.crashing, END_POLLS);
    table('  harrier after Stop', [crashed],
        ['t', 'hp', 'elev', 'held', 'dead', 'crashing']);
    expect(crashed.dead || crashed.crashing,
        'AC-2: cancelling a Harrier mid-pull crashes it', crashed);

    section('AC-3 — lift a NightHawk, Stop mid-pull, it settles');
    await caption(page, 'magnetron-aircraft-lift AC-3\nStop a lifted NightHawk — it settles intact');
    await castSelect(page, 'nighthawk');
    await castAttack(page, 'lifter', 'nighthawk');
    const heldHawk = await waitUntil(page, 'nighthawk',
        (row) => row.held && row.elev > 1, HOLD_POLLS);
    expect(heldHawk.held && heldHawk.elev > 1, 'the NightHawk is lifted', heldHawk);

    await castStop(page, 'lifter');
    const settled = await waitUntil(page, 'nighthawk',
        (row) => !row.held && row.elev === 0, END_POLLS);
    table('  nighthawk after Stop', [settled],
        ['t', 'hp', 'elev', 'held', 'dead', 'crashing', 'zone']);
    expect(!settled.dead && !settled.crashing && settled.hp > 0,
        'AC-3: cancelling a NightHawk does not crash it', settled);

    section('AC-4 — a Harrier that reaches the drop cell is set down intact');
    await caption(page, 'magnetron-aircraft-lift AC-4\nHarrier completes the drop — set down intact');
    await castSelect(page, 'harrierDrop');
    await castAttack(page, 'lifter', 'harrierDrop');
    const heldDrop = await waitUntil(page, 'harrierDrop',
        (row) => row.held && row.elev > 1, HOLD_POLLS);
    expect(heldDrop.held && heldDrop.elev > 1, 'the second Harrier is lifted', heldDrop);

    const landed = await waitUntil(page, 'harrierDrop',
        (row) => !row.held && row.elev === 0, HOLD_POLLS + END_POLLS);
    table('  harrier after drop', [landed],
        ['t', 'hp', 'elev', 'held', 'dead', 'crashing', 'zone']);
    expect(!landed.dead && !landed.crashing && landed.hp > 0,
        'AC-4: a completed drop sets the Harrier down intact', landed);

    await caption(page, 'magnetron-aircraft-lift\ndone');
}
