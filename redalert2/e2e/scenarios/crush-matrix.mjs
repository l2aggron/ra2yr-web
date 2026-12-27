// The crush matrix in motion -- the live half of yr-crush-matrix-omnicrusher AC-19
// (and AC-1, AC-7, AC-8, AC-10, AC-11, AC-13, AC-17; SPEC-CRUSH-13..15) and of
// yr-crush-retail-gaps (task 5.3g; its ids are written "5.3g AC-n" below so they
// do not collide with the omnicrusher ids of the same number) and of
// yr-veteran-scatter-ability (task 5.3o, written "5.3o AC-n").
//
// The unit suite drives MoveTrait.handleTileChange and the MoveTask predicates
// directly; it never runs a unit down a lane. This scenario does, at speed 6,
// on one flat open area that every stage reuses:
//
//   stage 1  AC-1 / AC-8   a Battle Fortress ordered THROUGH an enemy Rhino: the Rhino
//            5.3g AC-7     dies by crush, the BFRT does not stall (a second BFRT on a
//            5.3g AC-12    clear lane is the timing control); the Rhino plays one
//                          [HTNK] Explosion= anim, the BFRT tilts nose up on approach
//   stage 2  AC-7 / AC-10  Kremlin and enemy GAWALL columns: the BFRT drives
//                          over a section and that section goes down; a Rhino ordered
//                          the same way never enters an intact wall tile (the engine's
//                          rule; retail's Destroyer zone differs, a known gap in
//                          kflow/specs/crush.md, so only "does not enter" is asserted)
//   stage 3  AC-17         six lanes in one scene. Standing enemy riflemen all get a
//            5.3g AC-1     ScatterTask and none is crushed on the warned tile; a WALKING
//            5.3g AC-2     enemy E1 gets no ScatterTask and is crushed; a walking CIV1
//            5.3o AC-4     (Fraidycat) scatters; a standing OWN-house E1 in an enemy
//            5.3o AC-5     BFRT's lane gets no ScatterTask and is crushed (house IQ 0 fails
//            5.3o AC-6     CellClass::ScatterContent's filter); an own veteran Navy SEAL
//                          (SCATTER) and an own rookie E1 sharing its cell with an own
//                          elite E1 both scatter from an own BFRT
//   stage 4  AC-13         crushed Guardian GI plays its CrushSound (InfantrySquish) at
//                          the crusher and never its DieSound (GuardianGIDie); a crushed
//                          sandbag plays WallCrushSandbag
//   stage 5  AC-11         a BFRT crushes an enemy Demolition Truck: no Demobomb (the
//                          BFRT and a bystander keep their health); 5.3g AC-8: the truck
//                          explodes, so its crush plays the LAST Explosion= entry
//   stage 6  5.3g AC-9/11  a loaded IFV crushed by a BFRT: the rifleman inside dies with
//                          it, never appears on the map, and plays no DieSound
//   stage 7  5.4f AC-14    yr-auto-crush (task 5.4f, written "5.4f AC-n"): a guarding AI
//            5.4f AC-14b   Rhino shot by a player GI one cell away gets the auto-crush
//                          MoveTargetTask and drives at the GI; a second AI Rhino shot from
//                          3 cells (beyond [CombatDamage] Crush=1.8) stays and fires back
//   stage 8  5.4zf AC-14   yr-auto-crush-per-hit (task 5.4zf, written "5.4zf AC-n"): an AI
//            ..AC-16       Rhino on its crush move on a player GI takes a hit from a player
//                          Grizzly 4 cells away (beyond Crush; injected through
//                          HealthTrait.inflictDamage on the tick the move runs). It stops to
//                          attack the Grizzly with the crush move saved second, and drives
//                          at the GI again once the Grizzly is dead
//   stage 9  5.4zp AC-1/4  attack orders alone send the AI Rhino and the human Fortress
//                          onto their respective targets, a GI and a Rhino
//
// Everything is read per TICK: the page wraps game.update, so a tile crossing
// that lasts ~15 ticks cannot slip between two 200 ms polls. Ticks are reported
// next to seconds (ticks / 60 at speed 6).
import {
    ObjectType, OrderType, EventType, spawnCast, spawnOverlays, overlaysOnTile, orderUnits, orderUnitsAtTile,
    selectUnits, markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { toSkirmish } from '../lib/browser.mjs';
import { DeathType } from '../../src/game/gameobject/common/DeathType.ts';

// Pinned: the area search needs open ground, and the lobby otherwise boots on
// whatever map and (RANDOM_START_POS) start position it remembers -- measured
// 2026-11-22: one remembered map had no empty 14x9 block within 60 tiles of the
// start, and on bayopigs every boot found a different area, which changed how a
// scattering rifleman's neighbours looked. The scenario writes the start position
// itself, so it boots on the menu and enters the skirmish in `run`.
export const boot = 'menu';
const SCENE_MAP = 'bayopigs.map';
const SCENE_START_POS = 0;

export const description =
    'A Battle Fortress through a Rhino (explosion anim, approach tilt), Kremlin walls, the scatter gate '
    + '(walking, Fraidycat, standing, own house, SCATTER veteran, elite cellmate), the crush sound, '
    + 'a Demolition Truck, a loaded IFV, the AI auto-crush and its per-hit override '
    + '(AC-1, AC-7, AC-8, AC-10, AC-11, AC-13, AC-17; 5.3g AC-1, 2, 7, 8, 9, 11, 12; 5.3o AC-4, 5, 6; 5.4f AC-14, 14b; '
    + '5.4zf AC-14, 15, 16, 17; 5.4zp AC-1, 4)';

const POLL_MS = Number(process.env.E2E_POLL_MS ?? 200);
const TICKS_PER_SECOND = 60;
const W = 14;
// Six lanes two rows apart (stage 3) need rows 0..10.
const H = 11;
const ONLY = process.env.E2E_ONLY?.split(',') ?? null;
const secs = (ticks) => `${(ticks / TICKS_PER_SECOND).toFixed(1)} s`;

/** Nearest flat, empty, passable W x H block to the start (tracks and feet both). */
const findArea = (page) => page.evaluate(([w, h]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    const track = game.rules.getObject('HTNK', 7).speedType;
    const foot = game.rules.getObject('E1', 3).speedType;
    const ok = (rx, ry) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        return !!tile && game.map.getObjectsOnTile(tile).length === 0
            && game.map.terrain.getPassableSpeed(tile, track, false, false) > 0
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
                for (let j = 0; j < h && clear; j++) clear = ok(x0 + i, y0 + j);
            }
            if (clear) best = { x0, y0, score };
        }
    }
    if (!best) throw new Error(`no flat empty ${w}x${h} area near the start`);
    return best;
}, [W, H]);

/**
 * Wrap game.update once and tap the engine's own events: the per-tick trace of
 * the cast keys in `__crush.keys`, every ObjectDestroy (with the killer info and
 * the crusher's position at that tick), and every worldSound.playEffect call.
 */
const installTaps = (page) => page.evaluate(([destroyType, fireType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    // `inject`: a one-shot hook a stage arms; it runs after the tick's update and is
    // cleared once it returns true (stage 8 hits its Rhino on an exact tick with it).
    const state = { keys: [], trace: {}, destroys: [], sounds: [], anims: [], fires: [], muted: false, inject: null };
    window.__crush = state;
    const pos = (v) => (v ? { x: Math.round(v.x), z: Math.round(v.z ?? v.y) } : null);
    const original = game.update.bind(game);
    game.update = (...args) => {
        const result = original(...args);
        if (state.inject && state.inject(game)) state.inject = null;
        for (const key of state.keys) {
            const unit = window.__e2eCast?.[key];
            if (!unit) continue;
            const tasks = unit.unitOrderTrait?.getTasks?.() ?? [];
            // The live order: the first task not being cancelled (crush.ts autoCrushTargetOf).
            const lives = tasks.filter((task) => task.status !== 3 /* TaskStatus.Cancelling */);
            const live = lives[0];
            const next = lives[1];
            (state.trace[key] ??= []).push({
                tick: game.currentTick,
                rx: unit.tile?.rx ?? null, ry: unit.tile?.ry ?? null,
                alive: !!unit.isSpawned && !unit.isDestroyed,
                hp: unit.healthTrait?.getHitPoints() ?? null,
                scatter: tasks.some((task) => task.constructor.name === 'ScatterTask'),
                moving: !!unit.moveTrait?.isMoving?.(),
                spawned: !!unit.isSpawned,
                // The forwards tilt of a vehicle (Vehicle.rocking): 180 is nose up, retail's -0.05.
                rockFacing: unit.rocking?.facing ?? null,
                rockAngle: unit.rocking?.angle ?? null,
                live: live?.constructor.name ?? null,
                // AutoCrushTrait's mark on its move (crush.ts AUTO_CRUSH_TARGET): the attacker's id.
                crushOn: live?.autoCrushTarget?.id ?? null,
                liveStatus: live?.status ?? null,
                // An AttackTask's target (TypeScript-private, present at runtime).
                attackOn: live?.constructor.name === 'AttackTask' ? live.target?.obj?.id ?? null : null,
                // The task queued behind the live order, its crush mark, and whether a task is
                // the very move instance stage 8 tagged (`__e2eOriginal`) or a copy of it.
                next: next?.constructor.name ?? null,
                nextCrushOn: next?.autoCrushTarget?.id ?? null,
                nextOriginal: next ? !!next.__e2eOriginal : null,
                liveOriginal: live ? !!live.__e2eOriginal : null,
            });
        }
        return result;
    };
    game.events.subscribe(destroyType, (event) => {
        if (state.muted) return;
        const target = event.target;
        const killer = event.attackerInfo;
        state.destroys.push({
            tick: game.currentTick, name: target.name, id: target.id, overlay: !!target.isOverlay?.(),
            rx: target.tile?.rx ?? null, ry: target.tile?.ry ?? null,
            deathType: target.deathType, crush: killer?.crush === true,
            crusherId: killer?.obj?.id ?? null, crusher: killer?.obj ? pos(killer.obj.position.worldPosition) : null,
            at: pos(target.position?.worldPosition),
        });
    });
    // Every shot out of a weapon (Weapon.afterShot dispatches WeaponFireEvent), with the
    // firer's current target as AttackTrait holds it (TypeScript-private, present at runtime).
    game.events.subscribe(fireType, (event) => {
        if (state.muted) return;
        const firer = event.gameObject;
        state.fires.push({
            tick: game.currentTick, id: firer?.id ?? null, weapon: event.weapon?.rules?.name ?? null,
            target: firer?.attackTrait?.currentTarget?.obj?.id ?? null,
        });
    });
    // Every transient anim the renderer creates (a crushed vehicle's Explosion= entry), read after
    // the callback has set its position, which is leptons like worldPosition.
    const manager = debug.renderableManager;
    const createAnim = manager.createTransientAnim.bind(manager);
    manager.createTransientAnim = (name, callback) => {
        const renderable = createAnim(name, callback);
        if (!state.muted) state.anims.push({ tick: game.currentTick, name: String(name), at: pos(renderable?.getPosition?.()) });
        return renderable;
    };
    // TypeScript-private, present at runtime: the sound handler's world sound.
    const worldSound = debug.gameScreen?.playerUi?.soundHandler?.worldSound;
    if (typeof worldSound?.playEffect !== 'function') return { ticksPerSecond: game.speed.value * 15, sound: false };
    const play = worldSound.playEffect.bind(worldSound);
    worldSound.playEffect = (name, at, ...rest) => {
        if (!state.muted) {
            state.sounds.push({ tick: game.currentTick, name: String(name), at: pos(at?.position?.worldPosition ?? at) });
        }
        return play(name, at, ...rest);
    };
    return { ticksPerSecond: game.speed.value * 15, sound: true };
}, [EventType.ObjectDestroy, EventType.WeaponFire]);

/**
 * The bots issue no new action. A free AI infantryman was drafted into a mission of its house and left its lane
 * (5.5bz). The engine's own reflexes (retaliation, auto-crush, scatter) do not live in the bot and stay.
 */
const muteBots = (page) => page.evaluate(() => {
    const bots = [...window.__ra2debug.game.botManager.bots.values()];
    for (const bot of bots) {
        bot.onGameTick = () => {};
        bot.onGameEvent = () => {};
    }
    return bots.length;
});

const reset = (page, keys) => page.evaluate((list) => {
    const state = window.__crush;
    state.keys = list;
    state.inject = null;
    state.trace = {};
    state.destroys = [];
    state.sounds = [];
    state.anims = [];
    state.fires = [];
    return window.__ra2debug.game.currentTick;
}, keys);

const snapshot = (page) => page.evaluate(() => {
    const state = window.__crush;
    return {
        tick: window.__ra2debug.game.currentTick, trace: state.trace, destroys: state.destroys, sounds: state.sounds,
        anims: state.anims, fires: state.fires,
    };
});

/** Give cast member(s) back their legs; weapons stay off so nobody shoots instead of crushing. */
const legs = (page, keys) => page.evaluate((list) => {
    for (const key of list) window.__e2eCast[key].moveTrait?.setDisabled(false);
    return true;
}, keys);

/** An enemy infantryman that cannot shoot but can still walk and scatter. */
const disarm = (page, keys) => page.evaluate((list) => {
    for (const key of list) {
        const unit = window.__e2eCast[key];
        unit.unitOrderTrait.cancelAllTasks();
        unit.attackTrait?.setDisabled(true);
    }
    return true;
}, keys);

/**
 * Make an AI-owned cast member walk. ActionsApi.orderUnits acts for the local player and drops an
 * order on an enemy unit (measured 2026-11-25: the first 5.3g run left both "walkers" standing), so
 * the move task goes straight onto the unit's queue, the way MoveOrder builds it.
 */
const walk = (page, key, tile) => page.evaluate(async ([name, rx, ry]) => {
    const { MoveTask } = await import('/src/game/gameobject/task/move/MoveTask.ts');
    const game = window.__ra2debug.game;
    window.__e2eCast[name].unitOrderTrait.addTask(new MoveTask(game, game.map.tiles.getByMapCoords(rx, ry), false));
    return true;
}, [key, tile.rx, tile.ry]);

/** Stop the crush stage's actors and clear the area for the next stage. */
const cleanup = (page, area) => page.evaluate(([x0, y0, w, h]) => {
    const game = window.__ra2debug.game;
    const state = window.__crush;
    state.muted = true;
    state.keys = [];
    state.inject = null;
    for (let i = 0; i < w; i++) {
        for (let j = 0; j < h; j++) {
            const tile = game.map.tiles.getByMapCoords(x0 + i, y0 + j);
            for (const object of [...game.map.getObjectsOnTile(tile)]) {
                if (object.isDestroyed || !(object.isTechno?.() || object.isOverlay?.())) continue;
                game.destroyObject(object, undefined, true, true);
            }
        }
    }
    state.muted = false;
    return true;
}, [area.x0, area.y0, W, H]);

const frame = async (page, expect, log, area, extra = []) => {
    const extraTiles = [{ rx: area.x0, ry: area.y0 }, { rx: area.x0 + W - 1, ry: area.y0 + H - 1 }, ...extra];
    const revealed = await revealCast(page, null, { extraTiles });
    expect(revealed.clear, 'every actor and lane end is out of the shroud', revealed);
    const framed = await frameCast(page, null, { extraTiles });
    log(`  framed ${JSON.stringify({ zoom: framed.zoom, box: framed.box, margin: framed.margin })}`);
    expect(framed.visible, 'every actor and lane end is inside the viewport', framed);
    expect(framed.shrouded.length === 0, 'frameCast agrees nobody is in the black', framed);
};

/** Poll until `done(snapshot)` or `maxTicks` ticks after `since`; returns the last snapshot. */
async function waitUntil(page, since, maxTicks, done) {
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        const snap = await snapshot(page);
        if (done(snap) || snap.tick - since > maxTicks) return snap;
    }
}

const lastOf = (trace, key) => trace[key]?.[trace[key].length - 1];
/** First tick the member stood on (rx, ry), or null. */
const arrival = (trace, key, rx, ry) => trace[key]?.find((row) => row.rx === rx && row.ry === ry)?.tick ?? null;
/** Longest run of ticks on one tile before `until`, skipping the first `skip` ticks of the run. */
const longestStall = (rows, from, until) => {
    let best = 0;
    let runStart = null;
    let runTile = null;
    for (const row of rows) {
        if (row.tick < from || row.tick > until) continue;
        const tile = `${row.rx},${row.ry}`;
        if (tile !== runTile) { runTile = tile; runStart = row.tick; }
        best = Math.max(best, row.tick - runStart);
    }
    return best;
};

export async function run({ page, expect, section, log, table }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), SCENE_START_POS);
    const speed = await toSkirmish(page, { map: process.env.E2E_MAP ?? SCENE_MAP });
    log(`  skirmish running at speed 6 (x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    const area = await findArea(page);
    const { x0, y0 } = area;
    log(`  area: ${W}x${H} from ${x0},${y0}, ${area.score} tiles from the start`);
    const at = (dx, dy) => ({ rx: x0 + dx, ry: y0 + dy });
    const taps = await installTaps(page);
    expect(await muteBots(page) > 0, 'the bots are silent, so nobody leaves a lane for a mission', {});
    expect(taps.ticksPerSecond === TICKS_PER_SECOND, 'the game runs at speed 6 (60 ticks per second)', taps);
    expect(taps.sound, 'the world sound is reachable at __ra2debug.gameScreen.playerUi.soundHandler.worldSound', taps);
    const stages = [];
    const want = (key) => !ONLY || ONLY.includes(key);
    let marked = false;
    const begin = async (key, ac, text, cast, freeze, extra = []) => {
        section(`${ac} - ${text}`);
        const report = await spawnCast(page, cast, { anchor: { rx: x0, ry: y0 }, freeze });
        log(`  cast ${JSON.stringify(report)}`);
        await frame(page, expect, log, area, extra);
        if (!marked) {
            marked = true;
            await markAction(page, { caption: `crush-matrix ${ac}\n${text}` });
        } else {
            await caption(page, `crush-matrix ${ac}\n${text}`);
        }
    };
    const end = async (key) => {
        await page.waitForTimeout(1200);
        await cleanup(page, area);
        await page.waitForTimeout(400);
        stages.push(key);
    };

    // ------------------------------------------------------------ stage 1
    if (want('rhino')) {
        await begin('rhino', 'AC-1 / AC-8 / 5.3g AC-7 / 5.3g AC-12',
            'a Battle Fortress is ordered through an enemy Rhino: nose-up tilt on approach, crushed, '
            + 'one Explosion= anim, no stall',
            {
                bfrt: ['BFRT', ObjectType.Vehicle, 0, 7],
                rhino: ['HTNK', ObjectType.Vehicle, 5, 7, 'enemy'],
                control: ['BFRT', ObjectType.Vehicle, 0, 1],
            }, ['bfrt', 'rhino', 'control'], [at(11, 7), at(11, 1)]);
        await legs(page, ['bfrt', 'control']);
        const start = await reset(page, ['bfrt', 'control', 'rhino']);
        const ids = await page.evaluate(() => [window.__e2eCast.bfrt.id, window.__e2eCast.control.id, window.__e2eCast.rhino.id]);
        await orderUnitsAtTile(page, [ids[0]], OrderType.Move, at(11, 7));
        await orderUnitsAtTile(page, [ids[1]], OrderType.Move, at(11, 1));
        const snap = await waitUntil(page, start, 1200, (s) =>
            arrival(s.trace, 'bfrt', x0 + 11, y0 + 7) !== null && arrival(s.trace, 'control', x0 + 11, y0 + 1) !== null);
        const crushed = snap.destroys.find((d) => d.id === ids[2]);
        const tBfrt = arrival(snap.trace, 'bfrt', x0 + 11, y0 + 7);
        const tCtl = arrival(snap.trace, 'control', x0 + 11, y0 + 1);
        log(`  rhino destroyed: ${JSON.stringify(crushed)}`);
        log(`  BFRT arrival tick ${tBfrt - start} (${secs(tBfrt - start)}), control ${tCtl - start} (${secs(tCtl - start)})`);
        expect(!!crushed, 'AC-1: the Rhino is destroyed when the Battle Fortress is ordered through its tile', snap.destroys);
        expect(crushed.crush === true && crushed.deathType === DeathType.Crush && crushed.crusherId === ids[0],
            'AC-1: the Rhino died by crush (killer info crush, deathType Crush, killer is the BFRT)', crushed);
        // 5.3g AC-7: the renderer plays one Explosion= entry of [HTNK] where the Rhino died.
        const explosions = await page.evaluate(() => window.__ra2debug.game.rules.getObject('HTNK', 7).explosion);
        await page.waitForTimeout(600);
        const later = await snapshot(page);
        const shown = later.anims.filter((a) => explosions.includes(a.name) && a.tick >= crushed.tick - 5 && a.tick - crushed.tick <= 30);
        const shownOff = shown.map((a) => a.at && Math.hypot(a.at.x - crushed.at.x, a.at.z - crushed.at.z));
        log(`  [HTNK] Explosion= ${JSON.stringify(explosions)}; anims within 30 ticks of the destroy tick ${crushed.tick - start}: `
            + `${JSON.stringify(shown.map((a, i) => [a.name, a.tick - crushed.tick, Math.round(shownOff[i])]))}`);
        expect(explosions.length > 0, '5.3g AC-7: [HTNK] has an Explosion= list', explosions);
        expect(shown.length === 1 && shownOff[0] !== null && shownOff[0] <= 256,
            '5.3g AC-7: exactly one [HTNK] Explosion= anim within 30 ticks of the Rhino destroy, within 256 leptons of where it died',
            { shown, shownOff, crushedAt: crushed.at, all: later.anims.map((a) => [a.name, a.tick - start]) });
        // 5.3g AC-12: the BFRT's forwards tilt is -0.05 (rocking.facing 180) in the 60 ticks before the crush.
        const tilt = snap.trace.bfrt.filter((row) => row.rockFacing === 180 && row.tick <= crushed.tick && crushed.tick - row.tick <= 60);
        log(`  BFRT nose-up rows in the 60 ticks before the crush tick ${crushed.tick - start}: ${tilt.length}`
            + (tilt.length ? `, first ${tilt[0].tick - crushed.tick} ticks before` : ''));
        expect(tilt.length > 0, '5.3g AC-12: the BFRT rocking.facing is 180 within 60 ticks before the Rhino crush tick',
            { crushTick: crushed.tick, facings: snap.trace.bfrt.filter((r) => r.tick <= crushed.tick).slice(-8).map((r) => [r.tick - start, r.rockFacing]) });
        // SPEC-CRUSH-45: the crush flag stops the nose at 0.31415927 rad (18 degrees); without it -0.05 climbs to about 0.6.
        const peak = Math.max(...snap.trace.bfrt.filter((r) => r.rockFacing === 180).map((r) => r.rockAngle));
        log(`  BFRT peak nose-up angle ${peak.toFixed(4)} rad`);
        expect(peak > 0.3 && peak <= 0.31415928, 'SPEC-CRUSH-45: the nose of the BFRT stops at 0.31415927 rad over the Rhino', { peak });
        expect(!snap.trace.control.some((row) => row.rockFacing === 180),
            '5.3g AC-12 control: the BFRT on the clear lane never tilts nose up', snap.trace.control.filter((r) => r.rockFacing !== null).slice(0, 3));
        const stall = longestStall(snap.trace.bfrt, start, tBfrt);
        expect(tBfrt !== null, 'AC-8: the BFRT reaches the far tile of its order', lastOf(snap.trace, 'bfrt'));
        expect(tBfrt - tCtl <= 90,
            'AC-8: the BFRT through the Rhino arrives within 90 ticks (1.5 s) of the control BFRT on a clear lane',
            { throughTicks: tBfrt - start, controlTicks: tCtl - start });
        expect(stall <= 60, 'AC-8: the BFRT never sits on one tile for more than 60 ticks (1 s) on the way', { stallTicks: stall });
        await end('rhino');
    }

    // ------------------------------------------------------------ stage 2
    if (want('wall')) {
        const rows = [2, 3, 4, 5, 6];
        const wallTiles = rows.map((dy) => at(5, dy));
        const builtTiles = rows.map((dy) => at(8, dy));
        await begin('wall', 'AC-7 / AC-10',
            'the BFRT crosses Kremlin and enemy GAWALL columns and goes round its own GAWALL section, the Rhino goes round',
            {
                bfrt: ['BFRT', ObjectType.Vehicle, 0, 5],
                rhino: ['HTNK', ObjectType.Vehicle, 0, 3],
                walls: rows.map((dy) => ['GAWALL', ObjectType.Building, 8, dy, 'enemy']),
                ownWall: ['GAWALL', ObjectType.Building, 10, 5, 'local'],
            }, ['bfrt', 'rhino'], [at(11, 5), at(11, 3), ...wallTiles, ...builtTiles]);
        const builtIds = await page.evaluate(() => {
            const { bfrt, walls } = window.__e2eCast;
            return walls.filter(w => w.isSpawned && w.owner !== bfrt.owner).map(w => w.id);
        });
        expect(builtIds.length === 5, 'five GAWALL sections belong to the enemy of the Fortress', builtIds);
        const placed = await spawnOverlays(page, 'CAKRMW', wallTiles);
        expect(placed.every((count) => count === 1), 'five CAKRMW sections stand on the column', placed);
        await legs(page, ['bfrt', 'rhino']);
        const start = await reset(page, ['bfrt', 'rhino']);
        const ids = await page.evaluate(() => [window.__e2eCast.bfrt.id, window.__e2eCast.rhino.id]);
        await orderUnitsAtTile(page, [ids[0]], OrderType.Move, at(11, 5));
        await orderUnitsAtTile(page, [ids[1]], OrderType.Move, at(11, 3));
        const snap = await waitUntil(page, start, 1500, (s) =>
            arrival(s.trace, 'bfrt', x0 + 11, y0 + 5) !== null && lastOf(s.trace, 'rhino')?.rx > x0 + 8);
        const bfrtOver = arrival(snap.trace, 'bfrt', x0 + 5, y0 + 5);
        const left = [];
        for (const tile of wallTiles) left.push((await overlaysOnTile(page, tile)).length);
        const wallDown = snap.destroys.filter((d) => d.overlay);
        log(`  BFRT on the wall tile at tick ${bfrtOver === null ? null : bfrtOver - start}; `
            + `wall sections left per row ${JSON.stringify(left)}; crushed: ${JSON.stringify(wallDown.map((d) => [d.rx - x0, d.ry - y0, d.crush]))}`);
        const bfrtEnd = arrival(snap.trace, 'bfrt', x0 + 11, y0 + 5);
        const rhinoRows = snap.trace.rhino;
        const wallKeys = new Set([...wallTiles, ...builtTiles].map((t) => `${t.rx},${t.ry}`));
        const builtDown = snap.destroys.filter(d => builtIds.includes(d.id));
        const downAt = new Map([...wallDown, ...builtDown].map((d) => [`${d.rx},${d.ry}`, d.tick]));
        // A wall tile counts as intact until the tick its section went down.
        const rhinoOnWall = rhinoRows.filter((row) => wallKeys.has(`${row.rx},${row.ry}`)
            && row.tick < (downAt.get(`${row.rx},${row.ry}`) ?? Infinity));
        const rhinoLast = lastOf(snap.trace, 'rhino');
        log(`  Rhino ended at ${rhinoLast.rx - x0},${rhinoLast.ry - y0} after ${rhinoLast.tick - start} ticks (${secs(rhinoLast.tick - start)})`);
        expect(bfrtOver !== null, 'AC-7: the BFRT stands on a Kremlin wall tile on its way', lastOf(snap.trace, 'bfrt'));
        expect(left[3] === 0, 'AC-7: the wall section the BFRT crossed (row 5) is destroyed', { left });
        expect(wallDown.length === 1 && wallDown[0].crush === true && wallDown[0].deathType === DeathType.Crush,
            'AC-7: exactly one wall section went down, by crush', wallDown);
        expect(left[0] + left[1] + left[2] + left[4] === 4, 'AC-7: every other wall section is still standing', { left });
        const standing = await page.evaluate(() => window.__e2eCast.walls.map(w => w.isSpawned && !w.isDestroyed));
        expect(arrival(snap.trace, 'bfrt', x0 + 8, y0 + 5) !== null,
            'AC-7: the BFRT stands on the GAWALL tile on its way', lastOf(snap.trace, 'bfrt'));
        expect(!standing[3], 'AC-7: the crossed GAWALL section is gone', standing);
        expect(standing.filter(Boolean).length === 4, 'AC-7: every other GAWALL section stands', standing);
        expect(builtDown.length === 1 && builtDown[0].id === builtIds[3] &&
            builtDown[0].deathType === DeathType.Crush && builtDown[0].crusherId === null && !builtDown[0].crush,
            'AC-7: exactly one GAWALL section falls by crush without killer credit', builtDown);
        const wallTick = builtDown[0]?.tick ?? -1;
        const noseUp = snap.trace.bfrt.filter((row) => row.rockFacing === 180 && row.tick <= wallTick && wallTick - row.tick <= 60);
        expect(noseUp.length > 0, 'AC-4: the BFRT tilts nose up within 60 ticks before the GAWALL falls',
            { wallTick: wallTick - start, facings: snap.trace.bfrt.filter((r) => r.tick <= wallTick).slice(-8).map((r) => [r.tick - start, r.rockFacing]) });
        const ownStands = await page.evaluate(() => window.__e2eCast.ownWall.isSpawned && !window.__e2eCast.ownWall.isDestroyed);
        expect(ownStands && arrival(snap.trace, 'bfrt', x0 + 10, y0 + 5) === null,
            '5.9k AC-8: the BFRT goes round its own GAWALL section, which stands', { ownStands });
        expect(bfrtEnd !== null, 'AC-10: the BFRT reaches the far side of the column (the path is not blocked)', lastOf(snap.trace, 'bfrt'));
        expect(rhinoOnWall.length === 0, 'AC-7: the Rhino never enters a tile of an intact wall (the port\'s rule; retail\'s Destroyer zone differs)',
            { entered: rhinoOnWall.slice(0, 3) });
        expect(rhinoLast.rx > x0 + 8, 'AC-7: the Rhino does get round both columns (it is not stuck on the near side)', rhinoLast);
        await end('wall');
    }

    // ------------------------------------------------------------ stage 3
    if (want('scatter')) {
        // Six lanes two rows apart, one Battle Fortress each, all running at once.
        // The own E1's crusher is the enemy's (only an enemy can crush it); the
        // SEAL and elite-cell lanes use own crushers, whose warn reaches own
        // infantry too (ScatterContent runs no alliance test), so only one enemy
        // unit has to be driven past the bot.
        const lanes = { walkE: 0, walkC: 2, idle: 4, own: 6, seal: 8, elite: 10 };
        await begin('scatter', 'AC-17 / 5.3g AC-1 / 5.3g AC-2 / 5.3o AC-4 / 5.3o AC-5 / 5.3o AC-6',
            'scatter gate: a WALKING enemy E1 is crushed (5.3g AC-1), a walking CIV1 scatters (5.3g AC-2), '
            + 'standing enemy riflemen scatter (AC-17), a standing OWN E1 is crushed unwarned (5.3o AC-4), '
            + 'an own veteran SEAL scatters (5.3o AC-5), an own E1 beside an elite E1 scatters (5.3o AC-6)',
            {
                bfrtE: ['BFRT', ObjectType.Vehicle, 0, lanes.walkE],
                walkE: ['E1', ObjectType.Infantry, 11, lanes.walkE, 'enemy'],
                bfrtC: ['BFRT', ObjectType.Vehicle, 0, lanes.walkC],
                walkC: ['CIV1', ObjectType.Infantry, 5, lanes.walkC, 'enemy'],
                bfrtI: ['BFRT', ObjectType.Vehicle, 0, lanes.idle],
                idle1: ['E1', ObjectType.Infantry, 3, lanes.idle, 'enemy'],
                idle2: ['E1', ObjectType.Infantry, 5, lanes.idle, 'enemy'],
                idle3: ['E1', ObjectType.Infantry, 7, lanes.idle, 'enemy'],
                idle4: ['E1', ObjectType.Infantry, 9, lanes.idle, 'enemy'],
                bfrtO: ['BFRT', ObjectType.Vehicle, 0, lanes.own, 'enemy'],
                own: ['E1', ObjectType.Infantry, 6, lanes.own],
                bfrtS: ['BFRT', ObjectType.Vehicle, 0, lanes.seal],
                seal: ['GHOST', ObjectType.Infantry, 6, lanes.seal],
                bfrtL: ['BFRT', ObjectType.Vehicle, 0, lanes.elite],
                cellmate: ['E1', ObjectType.Infantry, 6, lanes.elite],
                elite: ['E1', ObjectType.Infantry, 6, lanes.elite],
            }, ['bfrtE', 'walkE', 'bfrtC', 'walkC', 'bfrtI', 'idle1', 'idle2', 'idle3', 'idle4', 'bfrtO', 'own',
                'bfrtS', 'seal', 'bfrtL', 'cellmate', 'elite'],
            [at(12, lanes.walkE), at(12, lanes.walkC), at(12, lanes.idle), at(12, lanes.own), at(12, lanes.seal),
                at(12, lanes.elite)]);
        const bfrts = ['bfrtE', 'bfrtC', 'bfrtI', 'bfrtO', 'bfrtS', 'bfrtL'];
        const infantry = ['walkE', 'walkC', 'idle1', 'idle2', 'idle3', 'idle4', 'own', 'seal', 'cellmate', 'elite'];
        const laneOf = {
            bfrtE: lanes.walkE, bfrtC: lanes.walkC, bfrtI: lanes.idle, bfrtO: lanes.own, bfrtS: lanes.seal, bfrtL: lanes.elite,
        };
        await legs(page, [...bfrts, ...infantry]);
        await disarm(page, infantry);
        // The inputs of CellClass::ScatterContent's filter (0x481670): a veteran
        // SEAL holds SCATTER (VeteranAbilities); one E1 of the elite lane is elite
        // and its cellmate a rookie on another infantry spot of the same cell; the
        // local house is IQ 0 and the enemy computer house IQ = [IQ] MaxIQLevels.
        const gate = await page.evaluate(() => {
            const cast = window.__e2eCast;
            const game = window.__ra2debug.game;
            cast.seal.veteranTrait.promote(1, game);
            cast.elite.veteranTrait.promote(2, game);
            cast.cellmate.position.subCell = 2;
            cast.elite.position.subCell = 4;
            return {
                sealLevel: cast.seal.veteranLevel, sealScatter: cast.seal.veteranTrait.hasVeteranAbility(3),
                eliteLevel: cast.elite.veteranLevel, cellmateLevel: cast.cellmate.veteranLevel,
                sameCell: cast.elite.tile === cast.cellmate.tile,
                ownIq: cast.own.owner.iq, enemyIq: cast.bfrtO.owner.iq, enemyIsAi: cast.bfrtO.owner.isAi,
                maxIq: game.rules.iq.maxIqLevels, iqScatter: game.rules.iq.scatter,
                playerScatter: game.rules.combatDamage.playerScatter,
            };
        });
        log(`  ScatterContent inputs: ${JSON.stringify(gate)}`);
        expect(gate.sealLevel === 1 && gate.sealScatter, '5.3o AC-5 input: the SEAL is veteran and holds SCATTER', gate);
        expect(gate.eliteLevel === 2 && gate.cellmateLevel === 0 && gate.sameCell,
            '5.3o AC-6 input: an elite E1 and a rookie E1 share one cell', gate);
        expect(gate.ownIq === 0 && gate.enemyIsAi && gate.enemyIq === gate.maxIq && gate.maxIq >= gate.iqScatter
            && !gate.playerScatter,
            '5.3o AC-4 input: local house IQ 0, enemy computer house IQ = MaxIQLevels >= [IQ] Scatter, PlayerScatter=no', gate);
        expect(gate.iqScatter === 2, '5.3o AC-1: the running game reads stock [IQ] Scatter=2 into rules.iq', gate);
        const rules = await page.evaluate(() => {
            const game = window.__ra2debug.game;
            return { e1: game.rules.getObject('E1', 3).fraidycat, civ1: game.rules.getObject('CIV1', 3).fraidycat };
        });
        log(`  Fraidycat: ${JSON.stringify(rules)}`);
        expect(rules.civ1 === true && !rules.e1, 'CIV1 is Fraidycat=yes and E1 is not (the gate input)', rules);
        const all = [...bfrts, ...infantry];
        const start = await reset(page, all);
        const ids = await page.evaluate((keys) => keys.map((key) => window.__e2eCast[key].id), all);
        const idOf = (key) => ids[all.indexOf(key)];
        // The E1 walks toward its crusher. The CIV1 walks away from it: the warn goes to the cell two ahead, so a
        // crusher that catches up warns every walker's cell once, while one met head-on can step past that cell.
        await walk(page, 'walkE', at(2, lanes.walkE));
        await walk(page, 'walkC', at(12, lanes.walkC));
        // The enemy BFRT takes its move task straight onto its queue, as the walkers do.
        await walk(page, 'bfrtO', at(12, lanes.own));
        for (const key of bfrts.filter((k) => k !== 'bfrtO')) {
            await orderUnitsAtTile(page, [idOf(key)], OrderType.Move, at(12, laneOf[key]));
        }
        const landed = (s) => bfrts.every((key) => arrival(s.trace, key, x0 + 12, y0 + laneOf[key]) !== null);
        const snap = await waitUntil(page, start, 1500, landed);
        await page.waitForTimeout(600);
        const after = await snapshot(page);
        const rows = infantry.map((key) => {
            const trace = after.trace[key];
            const scatterTick = trace.find((row) => row.scatter)?.tick ?? null;
            const crushedBy = after.destroys.find((d) => d.id === idOf(key));
            const path = [];
            for (const row of trace) {
                const tile = `${row.rx - x0},${row.ry - y0}`;
                if (path[path.length - 1] !== tile) path.push(tile);
            }
            return {
                key, scatterTick: scatterTick === null ? null : scatterTick - start, alive: lastOf(after.trace, key).alive, crushed: !!crushedBy,
                crushTick: crushedBy ? crushedBy.tick - start : null,
                crusherAt: crushedBy?.crusher ? `${(crushedBy.crusher.x / 256 | 0) - x0},${(crushedBy.crusher.z / 256 | 0) - y0}` : null,
                movingTicks: trace.filter((row) => row.moving).length,
                walkedTicks: trace.filter((row) => row.moving && !row.scatter && (scatterTick === null || row.tick < scatterTick)).length,
                tiles: path.length,
                path: path.slice(0, 8).join(' > '),
            };
        });
        table('  infantry on the lanes', rows, ['key', 'scatterTick', 'alive', 'crushed', 'crushTick', 'crusherAt', 'movingTicks', 'walkedTicks', 'tiles', 'path']);
        const row = (key) => rows.find((r) => r.key === key);
        log(`  all ${bfrts.length} BFRTs arrived: ${landed(snap)}, at tick ${snap.tick - start}`);

        // ceiling (review 2, 2026-11-25): AC-1 and AC-2 do not prove that a warn
        // reached the walker while it was moving (the warn runs once per
        // waypoint plan on the next tile only), and the four captions below
        // show for milliseconds each. The unit tests "AC-1".."AC-3" in
        // CrushMotion.test.ts decide the gate. Upgrade: wrap
        // MoveTask.prototype.scatterAhead in installTaps to log {tick, id,
        // moving} and assert a moving warn per walker; hold each caption ~1 s.
        await caption(page, 'crush-matrix 5.3g AC-1: a walking enemy E1 is not warned (0 ScatterTasks while it moves) and is crushed');
        const walkE = row('walkE');
        expect(walkE.walkedTicks > 0 && walkE.tiles >= 2, '5.3g AC-1: the walking E1 really walked a lane tile or more (the check is not vacuous)', walkE);
        expect(walkE.scatterTick === null, '5.3g AC-1: the walking enemy E1 had 0 ScatterTasks on its moving ticks (it never had one)', walkE);
        expect(walkE.crushed && !walkE.alive, '5.3g AC-1: the walking enemy E1 is crushed', walkE);

        await caption(page, 'crush-matrix 5.3g AC-2: a walking AI-owned CIV1 (Fraidycat) scatters before the crusher enters its tile');
        const walkC = row('walkC');
        expect(walkC.walkedTicks > 0, '5.3g AC-2: the walking CIV1 really walked before its scatter', walkC);
        expect(walkC.scatterTick !== null && (walkC.crushTick === null || walkC.crushTick > walkC.scatterTick),
            '5.3g AC-2: the walking CIV1 has a scatterTick before the BFRT enters its tile (it is not crushed first)', walkC);

        // 5.3o: this lane asserted 5.3g AC-6 (a standing own E1 scatters and
        // lives). ScatterContent's filter does not send a human house's rookie,
        // so the lane now shows the crush retail does.
        await caption(page, 'crush-matrix 5.3o AC-4: a standing OWN-house E1 in an enemy BFRT lane gets no ScatterTask and is crushed');
        const own = row('own');
        expect(own.scatterTick === null, '5.3o AC-4: the standing own-house E1 never had a ScatterTask', own);
        expect(own.crushed && !own.alive, '5.3o AC-4: the standing own-house E1 is crushed by the enemy BFRT', own);

        await caption(page, 'crush-matrix 5.3o AC-5: an own veteran Navy SEAL (SCATTER) scatters from the BFRT');
        const seal = row('seal');
        expect(seal.scatterTick !== null, '5.3o AC-5: the own veteran SEAL was given a ScatterTask', seal);
        expect(!seal.crushed, '5.3o AC-5: the own veteran SEAL is not crushed (an own BFRT cannot crush it)', seal);

        await caption(page, 'crush-matrix 5.3o AC-6: an own rookie E1 sharing its cell with an own elite E1 scatters');
        const cellmate = row('cellmate');
        expect(cellmate.scatterTick !== null, "5.3o AC-6: the rookie E1 in the elite E1's cell was given a ScatterTask", cellmate);
        expect(row('elite').scatterTick !== null, '5.3o AC-6: the elite E1 itself was given a ScatterTask', row('elite'));

        await caption(page, 'crush-matrix AC-17: standing enemy riflemen scatter whatever they do');
        const idleRows = rows.filter((r) => r.key.startsWith('idle'));
        for (const r of idleRows) {
            expect(r.scatterTick !== null, `AC-17: ${r.key} was given a ScatterTask`, r);
        }
        // The scatter picks a random free neighbour, which can be a later tile of the
        // crusher's own lane (found live 2026-11-22: 1-2 of 5 riflemen stepped one tile
        // ahead and were crushed there when the next warn left them under 16 ticks).
        // SPEC-CRUSH-15 orders the scatter, it does not promise survival, so the
        // assertion is: nobody dies on the tile the warn was issued for.
        const onOwnTile = idleRows.filter((r) => r.crushed && r.crusherAt === r.path.split(' > ')[0]);
        const stepAhead = idleRows.filter((r) => r.crushed && !onOwnTile.includes(r));
        log(`  crushed after scattering onto a later tile of the lane: ${stepAhead.length} of ${idleRows.length} (${stepAhead.map((r) => r.key).join(', ') || 'none'})`);
        expect(onOwnTile.length === 0, 'AC-17: nobody was crushed on the tile the crusher was entering when it warned', onOwnTile);
        for (const key of bfrts) {
            expect(lastOf(after.trace, key).rx === x0 + 12, `AC-17: ${key} still reaches its target`, lastOf(after.trace, key));
        }
        await end('scatter');
    }

    // ------------------------------------------------------------ stage 4
    if (want('sound')) {
        await begin('sound', 'AC-13',
            'crush sounds: a Guardian GI squishes (InfantrySquish, no GuardianGIDie), a sandbag crunches',
            {
                bfrt: ['BFRT', ObjectType.Vehicle, 0, 4],
                ggi: ['GGI', ObjectType.Infantry, 4, 4, 'enemy'],
            }, ['bfrt', 'ggi'], [at(12, 4), at(8, 4)]);
        const sandbag = at(8, 4);
        await spawnOverlays(page, 'GASAND', [sandbag]);
        const rules = await page.evaluate(() => {
            const game = window.__ra2debug.game;
            const ggi = game.rules.getObject('GGI', 3);
            const sand = game.rules.getObject('GASAND', 4);
            return { ggiCrush: ggi.crushSound, ggiDie: ggi.dieSound, sandCrush: sand.crushSound };
        });
        log(`  rules: ${JSON.stringify(rules)}`);
        expect(rules.ggiCrush === 'InfantrySquish' && rules.sandCrush === 'WallCrushSandbag' && rules.ggiDie === 'GuardianGIDie',
            'GGI CrushSound is InfantrySquish, its DieSound GuardianGIDie, GASAND CrushSound WallCrushSandbag', rules);
        await legs(page, ['bfrt']);
        const start = await reset(page, ['bfrt', 'ggi']);
        const ids = await page.evaluate(() => [window.__e2eCast.bfrt.id, window.__e2eCast.ggi.id]);
        await orderUnitsAtTile(page, [ids[0]], OrderType.Move, at(12, 4));
        const snap = await waitUntil(page, start, 1200, (s) => arrival(s.trace, 'bfrt', x0 + 12, y0 + 4) !== null);
        await page.waitForTimeout(300);
        const after = await snapshot(page);
        const ggiKill = after.destroys.find((d) => d.id === ids[1]);
        const sandKill = after.destroys.find((d) => d.overlay);
        log(`  sounds: ${JSON.stringify(after.sounds.filter((s) => /Squish|Die|WallCrush/.test(s.name)))}`);
        log(`  GGI kill: ${JSON.stringify(ggiKill)}; sandbag kill: ${JSON.stringify(sandKill)}`);
        expect(!!ggiKill && ggiKill.crush, 'AC-13: the Guardian GI was crushed (it cannot scatter: its legs are off)', after.destroys);
        const squish = after.sounds.filter((s) => s.name === 'InfantrySquish');
        expect(squish.length === 1, 'AC-13: exactly one InfantrySquish plays', { squish });
        expect(squish[0].tick === ggiKill.tick && squish[0].at.x === ggiKill.crusher.x && squish[0].at.z === ggiKill.crusher.z,
            'AC-13: the InfantrySquish plays at the crusher\'s position, on the tick of the kill', { sound: squish[0], kill: ggiKill });
        expect(!after.sounds.some((s) => s.name === 'GuardianGIDie'), 'AC-13: no GuardianGIDie plays', after.sounds);
        expect(!!sandKill && sandKill.crush && sandKill.deathType === DeathType.Crush, 'AC-7: the sandbag section was crushed', after.destroys);
        const crunch = after.sounds.filter((s) => s.name === 'WallCrushSandbag');
        expect(crunch.length === 1 && crunch[0].at.x === sandKill.crusher.x && crunch[0].at.z === sandKill.crusher.z,
            'AC-13: exactly one WallCrushSandbag plays, at the crusher', { crunch });
        log(`  BFRT arrival tick ${(arrival(snap.trace, 'bfrt', x0 + 12, y0 + 4) ?? 0) - start}`);
        await end('sound');
    }

    // ------------------------------------------------------------ stage 5
    if (want('truck')) {
        await begin('truck', 'AC-11 / 5.3g AC-8',
            'a Battle Fortress crushes an enemy Demolition Truck: no Demobomb, and the LAST Explosion= entry plays',
            {
                bfrt: ['BFRT', ObjectType.Vehicle, 0, 4],
                truck: ['DTRUCK', ObjectType.Vehicle, 5, 4, 'enemy'],
                bystander: ['MTNK', ObjectType.Vehicle, 6, 5],
            }, ['bfrt', 'truck', 'bystander'], [at(11, 4)]);
        await legs(page, ['bfrt']);
        const start = await reset(page, ['bfrt', 'truck', 'bystander']);
        const ids = await page.evaluate(() => [window.__e2eCast.bfrt.id, window.__e2eCast.truck.id]);
        const hp0 = await page.evaluate(() => [window.__e2eCast.bfrt.healthTrait.getHitPoints(), window.__e2eCast.bystander.healthTrait.getHitPoints()]);
        await orderUnitsAtTile(page, [ids[0]], OrderType.Move, at(11, 4));
        const snap = await waitUntil(page, start, 1200, (s) => arrival(s.trace, 'bfrt', x0 + 11, y0 + 4) !== null);
        await page.waitForTimeout(1500);
        const after = await snapshot(page);
        const kill = after.destroys.find((d) => d.id === ids[1]);
        const hp1 = await page.evaluate(() => [window.__e2eCast.bfrt.healthTrait.getHitPoints(), window.__e2eCast.bystander.healthTrait.getHitPoints()]);
        log(`  truck kill ${JSON.stringify(kill)}; BFRT hp ${hp0[0]} -> ${hp1[0]}, bystander hp ${hp0[1]} -> ${hp1[1]}`
            + ` after ${after.tick - start} ticks (${secs(after.tick - start)})`);
        expect(!!kill && kill.crush && kill.deathType === DeathType.Crush, 'AC-11: the Demolition Truck is crushed', after.destroys);
        expect(hp1[0] === hp0[0], 'AC-11: the Battle Fortress took no Demobomb damage', { hp0, hp1 });
        expect(hp1[1] === hp0[1], 'AC-11: a Grizzly one tile from the truck took no Demobomb damage', { hp0, hp1 });
        // 5.3g AC-8: DTRUCK explodes (Explodes=yes), so its crush takes the last Explosion= entry.
        const dtruck = await page.evaluate(() => window.__ra2debug.game.rules.getObject('DTRUCK', 7).explosion);
        const lastEntry = dtruck[dtruck.length - 1];
        // Only anims within two cells of the truck: the tap is map-wide, and an ore miner elsewhere plays OREGATH.
        const truckAnims = after.anims.filter((a) => kill && a.tick >= kill.tick - 5 && a.tick - kill.tick <= 30
            && Math.hypot(a.at.x - kill.at.x, a.at.z - kill.at.z) <= 512);
        log(`  [DTRUCK] Explosion= ${JSON.stringify(dtruck)}; anims within 30 ticks of the kill: ${JSON.stringify(truckAnims.map((a) => [a.name, a.tick - kill.tick]))}`);
        expect(lastEntry === 'S_TUMU60', '5.3g AC-8: the last [DTRUCK] Explosion= entry is S_TUMU60', dtruck);
        expect(truckAnims.some((a) => a.name === lastEntry), '5.3g AC-8: the DTRUCK crush shows S_TUMU60', { truckAnims, all: after.anims });
        expect(truckAnims.every((a) => dtruck.includes(a.name)), '5.3g AC-8: only entries of the Explosion= list play', { truckAnims });
        await end('truck');
    }
    // ------------------------------------------------------------ stage 6
    if (want('transport')) {
        await begin('transport', '5.3g AC-9 / 5.3g AC-11',
            'a Battle Fortress crushes an enemy IFV with a rifleman inside: the passenger dies with it, silently',
            {
                bfrt: ['BFRT', ObjectType.Vehicle, 0, 4],
                fv: ['FV', ObjectType.Vehicle, 5, 4, 'enemy'],
                pax: ['E1', ObjectType.Infantry, 5, 4, 'enemy'],
            }, ['bfrt', 'fv', 'pax'], [at(11, 4)]);
        // Board the rifleman with the engine's own limbo call, the way EnterTransportTask does.
        const loaded = await page.evaluate(() => {
            const game = window.__ra2debug.game;
            const { fv, pax } = window.__e2eCast;
            game.limboObject(pax, { selected: false, inTransport: true });
            fv.transportTrait.units.push(pax);
            return { passengers: fv.transportTrait.units.length, paxSpawned: !!pax.isSpawned, die: pax.rules.dieSound };
        });
        log(`  loaded ${JSON.stringify(loaded)}`);
        expect(loaded.passengers === 1 && !loaded.paxSpawned, 'the E1 sits inside the IFV and is off the map', loaded);
        await legs(page, ['bfrt']);
        const start = await reset(page, ['bfrt', 'fv', 'pax']);
        const ids = await page.evaluate(() => [window.__e2eCast.bfrt.id, window.__e2eCast.fv.id, window.__e2eCast.pax.id]);
        await orderUnitsAtTile(page, [ids[0]], OrderType.Move, at(11, 4));
        const snap = await waitUntil(page, start, 1200, (s) => arrival(s.trace, 'bfrt', x0 + 11, y0 + 4) !== null);
        await page.waitForTimeout(800);
        const after = await snapshot(page);
        const fvKill = after.destroys.find((d) => d.id === ids[1]);
        const paxKill = after.destroys.find((d) => d.id === ids[2]);
        const dieNames = [].concat(loaded.die ?? []).map(String);
        const dieHits = after.sounds.filter((s) => dieNames.includes(s.name));
        const everOnMap = after.trace.pax.filter((row) => row.spawned);
        log(`  FV kill ${JSON.stringify(fvKill)}; passenger kill ${JSON.stringify(paxKill)}`);
        log(`  E1 DieSound ${JSON.stringify(dieNames)}; sounds near the kill: ${JSON.stringify(after.sounds.filter((s) => fvKill && Math.abs(s.tick - fvKill.tick) <= 30))}`);
        expect(!!fvKill && fvKill.crush, 'the IFV is crushed', after.destroys);
        expect(!!paxKill, '5.3g AC-9: the E1 inside the IFV is destroyed with it', after.destroys);
        expect(everOnMap.length === 0, '5.3g AC-9: the E1 never appears on the map (no unload)', everOnMap.slice(0, 3));
        expect(Math.abs(paxKill.tick - fvKill.tick) <= 1,
            '5.3g AC-9: the E1 is destroyed within 1 tick of the IFV', { fv: fvKill.tick - start, pax: paxKill.tick - start });
        expect(dieNames.length > 0, '[E1] has a DieSound (the check below is not vacuous)', loaded);
        expect(dieHits.length === 0, '5.3g AC-11: 0 E1 DieSound entries in the sound tap', dieHits);
        await end('transport');
    }

    // ------------------------------------------------------------ stage 7
    // yr-auto-crush (5.4f). Retail UnitClass::ReceiveDamage 0x737C90 at 0x738583: a damaged
    // computer vehicle whose attacker passes ShouldCrashIt 0x7438F0 (3D distance <=
    // [CombatDamage] Crush = 460 leptons) gets SetDestination(attacker) + QueueMission(Move).
    // It still shoots on the way (the attacker is its target), so the GI may die by fire
    // before the crush: the stage asserts the drive, not the kill. Two lanes eight rows
    // apart, so neither Rhino has the other lane's GI in weapon range (5.75 cells).
    if (want('autocrush')) {
        const lane = { a: 1, b: 9 };
        await begin('autocrush', '5.4f AC-14 / 5.4f AC-14b / 5.4zf AC-17',
            'AI Rhino shot by a GI 1 cell away drives at it to crush (5.4f AC-14); '
            + 'AI Rhino shot by a GI 3 cells away stays and fires back (5.4f AC-14b); the 5.4f stage still passes after the per-hit change (5.4zf AC-17)',
            {
                htnkA: ['HTNK', ObjectType.Vehicle, 3, lane.a, 'enemy'],
                giA: ['E1', ObjectType.Infantry, 4, lane.a],
                htnkB: ['HTNK', ObjectType.Vehicle, 3, lane.b, 'enemy'],
                giB: ['E1', ObjectType.Infantry, 6, lane.b],
            }, ['htnkA', 'giA', 'htnkB', 'giB']);
        // The lobby's bot is Easy (AiDifficulty 2), and ShouldCrashIt refuses an Easy house
        // (measured 2026-11-25, run 1: Rhino A stood and fired). The stage lifts the house to
        // Normal for its own few seconds and restores it before cleanup. Player.aiDifficulty is
        // read at run time only by crush.ts and ReturnOreTask's ore income; the bot itself was
        // built from it at the start (BotFactory), so the AI's play does not change.
        const difficulty = await page.evaluate(() => {
            const owner = window.__e2eCast.htnkA.owner;
            const was = owner.aiDifficulty;
            owner.aiDifficulty = 4 /* AiDifficulty.Normal */;
            return { was, now: owner.aiDifficulty };
        });
        log(`  computer house difficulty for the stage: ${difficulty.was} -> ${difficulty.now}`);
        const inputs = await page.evaluate(() => {
            const { htnkA, htnkB, giA, giB, game } = window.__e2eCast;
            const flat = (u, v) => {
                const p = u.position.worldPosition;
                const q = v.position.worldPosition;
                return Math.trunc(Math.hypot(p.x - q.x, (p.z ?? p.y) - (q.z ?? q.y)));
            };
            return {
                aiA: htnkA.owner.isAi, aiB: htnkB.owner.isAi, difficulty: htnkA.owner.aiDifficulty,
                iq: htnkA.owner.iq, iqAutoCrush: game.rules.iq.autoCrush, crush: game.rules.combatDamage.crush,
                giHuman: !giA.owner.isAi && giA.owner === giB.owner, crusher: !!htnkA.crusher,
                distA: flat(htnkA, giA), distB: flat(htnkB, giB),
                giRange: giA.primaryWeapon?.range ?? null, htnkRange: htnkA.primaryWeapon?.range ?? null,
            };
        });
        log(`  auto-crush inputs: ${JSON.stringify(inputs)}`);
        expect(inputs.aiA && inputs.aiB && inputs.difficulty !== 2 /* AiDifficulty.Easy */
            && inputs.iq >= inputs.iqAutoCrush && inputs.giHuman && inputs.crusher,
            '5.4zf AC-17 / 5.4f AC-14 input: both Rhinos are Crusher=yes, owned by a computer house that is not Easy, '
            + 'with IQ >= [IQ] AutoCrush; both GIs are the human player\'s', inputs);
        expect(inputs.crush === 460 && inputs.distA <= inputs.crush && inputs.distB > inputs.crush,
            '5.4zf AC-17 / 5.4f AC-14 input: Crush is 460 leptons; GI A is inside it, GI B (3 cells) is beyond it', inputs);
        const keys = ['htnkA', 'giA', 'htnkB', 'giB'];
        const start = await reset(page, keys);
        const ids = await page.evaluate((list) => Object.fromEntries(list.map((key) => [key, window.__e2eCast[key].id])), keys);
        // All four get their legs and guns back in one call; the Rhinos guard where they stand.
        await page.evaluate((list) => {
            for (const key of list) {
                window.__e2eCast[key].moveTrait?.setDisabled(false);
                window.__e2eCast[key].attackTrait?.setDisabled(false);
            }
            return true;
        }, keys);
        await orderUnits(page, [ids.giA], OrderType.Attack, ids.htnkA);
        await orderUnits(page, [ids.giB], OrderType.Attack, ids.htnkB);
        await selectUnits(page, [ids.htnkA, ids.htnkB]);
        const firstHit = (trace, key) => {
            const rows = trace[key] ?? [];
            return rows.find((row) => row.hp !== null && row.hp < rows[0].hp)?.tick ?? null;
        };
        const snap = await waitUntil(page, start, 900, (s) => {
            const a = firstHit(s.trace, 'htnkA');
            const b = firstHit(s.trace, 'htnkB');
            return a !== null && b !== null && s.tick - Math.max(a, b) >= 240;
        });
        const hitA = firstHit(snap.trace, 'htnkA');
        const hitB = firstHit(snap.trace, 'htnkB');
        const rel = (tick) => (tick === null || tick === undefined ? null : tick - start);
        log(`  first hit on Rhino A tick ${rel(hitA)}, on Rhino B tick ${rel(hitB)}, window end tick ${rel(snap.tick)}`);

        await caption(page, 'crush-matrix 5.4zf AC-17 / 5.4f AC-14: the AI Rhino hit by a GI 1 cell away takes the auto-crush move and drives at the GI');
        const rowsA = snap.trace.htnkA ?? [];
        const homeA = rowsA[0];
        const giHome = snap.trace.giA?.[0];
        const crushRow = hitA === null ? null
            : rowsA.find((row) => row.tick >= hitA && row.live === 'MoveTargetTask' && row.crushOn === ids.giA);
        const moveRow = hitA === null ? null : rowsA.find((row) => row.tick >= hitA && row.moving);
        const cheb = (row, tile) => Math.max(Math.abs(row.rx - tile.rx), Math.abs(row.ry - tile.ry));
        const nearerRow = hitA === null ? null
            : rowsA.find((row) => row.tick >= hitA && cheb(row, giHome) < cheb(homeA, giHome));
        const giADeath = snap.destroys.find((d) => d.id === ids.giA);
        const tCrush = crushRow ? crushRow.tick - hitA : null;
        const tMove = moveRow ? moveRow.tick - hitA : null;
        const tNearer = nearerRow ? nearerRow.tick - hitA : null;
        const firesA = snap.fires.filter((f) => f.id === ids.htnkA);
        log(`  Rhino A: auto-crush move first ${tCrush} ticks (${tCrush === null ? '-' : secs(tCrush)}) after the hit, `
            + `moving ${tMove} ticks (${tMove === null ? '-' : secs(tMove)}), on a cell nearer the GI `
            + `${tNearer} ticks (${tNearer === null ? '-' : secs(tNearer)}): ${homeA ? `${homeA.rx - x0},${homeA.ry - y0}` : '-'} -> `
            + `${nearerRow ? `${nearerRow.rx - x0},${nearerRow.ry - y0}` : '-'}, GI at ${giHome ? `${giHome.rx - x0},${giHome.ry - y0}` : '-'}`);
        log(`  Rhino A shots ${JSON.stringify(firesA.map((f) => [rel(f.tick), f.target === ids.giA ? 'giA' : f.target]))}; `
            + `GI A ${giADeath ? `destroyed tick ${rel(giADeath.tick)} (crush ${giADeath.crush})` : `alive, hp ${lastOf(snap.trace, 'giA')?.hp}`}`);
        log(`  Rhino A live order per tick from the hit: ${JSON.stringify(rowsA.filter((r) => hitA !== null && r.tick >= hitA - 2 && r.tick <= hitA + 32)
            .map((r) => [r.tick - hitA, r.live, r.crushOn === ids.giA ? 'giA' : r.crushOn]).filter((r, i, a) => i === 0 || r[1] !== a[i - 1][1] || r[2] !== a[i - 1][2]))}`);
        expect(hitA !== null, '5.4zf AC-17 / 5.4f AC-14: GI A hit Rhino A (its hit points dropped)', { first: rowsA[0], last: lastOf(snap.trace, 'htnkA') });
        expect(tCrush !== null && tCrush <= 30,
            '5.4zf AC-17 / 5.4f AC-14: within 30 ticks (0.5 s) of the first hit, Rhino A\'s live order is the auto-crush MoveTargetTask on GI A',
            { tCrush, rows: rowsA.filter((r) => hitA !== null && r.tick >= hitA && r.tick <= hitA + 40).map((r) => [r.tick - hitA, r.live, r.crushOn]) });
        expect(tMove !== null && tMove <= 30, '5.4zf AC-17 / 5.4f AC-14: Rhino A is moving within 30 ticks (0.5 s) of the first hit', { tMove });
        // ceiling: the cell change needs the turn and the first 128 leptons of the drive, so it
        // gets 180 ticks (3 s) rather than the 30 of the order; the measured value is logged.
        expect(tNearer !== null && tNearer <= 180,
            '5.4zf AC-17 / 5.4f AC-14: Rhino A stands on a cell nearer GI A\'s cell within 180 ticks (3 s) of the first hit',
            { tNearer, home: homeA, gi: giHome, path: [...new Set(rowsA.map((r) => `${r.rx - x0},${r.ry - y0}`))] });

        await caption(page, 'crush-matrix 5.4zf AC-17 / 5.4f AC-14b: the AI Rhino hit by a GI 3 cells away (beyond Crush) stays in its cell and fires back');
        const rowsB = snap.trace.htnkB ?? [];
        const homeB = rowsB[0];
        const leftB = rowsB.filter((row) => row.rx !== homeB.rx || row.ry !== homeB.ry);
        const crushB = rowsB.filter((row) => row.crushOn !== null);
        const firesB = snap.fires.filter((f) => f.id === ids.htnkB);
        const answers = hitB === null ? [] : firesB.filter((f) => f.tick >= hitB);
        const giBRows = snap.trace.giB ?? [];
        const giBHurt = giBRows.some((row) => row.hp !== null && row.hp < giBRows[0].hp) || snap.destroys.some((d) => d.id === ids.giB);
        log(`  Rhino B: cells left ${leftB.length}, auto-crush rows ${crushB.length}, shots ${JSON.stringify(firesB.map((f) => [rel(f.tick),
            f.target === ids.giB ? 'giB' : f.target]))} (first answer ${answers.length ? `${answers[0].tick - hitB} ticks, ${secs(answers[0].tick - hitB)} after the hit` : 'none'}); `
            + `GI B hp ${giBRows[0]?.hp} -> ${lastOf(snap.trace, 'giB')?.hp}, alive ${lastOf(snap.trace, 'giB')?.alive}; `
            + `window ${hitB === null ? '-' : `${snap.tick - hitB} ticks (${secs(snap.tick - hitB)})`} after the hit`);
        expect(hitB !== null, '5.4zf AC-17 / 5.4f AC-14b: GI B hit Rhino B (its hit points dropped)', { first: rowsB[0], last: lastOf(snap.trace, 'htnkB') });
        expect(hitB !== null && snap.tick - hitB >= 240, '5.4zf AC-17 / 5.4f AC-14b: the control lane was watched for 240 ticks (4 s) after its first hit',
            { hitB: rel(hitB), end: rel(snap.tick) });
        expect(leftB.length === 0, '5.4zf AC-17 / 5.4f AC-14b: Rhino B never left its cell', { home: homeB, left: leftB.slice(0, 3) });
        expect(crushB.length === 0, '5.4zf AC-17 / 5.4f AC-14b: Rhino B never had an auto-crush move', crushB.slice(0, 3));
        expect(answers.length > 0 && answers.some((f) => f.target === ids.giB), '5.4zf AC-17 / 5.4f AC-14b: Rhino B fired at GI B after the first hit', { answers, firesB });
        expect(giBHurt, '5.4zf AC-17 / 5.4f AC-14b: GI B lost hit points to the answer', { first: giBRows[0], last: lastOf(snap.trace, 'giB') });
        await page.evaluate((was) => { window.__e2eCast.htnkA.owner.aiDifficulty = was; return true; }, difficulty.was);
        await end('autocrush');
    }

    // ------------------------------------------------------------ stage 8
    // yr-auto-crush-per-hit (5.4zf). Retail decides the auto-crush on every hit
    // (UnitClass::ReceiveDamage 0x737C90): TechnoClass::ReceiveDamage 0x701900 first calls
    // Override_Mission(Attack, attacker) when ValidateAttackTarget 0x7087C0 passes, then
    // ShouldCrashIt 0x7438F0 measures the attacker anew. A Grizzly 4 cells away fails it
    // (Crushable=no, and beyond Crush), so the Attack stands and the crush move is the saved
    // mission. The Grizzly's hit is injected through HealthTrait.inflictDamage on the first
    // tick the crush move runs (task F5), so the timing does not depend on its reload. The GI
    // stops firing on that tick: a further GI hit inside Crush would queue a fresh crush move
    // on it (retail does the same) and hide the resumed move that AC-16 asks about.
    if (want('autocrush-perhit')) {
        const row = 5;
        await begin('autocrush-perhit', '5.4zf AC-14 / 5.4zf AC-15 / 5.4zf AC-16',
            'AI Rhino on its crush move on a GI is hit by a Grizzly beyond Crush: it attacks the Grizzly '
            + 'with the crush move saved second, then drives at the GI again',
            {
                htnkC: ['HTNK', ObjectType.Vehicle, 3, row, 'enemy'],
                giC: ['E1', ObjectType.Infantry, 4, row],
                // 4 cells south, off the GI's line: on the GI's row the Rhino's shells at the
                // Grizzly burst on the GI (measured 2026-11-25, run 1: six 120mm shells killed
                // the GI at 78,175 before one reached the Grizzly, and the resumed crush move
                // then ended at once on its dead target - task F6, as designed).
                mtnkC: ['MTNK', ObjectType.Vehicle, 3, row + 4],
            }, ['htnkC', 'giC', 'mtnkC']);
        // As in stage 7: the lobby's bot is Easy, which ShouldCrashIt refuses.
        const difficulty = await page.evaluate(() => {
            const owner = window.__e2eCast.htnkC.owner;
            const was = owner.aiDifficulty;
            owner.aiDifficulty = 4 /* AiDifficulty.Normal */;
            return { was, now: owner.aiDifficulty };
        });
        log(`  computer house difficulty for the stage: ${difficulty.was} -> ${difficulty.now}`);
        // At 10 hit points one Rhino shot kills the Grizzly, so the attack ends inside the window.
        const inputs = await page.evaluate(() => {
            const { htnkC, giC, mtnkC, game } = window.__e2eCast;
            mtnkC.healthTrait.setHitPoints(10);
            const flat = (u, v) => {
                const p = u.position.worldPosition;
                const q = v.position.worldPosition;
                return Math.trunc(Math.hypot(p.x - q.x, (p.z ?? p.y) - (q.z ?? q.y)));
            };
            return {
                ai: htnkC.owner.isAi, difficulty: htnkC.owner.aiDifficulty, iq: htnkC.owner.iq,
                iqAutoCrush: game.rules.iq.autoCrush, crush: game.rules.combatDamage.crush,
                human: !giC.owner.isAi && giC.owner === mtnkC.owner, crusher: !!htnkC.crusher,
                distGi: flat(htnkC, giC), distMtnk: flat(htnkC, mtnkC), mtnkHp: mtnkC.healthTrait.getHitPoints(),
                mtnkCrushable: !!mtnkC.rules.crushable, htnkRange: htnkC.primaryWeapon?.range ?? null,
            };
        });
        log(`  per-hit inputs: ${JSON.stringify(inputs)}`);
        expect(inputs.ai && inputs.difficulty !== 2 /* AiDifficulty.Easy */ && inputs.iq >= inputs.iqAutoCrush
            && inputs.human && inputs.crusher,
            '5.4zf AC-14 input: the Rhino is Crusher=yes, owned by a computer house that is not Easy, with IQ >= '
            + '[IQ] AutoCrush; the GI and the Grizzly are the human player\'s', inputs);
        expect(inputs.crush === 460 && inputs.distGi <= inputs.crush && inputs.distMtnk > inputs.crush && !inputs.mtnkCrushable,
            '5.4zf AC-14 input: the GI is inside Crush (460 leptons); the Grizzly is beyond it and Crushable=no', inputs);
        expect(inputs.htnkRange !== null && inputs.distMtnk <= inputs.htnkRange * 256,
            '5.4zf AC-14 input: the Grizzly stands inside the Rhino\'s weapon range, so the attack needs no approach', inputs);
        const keys = ['htnkC', 'giC', 'mtnkC'];
        const start = await reset(page, keys);
        const ids = await page.evaluate((list) => Object.fromEntries(list.map((key) => [key, window.__e2eCast[key].id])), keys);
        // The hook: on the first tick the Rhino's live order is its crush move on the GI and that
        // move runs, record both threat scores, silence the GI and land the Grizzly's hit.
        await page.evaluate(() => {
            const state = window.__crush;
            const { htnkC, giC, mtnkC } = window.__e2eCast;
            state.injected = null;
            state.inject = (game) => {
                const move = htnkC.unitOrderTrait.getTasks().find((task) => task.status !== 3 /* TaskStatus.Cancelling */);
                if (!move || move.autoCrushTarget !== giC || move.status !== 1 /* TaskStatus.Running */) return false;
                move.__e2eOriginal = true;
                const trait = htnkC.attackTrait;
                // TypeScript-private, present at runtime: CanRetaliate's score (AttackTrait.threatCoefficients).
                const threatMtnk = trait.threatCoefficients(htnkC, mtnkC, game);
                const threatGi = trait.threatCoefficients(htnkC, giC, game);
                const held = trait.currentTarget?.obj?.id ?? null;
                const opportunity = trait.opportunityFireTask?.constructor.name ?? null;
                giC.unitOrderTrait.cancelAllTasks();
                giC.attackTrait.setDisabled(true);
                const hp = htnkC.healthTrait.getHitPoints();
                htnkC.healthTrait.inflictDamage(30, { obj: mtnkC, player: mtnkC.owner, weapon: mtnkC.primaryWeapon }, game);
                state.injected = {
                    tick: game.currentTick, threatMtnk, threatGi, held, opportunity,
                    hp: [hp, htnkC.healthTrait.getHitPoints()],
                    pendingOn: trait.crushOverrideTarget?.id ?? null,
                };
                return true;
            };
            return true;
        });
        await page.evaluate((list) => {
            for (const key of list) {
                window.__e2eCast[key].moveTrait?.setDisabled(false);
                window.__e2eCast[key].attackTrait?.setDisabled(false);
            }
            return true;
        }, ['htnkC', 'giC']);
        await orderUnits(page, [ids.giC], OrderType.Attack, ids.htnkC);
        await selectUnits(page, [ids.htnkC]);
        const deathOf = (s) => s.destroys.find((d) => d.id === ids.mtnkC) ?? null;
        const snap = await waitUntil(page, start, 1200, (s) => {
            const death = deathOf(s);
            return !!death && s.tick - death.tick >= 60;
        });
        const injected = await page.evaluate(() => window.__crush.injected);
        const rel = (tick) => (tick === null || tick === undefined ? null : tick - start);
        const rowsC = snap.trace.htnkC ?? [];
        log(`  injected hit: ${JSON.stringify(injected ? { ...injected, tick: rel(injected.tick) } : null)}`);
        log(`  Rhino C order per tick from the injected hit [dt, live, status, on, original, next, next on, next original]: ${JSON.stringify(rowsC
            .filter((r) => injected && r.tick >= injected.tick - 2)
            .map((r) => [r.tick - injected.tick, r.live, r.liveStatus, r.crushOn ?? r.attackOn, r.liveOriginal, r.next, r.nextCrushOn, r.nextOriginal])
            .filter((r, i, a) => i === 0 || JSON.stringify(r.slice(1)) !== JSON.stringify(a[i - 1].slice(1))))}`);
        expect(!!injected, '5.4zf AC-14 input: the crush move on the GI ran and the Grizzly\'s hit was injected',
            { rows: rowsC.slice(0, 60).map((r) => [rel(r.tick), r.live, r.liveStatus, r.crushOn]) });
        expect(!!injected && injected.threatMtnk >= injected.threatGi,
            '5.4zf AC-14 input: threat(Grizzly) >= threat(GI) under ThreatCoefficients, so CanRetaliate drops the GI for it',
            injected);
        expect(!!injected && injected.hp[1] < injected.hp[0], '5.4zf AC-14 input: the injected hit took hit points off the Rhino', injected);

        await caption(page, 'crush-matrix 5.4zf AC-14: the AI Rhino hit by a Grizzly beyond Crush stops its crush move and attacks the Grizzly');
        const t0 = injected?.tick ?? Number.POSITIVE_INFINITY;
        const attackRow = rowsC.find((r) => r.tick >= t0 && r.live === 'AttackTask' && r.attackOn === ids.mtnkC);
        const tAttack = attackRow ? attackRow.tick - t0 : null;
        log(`  Rhino C: AttackTask on the Grizzly live ${tAttack} ticks (${tAttack === null ? '-' : secs(tAttack)}) after the injected hit`);
        expect(tAttack !== null && tAttack <= 30,
            '5.4zf AC-14: within 30 ticks (0.5 s) of the Grizzly\'s hit, the Rhino\'s live order is an AttackTask on the Grizzly',
            { tAttack, rows: rowsC.filter((r) => r.tick >= t0 && r.tick <= t0 + 40).map((r) => [r.tick - t0, r.live, r.attackOn]) });

        await caption(page, 'crush-matrix 5.4zf AC-15: the crush move on the GI waits second in the queue, a copy with the crush mark');
        log(`  second task at the override: ${attackRow?.next} on ${attackRow?.nextCrushOn === ids.giC ? 'giC' : attackRow?.nextCrushOn}, `
            + `the original instance: ${attackRow?.nextOriginal}`);
        expect(!!attackRow && attackRow.next === 'MoveTargetTask' && attackRow.nextCrushOn === ids.giC,
            '5.4zf AC-15: while the AttackTask on the Grizzly is live, the next task is the MoveTargetTask marked with the GI',
            attackRow);
        expect(!!attackRow && attackRow.nextOriginal === false,
            '5.4zf AC-15: the queued crush move is the duplicate (MoveTargetTask.duplicate), not the cancelled original', attackRow);

        await caption(page, 'crush-matrix 5.4zf AC-16: the Grizzly is destroyed and the Rhino drives at the GI again');
        const death = deathOf(snap);
        const resumedRow = death ? rowsC.find((r) => r.tick >= death.tick && r.live === 'MoveTargetTask' && r.crushOn === ids.giC) : null;
        const tResume = resumedRow ? resumedRow.tick - death.tick : null;
        const firesC = snap.fires.filter((f) => f.id === ids.htnkC);
        log(`  Grizzly ${death ? `destroyed tick ${rel(death.tick)}, ${death.tick - t0} ticks (${secs(death.tick - t0)}) after the injected hit` : 'alive'}; `
            + `Rhino shots ${JSON.stringify(firesC.map((f) => [rel(f.tick), f.target === ids.mtnkC ? 'mtnkC' : f.target === ids.giC ? 'giC' : f.target]))}`);
        log(`  Rhino C: crush move on the GI live again ${tResume} ticks (${tResume === null ? '-' : secs(tResume)}) after the Grizzly died`);
        expect(!!death, '5.4zf AC-16: the Grizzly was destroyed inside the window', snap.destroys);
        expect(tResume !== null && tResume <= 30,
            '5.4zf AC-16: within 30 ticks (0.5 s) of the Grizzly\'s death, the Rhino\'s live order is the crush move on the GI',
            { tResume, rows: death ? rowsC.filter((r) => r.tick >= death.tick - 2 && r.tick <= death.tick + 40).map((r) => [r.tick - death.tick, r.live, r.crushOn]) : [] });
        const giAlive = lastOf(snap.trace, 'giC')?.alive ?? null;
        log(`  GI at the end of the window: alive ${giAlive}`);
        expect(giAlive === true || (death && snap.destroys.some((d) => d.id === ids.giC && d.tick > death.tick)),
            '5.4zf AC-16 input: the GI outlived the Grizzly, so the resumed move has a live target', { giAlive });
        expect(!!resumedRow && resumedRow.liveOriginal === false,
            '5.4zf AC-16: the live crush move is the resumed copy, not the original', resumedRow);
        await page.evaluate((was) => { window.__e2eCast.htnkC.owner.aiDifficulty = was; return true; }, difficulty.was);
        await end('autocrush-perhit');
    }

    // ------------------------------------------------------------ stage 9
    if (want('approach')) {
        const keys = ['tank', 'gi', 'fort', 'victim'];
        await begin('approach', '5.4zp AC-1 / 5.4zp AC-4',
            'AI Rhino attacks a GI one diagonal away and crushes it. '
            + 'The player orders a Battle Fortress to attack a Rhino five cells away and it drives over it.',
            {
                tank: ['HTNK', ObjectType.Vehicle, 3, 1, 'enemy'],
                gi: ['E1', ObjectType.Infantry, 4, 2],
                fort: ['BFRT', ObjectType.Vehicle, 2, 9],
                victim: ['HTNK', ObjectType.Vehicle, 7, 9, 'enemy'],
            }, keys);
        await reset(page, keys);
        // The targets stay frozen so no hit can start an auto-crush. ActionsApi orders
        // only the local house. Give the bot the task AttackOrder.process would create.
        const input = await page.evaluate((order) => {
            const { game, tank, gi, fort, victim } = window.__e2eCast;
            for (const unit of [tank, fort]) {
                unit.moveTrait.setDisabled(false);
                unit.attackTrait.setDisabled(false);
            }
            const target = game.createTarget(gi, gi.tile);
            const weapon = tank.attackTrait.selectWeaponVersus(tank, target, game, false);
            tank.unitOrderTrait.addTask(tank.attackTrait.createAttackTask(game, gi, gi.tile, weapon, {}));
            window.__ra2debug.actionsApi.orderUnits([fort.id], order, victim.id);
            return {
                start: game.currentTick, ai: tank.owner.isAi, human: fort.owner === window.__ra2debug.localPlayer,
                tank: tank.id, gi: gi.id, fort: fort.id, victim: victim.id,
                near: Math.trunc(tank.position.worldPosition.distanceTo(gi.position.worldPosition)),
                far: fort.position.worldPosition.distanceTo(victim.position.worldPosition),
                crush: game.rules.combatDamage.crush,
            };
        }, OrderType.Attack);
        expect(input.ai && input.human && input.near < input.crush && input.far === 5 * 256,
            '5.4zp AC-1 / 5.4zp AC-4 input: AI inside Crush, human at five cells', input);
        const snap = await waitUntil(page, input.start, 600, s =>
            [input.gi, input.victim].every(id => s.destroys.some(d => d.id === id)));
        for (const [ac, key, target] of [['5.4zp AC-1', 'tank', 'gi'], ['5.4zp AC-4', 'fort', 'victim']]) {
            const rows = snap.trace[key] ?? [];
            const attack = rows.find(r => r.attackOn === input[target]);
            const kill = snap.destroys.find(d => d.id === input[target]);
            const entered = kill && arrival(snap.trace, key, kill.rx, kill.ry);
            const elapsed = tick => tick == null ? 'missing' : '+' + (tick - input.start);
            log(`  ${ac} ticks from order: attack ${elapsed(attack?.tick)}, entry ${elapsed(entered)}, crush ${elapsed(kill?.tick)}`);
            expect(!!attack && !rows.some(r => r.crushOn === input[target]),
                ac + ': the attack drives the vehicle without a hit response', { attack, kill });
            expect(entered != null && kill?.crush && kill.deathType === DeathType.Crush && kill.crusherId === input[key],
                ac + ': the vehicle enters the target cell and crushes its target', { entered, kill });
        }
        await end('approach');
    }

    log(`  stages run: ${stages.join(', ')}`);
}
