// Building anim layers and buildup sequences, read as numbers, one building at a
// time (tasks yr-building-anims-missing and yr-buildup-anim-defects, re-check
// 2026-11-22).
//
// Per building, once its buildup is over, the probe reads every anim slot of the
// renderable: visible, state, frame, and the view depth against the body's own.
// `depth` is the view depth of a 3D object (larger = further from the camera),
// the axis `applyArtDepth` / `translateTowardsCamera` move a slot along.
//
//   AC-B1  a powered building draws the ACTIVE (or IDLE) layers its art declares
//          and the frames advance
//   AC-B2  every layer whose art carries ZAdjust < 0 draws IN FRONT of the body
//   AC-B3  an infantryman standing nearer the camera than the body is in front
//          of every layer (no layer floats over him)
//   AC-B5  retail's slot table (SPEC-BAL-14): the Grinder has one IDLE slot
//   AC-B6  a layer's shadow mesh sits on the building's common shadow plane
//          (retail 0x422CA0: the shadow blit ignores the layer's ZAdjust)
//   AC-R5  the Grinder's ball stays still across all 11 idle frames
//   AC-R3  after damage the replayed Idle layer turns above Active
//   AC-B7  layers on each side follow YSort then creation order (YACNST,
//          YAGRND), and a ZAdjust=0 layer of a turreted body is not clipped by
//          it (YAREFN, measured in pixels)
//   AC-B8  at ConditionYellow the ACTIVE slot's art is the Damaged section
//   AC-U1  while BUILDUP plays: its slot is visible, the finished sprite hidden,
//          frames advance, and the slot's depth is the body's own
//   AC-U2  once built: BUILDUP hidden, body visible
//   AC-U3  the last BUILDUP frame matches the finished sprite in the same
//          screen rect (anchor, palette, no shadow frame drawn as colour)
//   AC-U4  a building sold through the game's sell action plays UNBUILD on the
//          body's plane with the finished sprite hidden, and then leaves the map
//   AC-B9  a unit ordered into the Grinder plays YAGRND_B once: the layer shows,
//          its frames advance, the ACTIVE layer is hidden and comes back after
//
// The scene is one a player can build: the local player's ConstructionWorker
// decides every site (canPlaceAt) and places every building (placeAt), so the
// yards stand on water and nothing stands on a tree. Infantry is placed only on
// cells its own speed type can stand on (a SEAL on water). Every stage removes
// what it placed, and asserts that no other building or vehicle paints inside the
// subject's screen rect while the subject is captioned.
//
// Run (game speed 6, assets from the main checkout):
//   python scripts/e2e/e2e-run.py <lane> --tree <worktree> -- bun e2e/run.mjs building-anim-layers
import {
    AnimationType, ObjectType, OrderType, LandType,
    sample, spawnOnTile, orderUnits, orFail,
    caption, markAction, revealCast, frameCast, frameOn, actionMark,
} from '../lib/game.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { layerPixelProbe, overlapProbe } from '../lib/buildingPixels.mjs';

export const map = 'bayopigs.map';

export const description =
    'Building anim layers (reactors, radars, MCV, grinder, clone vats, slave miner, yards, war factories) '
    + 'in front of the body, animating, behind infantry; buildup sequences on land, open water and shore; '
    + 'a unit ground in the Grinder and the Grinder sold';

const POLL_MS = 100;
const BUILDUP_POLLS = 200;
const PHASE_SAMPLES = 10;
const PHASE_MS = 500;
/** A buildup slot must sit on the body's own plane (retail has no BuildupZAdjust). */
const BUILDUP_DEPTH_TOLERANCE = 0.2;
/** A layer's shadow mesh may sit this far (view units) from the body's own shadow plane. */
const SHADOW_PLANE_TOLERANCE = 0.3;
/** The last buildup frame against the finished sprite: at most this share of the painted pixels may be
 *  painted by one render only (anchor, silhouette): measured 0.1% on the Bio Reactor and 3-6% on the yard,
 *  whose cranes and water turn while the buildup's last frame is one fixed pose ... */
const BUILDUP_SILHOUETTE_MAX = 0.10;
/** ... and the mean per-channel difference over the painted pixels stays under this (palette, a shadow
 *  frame drawn as colour would push it far over; measured 3 on the Bio Reactor and 8 on the yard, of 255). */
const BUILDUP_COLOUR_MAX = 12;
/** A layer must keep at least this share of its own pixels visible against the body. */
const LAYER_VISIBLE_MIN = 0.9;
/** Minimum visible contribution from the one-shot grind pass in the full scene. */
const GRIND_PIXELS_MIN = 5000;
/** A site keeps this many tiles to every other building and vehicle (the MCV, the map's civilians), so no sprite
 *  reaches into the subject's screen rect. */
const SITE_CLEARANCE = 6;
/** Two plants cover the largest single drain of the cast (NACLON, Power=-200). */
const POWER_PLANTS = 2;
/** The plants stand this many tiles from the MCV, clear of every stage's site. */
const POWER_PLANT_RING = 14;
/** Where a shipyard goes: water only (WaterBound=yes), with a SEAL for the infantry ring. */
const OPEN_WATER = { shore: false, infantry: 'GHOST' };
const SHORE = { shore: true, infantry: 'GHOST' };

const A = AnimationType;

/**
 * name -> what the art promises.
 *  moving    anim types whose frames must advance while the building stands powered
 *  order     [front, back] type pairs: every slot of `front` has a smaller view depth
 *            than every slot of `back` (the art's YSort - ZAdjust ranking)
 *  slotCount slot counts retail's table allows
 *  pixels    layer -> least visible pixels, for layers whose visibility against the body is read in pixels
 *  damaged   the ACTIVE slot swaps to its Damaged section at ConditionYellow
 *  where     site options for findSite (a shipyard goes on water)
 */
const STAGE = [
    { name: 'NAPOWR', moving: [A.ACTIVE], damaged: true },
    { name: 'GAPOWR', moving: [A.ACTIVE] },
    { name: 'NANRCT', moving: [A.ACTIVE] },
    { name: 'YAPOWR', moving: [A.ACTIVE] },
    { name: 'NACLON', moving: [A.ACTIVE] },
    { name: 'NARADR', moving: [A.ACTIVE] },
    { name: 'NAPSIS', moving: [A.ACTIVE] },
    // At equal YSort the newest layer covers the older ones.
    { name: 'YACNST', moving: [A.ACTIVE], order: [[A.PRODUCTION, A.ACTIVE], [A.ACTIVE, A.IDLE]] },
    // YAGRND_D covers the turning YAGRND_A until damage replay. No IdleAnimTwo (SPEC-BAL-14).
    { name: 'YAGRND', moving: [A.IDLE], order: [[A.SPECIAL, A.ACTIVE], [A.ACTIVE, A.IDLE]], slotCount: { [A.IDLE]: 1 } },
    // Deployed Slave Miner: Turret=yes makes the body flat and lifted one
    // ISO_WORLD_SCALE towards the camera; YAREFN_A (ZAdjust=0) is a two-frame lamp.
    //   pixels: the least number of the layer's own pixels that must show in the full scene (measured
    //   13220 body, 1484-1724 YAREFN_A (a two-frame lamp), 610 turret) and a share of 90%.
    // It stands beside ore, as a player deploys it: with none in SlaveMinerShortScan it packs up and drives off.
    { name: 'YAREFN', moving: [A.IDLE], pixels: { body: 10000, 'slot:0:0': 1200, turret: 500 }, where: { ore: true } },
    { name: 'NAYARD', moving: [A.IDLE, A.ACTIVE], where: OPEN_WATER },
    { name: 'GAYARD', moving: [], where: OPEN_WATER },
    { name: 'YAYARD', moving: [], where: OPEN_WATER },
    // The war factories' layers only; their doors and roofs belong to
    // yr-factory-exit-texture-artifacts.
    { name: 'GAWEAP', moving: [] },
    { name: 'NAWEAP', moving: [] },
    { name: 'YAWEAP', moving: [] },
];

/** The view depths of the infantrymen still alive in one probe row. */
const liveDepths = (row) => row.infantryDepths.filter((depth) => depth !== null);

const typeName = (value) =>
    Object.keys(AnimationType).find((key) => AnimationType[key] === value) ?? String(value);

/**
 * One reading of the building: the body and every slot of every anim type.
 * `infKeys` are the cast keys of the infantrymen to read.
 */
const probe = ([key, infKeys]) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[key];
    if (!building) return { error: `no cast member '${key}'` };
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    if (!renderable) return { error: `no renderable for ${key}` };
    const camera = debug.worldScene.camera;
    const viewDepth = (object3D) => {
        if (!object3D) return null;
        const m = object3D.matrixWorld.elements;
        const e = camera.matrixWorldInverse.elements;
        return Number((-(e[2] * m[12] + e[6] * m[13] + e[10] * m[14] + e[14])).toFixed(1));
    };
    const slots = [];
    for (const [type, objects] of renderable.animObjects.entries()) {
        const data = renderable.animArtProps?.getByType?.(type) ?? [];
        objects.forEach((object, index) => {
            const animation = renderable.animations.get(object);
            slots.push({
                type,
                index,
                art: data[index]?.name,
                zAdjust: data[index]?.zAdjust ?? 0,
                visible: !!object.get3DObject().visible,
                state: animation?.getState?.(),
                frame: animation?.getCurrentFrame?.(),
                depth: viewDepth(object.get3DObject()),
                shadowDepth: viewDepth(object.getShadowMesh?.()),
            });
        });
    }
    const infantryDepths = (infKeys ?? []).map((infKey) => {
        const infantry = window.__e2eCast[infKey];
        const infantryRenderable = infantry ? debug.renderableManager.getRenderableByGameObject(infantry) : null;
        return viewDepth(infantryRenderable?.get3DObject?.());
    });
    return {
        tick: debug.game.currentTick,
        buildStatus: building.buildStatus,
        mainVisible: renderable.mainObj ? !!renderable.mainObj.get3DObject().visible : null,
        mainDepth: viewDepth(renderable.mainObj?.get3DObject()),
        bodyShadowDepth: viewDepth(renderable.mainObj?.getShadowMesh?.()),
        bodyLifted: !!renderable.mainObj?.getFlat?.(),
        unitsGround: building.grinderTrait?.getUnitsGround() ?? null,
        infantryDepths,
        slots,
    };
};

const castAdd = (page, key, id) => page.evaluate(([name, objectId]) => {
    window.__e2eCast ??= { game: window.__ra2debug.game };
    window.__e2eCast[name] = window.__ra2debug.game.getObjectById(objectId);
}, [key, id]);

const castClear = (page) => page.evaluate(() => {
    window.__e2eCast = { game: window.__ra2debug.game };
});

/**
 * In-page helpers shared by the site search and the infantry ring: the cells
 * around a foundation that `infantry` can stand on, by the engine's own terrain
 * check, with nothing but smudges on them.
 */
const installSiteHelpers = (page) => page.evaluate((infantryType) => {
    const game = window.__ra2debug.game;
    window.__bldgSite = {
        ring(rx, ry, foundation, infantry) {
            const rules = game.rules.getObject(infantry, infantryType);
            const cells = [];
            for (let i = -1; i <= foundation.width; i++) {
                for (let j = -1; j <= foundation.height; j++) {
                    if (i >= 0 && i < foundation.width && j >= 0 && j < foundation.height) continue;
                    const tile = game.map.tiles.getByMapCoords(rx + i, ry + j);
                    const free = !!tile && game.map.isWithinBounds(tile)
                        && game.map.terrain.getPassableSpeed(tile, rules.speedType, true, false) > 0
                        && game.map.getGroundObjectsOnTile(tile).every((object) => object.isSmudge());
                    cells.push({ rx: rx + i, ry: ry + j, free, front: i === foundation.width && j === foundation.height });
                }
            }
            return cells;
        },
    };
}, ObjectType.Infantry);

/**
 * One infantryman on every cell of the ring that can hold him, so the whole
 * front is covered whichever way the camera's depth axis runs. Returns the cast
 * keys; the probe reports each one's view depth.
 */
const ringInfantry = async (page, building, infantry) => {
    const cells = await page.evaluate(([id, name]) => {
        const object = window.__ra2debug.game.getObjectById(id);
        return window.__bldgSite.ring(object.tile.rx, object.tile.ry, object.getFoundation(), name)
            .filter((cell) => cell.free);
    }, [building.id, infantry]);
    const keys = [];
    for (const cell of cells) {
        const result = orFail(await spawnOnTile(page, infantry, ObjectType.Infantry, cell),
            `spawn ${infantry} at ${cell.rx},${cell.ry}`);
        const key = `inf${keys.length}`;
        await castAdd(page, key, result.id);
        keys.push(key);
    }
    return keys;
};

const waitBuilt = (page, key) => sample(page, probe, {
    every: POLL_MS, times: BUILDUP_POLLS, arg: [key, []],
    until: (row) => !row.error
        && row.slots.every((slot) => slot.type !== AnimationType.BUILDUP || !slot.visible),
});

const buildupRows = (rows) => rows.filter((row) =>
    row.slots.some((slot) => slot.type === AnimationType.BUILDUP && slot.visible));

/** Assertions on a BUILDUP sample series (AC-U1/AC-U2). */
const checkBuildup = (rows, label, expect) => {
    const broken = rows.find((row) => row.error);
    if (broken) throw new Error(broken.error);
    const during = buildupRows(rows);
    const after = rows.filter((row) => !during.includes(row));
    expect(during.length >= 3, `${label}: the buildup sequence really played`, { polls: during.length });
    const frames = during.map((row) => row.slots.find((slot) => slot.type === AnimationType.BUILDUP).frame);
    expect(new Set(frames).size > 1, `${label}: the buildup frames advance`, { frames });
    expect(during.every((row) => row.mainVisible === false),
        `${label}: the finished sprite is hidden while the buildup plays`,
        { mainVisible: during.map((row) => row.mainVisible) });
    const gap = Math.max(...during.map((row) => Math.abs(
        row.slots.find((slot) => slot.type === AnimationType.BUILDUP).depth - row.mainDepth)));
    expect(gap < BUILDUP_DEPTH_TOLERANCE,
        `${label}: the buildup draws at the body's own depth`,
        { biggestGap: Number(gap.toFixed(2)), body: during[0].mainDepth });
    expect(after.length >= 1 && after.every((row) => row.mainVisible === true),
        `${label}: once built the finished sprite is shown and the buildup hidden`,
        { mainVisible: after.map((row) => row.mainVisible) });
};

/** AC-U3: the last buildup frame against the finished sprite, drawn alone in the same rect. */
const checkBuildupPixels = async (page, id, label, expect, log) => {
    const reading = await page.evaluate(layerPixelProbe, [id, ['buildup-match']]);
    const match = reading.layers['buildup-match'];
    log(`  ${label} last buildup frame vs finished sprite: ${JSON.stringify(match)}`);
    expect(!match.error && match.own > 200 && match.body > 200,
        `${label}: both the last buildup frame and the finished sprite paint pixels`, match);
    expect(match.silhouetteShare < BUILDUP_SILHOUETTE_MAX,
        `${label}: the last buildup frame has the finished sprite's anchor and silhouette`, match);
    expect(match.meanAbsDiff < BUILDUP_COLOUR_MAX,
        `${label}: the last buildup frame has the finished sprite's palette (no shadow frame in colour)`, match);
};

/** While `label` is captioned, no other building or vehicle may paint inside the subject's screen rect. */
const checkUnobstructed = async (page, id, label, expect, log) => {
    const reading = await page.evaluate(overlapProbe, [id]);
    log(`  ${label} screen rect: ${JSON.stringify(reading)}`);
    expect(reading.subjectPixels > 200, `${label}: the subject paints pixels on screen`, reading);
    expect(reading.overlaps.length === 0, `${label}: no other building or vehicle overlaps its screen rect`, reading);
};

/** The ids the local player owns now: what a stage must leave standing when it clears up. */
const ownedIds = (page) => page.evaluate(() =>
    window.__ra2debug.localPlayer.getOwnedObjects().map((object) => object.id));

/**
 * Take everything the local player gained since `known` off the map (the
 * building, the infantry ring, a sale's crew, a Slave Miner's slaves), the way a
 * sale ends (unspawn, dispose), with no explosion, crew or radiation. Buildings
 * go first, so a miner cannot replace a slave that has just been removed.
 */
const clearStage = async (page, known) => {
    await page.evaluate((keep) => {
        const game = window.__ra2debug.game;
        const gained = window.__ra2debug.localPlayer.getOwnedObjects()
            .filter((object) => !keep.includes(object.id) && object.isSpawned && !object.isDestroyed);
        gained.sort((x, y) => Number(!!y.isBuilding?.()) - Number(!!x.isBuilding?.()));
        for (const object of gained) {
            object.unitOrderTrait?.cancelAllTasks();
            game.unspawnObject(object);
            object.dispose();
        }
    }, known);
    await page.waitForTimeout(600);
};

/** The 4x4 footprint tiles a building at `tile` covers plus a one-tile margin, for reveal and frame. */
const footprint = (tile, size = 4) => {
    const tiles = [];
    for (let i = -1; i <= size; i++) for (let j = -1; j <= size; j++) tiles.push({ rx: tile.rx + i, ry: tile.ry + j });
    return tiles;
};

let markedOnce = false;
let markAt = null;
let shownCaption = null;
/**
 * Take the shroud off the chosen site, frame it, caption and mark the
 * recording, so everything after this call (a buildup included) happens on a
 * lit, framed, recorded scene.
 */
async function frameSite(ctx, tile, line, extraTiles) {
    const { page, expect } = ctx;
    await frameOn(page, tile);
    const revealed = await revealCast(page, null, { extraTiles });
    expect(revealed.clear, `the site ${tile.rx},${tile.ry} is out of the shroud`, revealed);
    const framed = await frameCast(page, null, { extraTiles });
    expect(framed.visible, `the site ${tile.rx},${tile.ry} is on screen`, framed);
    if (!markedOnce) {
        markedOnce = true;
        await markAction(page, { caption: line });
        markAt = actionMark.at;
        shownCaption = line;
        logClipTime(ctx, line);
    } else {
        await showCaption(ctx, line);
        // frameOn restarts the recording mark; keep the first one.
        actionMark.at = markAt;
    }
}

/** Put `line` up once, and log where it starts in the clip. */
const showCaption = async (ctx, line) => {
    if (line === shownCaption) return;
    shownCaption = line;
    await caption(ctx.page, line);
    if (markAt !== null) logClipTime(ctx, line);
};

/** Where a caption starts, in seconds after the recording mark, so a reviewer can go straight to it. */
const logClipTime = (ctx, line) =>
    ctx.log(`  clip +${((Date.now() - markAt) / 1000).toFixed(1)}s: ${line.split('\n').pop()}`);

/**
 * The nearest site the local player's ConstructionWorker accepts for `name`,
 * whose ring holds the infantry: the cell in front of the foundation and at
 * least half of the ring, and SITE_CLEARANCE tiles to every other building and vehicle.
 * `shore` is for a water building: true wants land in the ring, false wants
 * water all around. `ore` wants ore inside the Slave Miner's short scan.
 */
const findSite = (page, name, { minRing = 3, maxRing = 100, shore = null, infantry = 'E1', ore = false } = {}) =>
    page.evaluate(([typeName, from, to, wantShore, ringUnit, water, buildingType, clearance, wantOre, oreLand]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const worker = game.getConstructionWorker(debug.localPlayer);
        const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isSpawned && object.isVehicle?.());
        if (!anchor) return { error: 'the local player has no vehicle to search around' };
        const foundation = game.art.getObject(typeName, buildingType).foundation;
        const isWater = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry)?.landType === water;
        const others = game.getWorld().getAllObjects()
            .filter((object) => (object.isBuilding?.() || object.isVehicle?.()) && object.isSpawned
                && !object.isDestroyed && !object.rules.invisibleInGame);
        const keepsClear = (rx, ry) => others.every((other) => {
            const size = other.getFoundation?.() ?? { width: 1, height: 1 };
            const gapX = Math.max(other.tile.rx - (rx + foundation.width), rx - (other.tile.rx + size.width));
            const gapY = Math.max(other.tile.ry - (ry + foundation.height), ry - (other.tile.ry + size.height));
            return Math.max(gapX, gapY) >= clearance;
        });
        // Two cells inside the scan, so the miner's own radial search cannot just miss the ore.
        const oreReach = game.rules.general.slaveMinerShortScan - 2;
        const nearOre = (rx, ry) => {
            for (let i = -oreReach; i < foundation.width + oreReach; i++) {
                for (let j = -oreReach; j < foundation.height + oreReach; j++) {
                    if (game.map.tiles.getByMapCoords(rx + i, ry + j)?.landType === oreLand) return true;
                }
            }
            return false;
        };
        for (let ring = from; ring <= to; ring++) {
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const rx = anchor.tile.rx + dx;
                    const ry = anchor.tile.ry + dy;
                    const tile = game.map.tiles.getByMapCoords(rx, ry);
                    if (!tile || !worker.canPlaceAt(typeName, tile, { normalizedTile: true, ignoreAdjacent: true })) continue;
                    if (!keepsClear(rx, ry) || (wantOre && !nearOre(rx, ry))) continue;
                    const cells = window.__bldgSite.ring(rx, ry, foundation, ringUnit);
                    if (!cells.find((cell) => cell.front)?.free) continue;
                    if (cells.filter((cell) => cell.free).length * 2 < cells.length) continue;
                    if (wantShore !== null) {
                        const landInRing = cells.some((cell) => game.map.tiles.getByMapCoords(cell.rx, cell.ry)
                            && !isWater(cell.rx, cell.ry));
                        if (landInRing !== wantShore) continue;
                    }
                    return { rx, ry };
                }
            }
        }
        return { error: `no site for ${typeName} within ${to} tiles (shore=${wantShore})` };
    }, [name, minRing, maxRing, shore, infantry, LandType.Water, ObjectType.Building, SITE_CLEARANCE, ore, LandType.Tiberium]);

/**
 * Place `name` the way the player's placement does: the ConstructionWorker
 * refuses a site its rules do not allow. `ignoreAdjacent` stands in for the base
 * this scene does not have.
 */
const placeBuilding = (page, name, tile) => page.evaluate(([typeName, rx, ry]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const worker = game.getConstructionWorker(debug.localPlayer);
    const target = game.map.tiles.getByMapCoords(rx, ry);
    if (!target) return { error: `no tile at ${rx},${ry}` };
    if (!worker.canPlaceAt(typeName, target, { normalizedTile: true, ignoreAdjacent: true })) {
        return { error: `canPlaceAt refuses ${typeName} at ${rx},${ry}` };
    }
    const [building] = worker.placeAt(typeName, target, true);
    return { id: building.id, name: building.name, tile: { rx, ry } };
}, [name, tile.rx, tile.ry]);

/** Open the map around the MCV, so canPlaceAt judges the ground and not the shroud; then power the scene. */
async function prepareField(ctx) {
    const { page, log } = ctx;
    await installSiteHelpers(page);
    await page.evaluate(() => {
        const debug = window.__ra2debug;
        const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isSpawned && object.isVehicle?.());
        debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer).revealAround(anchor.tile, 44);
    });
    await page.waitForTimeout(500);
    await castClear(page);
    for (let index = 0; index < POWER_PLANTS; index++) {
        const site = orFail(await findSite(page, 'GAPOWR', { minRing: POWER_PLANT_RING }), 'find a site for a power plant');
        const plant = orFail(await placeBuilding(page, 'GAPOWR', site), 'place a power plant');
        await castAdd(page, 'plant', plant.id);
        await waitBuilt(page, 'plant');
        log(`  power plant GAPOWR#${plant.id} at ${site.rx},${site.ry}`);
    }
}

/** One buildup run at a chosen site, framed and recorded first (AC-U1..U3). */
async function buildupAt(ctx, name, where, label) {
    const { page, expect, table, section, log } = ctx;
    section(label);
    await castClear(page);
    const known = await ownedIds(page);
    const tile = orFail(await findSite(page, name, where), `find a site for ${label}`);
    log(`  ${label} at ${tile.rx},${tile.ry}`);
    const line = `building-anim-layers · game speed 6\n${label} · AC-U1 AC-U2 AC-U3`;
    await showCaption(ctx, line);
    await frameSite(ctx, tile, line, footprint(tile));
    const placed = orFail(await placeBuilding(page, name, tile), `place ${name} at the site`);
    await castAdd(page, 'bldg', placed.id);
    const rows = await sample(page, probe, {
        every: POLL_MS, times: BUILDUP_POLLS, arg: ['bldg', []],
        until: (row, all) => all.filter((r) => !r.error && !buildupRows([r]).length).length >= 2,
    });
    table(`  ${label}`, rows.map((row, index) => ({
        i: index, tick: row.tick, main: row.mainVisible, buildup: row.slots
            .filter((slot) => slot.type === AnimationType.BUILDUP)
            .map((slot) => `${slot.visible ? 'v' : 'h'}@${slot.frame}/${slot.depth}`).join(' '),
    })), ['i', 'tick', 'main', 'buildup']);
    checkBuildup(rows, label, expect);
    await checkBuildupPixels(page, placed.id, label, expect, log);
    await checkUnobstructed(page, placed.id, label, expect, log);
    await page.waitForTimeout(1200);
    await clearStage(page, known);
}

async function stageBuildup(ctx) {
    await buildupAt(ctx, 'YAPOWR', {}, 'YAPOWR buildup on land');
    await buildupAt(ctx, 'NAYARD', OPEN_WATER, 'NAYARD buildup on open water');
    await buildupAt(ctx, 'NAYARD', SHORE, 'NAYARD buildup on the shore');
    ctx.log('  the sorting of a yard against the water surface and the shore tiles stays a human look at the recording');
}

// Read the composed ball, including every building layer. Keep foreign movers
// and damage fires out of the measurement even if they cross the site.
const ballProbe = ([idleType, art]) => {
    const debug = window.__ra2debug;
    const building = debug.renderableManager.getRenderableByGameObject(window.__e2eCast.bldg);
    const idle = building.animObjects.get(idleType)[0];
    const animation = building.animations.get(idle);
    if (animation.props.getArt().name !== art) return { pending: true };
    if (!idle.get3DObject().visible) throw new Error(`${art} is hidden`);
    const root = building.get3DObject();
    const hide = [...root.parent.children, ...building.fireObjects.map(fire => fire.get3DObject())]
        .filter(object => object !== root && object.visible);
    const { camera, viewport: vp, scene, meshBatchManager } = debug.worldScene;
    const three = debug.renderer.renderer;
    const gl = three.getContext();
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const bottom = three.domElement.height / ratio - vp.y - vp.height;
    try {
        for (const object of hide) object.visible = false;
        three.setViewport(vp.x, bottom, vp.width, vp.height);
        three.setScissor(vp.x, bottom, vp.width, vp.height);
        three.setScissorTest(true);
        // Discard the first draw after changing batch visibility (buildingPixels.mjs).
        for (let pass = 0; pass < 2; pass++) {
            meshBatchManager?.updateMeshes(camera);
            three.clear();
            three.render(scene, camera);
        }
        // ShpBuilder centres the 320x220 image at its floored draw offset.
        // SpriteUtils scales each pixel by cos(camera yaw) before projection.
        const anchor = idle.get3DObject();
        const point = anchor.getWorldPosition(anchor.position.clone()).project(camera);
        const { offset, scale } = idle.builder;
        const unit = scale * Math.cos(camera.rotation.y);
        const x = px => Math.round(ratio * (vp.x + vp.width / 2 * (1 + point.x +
            (Math.floor(offset.x) + px - 160) * unit * camera.projectionMatrix.elements[0])));
        const y = py => Math.round(ratio * (bottom + vp.height / 2 * (1 + point.y -
            (Math.floor(offset.y) + py - 110) * unit * camera.projectionMatrix.elements[5])));
        const left = x(151), low = y(101), width = x(168) - left, height = y(79) - low;
        if (width <= 0 || height <= 0 || left < 0 || low < 0 ||
            left + width > gl.drawingBufferWidth || low + height > gl.drawingBufferHeight) {
            throw new Error('Grinder ball outside the canvas');
        }
        const pixels = new Uint8Array(width * height * 4);
        gl.readPixels(left, low, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return { frame: idle.getFrame(), pixels: pixels.join(',') };
    } finally {
        for (const object of hide) object.visible = true;
        three.setScissorTest(false);
        meshBatchManager?.updateMeshes(camera);
        debug.renderer.render();
    }
};

async function checkGrinderBall(ctx, damaged) {
    const label = damaged ? 'AC-R3 at 40% health the ball turns' : 'AC-R5 the idle ball stays still';
    await showCaption(ctx, `building-anim-layers · game speed 6\nYAGRND · ${label}`);
    const frames = new Set(), images = new Set();
    await sample(ctx.page, ballProbe, {
        every: POLL_MS, times: 120, arg: [A.IDLE, damaged ? 'YAGRND_AD' : 'YAGRND_A'],
        until: row => {
            if (row.pending) return false;
            frames.add(row.frame);
            images.add(row.pixels);
            return frames.size >= 11;
        },
    });
    ctx.expect(frames.size >= 11 && (damaged ? images.size > 1 : images.size === 1),
        label, { frames: [...frames], distinctImages: images.size });
}

async function stageBuilding(entry, ctx) {
    const { page, expect, table, section, log } = ctx;
    section(entry.name);
    await castClear(page);
    const claims = ['AC-B2', 'AC-B3', 'AC-B6'];
    if (entry.moving.length) claims.unshift('AC-B1');
    if (entry.order || entry.pixels) claims.push('AC-B7');
    if (entry.damaged) claims.push('AC-B8');
    // The finished-state checks need no buildup on camera, so the building is placed first and the
    // scene is then revealed, framed, captioned and marked around it and its infantry.
    const known = await ownedIds(page);
    const where = entry.where ?? {};
    const site = orFail(await findSite(page, entry.name, where), `find a site for ${entry.name}`);
    const line = `building-anim-layers · game speed 6\n${entry.name} · ${claims.join(' ')}`;
    await showCaption(ctx, line);
    // The camera goes to the site first, so the building is not raised off screen under an empty frame.
    await frameOn(page, site);
    if (markAt !== null) actionMark.at = markAt;
    const building = orFail(await placeBuilding(page, entry.name, site), `place ${entry.name}`);
    await castAdd(page, 'bldg', building.id);
    log(`  ${entry.name}#${building.id} at ${building.tile.rx},${building.tile.ry}`);
    const built = await waitBuilt(page, 'bldg');
    const brokenBuild = built.find((row) => row.error);
    if (brokenBuild) throw new Error(brokenBuild.error);
    const infKeys = await ringInfantry(page, building, where.infantry ?? 'E1');
    expect(infKeys.length > 0, `${entry.name}: infantry stand around the foundation`, { count: infKeys.length });
    await frameSite(ctx, building.tile, line, footprint(building.tile));
    const revealed = await revealCast(page);
    expect(revealed.clear, `${entry.name} and the infantry are out of the shroud`, revealed);
    const framed = await frameCast(page);
    expect(framed.visible, `${entry.name} and the infantry are on screen`, framed);
    await checkUnobstructed(page, building.id, entry.name, expect, log);

    const rows = await sample(page, probe, {
        every: PHASE_MS, times: PHASE_SAMPLES, arg: ['bldg', infKeys],
    });
    const broken = rows.find((row) => row.error);
    if (broken) throw new Error(broken.error);
    table(`  ${entry.name} layers (type:art@frame/depth)`, rows.map((row, index) => ({
        i: index,
        tick: row.tick,
        main: row.mainDepth,
        nearestInf: Math.round(Math.min(...liveDepths(row)) - row.mainDepth),
        layers: row.slots
            .filter((slot) => slot.visible)
            .map((slot) => `${typeName(slot.type)}:${slot.art}@${slot.frame}/${slot.depth}`).join(' '),
    })), ['i', 'tick', 'main', 'nearestInf', 'layers']);

    const first = rows[0];
    const declared = first.slots;
    expect(declared.length > 0, `${entry.name}: the art declares anim slots`, { slots: declared.length });

    // SPEC-BAL-14: the slot counts retail's table allows.
    for (const [type, count] of Object.entries(entry.slotCount ?? {})) {
        const n = declared.filter((slot) => slot.type === Number(type)).length;
        expect(n === count, `${entry.name}: ${count} ${typeName(Number(type))} slot(s), as retail's slot table`, { n });
    }

    // AC-B1: the moving types show at least one visible slot whose frame changes.
    for (const type of entry.moving) {
        const ofType = declared.filter((slot) => slot.type === type);
        expect(ofType.length > 0, `${entry.name}: has ${typeName(type)} slots`, { n: ofType.length });
        const visibleEvery = rows.every((row) => row.slots.some((slot) => slot.type === type && slot.visible));
        expect(visibleEvery, `${entry.name}: a ${typeName(type)} layer is visible in every sample`,
            { visible: rows.map((row) => row.slots.filter((slot) => slot.type === type && slot.visible).length) });
        const frameSeries = rows.map((row) => JSON.stringify(
            row.slots.filter((slot) => slot.type === type && slot.visible).map((slot) => slot.frame)));
        expect(new Set(frameSeries).size > 1, `${entry.name}: ${typeName(type)} frames advance`, { frameSeries });
    }

    // AC-B2: every visible layer with ZAdjust < 0 is in front of the body.
    for (const row of rows) {
        const behind = row.slots.filter((slot) => slot.visible && slot.type !== AnimationType.BUILDUP
            && slot.zAdjust < 0 && !(slot.depth <= row.mainDepth - 0.5));
        expect(behind.length === 0, `${entry.name}: no ZAdjust<0 layer sits behind the body (tick ${row.tick})`,
            { behind: behind.map((slot) => `${slot.art}:${slot.depth}`), body: row.mainDepth });
    }

    // AC-B3: an infantryman nearer the camera than the body is in front of every layer. A dead man has
    // no depth (null), and null compares as 0, so only the living are compared and all must be alive.
    expect(rows.every((row) => liveDepths(row).length === infKeys.length),
        `${entry.name}: all ${infKeys.length} infantrymen are alive in every sample`,
        { alive: rows.map((row) => liveDepths(row).length) });
    expect(rows.every((row) => liveDepths(row).some((d) => d < row.mainDepth - 1)),
        `${entry.name}: at least one infantryman stands nearer the camera than the body`,
        { depths: rows[0].infantryDepths, body: rows[0].mainDepth });
    for (const row of rows) {
        const near = liveDepths(row).filter((d) => d < row.mainDepth - 1);
        const over = row.slots.filter((slot) => slot.visible && near.some((d) => slot.depth <= d));
        expect(over.length === 0,
            `${entry.name}: no layer floats in front of ${near.length} nearer infantrymen (tick ${row.tick})`,
            { near, over: over.map((slot) => `${slot.art}:${slot.depth}`) });
    }

    // AC-B6: every layer's shadow mesh stays on ONE plane whatever the layer's art depth, and for a body that
    // is not lifted (a turreted body is flat and lifted one ISO_WORLD_SCALE towards the camera, Building.ts)
    // that plane is the body's own shadow plane.
    for (const row of rows) {
        const shadowed = row.slots.filter((slot) => slot.shadowDepth !== null && slot.type !== AnimationType.BUILDUP);
        if (shadowed.length === 0) continue;
        const spread = Math.max(...shadowed.map((slot) => slot.shadowDepth)) - Math.min(...shadowed.map((slot) => slot.shadowDepth));
        expect(spread <= SHADOW_PLANE_TOLERANCE, `${entry.name}: all layer shadows sit on one plane (tick ${row.tick})`,
            { spread: Number(spread.toFixed(2)), shadows: shadowed.map((slot) => `${slot.art}:${slot.shadowDepth}`) });
        if (!row.bodyLifted) {
            const off = shadowed.filter((slot) => Math.abs(slot.shadowDepth - row.bodyShadowDepth) > SHADOW_PLANE_TOLERANCE);
            expect(off.length === 0, `${entry.name}: layer shadows sit on the body's shadow plane (tick ${row.tick})`,
                { body: row.bodyShadowDepth, off: off.map((slot) => `${slot.art}:${slot.shadowDepth}`) });
        }
    }

    // AC-B7: layers against each other, by the art's ranking.
    for (const [front, back] of entry.order ?? []) {
        const fronts = first.slots.filter((slot) => slot.type === front);
        const backs = first.slots.filter((slot) => slot.type === back);
        expect(fronts.length > 0 && backs.length > 0, `${entry.name}: has ${typeName(front)} and ${typeName(back)} slots`,
            { fronts: fronts.length, backs: backs.length });
        const worstFront = Math.max(...fronts.map((slot) => slot.depth));
        const bestBack = Math.min(...backs.map((slot) => slot.depth));
        expect(worstFront < bestBack, `${entry.name}: every ${typeName(front)} layer draws in front of every ${typeName(back)} layer`,
            { front: fronts.map((slot) => `${slot.art}:${slot.depth}`), back: backs.map((slot) => `${slot.art}:${slot.depth}`) });
    }

    // AC-B7 (pixels): a layer the body could clip keeps its pixels.
    if (entry.pixels) {
        // BLDG_DUMP_DIR=<dir> also writes the full and the bare render as PNG, to look at what was counted.
        const dumpDir = process.env.BLDG_DUMP_DIR;
        const reading = await page.evaluate(layerPixelProbe, [building.id, Object.keys(entry.pixels), !!dumpDir]);
        if (dumpDir) {
            fs.mkdirSync(dumpDir, { recursive: true });
            for (const [key, file] of [['scenePng', 'scene.png'], ['barePng', 'bare.png']]) {
                fs.writeFileSync(path.join(dumpDir, `${entry.name}-${file}`), Buffer.from(reading.layers[key].split(',')[1], 'base64'));
                delete reading.layers[key];
            }
        }
        log(`  ${entry.name} layer pixels: ${JSON.stringify(reading.layers)}`);
        for (const [key, least] of Object.entries(entry.pixels)) {
            const layer = reading.layers[key];
            expect(!layer.error && layer.own > 50, `${entry.name}: ${key} paints pixels of its own`, layer);
            expect(layer.contribution >= least, `${entry.name}: ${key} shows at least ${least} pixels in the full scene`, layer);
            expect(layer.share >= LAYER_VISIBLE_MIN,
                `${entry.name}: ${key} keeps at least ${LAYER_VISIBLE_MIN * 100}% of its pixels in the full scene`, layer);
        }
    }

    const hurt = (fraction) => page.evaluate((f) => {
        const game = window.__ra2debug.game;
        const trait = window.__e2eCast.bldg.healthTrait;
        trait.applyHitPoints(Math.max(1, Math.floor(trait.getMaxHitPoints() * f)), game);
    }, fraction);
    if (entry.name === 'YAGRND') {
        await clearStage(page, [...known, building.id]);
        await checkGrinderBall(ctx, false);
        await hurt(0.4);
        await checkGrinderBall(ctx, true);
    }

    // AC-B8: past the yellow condition the ACTIVE slot plays the Damaged section, healed back it plays the plain one.
    if (entry.damaged) {
        const artOf = () => page.evaluate(() => {
            const debug = window.__ra2debug;
            const renderable = debug.renderableManager.getRenderableByGameObject(window.__e2eCast.bldg);
            return (renderable.animObjects.get(2) ?? []).map((slot) => renderable.animations.get(slot).props.getArt().name);
        });
        const whole = await artOf();
        await hurt(0.4);
        await page.waitForTimeout(800);
        const yellow = await artOf();
        await hurt(1);
        await page.waitForTimeout(800);
        const healed = await artOf();
        log(`  ${entry.name} ACTIVE art: whole ${whole}, at 40% ${yellow}, healed ${healed}`);
        expect(whole.length > 0 && whole.every((n) => n === `${entry.name}_A`), `${entry.name}: the whole building plays ${entry.name}_A`, { whole });
        expect(yellow.length > 0 && yellow.every((n) => n === `${entry.name}_AD`), `${entry.name}: at 40% health the ACTIVE slot plays ${entry.name}_AD`, { yellow });
        expect(healed.length > 0 && healed.every((n) => n === `${entry.name}_A`), `${entry.name}: healed back it plays ${entry.name}_A again`, { healed });
    }

    // Clear the stage, so the next building never stands behind or beside this one and hides in its shadow.
    await clearStage(page, known);
}

/**
 * AC-B9 and AC-U4 on one Grinder, both through the player's own orders: a
 * rifleman is ordered into it (OrderType.Occupy, the enter cursor), and then it
 * is sold (the sell action).
 */
async function stageGrindAndSale(ctx) {
    const { page, expect, table, section, log } = ctx;
    const label = 'YAGRND grind pass and sale';
    section(label);
    await castClear(page);
    const known = await ownedIds(page);
    const tile = orFail(await findSite(page, 'YAGRND'), 'find a site for the Grinder');
    const grindLine = 'building-anim-layers · game speed 6\nYAGRND: a unit is ground · AC-B9';
    await showCaption(ctx, grindLine);
    await frameSite(ctx, tile, grindLine, footprint(tile, 3));
    const grinder = orFail(await placeBuilding(page, 'YAGRND', tile), 'place the Grinder');
    await castAdd(page, 'bldg', grinder.id);
    await waitBuilt(page, 'bldg');
    const front = await page.evaluate(([rx, ry]) => {
        const foundation = window.__e2eCast.bldg.getFoundation();
        return window.__bldgSite.ring(rx, ry, foundation, 'E1').find((cell) => cell.front);
    }, [tile.rx, tile.ry]);
    const fed = orFail(await spawnOnTile(page, 'E1', ObjectType.Infantry, front), 'spawn the rifleman');
    await castAdd(page, 'fed', fed.id);
    const revealed = await revealCast(page);
    expect(revealed.clear, `${label}: the Grinder and the rifleman are out of the shroud`, revealed);
    const framed = await frameCast(page);
    expect(framed.visible, `${label}: the Grinder and the rifleman are on screen`, framed);
    await checkUnobstructed(page, grinder.id, label, expect, log);

    const special = (row) => row.slots?.find((slot) => slot.type === A.SPECIAL && slot.visible);
    const active = (row) => !!row.slots?.some((slot) => slot.type === A.ACTIVE && slot.visible);
    await orderUnits(page, [fed.id], OrderType.Occupy, grinder.id);
    const approach = await sample(page, probe, {
        every: POLL_MS, times: BUILDUP_POLLS, arg: ['bldg', []],
        until: (row) => !row.error && !!special(row),
    });
    const started = approach[approach.length - 1];
    expect(!!special(started), `${label}: the ordered unit reaches the Grinder and the grind pass starts`,
        { polls: approach.length, unitsGround: started.unitsGround });
    const passKey = `slot:${A.SPECIAL}:0`;
    const reading = await page.evaluate(layerPixelProbe, [grinder.id, [passKey]]);
    const passPixels = reading.layers[passKey];
    log(`  ${label} grind pass pixels: ${JSON.stringify(passPixels)}`);
    expect(!passPixels.error && passPixels.contribution >= GRIND_PIXELS_MIN,
        `${label}: YAGRND_B shows at least ${GRIND_PIXELS_MIN} pixels in the full scene`, passPixels);
    const pass = await sample(page, probe, {
        every: POLL_MS, times: BUILDUP_POLLS, arg: ['bldg', []],
        until: (row, all) => !row.error && all.filter((r) => !special(r)).length >= 2,
    });
    const during = [started, ...pass].filter((row) => special(row));
    const after = pass.filter((row) => !special(row));
    table(`  ${label}`, [started, ...pass].map((row, index) => ({
        i: index, tick: row.tick, ground: row.unitsGround, active: active(row),
        special: special(row) ? `${special(row).art}@${special(row).frame}` : '-',
    })), ['i', 'tick', 'ground', 'active', 'special']);
    expect(pass[pass.length - 1].unitsGround === 1, `${label}: the Grinder counts one unit ground`,
        { unitsGround: pass[pass.length - 1].unitsGround });
    expect(during.length > 0 && during.every((row) => special(row).art === 'YAGRND_B'),
        `${label}: the layer that plays is YAGRND_B`, { art: [...new Set(during.map((row) => special(row).art))] });
    expect(new Set(during.map((row) => special(row).frame)).size >= 3, `${label}: the grind pass frames advance`,
        { frames: during.map((row) => special(row).frame) });
    expect(during.every((row) => !active(row)), `${label}: the ACTIVE layer is hidden during the pass`,
        { active: during.map(active) });
    expect(after.length >= 1 && after.every(active), `${label}: the ACTIVE layer comes back after the pass`,
        { active: after.map(active) });

    const saleLine = 'building-anim-layers · game speed 6\nYAGRND: sold, UNBUILD plays · AC-U4';
    await showCaption(ctx, saleLine);
    const creditsBefore = await page.evaluate(() => window.__ra2debug.localPlayer.credits);
    await page.evaluate((id) => window.__ra2debug.actionsApi.sellObject(id), grinder.id);
    const sold = await sample(page, probe, {
        every: POLL_MS, times: BUILDUP_POLLS, arg: ['bldg', []],
        until: (row) => !!row.error,
    });
    const unbuild = (row) => row.slots?.find((slot) => slot.type === A.UNBUILD && slot.visible);
    const unbuilding = sold.filter(unbuild);
    table(`  ${label}: sale`, unbuilding.map((row, index) => ({
        i: index, tick: row.tick, main: row.mainVisible, unbuild: `${unbuild(row).frame}/${unbuild(row).depth}`,
    })), ['i', 'tick', 'main', 'unbuild']);
    expect(unbuilding.length >= 3, `${label}: the UNBUILD sequence really played`, { polls: unbuilding.length });
    expect(new Set(unbuilding.map((row) => unbuild(row).frame)).size > 1, `${label}: the UNBUILD frames advance`,
        { frames: unbuilding.map((row) => unbuild(row).frame) });
    expect(unbuilding.every((row) => row.mainVisible === false), `${label}: the finished sprite is hidden during UNBUILD`,
        { main: unbuilding.map((row) => row.mainVisible) });
    const unbuildGap = Math.max(...unbuilding.map((row) => Math.abs(unbuild(row).depth - row.mainDepth)));
    expect(unbuildGap < BUILDUP_DEPTH_TOLERANCE, `${label}: UNBUILD draws at the body's own depth`,
        { biggestGap: Number(unbuildGap.toFixed(2)) });
    const end = await page.evaluate((id) => {
        const debug = window.__ra2debug;
        return { gone: !debug.game.getWorld().hasObjectId(id), credits: debug.localPlayer.credits };
    }, grinder.id);
    expect(end.gone, `${label}: the sold building has left the map`, end);
    expect(end.credits > creditsBefore, `${label}: the sale paid the refund`, { before: creditsBefore, after: end.credits });
    await page.waitForTimeout(800);
    await clearStage(page, known);
}

/**
 * `BLDG_STAGES=NAPOWR,YACNST` runs only those buildings (`GRIND` names the
 * grind-and-sale stage); `BLDG_BUILDUPS=0` skips the buildup stages. For
 * re-running one failing stage; the committed run (neither set) does everything.
 */
export async function run(ctx) {
    await prepareField(ctx);
    if (process.env.BLDG_BUILDUPS !== '0') await stageBuildup(ctx);
    const only = process.env.BLDG_STAGES?.split(',');
    for (const entry of STAGE) if (!only || only.includes(entry.name)) await stageBuilding(entry, ctx);
    if (!only || only.includes('GRIND')) await stageGrindAndSale(ctx);
}
