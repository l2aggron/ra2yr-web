// A Gattling tank standing on a high-bridge deck shows its third-stage muzzle
// flash ([AGGattling3] Anim=VTMUZZLE), and the deck does not turn into a hole
// around it (task yr-gattling-muzzle-anim-on-bridge, yr-port 5.5bm).
//
// The cause was a draw-order bucket. The flash was created in bridge bucket 0,
// under the deck sprite (bucket 1), while its firer stands in bucket 2. The
// flash is opaque and depth-writing, so the deck hid it, and what it wrote into
// the depth buffer stayed: everything drawn after the deck with a depth test
// (the tank body, the deck's own shadow receiver) failed inside the flash's
// outline. The fix gives the flash its firer's bucket (SPEC-PASS-51,
// `firerAnimBucket` in bridgeRenderOrder.ts).
//
// Acceptance clauses discharged here (task doc):
//   AC-6  at stage 3 the frame shows flash-coloured pixels on the deck.
//   AC-7  while the tank fires, no pixel changes for any reason but the flash:
//         the "hole" is gone.
//   AC-8  RED with E2E_MUZZLE_BUCKET_OVERRIDE=legacy (every muzzle anim back in
//         bucket 0): AC-6 goes red and, if the hole existed, AC-7 too.
//
// HOW IT IS MEASURED. Per rendered frame, inside the page, from a wrapper on
// the three.js render call of the world scene -- not by polling with
// page.evaluate, which goes blind during a readback stall. Whenever an
// `anim_VTMUZZLE` object is visible in the frame, three renders of THAT frame's
// state are read back around the firer, all in one task:
//     B  the flash hidden
//     D  the flash drawn LAST, over everything (its whole sprite)
//     A  the frame as the player sees it
// footprint = pixels where D differs from B: where the flash sprite paints.
// flash px = pixels where A differs from B AND A shows the colour D has there:
// the flash really reached the screen. non-flash px = every other pixel where A
// differs from B: something changed for a reason other than the flash sprite
// showing (the hole). A and B come from the same game state, so there is no
// idle-frame noise (a spinning barrel) to subtract.
//
// The deck sprites are batched; flipping `visible` moves nothing until the
// batch is rebuilt (`meshBatchManager.updateMeshes`, see bridge-end-cells.mjs).
//
// Run:  E2E_GAME_SPEED=6 python scripts/e2e/e2e-run.py <slug> -- bun run e2e bridge-muzzle-flash
// RED:  E2E_MUZZLE_BUCKET_OVERRIDE=legacy (and E2E_KEEP_GOING=1 for every AC)
import {
    ObjectType, OrderType, revealCast, frameCast, markAction, caption, castSelect, orderUnits,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'A Gattling tank on a high-bridge deck shows its stage-3 muzzle flash and leaves no hole in the deck around it (AC-6..AC-8)';
export const map = 'grinder.map';
export const consoleFilter = /error|uncaught/i;

const FIRER = 'YTNK';
const TARGET = 'HTNK';
const STAGE3_WEAPON = 'AGGattling3';
const LEPTONS_PER_TILE = 256;
/** Per-channel difference that counts two renders as differing at a pixel. */
const DIFF_THRESHOLD = 8;
/** Box read back around the firer, in tiles: the hull, the muzzle and the deck around them. */
const ROI_RADIUS_TILES = 1.6;
/** Steps along the lane between the firer and its target. */
const TARGET_DISTANCE = 3;
/** Wall-clock ceiling for the gattling to climb to stage 3. */
const STAGE3_TIMEOUT_MS = 120000;
/** Sim ticks the capture runs once stage 3 is reached (the game runs at 60 ticks/s at speed 6). */
const CAPTURE_TICKS = 240;
/** AC-6: frames in which this many flash-coloured pixels reached the screen... */
const MIN_FLASH_PX = 15;
/** ...and how many such frames the capture must hold. */
const MIN_FLASH_FRAMES = 3;
/** AC-7: the most non-flash changed pixels any frame may show. */
const MAX_NONFLASH_PX = 10;
/** A capture with fewer flash frames than this measured nothing. */
const MIN_CAPTURED_FRAMES = 3;
const FRAME_PADDINGS = [0.85, 0.7, 0.55, 0.45, 0.35];

/** The longest high span near the MCV: a firer and a target on its deck, in one lane. */
const stage = (page, firerName, targetName, distance) => page.evaluate(([firerType, targetType, vehicleType, lanesApart]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const map = game.map;
    const chebyshev = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const mcv = me.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned && o.isVehicle?.());
    if (!mcv) return { error: 'the local player owns no spawned vehicle to anchor on' };
    const heads = map.bridges.findMapHighBridgeHeadTiles();
    if (!heads.size) return { error: 'this map has no high-bridge head tiles' };
    const specs = map.bridges.findBridgeSpecsForHeadTiles(heads).filter((spec) => spec.isHigh);
    if (!specs.length) return { error: 'no high bridge spec on this map' };
    const spans = [];
    for (const spec of specs) {
        const axis = spec.start.rx !== spec.end.rx ? 'rx' : 'ry';
        const cross = axis === 'rx' ? 'ry' : 'rx';
        const byAxis = new Map();
        for (const tile of map.bridges.findAllBridgeTiles(spec)) {
            const bridge = map.tileOccupation.getBridgeOnTile(tile);
            if (!bridge?.isHighBridge?.() || tile.onBridgeLandType === undefined) continue;
            if (!byAxis.has(tile[axis])) byAxis.set(tile[axis], []);
            byAxis.get(tile[axis]).push({ tile, bridge });
        }
        const lane = [...byAxis.entries()].sort((a, b) => a[0] - b[0]).map(([, cells]) => {
            cells.sort((a, b) => a.tile[cross] - b.tile[cross]);
            return cells[Math.floor(cells.length / 2)];
        });
        if (lane.length) spans.push({ spec, axis, lane });
    }
    if (!spans.length) return { error: 'no high span carried a drivable deck tile' };
    const reachable = spans.filter((span) => chebyshev(span.lane[Math.floor(span.lane.length / 2)].tile, mcv.tile) <= 25);
    const pool = reachable.length ? reachable : spans;
    pool.sort((a, b) => b.lane.length - a.lane.length);
    const span = pool[0];
    const middle = Math.floor(span.lane.length / 2);
    if (span.lane.length < middle + lanesApart + 1 || middle - 1 < 0) {
        return { error: `the longest span has only ${span.lane.length} lane cells` };
    }
    const firerCell = span.lane[middle - 1];
    const targetCell = span.lane[middle - 1 + lanesApart];
    const deckElev = firerCell.bridge.tileElevation ?? 4;
    const onDeck = (typeName, cell) => {
        const rules = game.rules.getObject(typeName, vehicleType);
        const unit = game.createUnitForPlayer(rules, me);
        unit.onBridge = true;
        unit.position.tileElevation = cell.bridge.tileElevation ?? 4;
        game.spawnObject(unit, cell.tile);
        return unit;
    };
    const firer = onDeck(firerType, firerCell);
    const target = onDeck(targetType, targetCell);
    // The target is only there to be shot at for as long as the run lasts.
    firer.unitOrderTrait.cancelAllTasks();
    target.moveTrait?.setDisabled(true);
    target.attackTrait?.setDisabled(true);
    window.__e2eCast = { game, firer, target };
    const describe = (cell) => [cell.tile.rx, cell.tile.ry, cell.tile.z];
    return {
        spans: spans.length, axis: span.axis, laneCells: span.lane.length, deckElev,
        firerCell: describe(firerCell), targetCell: describe(targetCell),
        firerId: firer.id, targetId: target.id,
        firerOnBridge: !!firer.onBridge, firerElev: firer.tileElevation ?? 0,
        firerWeapon: firer.armedTrait?.primaryWeapon?.rules?.name ?? null,
        lane: span.lane.map((cell) => [cell.tile.rx, cell.tile.ry]),
    };
}, [firerName, targetName, ObjectType.Vehicle, distance]);

/** Per-tick facts, recorded by a wrapper on game.update so a stalled page misses none. */
const installTickRecord = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const game = cast.game;
    cast.realUpdate = game.update;
    const update = game.update.bind(game);
    cast.tickFacts = { ticks: 0, stage3Ticks: 0, firstStage3Tick: null, firstTick: null, lastTick: null };
    game.update = () => {
        update();
        // The target keeps its hit points, so the firer never runs out of target.
        const health = cast.target.healthTrait;
        if (health && !cast.target.isDestroyed && health.getHitPoints() < health.getMaxHitPoints()) {
            health.health = 100;
        }
        const facts = cast.tickFacts;
        facts.ticks++;
        facts.firstTick ??= game.currentTick;
        facts.lastTick = game.currentTick;
        if (cast.firer.armedTrait?.primaryWeapon?.rules?.name === 'AGGattling3') {
            facts.stage3Ticks++;
            facts.firstStage3Tick ??= game.currentTick;
        }
    };
    return true;
});

/** One poll of the firer's gattling. */
const firerState = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const unit = cast.firer;
    return {
        tick: cast.game.currentTick,
        weapon: unit.armedTrait?.primaryWeapon?.rules?.name ?? null,
        stageIndex: unit.armedTrait?.specialWeaponIndex ?? null,
        engaged: !!unit.attackTrait?.isEngagingTarget?.(),
        targetHp: cast.target.healthTrait?.getHitPoints?.() ?? null,
        onBridge: !!unit.onBridge, elev: unit.tileElevation ?? 0,
    };
});

/**
 * Install the per-frame measurement. It wraps the three.js render of the world
 * scene; while `probe.on`, every frame that holds a visible `anim_VTMUZZLE`
 * is measured (see the header).
 */
const installProbe = (page, options) => page.evaluate(({ radiusTiles, threshold, leptonsPerTile }) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;
    const cast = window.__e2eCast;
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const canvasHeight = three.domElement.height;
    const vp = worldScene.viewport;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    rect.y = canvasHeight - top - rect.height;
    const project = (x, y, z) => {
        const v = new Vector3(x, y, z).project(camera);
        return { x: (v.x + 1) / 2 * rect.width, y: (v.y + 1) / 2 * rect.height };
    };
    const origin = project(0, 0, 0);
    const oneTile = project(leptonsPerTile, 0, 0);
    const tilePx = Math.hypot(oneTile.x - origin.x, oneTile.y - origin.y);
    const position = cast.firer.position.worldPosition;
    const centre = project(position.x, position.y, position.z);
    const radiusPx = radiusTiles * tilePx;
    const read = {
        x0: Math.max(0, Math.floor(centre.x - radiusPx)),
        y0: Math.max(0, Math.floor(centre.y - radiusPx)),
    };
    read.w = Math.min(rect.width, Math.ceil(centre.x + radiusPx)) - read.x0;
    read.h = Math.min(rect.height, Math.ceil(centre.y + radiusPx)) - read.y0;
    if (!(read.w > 0 && read.h > 0)) return { error: 'the firer projects outside the world viewport', rect, tilePx };

    const batchManager = worldScene.meshBatchManager;
    if (!batchManager?.updateMeshes) {
        return { error: 'WorldScene has no meshBatchManager.updateMeshes: a visibility toggle would not reach the batched sprites' };
    }
    const rebuildBatches = () => {
        scene.updateMatrixWorld(false);
        batchManager.updateMeshes();
    };

    const probe = {
        on: false, busy: false, hookFrames: 0, idleFrames: 0, frames: [], errors: [],
        read, rect, tilePx: Number(tilePx.toFixed(1)),
    };
    window.__e2eMuzzle = probe;
    const originalRender = three.render.bind(three);

    const renderRead = () => {
        rebuildBatches();
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        originalRender(scene, camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(read.w * read.h * 4);
        gl.readPixels(rect.x + read.x0, rect.y + read.y0, read.w, read.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const chainVisible = (object) => {
        for (let o = object; o; o = o.parent) if (!o.visible) return false;
        return true;
    };

    const analyse = () => {
        const flashes = [];
        scene.traverse((object) => { if (object.name === 'anim_VTMUZZLE' && chainVisible(object)) flashes.push(object); });
        if (!flashes.length) { probe.idleFrames++; return; }

        // D draws the flash LAST (renderOrder far above every bucket), so its whole
        // sprite shows whichever bucket it was given. A shared sprite material
        // cannot take a per-object depth test, so "on top" is the draw order only.
        const parts = [];
        for (const flash of flashes) flash.traverse((object) => { parts.push([object, object.renderOrder]); });
        let frames;
        try {
            flashes.forEach((flash) => { flash.visible = false; });
            const hidden = renderRead();
            flashes.forEach((flash) => { flash.visible = true; });
            parts.forEach(([object]) => { object.renderOrder = 1e7; });
            const onTop = renderRead();
            parts.forEach(([object, order]) => { object.renderOrder = order; });
            const shown = renderRead();
            frames = { shown, hidden, onTop };
        } finally {
            flashes.forEach((flash) => { flash.visible = true; });
            parts.forEach(([object, order]) => { object.renderOrder = order; });
            rebuildBatches();
        }
        const differs = (a, b, i) => Math.max(
            Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) >= threshold;
        let footprintPx = 0;
        let flashPx = 0;
        let nonFlashPx = 0;
        let changedPx = 0;
        for (let i = 0; i < read.w * read.h * 4; i += 4) {
            const inFootprint = differs(frames.onTop, frames.hidden, i);
            if (inFootprint) footprintPx++;
            if (!differs(frames.shown, frames.hidden, i)) continue;
            changedPx++;
            if (inFootprint && !differs(frames.shown, frames.onTop, i)) flashPx++;
            else nonFlashPx++;
        }
        probe.frames.push({ tick: cast.game.currentTick, flashes: flashes.length, footprintPx, flashPx, nonFlashPx, changedPx });
    };

    three.render = (renderedScene, renderedCamera) => {
        originalRender(renderedScene, renderedCamera);
        if (renderedScene !== scene || !probe.on || probe.busy) return;
        probe.hookFrames++;
        probe.busy = true;
        try {
            analyse();
        } catch (error) {
            probe.errors.push(String(error));
        } finally {
            probe.busy = false;
        }
    };
    probe.restore = () => { three.render = originalRender; };
    return { read, rect, tilePx: probe.tilePx };
}, options);

const probeState = (page, on) => page.evaluate((flag) => {
    const probe = window.__e2eMuzzle;
    probe.on = flag;
    return { on: probe.on, frames: probe.frames.length, hookFrames: probe.hookFrames, idleFrames: probe.idleFrames, errors: probe.errors };
}, on);

const probeResult = (page) => page.evaluate(() => {
    const probe = window.__e2eMuzzle;
    return { frames: probe.frames, hookFrames: probe.hookFrames, idleFrames: probe.idleFrames, errors: probe.errors, read: probe.read, tilePx: probe.tilePx };
});

const restoreAll = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    if (cast?.realUpdate) cast.game.update = cast.realUpdate;
    window.__e2eMuzzle?.restore?.();
});

export async function run({ page, expect, table, section, log, config }) {
    const override = process.env.E2E_MUZZLE_BUCKET_OVERRIDE || null;
    // `firerAnimBucket` reads the knob at every shot, so setting it now is in time.
    await page.evaluate((value) => {
        const debug = (window.__ra2debug ??= {});
        if (value) debug.muzzleBucketOverride = value; else delete debug.muzzleBucketOverride;
    }, override);
    const installed = await page.evaluate(() => window.__ra2debug.muzzleBucketOverride ?? null);
    expect(installed === override,
        override ? `the legacy muzzle bucket override "${override}" is in force (RED run)`
            : 'no muzzle bucket override is in force: this is the shipped bucket',
        { installed, wanted: override });

    const speed = await gameSpeedState(page);
    const ticksPerSecond = speed.ticksPerSecond;
    log(`  speed ${config.gameSpeed}: multiplier x${speed.speed} = ${ticksPerSecond} ticks/s`);
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6, the speed network games use (60 ticks/s)', speed);
    const seconds = (ticks) => Number((ticks / ticksPerSecond).toFixed(2));

    try {
        section('stage: a Gattling tank and a target on a high-bridge deck');
        const staged = await stage(page, FIRER, TARGET, TARGET_DISTANCE);
        expect(!staged.error, 'the firer and the target are staged on one high-bridge lane', staged);
        log(`  ${staged.laneCells} lane cells on the ${staged.axis} axis; ${FIRER} at ${JSON.stringify(staged.firerCell)}`
            + ` -> ${TARGET} at ${JSON.stringify(staged.targetCell)}; deck elevation ${staged.deckElev}`);
        expect(staged.firerOnBridge && staged.firerElev === staged.deckElev,
            'the firer stands on the deck (onBridge, deck elevation)', staged);

        const routeTiles = staged.lane.map(([rx, ry]) => ({ rx, ry }));
        const revealed = await revealCast(page, ['firer', 'target'], { extraTiles: routeTiles });
        expect(revealed.clear, 'every actor and every cell the run touches is out of the shroud', revealed);
        let framed = null;
        for (const padding of FRAME_PADDINGS) {
            framed = await frameCast(page, ['firer', 'target'], { padding, extraTiles: routeTiles });
            framed.padding = padding;
            if (framed.visible) break;
        }
        expect(framed.visible && framed.shrouded.length === 0,
            'the firer, the target and the lane are on screen at once, out of the shroud', framed);
        await castSelect(page, ['firer', 'target']);
        await markAction(page, {
            caption: 'yr-gattling-muzzle-anim-on-bridge | staging\nGattling tank and target on a high-bridge deck',
        });

        await installTickRecord(page);
        const orderedAt = await page.evaluate(() => window.__e2eCast.game.currentTick);
        await orderUnits(page, [staged.firerId], OrderType.ForceAttack, staged.targetId);

        section('the gattling climbs to stage 3');
        await caption(page, 'yr-gattling-muzzle-anim-on-bridge | spin-up\nthe gattling climbs to weapon stage 3 (AGGattling3)');
        const t0 = Date.now();
        let state = await firerState(page);
        const stages = [];
        while (state.weapon !== STAGE3_WEAPON && Date.now() - t0 < STAGE3_TIMEOUT_MS) {
            await page.waitForTimeout(500);
            state = await firerState(page);
            if (!stages.length || stages[stages.length - 1].weapon !== state.weapon) stages.push(state);
        }
        table('  weapon stages as the firer climbed', stages, ['tick', 'weapon', 'stageIndex', 'engaged', 'targetHp']);
        expect(state.weapon === STAGE3_WEAPON,
            `the firer reached weapon stage 3 (${STAGE3_WEAPON}) within ${STAGE3_TIMEOUT_MS / 1000} s`,
            { state, orderedAt });
        log(`  stage 3 at tick ${state.tick} (${seconds(state.tick - orderedAt)} s after the order, ${state.tick - orderedAt} ticks)`);

        const probeSetup = await installProbe(page, {
            radiusTiles: ROI_RADIUS_TILES, threshold: DIFF_THRESHOLD, leptonsPerTile: LEPTONS_PER_TILE,
        });
        expect(!probeSetup.error, 'the per-frame probe is installed around the firer', probeSetup);
        log(`  ROI ${JSON.stringify(probeSetup.read)} px, tile ${probeSetup.tilePx} px`);

        section('AC-6 and AC-7: the stage-3 flash on the deck, frame by frame');
        await caption(page, 'yr-gattling-muzzle-anim-on-bridge | AC-6 + AC-7\nstage-3 muzzle flash on the deck: visible, and no hole in the deck around it'
            + (override ? `\nRED run (AC-8): ${override} muzzle bucket` : ''));
        const captureFrom = (await firerState(page)).tick;
        await probeState(page, true);
        while ((await firerState(page)).tick - captureFrom < CAPTURE_TICKS) await page.waitForTimeout(250);
        await probeState(page, false);
        const captureTo = (await firerState(page)).tick;
        const result = await probeResult(page);
        const facts = await page.evaluate(() => window.__e2eCast.tickFacts);
        log(`  capture: ticks ${captureFrom}..${captureTo} (${captureTo - captureFrom} ticks, ${seconds(captureTo - captureFrom)} s);`
            + ` ${result.hookFrames} world frames hooked, ${result.frames.length} held a flash, ${result.idleFrames} did not;`
            + ` stage-3 weapon on ${facts.stage3Ticks} of ${facts.ticks} ticks since the order`);
        expect(result.errors.length === 0, 'the per-frame probe raised no error', result.errors);
        expect(result.frames.length >= MIN_CAPTURED_FRAMES,
            `the capture holds at least ${MIN_CAPTURED_FRAMES} frames with an anim_VTMUZZLE object`,
            { flashFrames: result.frames.length, hookFrames: result.hookFrames });

        const rows = result.frames.slice(0, 40);
        table('  flash frames (first 40): footprint = where the sprite would paint; flashPx = reached the screen; nonFlashPx = other change', rows,
            ['tick', 'flashes', 'footprintPx', 'flashPx', 'nonFlashPx', 'changedPx']);
        const visibleFrames = result.frames.filter((frame) => frame.flashPx >= MIN_FLASH_PX).length;
        const maxFlash = Math.max(0, ...result.frames.map((frame) => frame.flashPx));
        const maxFootprint = Math.max(0, ...result.frames.map((frame) => frame.footprintPx));
        const maxNonFlash = Math.max(0, ...result.frames.map((frame) => frame.nonFlashPx));
        const nonFlashFrames = result.frames.filter((frame) => frame.nonFlashPx > MAX_NONFLASH_PX).length;
        log(`  AC-6: ${visibleFrames} of ${result.frames.length} flash frames show >= ${MIN_FLASH_PX} flash px`
            + ` (max flash ${maxFlash} px of a ${maxFootprint} px footprint)`);
        log(`  AC-7: max non-flash change ${maxNonFlash} px; ${nonFlashFrames} frames above ${MAX_NONFLASH_PX} px`);
        expect(visibleFrames >= MIN_FLASH_FRAMES,
            `AC-6: at least ${MIN_FLASH_FRAMES} frames show >= ${MIN_FLASH_PX} flash-coloured px on the deck`,
            { visibleFrames, maxFlash, maxFootprint, frames: result.frames.length, override });
        expect(maxNonFlash <= MAX_NONFLASH_PX,
            `AC-7: no frame changes more than ${MAX_NONFLASH_PX} px for any reason but the flash (no hole in the deck)`,
            { maxNonFlash, nonFlashFrames, frames: result.frames.length, override });
    } finally {
        await restoreAll(page);
    }
}
