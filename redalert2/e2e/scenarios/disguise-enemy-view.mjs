// Disguise and beacon viewer checks: the render plugins must read the local
// player through `unbox` (yr-local-player-unwrap-leaks AC-14, AC-15, AC-16).
//
// WorldView hands the render plugins a bare Player, not a BoxedVar. Reading
// `.value` off it gave `undefined`, which counted as "no local player" and made
// every enemy Spy see-through for the viewer, and every enemy ping a beacon.
//
// The scene: an enemy Spy disguised as a GI, the local player's own Spy
// disguised the same way, both frozen on open land, and no unit with
// DetectDisguise within range of the enemy Spy. The own Spy is placed
// DetectDisguiseRange + 3 cells from the enemy one, and no other local unit
// has DetectDisguise.
//
//   AC-14: the enemy Spy's renderable carries the disguise on every
//          animation-frame sample over 3 s, and its hover name is the GI's;
//   AC-15: the own Spy's disguise blinks: both states show over 6 s;
//   AC-16: an enemy PingLocation creates 0 PBEACON, an own ping creates 1.
//
// Evidence: a requestAnimationFrame loop reads `renderable.disguise` (the
// InfantryDisguisePlugin's setDisguise argument) per frame, and
// createTransientAnim is wrapped to count PBEACON.
import {
    ObjectType, EventType, spawnCast, revealCast, frameCast, markAction, caption,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Disguise and beacon viewer: an enemy Spy is drawn as its disguise, an own Spy blinks, an enemy ping makes no PBEACON and an own ping makes one';
export const map = 'bayopigs.map';

/** Two free land cells for the Spies, `gap` apart, near the MCV. */
const findLand = (page, gapExtra) => page.evaluate(([OBJ, extra]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const anchor = debug.localPlayer.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned);
    if (!anchor) return { error: 'local player owns no spawned unit' };
    const spyRules = game.rules.getObject('SPY', OBJ);
    const range = spyRules.detectDisguiseRange ?? 0;
    const gap = Math.ceil(range) + extra;
    const speed = spyRules.speedType;
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const ok = (tile) => !!tile && map.mapBounds.isWithinBounds(tile)
        && !map.tileOccupation.getObjectsOnTile(tile).length
        && map.terrain.getPassableSpeed(tile, speed, false, false) > 0;
    const detectors = debug.localPlayer.getOwnedObjects()
        .filter((o) => o.isSpawned && o.rules?.detectDisguiseRange);
    const tiles = map.tiles.getAll()
        .filter((t) => map.mapBounds.isWithinBounds(t))
        .sort((a, b) => cheb(a, anchor.tile) - cheb(b, anchor.tile));
    for (const own of tiles) {
        if (!ok(own) || cheb(own, anchor.tile) < 3) continue;
        for (const [dx, dy] of [[gap, 0], [-gap, 0], [0, gap], [0, -gap]]) {
            const enemy = map.tiles.getByMapCoords(own.rx + dx, own.ry + dy);
            if (!ok(enemy)) continue;
            if (detectors.some((d) => cheb(d.tile, enemy) <= d.rules.detectDisguiseRange + 2)) continue;
            return {
                own: { rx: own.rx, ry: own.ry }, enemy: { rx: enemy.rx, ry: enemy.ry },
                range, gap, detectors: detectors.length,
            };
        }
    }
    return { error: `no two free land cells ${gap} apart away from local detectors`, range };
}, [ObjectType.Infantry, gapExtra]);

const installRecorder = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const rec = window.__disguiseRec = { enemy: [], own: [], beacons: [], running: true };
    const manager = debug.renderableManager;
    const original = manager.createTransientAnim;
    rec.restore = () => { manager.createTransientAnim = original; };
    manager.createTransientAnim = function wrapped(name, callback) {
        if (name === 'PBEACON') rec.beacons.push({ tick: game.currentTick, name });
        return original.call(this, name, callback);
    };
    const frame = () => {
        if (!rec.running) return;
        const cast = window.__e2eCast;
        for (const [key, list] of [['enemy', rec.enemy], ['own', rec.own]]) {
            const unit = cast?.[key];
            if (!unit) continue;
            const renderable = debug.renderableManager.getRenderableByGameObject(unit);
            list.push({ tick: game.currentTick, t: performance.now(), disguised: !!renderable?.disguise });
        }
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return true;
});

const recorder = (page) => page.evaluate(() => {
    const rec = window.__disguiseRec;
    return {
        enemy: rec.enemy.slice(), own: rec.own.slice(), beacons: rec.beacons.slice(),
        tick: window.__ra2debug.game.currentTick,
    };
});

const hoverName = (page, key) => page.evaluate((k) => {
    const debug = window.__ra2debug;
    const renderable = debug.renderableManager.getRenderableByGameObject(window.__e2eCast[k]);
    return renderable?.getUiName?.() ?? null;
}, key);

const ping = (page, who) => page.evaluate((w) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((p) =>
        p !== me && !p.isObserver && !game.alliances.areAllied(p, me));
    const player = w === 'enemy' ? enemy : me;
    const spot = window.__e2eCast.own.tile;
    const tile = game.map.tiles.getByMapCoords(spot.rx + (w === 'enemy' ? 2 : -2), spot.ry);
    game.events.dispatch({ type: window.__pingType, tile, player });
    return { player: player.name, tick: game.currentTick, tile: { rx: tile.rx, ry: tile.ry } };
}, who);

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    section('the land');
    const land = await findLand(page, 3);
    log(`  land ${JSON.stringify(land)}`);
    expect(!land.error, 'two free land cells DetectDisguiseRange + 3 apart, away from every local detector', land);

    await spawnCast(page, {});
    const cast = {
        ...await spawnCast(page, { own: ['SPY', ObjectType.Infantry, 0, 0, 'local'] },
            { anchor: land.own, merge: true }),
        ...await spawnCast(page, { enemy: ['SPY', ObjectType.Infantry, 0, 0, 'enemy'] },
            { anchor: land.enemy, merge: true }),
    };
    const placed = await page.evaluate(([OBJ, PING]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        window.__pingType = PING;
        const cast = window.__e2eCast;
        const gi = game.rules.getObject('E1', OBJ);
        for (const key of ['own', 'enemy']) {
            const unit = cast[key];
            unit.unitOrderTrait.cancelAllTasks();
            unit.moveTrait?.setDisabled(true);
            unit.attackTrait?.setDisabled(true);
            unit.disguiseTrait.disguiseAs({ rules: gi, owner: unit.owner }, unit, game);
        }
        return {
            own: [cast.own.tile.rx, cast.own.tile.ry, cast.own.owner.name],
            enemy: [cast.enemy.tile.rx, cast.enemy.tile.ry, cast.enemy.owner.name],
            disguised: [cast.own.disguiseTrait.isDisguised(), cast.enemy.disguiseTrait.isDisguised()],
        };
    }, [ObjectType.Infantry, EventType.PingLocation]);
    log(`  cast ${JSON.stringify(cast)} placed ${JSON.stringify(placed)}`);
    expect(placed.disguised[0] && placed.disguised[1], 'both Spies are disguised', placed);
    expect(placed.enemy[0] === land.enemy.rx && placed.enemy[1] === land.enemy.ry,
        'the enemy Spy stands on its own cell', { placed, land });

    section('framing');
    // The two ping tiles (AC-16) are asserted on too, so they join the framed box.
    const pingTiles = [{ rx: placed.own[0] - 2, ry: placed.own[1] }, { rx: placed.own[0] + 2, ry: placed.own[1] }];
    const revealed = await revealCast(page, ['own', 'enemy'], { extraTiles: pingTiles });
    const framed = await frameCast(page, ['own', 'enemy'], { extraTiles: pingTiles });
    log(`  framed ${JSON.stringify(framed)}`);
    expect(revealed.clear, 'both Spies are out of the shroud', revealed);
    expect(framed.visible, 'both Spies are on screen', framed);

    await installRecorder(page);
    await markAction(page, {
        caption: 'disguise-enemy-view: enemy Spy and own Spy, both disguised as a GI\nno local detector in range (AC-14, AC-15)',
    });

    // ------------------------------------------------------------- AC-14
    await caption(page, 'AC-14: the enemy Spy is drawn as its disguise on every sample\nand the hover name is the GI\'s');
    await page.waitForTimeout(500);
    const mark = (await recorder(page)).enemy.length;
    await page.waitForTimeout(3000);
    let rec = await recorder(page);
    const enemySamples = rec.enemy.slice(mark);
    const name = await hoverName(page, 'enemy');
    const disguisedPct = enemySamples.length
        ? (100 * enemySamples.filter((s) => s.disguised).length) / enemySamples.length : 0;
    const windowOf = (list) => `${((list.at(-1)?.t ?? 0) - (list[0]?.t ?? 0)).toFixed(0)} ms / ${(list.at(-1)?.tick ?? 0) - (list[0]?.tick ?? 0)} ticks`;
    log(`  enemy Spy: ${enemySamples.length} samples over ${windowOf(enemySamples)}, ${disguisedPct.toFixed(1)}% disguised, hover name "${name}"`);
    section('AC-14 - the enemy Spy is drawn as its disguise');
    expect(enemySamples.length >= 30, 'at least 30 animation-frame samples over 3 s', { samples: enemySamples.length });
    expect(enemySamples.length > 0 && enemySamples.every((s) => s.disguised),
        'the enemy Spy carries its disguise on every sample', { plain: enemySamples.filter((s) => !s.disguised).slice(0, 5) });
    const giName = await page.evaluate((OBJ) =>
        window.__ra2debug.game.rules.getObject('E1', OBJ)?.uiName, ObjectType.Infantry);
    expect(name !== null && name === giName, `the hover name is the disguise's ("${giName}")`, { name, giName });

    // ------------------------------------------------------------- AC-15
    await caption(page, 'AC-15: the own Spy blinks between the Spy and its disguise');
    const ownMark = (await recorder(page)).own.length;
    await page.waitForTimeout(6000);
    rec = await recorder(page);
    const ownSamples = rec.own.slice(ownMark);
    const shown = ownSamples.filter((s) => s.disguised).length;
    const plain = ownSamples.length - shown;
    log(`  own Spy: ${ownSamples.length} samples over ${windowOf(ownSamples)}, ${shown} disguised, ${plain} plain`);
    section('AC-15 - the own Spy blinks');
    expect(shown > 0 && plain > 0, 'both the disguise and the plain Spy show over 6 s',
        { samples: ownSamples.length, shown, plain });

    // ------------------------------------------------------------- AC-16
    await caption(page, 'AC-16: an enemy ping makes no PBEACON; an own ping makes one');
    const enemyPing = await ping(page, 'enemy');
    await page.waitForTimeout(1500);
    const afterEnemy = (await recorder(page)).beacons.length;
    const ownPing = await ping(page, 'own');
    await page.waitForTimeout(1500);
    rec = await recorder(page);
    const afterOwn = rec.beacons.length;
    log(`  pings: enemy ${JSON.stringify(enemyPing)} -> ${afterEnemy} PBEACON; own ${JSON.stringify(ownPing)} -> ${afterOwn - afterEnemy} PBEACON`);
    section('AC-16 - beacons');
    expect(afterEnemy === 0, 'an enemy ping creates 0 PBEACON', { afterEnemy, enemyPing });
    expect(afterOwn - afterEnemy === 1, 'an own ping creates 1 PBEACON', { afterOwn, afterEnemy, ownPing });

    const final = await gameSpeedState(page);
    log(`  speed multiplier ${final.speed} (game speed ${config.gameSpeed}), ended at tick ${rec.tick}`);
    await page.evaluate(() => {
        const rec = window.__disguiseRec;
        rec.running = false;
        rec.restore();
    });
    await caption(page, 'Done: enemy Spy drawn as its disguise, own Spy blinks,\nenemy ping makes no PBEACON, own ping makes one (AC-14..AC-16)');
}
