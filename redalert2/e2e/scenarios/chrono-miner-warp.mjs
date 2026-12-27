// The Chrono Miner's way home, in the running game (task yr-harvester-retail-gaps-chrono-miner,
// yr-port 5.5ah). One scene, one miner:
//
//   act 1  5.5ah AC-6        the miner fills up on a planted cell and is on the pad on its
//                            next cell change: it drives no cell of the way. Emptied, it
//                            drives back, one cell at a time.
//   act 2  5.5ah AC-2, AC-3  a tank stands on the pad: the miner warps to a waiting cell off
//                            the pad's exits and stands there
//          5.5ah AC-1        the tank goes: the miner warps from there onto the pad
//
// The unit tests (src/test/game/HarvesterUnloadQueue.test.ts, "5.5ah") pin the logic on a
// stub map. The page logs every cell change of the miner per TICK (installTickHook), so a
// driven cell cannot slip between two polls. Ticks at game speed 6 are 1/60 s.
import {
    ObjectType, OrderType, HarvesterStatus, LandType,
    caption, markAction, revealCast, frameCast, spawnOnTile, orFail,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import {
    installTickHook, untilTick, plantOre, clearOre, findOpenCell, withOreIds, FRAME_PADDINGS,
} from '../lib/slaveMiner.mjs';
import { BuildStatus } from '../../src/game/gameobject/BuildStatus.ts';

export const map = 'bayopigs.map';

export const staging = { free: 'The blocked warp test requires an MTNK inside the refinery foundation on its exact unloading pad.' };

export const description =
    'Chrono Miner (5.5ah): full, it warps from the ore onto the pad and drives back (AC-6); a blocked '
    + 'pad sends it to a waiting cell off the exits, where it stands (AC-2, AC-3); freed, it warps on (AC-1)';

const REFINERY = 'GAREFN';
const MINER = 'CMIN';
const BLOCKER = 'MTNK';
const REFINERY_OFFSETS = [[-6, 0], [-6, 2], [-7, -1], [-5, 3], [-8, 1], [-6, -3]];
/** Cells from the pad tried for the ore cell: past HarvesterTooFarDistance=5. */
const ORE_OFFSETS = [[8, 0], [8, 1], [8, -1], [7, 2], [7, -2], [9, 0], [7, 0], [0, 8], [1, 8], [-1, 8], [0, -8]];
const CLEAR_RADIUS = 60;
/** How long act 2 watches the miner stand: four re-asks of 15 ticks. */
const HOLD_TICKS = 60;
/** The freed pad is taken on the next re-ask. */
const REASK_TICKS = 15;

const CAPTIONS = {
    act1: '5.5ah AC-6 -- a full Chrono Miner warps from the ore onto the refinery pad\n'
        + 'then drives back to the ore on its tracks',
    act2: '5.5ah AC-2, AC-3 -- a tank blocks the pad\n'
        + 'the miner warps to a waiting cell off the pad exits and stands there',
    act3: '5.5ah AC-1 -- the pad is free again\nthe miner warps from the waiting cell onto the pad',
};
const same = (a, b) => a.rx === b.rx && a.ry === b.ry;
const step = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

const removeObjects = (page, name) => page.evaluate((wanted) => {
    const debug = window.__ra2debug;
    const removed = [];
    for (const object of debug.localPlayer.getOwnedObjects()) {
        if (object.isSpawned && object.name === wanted) {
            object.unitOrderTrait.cancelAllTasks();
            debug.game.unspawnObject(object);
            object.dispose?.();
            removed.push(object.id);
        }
    }
    return { removed, tick: debug.game.currentTick };
}, name);

const readRecord = (page) => page.evaluate(() => ({ ...window.__cm, tick: window.__ra2debug.game.currentTick }));

export async function run({ page, expect, table, section, log }) {
    const speed = await gameSpeedState(page);
    const secs = (ticks) => `${(ticks / speed.ticksPerSecond).toFixed(2)} s`;
    log(`  game speed ${speed.speed} (lobby ${speed.lobbySpeed}): ${speed.ticksPerSecond} ticks/s`);
    expect(speed.lobbySpeed === 6, 'the skirmish runs at game speed 6 (network speed)', speed);

    section('staging: a refinery, one planted ore cell eight cells from its pad');
    const home = await page.evaluate(() => {
        const anchor = window.__ra2debug.localPlayer.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned);
        return { rx: anchor.tile.rx, ry: anchor.tile.ry };
    });
    let refinery = null;
    for (const [dx, dy] of REFINERY_OFFSETS) {
        const spawned = await spawnOnTile(page, REFINERY, ObjectType.Building, { rx: home.rx + dx, ry: home.ry + dy });
        if (spawned.error) { log(`  ${REFINERY} at +${dx},${dy} refused: ${spawned.error}`); continue; }
        refinery = spawned;
        break;
    }
    expect(refinery !== null, `a ${REFINERY} could be placed near the MCV`, { home });
    const geometry = await page.evaluate((id) => {
        const game = window.__ra2debug.game;
        const object = game.getObjectById(id);
        window.__e2eCast = { game, refinery: object };
        const { width, height } = object.getFoundation();
        return { tile: { rx: object.tile.rx, ry: object.tile.ry }, width, height,
            pad: { rx: object.tile.rx + width - 1, ry: object.tile.ry + Math.floor(height / 2) } };
    }, refinery.id);
    const { pad } = geometry;
    for (let poll = 0; poll < 120; poll++) {
        if (await page.evaluate(() => window.__e2eCast.refinery.buildStatus) === BuildStatus.Ready) break;
        await page.waitForTimeout(250);
    }
    await untilTick(page, 2);
    log(`  pad ${pad.rx},${pad.ry}; free miners removed: ${JSON.stringify(await removeObjects(page, MINER))}`);

    const cell = orFail(await findOpenCell(page, ORE_OFFSETS.map(([dx, dy]) => ({ rx: pad.rx + dx, ry: pad.ry + dy })),
        [LandType.Clear, LandType.Road, LandType.Rough]), 'find a bare cell for the ore');
    await clearOre(page, { centre: cell, radius: CLEAR_RADIUS, keep: [], tiberium: LandType.Tiberium });
    const oreCell = await page.evaluate(([rx, ry]) => {
        const tile = window.__ra2debug.game.map.tiles.getByMapCoords(rx, ry);
        return { rx, ry, dx: tile.dx, dy: tile.dy };
    }, [cell.rx, cell.ry]);
    const planted = await plantOre(page, withOreIds([oreCell]), ObjectType.Overlay);
    expect(planted.ore === 1, 'the ore cell took its overlay', planted);

    await installTickHook(page);
    await page.evaluate((unloading) => {
        const game = window.__ra2debug.game;
        window.__cm = { minerId: null, cells: [], unloadTicks: [] };
        let status = null;
        window.__e2eTickHooks.push((tick) => {
            const miner = window.__cm.minerId === null ? null : game.getObjectById(window.__cm.minerId);
            if (!miner?.isSpawned) return;
            const last = window.__cm.cells.at(-1);
            if (!last || last.rx !== miner.tile.rx || last.ry !== miner.tile.ry) {
                window.__cm.cells.push({ tick, rx: miner.tile.rx, ry: miner.tile.ry });
            }
            if (miner.harvesterTrait.status !== status) {
                status = miner.harvesterTrait.status;
                if (status === unloading) window.__cm.unloadTicks.push(tick);
            }
        });
    }, HarvesterStatus.Unloading);

    section('framing');
    const extraTiles = [cell, { rx: geometry.tile.rx - 1, ry: geometry.tile.ry - 3 },
        { rx: pad.rx + 6, ry: pad.ry + 6 }, { rx: pad.rx + 6, ry: pad.ry - 5 }];
    const revealed = await revealCast(page, null, { extraTiles });
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, null, { padding, extraTiles });
        if (framed.visible) break;
    }
    expect(revealed.clear, 'the refinery and the ore cell are out of the shroud', revealed.shrouded);
    expect(framed.visible, 'the refinery and the ore cell are on screen', framed);
    await markAction(page, { caption: CAPTIONS.act1 });

    section('act 1 -- 5.5ah AC-6: full on the ore, then on the pad');
    const miner = orFail(await spawnOnTile(page, MINER, ObjectType.Vehicle, cell), `spawn ${MINER}`);
    await page.evaluate((id) => {
        const object = window.__ra2debug.game.getObjectById(id);
        window.__e2eCast.miner = object;
        // Two bales short of full: it takes them here and starts home by itself.
        object.harvesterTrait.ore = object.rules.storage - 2;
        window.__cm.minerId = id;
    }, miner.id);
    await untilTick(page, 1500, { pollMs: 100, each: async () => {
        const { cells } = await readRecord(page);
        // Back on the ore: act 2 needs it outside the ring of waiting cells, where it would just stand.
        return cells.length > 2 && same(cells.at(-1), cell);
    } });
    const first = await readRecord(page);
    table('act 1 cells', first.cells, ['tick', 'rx', 'ry']);
    expect(first.cells.length > 1 && same(first.cells[0], cell) && same(first.cells[1], pad),
        '5.5ah AC-6 the first cell the miner enters after the ore is the pad', first.cells.slice(0, 3));
    expect(first.unloadTicks.length === 1, '5.5ah AC-6 it unloads there', first.unloadTicks);
    const back = first.cells.slice(1);
    expect(back.length >= 4 && back.slice(1).every((row, i) => step(row, back[i]) === 1),
        '5.5ah AC-6 the way back is driven cell by cell', back);

    section('act 2 -- 5.5ah AC-2, AC-3: a tank on the pad');
    await caption(page, CAPTIONS.act2);
    const tank = orFail(await spawnOnTile(page, BLOCKER, ObjectType.Vehicle, pad), `spawn ${BLOCKER} on the pad`);
    const from = await page.evaluate(([dock, id]) => {
        const debug = window.__ra2debug;
        const { miner: unit, refinery: target } = window.__e2eCast;
        window.__e2eCast.tank = debug.game.getObjectById(id);
        unit.harvesterTrait.ore = unit.rules.storage;
        debug.actionsApi.orderUnits([unit.id], dock, target.id);
        return window.__cm.cells.length;
    }, [OrderType.Dock, tank.id]);
    const isWarp = (cells, i) => i > 0 && step(cells[i], cells[i - 1]) > 1;
    const warpAfter = (cells, start) => cells.findIndex((_, i) => i >= start && isWarp(cells, i));
    await untilTick(page, 600, { pollMs: 50, each: async () => warpAfter((await readRecord(page)).cells, from) >= 0 });
    await untilTick(page, HOLD_TICKS);
    const held = await readRecord(page);
    const landedAt = warpAfter(held.cells, from);
    const landed = held.cells[landedAt];
    const tankTile = await page.evaluate(() => {
        const { tile } = window.__e2eCast.tank;
        return { rx: tile.rx, ry: tile.ry };
    });
    log(`  landed ${JSON.stringify(landed)}, tank ${JSON.stringify(tankTile)}, now tick ${held.tick}`);
    expect(same(tankTile, pad), 'the tank stands on the pad throughout', tankTile);
    expect(landed && step(landed, pad) > 1 && Math.hypot(landed.rx - pad.rx, landed.ry - pad.ry) <= 5,
        '5.5ah AC-2 the miner warps to a cell within 5 of the pad and off its exits', { landed, pad });
    expect(landed && held.cells.length === landedAt + 1 && held.tick - landed.tick >= HOLD_TICKS,
        `5.5ah AC-3 it stands there for ${HOLD_TICKS} ticks (${secs(HOLD_TICKS)})`, held.cells.slice(landedAt));

    section('act 3 -- 5.5ah AC-1: the pad is free');
    await caption(page, CAPTIONS.act3);
    const freed = await removeObjects(page, BLOCKER);
    await untilTick(page, 200, { pollMs: 50, each: async () => (await readRecord(page)).unloadTicks.length > 1 });
    const last = await readRecord(page);
    const onPad = last.cells[landedAt + 1];
    log(`  freed at tick ${freed.tick}, on the pad ${JSON.stringify(onPad)}, unloading ${JSON.stringify(last.unloadTicks)}`);
    expect(onPad && same(onPad, pad) && onPad.tick - freed.tick <= REASK_TICKS + 1,
        `5.5ah AC-1 it warps onto the pad within ${REASK_TICKS + 1} ticks (${secs(REASK_TICKS + 1)})`, { freed, onPad });
    expect(last.unloadTicks.length > 1, '5.5ah AC-1 it unloads', last.unloadTicks);
    await page.waitForTimeout(1500);
}
