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
//   AC-B7  layers rank against each other as the art's keys say (YACNST,
//          YAGRND), and a ZAdjust=0 layer of a turreted body is not clipped by
//          it (YAREFN, measured in pixels)
//   AC-B8  at ConditionYellow the ACTIVE slot's art is the Damaged section
//   AC-U1  while BUILDUP plays: its slot is visible, the finished sprite hidden,
//          frames advance, and the slot's depth is the body's own
//   AC-U2  once built: BUILDUP hidden, body visible
//   AC-U3  the last BUILDUP frame matches the finished sprite in the same
//          screen rect (anchor, palette, no shadow frame drawn as colour)
//
// Every stage picks its site, reveals and frames it, captions and marks the
// recording, and only then spawns, so the clip shows the whole run.
//
// Run (game speed 6, assets from the main checkout):
//   python D:/my/repos/ra2yr-web-wt/e2e-run.py b7-bldg-anims --tree <worktree> -- bun e2e/run.mjs building-anim-layers
import {
    AnimationType, ObjectType, LandType,
    sample, spawnForEnemy, spawnOnTile, orFail,
    caption, markAction, revealCast, frameCast, frameOn, actionMark,
} from '../lib/game.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { layerPixelProbe } from '../lib/buildingPixels.mjs';

export const map = 'bayopigs.map';

export const description =
    'Building anim layers (reactors, radars, MCV, grinder, clone vats, slave miner, yards, war factories) '
    + 'in front of the body, animating, behind infantry; buildup sequences on land, open water and shore';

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

const A = AnimationType;

/**
 * name -> what the art promises.
 *  moving    anim types whose frames must advance while the building stands powered
 *  order     [front, back] type pairs: every slot of `front` has a smaller view depth
 *            than every slot of `back` (the art's YSort - ZAdjust ranking)
 *  slotCount slot counts retail's table allows
 *  pixels    layer -> least visible pixels, for layers whose visibility against the body is read in pixels
 *  damaged   the ACTIVE slot swaps to its Damaged section at ConditionYellow
 */
const STAGE = [
    { name: 'NAPOWR', moving: [A.ACTIVE], damaged: true },
    { name: 'GAPOWR', moving: [A.ACTIVE] },
    { name: 'NANRCT', moving: [A.ACTIVE] },
    { name: 'YAPOWR', moving: [A.ACTIVE] },
    { name: 'NACLON', moving: [A.ACTIVE] },
    { name: 'NARADR', moving: [A.ACTIVE] },
    { name: 'NAPSIS', moving: [A.ACTIVE] },
    // Yuri MCV: three layers at one YSort, ranked by ZAdjust (SPEC-BAL-2).
    { name: 'YACNST', moving: [A.ACTIVE], order: [[A.IDLE, A.ACTIVE], [A.ACTIVE, A.PRODUCTION]] },
    // YAGRND_D (ACTIVE) is a one-frame still (LoopEnd=1); the idle YAGRND_A turns.
    // Retail reads no IdleAnimTwo, so exactly one idle slot (SPEC-BAL-14).
    { name: 'YAGRND', moving: [A.IDLE], order: [[A.IDLE, A.ACTIVE]], slotCount: { [A.IDLE]: 1 } },
    // Deployed Slave Miner: Turret=yes makes the body flat and lifted one
    // ISO_WORLD_SCALE towards the camera; YAREFN_A (ZAdjust=0) is a two-frame lamp.
    //   pixels: the least number of the layer's own pixels that must show in the full scene (measured
    //   13220 body, 1484-1724 YAREFN_A (a two-frame lamp), 610 turret) and a share of 90%.
    { name: 'YAREFN', moving: [A.IDLE], pixels: { body: 10000, 'slot:0:0': 1200, turret: 500 } },
    { name: 'NAYARD', moving: [A.IDLE, A.ACTIVE] },
    { name: 'GAYARD', moving: [] },
    { name: 'YAYARD', moving: [] },
    // The war factories' layers only; their doors and roofs belong to
    // yr-factory-exit-texture-artifacts.
    { name: 'GAWEAP', moving: [] },
    { name: 'NAWEAP', moving: [] },
    { name: 'YAWEAP', moving: [] },
];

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
 * One infantryman on every free cell of the ring around the foundation, so the
 * whole front is covered whichever way the camera's depth axis runs. Returns
 * the cast keys; the probe reports each one's view depth.
 */
const ringInfantry = async (page, building) => {
    const foundation = await page.evaluate((id) => {
        const f = window.__ra2debug.game.getObjectById(id).getFoundation();
        return { width: f.width, height: f.height };
    }, building.id);
    const keys = [];
    keys.ids = [];
    for (let i = -1; i <= foundation.width; i++) {
        for (let j = -1; j <= foundation.height; j++) {
            const inside = i >= 0 && i < foundation.width && j >= 0 && j < foundation.height;
            if (inside) continue;
            const result = await spawnOnTile(page, 'E1', ObjectType.Infantry,
                { rx: building.tile.rx + i, ry: building.tile.ry + j });
            if (result.error) continue;
            const key = `inf${keys.length}`;
            await castAdd(page, key, result.id);
            keys.push(key);
            keys.ids.push(result.id);
        }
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

/** The 4x4 footprint tiles a building at `tile` covers plus a one-tile margin, for reveal and frame. */
const footprint = (tile, size = 4) => {
    const tiles = [];
    for (let i = -1; i <= size; i++) for (let j = -1; j <= size; j++) tiles.push({ rx: tile.rx + i, ry: tile.ry + j });
    return tiles;
};

let markedOnce = false;
let markAt = null;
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
    } else {
        await caption(page, line);
        // frameOn restarts the recording mark; keep the first one.
        actionMark.at = markAt;
    }
}

/** Find a free site for `name` by placing it, noting the tile and removing it again. */
async function findSite(page, name) {
    const spot = orFail(await spawnForEnemy(page, name, ObjectType.Building, { maxRing: 24 }), `find a site for ${name}`);
    await page.evaluate((id) => {
        const game = window.__ra2debug.game;
        game.destroyObject(game.getObjectById(id), undefined, true);
    }, spot.id);
    await page.waitForTimeout(800);
    return spot.tile;
}

/**
 * A 4x4 block of water tiles near the start. With `shore`, one that also has a
 * land tile in the ring around it (a yard on the coast); without, one whose
 * ring is all water.
 */
const findWater = (page, radius, shore) => page.evaluate(([range, water, wantShore]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isSpawned);
    const isWater = (rx, ry) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        return !!tile && tile.landType === water;
    };
    let best = null;
    for (let dx = -range; dx <= range; dx++) {
        for (let dy = -range; dy <= range; dy++) {
            const rx = anchor.tile.rx + dx;
            const ry = anchor.tile.ry + dy;
            let all = true;
            for (let i = 0; i < 4 && all; i++) for (let j = 0; j < 4 && all; j++) all = isWater(rx + i, ry + j);
            if (!all) continue;
            let landInRing = false;
            for (let i = -1; i <= 4; i++) {
                for (let j = -1; j <= 4; j++) {
                    const inside = i >= 0 && i < 4 && j >= 0 && j < 4;
                    if (!inside && game.map.tiles.getByMapCoords(rx + i, ry + j) && !isWater(rx + i, ry + j)) landInRing = true;
                }
            }
            if (landInRing !== wantShore) continue;
            const d = Math.abs(dx) + Math.abs(dy);
            if (!best || d < best.d) best = { rx, ry, d };
        }
    }
    return best;
}, [radius, LandType.Water, shore]);

/** One buildup run at a chosen site, framed and recorded first (AC-U1..U3). */
async function buildupAt(ctx, name, tile, label, house) {
    const { page, expect, table, section, log } = ctx;
    section(label);
    await castClear(page);
    await frameSite(ctx, tile, `building-anim-layers · game speed 6\n${label} · AC-U1 AC-U2 AC-U3`, footprint(tile));
    const spawned = orFail(await spawnOnTile(page, name, ObjectType.Building, tile, { house }), `spawn ${name} at the site`);
    await castAdd(page, 'bldg', spawned.id);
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
    await checkBuildupPixels(page, spawned.id, label, expect, log);
}

async function stageBuildup(ctx) {
    const { page, expect, log } = ctx;
    for (const name of ['YAPOWR', 'NAYARD']) {
        const tile = await findSite(page, name);
        await buildupAt(ctx, name, tile, `${name} buildup on land`, 'enemy');
    }
    const open = await findWater(page, 40, false);
    expect(open !== null, 'a 4x4 block of open water lies within 40 tiles of the start', { open });
    if (open) await buildupAt(ctx, 'NAYARD', open, 'NAYARD buildup on open water', 'enemy');
    const shore = await findWater(page, 40, true);
    expect(shore !== null, 'a 4x4 block of water with land in its ring lies within 40 tiles of the start', { shore });
    if (shore) await buildupAt(ctx, 'NAYARD', shore, 'NAYARD buildup on the shore', 'enemy');
    log('  the sorting of a yard against the water surface and the shore tiles stays a human look at the recording');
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
    const building = orFail(await spawnForEnemy(page, entry.name, ObjectType.Building, { maxRing: 24 }),
        `spawn ${entry.name}`);
    await castAdd(page, 'bldg', building.id);
    log(`  ${entry.name}#${building.id} at ${building.tile.rx},${building.tile.ry}`);
    const built = await waitBuilt(page, 'bldg');
    const brokenBuild = built.find((row) => row.error);
    if (brokenBuild) throw new Error(brokenBuild.error);
    const infKeys = await ringInfantry(page, building);
    expect(infKeys.length > 0, `${entry.name}: infantry stand around the foundation`, { count: infKeys.length });
    await frameSite(ctx, building.tile, `building-anim-layers · game speed 6
${entry.name} · ${claims.join(' ')}`, footprint(building.tile));
    const revealed = await revealCast(page);
    expect(revealed.clear, `${entry.name} and the infantry are out of the shroud`, revealed);
    const framed = await frameCast(page);
    expect(framed.visible, `${entry.name} and the infantry are on screen`, framed);

    const rows = await sample(page, probe, {
        every: PHASE_MS, times: PHASE_SAMPLES, arg: ['bldg', infKeys],
    });
    const broken = rows.find((row) => row.error);
    if (broken) throw new Error(broken.error);
    table(`  ${entry.name} layers (type:art@frame/depth)`, rows.map((row, index) => ({
        i: index,
        tick: row.tick,
        main: row.mainDepth,
        nearestInf: Math.round(Math.min(...row.infantryDepths) - row.mainDepth),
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

    // AC-B3: an infantryman nearer the camera than the body is in front of every layer.
    expect(rows.every((row) => row.infantryDepths.some((d) => d < row.mainDepth - 1)),
        `${entry.name}: at least one infantryman stands nearer the camera than the body`,
        { depths: rows[0].infantryDepths, body: rows[0].mainDepth });
    for (const row of rows) {
        const near = row.infantryDepths.filter((d) => d < row.mainDepth - 1);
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

    // AC-B8: past the yellow condition the ACTIVE slot plays the Damaged section, healed back it plays the plain one.
    if (entry.damaged) {
        const artOf = () => page.evaluate(() => {
            const debug = window.__ra2debug;
            const renderable = debug.renderableManager.getRenderableByGameObject(window.__e2eCast.bldg);
            return (renderable.animObjects.get(2) ?? []).map((slot) => renderable.animations.get(slot).props.getArt().name);
        });
        const hurt = (fraction) => page.evaluate((f) => {
            const game = window.__ra2debug.game;
            const trait = window.__e2eCast.bldg.healthTrait;
            trait.applyHitPoints(Math.max(1, Math.floor(trait.getMaxHitPoints() * f)), game);
        }, fraction);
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
    await page.evaluate((ids) => {
        const game = window.__ra2debug.game;
        for (const id of ids) {
            let object = null;
            try {
                object = game.getObjectById(id);
            } catch (error) {
                // getObjectById throws for an id that is gone: an infantryman a unit of the enemy base killed
                // is not an error here, the stage only has to be empty afterwards.
                object = null;
            }
            if (object && !object.isDestroyed) game.destroyObject(object, undefined, true);
        }
    }, [...infKeys.ids, building.id]);
    await page.waitForTimeout(600);
}

/**
 * `BLDG_STAGES=NAPOWR,YACNST` runs only those buildings; `BLDG_BUILDUPS=0` skips the buildup
 * stages. For re-running one failing stage; the committed run (neither set) does everything.
 */
export async function run(ctx) {
    if (process.env.BLDG_BUILDUPS !== '0') await stageBuildup(ctx);
    const only = process.env.BLDG_STAGES?.split(',');
    for (const entry of STAGE) if (!only || only.includes(entry.name)) await stageBuilding(entry, ctx);
}
