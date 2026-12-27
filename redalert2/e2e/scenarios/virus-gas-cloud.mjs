// The Virus's gas cloud is drawn -- the live half of yr-gas-cloud-spawn-unwired
// AC-12, AC-13 and AC-14 (kflow/specs/gas-clouds.md).
//
// Retail: [VirusCloud1] draws as Image=TXGASG (20 frames), frame = particle
// state (ParticleClass draw 0x62CEC0, BehavesLike Gas 0x62D830), ANIM.PAL,
// ZAdjust -15. [VIRUSD] spawns NumParticles=3 at its middle frame, 18 ticks
// after the death (virus-death.mjs asserts that half; this scenario asserts
// that the three particles reach the screen).
//
// One flat open area at speed 6 (60 ticks/s): a VIRUS (own house) shoots an
// enemy GI. At death +33 ticks the GasCloudRenderable must hold one visible
// sprite per particle, inside the frame (AC-12); across the next 30 ticks every
// sprite's own draw counter keeps rising (AC-13) and the drawn frames follow the
// particle states (AC-14).
//
// AC-14 compares `frame` with `renderedState` (the state the renderer saw at its
// last update), not with the live `state`: a sim tick can land between the render
// update and the probe, so the live state may lead the drawn one by one step.
//
// Run:  E2E_PORT=<port> E2E_GAME_SPEED=6 E2E_VIDEO=1 bun run e2e virus-gas-cloud
import { ObjectType, EventType, spawnCast, markAction, caption, frameCast, revealCast, castAttack } from '../lib/game.mjs';
import { toSkirmish } from '../lib/browser.mjs';

// Pinned, like virus-death: the area search needs open ground near a fixed start.
export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;

export const description =
    'Virus kill: the three gas particles are drawn by GasCloudRenderable, one visible in-frame sprite each, '
    + 'each sprite drawn every frame, frame == the particle state the renderer saw (AC-12, AC-13, AC-14)';

const POLL_MS = 100;
const TICKS_PER_SECOND = 60;
const W = 8;
const H = 8;
/** AC-12 probe: the particles appear 18 ticks after the death, so +33 is 15 ticks into their life. */
const PROBE_AFTER_DEATH = 33;
/** AC-13 / AC-14 window. */
const WINDOW_TICKS = 30;
/** Per sprite: its own onAfterRender count must rise by at least this across the window. */
const MIN_DRAWS = 10;
/** The render lags the sim by at most one state step. */
const MAX_STATE_LAG = 1;
const secs = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;
const at = (ticks) => `${ticks} ticks (${secs(ticks)})`;

/** Nearest flat, empty, passable W x H block to the start. */
const findArea = (page) => page.evaluate(([w, h]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    const foot = game.rules.getObject('E1', 3).speedType;
    const ok = (rx, ry) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        return !!tile && game.map.getObjectsOnTile(tile).length === 0
            && game.map.terrain.getPassableSpeed(tile, foot, false, false) > 0;
    };
    let best = null;
    for (let dx = -90; dx <= 90; dx++) {
        for (let dy = -90; dy <= 90; dy++) {
            const score = Math.max(Math.abs(dx), Math.abs(dy));
            if (score < 3 || (best && score >= best.score)) continue;
            const x0 = anchor.tile.rx + dx;
            const y0 = anchor.tile.ry + dy;
            const first = game.map.tiles.getByMapCoords(x0, y0);
            if (!first) continue;
            let clear = true;
            for (let i = 0; i < w && clear; i++) {
                for (let j = 0; j < h && clear; j++) {
                    clear = ok(x0 + i, y0 + j) && game.map.tiles.getByMapCoords(x0 + i, y0 + j).z === first.z;
                }
            }
            if (clear) best = { x0, y0, score };
        }
    }
    if (!best) throw new Error(`no flat empty ${w}x${h} area near the start`);
    return best;
}, [W, H]);

/** Record the victim's death tick and stop the Virus after its one kill. */
const installTap = (page, destroyType) => page.evaluate((type) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    window.__vgc = { death: null };
    game.events.subscribe(type, (event) => {
        const cast = window.__e2eCast ?? {};
        if (cast.victim && event.target === cast.victim && !window.__vgc.death) {
            window.__vgc.death = { tick: game.currentTick, rx: event.target.tile?.rx, ry: event.target.tile?.ry };
            cast.virus.attackTrait.setDisabled(true);
        }
    });
    return { ticksPerSecond: game.speed.value * 15 };
}, destroyType);

/** The renderable's own snapshot plus, per sprite, its NDC position under the live camera. */
const probe = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const renderable = debug.gasCloudRenderable;
    const camera = debug.worldScene.camera;
    camera.updateMatrixWorld();
    const ndc = renderable.get3DObject().children.map((root) => {
        const p = root.position.clone().project(camera);
        return { x: p.x, y: p.y };
    });
    return { tick: debug.game.currentTick, ...renderable.debugSnapshot(), ndc };
});

async function waitUntil(page, fn, { timeoutTicks = 600, label = 'condition' } = {}) {
    const start = await page.evaluate(() => window.__ra2debug.game.currentTick);
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        const value = await page.evaluate(fn);
        if (value) return value;
        const tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        if (tick - start > timeoutTicks) throw new Error(`${label} did not happen within ${timeoutTicks} ticks`);
    }
}

async function waitUntilTick(page, target) {
    for (;;) {
        await page.waitForTimeout(20);
        const tick = await page.evaluate(() => window.__ra2debug.game.currentTick);
        if (tick >= target) return tick;
    }
}

export async function run({ page, expect, section, log, table }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), SCENE_START_POS);
    const speed = await toSkirmish(page, { map: process.env.E2E_MAP ?? SCENE_MAP });
    log(`  skirmish running at speed 6 (x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    const { x0, y0, score } = await findArea(page);
    log(`  area ${W}x${H} from ${x0},${y0} (${score} tiles from the start)`);
    const tap = await installTap(page, EventType.ObjectDestroy);
    expect(tap.ticksPerSecond === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', tap);

    section('AC-12 - staging the Virus and its victim');
    const cast = await spawnCast(page, {
        virus: ['VIRUS', ObjectType.Infantry, 0, 4],
        victim: ['E1', ObjectType.Infantry, 5, 4, 'enemy'],
    }, { anchor: { rx: x0, ry: y0 }, freeze: ['virus', 'victim'] });
    log(`  cast ${JSON.stringify(cast)}`);
    const corners = [{ rx: x0, ry: y0 }, { rx: x0 + W - 1, ry: y0 + H - 1 }];
    const revealed = await revealCast(page, null, { extraTiles: corners });
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    const framed = await frameCast(page, null, { extraTiles: corners });
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
    expect(framed.visible, 'every actor is inside the viewport', framed);
    const before = await probe(page);
    expect(before.particles === 0 && before.sprites === 0, 'before the kill the renderable holds no particle and no sprite', before);
    await markAction(page, { caption: 'virus-gas-cloud AC-12\nthe Virus shoots a GI; 3 gas particles appear 18 ticks after the death' });

    section('AC-12 - the three particles are drawn');
    await caption(page, 'virus-gas-cloud AC-12\nat death +33 ticks: one visible sprite per gas particle, inside the frame');
    await page.evaluate(() => {
        window.__e2eCast.virus.attackTrait.setDisabled(false);
        return true;
    });
    const weapon = await castAttack(page, 'virus', 'victim');
    log(`  the Virus fires ${weapon}`);
    const death = await waitUntil(page, () => window.__vgc.death, { label: 'the Virus kill' });
    await waitUntilTick(page, death.tick + PROBE_AFTER_DEATH);
    const first = await probe(page);
    log(`  victim died at tick ${death.tick}; probe at +${at(first.tick - death.tick)}: ${JSON.stringify({ particles: first.particles, sprites: first.sprites, visible: first.visible, draws: first.draws })}`);
    expect(first.particles === 3, 'AC-12: the gas system holds the 3 particles of [VIRUSD] NumParticles=3', first);
    expect(first.sprites === 3 && first.sprites === first.particles, 'AC-12: the renderable holds one sprite per particle (3)', first);
    expect(first.visible === first.sprites, 'AC-12: every sprite is shown (none hidden for a frame past the SHP)', first);
    table('  sprites in view', first.ndc.map((p, i) => ({ sprite: i, ndcX: p.x.toFixed(3), ndcY: p.y.toFixed(3) })), ['sprite', 'ndcX', 'ndcY']);
    expect(first.ndc.length === 3 && first.ndc.every((p) => Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1),
        'AC-12: every sprite is inside the frame (NDC within [-1, 1])', first.ndc);

    section('AC-13 - every sprite reaches the GPU');
    await caption(page, 'virus-gas-cloud AC-13\nevery cloud sprite is drawn every frame (its own draw count rises)');
    await waitUntilTick(page, first.tick + WINDOW_TICKS);
    const second = await probe(page);
    const windowTicks = second.tick - first.tick;
    // Match sprites by particle id. A particle that expired into its NextParticle mid-window
    // has a new id and a fresh counter, so only ids present in both snapshots are compared.
    const firstById = new Map(first.frames.map((f) => [f.id, f]));
    const matched = second.frames.filter((f) => firstById.has(f.id))
        .map((f) => ({ id: f.id, before: firstById.get(f.id).draws, after: f.draws, rose: f.draws - firstById.get(f.id).draws }));
    table(`  per-sprite draws across ${at(windowTicks)}`, matched, ['id', 'before', 'after', 'rose']);
    log(`  total draws ${first.draws} -> ${second.draws}; ${matched.length} of ${second.frames.length} sprites present at both probes`);
    expect(matched.length >= 3, `AC-13: at least 3 sprites are present at both probes (${matched.length})`, { first: first.frames, second: second.frames });
    expect(matched.every((m) => m.rose >= MIN_DRAWS),
        `AC-13: every sprite's own draw count rose by at least ${MIN_DRAWS} across ${at(windowTicks)}`, matched);

    section('AC-14 - the drawn frames follow the particle states');
    await caption(page, 'virus-gas-cloud AC-14\nthe drawn frame equals the particle state, and it advances');
    const drawnForState = (snapshot) => snapshot.frames.every((f) => f.frame === f.renderedState);
    const lagOk = (snapshot) => snapshot.frames.every((f) => Math.abs(f.state - f.renderedState) <= MAX_STATE_LAG);
    log(`  frames at +${at(first.tick - death.tick)}: ${JSON.stringify(first.frames)}`);
    log(`  frames at +${at(second.tick - death.tick)}: ${JSON.stringify(second.frames)}`);
    for (const [name, snapshot] of [['first', first], ['second', second]]) {
        expect(snapshot.frames.length === 3 && drawnForState(snapshot),
            `AC-14: at the ${name} probe every sprite frame equals the particle state the renderer saw`, snapshot.frames);
        expect(lagOk(snapshot),
            `AC-14: at the ${name} probe the drawn state lags the live state by at most ${MAX_STATE_LAG} step`, snapshot.frames);
    }
    // A sprite whose particle was replaced mid-window counts as changed (a new particle, a new frame).
    const changed = second.frames.filter((f) => !firstById.has(f.id) || firstById.get(f.id).frame !== f.frame).length;
    expect(changed > 0, `AC-14: at least one drawn frame changed across ${at(windowTicks)} (${changed} of ${second.frames.length})`, { first: first.frames, second: second.frames });
    await page.waitForTimeout(1500);
}
