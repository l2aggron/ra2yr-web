// Reproduces the live evidence of the Terror Drone task (AC-1 / AC-4):
// a Terror Drone riding a vehicle puts one spark burst on the victim on every
// damage tick, and none once the victim is dead.
//
// Retail: ParasiteClass::Update 0x629FD0 -- per-ROF ticks inside the victim
// spawn a particle system at its coordinates. In the port that is
// ParasiteSparkFxHandler, whose scene objects are named `fx_spark`.
import { OrderType, ObjectType, sample } from '../lib/game.mjs';

export const description =
    'Terror Drone infesting a tank: a spark burst on every damage tick, none after it dies';

export const consoleFilter = /Parasite|parasite|spark/;

const POST_DEATH_SECONDS = 3;
// A burst lives spawnDuration (20 ticks) + 1 s of particle life, divided by
// the game speed -- under a second of wall time at the default speed
// (SparkFx.ts). Snapshotting once a second therefore misses roughly a third of
// the bursts at random, which is why the scene is polled several times per
// reported second and bursts are counted by first-seen mesh uuid.
const POLL_MS = Number(process.env.E2E_POLL_MS ?? 200);

// Put an enemy HTNK and an own DRON one tile apart on free, passable tiles
// near something the local player already owns.
const setUp = (page) => page.evaluate(([vehicleType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const localPlayer = debug.localPlayer;
    const anchor = localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
    if (!anchor) return { error: 'local player owns no spawned vehicle to anchor the spawn' };
    const enemy = game.playerList.getCombatants()
        .find((player) => player !== localPlayer && !game.alliances.areAllied(player, localPlayer));
    if (!enemy) return { error: 'no enemy combatant' };

    const candidates = [];
    for (let ring = 2; ring <= 8; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                const tile = game.map.tiles.getByMapCoords(anchor.tile.rx + dx, anchor.tile.ry + dy);
                if (tile && !game.map.tileOccupation.getObjectsOnTile(tile).length) candidates.push(tile);
            }
        }
    }
    const droneRules = game.rules.getObject('DRON', vehicleType);
    const tankRules = game.rules.getObject('HTNK', vehicleType);
    const passable = (tile, rules) =>
        game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0
        && !game.map.terrain.findObstacles({ tile, onBridge: undefined }, anchor).length;
    const tankTile = candidates.find((tile) => passable(tile, tankRules));
    if (!tankTile) return { error: 'no passable tile for the tank' };
    const droneTile = candidates.find((tile) => tile !== tankTile && passable(tile, droneRules)
        && Math.max(Math.abs(tile.rx - tankTile.rx), Math.abs(tile.ry - tankTile.ry)) === 1);
    if (!droneTile) return { error: 'no passable tile adjacent to the tank for the drone' };

    const tank = game.createUnitForPlayer(tankRules, enemy);
    game.spawnObject(tank, tankTile);
    const drone = game.createUnitForPlayer(droneRules, localPlayer);
    game.spawnObject(drone, droneTile);
    return {
        droneId: drone.id, tankId: tank.id, enemy: enemy.name,
        tankHp: tank.healthTrait.getHitPoints(),
        tankTile: { rx: tankTile.rx, ry: tankTile.ry },
        droneTile: { rx: droneTile.rx, ry: droneTile.ry },
    };
}, [ObjectType.Vehicle]);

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
        for (const poll of bucket) {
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
            polls: bucket.length,
            sceneObjects: last.sceneObjects,
        };
        if (last.alive) previousHp = last.hp;
        rows.push(row);
    }
    return rows;
}

export async function run({ page, expect, table, section, log, config }) {
    const setup = await setUp(page);
    if (setup.error) throw new Error(`setup: ${setup.error}`);
    log(`  enemy ${setup.enemy}: HTNK#${setup.tankId} at ${setup.tankTile.rx},${setup.tankTile.ry}`
        + ` (${setup.tankHp} hp); own DRON#${setup.droneId} at`
        + ` ${setup.droneTile.rx},${setup.droneTile.ry}`);

    await page.evaluate(([ids, order, target]) =>
        window.__ra2debug.actionsApi.orderUnits(ids, order, target),
    [[setup.droneId], OrderType.Attack, setup.tankId]);

    const pollsPerSecond = Math.max(1, Math.round(config.sampleMs / POLL_MS));
    let deadPolls = 0;
    const polls = await sample(page, probe, {
        every: POLL_MS,
        times: 30 * pollsPerSecond,
        arg: [setup.droneId, setup.tankId],
        until: (row) => (row.alive ? false : ++deadPolls > POST_DEATH_SECONDS * pollsPerSecond),
    });
    const rows = foldIntoSeconds(polls, pollsPerSecond, setup.tankHp);
    const deathIndex = rows.findIndex((row) => !row.alive);

    table(`  seconds (${pollsPerSecond} polls of ${POLL_MS} ms each)`, rows,
        ['t', 'tick', 'hp', 'alive', 'infested', 'parasite', 'damaged', 'sparks', 'polls', 'sceneObjects']);

    section('expectations');
    const alive = rows.filter((row) => row.alive);

    expect(rows.some((row) => row.infested), 'the drone infested the tank',
        { parasite: rows.find((row) => row.infested)?.parasite ?? null });
    expect(rows.some((row) => row.damaged), 'the tank took damage',
        { from: setup.tankHp, to: alive.at(-1)?.hp ?? null });

    const missing = alive.filter((row) => row.damaged && row.sparks === 0).map((row) => row.t);
    expect(missing.length === 0, 'a spark burst on every second the health dropped',
        missing.length
            ? { secondsWithoutSparks: missing }
            : { damageTicks: alive.filter((row) => row.damaged).length });

    const spurious = alive.filter((row) => !row.damaged && row.sparks > 0)
        .map((row) => ({ t: row.t, sparks: row.sparks }));
    expect(spurious.length === 0, 'no spark burst on a second the health held',
        spurious.length
            ? { spurious }
            : { quietSeconds: alive.filter((row) => !row.damaged).length });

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
