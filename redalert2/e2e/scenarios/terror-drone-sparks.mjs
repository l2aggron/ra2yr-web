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
// A system lasts about 20 game ticks. Poll at frame intervals to catch
// the ten-tick light and count each root just once by uuid.
const POLL_MS = Number(process.env.E2E_POLL_MS ?? 16);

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
    // AC-8/10/11/12. Read one burst in the same page task as the poll.
    // Use the last quiet ground sample and a second draw without the light
    // to distinguish lighting from hull motion. See lib/buildingPixels.mjs.
    const scene = debug.worldScene;
    const state = window.__sparkPixels;
    const fx = root?.getObjectByName('fx_spark');
    const age = fx?.userData.age;
    const measure = fx && age > 0 && (age <= 6 || state.id === fx.uuid) && (!state.id || state.id === fx.uuid);
    if (tank && root && !state.complete && (measure || (!fx && !state.id && !state.before))) {
        const renderer = debug.renderer.renderer;
        const gl = renderer.getContext();
        const camera = scene.camera;
        const vp = scene.viewport;
        const ratio = renderer.getPixelRatio();
        const pixel = camera.zoom * ratio;
        const x = Math.round(vp.x * ratio), w = Math.round(vp.width * ratio);
        const h = Math.round(vp.height * ratio), y = gl.drawingBufferHeight - Math.round(vp.y * ratio) - h;
        const project = point => {
            const ndc = point.project(camera);
            return [x + (ndc.x + 1) * w / 2, y + (ndc.y + 1) * h / 2];
        };
        const read = ([px, py]) => {
            const rgba = new Uint8Array(4);
            gl.readPixels(Math.floor(px), Math.floor(py), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
            return Array.from(rgba.slice(0, 3));
        };
        const draw = () => {
            renderer.clear();
            renderer.render(root, camera);
        };
        const viewport = renderer.getViewport(new window.THREE.Vector4());
        const scissor = renderer.getScissor(viewport.clone());
        const test = renderer.getScissorTest();
        const light = fx?.getObjectByName('fx_spark_light');
        const visible = light?.visible;
        const count = fx?.geometry.drawRange.count;
        try {
            renderer.setViewport(x / ratio, y / ratio, w / ratio, h / ratio);
            renderer.setScissor(x / ratio, y / ratio, w / ratio, h / ratio);
            renderer.setScissorTest(true);
            draw();
            const [cx, cy] = project(camera.position.clone().copy(tank.position.worldPosition));
            const ground = [cx + 22 * pixel, cy - 4 * pixel];
            if (!fx) state.before = read(ground);
            else {
                state.id = fx.uuid;
                state.count ??= count;
                const lit = read(ground);
                light.visible = false;
                draw();
                const unlit = read(ground);
                const sum = rgb => rgb.reduce((a, b) => a + b, 0);
                if (age <= 6 && state.before && sum(lit) > sum(state.before) && sum(lit) > sum(unlit)) {
                    state.bright = { age, lit, unlit };
                }
                const { position, color } = fx.geometry.attributes;
                const samples = Array.from({ length: count }, (_, i) => {
                    const at = project(fx.position.clone().fromBufferAttribute(position, i).applyMatrix4(fx.matrixWorld));
                    return { at, rgb: read(at), expected: [color.getX(i), color.getY(i), color.getZ(i)].map(c => c * 255) };
                });
                fx.geometry.setDrawRange(0, 0);
                draw();
                const rules = game.rules;
                const ramp = rules.getParticle(rules.getParticleSystem(rules.combatDamage.defaultSparkSystem).holdsWhat).colorList;
                for (const { at, rgb, expected } of samples) {
                    const behind = read(at);
                    const onRamp = ramp.slice(1).some((b, j) => {
                        const a = ramp[j], d = b.map((v, k) => v - a[k]);
                        const dot = v => v.reduce((n, c, k) => n + c * d[k], 0);
                        const t = Math.min(1, Math.max(0, dot(rgb.map((v,k) => v - a[k])) / (dot(d) || 1)));
                        return rgb.every((v, k) => Math.abs(v - a[k] - t * d[k]) <= 2);
                    });
                    if (onRamp && rgb.some((v,k) => v !== behind[k]) &&
                        rgb.every((v,k) => Math.abs(v - expected[k]) <= 2)) state.spark = { age, rgb, expected };
                }
                state.complete = !!(state.bright && state.spark);
            }
        } finally {
            if (fx) fx.geometry.setDrawRange(0, count);
            if (light) light.visible = visible;
            draw();
            renderer.setViewport(viewport);
            renderer.setScissor(scissor);
            renderer.setScissorTest(test);
        }
    }
    return {
        pixels: state,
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
        window.__sparkPixels = {};
        window.__e2eCast = { game, drone: game.getObjectById(droneId), tank: game.getObjectById(tankId) };
    }, [setup.ownId, setup.enemyId]);
    const reveal = await revealCast(page);
    const framed = await frameCast(page, null, { maxZoom: 6 });
    expect(reveal.clear, 'every actor is out of the shroud', { shrouded: reveal.shrouded });
    expect(framed.visible, 'every actor is on screen', framed);
    expect(framed.zoom.got > 2, 'zoom in on the spark pixels (AC-11)', framed.zoom);
    await page.evaluate(probe, [setup.ownId, setup.enemyId]);
    await markAction(page, { caption: 'Terror Drone — one burst per hit, coloured sparks and ground light — AC-1 AC-4 AC-7 AC-8 AC-10 AC-11 AC-12' });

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
    const pixels = polls.at(-1).pixels;
    expect(pixels.count >= 3 && pixels.count <= 5, '3..5 live points in one burst (AC-8)', pixels);
    expect(!!pixels.spark, 'a visible point matches the ColorList ramp (AC-10)', pixels);
    expect(!!pixels.bright, 'ground beside the tank brightens in ticks 1..6 (AC-12)', pixels);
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
