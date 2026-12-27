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

const POST_DEATH_TICKS = 180;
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
    // A second draw of the same frame without the light tells the light from hull motion.
    const scene = debug.worldScene;
    const state = window.__sparkPixels;
    const fx = root?.getObjectByName('fx_spark');
    const age = fx?.userData.age;
    if (tank && fx && age > 0 && !state.complete) {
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
            // Inside the light of ticks 2..6 (radius 19 px and more).
            const ground = [cx + 14 * pixel, cy];
            state.count = Math.max(state.count ?? 0, count);
            const lit = read(ground);
            light.visible = false;
            draw();
            const unlit = read(ground);
            const sum = rgb => rgb.reduce((a, b) => a + b, 0);
            if (age <= 6 && sum(lit) > sum(unlit)) {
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

/** Per poll: how many spark bursts it shows first, and whether the health went down. */
function markHits(polls, startHp) {
    const seen = new Set();
    let hp = startHp;
    return polls.map((poll) => {
        const fresh = poll.sparkIds.filter(id => !seen.has(id));
        fresh.forEach(id => seen.add(id));
        const drop = poll.alive && poll.hp < hp;
        if (poll.alive) hp = poll.hp;
        return { tick: poll.tick, hp: poll.hp, alive: poll.alive, infested: poll.infested,
            parasite: poll.parasite, drop, sparks: fresh.length };
    });
}

export async function run({ page, expect, table, section, log }) {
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
        // A Terror Drone attacks on its own. Hold it, or most hits land before the recording opens.
        const { drone, tank } = window.__e2eCast;
        drone.unitOrderTrait.cancelAllTasks();
        drone.moveTrait.setDisabled(true);
        drone.attackTrait.setDisabled(true);
        tank.healthTrait.setHitPoints(tank.healthTrait.maxHitPoints);
    }, [setup.ownId, setup.enemyId]);
    const reveal = await revealCast(page);
    const framed = await frameCast(page, null, { maxZoom: 6 });
    expect(reveal.clear, 'every actor is out of the shroud', { shrouded: reveal.shrouded });
    expect(framed.visible, 'every actor is on screen', framed);
    expect(framed.zoom.got > 2, 'zoom in on the spark pixels (AC-11)', framed.zoom);
    await markAction(page, { caption: 'Terror Drone — one burst per hit, coloured sparks and ground light — AC-1 AC-4 AC-7 AC-8 AC-10 AC-11 AC-12' });

    await page.evaluate(([ids, order, target]) => {
        const { drone } = window.__e2eCast;
        drone.moveTrait.setDisabled(false);
        drone.attackTrait.setDisabled(false);
        window.__ra2debug.actionsApi.orderUnits(ids, order, target);
    },
    [[setup.ownId], OrderType.Attack, setup.enemyId]);

    // Time is counted in game ticks: a poll takes longer than POLL_MS on a loaded machine.
    let deathTick = null;
    const polls = await sample(page, probe, {
        every: POLL_MS,
        times: 3000,
        arg: [setup.ownId, setup.enemyId],
        until: (row) => {
            if (!row.alive) deathTick ??= row.tick;
            return deathTick !== null && row.tick - deathTick > POST_DEATH_TICKS;
        },
    });
    const rows = markHits(polls, setup.enemyHp);
    const deathIndex = rows.findIndex((row) => !row.alive);
    table('  polls with a hit or a new burst', rows.filter((row, i) => row.drop || row.sparks || i === deathIndex),
        ['tick', 'hp', 'alive', 'infested', 'parasite', 'drop', 'sparks']);

    section('expectations');
    const pixels = polls.at(-1).pixels;
    expect(pixels.count >= 3 && pixels.count <= 5, '3..5 live points in one burst (AC-8)', pixels);
    expect(!!pixels.spark, 'a visible point matches the ColorList ramp (AC-10)', pixels);
    expect(!!pixels.bright, 'the picture beside the burst brightens in ticks 1..6 (AC-12)', pixels);

    expect(rows.some((row) => row.infested), 'the drone infested the tank',
        { parasite: rows.find((row) => row.infested)?.parasite ?? null });
    expect(deathIndex >= 0, 'the tank died within the sampling window', { polls: rows.length, lastHp: rows.at(-1).hp });
    const alive = rows.slice(0, deathIndex);
    const hits = alive.filter((row) => row.drop);
    // The leap's own impact damage is the first drop and draws no burst (SPEC-DRON-3).
    // A burst can show one poll before or after the health it belongs to.
    const burstAt = (index) => [index - 1, index, index + 1].reduce((n, k) => n + (rows[k]?.sparks ?? 0), 0);
    const settled = alive.map((row, index) => ({ ...row, index })).filter((row) => row.drop).slice(1);
    const wrong = settled.filter((row) => burstAt(row.index) !== 1).map(({ tick, hp, index }) => ({ tick, hp, bursts: burstAt(index) }));
    expect(settled.length >= 4 && wrong.length === 0, 'exactly one spark burst on every damage tick once infested (AC-1)',
        { hits: hits.length, settled: settled.length, wrong });
    const stray = alive.filter((row, index) => row.sparks && !settled.some((hit) => Math.abs(hit.index - index) <= 1)
        && row.tick > (hits[0]?.tick ?? 0) + 30);
    expect(stray.length === 0, 'no burst away from a damage tick (AC-1)', { stray });

    // Retail creates the system before the damage (0x629FD0), so the killing tick sparks as well.
    expect(burstAt(deathIndex) === 1, 'one burst on the killing tick (AC-1)', { bursts: burstAt(deathIndex) });
    const afterDeath = rows.slice(deathIndex + 2);
    expect(afterDeath.length > 0 && afterDeath.at(-1).tick - deathTick > POST_DEATH_TICKS, 'sampling continued past the death',
        { ticks: rows.at(-1).tick - deathTick });
    const lingering = afterDeath.filter((row) => row.sparks > 0);
    expect(lingering.length === 0, 'no spark burst once the tank is dead (AC-4)', { lingering });
    expect(afterDeath.every((row) => !row.infested), 'the infestation ended with the victim');
}
