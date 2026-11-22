// A war factory delivering a vehicle opens its door the way retail does: the
// body sprite gives way to the door shape for the whole Unload mission, and
// comes back once the door has closed.
//
// Retail (gamemd.exe, stock 1.001):
//   BuildingClass::DrawIt 0x43D290 -- while the mission is Unload (0x10) the
//     shape to draw is DeployingAnim (type+0x14E4), or RoofDeployingAnim
//     (+0x14FC) while link 0 holds a JumpJet or BalloonHover unit. The frame is
//     min(GetProductionFrame, frames / 2): 0 healthy, 1 at or below
//     ConditionYellow. UnderDoorAnim / UnderRoofDoorAnim follow on the ground.
//   BuildingClass::Mission_Unload 0x44D880 -- stage 0 starts the door timer for
//     DeployTime, stage 2 waits for it and sends the unit, stage 3 waits for the
//     unit and restarts the timer, stage 4 waits for it and ends the mission.
//   Every door SHP has 4 frames (healthy, damaged, two shadows), so the door
//   "opens" by the shape swap; there is no opening sequence of frames.
//
// The scene goes through the game's own paths: every building on a spot its
// owner's canPlaceAt accepts, built by ConstructionWorker.placeAt; the primary
// factory set by the Deploy order; each unit bought through the production
// queue action; damage through HealthTrait.inflictDamage; the sale through the
// sell action.
//
// Discharges yr-factory-exit-texture-artifacts:
//   AC-6  (SPEC-PROD-40) the closed look is back once the door has closed
//   AC-7  (SPEC-PROD-39) per rendered frame: body hidden, bib kept, both front
//                        door layers on the retail frame, for the open window
//   AC-8  (SPEC-PROD-38) read back mid-exit: forcing the body on under the door
//                        changes the picture (0 pixels when the body stayed drawn)
//   AC-9  (SPEC-PROD-41) the Floating Disc holds the roof door until it is
//                        released, and the close runs through the front pair
//   AC-10 every building stands on a spot canPlaceAt accepts
//   AC-11 a stalled exit fails the run: the retry fired, or the time limit passed
//   AC-12 (SPEC-PROD-42) each door layer draws at least its floor of pixels
//   AC-13 (SPEC-PROD-44) inside the factory the unit draws over the floor layer
//                        and under the door layer
//   AC-14 (SPEC-PROD-45) a sale inside the closing window runs one Unbuild
// Runs at game speed 6 (60 ticks/s).
import { markAction, revealCast, frameCast, caption, captionOff, despawnOwned } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'War factories (Allied, Soviet, Yuri): the door shape replaces the body for the whole delivery, on the retail frame, with the unit between floor and door, and the closed look returns';

const FACTORY_DEPLOYING = 7;
const FACTORY_ROOF_DEPLOYING = 8;
const UNBUILD = 6;
const IDLE = 0;
const BUILD_READY = 1;
const DELIVERING = 1;
const VEHICLES_QUEUE = 3;
const VEHICLE_TYPE = 7;
const BUILDING_TYPE = 2;
const DEPLOY_SELECTED = 10;
/** [GAWEAP] DeployTime=.044 minutes: floor(15 * .044 * 60) ticks each way. */
const DOOR_TICKS = 39;
/** The port's closing hold: the first 15-tick Mission_Unload poll past 39. */
const DOOR_HOLD_TICKS = 45;
/** Normal exits take 65-105 ticks; FactoryTrait re-issues a dead exit every 90. */
const EXIT_LIMIT_TICKS = 240;
/** The longest legal wait for the queue to finish one item. */
const QUEUE_LIMIT_TICKS = 2400;
/** Pixels that change when the body is forced back on under the door (AC-8). */
const MIN_BODY_GAP_PIXELS = 40;
/** Pixels each door layer must add to the picture (AC-12). */
const MIN_LAYER_PIXELS = 200;
/** Pixels of the unit that must overlap a layer for the depth check to count. */
const MIN_DEPTH_OVERLAP_PIXELS = 30;
/**
 * Share of the unit-over-floor overlap that may read as "no change": a unit
 * pixel whose colour equals the floor pixel under it.
 */
const MAX_FLOOR_COLOUR_TIES = 0.02;

const RUNS = [
    { side: 'allied', factory: 'GAWEAP', unit: 'MTNK', door: FACTORY_DEPLOYING, layers: ['GAWEAP_2', 'GAWEAP_1'], frame: 0 },
    { side: 'soviet', factory: 'NAWEAP', unit: 'HTNK', door: FACTORY_DEPLOYING, layers: ['NAWEAP_2', 'NAWEAP_1'], frame: 0 },
    { side: 'yuri', factory: 'YAWEAP', unit: 'LTNK', door: FACTORY_DEPLOYING, layers: ['YAWEAP_2', 'YAWEAP_1'], frame: 0 },
    { side: 'yuri', factory: 'YAWEAP', unit: 'DISK', door: FACTORY_ROOF_DEPLOYING, layers: ['YAWEAP_3', 'YAWEAP_4'], frame: 0 },
    { side: 'soviet', factory: 'NAWEAP', unit: 'HTNK', door: FACTORY_DEPLOYING, layers: ['NAWEAP_2', 'NAWEAP_1'], frame: 1, health: 40 },
    { side: 'allied', factory: 'GAWEAP', unit: 'MTNK', door: FACTORY_DEPLOYING, layers: ['GAWEAP_2', 'GAWEAP_1'], frame: 0, sell: true },
];
/** `E2E_FACTORY_EXIT_ONLY=0,3` runs those deliveries alone, the atomic form of this scenario. */
const selectedRuns = () => {
    const only = process.env.E2E_FACTORY_EXIT_ONLY;
    if (!only) return RUNS;
    const picked = only.split(',').map(Number);
    return RUNS.filter((_, index) => picked.includes(index));
};
const SIDES = {
    allied: { key: 'allied', factory: 'GAWEAP' },
    soviet: { key: 'soviet', factory: 'NAWEAP' },
    yuri: { key: 'yuri', factory: 'YAWEAP' },
};

/**
 * Build `spec.name` the way a player does: the nearest spot to the anchor that
 * canPlaceAt accepts (adjacency included), clear of the exit lanes already
 * taken and, for a factory, with an open lane of its own. `canPlaceAt` in the
 * result is false when no spot passed, which is what AC-10 asserts.
 */
const placeBuilding = (page, spec) => page.evaluate(([s, buildingType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const worker = game.getConstructionWorker(me);
    const bounds = game.map.mapBounds;
    const anchor = window.__e2eCast?.base ?? me.getOwnedObjects().find((o) => o.isSpawned && o.tile);
    if (!anchor) throw new Error('local player owns nothing spawned');
    const speedType = game.rules.getObject('MTNK', 7 /* Vehicle */).speedType;
    const foundation = game.art.getObject(s.name, buildingType).foundation;
    const lanes = (window.__e2eLanes ??= []);
    const crossesLane = (rx, ry) => lanes.some((lane) => rx < lane.x2 && rx + foundation.width > lane.x1
        && ry < lane.y2 && ry + foundation.height > lane.y1);
    const laneOpen = (rx, ry) => {
        // A war factory exits towards +x: the default rally cell is
        // (rx + width, ry + 1), FactoryTrait.computeWarFactoryDefaultRallyCoords.
        for (let x = rx; x <= rx + 9; x++) {
            for (let y = ry - 1; y <= ry + 3; y++) {
                const tile = game.map.tiles.getByMapCoords(x, y);
                if (!tile || !bounds.isWithinBounds(tile)) return false;
                if (game.map.terrain.getPassableSpeed(tile, speedType, false, false) <= 0) return false;
                if (game.map.tileOccupation.getGroundObjectsOnTile(tile).some((o) => !o.isSmudge())) return false;
            }
        }
        return true;
    };
    const spots = [];
    for (let dx = -24; dx <= 24; dx++) {
        for (let dy = -24; dy <= 24; dy++) spots.push([dx, dy]);
    }
    spots.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
    let accepted = 0;
    for (const [dx, dy] of spots) {
        const tile = game.map.tiles.getByMapCoords(anchor.tile.rx + dx, anchor.tile.ry + dy);
        if (!tile || crossesLane(tile.rx, tile.ry)) continue;
        const legal = worker.canPlaceAt(s.name, tile, { normalizedTile: true });
        if (!legal) continue;
        accepted++;
        if (s.lane && !laneOpen(tile.rx, tile.ry)) continue;
        const [building] = worker.placeAt(s.name, tile, true);
        window.__e2eCast = { ...(window.__e2eCast ?? { game }), [s.key]: building };
        if (s.lane) lanes.push({ x1: tile.rx, x2: tile.rx + 10, y1: tile.ry - 1, y2: tile.ry + 4 });
        return { id: building.id, rx: tile.rx, ry: tile.ry, canPlaceAt: legal, accepted };
    }
    return { canPlaceAt: false, accepted, tried: spots.length };
}, [spec, BUILDING_TYPE]);

const waitBuilt = (page, key) => page.waitForFunction(
    ([k, ready]) => window.__e2eCast[k].buildStatus === ready, [key, BUILD_READY], { timeout: 60000 });

/**
 * Buy one unit through the queue action at the factory made primary by the
 * Deploy order, and record every rendered frame until the door has closed (or,
 * for `spec.sell`, until the sold building has left the map).
 *
 * One group of renders is read back while the unit is still inside, in one task
 * and limited to the factory's screen box: each layer and the unit are switched
 * off in turn, so a difference between two renders is what that part draws.
 */
const deliver = (page, run) => page.evaluate(([spec, limits]) => new Promise((resolve, reject) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const building = window.__e2eCast[spec.side];
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    if (!renderable) throw new Error(`no renderable for ${spec.side}`);
    const factory = building.factoryTrait;
    const production = debug.localPlayer.production;
    const slots = renderable.animObjects.get(spec.door) ?? [];
    const frontSlots = renderable.animObjects.get(limits.frontDoor) ?? [];
    const unbuildSlot = (renderable.animObjects.get(limits.unbuild) ?? [])[0];
    const names = (renderable.animArtProps.getByType(spec.door) ?? []).map((data) => data.name);
    const body = renderable.mainObj.get3DObject();

    const readDoorPixels = (unit) => {
        const three = debug.renderer.renderer;
        const worldScene = debug.worldScene;
        const gl = three.getContext();
        const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
        const vp = worldScene.viewport;
        const centre = renderable.get3DObject().getWorldPosition(body.position.clone()).project(worldScene.camera);
        const cx = (vp.x + (centre.x + 1) / 2 * vp.width) * ratio;
        const cy = (vp.y + (1 - centre.y) / 2 * vp.height) * ratio;
        const half = Math.round(340 * ratio * (worldScene.camera.zoom ?? 1));
        const canvasHeight = three.domElement.height;
        const x = Math.max(0, Math.round(cx - half));
        const top = Math.max(0, Math.round(cy - half));
        const width = Math.min(three.domElement.width - x, 2 * half);
        const height = Math.min(canvasHeight - top, 2 * half);
        const y = canvasHeight - top - height;
        const batches = worldScene.meshBatchManager;
        const renderBox = () => {
            batches?.updateMeshes();
            three.setViewport(vp.x, canvasHeight / ratio - vp.y - vp.height, vp.width, vp.height);
            three.setScissor(x / ratio, y / ratio, width / ratio, height / ratio);
            three.setScissorTest(true);
            three.clear();
            three.render(worldScene.scene, worldScene.camera);
            three.setScissorTest(false);
            const pixels = new Uint8Array(width * height * 4);
            gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return pixels;
        };
        const mask = (a, b) => {
            const out = new Uint8Array(a.length / 4);
            for (let i = 0; i < a.length; i += 4) {
                out[i / 4] = a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] ? 1 : 0;
            }
            return out;
        };
        const count = (m) => m.reduce((sum, v) => sum + v, 0);
        const both = (a, b) => a.map((v, i) => v & b[i]);
        const doorObject = slots[0].get3DObject();
        const floorObject = slots[1].get3DObject();
        const unitObject = debug.renderableManager.getRenderableByGameObject(unit).get3DObject();
        const was = { body: body.visible, door: doorObject.visible, floor: floorObject.visible, unit: unitObject.visible };
        const look = ({ door = was.door, floor = was.floor, shown = was.unit, hull = was.body }) => {
            doorObject.visible = door;
            floorObject.visible = floor;
            unitObject.visible = shown;
            body.visible = hull;
            return renderBox();
        };
        // The unit's cast shadow lands on the terrain and not on the flat floor
        // layer, so it would read as "the floor hides the unit". The shadow map
        // is rendered once without the unit and held for this group of renders.
        const shadowMap = three.shadowMap;
        const shadowAutoUpdate = shadowMap.autoUpdate;
        shadowMap.autoUpdate = false;
        shadowMap.needsUpdate = true;
        look({ shown: false });
        const asPlayed = look({});
        const noUnit = look({ shown: false });
        const noDoor = look({ door: false });
        const noDoorNoUnit = look({ door: false, shown: false });
        const bare = look({ door: false, floor: false });
        const bareNoUnit = look({ door: false, floor: false, shown: false });
        const bodyOn = look({ hull: true });
        shadowMap.autoUpdate = shadowAutoUpdate;
        shadowMap.needsUpdate = true;
        look({});
        batches?.updateMeshes();
        debug.renderer.render();
        const doorDraws = mask(noUnit, noDoorNoUnit);
        const floorDraws = mask(noDoorNoUnit, bareNoUnit);
        const unitOnDoorScene = mask(asPlayed, noUnit);
        const unitWithoutDoor = mask(noDoor, noDoorNoUnit);
        const unitOnBare = mask(bare, bareNoUnit);
        const doorOverlap = both(doorDraws, unitOnBare);
        const floorOverlap = both(floorDraws, unitOnBare);
        return {
            bodyGap: count(mask(asPlayed, bodyOn)),
            layerPixels: [count(doorDraws), count(floorDraws)],
            unitPixels: count(unitOnBare),
            doorOverlap: count(doorOverlap),
            unitOverDoor: count(both(doorOverlap, unitOnDoorScene)),
            floorOverlap: count(floorOverlap),
            unitOverFloor: count(both(floorOverlap, unitWithoutDoor)),
            box: { width, height },
        };
    };

    const frames = [];
    const sample = () => frames.push({
        tick: game.currentTick,
        status: factory.status,
        doorOpen: factory.isDoorOpen(),
        released: !factory.deliveringUnit,
        animType: renderable.currentAnimType,
        main: !!body.visible,
        bib: renderable.bib ? !!renderable.bib.get3DObject().visible : null,
        layerVisible: slots.map((slot) => !!slot.get3DObject().visible),
        frontVisible: frontSlots.map((slot) => !!slot.get3DObject().visible),
        layerFrames: slots.map((slot) => slot.builder.getFrame()),
        unbuildFrame: unbuildSlot ? renderable.animations.get(unbuildSlot).getCurrentFrame() : null,
    });

    // The real delivery is observed, not driven: the two wrappers record its
    // tick and any exit the factory's self-heal has to re-issue (AC-11).
    let start = null;
    let unit = null;
    let retries = 0;
    let startPos = '';
    const produce = factory.produceGroundUnitAt;
    const where = (u) => {
        // Elevation counts: the Floating Disc leaves by rising straight up.
        const p = u.position.getMapPosition();
        return `${p.x},${p.y},${u.position.tileElevation}`;
    };
    factory.produceGroundUnitAt = function (...args) {
        start = game.currentTick;
        const result = produce.apply(this, args);
        unit = this.deliveringUnit;
        startPos = where(unit);
        const orders = unit.unitOrderTrait;
        const addTask = orders.addTask;
        orders.addTask = function (task, ...rest) {
            if (task?.constructor?.name === 'ExitFactoryTask') retries++;
            return addTask.call(this, task, ...rest);
        };
        return result;
    };
    const restore = () => { delete factory.produceGroundUnitAt; };

    if (production.getPrimaryFactory(building.rules.factory) !== building) {
        debug.actionsApi.orderUnits([building.id], limits.deploySelected);
    }
    const askedAt = game.currentTick;
    let queued = false;
    let firstMoved = null;
    let idleTick = null;
    let pixels = null;
    let soldAt = null;
    const finish = (extra) => {
        restore();
        resolve({
            start, names, frames, unitId: unit?.id ?? null, firstMoved, idleTick, pixels, retries, soldAt, ...extra,
        });
    };
    const step = () => {
        try {
            const now = game.currentTick;
            if (!queued && production.getPrimaryFactory(building.rules.factory) === building) {
                debug.actionsApi.queueForProduction(limits.queue, limits.vehicle, spec.unit, 1);
                queued = true;
            }
            if (start === null) {
                if (now - askedAt > limits.queueTicks) {
                    finish({ expired: true, stuck: { phase: 'queue', queued, credits: debug.localPlayer.credits } });
                    return;
                }
                requestAnimationFrame(step);
                return;
            }
            if (spec.sell && !building.isSpawned) {
                finish({ expired: false, stuck: null });
                return;
            }
            sample();
            if (firstMoved === null && !unit.isDestroyed && where(unit) !== startPos) firstMoved = now;
            if (idleTick === null && factory.status !== 1) idleTick = now;
            if (!pixels && firstMoved === null && now - start >= limits.readAfter && factory.status === 1
                && renderable.currentAnimType === spec.door) pixels = readDoorPixels(unit);
            if (spec.sell && soldAt === null && factory.status !== 1 && factory.isDoorOpen()) {
                soldAt = now;
                debug.actionsApi.sellObject(building.id);
            }
            const expired = now - start > limits.exitTicks;
            if ((!spec.sell && !factory.isDoorOpen()) || expired) {
                const held = factory.deliveringUnit;
                requestAnimationFrame(() => {
                    sample();
                    finish({
                        expired,
                        stuck: expired && held ? {
                            rx: held.tile.rx, ry: held.tile.ry,
                            task: held.unitOrderTrait.getCurrentTask()?.constructor?.name ?? null,
                            moveState: held.moveTrait?.moveState,
                            factory: `${building.tile.rx},${building.tile.ry}`,
                        } : null,
                    });
                });
                return;
            }
            requestAnimationFrame(step);
        } catch (error) {
            restore();
            reject(error);
        }
    };
    requestAnimationFrame(step);
}), [run, {
    frontDoor: FACTORY_DEPLOYING, unbuild: UNBUILD, queue: VEHICLES_QUEUE, vehicle: VEHICLE_TYPE,
    deploySelected: DEPLOY_SELECTED, exitTicks: EXIT_LIMIT_TICKS, queueTicks: QUEUE_LIMIT_TICKS,
    readAfter: Math.floor(DOOR_TICKS / 3),
}]);

/** Damage the building through the game's own path, down to `percent` of full. */
const damageTo = (page, key, percent) => page.evaluate(([k, pct]) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[k];
    const health = building.healthTrait;
    const target = Math.ceil(health.getMaxHitPoints() * pct / 100);
    health.inflictDamage(health.getHitPoints() - target, undefined, debug.game);
    return { health: health.health, hitPoints: health.getHitPoints() };
}, [key, percent]);

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    expect(speed.speed === 4 && config.gameSpeed === 6, 'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    section('the base, through the game\'s placement rules');
    const base = await placeBuilding(page, { key: 'base', name: 'GACNST', lane: false });
    expect(base.canPlaceAt, 'AC-10: the Construction Yard stands on a spot canPlaceAt accepts', base);
    await waitBuilt(page, 'base');
    // canPlaceAt refuses shrouded cells; a player would have scouted this ground.
    await page.evaluate(() => {
        const debug = window.__ra2debug;
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        shroud.revealAround(window.__e2eCast.base.tile, 26);
    });
    await page.waitForTimeout(400);
    const placed = {};
    for (const key of Object.keys(SIDES)) {
        placed[key] = await placeBuilding(page, { key, name: SIDES[key].factory, lane: true });
        expect(placed[key].canPlaceAt, `AC-10: ${SIDES[key].factory} stands on a spot its owner's canPlaceAt accepts`, placed[key]);
        await waitBuilt(page, key);
    }
    // The power plant keeps the queue at full speed; the battle lab is the
    // Floating Disc's second prerequisite.
    for (const [key, name] of [['power', 'GAPOWR'], ['lab', 'YATECH']]) {
        const support = await placeBuilding(page, { key, name, lane: false });
        expect(support.canPlaceAt, `AC-10: ${name} stands on a spot canPlaceAt accepts`, support);
        await waitBuilt(page, key);
    }

    let first = true;
    let floorOrdersMeasured = 0;
    for (const spec of selectedRuns()) {
        const lane = [{ rx: placed[spec.side].rx + 8, ry: placed[spec.side].ry + 1 }];
        let revealed = await revealCast(page, [spec.side], { extraTiles: lane });
        if (!revealed.clear) revealed = await revealCast(page, [spec.side], { extraTiles: lane });
        const framed = await frameCast(page, [spec.side], { extraTiles: lane });
        expect(revealed.clear, `${spec.factory} and its exit lane are out of the shroud`, revealed);
        expect(framed.visible, `${spec.factory} and its exit lane are on screen`, framed);
        const doorName = spec.door === FACTORY_DEPLOYING ? 'front door' : 'roof door';
        const ac = spec.door === FACTORY_DEPLOYING ? 'AC-7' : 'AC-9';
        const line = spec.sell
            ? `factory-exit-whole: ${spec.factory} sold while its door closes\none Unbuild, no restart - AC-14`
            : `factory-exit-whole: ${spec.factory} delivers ${spec.unit}${spec.health ? ' (damaged)' : ''}\n`
                + `${doorName} open, frame ${spec.frame} - ${ac} AC-8 AC-12 AC-13 - closes after, AC-6`;
        if (first) await markAction(page, { caption: line });
        else {
            // The newest line is on top; the HUD fades the earlier ones below it.
            await captionOff(page);
            await page.waitForTimeout(100);
            await caption(page, line);
        }
        first = false;

        if (spec.health) {
            // Damaged before the delivery, so the renderable has switched frames.
            const hurt = await damageTo(page, spec.side, spec.health);
            expect(hurt.health <= 50, `${spec.factory} is at or below ConditionYellow through inflictDamage`, hurt);
            await page.waitForTimeout(300);
        }
        const result = await deliver(page, spec);
        if (result.unitId !== null) await despawnOwned(page, [result.unitId]);
        const frames = result.frames;
        expect(frames.length > 0, `${spec.factory}: the queue delivered ${spec.unit}`, result.stuck);
        // E2E_KEEP_GOING carries on past a failed expect: a delivery with nothing
        // recorded has nothing further to assert.
        if (!frames.length) continue;
        const last = frames[frames.length - 1];
        section(`${spec.factory}: ${spec.unit} (ticks ${result.start}..${last.tick}); door layers ${result.names.join(', ')}`);
        expect(!result.stuck && !result.expired, `AC-11: the ${spec.unit} left the footprint within ${EXIT_LIMIT_TICKS} ticks`, result.stuck ?? { ticks: last.tick - result.start });
        expect(result.retries === 0, `AC-11: the ${spec.unit} left without the factory re-issuing its exit`, { retries: result.retries });
        expect(result.names.join() === spec.layers.join(), `${ac}: the ${doorName} is ${spec.layers.join(' + ')}`, { names: result.names });

        expect(result.pixels && result.pixels.bodyGap >= MIN_BODY_GAP_PIXELS,
            `AC-8: mid-exit the picture has no body under the door (forcing it on changes at least ${MIN_BODY_GAP_PIXELS} pixels)`, result.pixels);
        log(`  pixels ${JSON.stringify(result.pixels)}`);
        if (result.pixels) {
            spec.layers.forEach((name, i) => {
                expect(result.pixels.layerPixels[i] >= MIN_LAYER_PIXELS,
                    `AC-12: layer ${name} draws at least ${MIN_LAYER_PIXELS} pixels`, { pixels: result.pixels.layerPixels[i] });
            });
            const depth = result.pixels;
            expect(depth.doorOverlap >= MIN_DEPTH_OVERLAP_PIXELS && depth.unitOverDoor === 0,
                `AC-13: inside the factory the ${spec.unit} draws under ${spec.layers[0]}`, depth);
            // A floor layer that lies clear of the unit's spawn point (GAWEAP_1
            // under the Grizzly) has no shared pixel to order, so it decides nothing.
            if (depth.floorOverlap >= MIN_DEPTH_OVERLAP_PIXELS) {
                floorOrdersMeasured++;
                expect(depth.floorOverlap - depth.unitOverFloor <= depth.floorOverlap * MAX_FLOOR_COLOUR_TIES,
                    `AC-13: inside the factory the ${spec.unit} draws over ${spec.layers[1]}`, depth);
            } else {
                log(`  AC-13 floor order unmeasured for ${spec.unit} on ${spec.layers[1]}: ${depth.floorOverlap} shared pixels`);
            }
        }

        // The renderable picks the door up on the first frame after the status
        // changed, so the window opens at the first frame showing the door.
        const openFrom = frames.findIndex((s) => s.animType === spec.door);
        const closedAt = frames.findIndex((s, i) => i > openFrom
            && s.animType !== FACTORY_DEPLOYING && s.animType !== FACTORY_ROOF_DEPLOYING);
        expect(openFrom >= 0 && closedAt > openFrom, 'the door opened and closed again', { openFrom, closedAt, frames: frames.length });
        if (openFrom < 0 || closedAt <= openFrom) continue;
        const open = frames.slice(openFrom, closedAt);
        const bodyShown = open.filter((s) => s.main);
        expect(bodyShown.length === 0, `${ac}: the body sprite is hidden on every frame of the open door`, { shown: bodyShown.length, of: open.length });
        const noBib = open.filter((s) => s.bib === false);
        expect(noBib.length === 0, `${ac}: the bib stays drawn`, { hidden: noBib.length, of: open.length });

        // Retail re-reads link 0 on every draw: this door until the release,
        // the front pair after it. A frame right after the release may still
        // show the last look, because the renderable updates on the next draw.
        const settled = open.filter((s, i) => i === 0 || open[i - 1].released === s.released);
        const wrongDoor = settled.filter((s) => s.animType !== (s.released ? FACTORY_DEPLOYING : spec.door));
        expect(wrongDoor.length === 0, `${ac}: ${doorName} until the unit is released, the front door after it, per tick`,
            { wrong: wrongDoor.length, of: settled.length, ticks: wrongDoor.slice(0, 5).map((s) => s.tick) });
        const holding = settled.filter((s) => !s.released);
        const closing = settled.filter((s) => s.released);
        expect(holding.length > 0, `${ac}: frames recorded before the release`, { holding: holding.length });
        if (!spec.sell) expect(closing.length > 0, `${ac}: frames recorded after the release`, { closing: closing.length });
        spec.layers.forEach((name, i) => {
            const hidden = holding.filter((s) => !s.layerVisible[i]);
            expect(hidden.length === 0, `${ac}: layer ${name} is visible until the release`, { hidden: hidden.length, of: holding.length });
            const seen = [...new Set(holding.map((s) => s.layerFrames[i]))];
            expect(seen.length === 1 && seen[0] === spec.frame, `${ac}: layer ${name} shows retail frame ${spec.frame}`, { seen });
        });
        const noFront = closing.filter((s) => s.animType === FACTORY_DEPLOYING && !s.frontVisible.every(Boolean));
        expect(noFront.length === 0, `${ac}: the front door layers are visible after the release`, { hidden: noFront.length, of: closing.length });

        expect(result.firstMoved !== null, `${ac}: the unit moved off its spawn point`, { firstMoved: result.firstMoved });
        const waited = result.firstMoved - result.start;
        expect(waited >= DOOR_TICKS, `${ac}: the unit waits for the door (DeployTime ${DOOR_TICKS} ticks) before it moves`, { waited });
        log(`  open ${open.length} frames, ticks ${open[0].tick}..${open[open.length - 1].tick}; unit moved after ${waited} ticks`);

        if (spec.sell) {
            const fromUnbuild = frames.findIndex((s) => s.animType === UNBUILD);
            expect(result.soldAt !== null && fromUnbuild >= 0, 'AC-14: the sale started inside the closing window', { soldAt: result.soldAt, fromUnbuild });
            if (fromUnbuild < 0) continue;
            const unbuilding = frames.slice(fromUnbuild);
            const notUnbuild = unbuilding.filter((s) => s.animType !== UNBUILD);
            expect(notUnbuild.length === 0, 'AC-14: nothing replaces the Unbuild once it has started', { replaced: notUnbuild.length, of: unbuilding.length });
            const rewound = unbuilding.filter((s, i) => i > 0 && s.unbuildFrame > unbuilding[i - 1].unbuildFrame);
            expect(rewound.length === 0, 'AC-14: the Unbuild never restarts', { rewound: rewound.length, frames: unbuilding.map((s) => s.unbuildFrame).slice(0, 40) });
            const doorExpired = unbuilding.some((s) => s.doorOpen) && unbuilding.some((s) => !s.doorOpen);
            expect(doorExpired, 'AC-14: the door timer ran out during the Unbuild', { first: unbuilding[0].doorOpen, last: unbuilding[unbuilding.length - 1].doorOpen });
            log(`  sold at tick ${result.soldAt}; Unbuild over ${unbuilding.length} frames, frame ${unbuilding[0].unbuildFrame} -> ${unbuilding[unbuilding.length - 1].unbuildFrame}`);
            continue;
        }

        const idleSample = frames.find((s) => s.status !== DELIVERING);
        const closedTick = frames[closedAt].tick;
        const held = idleSample ? closedTick - idleSample.tick : null;
        expect(held >= DOOR_HOLD_TICKS - 2 && held <= DOOR_HOLD_TICKS + 6,
            `${ac}: the door stays open for the port's closing hold after the unit has cleared (${DOOR_HOLD_TICKS} ticks)`, { held });
        log(`  closed ${held} ticks after the unit cleared`);

        expect(last.status === 0 && last.animType === IDLE && last.layerVisible.every((v) => !v) && last.main,
            'AC-6: the factory is Idle, every door layer hidden, the closed look back', last);
    }
    if (selectedRuns().length === RUNS.length) {
        section('the depth order, over the whole run');
        expect(floorOrdersMeasured >= 2, 'AC-13: at least two deliveries share enough pixels with their floor layer to order them',
            { floorOrdersMeasured });
    }
}
