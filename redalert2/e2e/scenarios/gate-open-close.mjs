// The Allied gate (GAGATE_A) live, task gate-open-close (yr-port 3.5b),
// spec kflow/specs/gates.md (SPEC-GATE-1..13). Grouped: one map, two walled
// pens side by side, each closed off by a gate, so the gate is the only way
// out of the pen.
//
// Scene A -- the player's own gate. The player's AMCV inside the pen is
//   ordered to a cell beyond the gate. It asks the gate to open, waits, drives
//   through, and the gate closes about GateCloseDelay after the cells clear.
//   AC-25 the gate is open before the AMCV enters a foundation cell.
//   AC-26 the AMCV reaches the far side.
//   AC-27 the door starts to close 170..220 ticks after the cells clear
//         (derived range 178..212: the 180-tick timer, restarted by the last
//         poll that saw the AMCV, plus up to two poll gaps of 14..16 ticks).
// Scene B -- an enemy's gate. The player's unarmed AMCV in the other pen is
//   ordered the same way. The gate's owner does not treat the player as an
//   ally, so the gate is never asked to open.
//   AC-28 the AMCV came within 2 cells of the gate and stays on the near side.
//   AC-29 the enemy gate stays in mission Guard the whole time.
//
// Retail (gamemd.exe 1.001): MakeTraversable 0x452540, Mission_Open 0x44E440,
// the door at TechnoClass+0x350 (Open 0x4A51F0, Close 0x4A5240), IsOpen
// 0x4525F0. GAGATE_A: DeployTime=.044 (39 ticks), GateCloseDelay=.2 (180
// ticks); [Open] Rate=.016 (14 ticks + Random(0, 2)).
//
// The numbers are read per game tick in the page: the probe wraps each gate's
// own tick (GateTrait's NotifyTick method) and records the transitions, so no
// count depends on the wall-clock polling.
//
// Run it at the speed network games use (6), through the lane wrapper:
//
//   E2E_GAME_SPEED=6 E2E_KEEP_GOING=1 python scripts/e2e/e2e-run.py gate-open-close -- bun run e2e gate-open-close
import {
    ObjectType, OrderType,
    spawnCast, spawnOnTile, orderUnits, orFail,
    markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState, toSkirmish } from '../lib/browser.mjs';

// Boots its own skirmish so the start position is pinned (an unpinned start is
// random, and the map-edge pan clamp then decides whether the frame holds).
export const boot = 'menu';
export const map = 'bayopigs.map';
const START_POS = 0;

export const description =
    'Gate: the own GAGATE_A opens for the own AMCV and closes behind it; an enemy GAGATE_A stays shut in Guard';

/** The block both pens stand in: 11 cells wide, 8 tall (destination row, gap, pens). */
const BLOCK_W = 11;
const BLOCK_H = 8;
/** Scene A uses columns 0..4 of the block, scene B columns 6..10; the gate row is 3. */
const PENS = { own: 0, enemy: 6 };
const GATE_ROW = 3;
const CAST_MAX_ZOOM = 1.5;
const POLL_MS = 200;
/** Give up on scene A after this many game ticks without the door finishing its close. */
const SCENE_A_LIMIT_TICKS = 1500;
/** How long scene B's AMCV is watched after its order. */
const SCENE_B_TICKS = 600;

/** Every cell of a pen whose block column is `x0`, as offsets in the block. */
function penCells(x0) {
    const gate = { dx: x0 + 1, dy: GATE_ROW };
    const walls = [];
    for (let dy = GATE_ROW; dy <= GATE_ROW + 4; dy++) {
        walls.push({ dx: x0, dy }, { dx: x0 + 4, dy });
    }
    for (let dx = x0 + 1; dx <= x0 + 3; dx++) walls.push({ dx, dy: GATE_ROW + 4 });
    return {
        gate,
        walls,
        start: { dx: x0 + 2, dy: GATE_ROW + 3 },
        destination: { dx: x0 + 2, dy: 0 },
    };
}

/**
 * A clear, flat block of BLOCK_W x BLOCK_H cells near the MCV: every cell
 * exists, holds no object, is passable for an AMCV and stands at the height of
 * the first one with no ramp. Searched ring by ring outward from the MCV.
 */
const findBlock = (page) => page.evaluate(([w, h]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const mcv = debug.localPlayer.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!mcv) return { error: 'the local player owns no spawned unit' };
    const speedType = game.rules.getObject('AMCV', 7 /* ObjectType.Vehicle */).speedType;
    const fits = (bx, by) => {
        const first = game.map.tiles.getByMapCoords(bx, by);
        if (!first) return false;
        for (let dy = 0; dy < h; dy++) {
            for (let dx = 0; dx < w; dx++) {
                const tile = game.map.tiles.getByMapCoords(bx + dx, by + dy);
                if (!tile || tile.z !== first.z || tile.rampType !== 0) return false;
                if (game.map.getObjectsOnTile(tile).length) return false;
                if (!game.map.terrain.getPassableSpeed(tile, speedType, false, false)) return false;
            }
        }
        return true;
    };
    for (let ring = 1; ring <= 24; ring++) {
        for (let dy = -ring; dy <= ring; dy++) {
            for (let dx = -ring; dx <= ring; dx++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                const bx = mcv.tile.rx + dx - Math.floor(w / 2);
                const by = mcv.tile.ry + dy - Math.floor(h / 2);
                if (fits(bx, by)) return { rx: bx, ry: by, mcv: `${mcv.tile.rx},${mcv.tile.ry}` };
            }
        }
    }
    return { error: 'no clear flat 11x8 block within 24 cells of the MCV' };
}, [BLOCK_W, BLOCK_H]);

/** Put a spawned object into the page-side cast so frameCast and revealCast see it. */
const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    window.__e2eCast[name] = object;
    return { key: name, id: object.id, name: object.name, tile: `${object.tile.rx},${object.tile.ry}` };
}, [key, id]);

/**
 * Wrap each gate's own tick so every game tick records what the gate and its
 * AMCV did. The record keeps the first tick of each transition; the overlap
 * rule is GateTrait's (an object other than the gate whose own tile is a
 * foundation cell, not in the air, not an overlay or a smudge).
 */
const installWatch = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const game = window.__ra2debug.game;
    const records = {};
    const watch = (scene, gateKey, unitKey) => {
        const gate = cast[gateKey];
        const unit = cast[unitKey];
        const trait = gate.gateTrait;
        if (!trait) throw new Error(`${gateKey} has no gateTrait`);
        const tickKey = Object.getOwnPropertySymbols(Object.getPrototypeOf(trait))
            .find((symbol) => symbol.description === 'onTick');
        if (!tickKey) throw new Error(`${gateKey} has no tick handler`);
        const original = trait[tickKey];
        const cells = game.map.tileOccupation.calculateTilesForGameObject(gate.tile, gate);
        const gateRow = gate.tile.ry;
        const rec = {
            ticks: 0, firstTick: null, lastTick: null,
            request: null, open: null, enter: null, cleared: null, closeStart: null, closed: null, guardAgain: null,
            minCellDistance: null, crossedRow: null, nonGuardTicks: 0, events: [],
        };
        let overlap = false;
        let wasOpen = false;
        let lastMission = trait.debugGetState().mission;
        let lastClosing = false;
        trait[tickKey] = function (building, world) {
            original.call(this, building, world);
            const t = world.currentTick;
            const state = this.debugGetState();
            rec.ticks++;
            rec.firstTick ??= t;
            rec.lastTick = t;
            if (state.mission !== 5) rec.nonGuardTicks++;
            if (state.mission === 24 && lastMission !== 24 && rec.request === null) rec.request = t;
            if (state.mission === 5 && lastMission === 24 && rec.closeStart !== null) rec.guardAgain ??= t;
            lastMission = state.mission;
            const open = this.isOpen();
            if (open && !wasOpen) rec.open ??= t;
            wasOpen = open;
            const closing = this.isDoorClosing();
            if (closing && !lastClosing && rec.closeStart === null) rec.closeStart = t;
            lastClosing = closing;
            if (rec.closeStart !== null && this.isDoorClosed()) rec.closed ??= t;
            if (unit.isSpawned && unit.tile) {
                const onCell = cells.includes(unit.tile);
                if (onCell) rec.enter ??= t;
                const distance = Math.min(...cells.map((cell) =>
                    Math.max(Math.abs(cell.rx - unit.tile.rx), Math.abs(cell.ry - unit.tile.ry))));
                rec.minCellDistance = rec.minCellDistance === null ? distance : Math.min(rec.minCellDistance, distance);
                if (unit.tile.ry <= gateRow) rec.crossedRow ??= t;
            }
            const occupied = cells.some((cell) => game.map.getGroundObjectsOnTile(cell).some((obj) =>
                obj !== building && obj.tile === cell && obj.zone !== 1 /* ZoneType.Air */ && !obj.isOverlay() && !obj.isSmudge()));
            if (overlap && !occupied) {
                rec.cleared = t;
                rec.events.push(['cleared', t]);
            }
            if (!overlap && occupied) rec.events.push(['occupied', t]);
            overlap = occupied;
        };
        records[scene] = rec;
    };
    watch('own', 'ownGate', 'ownMover');
    watch('enemy', 'enemyGate', 'enemyMover');
    // AC-8 samples the rendered sprite independently of the door timer.
    const body = window.__ra2debug.renderableManager.getRenderableByGameObject(cast.ownGate).mainObj;
    const frames = records.own.frames = [];
    const sample = () => {
        const frame = body.getFrame();
        if (frames.at(-1) !== frame) frames.push(frame);
        window.__gateFrameRequest = requestAnimationFrame(sample);
    };
    sample();
    window.__gateRecords = records;
    return Object.keys(records);
});

const readRecords = (page) => page.evaluate(() => {
    const game = window.__ra2debug.game;
    const cast = window.__e2eCast;
    const unitAt = (key) => (cast[key].tile ? `${cast[key].tile.rx},${cast[key].tile.ry}` : '-');
    return {
        tick: game.currentTick,
        own: { ...window.__gateRecords.own, events: [...window.__gateRecords.own.events] },
        enemy: { ...window.__gateRecords.enemy, events: [...window.__gateRecords.enemy.events] },
        ownState: cast.ownGate.gateTrait.debugGetState(),
        enemyState: cast.enemyGate.gateTrait.debugGetState(),
        ownMover: unitAt('ownMover'),
        enemyMover: unitAt('enemyMover'),
    };
});

export async function run({ page, config, expect, table, section, log }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), START_POS);
    await toSkirmish(page, { map: config.map ?? map });

    const speed = await gameSpeedState(page);
    const ticksPerSecond = speed.ticksPerSecond;
    const secs = (ticks) => (ticks === null || ticks === undefined ? null : Number((ticks / ticksPerSecond).toFixed(2)));
    const tickSec = (ticks) => (ticks === null || ticks === undefined ? 'n/a' : `${ticks} ticks (${secs(ticks)} s)`);
    section('the speed the harness set');
    log(`  game speed ${config.gameSpeed} (tick multiplier ${speed.speed}, ${ticksPerSecond} ticks/s)`);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6 (60 ticks/s, multiplier 4)', speed);

    // ------------------------------------------------------------- the stage
    const block = orFail(await findBlock(page), 'find a clear block for the two pens');
    log(`  block ${BLOCK_W}x${BLOCK_H} at ${block.rx},${block.ry} (MCV at ${block.mcv})`);
    const at = (offset) => ({ rx: block.rx + offset.dx, ry: block.ry + offset.dy });
    const own = penCells(PENS.own);
    const enemy = penCells(PENS.enemy);

    const cast = await spawnCast(page, {
        ownMover: ['AMCV', ObjectType.Vehicle, own.start.dx, own.start.dy],
        enemyMover: ['AMCV', ObjectType.Vehicle, enemy.start.dx, enemy.start.dy],
    }, { anchor: { rx: block.rx, ry: block.ry } });
    log(`  cast ${JSON.stringify(cast)}`);

    const ownGate = orFail(await spawnOnTile(page, 'GAGATE_A', ObjectType.Building, at(own.gate)), 'spawn the own gate');
    const enemyGate = orFail(await spawnOnTile(page, 'GAGATE_A', ObjectType.Building, at(enemy.gate), { house: 'enemy' }),
        'spawn the enemy gate');
    await addToCast(page, 'ownGate', ownGate.id);
    await addToCast(page, 'enemyGate', enemyGate.id);
    log(`  own gate #${ownGate.id} of ${ownGate.house} at ${ownGate.tile.rx},${ownGate.tile.ry}; `
        + `enemy gate #${enemyGate.id} of ${enemyGate.house} at ${enemyGate.tile.rx},${enemyGate.tile.ry}`);

    const walls = [];
    for (const [index, cell] of [...own.walls, ...enemy.walls].entries()) {
        const wall = orFail(await spawnOnTile(page, 'GAWALL', ObjectType.Building, at(cell)), `spawn wall ${index}`);
        await addToCast(page, `wall${index}`, wall.id);
        walls.push(`${wall.tile.rx},${wall.tile.ry}`);
    }
    log(`  ${walls.length} wall sections: ${walls.join(' ')}`);

    // The destination row and the gap are ground nobody stands on yet: hand
    // the whole block in, so the frame and the reveal cover where the AMCV goes.
    const blockTiles = [];
    for (let dy = 0; dy < BLOCK_H; dy++) {
        for (let dx = 0; dx < BLOCK_W; dx++) blockTiles.push(at({ dx, dy }));
    }
    const revealed = await revealCast(page, null, { extraTiles: blockTiles });
    const framed = await frameCast(page, null, { extraTiles: blockTiles, maxZoom: CAST_MAX_ZOOM });
    log(`  revealed ${JSON.stringify(revealed)}`);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor and the whole block are out of the shroud', revealed);
    expect(framed.visible, 'every actor and the whole block are on screen', framed);
    await markAction(page, {
        caption: 'gate-open-close: two walled pens, each closed by a GAGATE_A\nleft: own gate (AC-25..27) - right: enemy gate (AC-28, AC-29) - speed 6',
    });

    await installWatch(page);
    const ids = await page.evaluate(() => ({ own: window.__e2eCast.ownMover.id, enemy: window.__e2eCast.enemyMover.id }));

    // ------------------------------------------------------------- scene A
    section('scene A: the own gate (AC-25, AC-26, AC-27)');
    await caption(page, 'gate-open-close - scene A: own AMCV asks its own gate to open\nAC-25: the gate opens before the AMCV enters its cells');
    const ownTarget = at(own.destination);
    await orderUnits(page, [ids.own], OrderType.Move, ownTarget.rx, ownTarget.ry);
    let phase = 'AC-25';
    let snapshot = await readRecords(page);
    const orderTick = snapshot.tick;
    const timeline = [];
    while ((snapshot.own.closed === null || snapshot.own.frames.at(-1) !== 0) && snapshot.tick - orderTick < SCENE_A_LIMIT_TICKS) {
        await page.waitForTimeout(POLL_MS);
        snapshot = await readRecords(page);
        timeline.push({
            tick: snapshot.tick, mover: snapshot.ownMover, mission: snapshot.ownState.mission, status: snapshot.ownState.status,
            doorMoving: snapshot.ownState.doorMoving, doorOpen: snapshot.ownState.doorOpen,
        });
        if (phase === 'AC-25' && snapshot.own.enter !== null) {
            phase = 'AC-26';
            await caption(page, 'gate-open-close - scene A: the gate is open\nAC-26: the own AMCV drives through to the far side');
        }
        if (phase === 'AC-26' && snapshot.own.cleared !== null) {
            phase = 'AC-27';
            await caption(page, 'gate-open-close - scene A: the gate cells are clear\nAC-27: the door starts to close 170..220 ticks later');
        }
    }
    table('  scene A, sampled', timeline.filter((_, index) => index % 3 === 0), ['tick', 'mover', 'mission', 'status', 'doorMoving', 'doorOpen']);
    const a = snapshot.own;
    log(`  order at tick ${orderTick}; request ${a.request}, open ${a.open}, enter ${a.enter}, cleared ${a.cleared}, `
        + `close start ${a.closeStart}; overlap events ${JSON.stringify(a.events)}`);
    log(`  door run: ${tickSec(a.open !== null && a.request !== null ? a.open - a.request : null)} (DeployTime .044 -> 39)`);
    log(`  open -> enter: ${tickSec(a.open !== null && a.enter !== null ? a.enter - a.open : null)}`);
    const closeDelay = a.closeStart !== null && a.cleared !== null ? a.closeStart - a.cleared : null;
    log(`  cleared -> close start: ${tickSec(closeDelay)} (window 170..220, derived 178..212)`);

    // Let the door finish closing and the AMCV settle before the AC-26 read.
    await page.waitForTimeout(1000);
    await page.evaluate(() => cancelAnimationFrame(window.__gateFrameRequest));
    const afterA = await readRecords(page);
    log(`  own AMCV at ${afterA.ownMover} (destination ${ownTarget.rx},${ownTarget.ry}); `
        + `door closed at ${afterA.own.closed}, Guard again at ${afterA.own.guardAgain}`);

    // ------------------------------------------------------------- scene B
    section('scene B: the enemy gate (AC-28, AC-29)');
    await caption(page, 'gate-open-close - scene B: own AMCV meets an enemy gate\nAC-28: the AMCV stays on the near side - AC-29: the enemy gate stays in Guard');
    const enemyTarget = at(enemy.destination);
    await orderUnits(page, [ids.enemy], OrderType.Move, enemyTarget.rx, enemyTarget.ry);
    const startB = (await readRecords(page)).tick;
    let b = await readRecords(page);
    const timelineB = [];
    while (b.tick - startB < SCENE_B_TICKS) {
        await page.waitForTimeout(POLL_MS);
        b = await readRecords(page);
        timelineB.push({ tick: b.tick, mover: b.enemyMover, mission: b.enemyState.mission, status: b.enemyState.status, doorMoving: b.enemyState.doorMoving });
    }
    table('  scene B, sampled', timelineB.filter((_, index) => index % 3 === 0), ['tick', 'mover', 'mission', 'status', 'doorMoving']);
    log(`  enemy AMCV watched ${tickSec(b.tick - startB)}; nearest Chebyshev distance to the gate cells ${b.enemy.minCellDistance}; `
        + `crossed the gate row at ${b.enemy.crossedRow}; enemy gate ticks outside Guard ${b.enemy.nonGuardTicks} of ${b.enemy.ticks}`);
    await caption(page, 'gate-open-close: done');

    // ------------------------------------------------------------- verdicts
    section('expectations');
    table('  scene A in ticks (s)', [{
        request: tickSec(a.request !== null ? a.request - orderTick : null),
        open: tickSec(a.open !== null ? a.open - orderTick : null),
        enter: tickSec(a.enter !== null ? a.enter - orderTick : null),
        cleared: tickSec(a.cleared !== null ? a.cleared - orderTick : null),
        closeStart: tickSec(a.closeStart !== null ? a.closeStart - orderTick : null),
        closeDelay: tickSec(closeDelay),
    }], ['request', 'open', 'enter', 'cleared', 'closeStart', 'closeDelay']);
    expect(a.request !== null && a.open !== null && a.enter !== null,
        'AC-25: the own gate was asked, opened, and the AMCV entered its cells', a);
    expect(a.open !== null && a.enter !== null && a.open < a.enter,
        `AC-25: the gate was open (tick ${a.open}) before the AMCV entered a foundation cell (tick ${a.enter})`,
        { open: a.open, enter: a.enter, doorRun: a.open - a.request });
    const frames = afterA.own.frames;
    const peak = frames.indexOf(8); // GAGATE_A has nine stages.
    log(`  drawn gate frames: ${frames.join(' -> ')}`);
    expect(afterA.own.closed !== null && frames[0] === 0 && frames.at(-1) === 0 && peak > 1 && peak < frames.length - 2 &&
        frames.every((frame, i) => !i || (i <= peak ? frame > frames[i - 1] : frame < frames[i - 1])),
        '3.5c AC-8: the drawn gate opens from 0 to 8 and closes back to 0', { frames });
    const ownDone = afterA.ownMover === `${ownTarget.rx},${ownTarget.ry}`;
    const ownBeyond = a.crossedRow !== null && afterA.ownMover !== '-' && Number(afterA.ownMover.split(',')[1]) < at(own.gate).ry;
    expect(ownDone && ownBeyond, `AC-26: the own AMCV reached the far side (${afterA.ownMover}, destination ${ownTarget.rx},${ownTarget.ry})`,
        { mover: afterA.ownMover, crossedRow: a.crossedRow });
    expect(closeDelay !== null && closeDelay >= 170 && closeDelay <= 220,
        `AC-27: the door started to close ${tickSec(closeDelay)} after the cells cleared (window 170..220)`,
        { cleared: a.cleared, closeStart: a.closeStart, events: a.events, marginLow: closeDelay - 170, marginHigh: 220 - closeDelay });
    expect(b.enemy.minCellDistance !== null && b.enemy.minCellDistance <= 2,
        `AC-28: the AMCV came within 2 cells of the enemy gate (nearest ${b.enemy.minCellDistance})`, b.enemy);
    expect(b.enemy.crossedRow === null,
        `AC-28: the AMCV stayed on the near side for ${tickSec(b.tick - startB)} (now at ${b.enemyMover})`,
        { crossedRow: b.enemy.crossedRow, mover: b.enemyMover });
    expect(b.enemy.nonGuardTicks === 0 && b.enemyState.mission === 5,
        `AC-29: the enemy gate stayed in Guard on all ${b.enemy.ticks} of its ticks`,
        { nonGuardTicks: b.enemy.nonGuardTicks, state: b.enemyState });
}
