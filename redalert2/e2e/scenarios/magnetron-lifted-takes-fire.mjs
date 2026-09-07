// The Magnetron + Gattling combo: a vehicle hanging in a magnetic beam is a
// normal airborne target and must take fire from anything with an AA weapon
// (SPEC-MAG-18/20).
//
// What the assertions here decide: the lifted tank stays in its cell (and out
// of the ground layer) for the whole pull, and loses hit points to the Gattling
// Tanks while it is still airborne (SPEC-MAG-18/20). Nothing here decides
// AC-2's "the victim does not move or fire on its own" -- `magnetronState` has
// no victim-side order state -- so this file claims no AC id of the lift task;
// the AC-2 pull is decided in magnetron-hold-and-release.
//
// Retail: TechnoClass::GetFireError 0x6FC0B0 tests `target->IsInAir()` (vtable
// 0x54) against `weapon->Projectile->AA` (BulletTypeClass+0x2A4) and returns
// FireError::ILLEGAL(5) only when the projectile has no AA -- there is no
// Magnetron-specific exemption, which is exactly why the combo works.
//
// The port's defect this pins: the hold used to evict the victim from
// tileOccupation, and Warhead.detonate collects its victims from the raw
// per-cell set (map.getObjectsOnTile), so a lifted tank was in no cell and
// therefore unreachable by every warhead in the game.
import {
    ObjectType, spawnCast, castAttack, castSelect, markAction,
    revealCast, frameCast, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'A tank hanging in the magnetic beam stays in its cell and takes damage from a Gattling Tank';

const POLL_MS = 250;
const SHOT_POLLS = 30;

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
        // The Gattling Tank's AGGattling projectile carries AA=yes. Three of
        // them, so the damage is visible on the bar rather than a few points.
        gattling: [
            ['YTNK', ObjectType.Vehicle, 7, 8],
            ['YTNK', ObjectType.Vehicle, 8, 8],
            ['YTNK', ObjectType.Vehicle, 9, 8],
        ],
    });
    log(`  cast ${JSON.stringify(cast)}`);

    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen (a map-edge clamp stayed inside the slack)', framed);
    expect(framed.shrouded.length === 0, 'and nobody is left in the black at framing time', framed);

    // Selected, so its health bar shows the hits land.
    await castSelect(page, 'victim');
    await markAction(page, {
        caption: 'magnetron-lifted-takes-fire\na tank hanging in the beam is a normal airborne target for AA fire (SPEC-MAG-18/20)',
    });

    await castAttack(page, 'lifter', 'victim');

    // Wait until the tank is genuinely off the ground, then open fire on it.
    await caption(page, 'magnetron-lifted-takes-fire\nthe hold: the lifted tank is out of the ground layer but still in its cell (SPEC-MAG-18)');
    let airborne = null;
    for (let i = 0; i < 60 && !airborne; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held && state.elev > 1) airborne = state;
    }
    section('the victim while lifted');
    expect(!!airborne, 'the tank is hanging in the beam', airborne);
    expect(airborne.inCell === true, 'and it is still in its cell while airborne', airborne);
    expect(airborne.inGroundLayer === false, 'but out of the ground layer', airborne);

    await caption(page, 'magnetron-lifted-takes-fire\nthree Gattling Tanks open fire on the hanging tank (SPEC-MAG-20)');
    const gattlingWeapon = await castAttack(page, 'gattling', 'victim');
    log(`  gattling weapon ${gattlingWeapon}`);

    const shots = [];
    for (let i = 0; i < SHOT_POLLS; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held && state.elev > 0) shots.push(state);
    }
    table('  under fire', shots, ['t', 'hp', 'elev', 'held', 'inCell', 'inGroundLayer', 'vic']);

    section('the AA fire lands');
    expect(shots.length >= 8, 'the tank stays up long enough to be shot at',
        { airbornePolls: shots.length, of: SHOT_POLLS });
    const first = airborne.hp;
    const last = shots.at(-1)?.hp ?? first;
    expect(last < first, 'a lifted vehicle takes damage from an AA weapon',
        { from: first, to: last, lost: first - last });
    expect(shots.every((state) => state.held && state.elev > 0),
        'the damage lands while it is still airborne', shots.at(-1));
    expect(shots.every((state) => state.inCell), 'it stays in its cell for the whole pull',
        { pollsOutOfCell: shots.filter((state) => !state.inCell).length });
    if (shots.length) {
        const span = shots.at(-1).t - shots[0].t;
        log(`  under fire for ${span} ticks (~${(span / 60).toFixed(1)} s at 60 ticks/s, speed 6)`);
    }

    await caption(page, 'Done: the hanging tank stayed in its cell and lost hit points\nto the Gattlings while it was still airborne (SPEC-MAG-18/20)');
}
