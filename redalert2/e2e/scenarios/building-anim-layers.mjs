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
//   AC-G2  a refinery draws exactly one of its ACTIVE ore lamps, the first one while
//          it holds no ore (yr-building-art-gaps AC-2, SPEC-BAL-9)
//   AC-G3  a building that declares ZShapePointMove owns the flat depth shape, and an offset wrapper
//          holds its body and all its layers (yr-building-art-gaps AC-3, SPEC-BAL-12). The wrapper's
//          offset is compared with the value the art key gives, and each layer's parent is read.
//          Its depth ORDER against a vehicle is a human look: the DEPTH stage drives one vehicle round
//          GAWEAP, GADEPT, NADEPT and GAAIRC, behind and in front, and the recording shows it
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
import { toSkirmish } from '../lib/browser.mjs';
import { breakEngine } from '../lib/match.mjs';
import { BuildStatus } from '../../src/game/gameobject/BuildStatus.ts';
import { Coords } from '../../src/game/Coords.ts';

export const map = 'bayopigs.map';
// The scenario boots its own skirmish, to pin the start seat first (START_POS).
export const boot = 'menu';

export const description =
    'Building anim layers (reactors, radars, MCV, grinder, clone vats, slave miner, yards, war factories) '
    + 'in front of the body, animating, behind infantry; buildup sequences on land, open water and shore; '
    + 'a unit ground in the Grinder and the Grinder sold';

const POLL_MS = 100;
const BUILDUP_POLLS = 200;
const PHASE_SAMPLES = 10;
const PHASE_MS = 500;
/** The second frame series of AC-B1, at POLL_MS: about 2 s, against the PHASE_MS series' 5 s. */
const DENSE_FRAME_SAMPLES = 20;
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

/** How far from the MCV a site is searched (Chebyshev rings), and the radius the shroud is lifted to around the MCV
 *  (`revealAround`, a EUCLIDEAN radius of `SEARCH_RINGS + 4`, `MapShroud.ts:285`: it does not cover the corners of
 *  the 80-ring window, and the usable map is larger than both). A run seated at 88,177 found no site for the 4x4
 *  NANRCT within 40 rings. */
const SEARCH_RINGS = 100;

/** The start seat is pinned (`_r_lastStartPos`, as `e2e/lib/slaveMiner.mjs` does): left alone the lobby rolls it,
 *  and a seat can turn a run red on terrain (the NANRCT site search), not on the code under test. Index 5 is the seat
 *  at 136,68 on bayopigs (locations: 88,177 | 183,177 | 136,218 | 90,108 | 183,108 | 136,68), where the whole scenario ran green. */
const START_POS = 5;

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
    // The ore lamps: one of the four is drawn, lamp 1 while the refinery holds no ore (SPEC-BAL-9).
    { name: 'GAREFN', moving: [A.ACTIVE], lamps: true },
    { name: 'NAREFN', moving: [A.ACTIVE], lamps: true },
    { name: 'GAWEAP', moving: [], depthShape: true },
    { name: 'NAWEAP', moving: [], depthShape: true },
    { name: 'YAWEAP', moving: [], depthShape: true },
    // The other gainers of SPEC-BAL-12 that a player meets: the Allied airfield and the depots.
    { name: 'GAAIRC', moving: [], depthShape: true },
    { name: 'GADEPT', moving: [], depthShape: true },
    { name: 'NADEPT', moving: [], depthShape: true },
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

/** A placed building must reach BuildStatus.Ready within this many game ticks (15 s of game time at speed 6,
 *  60 ticks/s; each stage logs the ticks its building took). */
const BUILD_READY_TICKS = 900;
/** This many polls with the same tick (ten seconds) mean that the game no longer runs. */
const STALLED_POLLS = 100;

/**
 * Wait until the cast member `key` (the building `name`) reaches BuildStatus.Ready. The bound is game ticks, so a
 * slow browser cannot shorten it; a building still in its buildup at the bound fails the stage by name. An empty
 * animation list is not the end of the build (the state of the building decides it, not what its renderable shows).
 */
const waitBuilt = async (page, key, name) => {
    let startTick = null;
    let last = null;
    let stalled = 0;
    for (;;) {
        await page.waitForTimeout(POLL_MS);
        const row = await page.evaluate(([k]) => {
            const building = window.__e2eCast[k];
            if (!building) return { error: `no cast member '${k}'` };
            return { tick: window.__ra2debug.game.currentTick, buildStatus: building.buildStatus };
        }, [key]);
        if (row.error) throw new Error(`${name}: ${row.error}`);
        // A game that stopped ticking would hold the shared e2e lock for ever.
        stalled = Number.isFinite(row.tick) && row.tick !== last?.tick ? 0 : stalled + 1;
        if (stalled > STALLED_POLLS) throw new Error(`${name}: the game stopped at tick ${row.tick} while the building was not Ready`);
        startTick ??= row.tick;
        last = row;
        if (row.buildStatus === BuildStatus.Ready) return { ticks: row.tick - startTick };
        if (row.tick - startTick > BUILD_READY_TICKS) break;
    }
    throw new Error(`${name} did not reach BuildStatus.Ready within ${BUILD_READY_TICKS} ticks `
        + `(buildStatus ${last.buildStatus} at tick ${last.tick})`);
};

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
    // A building placed a moment ago may not have its 3D object yet (the Grinder stage read it one frame early).
    await page.waitForFunction((objectId) => {
        const debug = window.__ra2debug;
        return !!debug.renderableManager.getRenderableByGameObject(debug.game.getObjectById(objectId))?.get3DObject?.();
    }, id, { timeout: 10_000 });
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
 * go first, so a miner cannot replace a slave that has just been removed. A
 * moving unit's reserved path cells are released first: an unspawn frees only
 * the cell under the unit (yr-unspawn-leaks-reserved-cells).
 */
const clearStage = async (page, known) => {
    await page.evaluate((keep) => {
        const game = window.__ra2debug.game;
        const gained = window.__ra2debug.localPlayer.getOwnedObjects()
            .filter((object) => !keep.includes(object.id) && object.isSpawned && !object.isDestroyed);
        gained.sort((x, y) => Number(!!y.isBuilding?.()) - Number(!!x.isBuilding?.()));
        for (const object of gained) {
            object.unitOrderTrait?.cancelAllTasks();
            object.moveTrait?.unreservePathNodes();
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
const findSite = (page, name, { minRing = 3, maxRing = SEARCH_RINGS, shore = null, infantry = 'E1', ore = false } = {}) =>
    page.evaluate(([typeName, from, to, wantShore, ringUnit, water, buildingType, clearance, wantOre, oreLand]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const worker = game.getConstructionWorker(debug.localPlayer);
        const anchor = window.__bldgSite.anchor;
        if (!anchor) return { error: 'no search anchor: prepareField has not run' };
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
        const rejected = { placement: 0, clearance: 0, ore: 0, frontCell: 0, ringCells: 0, shore: 0 };
        for (let ring = from; ring <= to; ring++) {
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const rx = anchor.rx + dx;
                    const ry = anchor.ry + dy;
                    const tile = game.map.tiles.getByMapCoords(rx, ry);
                    if (!tile || !worker.canPlaceAt(typeName, tile, { normalizedTile: true, ignoreAdjacent: true })) { rejected.placement++; continue; }
                    if (!keepsClear(rx, ry)) { rejected.clearance++; continue; }
                    if (wantOre && !nearOre(rx, ry)) { rejected.ore++; continue; }
                    const cells = window.__bldgSite.ring(rx, ry, foundation, ringUnit);
                    if (!cells.find((cell) => cell.front)?.free) { rejected.frontCell++; continue; }
                    if (cells.filter((cell) => cell.free).length * 2 < cells.length) { rejected.ringCells++; continue; }
                    if (wantShore !== null) {
                        const landInRing = cells.some((cell) => game.map.tiles.getByMapCoords(cell.rx, cell.ry)
                            && !isWater(cell.rx, cell.ry));
                        if (landInRing !== wantShore) { rejected.shore++; continue; }
                    }
                    return { rx, ry };
                }
            }
        }
        return { error: `no site for ${typeName} within ${to} tiles (shore=${wantShore}); cells rejected by ${JSON.stringify(rejected)}` };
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

/**
 * The skirmish's bot takes no part in this scene: its tick stops and its units drop their orders. Left running it
 * reaches the stage sites during the run and kills the infantry ring the stages read (measured 2026-11-24,
 * speed 6: a Yuri bot's BRUTE and two INIT killed two E1 of the NADEPT ring at ticks 16585 and 16687).
 */
const silenceBot = async (page) => {
    await breakEngine(page, 'bot');
    return page.evaluate(() => {
        const debug = window.__ra2debug;
        const units = debug.game.getCombatants()
            .filter((player) => player !== debug.localPlayer)
            .flatMap((player) => player.getOwnedObjects())
            .filter((object) => object.isSpawned && object.unitOrderTrait);
        for (const unit of units) unit.unitOrderTrait.cancelAllTasks();
        return units.length;
    });
};

/**
 * Open the map around the MCV, so canPlaceAt judges the ground and not the shroud; then power the scene. The MCV's
 * tile becomes the fixed anchor of every site search: a search that looked for a live vehicle each time stopped the
 * `BLDG_DEPTH_LAST=1` order once the player had none left (round 4, 2026-11-24).
 */
async function prepareField(ctx) {
    const { page, log } = ctx;
    await installSiteHelpers(page);
    const anchor = await page.evaluate((reach) => {
        const debug = window.__ra2debug;
        const mcv = debug.localPlayer.getOwnedObjects().find((object) => object.isSpawned && object.isVehicle?.());
        if (!mcv) return { error: 'the local player has no vehicle at the start' };
        window.__bldgSite.anchor = { rx: mcv.tile.rx, ry: mcv.tile.ry };
        debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer).revealAround(mcv.tile, reach);
        return { name: mcv.name, ...window.__bldgSite.anchor };
    }, SEARCH_RINGS + 4);
    orFail(anchor, 'anchor the site search');
    log(`  site search anchored at ${anchor.name} ${anchor.rx},${anchor.ry}`);
    await page.waitForTimeout(500);
    await castClear(page);
    for (let index = 0; index < POWER_PLANTS; index++) {
        const site = orFail(await findSite(page, 'GAPOWR', { minRing: POWER_PLANT_RING }), 'find a site for a power plant');
        const plant = orFail(await placeBuilding(page, 'GAPOWR', site), 'place a power plant');
        await castAdd(page, 'plant', plant.id);
        const ready = await waitBuilt(page, 'plant', 'GAPOWR (power plant)');
        log(`  power plant GAPOWR#${plant.id} at ${site.rx},${site.ry}, Ready after ${ready.ticks} ticks`);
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

/**
 * AC-G3. The body owns the flat depth shape its ZShapePointMove declares
 * (SPEC-BAL-12), and an offset wrapper holds the body and all its layers. The
 * wrapper's offset must equal the one the building's ZShapePointMove gives (sign
 * and size, within the translation's rounding), and the body and every anim layer
 * must have that wrapper as their parent.
 * A vehicle's depth order against the body is NOT measured here:
 * a vehicle behind the footprint loses the shared pixels with or without the
 * shape (measured red 2026-11-23: the shape off changed none of them), and one
 * in front shares none, so no pixel count tells the shape from its absence. The
 * order a vehicle leaving a factory gets is decided by factory-exit-whole AC-13.
 */
async function checkDepthShape(ctx, building, name) {
    const { page, expect } = ctx;
    const mesh = await page.evaluate(([id, buildingType]) => {
        const debug = window.__ra2debug;
        const object = debug.game.getObjectById(id);
        const renderable = debug.renderableManager.getRenderableByGameObject(object);
        const body = renderable.mainObj?.get3DObject();
        const wrapper = body?.parent ?? null;
        const isWrapper = !!wrapper && wrapper !== renderable.spriteWrap && wrapper.parent === renderable.spriteWrap;
        const layers = [];
        for (const [type, objects] of renderable.animObjects.entries()) {
            objects.forEach((slot, index) => layers.push({ slot: `${type}:${index}`, inWrapper: !!wrapper && slot.get3DObject().parent === wrapper }));
        }
        return {
            shape: !!renderable.mainObj?.zShapeFixBuilder,
            // The art key the engine reads (ObjectArt.zShapePointMove), read here from the art store itself.
            pointMove: debug.game.art.getObject(object.name, buildingType).zShapePointMove,
            isWrapper,
            offset: wrapper ? { x: wrapper.position.x, z: wrapper.position.z } : null,
            layers,
        };
    }, [building.id, ObjectType.Building]);
    // Expected: ZShapePointMove (X,Y) is a screen-pixel nudge of the depth sample; the mesh moves the other way by
    // (-X, -Y) / ISO_TILE_SIZE tiles, LEPTONS_PER_TILE world units each (zShapeFix.ts, MapSpriteTranslation). The
    // translation rounds the screen row to a whole pixel, which moves the world point by under one ISO_WORLD_SCALE.
    const [px, py] = mesh.pointMove ?? [];
    const expected = mesh.pointMove?.length >= 2
        ? { x: (-px / Coords.ISO_TILE_SIZE) * Coords.LEPTONS_PER_TILE, z: (-py / Coords.ISO_TILE_SIZE) * Coords.LEPTONS_PER_TILE }
        : null;
    const miss = expected && mesh.offset
        ? Math.max(Math.abs(mesh.offset.x - expected.x), Math.abs(mesh.offset.z - expected.z))
        : null;
    const reading = { ...mesh, expected, miss: miss === null ? null : Number(miss.toFixed(2)), tolerance: Number(Coords.ISO_WORLD_SCALE.toFixed(2)) };
    ctx.log(`  ${name} depth shape: ${JSON.stringify(reading)}`);
    expect(mesh.shape, `${name}: AC-G3 the body owns the flat depth shape its ZShapePointMove declares`, reading);
    expect(mesh.isWrapper, `${name}: AC-G3 the body sits in an offset wrapper inside the sprite wrap`, reading);
    expect(miss !== null && miss <= Coords.ISO_WORLD_SCALE,
        `${name}: AC-G3 the wrapper is offset by ZShapePointMove ${mesh.pointMove} (within ${reading.tolerance} world units)`, reading);
    expect(mesh.layers.every((layer) => layer.inWrapper),
        `${name}: AC-G3 every anim layer (${mesh.layers.length}) is a child of the offset wrapper`, reading);
}

async function stageBuilding(entry, ctx) {
    const { page, expect, table, section, log } = ctx;
    section(entry.name);
    await castClear(page);
    const claims = ['AC-B2', 'AC-B3', 'AC-B6'];
    if (entry.lamps) claims.push('AC-G2');
    if (entry.depthShape) claims.push('AC-G3');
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
    const ready = await waitBuilt(page, 'bldg', entry.name);
    log(`  ${entry.name}#${building.id} at ${building.tile.rx},${building.tile.ry}, Ready after ${ready.ticks} ticks`);
    if (entry.lamps) {
        // A refinery arrives with its free harvester (CMIN, HARV), which drives off through the subject's rect
        // (measured: 250 to 6700 px of it in the rect); the lamps are read on the building alone.
        await page.evaluate((keep) => {
            const game = window.__ra2debug.game;
            for (const object of window.__ra2debug.localPlayer.getOwnedObjects()) {
                if (keep.includes(object.id) || !object.isSpawned || object.isDestroyed || !object.isVehicle?.()) continue;
                object.unitOrderTrait?.cancelAllTasks();
                object.moveTrait?.unreservePathNodes();
                game.unspawnObject(object);
                object.dispose();
            }
        }, known);
    }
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

    // AC-B1: the moving types show at least one visible slot whose frame changes. The PHASE_MS series alone can
    // alias: GAPOWR_A loops its 8 frames in about one PHASE_MS, so ten samples drift back half a frame each, and
    // once (round 5, 2026-11-24) all ten landed on frame 4. A second series at POLL_MS (about 6 ticks) breaks the
    // resonance; the frames advance if either cadence sees more than one frame.
    const denseRows = entry.moving.length
        ? await sample(page, probe, { every: POLL_MS, times: DENSE_FRAME_SAMPLES, arg: ['bldg', []] })
        : [];
    const brokenDense = denseRows.find((row) => row.error);
    if (brokenDense) throw new Error(brokenDense.error);
    for (const type of entry.moving) {
        const ofType = declared.filter((slot) => slot.type === type);
        expect(ofType.length > 0, `${entry.name}: has ${typeName(type)} slots`, { n: ofType.length });
        const visibleEvery = rows.every((row) => row.slots.some((slot) => slot.type === type && slot.visible));
        expect(visibleEvery, `${entry.name}: a ${typeName(type)} layer is visible in every sample`,
            { visible: rows.map((row) => row.slots.filter((slot) => slot.type === type && slot.visible).length) });
        const framesOf = (series) => series.map((row) => JSON.stringify(
            row.slots.filter((slot) => slot.type === type && slot.visible).map((slot) => slot.frame)));
        const frameSeries = framesOf(rows);
        const denseSeries = framesOf(denseRows);
        expect(denseRows.every((row) => row.slots.some((slot) => slot.type === type && slot.visible)),
            `${entry.name}: ${typeName(type)} stays visible in every dense sample`, { samples: denseRows.length });
        expect(new Set(frameSeries).size > 1 || new Set(denseSeries).size > 1,
            `${entry.name}: ${typeName(type)} frames advance`, { frameSeries, denseSeries });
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

    // AC-G2: a refinery draws one ore lamp, the first while it holds no ore.
    if (entry.lamps) {
        const lit = rows.map((row) => row.slots.filter((slot) => slot.type === A.ACTIVE && slot.visible).map((slot) => slot.index));
        const lamps = declared.filter((slot) => slot.type === A.ACTIVE).length;
        expect(lamps >= 3, `${entry.name}: the art declares the ore lamps (retail four, the export lacks one file)`, { lamps });
        expect(lit.every((visible) => visible.length === 1 && visible[0] === 0),
            `${entry.name}: exactly lamp 1 of ${lamps} is drawn while the refinery holds no ore`, { lit });
    }

    // AC-G3: the depth shape of ZShapePointMove.
    if (entry.depthShape) await checkDepthShape(ctx, building, entry.name);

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
    const ready = await waitBuilt(page, 'bldg', 'YAGRND');
    log(`  YAGRND#${grinder.id} at ${tile.rx},${tile.ry}, Ready after ${ready.ticks} ticks`);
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
 * Take every `name` the player gained since `keep` off its owner and dispose of it, spawned or not: the error path
 * of a spawn that `spawnObject` refused. Returns the ids dropped.
 */
const dropUnspawned = (page, keep, name) => page.evaluate(([keepIds, unitName]) => {
    const debug = window.__ra2debug;
    const dropped = [];
    for (const object of [...debug.localPlayer.getOwnedObjects()]) {
        if (keepIds.includes(object.id) || object.name !== unitName) continue;
        if (object.isSpawned) debug.game.unspawnObject(object);
        else debug.localPlayer.removeOwnedObject(object);
        object.dispose();
        dropped.push(object.id);
    }
    return dropped;
}, [keep, name]);

/** One vehicle drives round the building, one leg per edge; its tile says which side of the footprint it is on. */
const DEPTH_VEHICLE = 'MTNK';
/** A leg ends on arrival within one cell of its corner (a corner next to a tree or a shadow can be blocked). A leg still short of it after this many polls fails the stage. */
const DEPTH_LEG_POLLS = 80;
/** The buildings a vehicle drives behind and in front of: the war factory's closed body, the Allied airfield and
 *  both depots (SPEC-BAL-12). factory-exit-whole AC-13 reads inside the factory, with the door open. */
const DEPTH_BUILDINGS = ['GAWEAP', 'GADEPT', 'NADEPT', 'GAAIRC'];

/**
 * A human look, no pixel count (SPEC-BAL-12: a vehicle behind the footprint loses the shared pixels with or
 * without the depth shape, and one in front shares none). Per building: place it, then drive a real vehicle round
 * it by move orders, the two upper edges (behind it, under the sprite) and the two lower ones (in front of it).
 * What is asserted is only that the drive happened: every leg ended within one cell of its target, and the
 * vehicle was on the back strips and on the front strips.
 * The war factory's loop starts on its exit lane (+x), so the vehicle comes out of the door side and passes
 * the closed body.
 */
async function stageDepthDrive(ctx) {
    const { page, expect, section, log } = ctx;
    section('DEPTH drive');
    for (const name of DEPTH_BUILDINGS) {
        await castClear(page);
        const known = await ownedIds(page);
        // What the player drives before the stage: the order BLDG_DEPTH_LAST=1 once found none (round 4).
        const vehicles = await page.evaluate(() => window.__ra2debug.localPlayer.getOwnedObjects()
            .filter((object) => object.isVehicle?.())
            .map((object) => `${object.name}#${object.id}${object.isSpawned ? `@${object.tile.rx},${object.tile.ry}` : ' unspawned'}`));
        log(`  ${name}: the player's vehicles before the stage: ${vehicles.join(' ') || 'none'}`);
        const head = 'building-anim-layers · game speed 6';
        const line = `${head}
${name}: a vehicle drives behind and in front · AC-G3, human look`;
        await showCaption(ctx, line);
        const site = orFail(await findSite(page, name), `find a site for ${name}`);
        // The camera goes to the site first, so the building is not raised off screen under an empty frame.
        await frameOn(page, site);
        if (markAt !== null) actionMark.at = markAt;
        const building = orFail(await placeBuilding(page, name, site), `place ${name} at ${site.rx},${site.ry}`);
        await castAdd(page, 'bldg', building.id);
        const ready = await waitBuilt(page, 'bldg', name);
        log(`  ${name}#${building.id} at ${site.rx},${site.ry}, Ready after ${ready.ticks} ticks`);
        const size = await page.evaluate((id) => {
            const foundation = window.__ra2debug.game.getObjectById(id).getFoundation();
            return { w: foundation.width, h: foundation.height };
        }, building.id);
        const { rx, ry } = building.tile;
        // corners of the ring round the footprint, in drive order: left, top, right, bottom
        const corners = [
            { rx: rx - 1, ry: ry + size.h }, { rx: rx - 1, ry: ry - 1 },
            { rx: rx + size.w, ry: ry - 1 }, { rx: rx + size.w, ry: ry + size.h },
        ];
        // legs: left->top and top->right run behind the footprint, right->bottom and bottom->left in front of it
        const behindStrip = (t) => (t.rx < rx && t.ry < ry + size.h) || (t.ry < ry && t.rx < rx + size.w);
        const frontStrip = (t) => (t.rx >= rx + size.w && t.ry >= ry) || (t.ry >= ry + size.h && t.rx >= rx);
        const first = name === 'GAWEAP' ? 2 : 0;
        const ringTiles = footprint(building.tile, Math.max(size.w, size.h));
        await frameSite(ctx, building.tile, line, ringTiles);
        let vehicle = null;
        let from = first;
        const spawnErrors = [];
        for (let k = 0; k < corners.length && !vehicle; k++) {
            from = (first + k) % corners.length;
            const spawned = await spawnOnTile(page, DEPTH_VEHICLE, ObjectType.Vehicle, corners[from]);
            if (!spawned.error) {
                vehicle = spawned;
                continue;
            }
            // createUnitForPlayer has already given the unit to the player when spawnObject refuses it, so it stays
            // in the owner's list unspawned, where clearStage (spawned objects only) does not reach it.
            const dropped = await dropUnspawned(page, known, DEPTH_VEHICLE);
            spawnErrors.push(`${corners[from].rx},${corners[from].ry}: ${spawned.error} (dropped ${dropped.join(',') || 'none'})`);
            log(`  ${name}: ${DEPTH_VEHICLE} not spawned at ${spawnErrors[spawnErrors.length - 1]}`);
        }
        vehicle = orFail(vehicle ?? { error: spawnErrors.join('; ') }, `spawn a ${DEPTH_VEHICLE} on a corner of ${name}'s ring`);
        await castAdd(page, 'veh', vehicle.id);
        const revealed = await revealCast(page);
        expect(revealed.clear, `${name} and the vehicle are out of the shroud`, revealed);
        // The ring is framed too, so `visible` covers the whole drive and not only the spawn corner.
        const framed = await frameCast(page, null, { extraTiles: ringTiles });
        expect(framed.visible, `${name}, the vehicle and its whole ring are on screen`, framed);
        await page.waitForTimeout(800);
        const seen = { behind: 0, front: 0 };
        for (let leg = 1; leg <= corners.length; leg++) {
            const target = corners[(from + leg) % corners.length];
            const behind = (from + leg) % corners.length === 1 || (from + leg) % corners.length === 2;
            await showCaption(ctx, `${head}\n${name}: the vehicle drives ${behind ? 'BEHIND' : 'IN FRONT OF'} the building · AC-G3, human look`);
            // BLDG_DEPTH_IDLE=1 gives no order: the red run of the two `seen` assertions below.
            if (!process.env.BLDG_DEPTH_IDLE) await orderUnits(page, [vehicle.id], OrderType.Move, target.rx, target.ry);
            const nearTarget = (row) => Math.max(Math.abs(row.rx - target.rx), Math.abs(row.ry - target.ry)) <= 1;
            const track = await sample(page, (id) => {
                const unit = window.__ra2debug.game.getObjectById(id);
                return { rx: unit.tile.rx, ry: unit.tile.ry };
            }, {
                every: POLL_MS, times: DEPTH_LEG_POLLS, arg: vehicle.id,
                until: nearTarget,
            });
            for (const row of track) {
                if (behindStrip(row)) seen.behind++;
                if (frontStrip(row)) seen.front++;
            }
            log(`  ${name} leg to ${target.rx},${target.ry}: ${track.length} polls, ended at ${track[track.length - 1].rx},${track[track.length - 1].ry}`);
            if (track.length >= DEPTH_LEG_POLLS) {
                // A leg that ran out of polls: say what the vehicle is doing, so a stuck unit is a finding and not a guess.
                const state = await page.evaluate((id) => {
                    const unit = window.__ra2debug.game.getObjectById(id);
                    const trait = unit.unitOrderTrait;
                    return {
                        spawned: unit.isSpawned, destroyed: unit.isDestroyed,
                        task: trait?.getCurrentTask?.()?.constructor?.name ?? null,
                        tasks: trait?.getTasks?.().map((task) => task.constructor.name) ?? null,
                        idle: trait?.isIdle?.() ?? null,
                        owned: window.__ra2debug.localPlayer.getOwnedObjects().length,
                    };
                }, vehicle.id);
                log(`  ${name} leg to ${target.rx},${target.ry} ran out of polls: ${JSON.stringify(state)}`);
            }
            const last = track[track.length - 1];
            expect(nearTarget(last), `${name}: leg ${leg} of the drive ended within one cell of ${target.rx},${target.ry}`,
                { polls: track.length, endedAt: `${last.rx},${last.ry}` });
        }
        // The vehicle comes to rest before the stage is cleared, so the next stage does not start on a unit in motion.
        // A missing reading (no unit, no order trait) is not rest: `idle` is then null and the check fails.
        const settled = await sample(page, (id) => ({
            idle: window.__ra2debug.game.getObjectById(id)?.unitOrderTrait?.isIdle?.() ?? null,
        }), { every: POLL_MS, times: 50, arg: vehicle.id, until: (row) => row.idle === true });
        const rest = settled[settled.length - 1].idle;
        expect(rest === true, `${name}: the vehicle came to rest before the stage is cleared`, { polls: settled.length, idle: rest });
        await page.waitForTimeout(500);
        expect(seen.behind >= 3, `${name}: the vehicle was seen on the strips behind the footprint (the look needs it)`, seen);
        expect(seen.front >= 3, `${name}: the vehicle was seen on the strips in front of the footprint (the look needs it)`, seen);
        await clearStage(page, known);
    }
}

/**
 * `BLDG_STAGES=NAPOWR,YACNST` runs only those buildings (`GRIND` names the
 * grind-and-sale stage, `DEPTH` the vehicle drive); `BLDG_BUILDUPS=0` skips the buildup stages. For
 * re-running one failing stage; the committed run (neither set) does everything.
 */
export async function run(ctx) {
    const { page, config, log } = ctx;
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), START_POS);
    const speed = await toSkirmish(page, { map: config.map ?? map });
    log(`  skirmish running at speed ${config.gameSpeed} (lobby ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
    const seat = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const at = (l) => (l ? `${l.x},${l.y}` : null);
        return {
            index: debug.localPlayer.startLocation,
            at: at(debug.game.map.startingLocations[debug.localPlayer.startLocation]),
            all: debug.game.map.startingLocations.map(at),
        };
    });
    log(`  start seat ${seat.index} at ${seat.at} (pinned ${START_POS}); locations [${seat.all.join(' | ')}]`);
    if (seat.index !== START_POS) throw new Error(`the local player took start location ${seat.index}, not the pinned ${START_POS}`);
    log(`  bot silenced, ${await silenceBot(page)} of its units stopped`);
    await prepareField(ctx);
    const only = process.env.BLDG_STAGES?.split(',');
    const depth = !only || only.includes('DEPTH');
    // The drive runs first, so the clip opens on the one human look. BLDG_DEPTH_LAST=1 runs it after every other
    // stage: the order in which its vehicles once stayed on their spawn cells (yr-unspawn-leaks-reserved-cells).
    const depthLast = !!process.env.BLDG_DEPTH_LAST;
    if (depth && !depthLast) await stageDepthDrive(ctx);
    if (process.env.BLDG_BUILDUPS !== '0') await stageBuildup(ctx);
    for (const entry of STAGE) if (!only || only.includes(entry.name)) await stageBuilding(entry, ctx);
    if (!only || only.includes('GRIND')) await stageGrindAndSale(ctx);
    if (depth && depthLast) await stageDepthDrive(ctx);
}
