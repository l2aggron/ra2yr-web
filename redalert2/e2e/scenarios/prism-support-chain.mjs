// The Prism Tower support chain at speed 6 -- the live half of
// yr-prism-tower-support-retail AC-6, AC-7, AC-10 and AC-13, and of
// yr-prism-master-shot-timing AC-11
// (kflow/specs/prism-and-tesla.md, SPEC-PRISM-3..7, -11, -13).
//
// Retail: BuildingClass::Mission_Attack 0x44ACF0 recruits ONE nearest Prism
// Tower per pass; the pass that finds none makes the firing tower the master
// (PrismStage 1, countdown DelayedFireDelay). Each recruit gets PrismStage 2 and
// the countdown DelayedFireDelay=28 ([GAPRIS]); BuildingClass::UpdatePrism
// 0x4503F0 counts it down every frame and fires the support beam at zero. The
// master's own countdown runs in the same UpdatePrism, after the mission in
// BuildingClass::Update 0x43FB20, so it is decremented on the arming frame and
// the master fires DelayedFireDelay - 1 = 27 frames after it armed. The
// master's shot carries (n x PrismSupportModifier + 100) / 100.
//
// Scene: one flat row. A frozen enemy Rhino, then tower A seven cells away (in
// range of its PrismShot, Range=8), then B and C three and five cells behind A
// -- ten and twelve cells from the Rhino, out of reach of their own guns, inside
// A's PrismSupport range (8). Two power plants keep the towers powered. A is
// ordered onto the Rhino the same evaluate the Rhino appears in, so no tower
// sees it before the in-page taps are installed.
//
// What the run logs, tick by tick (game.currentTick, 60 ticks/s):
//   recruit ticks (A's recruit pass), A's attack-state changes (the FireUp tick),
//   the support-beam ticks (B's and C's secondary weapon firing), A's shot and
//   its damage multiplier, and, every rendered frame, B's and C's building
//   animation while their prism stage is Slave.
// It asserts:
//   AC-6  A enters FireUp on the tick right after its last recruit (the pass
//         that found nobody) -- the exact offset is printed;
//   AC-7  each beam leaves DelayedFireDelay ticks after its recruit (28, or 27
//         when the supporter's update runs after A's in the same tick -- the
//         exact offsets are printed);
//   AC-10 A's shot carries 1 + 2 x PrismSupportModifier = 4.0 at the stock 150%;
//   AC-13 B and C are drawn in SPECIAL_SHOOT while they charge;
//   master-shot-timing AC-11  A's shot leaves exactly 27 ticks after its FireUp
//         tick (DelayedFireDelay - 1).
//
// Run:  python scripts/e2e/e2e-run.py prism-support-chain --tree <worktree> -- bun run e2e prism-support-chain
import { ObjectType, AnimationType, spawnOnTile, orFail, markAction, caption, frameCast, revealCast } from '../lib/game.mjs';
import { addToCast } from '../lib/magnetron.mjs';
import { toSkirmish } from '../lib/browser.mjs';

// Pinned like virus-gas-cloud: the area search needs open ground near a fixed start.
export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;

export const description =
    'Prism support chain at speed 6: A recruits B then C one per tick, FireUps right after, each beam 28 ticks '
    + 'after its recruit, A shot x4.0 27 ticks after its FireUp, supporters in SPECIAL_SHOOT '
    + '(support-retail AC-6, AC-7, AC-10, AC-13; master-shot-timing AC-11)';

const TICKS_PER_SECOND = 60;
const DELAYED_FIRE = 28;
const W = 16;
const H = 4;
/** Cell offsets along the row from the area's corner. */
const ROW = 1;
const RHINO_X = 0;
const A_X = 7;
const B_X = 10;
const C_X = 12;
const POLL_MS = 50;
const secs = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(2)} s`;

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
            if (score < 4 || (best && score >= best.score)) continue;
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

/** Ready, powered, idle: every tower can fire and can be recruited. */
const towersState = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    return ['a', 'b', 'c', 'plant1', 'plant2'].map((key) => {
        const b = cast[key];
        return {
            key, id: b.id, name: b.name, ready: b.buildStatus === 1,
            attackDisabled: b.attackTrait ? b.attackTrait.isDisabled() : null,
            tasks: b.unitOrderTrait.getTasks().length,
            prism: b.prismTrait ? { ...b.prismTrait.debugGetState() } : null,
        };
    });
});

/**
 * The in-page taps. Everything is recorded with game.currentTick at the moment
 * it happens, inside the simulation call itself, so no tick is lost between
 * two bridge calls.
 */
const installTaps = (page, specialShoot) => page.evaluate((SPECIAL_SHOOT) => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const game = debug.game;
    const log = window.__psc = { recruits: [], states: [], beams: [], shots: [], anims: [], scans: [] };
    const supporters = { b: cast.b, c: cast.c };
    const master = cast.a;
    const trait = master.prismTrait;
    if (!trait) throw new Error('tower A carries no prismTrait');
    // Retail 0x44ACF0, one pass: an instance property shadows the prototype
    // method, and prepareMasterShot calls this.recruit, so the wrapper sees it.
    const recruit = trait.recruit.bind(trait);
    trait.recruit = (m, g) => {
        const found = recruit(m, g);
        if (found) {
            const who = Object.keys(supporters).find((key) =>
                supporters[key].prismTrait.stage === 2 && !log.recruits.some((r) => r.who === key));
            log.recruits.push({ tick: game.currentTick, who, countdown: supporters[who]?.prismTrait.countdown });
        }
        return found;
    };
    const prepare = trait.prepareMasterShot.bind(trait);
    trait.prepareMasterShot = (m, g) => {
        const result = prepare(m, g);
        log.scans.push({ tick: game.currentTick, recruited: result, count: trait.supportingCount, stage: trait.stage });
        return result;
    };
    // A's attack state, change by change.
    let state = master.attackTrait.attackState;
    Object.defineProperty(master.attackTrait, 'attackState', {
        configurable: true,
        get: () => state,
        set: (value) => {
            if (value !== state) log.states.push({ tick: game.currentTick, state: value });
            state = value;
        },
    });
    // The support beams: B's and C's secondary weapon.
    for (const [key, tower] of Object.entries(supporters)) {
        const weapon = tower.secondaryWeapon;
        const fire = weapon.fire.bind(weapon);
        weapon.fire = (target, g, multiplier) => {
            log.beams.push({ tick: game.currentTick, who: key, at: target.obj?.id ?? null });
            return fire(target, g, multiplier);
        };
        // PrismTrait sets the post-beam rearm through setCooldownTicks after
        // fire() returns; the weapon's own ROF reset writes the field directly,
        // so only the prism rule's value lands here.
        const setCooldown = weapon.setCooldownTicks.bind(weapon);
        weapon.setCooldownTicks = (ticks) => {
            const last = log.beams.filter((b) => b.who === key).at(-1);
            if (last) last.cooldown = ticks;
            return setCooldown(ticks);
        };
    }
    // A's own shot and its multiplier.
    const primary = master.primaryWeapon;
    const shoot = primary.fire.bind(primary);
    primary.fire = (target, g, multiplier = 1) => {
        log.shots.push({ tick: game.currentTick, multiplier, at: target.obj?.id ?? null });
        return shoot(target, g, multiplier);
    };
    // Every rendered frame: the supporters' building animation while they charge.
    const sampleFrame = () => {
        if (!window.__psc) return;
        for (const [key, tower] of Object.entries(supporters)) {
            const renderable = debug.renderableManager.getRenderableByGameObject(tower);
            if (tower.prismTrait.stage === 2 || renderable?.currentAnimType === SPECIAL_SHOOT) {
                log.anims.push({
                    tick: game.currentTick, who: key, stage: tower.prismTrait.stage,
                    countdown: tower.prismTrait.countdown, anim: renderable?.currentAnimType ?? null,
                });
            }
        }
        if (log.anims.length < 2000) requestAnimationFrame(sampleFrame);
    };
    requestAnimationFrame(sampleFrame);
    return {
        ticksPerSecond: game.speed.value * 15,
        modifier: game.rules.general.prism.supportModifier,
        supportDelay: game.rules.general.prism.supportDelay,
        supportDuration: game.rules.general.prism.supportDuration,
        fireUp: master.art.fireUp,
        primary: primary.rules.name, secondary: master.secondaryWeapon?.rules.name,
        primaryRange: primary.range, secondaryRange: master.secondaryWeapon?.range,
        specialShoot: SPECIAL_SHOOT,
    };
}, specialShoot);

/** Spawn the frozen enemy Rhino and order A onto it, in one evaluate. */
const rhinoAndAttack = (page, tile) => page.evaluate(([rx, ry]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) throw new Error('no enemy house in this skirmish');
    const rhino = game.createUnitForPlayer(game.rules.getObject('HTNK', 7 /* ObjectType.Vehicle */), enemy);
    game.spawnObject(rhino, game.map.tiles.getByMapCoords(rx, ry));
    rhino.unitOrderTrait.cancelAllTasks();
    rhino.moveTrait?.setDisabled(true);
    rhino.attackTrait?.setDisabled(true);
    cast.rhino = rhino;
    const a = cast.a;
    a.unitOrderTrait.cancelAllTasks();
    a.unitOrderTrait.addTask(a.attackTrait.createAttackTask(game, rhino, rhino.tile, a.primaryWeapon, { force: true }));
    return { tick: game.currentTick, rhino: rhino.id, tile: { rx: rhino.tile.rx, ry: rhino.tile.ry } };
}, [tile.rx, tile.ry]);

async function waitFor(page, fn, { timeoutMs = 20000, label = 'condition', arg = null } = {}) {
    const started = Date.now();
    for (;;) {
        const value = await page.evaluate(fn, arg);
        if (value) return value;
        if (Date.now() - started > timeoutMs) throw new Error(`${label} did not happen within ${timeoutMs / 1000} s`);
        await page.waitForTimeout(POLL_MS);
    }
}

export async function run({ page, expect, section, log, table }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), SCENE_START_POS);
    const speed = await toSkirmish(page, { map: process.env.E2E_MAP ?? SCENE_MAP });
    log(`  skirmish running at speed 6 (x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    const { x0, y0, score } = await findArea(page);
    log(`  area ${W}x${H} from ${x0},${y0} (${score} tiles from the start)`);

    section('staging three Prism Towers and their power');
    await page.evaluate(() => {
        window.__e2eCast = { game: window.__ra2debug.game };
        return true;
    });
    const row = y0 + ROW;
    const place = async (key, name, rx, ry) => {
        const spawned = orFail(await spawnOnTile(page, name, ObjectType.Building, { rx, ry }), `spawn ${key} ${name}`);
        return addToCast(page, key, spawned.id);
    };
    const placed = [
        await place('a', 'ATESLA', x0 + A_X, row),
        await place('b', 'ATESLA', x0 + B_X, row),
        await place('c', 'ATESLA', x0 + C_X, row),
        await place('plant1', 'GAPOWR', x0 + 2, row + 1),
        await place('plant2', 'GAPOWR', x0 + 4, row + 1),
    ];
    table('  cast', placed.map((p) => ({ key: p.key, id: p.id, name: p.name, at: `${p.tile.rx},${p.tile.ry}` })), ['key', 'id', 'name', 'at']);
    const rhinoTile = { rx: x0 + RHINO_X, ry: row };
    const extraTiles = [rhinoTile, { rx: x0, ry: y0 }, { rx: x0 + W - 1, ry: y0 + H - 1 }];
    const revealed = await revealCast(page, null, { extraTiles });
    expect(revealed.clear, 'every actor is out of the shroud (revealCast.clear)', revealed);
    const framed = await frameCast(page, null, { extraTiles });
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
    expect(framed.visible, 'every actor is inside the viewport (frameCast.visible)', framed);
    await markAction(page, {
        caption: 'prism-support-chain\nthree Prism Towers go up; tower A will fire at an enemy Rhino, B and C stand behind A',
    });

    const ready = await waitFor(page, () => {
        const cast = window.__e2eCast;
        return ['a', 'b', 'c', 'plant1', 'plant2'].every((key) => cast[key].buildStatus === 1)
            && ['a', 'b', 'c'].every((key) => !cast[key].attackTrait.isDisabled());
    }, { label: 'the towers built up and powered', timeoutMs: 30000 });
    const states = await towersState(page);
    table('  towers before the attack', states.map((s) => ({ ...s, prism: JSON.stringify(s.prism) })), ['key', 'id', 'name', 'ready', 'attackDisabled', 'tasks', 'prism']);
    expect(ready && states.filter((s) => s.prism).every((s) => s.prism.stage === 0 && s.prism.countdown === 0 && s.tasks === 0),
        'A, B and C stand ready, powered, idle, PrismStage Idle', states);

    const tap = await installTaps(page, AnimationType.SPECIAL_SHOOT);
    log(`  rules: ${JSON.stringify(tap)}`);
    expect(tap.ticksPerSecond === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', tap);
    expect(tap.fireUp === DELAYED_FIRE, `[GAPRIS] DelayedFireDelay reads ${DELAYED_FIRE}`, tap);

    section('AC-6 / AC-13 - A recruits B and C, one per tick');
    await caption(page, 'prism-support-chain AC-6 / AC-13\nA recruits B then C, one per tick; B and C play their charge anim');
    const order = await rhinoAndAttack(page, rhinoTile);
    log(`  Rhino #${order.rhino} at ${order.tile.rx},${order.tile.ry}; A ordered onto it at tick ${order.tick}`);
    await waitFor(page, () => window.__psc.shots.length >= 1 && window.__psc.beams.length >= 2,
        { label: "A's shot and both support beams" });
    await caption(page, 'prism-support-chain AC-7 / AC-10 / master-shot-timing AC-11\neach support beam 28 ticks after its recruit; '
        + 'A fires x(1 + 2 x 150%) = x4.0, 27 ticks after its FireUp');
    // Stop A after its first shot, so the second cycle does not muddle the record.
    const record = await page.evaluate(() => {
        const cast = window.__e2eCast;
        cast.a.unitOrderTrait.cancelAllTasks();
        const out = JSON.parse(JSON.stringify(window.__psc));
        window.__psc = null;
        return out;
    });

    const STATE_NAMES = { 0: 'Idle', 1: 'CheckRange', 2: 'PrepareToFire', 3: 'FireUp', 4: 'Firing', 5: 'JustFired' };
    table('  recruit passes (A)', record.scans, ['tick', 'recruited', 'count', 'stage']);
    table('  recruits', record.recruits, ['tick', 'who', 'countdown']);
    table("  A's attack state", record.states.map((s) => ({ tick: s.tick, state: `${s.state} ${STATE_NAMES[s.state] ?? ''}` })), ['tick', 'state']);
    table('  support beams', record.beams, ['tick', 'who', 'at', 'cooldown']);
    table("  A's shot", record.shots, ['tick', 'multiplier', 'at']);

    section('AC-6 - FireUp on the pass that finds nobody');
    const lastRecruit = record.recruits.at(-1);
    const fireUp = record.states.find((s) => s.state === 3);
    expect(record.recruits.length === 2 && record.recruits[0].who === 'b' && record.recruits[1].who === 'c',
        'A recruits two supporters, the nearer B first, then C', record.recruits);
    expect(record.recruits.length === 2 && record.recruits[1].tick - record.recruits[0].tick === 1,
        'one recruit per tick: C follows B by exactly 1 tick', record.recruits);
    const fireUpOffset = fireUp && lastRecruit ? fireUp.tick - lastRecruit.tick : null;
    log(`  FireUp at tick ${fireUp?.tick}, last recruit at tick ${lastRecruit?.tick}: offset ${fireUpOffset} tick(s)`);
    expect(fireUpOffset === 1,
        "AC-6: A enters FireUp on the tick right after its last recruit (the scan that found nobody)",
        { fireUp, lastRecruit, scans: record.scans });

    section('AC-7 - each beam DelayedFireDelay ticks after its recruit');
    const offsets = record.recruits.map((r) => {
        const beam = record.beams.find((b) => b.who === r.who);
        return { who: r.who, recruit: r.tick, beam: beam?.tick ?? null, offset: beam ? beam.tick - r.tick : null, at: beam?.at ?? null };
    });
    table('  recruit -> beam', offsets.map((o) => ({ ...o, seconds: o.offset === null ? '-' : secs(o.offset) })), ['who', 'recruit', 'beam', 'offset', 'seconds', 'at']);
    const masterId = placed[0].id;
    expect(offsets.length === 2 && offsets.every((o) => o.at === masterId), 'AC-7: both beams are aimed at tower A', offsets);
    expect(offsets.length === 2 && offsets.every((o) => o.offset !== null && o.offset >= DELAYED_FIRE - 1 && o.offset <= DELAYED_FIRE),
        `AC-7: every beam leaves ${DELAYED_FIRE} ticks after its recruit (27 when the supporter updates after A in that tick)`, offsets);
    expect(record.beams.every((b) => b.cooldown === tap.supportDelay),
        `the supporter goes offline for PrismSupportDelay=${tap.supportDelay} ticks after its beam`, record.beams);

    section('AC-10 - the master shot multiplier');
    const shot = record.shots[0];
    const expected = 1 + 2 * tap.modifier;
    log(`  A fired at tick ${shot?.tick} with x${shot?.multiplier} (expected 1 + 2 x ${tap.modifier} = ${expected})`);
    expect(!!shot && Math.abs(shot.multiplier - expected) < 1e-9 && Math.abs(expected - 4) < 1e-9,
        'AC-10: the shot carries 4.0 with two supporters at PrismSupportModifier=150%', { shot, expected });
    expect(!!shot && offsets.every((o) => o.beam !== null && o.beam <= shot.tick),
        'both support beams leave before or on the tick of A\'s shot', { offsets, shot });

    section('master-shot-timing AC-11 - the master fires at its countdown zero, FireUp + 27');
    const shotOffset = fireUp && shot ? shot.tick - fireUp.tick : null;
    log(`  FireUp at tick ${fireUp?.tick}, shot at tick ${shot?.tick}: offset ${shotOffset} tick(s)`
        + (shotOffset === null ? '' : ` (${secs(shotOffset)})`));
    expect(shotOffset === DELAYED_FIRE - 1,
        `master-shot-timing AC-11: A's shot lands ${DELAYED_FIRE - 1} ticks (DelayedFireDelay - 1) after its FireUp tick`,
        { fireUp, shot, shotOffset });

    section('AC-13 - the supporters play SPECIAL_SHOOT while they charge');
    const anims = record.anims;
    const perTower = ['b', 'c'].map((who) => {
        const charging = anims.filter((a) => a.who === who && a.stage === 2);
        const special = charging.filter((a) => a.anim === tap.specialShoot);
        return { who, frames: charging.length, specialShoot: special.length, first: special[0]?.tick ?? null, last: special.at(-1)?.tick ?? null };
    });
    table('  rendered frames during the charge', perTower, ['who', 'frames', 'specialShoot', 'first', 'last']);
    expect(perTower.every((t) => t.frames > 0 && t.specialShoot > 0),
        'AC-13: B and C are each drawn in SPECIAL_SHOOT during their charge', perTower);
    await caption(page, `prism-support-chain done\nrecruits ${record.recruits.map((r) => `${r.who}@${r.tick}`).join(', ')}; FireUp +${fireUpOffset}; `
        + `beams +${offsets.map((o) => o.offset).join('/')}; shot x${shot?.multiplier} at FireUp +${shotOffset}`);
    await page.waitForTimeout(2500);
}
