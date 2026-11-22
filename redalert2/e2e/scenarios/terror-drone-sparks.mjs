// Reproduces the live evidence of the Terror Drone task (AC-1 / AC-4):
// a Terror Drone riding a vehicle puts one spark burst on the victim on every
// damage tick, and none once the victim is dead.
//
// Retail: ParasiteClass::Update 0x629FD0 -- per-ROF ticks inside the victim
// spawn a particle system at its coordinates. In the port that is
// ParasiteSparkFxHandler, whose scene objects are named `fx_spark`.
import {
    OrderType, ObjectType, sample, spawnAdjacentPair, orFail, selectUnits, markAction, revealCast, frameCast,
} from '../lib/game.mjs';

export const description =
    'Terror Drone infesting a tank: a spark burst on every damage tick, none after it dies';

export const consoleFilter = /Parasite|parasite|spark/;

const POST_DEATH_SECONDS = 3;
const DRONE_GAP = 6;
// A burst lives spawnDuration (20 ticks) + 1 s of particle life, divided by
// the game speed -- under a second of wall time at the default speed
// (SparkFx.ts). Snapshotting once a second therefore misses roughly a third of
// the bursts at random, which is why the scene is polled several times per
// reported second and bursts are counted by first-seen mesh uuid.
const POLL_MS = Number(process.env.E2E_POLL_MS ?? 200);

// One poll: the victim's health and infestation, and the identity of every
// `fx_spark` mesh the world scene currently holds.
const probe = ([droneId, tankId]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const sparkIds = [];
    let sceneObjects = 0;
    const walk = (object) => {
        sceneObjects++;
        if (object.name === 'fx_spark') sparkIds.push(object.uuid);
        object.children?.forEach(walk);
    };
    const root = debug.worldScene?.scene ?? null;
    if (root) walk(root);
    const world = game.getWorld();
    const tank = world.hasObjectId(tankId) ? game.getObjectById(tankId) : null;
    const drone = world.hasObjectId(droneId) ? game.getObjectById(droneId) : null;
    return {
        tick: game.currentTick,
        hp: tank?.healthTrait.getHitPoints() ?? null,
        alive: !!tank && !tank.isDestroyed,
        infested: !!tank?.parasiteableTrait?.isInfested?.(),
        parasite: tank?.parasiteableTrait?.getParasite?.()?.name ?? null,
        droneSpawned: drone?.isSpawned ?? null,
        sparkIds,
        sceneObjects,
    };
};

/**
 * Fold the sub-second polls into one row per reported second: the health at
 * the end of the second, and how many spark bursts were first seen in it.
 */
function foldIntoSeconds(polls, pollsPerSecond, startHp) {
    const seen = new Set();
    const rows = [];
    let previousHp = startHp;
    for (let start = 0; start < polls.length; start += pollsPerSecond) {
        const bucket = polls.slice(start, start + pollsPerSecond);
        const last = bucket.at(-1);
        let sparks = 0;
        let drops = 0;
        for (const [offset, poll] of bucket.entries()) {
            const before = polls[start + offset - 1];
            if (before?.alive && poll.alive && poll.hp < before.hp) drops++;
            for (const id of poll.sparkIds) {
                if (seen.has(id)) continue;
                seen.add(id);
                sparks++;
            }
        }
        const row = {
            t: Number((start / pollsPerSecond + 1).toFixed(2)),
            tick: last.tick,
            hp: last.hp,
            alive: last.alive,
            infested: last.infested,
            parasite: last.parasite,
            damaged: last.alive ? last.hp < previousHp : null,
            sparks,
            drops,
            polls: bucket.length,
            sceneObjects: last.sceneObjects,
        };
        if (last.alive) previousHp = last.hp;
        rows.push(row);
    }
    return rows;
}

export async function run({ page, expect, table, section, log, config }) {
    // Six tiles apart, so the drone's run to the tank is watchable.
    const setup = orFail(
        await spawnAdjacentPair(page, { gap: DRONE_GAP, own: 'DRON', enemy: 'HTNK', objectType: ObjectType.Vehicle }),
        'setup');
    log(`  enemy ${setup.house}: HTNK#${setup.enemyId} at ${setup.enemyTile.rx},${setup.enemyTile.ry}`
        + ` (${setup.enemyHp} hp); own DRON#${setup.ownId} at`
        + ` ${setup.ownTile.rx},${setup.ownTile.ry}`);
    // Selected, so its health bar shows the damage ticks.
    await selectUnits(page, [setup.enemyId]);

    // The cast, in the shape revealCast / frameCast read: both actors on screen
    // and out of the shroud before the recording opens.
    await page.evaluate(([droneId, tankId]) => {
        const game = window.__ra2debug.game;
        window.__e2eCast = { game, drone: game.getObjectById(droneId), tank: game.getObjectById(tankId) };
    }, [setup.ownId, setup.enemyId]);
    const reveal = await revealCast(page);
    const framed = await frameCast(page);
    expect(reveal.clear, 'every actor is out of the shroud', { shrouded: reveal.shrouded });
    expect(framed.visible, 'every actor is on screen', framed);
    await markAction(page, { caption: 'Terror Drone infests a tank: spark burst per damage tick - AC-1 AC-4' });

    await page.evaluate(([ids, order, target]) =>
        window.__ra2debug.actionsApi.orderUnits(ids, order, target),
    [[setup.ownId], OrderType.Attack, setup.enemyId]);

    const pollsPerSecond = Math.max(1, Math.round(config.sampleMs / POLL_MS));
    let deadPolls = 0;
    const polls = await sample(page, probe, {
        every: POLL_MS,
        times: 30 * pollsPerSecond,
        arg: [setup.ownId, setup.enemyId],
        until: (row) => (row.alive ? false : ++deadPolls > POST_DEATH_SECONDS * pollsPerSecond),
    });
    const rows = foldIntoSeconds(polls, pollsPerSecond, setup.enemyHp);
    const deathIndex = rows.findIndex((row) => !row.alive);

    table(`  seconds (${pollsPerSecond} polls of ${POLL_MS} ms each)`, rows,
        ['t', 'tick', 'hp', 'alive', 'infested', 'parasite', 'damaged', 'sparks', 'drops', 'polls', 'sceneObjects']);

    section('expectations');
    const alive = rows.filter((row) => row.alive);

    expect(rows.some((row) => row.infested), 'the drone infested the tank',
        { parasite: rows.find((row) => row.infested)?.parasite ?? null });
    expect(rows.some((row) => row.damaged), 'the tank took damage',
        { from: setup.enemyHp, to: alive.at(-1)?.hp ?? null });

    const missing = alive.filter((row) => row.damaged && row.sparks === 0).map((row) => row.t);
    expect(missing.length === 0, 'a spark burst on every second the health dropped',
        missing.length
            ? { secondsWithoutSparks: missing }
            : { damageTicks: alive.filter((row) => row.damaged).length });

    // Exact, not per-second: at speed 6 every reported second carries a damage
    // tick, so a per-second "quiet" test is vacuous. One burst per damage tick
    // means no tick-less burst can hide in the totals.
    // The first damaged second also carries the leap's own impact damage (no
    // burst, SPEC-DRON-3), so exactness is asserted from the second after it.
    const firstHit = alive.findIndex((row) => row.damaged);
    const settled = alive.slice(firstHit + 1);
    const mismatched = settled.filter((row) => row.sparks !== row.drops).map((row) => ({ t: row.t, sparks: row.sparks, drops: row.drops }));
    expect(settled.length >= 2 && mismatched.length === 0,
        'exactly one spark burst per damage tick once infested (AC-1)',
        mismatched.length ? { mismatched } : { settledSeconds: settled.length });

    expect(deathIndex >= 0, 'the tank died within the sampling window',
        { samples: rows.length, lastHp: alive.at(-1)?.hp ?? null });
    const afterDeath = rows.slice(deathIndex);
    expect(afterDeath.length >= POST_DEATH_SECONDS, 'sampling continued past the death',
        { samplesFromDeath: afterDeath.length });

    const lingering = afterDeath.filter((row) => row.sparks > 0)
        .map((row) => ({ t: row.t, sparks: row.sparks }));
    expect(lingering.length === 0, 'no spark burst once the tank is dead',
        lingering.length ? { lingering } : { checked: afterDeath.map((row) => row.t) });
    expect(afterDeath.every((row) => !row.infested), 'the infestation ended with the victim',
        { infested: afterDeath.map((row) => row.infested) });
}
