// Mirage Tank disguise blink, live (yr-port row 5.5n, task
// yr-disguise-infiltration-retail AC-14, AC-15, AC-16; spec
// kflow/specs/disguise-and-infiltration.md SPEC-DIS-26..28).
//
// Retail UnitClass::Fire 0x741340 starts DisguiseBlinkTimer for the weapon's
// DisguiseFakeBlinkTime (MirageGun: 15 frames) and keeps the disguise on
// (gamemd.exe.asm:1432622-1432637). IsClearlyVisibleTo 0x70EE30 then draws the
// tank to a viewer who does not own the unit while that timer runs; the owner
// sees its own disguised Mirage as the tree only in phases
// (frame - DisguiseCreationFrame + 64) & 255 in [72,119] (asm:1348890-1348980).
//
// The scene, at game speed 6 (60 ticks/s), on one screen and out of the shroud:
// the local player's own Mirage (frozen, disguised), a frozen own Apocalypse
// with its attack off as the target, and an enemy Mirage 5 cells from it that
// cannot move. Phase A: both Mirages idle. Phase B: the enemy Mirage is
// force-ordered to fire at the Apocalypse (healed in-page so it never dies).
//
//   AC-14: every view sample of the enemy Mirage draws the tank exactly when
//          its tick t is in [S, S+15) for some shot tick S, and the tree
//          otherwise, over at least 3 shots. Edge tolerance +-1 tick, stated
//          because the view reads `game.currentTick`, one past the tick the
//          shot ran in: the draw of tick S comes before the shot, so the view
//          shows the tank on S+1..S+14 and the tree on S.
//   AC-15: the enemy Mirage's `isDisguised()` reads true on every sample.
//   AC-16: the own Mirage's tree samples fall in phases [72,119] +-1 (its tank
//          samples outside [73,118]), in each of at least 2 full 256-tick
//          cycles; the plugin's phase equals the sim's (t - disguisedAtTick
//          + 64) mod 256.
//
// Evidence: a requestAnimationFrame loop reads, per frame, the
// VehicleDisguisePlugin's `debugGetState()` ({drawn, opacity, phase,
// fakeBlinking, tick}), the renderable's `mainObj.visible`, and the sim's
// `disguiseTrait.isDisguised()` / `debugGetState()`.
//
// Parameters: the harness's E2E_PORT and E2E_DSF (display scale); speed from
// E2E_GAME_SPEED, asserted to be 6. The RED knob E2E_MIRAGE_RED=master-fire
// emulates master's fire path in the sim (each shot also calls
// `revealDisguise`, which drops the disguise for InfantryBlinkDisguiseTime, as
// master's DisguiseTrait did on JustFired): AC-14 and AC-15 must go red.
import {
    ObjectType, spawnCast, revealCast, frameCast, markAction, caption, castAttack, actionMark,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Mirage disguise blink: an enemy Mirage shows the tank for 15 ticks per shot and stays disguised; the own Mirage shows the tree only in phases [72,119]';
export const map = 'bayopigs.map';

const BLINK = 15; // [MirageGun] DisguiseFakeBlinkTime
const PHASE_A_MS = 7000;
const PHASE_B_MS = 7000;
const red = process.env.E2E_MIRAGE_RED ?? '';

/** A straight line of free land: own Mirage at 0, target at 3, enemy Mirage at 8. */
const findLine = (page) => page.evaluate((OBJ) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const anchor = debug.localPlayer.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned);
    if (!anchor) return { error: 'local player owns no spawned unit' };
    const speed = game.rules.getObject('MGTK', OBJ).speedType;
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const ok = (tile) => !!tile && map.mapBounds.isWithinBounds(tile)
        && !map.tileOccupation.getObjectsOnTile(tile).length
        && map.terrain.getPassableSpeed(tile, speed, false, false) > 0
        && cheb(tile, anchor.tile) >= 3;
    const tiles = map.tiles.getAll()
        .filter((t) => map.mapBounds.isWithinBounds(t))
        .sort((a, b) => cheb(a, anchor.tile) - cheb(b, anchor.tile));
    for (const own of tiles) {
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const at = (k) => map.tiles.getByMapCoords(own.rx + dx * k, own.ry + dy * k);
            if (![0, 3, 8].every((k) => ok(at(k)))) continue;
            // The target and the enemy Mirage on one tile height, so the shot is not
            // a cliff question.
            if (at(3).z !== at(8).z) continue;
            return { own: { rx: own.rx, ry: own.ry }, dir: [dx, dy] };
        }
    }
    return { error: 'no free land line of 9 cells near the MCV' };
}, ObjectType.Vehicle);

const installRecorder = (page, redMode) => page.evaluate((mode) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const rec = window.__mirageRec = { own: [], enemy: [], running: true, healed: 0 };
    if (mode === 'master-fire') {
        const unit = cast.enemy;
        const trait = unit.disguiseTrait;
        const start = trait.startFakeBlink.bind(trait);
        trait.startFakeBlink = (time, tick) => {
            start(time, tick);
            trait.startHoldOff(game.rules.general.infantryBlinkDisguiseTime, tick);
            trait.clearDisguise(unit, game);
        };
    }
    const pluginOf = (renderable) => renderable?.plugins?.find((p) =>
        typeof p.debugGetState === 'function' && 'drawn' in p.debugGetState());
    const frame = () => {
        if (!rec.running) return;
        const target = cast.target;
        if (target && !target.isDestroyed
            && target.healthTrait.getHitPoints() < target.healthTrait.getMaxHitPoints() / 2) {
            target.healthTrait.setHitPoints(target.healthTrait.getMaxHitPoints());
            rec.healed++;
        }
        for (const key of ['own', 'enemy']) {
            const unit = cast[key];
            const renderable = debug.renderableManager.getRenderableByGameObject(unit);
            const view = pluginOf(renderable)?.debugGetState();
            const sim = unit.disguiseTrait.debugGetState();
            rec[key].push({
                w: Date.now(),
                t: game.currentTick,
                v: view ? { ...view } : null,
                main: renderable?.mainObj?.visible ?? null,
                disguised: unit.disguiseTrait.isDisguised(),
                fb: sim.fakeBlinkStartTick,
                dAt: sim.disguisedAtTick,
                destroyed: !!unit.isDestroyed,
            });
        }
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return true;
}, redMode);

const recorded = (page) => page.evaluate(() => {
    const rec = window.__mirageRec;
    return { own: rec.own.slice(), enemy: rec.enemy.slice(), healed: rec.healed, tick: window.__ra2debug.game.currentTick };
});

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);
    const tps = speed.ticksPerSecond;
    if (red) log(`  RED knob E2E_MIRAGE_RED=${red}: master's fire path is emulated; AC-14 and AC-15 must fail`);

    section('the land');
    const line = await findLine(page);
    log(`  line ${JSON.stringify(line)}`);
    expect(!line.error, 'a free land line of 9 cells near the MCV', line);
    const [dx, dy] = line.dir;
    await spawnCast(page, {
        own: ['MGTK', ObjectType.Vehicle, 0, 0, 'local'],
        target: ['HTNK', ObjectType.Vehicle, 3 * dx, 3 * dy, 'local'],
        enemy: ['MGTK', ObjectType.Vehicle, 8 * dx, 8 * dy, 'enemy'],
    }, { anchor: line.own, freeze: ['own', 'target', 'enemy'] });

    // Both Mirages disguise themselves on their first idle tick (DisguiseWhenStill).
    await page.waitForTimeout(500);
    const placed = await page.evaluate(() => {
        const cast = window.__e2eCast;
        const of = (u) => ({
            id: u.id, tile: [u.tile.rx, u.tile.ry], owner: u.owner.name,
            disguised: !!u.disguiseTrait?.isDisguised(), as: u.disguiseTrait?.getDisguise()?.rules.name ?? null,
            weapon: u.primaryWeapon?.rules?.name ?? null, blink: u.primaryWeapon?.rules?.disguiseFakeBlinkTime ?? null,
        });
        return { own: of(cast.own), target: of(cast.target), enemy: of(cast.enemy) };
    });
    log(`  cast ${JSON.stringify(placed)}`);
    expect(placed.own.disguised && placed.enemy.disguised, 'both Mirages are disguised before the action', placed);
    expect(placed.enemy.weapon === 'MirageGun' && placed.enemy.blink === BLINK,
        `the enemy Mirage fires MirageGun with DisguiseFakeBlinkTime ${BLINK}`, placed.enemy);

    section('framing');
    const revealed = await revealCast(page, ['own', 'target', 'enemy']);
    const framed = await frameCast(page, ['own', 'target', 'enemy']);
    log(`  framed ${JSON.stringify(framed)}`);
    expect(revealed.clear, 'all three are out of the shroud', revealed);
    expect(framed.visible, 'all three are on screen', framed);

    await installRecorder(page, red);
    await markAction(page, {
        caption: 'mirage-disguise-blink: own Mirage (left of the Apocalypse), enemy Mirage (right)\nboth disguised as trees, game speed 6',
    });
    const markAt = actionMark.at;

    // ------------------------------------------------------------- phase A
    await caption(page, 'AC-16: the own Mirage shows the tree only in phases [72,119]\nof its 256-tick cycle; the enemy Mirage idles as a tree');
    await page.waitForTimeout(PHASE_A_MS);
    const bStart = (await recorded(page)).enemy.length;

    // ------------------------------------------------------------- phase B
    await page.evaluate(() => window.__e2eCast.enemy.attackTrait.setDisabled(false));
    const weapon = await castAttack(page, 'enemy', 'target');
    await caption(page, 'AC-14, AC-15: the enemy Mirage fires: the tank shows for 15 ticks per shot\nand it stays disguised; AC-16 goes on for the own Mirage');
    await page.waitForTimeout(PHASE_B_MS);
    const rec = await recorded(page);
    await page.evaluate(() => { window.__mirageRec.running = false; });
    await caption(page, 'Done: enemy Mirage blinks the tank 15 ticks per shot, stays disguised (AC-14, AC-15)\nown Mirage tree only in phases [72,119] (AC-16)');
    log(`  weapon ${weapon}; ${rec.own.length} own / ${rec.enemy.length} enemy samples; target healed ${rec.healed}x; ended at tick ${rec.tick}`);
    const clipS = (w) => ((w - markAt) / 1000).toFixed(2);

    // ------------------------------------------------------------- AC-14
    section('AC-14 - the enemy Mirage shows the tank on [S, S+15) of each shot, the tree otherwise');
    const enemyB = rec.enemy.slice(bStart).filter((s) => s.v && s.v.tick !== null);
    const shots = [...new Set(rec.enemy.map((s) => s.fb).filter((x) => x >= 0))].sort((a, b) => a - b);
    const tankExpected = (t) => shots.some((S) => t >= S && t < S + BLINK);
    const nearEdge = (t) => shots.some((S) => Math.abs(t - S) <= 1 || Math.abs(t - (S + BLINK)) <= 1);
    const hard = [];
    let exact = 0;
    let edge = 0;
    for (const s of enemyB) {
        const tank = s.v.drawn === 'tank';
        if (tank === tankExpected(s.v.tick)) exact++;
        else if (nearEdge(s.v.tick)) edge++;
        else hard.push({ tick: s.v.tick, drawn: s.v.drawn, disguised: s.disguised });
    }
    const perShot = shots.map((S) => {
        const inside = enemyB.filter((s) => s.v.tick >= S + 1 && s.v.tick <= S + BLINK - 1);
        const tankTicks = inside.filter((s) => s.v.drawn === 'tank').map((s) => s.v.tick);
        const after = enemyB.filter((s) => s.v.tick >= S + BLINK + 1 && s.v.tick < S + BLINK + 30);
        return {
            S, samplesInBlink: inside.length, tankFrom: tankTicks[0] ?? null, tankTo: tankTicks.at(-1) ?? null,
            treeAfter: after.length && after.every((s) => s.v.drawn === 'terrain'),
        };
    });
    const fullShots = perShot.filter((p) => p.samplesInBlink > 0 && p.tankFrom !== null && p.treeAfter);
    const gaps = shots.slice(1).map((S, i) => S - shots[i]);
    log(`  shots at ticks ${JSON.stringify(shots)} (gaps ${JSON.stringify(gaps)} ticks = ${gaps.map((g) => (g / tps).toFixed(2)).join(', ')} s)`);
    log(`  per shot ${JSON.stringify(perShot)}`);
    log(`  ${enemyB.length} phase-B samples: ${exact} exact, ${edge} within +-1 of an edge, ${hard.length} wrong`);
    const ownVsMain = (list) => list.filter((s) => s.v && s.main !== null && s.main !== (s.v.drawn === 'tank')).length;
    expect(fullShots.length >= 3, 'at least 3 shots each drawn as the tank inside [S+1, S+14] and as the tree after S+15',
        { full: fullShots.length, perShot });
    expect(hard.length === 0, 'no enemy sample is drawn wrong outside the +-1 tick edges', { wrong: hard.slice(0, 8), count: hard.length });
    expect(ownVsMain(rec.enemy) === 0, 'the enemy renderable\'s main object is visible exactly on the tank samples',
        { mismatches: ownVsMain(rec.enemy) });

    // ------------------------------------------------------------- AC-15
    section('AC-15 - the enemy Mirage stays disguised while it fires');
    const undisguised = enemyB.filter((s) => !s.disguised);
    log(`  enemy isDisguised(): ${enemyB.length - undisguised.length}/${enemyB.length} phase-B samples true`);
    expect(enemyB.length > 0 && undisguised.length === 0, 'isDisguised() is true on every phase-B sample',
        { first: undisguised.slice(0, 5).map((s) => s.t), count: undisguised.length });

    // ------------------------------------------------------------- AC-16
    section('AC-16 - the own Mirage shows the tree only in phases [72,119]');
    const own = rec.own.filter((s) => s.v && s.v.tick !== null);
    const ownUndisguised = own.filter((s) => !s.disguised).length;
    const phaseOf = (s) => (((s.v.tick - s.dAt + 64) % 256) + 256) % 256;
    const phaseMismatch = own.filter((s) => s.v.phase !== phaseOf(s)).length;
    const treeOut = own.filter((s) => s.v.drawn === 'terrain' && !(s.v.phase >= 71 && s.v.phase <= 120));
    const tankIn = own.filter((s) => s.v.drawn === 'tank' && s.v.phase >= 73 && s.v.phase <= 118);
    const cycles = new Map();
    for (const s of own) {
        const c = Math.floor((s.v.tick - s.dAt + 64) / 256);
        const e = cycles.get(c) ?? { c, min: 256, max: -1, tree: 0, treeFrom: null, treeTo: null, treeW0: null, treeW1: null };
        e.min = Math.min(e.min, s.v.phase);
        e.max = Math.max(e.max, s.v.phase);
        if (s.v.drawn === 'terrain') {
            e.tree++;
            e.treeFrom ??= s.v.phase;
            e.treeTo = s.v.phase;
            e.treeW0 ??= s.w;
            e.treeW1 = s.w;
        }
        cycles.set(c, e);
    }
    const full = [...cycles.values()].filter((e) => e.min <= 8 && e.max >= 247);
    for (const e of cycles.values()) {
        log(`  cycle ${e.c}: phases ${e.min}..${e.max}, ${e.tree} tree samples, tree phases ${e.treeFrom}..${e.treeTo}`
            + (e.treeW0 ? `, clip ${clipS(e.treeW0)}..${clipS(e.treeW1)} s` : ''));
    }
    log(`  own: ${own.length} samples, ${ownUndisguised} undisguised, ${phaseMismatch} plugin/sim phase mismatches, `
        + `${treeOut.length} tree outside [71,120], ${tankIn.length} tank inside [73,118]`);
    expect(ownUndisguised === 0, 'the own Mirage is disguised on every sample', { ownUndisguised });
    expect(phaseMismatch === 0, 'the plugin phase equals (tick - disguisedAtTick + 64) mod 256', { phaseMismatch });
    expect(treeOut.length === 0, 'every tree sample falls in phases [72,119] +-1',
        { out: treeOut.slice(0, 5).map((s) => [s.v.tick, s.v.phase]) });
    expect(tankIn.length === 0, 'no tank sample falls inside [73,118]',
        { in: tankIn.slice(0, 5).map((s) => [s.v.tick, s.v.phase]) });
    expect(full.length >= 2 && full.every((e) => e.tree > 0),
        'tree samples occur in each of at least 2 full 256-tick cycles', { full: full.map((e) => [e.c, e.tree]) });
    expect(ownVsMain(rec.own) === 0, 'the own renderable\'s main object is visible exactly on the tank samples',
        { mismatches: ownVsMain(rec.own) });

    // ------------------------------------------------------------- frames for the review card
    const pick = (list, test) => list.find(test);
    const midBlink = pick(enemyB, (s) => shots.some((S) => s.v.tick === S + 7) && s.v.drawn === 'tank');
    const between = pick(enemyB, (s) => shots.some((S) => s.v.tick === S + 40) && s.v.drawn === 'terrain');
    const ownTree = pick(own, (s) => s.v.drawn === 'terrain' && s.v.phase >= 92 && s.v.phase <= 100);
    log(`  frames (clip seconds from the action mark): enemy tank mid-blink ${midBlink ? clipS(midBlink.w) : '-'} s (tick ${midBlink?.v.tick}); `
        + `enemy tree between shots ${between ? clipS(between.w) : '-'} s (tick ${between?.v.tick}); `
        + `own tree ${ownTree ? clipS(ownTree.w) : '-'} s (tick ${ownTree?.v.tick}, phase ${ownTree?.v.phase})`);
    log(`  window: ${rec.enemy.length ? ((rec.enemy.at(-1).w - rec.enemy[0].w) / 1000).toFixed(2) : 0} s / `
        + `${rec.enemy.length ? rec.enemy.at(-1).t - rec.enemy[0].t : 0} ticks at ${tps} ticks/s`);
}
