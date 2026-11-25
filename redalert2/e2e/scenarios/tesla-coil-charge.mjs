// The Tesla Coil's charge at speed 6 -- the live half of
// yr-tesla-coil-charge-countdown AC-15 (kflow/specs/prism-and-tesla.md,
// SPEC-PRISM-21, -15).
//
// Retail: BuildingClass::Mission_Attack 0x44ACF0 (gamemd.exe.c:64384-64395)
// arms a building whose type is not PrismType and has IsAnimDelayedFire: the
// countdown +0x714 = DelayedFireDelay (28 on [NATSLA]), the weapon index +0x708,
// PrismStage +0x704 = 1. It recruits nobody. BuildingClass::UpdatePrism
// 0x4503F0 runs later in the same frame (BuildingClass::Update 0x43FB20), so the
// first decrement falls in the arming frame, and at zero it fires weapon +0x708
// at the held target (gamemd.exe.c:68266-68293): DelayedFireDelay - 1 = 27
// frames after arming. Before 5.4zd the engine waited a WaitTicksTask(28) and
// fired 29 frames after the FireUp tick.
//
// Scene: one flat row. A frozen enemy Rhino, then a Tesla Coil five cells away
// (CoilBolt Range=7), and a power plant behind the coil. Nobody orders the
// coil: it acquires the Rhino on its own passive scan, the order in which the
// task runs after the coil's PrismTrait tick (the -1 arming path).
//
// What the run logs, tick by tick (game.currentTick, 60 ticks/s): the coil's
// attack-state changes (the FireUp tick, with the trait's stage and countdown
// at that moment), and every shot of either coil weapon with its multiplier.
// It asserts:
//   AC-15  the coil's first shot lands DelayedFireDelay - 1 = 27 ticks after its
//          FireUp tick, with CoilBolt, at the Rhino, multiplier 1.
//
// Run:  python scripts/e2e/e2e-run.py tesla-charge --tree <worktree> -- bun e2e/run.mjs tesla-coil-charge
import { ObjectType, spawnOnTile, orFail, markAction, caption, frameCast, revealCast } from '../lib/game.mjs';
import { addToCast } from '../lib/magnetron.mjs';
import { toSkirmish } from '../lib/browser.mjs';

// Pinned like prism-support-chain: the area search needs open ground near a fixed start.
export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;

export const description =
    'Tesla Coil charge at speed 6: passive acquisition of a frozen Rhino, FireUp, CoilBolt shot 27 ticks later '
    + '(DelayedFireDelay - 1), multiplier 1 (tesla-coil-charge-countdown AC-15)';

const TICKS_PER_SECOND = 60;
const DELAYED_FIRE = 28;
const W = 10;
const H = 4;
/** Cell offsets from the area's corner. */
const ROW = 1;
const RHINO_X = 0;
const COIL_X = 5;
const PLANT_X = 7;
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

/**
 * The in-page taps, recorded with game.currentTick inside the simulation call
 * itself, so no tick is lost between two bridge calls.
 */
const installTaps = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const coil = window.__e2eCast.coil;
    const trait = coil.prismTrait;
    if (!trait) throw new Error('the Tesla Coil carries no prismTrait');
    const log = window.__tcc = { states: [], shots: [] };
    let state = coil.attackTrait.attackState;
    Object.defineProperty(coil.attackTrait, 'attackState', {
        configurable: true,
        get: () => state,
        set: (value) => {
            if (value !== state) {
                log.states.push({ tick: game.currentTick, state: value, stage: trait.stage, countdown: trait.countdown });
            }
            state = value;
        },
    });
    for (const weapon of [coil.primaryWeapon, coil.secondaryWeapon].filter(Boolean)) {
        const fire = weapon.fire.bind(weapon);
        weapon.fire = (target, g, multiplier = 1) => {
            log.shots.push({ tick: game.currentTick, weapon: weapon.rules.name, multiplier, at: target.obj?.id ?? null });
            return fire(target, g, multiplier);
        };
    }
    return {
        ticksPerSecond: game.speed.value * 15,
        fireUp: coil.art.fireUp,
        isAnimDelayedFire: coil.art.isAnimDelayedFire,
        recruitsSupport: trait.recruitsSupport,
        primary: coil.primaryWeapon?.rules.name,
        secondary: coil.secondaryWeapon?.rules.name,
        primaryRange: coil.primaryWeapon?.range,
    };
});

/** Spawn the enemy Rhino frozen in place, in one evaluate, after the taps. */
const spawnRhino = (page, tile) => page.evaluate(([rx, ry]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) throw new Error('no enemy house in this skirmish');
    const rhino = game.createUnitForPlayer(game.rules.getObject('HTNK', 7 /* ObjectType.Vehicle */), enemy);
    game.spawnObject(rhino, game.map.tiles.getByMapCoords(rx, ry));
    rhino.unitOrderTrait.cancelAllTasks();
    rhino.moveTrait?.setDisabled(true);
    rhino.attackTrait?.setDisabled(true);
    window.__e2eCast.rhino = rhino;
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

    section('staging a Tesla Coil and its power');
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
        await place('coil', 'TESLA', x0 + COIL_X, row),
        await place('plant', 'GAPOWR', x0 + PLANT_X, row),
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
        caption: 'tesla-coil-charge AC-15\na Tesla Coil goes up; an enemy Rhino will appear in its range',
    });

    await waitFor(page, () => {
        const cast = window.__e2eCast;
        return cast.coil.buildStatus === 1 && cast.plant.buildStatus === 1 && !cast.coil.attackTrait.isDisabled()
            && cast.coil.unitOrderTrait.getTasks().length === 0;
    }, { label: 'the coil built up, powered and idle', timeoutMs: 30000 });

    const tap = await installTaps(page);
    log(`  rules: ${JSON.stringify(tap)}`);
    expect(tap.ticksPerSecond === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', tap);
    expect(tap.fireUp === DELAYED_FIRE && tap.isAnimDelayedFire === true,
        `[NATSLA] IsAnimDelayedFire=yes, DelayedFireDelay reads ${DELAYED_FIRE}`, tap);
    expect(tap.recruitsSupport === false, 'the coil carries a non-recruiting PrismTrait', tap);

    section('AC-15 - the coil fires at its countdown zero, FireUp + 27');
    await caption(page, 'tesla-coil-charge AC-15\nthe coil acquires the Rhino on its own; its shot must land 27 ticks after FireUp');
    const spawned = await spawnRhino(page, rhinoTile);
    log(`  Rhino #${spawned.rhino} at ${spawned.tile.rx},${spawned.tile.ry} from tick ${spawned.tick}`);
    await waitFor(page, () => window.__tcc.shots.length >= 1, { label: "the coil's first shot" });
    const record = await page.evaluate(() => {
        const out = JSON.parse(JSON.stringify(window.__tcc));
        window.__tcc = { states: [], shots: [] };
        return out;
    });

    const STATE_NAMES = { 0: 'Idle', 1: 'CheckRange', 2: 'PrepareToFire', 3: 'FireUp', 4: 'Firing', 5: 'JustFired' };
    table("  the coil's attack state", record.states.map((s) => ({ ...s, state: `${s.state} ${STATE_NAMES[s.state] ?? ''}` })),
        ['tick', 'state', 'stage', 'countdown']);
    table("  the coil's shots", record.shots, ['tick', 'weapon', 'multiplier', 'at']);

    const fireUp = record.states.find((s) => s.state === 3);
    const shot = record.shots[0];
    const offset = fireUp && shot ? shot.tick - fireUp.tick : null;
    log(`  FireUp at tick ${fireUp?.tick} (stage ${fireUp?.stage}, countdown ${fireUp?.countdown}), shot at tick ${shot?.tick}: `
        + `offset ${offset} tick(s)` + (offset === null ? '' : ` (${secs(offset)})`));
    expect(!!fireUp && fireUp.stage === 1, 'the coil enters FireUp as a stage-1 Master', fireUp);
    expect(offset === DELAYED_FIRE - 1,
        `AC-15: the coil's shot lands ${DELAYED_FIRE - 1} ticks (DelayedFireDelay - 1) after its FireUp tick`,
        { fireUp, shot, offset });
    expect(!!shot && shot.weapon === tap.primary && shot.at === spawned.rhino && shot.multiplier === 1,
        'the shot is CoilBolt, at the Rhino, with multiplier 1', { shot, tap, rhino: spawned.rhino });
    await caption(page, `tesla-coil-charge AC-15 done\nFireUp at tick ${fireUp?.tick}, shot at tick ${shot?.tick}: FireUp +${offset}`
        + (offset === null ? '' : ` (${secs(offset)})`));
    await page.waitForTimeout(2500);
}
