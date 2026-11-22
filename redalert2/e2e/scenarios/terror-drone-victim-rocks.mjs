// A Terror Drone infesting a Rhino tank must visibly ROCK its victim on every
// damage tick, in the sim and on screen.
//
// Retail: ParasiteClass::Update 0x629FD0 -> TechnoClass::Rock 0x70B280 ->
// TechnoClass::UpdateBodyTilt 0x70B570. For [HTNK] Weight=3.5 rocked by a
// parasite tick (magnitude 1.5, 2 leptons) that integrator peaks at
// (0.04 - 0.000025 x 2) x 1.5 / 3.5 = 0.1506 rad.
//
// The port's defect this pins: the sim rock existed but the renderable's
// amplitude had been zeroed by a collapsed identifier, so the hull never left
// level -- which is why the drawn tilt is asserted here and not only the sim's.
import { OrderType, ObjectType, sample, spawnAdjacentPair, orFail, orderUnits, selectUnits, markAction, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'Terror Drone infesting a Rhino: the sim starts a rock on every damage tick and the drawn hull '
    + 'tilts with it, peaking at retail\'s 0.1506 rad about a non-zero pivot';

export const consoleFilter = /rock|Rock/;

const VICTIM = 'HTNK';
// The rock decays inside one damage interval, so the poll has to be much finer
// than the reporting second: a once-a-second snapshot lands on a level hull
// most of the time and reports a peak of zero.
const POLL_MS = Number(process.env.E2E_POLL_MS ?? 60);
const POLLS = Number(process.env.E2E_POLLS ?? 200);
const DRONE_GAP = 6;
// Retail, for [HTNK] Weight=3.5 rocked by a parasite tick.
const EXPECTED_PEAK = 0.1506;
const PEAK_TOLERANCE = 0.02;
// A tilt this small would not read as a bounce on screen (~1.7 degrees).
const VISIBLE_TILT = 0.03;

const probe = (tankId) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const tank = game.getWorld().hasObjectId(tankId) ? game.getObjectById(tankId) : null;
    const renderable = debug.renderableManager?.getRenderableById?.(tankId);
    const tiltObj = renderable?.rockingTiltObj;
    // The rendered tilt is a rotation about an arbitrary horizontal axis, so
    // read it off the quaternion rather than any single Euler component.
    let renderedTilt = 0;
    let renderedOffset = 0;
    if (tiltObj) {
        renderedTilt = 2 * Math.acos(Math.min(1, Math.abs(tiltObj.quaternion.w)));
        renderedOffset = Math.hypot(tiltObj.position.x, tiltObj.position.y, tiltObj.position.z);
    }
    return {
        tick: game.currentTick,
        hp: tank?.healthTrait.getHitPoints() ?? null,
        destroyed: tank?.isDestroyed ?? null,
        infested: !!tank?.parasiteableTrait?.isInfested?.(),
        seq: tank?.rocking?.seq ?? null,
        simAngle: tank?.rocking?.angle ?? 0,
        hasRenderable: !!tiltObj,
        renderedTilt,
        renderedOffset,
    };
};

export async function run({ page, expect, table, section, log }) {
    // Six tiles apart, so the drone's run to the tank is watchable.
    const setup = orFail(
        await spawnAdjacentPair(page, { gap: DRONE_GAP, own: 'DRON', enemy: VICTIM, objectType: ObjectType.Vehicle }),
        'setup');
    log(`  enemy ${setup.house}: ${VICTIM}#${setup.enemyId} at ${setup.enemyTile.rx},${setup.enemyTile.ry}`
        + ` (${setup.enemyHp} hp, weight ${setup.enemyWeight}); own DRON#${setup.ownId} at`
        + ` ${setup.ownTile.rx},${setup.ownTile.ry}`);
    // Selected, so its health bar shows the damage ticks.
    await selectUnits(page, [setup.enemyId]);

    await page.evaluate(([droneId, tankId]) => {
        const game = window.__ra2debug.game;
        window.__e2eCast = { game, drone: game.getObjectById(droneId), tank: game.getObjectById(tankId) };
    }, [setup.ownId, setup.enemyId]);
    const reveal = await revealCast(page);
    const framed = await frameCast(page);
    expect(reveal.clear, 'every actor is out of the shroud', { shrouded: reveal.shrouded });
    expect(framed.visible, 'every actor is on screen', framed);
    await markAction(page, { caption: 'Terror Drone victim rocks once per damage tick, 8.6 degree peak - AC-6' });

    await orderUnits(page, [setup.ownId], OrderType.Attack, setup.enemyId);

    const polls = await sample(page, probe, {
        every: POLL_MS, times: POLLS, arg: setup.enemyId,
        until: (row) => !!row.destroyed,
    });
    const infested = polls.filter((row) => row.infested && !row.destroyed);

    const rocks = [...new Set(infested.map((row) => row.seq).filter((seq) => seq !== null))];
    const peakSim = Math.max(0, ...infested.map((row) => row.simAngle));
    const peakRendered = Math.max(0, ...infested.map((row) => row.renderedTilt));
    const peakOffset = Math.max(0, ...infested.map((row) => row.renderedOffset));
    const levelSamples = infested.filter((row) => row.renderedTilt < 1e-6).length;
    const hpDrops = polls.filter((row, index) => index > 0 && row.hp !== null
        && polls[index - 1].hp !== null && row.hp < polls[index - 1].hp).length;

    // Every third infested poll, so the table shows the shape of the rock
    // (rise, peak, decay to level) without printing two hundred rows.
    table(`  every ${3 * POLL_MS} ms while infested`,
        infested.filter((_, index) => index % 3 === 0).slice(0, 40).map((row) => ({
            t: row.t, tick: row.tick, hp: row.hp, seq: row.seq,
            simAngle: +row.simAngle.toFixed(4),
            renderedTilt: +row.renderedTilt.toFixed(4),
            renderedOffset: +row.renderedOffset.toFixed(3),
        })), ['t', 'tick', 'hp', 'seq', 'simAngle', 'renderedTilt', 'renderedOffset']);
    log(`  samples=${polls.length} infested=${infested.length} hpDrops=${hpDrops} rocks=${rocks.length}`);

    section('the sim rocks the victim');
    expect(infested.some((row) => row.hasRenderable),
        'the victim has a voxel renderable with a rocking pivot',
        { infestedSamples: infested.length });
    expect(rocks.length >= 2, 'the sim started a rock on more than one damage tick',
        { rocks: rocks.length, hpDrops });
    // One rock per damage tick. The tolerance is one sample, not slack in the
    // rule: the window can close between the last health drop and the tick that
    // bumps `seq`, and that boundary is the only way the two can differ.
    expect(Math.abs(rocks.length - hpDrops) <= 1, 'one rock per health drop',
        { rocks: rocks.length, hpDrops });
    expect(Math.abs(peakSim - EXPECTED_PEAK) < PEAK_TOLERANCE,
        `the sim tilt peaks at retail's ${EXPECTED_PEAK} rad for Weight=${setup.enemyWeight}`,
        { peakSim: +peakSim.toFixed(4), expected: EXPECTED_PEAK, tolerance: PEAK_TOLERANCE });

    section('and the renderer draws it');
    expect(peakRendered > VISIBLE_TILT, 'the drawn hull tilts visibly',
        { peakRendered: +peakRendered.toFixed(4), threshold: VISIBLE_TILT });
    expect(Math.abs(peakRendered - peakSim) < 0.02, 'the drawn tilt tracks the sim tilt',
        { peakRendered: +peakRendered.toFixed(4), peakSim: +peakSim.toFixed(4) });
    expect(peakOffset > 0, 'the hull is swung about its pivot edge, not spun in place',
        { peakOffset: +peakOffset.toFixed(3) });
    expect(levelSamples > 0, 'the hull returns to level between rocks',
        { levelSamples, of: infested.length });
}
