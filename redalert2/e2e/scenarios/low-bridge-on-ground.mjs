// low-bridge-on-ground -- a man on a LOW bridge stands on the ground, as in
// retail, and the Brute a mutation makes beside him cannot be dropped on him.
//
// Task yr-mutator-bridge-spawn-level, rework item 2, route 3 (owner, 2026-11-22):
// only a raised bridge has a separate "on the bridge" layer. A low bridge lies
// flat on the water and makes its own cell road ([LOBRDG01..] Land=Road,
// NoUseTileLandType=true), so whoever stands on it stands on the ground of that
// cell. Before the change our engine put a man who walked onto a low bridge on
// a separate bridge layer, while the Brute placement looked at the ground: the
// two could not see each other and a Brute could be put down on top of him.
//
// Grouped scene, one low-bridge span over water, game speed 6:
//   AC-19  a GI ordered onto a low bridge arrives on the ground layer -- the
//          engine's own movement code sets onBridge false and elevation 0, and
//          the cell itself reads as road with no bridge layer.
//   AC-20  an enemy GI on the same cell is killed by the Mutator's warhead
//          (InfDeath=9); while the first GI stands where the Brute lands, the
//          Brute WAITS (the GENDEATH animation retries) instead of appearing on
//          top of him.
//   AC-21  the first GI steps off, and the Brute appears in the cell, on the
//          ground layer too.
//
// Every body carries an on-screen tag naming it and the layer the engine says
// it is on (lib/bodyLabels.mjs).
//
// Run:  E2E_PORT=<port> E2E_VIDEO=1 bun e2e/run.mjs low-bridge-on-ground
// RED:  run the same scenario with the route-3 source change reverted
//       (TileOccupation.getBridgeOnTile answering for low bridges): AC-19 fails
//       on the walker's onBridge flag, and AC-20 fails because the Brute lands
//       on him.
import {
    ObjectType, OrderType, revealCast, frameCast, markAction, caption, castSelect, castFreeze, orderUnitsAtTile,
} from '../lib/game.mjs';
import { labelBodies, labelsOff } from '../lib/bodyLabels.mjs';

export const description =
    'A GI who walks onto a low bridge stands on the ground layer, and a Brute mutated beside him waits instead of landing on him';

export const map = 'lostlake.map';
export const consoleFilter = /error|uncaught/i;

const WALKER = 'E1';
const GAME_SPEED = 6;
const TICKS_PER_SECOND = 60;
const ARRIVE_TIMEOUT_SECONDS = 30;
const POLL_MS = 250;
/** How long the Brute is watched NOT landing while the walker holds its sub-cell. */
const HOLD_SECONDS = 5;
const BRUTE_TIMEOUT_SECONDS = 20;

const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);
const seconds = (tick) => Number((tick / TICKS_PER_SECOND).toFixed(2));

/**
 * A mid-span low-bridge cell over water, flat, empty, with a low-bridge cell on
 * each side along the span: the walker comes in from one, leaves by the other.
 * Low bridges are found by the overlay itself (`isLowBridge`), not by a bridge
 * lookup, so the finder works the same before and after the change it checks.
 */
const findLowBridgeCell = (page) => page.evaluate(async () => {
    const { TerrainType } = await import('/src/engine/type/TerrainType.ts');
    const game = window.__ra2debug.game;
    const map = game.map;
    const lowBridge = (tile) => tile && map.tileOccupation.getObjectsOnTile(tile)
        .find((object) => object.isOverlay() && object.isLowBridge?.());
    const free = (tile) => !map.tileOccupation.getObjectsOnTile(tile).some((object) => !object.isOverlay());
    const me = window.__ra2debug.localPlayer;
    const home = me.getOwnedObjects().find((object) => object.isSpawned)?.tile;
    const candidates = [];
    let lowCells = 0;
    map.tiles.forEach((tile) => {
        if (!lowBridge(tile)) return;
        lowCells++;
        if (tile.rampType !== 0 || !free(tile)) return;
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
            const before = map.tiles.getByMapCoords(tile.rx - dx, tile.ry - dy);
            const after = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
            if (lowBridge(before) && lowBridge(after) && free(before) && free(after)
                && before.z === tile.z && after.z === tile.z) {
                const distance = home ? Math.hypot(tile.rx - home.rx, tile.ry - home.ry) : 0;
                candidates.push({ tile, before, after, distance, overWater: tile.terrainType === TerrainType.Water });
                break;
            }
        }
    });
    if (!candidates.length) return { error: `no flat mid-span low-bridge cell among ${lowCells} low-bridge cells` };
    // Over water first: there the old engine's second layer and the cell's own
    // land disagree most visibly. Then the nearest to the local base.
    candidates.sort((a, b) => (b.overWater - a.overWater) || (a.distance - b.distance));
    const pick = candidates[0];
    const cell = (tile) => ({ rx: tile.rx, ry: tile.ry, z: tile.z });
    return {
        candidates: candidates.length,
        cell: cell(pick.tile), before: cell(pick.before), after: cell(pick.after),
        piece: lowBridge(pick.tile).name, distanceFromHome: Number(pick.distance.toFixed(1)),
        overWater: pick.overWater, lowCells, overWaterCandidates: candidates.filter((entry) => entry.overWater).length,
    };
});

/** The walker, spawned on the span next to the cell, as a plain ground unit. */
const stageWalker = (page, at) => page.evaluate(([unitName, infantryType, spot]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const tile = game.map.tiles.getByMapCoords(spot.rx, spot.ry);
    const walker = game.createUnitForPlayer(game.rules.getObject(unitName, infantryType), debug.localPlayer);
    game.spawnObject(walker, tile);
    window.__e2eCast = { game, walker };
    return { id: walker.id, owner: walker.owner.name, cell: `${tile.rx},${tile.ry}`, tick: game.currentTick };
}, [WALKER, ObjectType.Infantry, at]);

/** What the engine says about the walker and the cell he is in, right now. */
const walkerState = () => {
    const cast = window.__e2eCast;
    const walker = cast.walker;
    const tile = walker.tile;
    return {
        tick: cast.game.currentTick,
        cell: `${tile.rx},${tile.ry}`,
        moving: !!walker.moveTrait?.isMoving?.() || walker.unitOrderTrait.hasTasks(),
        onBridge: !!walker.onBridge,
        tileElevation: Number(walker.tileElevation.toFixed(2)),
        zone: walker.zone,
        subCell: walker.position.subCell,
        cellLand: tile.landType,
        cellBridgeLayer: tile.onBridgeLandType ?? 'none',
    };
};

/**
 * The enemy GI the warhead kills, put on the same cell the way the engine
 * places a map-authored unit marked as on a bridge (Game.ts, the
 * `techno.onBridge` branch): a bridge layer only where the cell has one. On a
 * low bridge that is the ground after the change and the bridge layer before
 * it, so this staging follows whichever convention the tree under test has.
 */
const stageVictim = (page, at) => page.evaluate(([unitName, infantryType, spot]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) return { error: 'no hostile house in this skirmish' };
    const tile = game.map.tiles.getByMapCoords(spot.rx, spot.ry);
    const victim = game.createUnitForPlayer(game.rules.getObject(unitName, infantryType), enemy);
    const onBridge = tile.onBridgeLandType !== undefined;
    victim.onBridge = onBridge;
    victim.zone = game.map.getTileZone(tile, !onBridge);
    if (onBridge) victim.position.tileElevation += game.map.tileOccupation.getBridgeOnTile(tile)?.tileElevation ?? 0;
    game.spawnObject(victim, tile);
    victim.position.subCell = 2;
    window.__e2eCast.victim = victim;
    const warheadName = game.rules.specialWeapons.mutateExplosionWarhead;
    return {
        id: victim.id, owner: enemy.name, cell: `${tile.rx},${tile.ry}`, onBridge: !!victim.onBridge,
        subCell: victim.position.subCell, warheadName,
        warheadInfDeath: warheadName ? game.rules.getWarhead(warheadName).infDeath : null,
        tick: game.currentTick,
    };
}, [WALKER, ObjectType.Infantry, at]);

/** The Mutator's own warhead, on the victim alone, through Warhead.inflictDamage. */
const mutateVictim = (page) => page.evaluate(async () => {
    const { Warhead } = await import('/src/game/Warhead.ts');
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const warhead = new Warhead(game.rules.getWarhead(game.rules.specialWeapons.mutateExplosionWarhead));
    const tick = game.currentTick;
    warhead.inflictDamage(cast.victim.healthTrait.getHitPoints() * 10, cast.victim,
        { player: debug.localPlayer, weapon: undefined }, game, true);
    return { tick, victimDestroyed: !!cast.victim.isDestroyed };
});

/** Who is in the cell now: the Brute (if it has landed) and where the walker is. */
const cellState = () => {
    const cast = window.__e2eCast;
    const game = cast.game;
    const tile = cast.cell;
    const bodies = game.map.tileOccupation.getObjectsOnTile(tile).filter((object) => object.isInfantry?.());
    const brute = bodies.find((object) => object.name === cast.bruteName && !object.isDestroyed);
    if (brute && !cast.brute) {
        cast.brute = brute;
        cast.bruteTick = game.currentTick;
    }
    return {
        tick: game.currentTick,
        brute: brute ? `#${brute.id} sub${brute.position.subCell} ${brute.onBridge ? 'deck' : 'ground'} +${brute.tileElevation}` : '-',
        walker: `${cast.walker.tile.rx},${cast.walker.tile.ry} sub${cast.walker.position.subCell}`
            + ` ${cast.walker.onBridge ? 'deck' : 'ground'}`,
        sameSubCell: !!brute && cast.walker.tile === tile && brute.position.subCell === cast.walker.position.subCell,
    };
};

export async function run({ page, expect, table, section, log, sample, config }) {
    const phases = [];
    const phase = async (name) => {
        const tick = await readTick(page);
        phases.push({ phase: name, tick, seconds: seconds(tick) });
        return tick;
    };
    try {
        const mapName = await page.evaluate(() => window.__ra2debug.game.gameOpts.mapName);
        expect(mapName.toLowerCase() === map, `the skirmish is on ${map}`, { mapName });
        expect(config.gameSpeed === GAME_SPEED,
            `the sim runs at speed ${GAME_SPEED} (${TICKS_PER_SECOND} ticks/s), the speed network games use`,
            { gameSpeed: config.gameSpeed });
        await phase('map up');

        section('the ground: a mid-span low-bridge cell over water');
        const geometry = await findLowBridgeCell(page);
        expect(!geometry.error, 'the map has a flat low-bridge cell with span cells on both sides', geometry);
        log(`  geometry ${JSON.stringify(geometry)}`);
        await page.evaluate((at) => {
            window.__e2eLowBridgeCell = at;
        }, geometry.cell);

        const walker = await stageWalker(page, geometry.before);
        log(`  walker ${JSON.stringify(walker)}`);
        await labelBodies(page, { walker: 'GI walking the low bridge' });
        await castSelect(page, ['walker']);
        const reveal = await revealCast(page, ['walker'], { extraTiles: [geometry.cell, geometry.after] });
        expect(reveal.clear, 'the walker and both cells he crosses are out of the shroud', reveal);
        const framed = await frameCast(page, ['walker'], { extraTiles: [geometry.cell, geometry.after] });
        expect(framed.visible && framed.shrouded.length === 0, 'the span is on screen', framed);
        await markAction(page, {
            caption: 'low-bridge-on-ground | AC-19\nA GI is ordered onto a LOW bridge over water',
        });
        await phase('framed');

        // ------------------------------------------------------------ AC-19
        section('AC-19: the GI walks onto the low bridge');
        await orderUnitsAtTile(page, [walker.id], OrderType.Move, geometry.cell);
        const walking = await sample(page, walkerState, {
            every: POLL_MS,
            times: (ARRIVE_TIMEOUT_SECONDS * 1000) / POLL_MS,
            until: (row) => row.cell === `${geometry.cell.rx},${geometry.cell.ry}` && !row.moving,
        });
        table('  the walker on his way', walking,
            ['t', 'tick', 'cell', 'moving', 'onBridge', 'tileElevation', 'zone', 'subCell', 'cellLand', 'cellBridgeLayer']);
        const arrived = walking[walking.length - 1];
        await phase('walker arrived');
        expect(arrived.cell === `${geometry.cell.rx},${geometry.cell.ry}` && !arrived.moving,
            `the GI reached the low-bridge cell within ${ARRIVE_TIMEOUT_SECONDS} s`, arrived);
        await caption(page, 'low-bridge-on-ground | AC-19\n'
            + 'he stands on the GROUND layer: a low bridge is the ground of its cell, as in retail');
        expect(!arrived.onBridge && arrived.tileElevation === 0,
            'AC-19: the engine put the GI on the ground layer of the low bridge -- onBridge'
            + ` ${arrived.onBridge}, elevation ${arrived.tileElevation}`, arrived);
        expect(arrived.cellBridgeLayer === 'none',
            'AC-19: the low-bridge cell has no separate bridge layer', arrived);
        await page.waitForTimeout(1500);

        // ------------------------------------------------------------ AC-20
        section('AC-20: a Brute is due in the same cell while the GI stands where it lands');
        // A fresh Brute lands on the cell's centre (sub-cell 0). Holding the
        // walker there is the overlap the old engine could not see.
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            cast.walker.position.subCell = 0;
        });
        await castFreeze(page, 'walker');
        const victim = await stageVictim(page, geometry.cell);
        expect(!victim.error && victim.warheadInfDeath === 9,
            'an enemy GI stands in the same cell; the Mutator warhead carries InfDeath=9', victim);
        log(`  victim ${JSON.stringify(victim)}`);
        await castFreeze(page, 'victim');
        await labelBodies(page, { victim: 'enemy GI to be mutated' });
        await caption(page, 'low-bridge-on-ground | AC-20\n'
            + 'the enemy GI is mutated; the Brute must not land on the GI standing in the middle');
        await page.waitForTimeout(1000);
        const bruteName = await page.evaluate(() => window.__ra2debug.game.rules.general.animToInfantry[0]);
        await page.evaluate(([name, at]) => {
            const cast = window.__e2eCast;
            cast.bruteName = name;
            cast.cell = cast.game.map.tiles.getByMapCoords(at.rx, at.ry);
        }, [bruteName, geometry.cell]);
        const shot = await mutateVictim(page);
        log(`  the Mutator warhead hit the victim on tick ${shot.tick} (destroyed: ${shot.victimDestroyed})`);
        expect(shot.victimDestroyed, 'the enemy GI died to the InfDeath=9 warhead', shot);
        const holding = await sample(page, cellState, {
            every: POLL_MS,
            times: (HOLD_SECONDS * 1000) / POLL_MS,
            until: (row) => row.brute !== '-',
        });
        table(`  the cell for ${HOLD_SECONDS} s after the kill, GI holding the centre`, holding,
            ['t', 'tick', 'brute', 'walker', 'sameSubCell']);
        const held = holding[holding.length - 1];
        await phase('hold watched');
        expect(held.brute === '-',
            `AC-20: no Brute landed on the GI for ${HOLD_SECONDS} s (${HOLD_SECONDS * TICKS_PER_SECOND} ticks):`
            + ' the placement sees a man on a low bridge, because he is on the ground', held);

        // ------------------------------------------------------------ AC-21
        section('AC-21: the GI steps off, the Brute lands');
        await caption(page, 'low-bridge-on-ground | AC-21\n'
            + 'the GI steps off: now the Brute lands, on the ground layer too');
        await page.evaluate(() => {
            const walker = window.__e2eCast.walker;
            walker.moveTrait?.setDisabled(false);
            walker.attackTrait?.setDisabled(false);
        });
        await orderUnitsAtTile(page, [walker.id], OrderType.Move, geometry.after);
        const landing = await sample(page, cellState, {
            every: POLL_MS,
            times: (BRUTE_TIMEOUT_SECONDS * 1000) / POLL_MS,
            until: (row) => row.brute !== '-',
        });
        table('  the cell after the GI left', landing, ['t', 'tick', 'brute', 'walker', 'sameSubCell']);
        const landed = await page.evaluate(() => {
            const cast = window.__e2eCast;
            const brute = cast.brute;
            if (!brute) return null;
            return {
                id: brute.id, owner: brute.owner.name, tick: cast.bruteTick,
                onBridge: !!brute.onBridge, tileElevation: brute.tileElevation, zone: brute.zone,
            };
        });
        await phase('brute landed');
        expect(!!landed, `AC-21: the Brute landed within ${BRUTE_TIMEOUT_SECONDS} s of the GI stepping off`,
            { last: landing[landing.length - 1] });
        await labelBodies(page, { brute: 'Brute (mutated enemy GI)' });
        log(`  brute ${JSON.stringify(landed)} (${landed.tick - shot.tick} ticks = ${seconds(landed.tick - shot.tick)} s`
            + ' after the kill)');
        expect(!landed.onBridge && landed.tileElevation === 0,
            'AC-21: the Brute stands on the ground layer of the low bridge, like the GI did', landed);
        await page.waitForTimeout(2500);
    } finally {
        table('  phases (speed 6 = 60 ticks/s)', phases, ['phase', 'tick', 'seconds']);
        await labelsOff(page).catch((error) => log(`  (could not remove the body labels: ${error})`));
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            if (!cast) return;
            for (const key of ['walker', 'victim', 'brute']) {
                const unit = cast[key];
                if (!unit || unit.isDisposed) continue;
                if (unit.isSpawned) cast.game.unspawnObject(unit);
                unit.dispose();
            }
        }).catch((error) => log(`  (could not despawn the cast: ${error})`));
    }
}
