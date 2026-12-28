// A Robot Tank without its Robot Control Center (robot-tank-shutdown AC-1, AC-2,
// AC-5, AC-8, AC-9, AC-10, AC-11, AC-13). Grouped: one shoreline, one view.
//
// Retail: the house deactivates every Robot Tank in the frame it loses its last
// working centre (TechnoClass::Deactivate 0x70FC90). The hover locomotor then
// spins the hull by 20..30 facings of 256 a frame, one less each frame
// (Power_Off 0x516BF0, the tail of Process 0x514310), while the tank sinks to
// the floor. A tank whose spin ends over water is dropped as a bomb and dies
// (0x5F4160). The deactivation and the Magnetron's hold are separate flags
// (+0x1C8 and +0x6AD).
//
//   phase 1  tank `held` hangs under our own Magnetron, tank `water` hovers over
//            water, tank `land` over ground. The centre is sold: `water` and
//            `land` go offline and spin, `water` dies, `land` lives, `held` does
//            not spin.
//   phase 2  the Magnetron lets `held` go: it lands offline and ignores a Move.
//   phase 3  the Magnetron lifts the offline tank `land`, a new centre comes up
//            meanwhile, and the landed tank drives again.
//
// The page records every tank after every sim tick, so no number depends on
// wall time.
import {
    LandType, ObjectType, OrderType, caption, castAttack, castSelect, castStop, frameCast, markAction, orFail,
    orderUnits, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Robot Tanks without a Control Center: offline at once, a decaying spin, death over water, and no mix-up with a Magnetron lift';
/** Bay of Pigs: a shoreline within reach of every start. E2E_MAP overrides. */
export const map = 'bayopigs.map';

const FULL_SPIN = { min: 20, max: 30 };
const DEGREES_PER_FACING = 360 / 256;
/** The centre is gone from the count in the tick of the sale or in the next one. */
const OFFLINE_TICKS = 2;
const SPIN_TICKS = 120;
const LIFT_TICKS = 900;
const LAND_TICKS = 900;
const DRIVE_TICKS = 400;
const STILL_TICKS = 120;

/** Find the shoreline and spawn the cast on it, inside one evaluate. */
export const stage = (page) => page.evaluate(([WATER, BUILDING, VEHICLE]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const { map } = game;
    const anchor = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) return { error: 'the local player owns no spawned unit' };
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const at = (rx, ry) => map.tiles.getByMapCoords(rx, ry);
    const free = (tile) => !!tile && map.mapBounds.isWithinBounds(tile) && !map.tileOccupation.getObjectsOnTile(tile).length;
    const ring = (tile, test) => {
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const cell = at(tile.rx + dx, tile.ry + dy);
                if (!free(cell) || !test(cell)) return false;
            }
        }
        return true;
    };
    const flat = (tile) => tile.landType !== WATER && tile.rampType === 0
        && map.terrain.getPassableSpeed(tile, hover, false, false) > 0;
    const level = (tile) => ring(tile, (cell) => flat(cell) && cell.z === tile.z);
    const worker = game.getConstructionWorker(me);
    const fits = (name, tile) => {
        try {
            return worker.canPlaceAt(name, tile, { normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true });
        } catch { return false; } // off the map: not a site
    };
    const hover = game.rules.getObject('ROBO', VEHICLE).speedType;
    const beam = game.rules.getWeapon(game.rules.getObject('TELE', VEHICLE).primary);
    const all = map.tiles.getAll().filter((tile) => map.mapBounds.isWithinBounds(tile));
    const waters = all.filter((tile) => tile.landType === WATER && ring(tile, (cell) => cell.landType === WATER))
        .sort((a, b) => cheb(a, anchor.tile) - cheb(b, anchor.tile));
    for (const water of waters.filter((_, i) => i % 7 === 0).slice(0, 300)) {
        const near = all.filter((tile) => tile.landType !== WATER && cheb(tile, water) <= 14);
        const open = near.filter((tile) => cheb(tile, water) <= 9 && level(tile));
        const sites = near;
        for (const lifter of open) {
            const inBeam = open.filter((tile) => cheb(tile, lifter) >= Math.max(beam.minimumRange, 5)
                && cheb(tile, lifter) <= beam.range - 1);
            for (const held of inBeam) {
                const land = inBeam.find((tile) => cheb(tile, held) >= 3);
                if (!land) continue;
                const units = [water, lifter, held, land];
                const clear = (tile, others) => others.every((other) => cheb(tile, other) >= 4);
                const centre = sites.find((tile) => clear(tile, units) && fits('GAROBO', tile));
                if (!centre) continue;
                const power = sites.find((tile) => clear(tile, [...units, centre]) && fits('GAPOWR', tile));
                if (!power) continue;
                const building = (name, tile) => {
                    const object = game.createObject(BUILDING, name);
                    game.changeObjectOwner(object, me);
                    game.spawnObject(object, tile);
                    return object;
                };
                const vehicle = (name, tile) => {
                    const object = game.createUnitForPlayer(game.rules.getObject(name, VEHICLE), me);
                    game.spawnObject(object, tile);
                    return object;
                };
                window.__e2eCast = {
                    game, power: building('GAPOWR', power), centre: building('GAROBO', centre),
                    lifter: vehicle('TELE', lifter),
                };
                window.__rts = {
                    centreSite: { rx: centre.rx, ry: centre.ry },
                    // A tank that appears before the centre works goes offline at once, and the one over water sinks.
                    spawnTanks() {
                        Object.assign(window.__e2eCast, { held: vehicle('ROBO', held), water: vehicle('ROBO', water), land: vehicle('ROBO', land) });
                    },
                };
                const row = (tile) => [tile.rx, tile.ry];
                return { water: row(water), lifter: row(lifter), held: row(held), land: row(land), centre: row(centre), power: row(power), beam: [beam.minimumRange, beam.range] };
            }
        }
    }
    return { error: `no shoreline fits the cast (${waters.length} open water cells)` };
}, [LandType.Water, ObjectType.Building, ObjectType.Vehicle]);

/** Record the three tanks after every sim tick until `stop` says so or `max` ticks pass; `act` runs first, in the page. */
const record = (page, act, stop, max) => page.evaluate(async ([action, until, limit]) => {
    const cast = window.__e2eCast;
    const { game } = cast;
    const read = () => Object.fromEntries(['held', 'water', 'land'].map((key) => {
        const unit = cast[key];
        return [key, {
            offline: !!unit.robotControlTrait?.isOffline(), dead: !!unit.isDestroyed, facing: unit.direction,
            elev: unit.position.tileElevation, up: !!unit.magnetizedTrait?.isActive(), at: [unit.tile.rx, unit.tile.ry],
        }];
    }));
    const rows = [{ tick: game.currentTick, ...read() }];
    const start = game.currentTick;
    let finished = false;
    let timedOut = false;
    const realUpdate = game.update;
    const conditions = {
        heldUp: (row) => row.held.up && row.held.elev > 2,
        landUp: (row) => row.land.up && row.land.elev > 2,
        heldDown: (row) => !row.held.up,
        landDown: (row) => !row.land.up,
        never: () => false,
    };
    game.update = function (...args) {
        const result = realUpdate.apply(this, args);
        if (!finished) {
            const row = { tick: game.currentTick, ...read() };
            rows.push(row);
            timedOut = game.currentTick - start >= limit;
            finished = timedOut || conditions[until](row);
        }
        return result;
    };
    if (action === 'sell') window.__ra2debug.actionsApi.sellObject(cast.centre.id);
    if (action === 'build') {
        const object = game.createObject(2 /* ObjectType.Building */, 'GAROBO');
        game.changeObjectOwner(object, window.__ra2debug.localPlayer);
        game.spawnObject(object, game.map.tiles.getByMapCoords(window.__rts.centreSite.rx, window.__rts.centreSite.ry));
        cast.centre = object;
    }
    try {
        while (!finished) await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
        game.update = realUpdate;
    }
    return { rows, timedOut };
}, [act, stop, max]);

const turn = (from, to) => ((to - from + 540) % 360) - 180;

/** The hull turns of `key`, in facings of 256, from the tick it went offline. */
function spinOf(rows, key) {
    const from = rows.findIndex((row) => row[key].offline);
    if (from < 1) return { from, turns: [] };
    const turns = [];
    for (let i = from; i < rows.length && !rows[i][key].dead; i++) {
        turns.push(Math.round(turn(rows[i - 1][key].facing, rows[i][key].facing) / DEGREES_PER_FACING));
    }
    while (turns.length && turns.at(-1) === 0) turns.pop();
    while (turns.length && turns[0] === 0) turns.shift();
    return { from, turns };
}

export async function run({ page, config, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    section('the scene');
    const scene = orFail(await stage(page), 'staging the shoreline');
    log(`  ${JSON.stringify(scene)}`);
    await page.waitForFunction(() => [window.__e2eCast.centre, window.__e2eCast.power].every((b) => b.buildStatus === 1)
        && window.__e2eCast.centre.poweredTrait.isPoweredOn(), null, { timeout: 30_000 });
    await page.evaluate(() => window.__rts.spawnTanks());
    const revealed = await revealCast(page);
    const framed = await frameCast(page);
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen', framed);
    await page.waitForTimeout(1500); // the spring lifts the new tanks
    const ready = await page.evaluate(() => ['held', 'water', 'land'].map((key) => !window.__e2eCast[key].isDestroyed && !window.__e2eCast[key].robotControlTrait.isOffline()));
    expect(ready.every(Boolean), 'all three tanks are online', ready);
    await castSelect(page, ['held', 'water', 'land']);
    await markAction(page, { caption: 'Robot Tanks and their Control Center\nAll three tanks are online; our Magnetron lifts one' });

    section('phase 1 - the centre is sold (AC-5, AC-8, AC-9, AC-10)');
    await castAttack(page, 'lifter', 'held');
    const lift = await record(page, null, 'heldUp', LIFT_TICKS);
    expect(!lift.timedOut, 'the Magnetron lifts the first tank', lift.rows.at(-1));
    await caption(page, 'The Control Center is sold: the tanks go offline and spin (AC-5, AC-8)\nThe one over water sinks (AC-9), the one on land lives (AC-10)');
    const sold = await record(page, 'sell', 'never', SPIN_TICKS);
    const water = spinOf(sold.rows, 'water');
    const land = spinOf(sold.rows, 'land');
    const held = spinOf(sold.rows, 'held');
    table('  hull turns in facings of 256, by tick after the shutdown',
        Array.from({ length: Math.max(water.turns.length, land.turns.length) }, (_, i) => ({ tick: i, water: water.turns[i] ?? '-', land: land.turns[i] ?? '-' })),
        ['tick', 'water', 'land']);
    for (const [name, spin] of [['water', water], ['land', land]]) {
        const size = spin.turns.map(Math.abs);
        expect(spin.from > 0 && spin.from <= OFFLINE_TICKS + 1, `AC-5: tank "${name}" is offline within ${OFFLINE_TICKS} ticks of the sale`, spin.from);
        expect(size[0] >= FULL_SPIN.min && size[0] <= FULL_SPIN.max, `AC-8: tank "${name}" starts to spin by 20 to 30 facings`, spin.turns.slice(0, 5));
        expect(size.every((value, i) => i === 0 || size[i - 1] - value === 1), `AC-8: the spin of tank "${name}" loses one facing a tick`, spin.turns);
    }
    const death = sold.rows.findIndex((row) => row.water.dead);
    log(`  the tank over water died ${death - water.from} ticks after its shutdown`);
    expect(death > 0, 'AC-9: the tank over water is destroyed', sold.rows.at(-1).water);
    // SPIN_TICKS after the sale the wreck is still on its 3 s way down.
    const hull = () => page.evaluate(() => {
        const wreck = window.__ra2debug.renderableManager.getRenderableByGameObject(window.__e2eCast.water);
        return wreck ? { y: wreck.mainObj.position.y, visible: wreck.mainObj.visible } : null;
    });
    const sinking = await hull();
    expect(sinking && sinking.y < 0, 'AC-13: the wreck goes down', sinking);
    expect(!sold.rows.at(-1).land.dead, 'AC-10: the tank over land lives', sold.rows.at(-1).land);
    expect(held.turns.length === 0, 'AC-11: the lifted tank does not spin', held.turns);

    section('phase 2 - the lifted tank lands without a centre (AC-2)');
    await caption(page, 'The Magnetron drops its tank while the Center is gone (AC-2)\nIt stays offline and ignores the Move order');
    await castStop(page, 'lifter');
    const down = await record(page, null, 'heldDown', LAND_TICKS);
    expect(!down.timedOut, 'the first tank lands', down.rows.at(-1).held);
    const ids = await page.evaluate(() => ({ held: window.__e2eCast.held.id, land: window.__e2eCast.land.id }));
    const heldAt = down.rows.at(-1).held.at;
    await orderUnits(page, [ids.held], OrderType.Move, scene.held[0], scene.held[1]);
    const still = await record(page, null, 'never', STILL_TICKS);
    const stuck = still.rows.at(-1).held;
    expect(stuck.offline && !stuck.dead && stuck.at.join() === heldAt.join(), 'AC-2: the landed tank is offline and does not move', { heldAt, stuck });

    await page.waitForTimeout(2000);
    const wreck = await hull();
    expect(wreck === null, 'AC-13: the sunken wreck is off the map', wreck);

    section('phase 3 - the centre returns during a lift (AC-1)');
    await caption(page, 'The Magnetron lifts the offline tank, a new Center comes up meanwhile (AC-1)\nAfter the drop the tank drives again');
    await castAttack(page, 'lifter', 'land');
    const second = await record(page, null, 'landUp', LIFT_TICKS);
    expect(!second.timedOut && second.rows.at(-1).land.offline, 'the Magnetron lifts the offline tank', second.rows.at(-1).land);
    const rebuilt = await record(page, 'build', 'landDown', LAND_TICKS);
    const online = rebuilt.rows.findIndex((row) => !row.land.offline);
    log(`  the new centre worked after ${online} ticks, the tank landed after ${rebuilt.rows.length - 1}`);
    expect(online > 0 && rebuilt.rows[online].land.up, 'the tank comes back online while it hangs', rebuilt.rows[online]?.land);
    await castStop(page, 'lifter'); // else the forced attack lifts the tank again
    const landAt = rebuilt.rows.at(-1).land.at;
    await orderUnits(page, [ids.land], OrderType.Move, scene.land[0], scene.land[1]);
    const drive = await record(page, null, 'never', DRIVE_TICKS);
    const arrived = drive.rows.at(-1).land;
    expect(arrived.at.join() === scene.land.join(), 'AC-1: the landed tank drives back to its cell', { from: landAt, to: scene.land, arrived });
    expect(drive.rows.at(-1).held.offline === false, 'the other tank is online again too', drive.rows.at(-1).held);

    await caption(page, 'Done: one tank sank, two are back in service');
}
