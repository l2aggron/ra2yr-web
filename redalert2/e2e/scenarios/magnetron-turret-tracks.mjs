// The Magnetron's turret follows the victim for the whole hold, and only goes
// back to its rest facing when the hold ends (SPEC-MAG-27/28).
//
// Retail: the turret follows because the target survives. TechnoClass::
// GetFireError 0x6FC0B0 answers `(this->LocomotorTarget != target ? 2 : 0) + 3`
// for an airborne target whose projectile has no AA -- FireError::ILLEGAL(5) for
// everybody else, FireError::REARM(3) for the firer holding that victim -- and
// TechnoClass::ValidateAttackTarget 0x7087C0 invalidates a target only on
// ILLEGAL or CANT. REARM is also what stops the second beam from ever firing.
//
// The port's defect this pins: WeaponTargeting.canTargetZone answered
// `projectileRules.isAntiAir` for anything in the Air zone with no exception, so
// [InvisibleHigh] (no AA=) made the Magnetron lose its own victim on the tick
// after the lift; AttackTask.onEnd then snapped the turret back to the hull.
import { ObjectType, spawnCast, castAttack, castStop, castSelect, markAction } from '../lib/game.mjs';
import { magnetronState, arc } from '../lib/magnetron.mjs';

export const description =
    'The Magnetron turret sweeps after its hanging victim for the whole hold and returns to rest only after Stop';

const HOLD_SAMPLES = 24;
const POLL_MS = 250;
const REST_ARC = 5;   // degrees from the hull facing that count as "parked"

export async function run({ page, expect, table, section, log }) {
    await markAction(page);
    const cast = await spawnCast(page, {
        lifter: ['TELE', ObjectType.Vehicle, 0, 6],
        victim: ['HTNK', ObjectType.Vehicle, 9, 6],
    });
    log(`  cast ${JSON.stringify(cast)}`);
    await castSelect(page, 'victim');

    await castAttack(page, 'lifter', 'victim');

    const held = [];
    for (let i = 0; i < 60 && held.length < HOLD_SAMPLES; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (state.held) held.push(state);
    }
    table('  while held', held.map((state) => ({
        t: state.t, vic: state.vic, elev: state.elev, turret: state.turret, hull: state.hull,
        offRest: +arc(state.turret, state.hull).toFixed(1), tasks: state.tasks,
    })), ['t', 'vic', 'elev', 'turret', 'hull', 'offRest', 'tasks']);

    section('the turret while the victim hangs');
    expect(held.length >= 12, 'the tank is held', { samples: held.length });

    // The turret tracks while the BEAM is on. Retail ends the engagement at the
    // drop -- MagnetizedTrait.getLifter() stops answering at the same moment --
    // so `beam !== null` is the channel, and the samples after it are a tank
    // falling with nobody attacking it, where a parked turret is correct.
    const channelled = held.filter((state) => state.beam !== null);
    expect(channelled.length > 0 && channelled.every((state) => state.tasks >= 1),
        'the turret keeps an attack task behind it',
        { channelled: channelled.length, of: held.length,
            tasks: channelled.map((state) => state.tasks).join('') });
    const offRest = channelled.filter((state) => arc(state.turret, state.hull) > REST_ARC).length;
    expect(offRest >= channelled.length - 2, 'the turret is not parked at the hull rest facing',
        { offRestSamples: offRest, of: channelled.length });

    // The victim is dragged around the Magnetron, so a tracking turret has to
    // sweep; a turret sent back to rest would sit still on the hull facing.
    const facings = channelled.map((state) => state.turret);
    const swept = Math.max(...facings.map((facing) => arc(facing, facings[0])));
    expect(swept > 10, 'the turret sweeps as the victim moves',
        { from: facings[0], swept: +swept.toFixed(1) });

    section('the hold ends');
    // The evidence for "it was tracking, then it parked" has to come from the
    // last CHANNELLED sample: `held` runs on past the drop, where a parked
    // turret is already correct and would read as 0 degrees off rest.
    const lastChannelled = channelled.at(-1);
    await castStop(page, 'lifter');
    let afterStop = null;
    for (let i = 0; i < 16 && !afterStop; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (!state.held && state.tasks === 0) afterStop = state;
    }
    expect(!!afterStop, 'the hold and the attack end together', afterStop);

    // The turret still has to rotate home, so give it a bounded window.
    let atRest = null;
    for (let i = 0; i < 16 && !atRest; i++) {
        await page.waitForTimeout(POLL_MS);
        const state = await magnetronState(page);
        if (arc(state.turret, state.hull) <= REST_ARC) atRest = state;
    }
    expect(!!atRest, 'and only then does the turret return to rest', {
        offRestWhileChannelled: +arc(lastChannelled.turret, lastChannelled.hull).toFixed(1),
        atRest: atRest && { turret: atRest.turret, hull: atRest.hull },
    });
}
