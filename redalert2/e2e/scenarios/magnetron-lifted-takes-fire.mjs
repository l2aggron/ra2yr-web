// The Magnetron + Gattling combo: a vehicle hanging in a magnetic beam is a
// normal airborne target and must take fire from anything with an AA weapon
// (SPEC-MAG-18/20).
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
import { ObjectType, spawnCast, castAttack, castSelect, markAction } from '../lib/game.mjs';
import { magnetronState } from '../lib/magnetron.mjs';

export const description =
    'A tank hanging in the magnetic beam stays in its cell and takes damage from a Gattling Tank';

const POLL_MS = 250;
const SHOT_POLLS = 30;

export async function run({ page, expect, table, section, log }) {
    await markAction(page);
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
    // Selected, so its health bar shows the hits land.
    await castSelect(page, 'victim');

    await castAttack(page, 'lifter', 'victim');

    // Wait until the tank is genuinely off the ground, then open fire on it.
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
}
