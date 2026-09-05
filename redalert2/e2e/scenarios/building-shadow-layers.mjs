// A finished, powered Psychic Amplifier (NAPSYA) darkens the ground under it,
// and that darkening comes from its ActiveAnim's baked shadow half -- not from
// its body frame (task yr-building-shadow-sprite).
//
// The art (artmd.ini [NAPSYA], NewTheater=yes -> `ntpsya*.shp` on a temperate
// map) splits the building's silhouette across two SHPs:
//
//   file            frames  structure           shadow half
//   ntpsya.shp        6     3 colour + 3 shadow  frame 3 (healthy) = 7 px
//   ntpsya_a.shp     56     28 colour + 28 shad. frames 28-41 = 1132-1182 px,
//                                                mean 1156 (frame 28 = 1172)
//
// The two masks do not overlap. So this building's entire shadow lives in the
// ActiveAnim layer's shadow half, which is why the fix in `applyArtDepth`
// (ActiveAnimZAdjust=-60 was dragging that shadow mesh a depth rank towards
// the camera along with the colour sprite) is visible as the whole shadow
// moving, not as a detail.
//
// Grouped scene, one map (Meat Grinder, temperate), speed 6:
//   AC-5  the ground pixels darkened by the building's shadow layers are
//         non-zero: every shadow mesh hidden vs every shadow mesh at its own
//         visibility, read back over the building's screen rect.
//   AC-6  hiding ONLY the ActiveAnim layer's shadow mesh drops that count to
//         the body's share -- 7 SHP pixels scaled by the camera, next to the
//         anim half's ~1172, i.e. within readback tolerance of zero.
//   AC-6  (the depth site) the ActiveAnim slot is really ranked off the body
//         plane in the live game (ActiveAnimZAdjust=-60 -> animSortKey +60 ->
//         depthRank +1), and its shadow mesh sits exactly minus that depth from
//         its own layer container, i.e. back on the building's common shadow
//         plane, while the body layer's shadow does not move at all.
//   AC-7  the renderer holds exactly one shadow mesh per shadow-declaring
//         layer of the building; the per-layer inventory is the table.
//
// SHP-space pixel counts scale by the camera's pixels-per-SHP-pixel (zoom x
// device pixel ratio, squared for an area), so the assertions are magnitudes
// and ratios against those expectations and the run prints what it measured.
//
// Why the depth clauses exist at all: the world camera is ORTHOGRAPHIC
// (`WorldScene.ts:80,166`) and `applyArtDepth` moves along the camera axis, so
// one art-depth step has zero projected displacement -- every pixel count in
// this file is identical with the fix reverted. The pixel counts prove the
// shadow exists and belongs to the anim layer; only the world-space offset
// proves the depth site treated the two halves differently. Measured
// 2026-09-05 with `artDepth.ts` reverted to a single translate: the counts came
// back 3977/4129/4008 unchanged and the depth clause is what went red.
//
// Knob: E2E_ARTDEPTH_NO_SHADOW_COMPENSATION=1 pushes every ranked layer's
// shadow mesh back onto its container inside the page, reproducing the pre-fix
// engine without editing `src/`; the AC-6 depth clause must go red under it.
//
// `page.screenshot` captures the WebGL canvas black on this machine, so the
// pixels come from `gl.readPixels` right after a render inside the same task,
// exactly as `bridge-deck-shadow.mjs` does it.
//
// Run:  E2E_PORT=<port> E2E_VIDEO=1 bun run e2e building-shadow-layers
// RED:  E2E_PORT=<port> E2E_ARTDEPTH_NO_SHADOW_COMPENSATION=1 bun run e2e building-shadow-layers
import {
    AnimationType, ObjectType, PowerLevel,
    revealCast, frameCast, markAction, caption, castSelect, sample, orFail,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { Coords } from '../../src/game/Coords.ts';
import { TheaterType } from '../../src/engine/TheaterType.ts';
// The engine's own depth step and sort key, imported rather than mirrored, so a
// change to either shows up here as a failed expectation instead of a stale
// constant that still passes.
import {
    ANIM_DEPTH_STEP, animSortKey,
} from '../../src/engine/renderable/entity/building/BuildingAnimArtProps.ts';

export const description =
    'A Psychic Amplifier\'s shadow on the ground comes from its ActiveAnim layer\'s shadow mesh, one shadow mesh per shadow-declaring layer';

// Meat Grinder: temperate (TheaterType 1), which is what makes [NAPSYA]'s
// NewTheater art resolve to `ntpsya*.shp`. Bay of Pigs is URBAN (measured
// 2026-09-05: the theatre assertion below caught it), and there the same
// building loads different files with different frame counts.
export const map = 'grinder.map';
// A render-loop exception stops the sim at tick 0 with no other symptom; echo it.
export const consoleFilter = /error|uncaught/i;

const BUILDING = 'NAPSYA';
/** Soviet Tesla Reactor: [NAPSYA] Power=-100, Powered=true, and
 *  ActiveAnimPowered=yes -- an unpowered Amplifier would not run the very
 *  layer this scenario is about. */
const PLANT = 'NAPOWR';
const PLANTS = 2;

/**
 * What the temperate art is, and how every number here is counted -- so a
 * reader can re-derive them rather than trust them. The run counts them itself
 * out of the SHP files the game loaded (`artProbe`), against these:
 *
 *   a pixel is a shadow pixel when its palette index in the decoded frame is
 *   non-zero (index 0 is the transparent entry), and the shadow half of a
 *   strip starts at `numImages / 2` -- `ShadowRenderable.computeShadowFrameNo`
 *   (`ShadowRenderable.ts:70`), so the shadow of colour frame n is frame
 *   `numImages / 2 + n`.
 *
 *   ntpsya.shp    6 frames, 3 colour + 3 shadow. Shadow of the healthy body
 *                 frame is frame 3: 7 px.
 *   ntpsya_a.shp  56 frames, 28 colour + 28 shadow. [NAPSYA_A] loops colour
 *                 frames 0-13 (LoopEnd=13), so the shadow frames in play are
 *                 28-41. Counted live 2026-09-05: 1132-1182 px per frame, mean
 *                 1155.7, and the first of them (frame 28) is 1172 -- which is
 *                 the single number the task doc quotes for this asset, so it
 *                 is pinned exactly and the rest as a band.
 *
 * `Foundation=4x4` is [NAPSYA]'s art key. It is pinned because reading it
 * through a fallback already produced one wrong run of this scenario
 * (2026-09-05: `rules.foundation` is undefined and the staging searched for a
 * 1x1 site).
 */
const RETAIL = {
    foundation: [4, 4],
    body: { file: 'ntpsya.shp', frames: 6, shadowColourFrame: 0, shadowPixels: 7 },
    anim: {
        file: 'ntpsya_a.shp', frames: 56, loopEnd: 13,
        firstShadowFrame: 28, firstShadowFramePixels: 1172,
        shadowPixelsRange: [1130, 1185], shadowPixelsMean: 1156,
    },
    // [NAPSYA] ActiveAnimZAdjust=-60 with ActiveAnimYSort commented out.
    activeAnim: { zAdjust: -60, ySort: 0 },
};
/** How far a counted SHP shadow-pixel total may sit from the retail number
 *  above before the run calls it a different asset. */
const SHADOW_PIXEL_TOLERANCE = 0.1;
/** World units the measured shadow-mesh offset may differ from the art depth by.
 *  Both ends are floats through a quaternion and a dot product and are reported
 *  rounded to four decimals, so the floor is a few times that rounding -- still
 *  three orders of magnitude under the 0.707 the offset itself is. */
const DEPTH_EPSILON = 5e-4;
/** How far an UNRANKED layer's shadow mesh may sit from its container along the
 *  camera axis. Not zero: `ShadowRenderable.create3DObject` lifts every shadow
 *  mesh by `MAGIC_OFFSET / 5` in world y (`ShadowRenderable.ts:104`), and a y
 *  lift has a component on the camera axis (measured 2026-09-05: +0.005 against
 *  the 0.707 an art depth is worth). That intrinsic lift is the baseline the
 *  ranked layer is compared against, not a second art depth. */
const INTRINSIC_SHADOW_OFFSET_MAX = 0.05;

/** Per-channel drop that counts a pixel as darkened by a shadow mesh. */
const DARK_THRESHOLD = 8;
/** How far around the building's foundation the readback rect reaches, in
 *  tiles: the shadow falls down-light, outside the footprint. */
const RECT_TILES = 4;
/** World height the rect is projected up to, in tile heights ([NAPSYA]
 *  Height=10 is in SHP terms; 8 tile-heights covers the sprite comfortably). */
const RECT_TILE_HEIGHTS = 8;
/** AC-5: the measured darkening may be this fraction of the retail expectation
 *  before the run calls it a divergence -- the sprite is drawn over ground that
 *  is not uniformly lit, the building's own body hides part of the mask, and
 *  the shroud edge clips nothing but the palette varies. */
const AC5_MIN_FRACTION = 0.4;
/** AC-6: the body's share of the darkening, as a fraction of the whole. The
 *  ratio of the two SHP masks is 7 / ~1156 = 0.6%. */
const AC6_MAX_FRACTION = 0.05;
/** AC-5 stability: the ActiveAnim loops frames 0-13 (shadow 28-41), whose masks
 *  differ by a few percent, so three measurements seconds apart must agree
 *  within this fraction of the largest. */
const AC5_SPREAD = 0.25;

const BUILDUP_POLLS = 40;
const POLL_MS = 500;
const SETTLE_MS = 2000;
const HOLD_MS = 2500;

const LEPTONS_PER_TILE = Coords.LEPTONS_PER_TILE;
const TILE_HEIGHT_WORLD = Coords.tileHeightToWorld(1);

const ANIM_TYPE_NAMES = Object.fromEntries(
    Object.entries(AnimationType).filter(([, value]) => typeof value === 'number')
        .map(([name, value]) => [value, name]));

const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

/**
 * Stage the scene: the Amplifier on open flat ground near the MCV, and the
 * power plants that keep it powered far enough away that their own sprites
 * stay out of its readback rect.
 *
 * Buildings take the `createObject` + `changeObjectOwner` route (`Game.ts:549`
 * rejects anything but a unit for `createUnitForPlayer`), so they land in
 * `BuildStatus.BuildUp` and really play the buildup the scenario waits out.
 */
const stage = (page, options) => page.evaluate(({
    buildingName, plantName, plantCount, buildingType, rectTiles,
}) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const map = game.map;
    const mcv = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
    if (!mcv) return { error: 'the local player owns no spawned vehicle to anchor on' };

    const buildingRules = game.rules.getObject(buildingName, buildingType);
    const plantRules = game.rules.getObject(plantName, buildingType);
    const passable = (tile) => map.terrain.getPassableSpeed(tile, mcv.rules.speedType, false, false) > 0;

    /** Is every cell of `w x h` from `tile`, plus `margin` around it, flat,
     *  unbuilt, unbridged, empty open ground at one height? */
    const clear = (tile, w, h, margin) => {
        for (let dx = -margin; dx < w + margin; dx++) {
            for (let dy = -margin; dy < h + margin; dy++) {
                const cell = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
                if (!cell) return false;
                if (cell.z !== tile.z || cell.rampType !== 0) return false;
                if (cell.onBridgeLandType !== undefined) return false;
                if (map.tileOccupation.getBridgeOnTile(cell)) return false;
                if (map.tileOccupation.getObjectsOnTile(cell).length) return false;
                if (!passable(cell)) return false;
            }
        }
        return true;
    };

    // The footprint is an ART key ([NAPSYA] Foundation=4x4), not a rules one:
    // `Building.getFoundation()` reads `this.art.foundation` (Building.ts:180),
    // and `rules.foundation` is undefined -- which silently searched for a 1x1
    // site on the first run of this scenario.
    const foundationOf = (name) => {
        const size = game.art.getObject(name, buildingType)?.foundation ?? {};
        return { width: size.width ?? 1, height: size.height ?? 1 };
    };
    const buildingFoundation = foundationOf(buildingName);
    const plantFoundation = foundationOf(plantName);

    const findSpot = (foundation, from, to, anchor, minAway, margin) => {
        for (let ring = from; ring <= to; ring++) {
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const tile = map.tiles.getByMapCoords(anchor.rx + dx, anchor.ry + dy);
                    if (!tile) continue;
                    if (Math.max(Math.abs(dx), Math.abs(dy)) < minAway) continue;
                    if (clear(tile, foundation.width, foundation.height, margin)) return tile;
                }
            }
        }
        return null;
    };

    // Margin 2 around the footprint: the shadow falls onto those cells, and a
    // tree or a cliff one cell over would eat part of the mask.
    const site = findSpot(buildingFoundation, 4, 18, mcv.tile, 4, 2);
    if (!site) return { error: `no clear ${buildingFoundation.width}x${buildingFoundation.height} site within 18 tiles of the MCV ${mcv.tile.rx},${mcv.tile.ry}` };

    const place = (rules, tile) => {
        const object = game.createObject(rules.type, rules.name);
        game.changeObjectOwner(object, me);
        game.spawnObject(object, tile);
        return object;
    };
    const amp = place(buildingRules, site);

    // The plants stand outside the readback rect, which reaches `rectTiles`
    // beyond the footprint: their own shadows must not share a pixel with the
    // subject's (they would cancel in the diff, but they would also cover the
    // ground the subject's shadow needs).
    const away = rectTiles + Math.max(buildingFoundation.width, buildingFoundation.height) + 2;
    const plants = [];
    const plantTiles = [];
    for (let index = 0; index < plantCount; index++) {
        const tile = findSpot(plantFoundation, away, away + 8, site, away, 1);
        if (!tile) return { error: `no clear site for power plant ${index + 1} at least ${away} tiles from the Amplifier` };
        plants.push(place(plantRules, tile));
        plantTiles.push([tile.rx, tile.ry]);
    }

    window.__e2eCast = { game, amp, plants };
    return {
        mcv: [mcv.tile.rx, mcv.tile.ry],
        ampId: amp.id,
        site: [site.rx, site.ry, site.z],
        foundation: [buildingFoundation.width, buildingFoundation.height],
        plantIds: plants.map((plant) => plant.id),
        plantTiles,
        plantsAtLeastTilesAway: away,
        theater: map.getTheaterType(),
        mapName: game.gameOpts?.mapName ?? null,
    };
}, options);

/** What the art actually resolved to on this theatre, with the frame counts the
 *  retail table above is written against. */
const artProbe = (page, id) => page.evaluate((buildingId) => {
    const debug = window.__ra2debug;
    const object = debug.localPlayer.getOwnedObjectById(buildingId);
    if (!object) return { error: `no owned building #${buildingId}` };
    const renderable = debug.renderableManager.getRenderableByGameObject(object);
    if (!renderable) return { error: `no renderable for #${buildingId}` };
    // How a shadow pixel is counted, so the retail numbers in RETAIL above are
    // re-derivable rather than asserted from a private note: `ShpFile.getImage(n)`
    // returns the decoded frame as one palette index per pixel
    // (`ShpFile.ts:117-166`), and a pixel is drawn when that index is non-zero
    // (index 0 is the transparent entry every SHP blit skips). The shadow half
    // of a strip starts at `numImages / 2` -- `ShadowRenderable.computeShadowFrameNo`
    // (`ShadowRenderable.ts:70`) is exactly that offset -- so the shadow of
    // colour frame `n` is frame `numImages / 2 + n`.
    const shadowPixelsOfFrame = (file, frameNo) => {
        const data = file.getImage(frameNo).imageData;
        let drawn = 0;
        for (let i = 0; i < data.length; i++) if (data[i] !== 0) drawn++;
        return drawn;
    };
    const info = (file, shadowFrames) => {
        if (!file) return null;
        const frameInfo = renderable.shpFrameInfos?.get(file);
        const half = Math.floor((file.numImages ?? 0) / 2);
        const counted = {};
        for (const colourFrame of shadowFrames ?? []) {
            const frameNo = half + colourFrame;
            if (frameNo < (file.numImages ?? 0)) counted[frameNo] = shadowPixelsOfFrame(file, frameNo);
        }
        return {
            file: file.filename ?? null,
            numImages: file.numImages ?? null,
            colourFrames: frameInfo?.frameCount ?? null,
            // The flag the renderer acted on: BuildingShpHelper asks an
            // `AnimProps` built from the anim's own art (`Shadow=yes` in
            // [NAPSYA_A]) and the aggregator halves the strip on the answer.
            hasShadow: frameInfo?.hasShadow ?? null,
            shadowPixels: counted,
        };
    };
    const bodyShadowFrames = [0];
    const animShadowFrames = [];
    for (let frame = 0; frame <= 13; frame++) animShadowFrames.push(frame);
    return {
        theater: debug.game.map.getTheaterType(),
        useTheaterExtension: !!renderable.objectArt?.useTheaterExtension,
        bodyHasShadow: !!renderable.objectArt?.hasShadow,
        body: info(renderable.mainShpFile, bodyShadowFrames),
        anims: [...(renderable.animShpFiles ?? new Map()).entries()].map(([anim, file]) => ({
            anim: anim?.name ?? anim?.image ?? null,
            image: anim?.image ?? null,
            ...info(file, animShadowFrames),
        })),
    };
}, id);

/** Sim + renderable state of the Amplifier: is it finished, powered, and is its
 *  ACTIVE slot the one that is running? */
const buildProbe = ([buildingId, activeType, lowPowerType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const object = debug.localPlayer.getOwnedObjectById(buildingId);
    if (!object) return { error: `no owned building #${buildingId}` };
    const renderable = debug.renderableManager.getRenderableByGameObject(object);
    if (!renderable) return { error: `no renderable for #${buildingId}` };
    const slots = (type) => (renderable.animObjects?.get(type) ?? []).map((slot) => ({
        visible: !!slot.get3DObject()?.visible,
        frame: renderable.animations.get(slot)?.getCurrentFrame?.() ?? null,
    }));
    const active = slots(activeType);
    const power = debug.localPlayer.powerTrait?.debugGetState?.() ?? {};
    return {
        tick: game.currentTick,
        buildStatus: object.buildStatus,
        animType: renderable.currentAnimType,
        animTypeName: null,
        rendererPowered: !!renderable.powered,
        powerLevel: debug.localPlayer.powerTrait?.level ?? null,
        housePower: power.power ?? null,
        houseDrain: power.drain ?? null,
        mainVisible: !!renderable.mainObj?.get3DObject()?.visible,
        activeSlots: active.length,
        activeVisible: active.filter((slot) => slot.visible).length,
        activeFrames: active.map((slot) => slot.frame),
        lowPowerVisible: slots(lowPowerType).filter((slot) => slot.visible).length,
    };
};

/**
 * One measurement: the per-layer shadow-mesh inventory (AC-7) and three renders
 * of the world scene (AC-5, AC-6), all inside one page task so the animation
 * cannot advance between them.
 *
 * Passes, over the building's screen rect:
 *   P0  every shadow mesh of this building hidden
 *   P1  every shadow mesh back at its own visibility (what the game draws)
 *   P2  P1 with only the ACTIVE slot's shadow meshes hidden
 * `all` = pixels P1 darkens against P0, `bodyShare` = what P2 still darkens,
 * `animOnly` = what P1 darkens against P2.
 *
 * Only numbers cross the bridge.
 */
const measure = (page, options) => page.evaluate(({
    buildingId, activeType, animTypeNames, threshold, rectTiles, rectTileHeights,
    leptonsPerTile, tileHeightWorld, animDepthStep, uncompensate,
}) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;

    const object = debug.localPlayer.getOwnedObjectById(buildingId);
    if (!object) throw new Error(`measure: no owned building #${buildingId}`);
    const renderable = debug.renderableManager.getRenderableByGameObject(object);
    if (!renderable) throw new Error(`measure: no renderable for #${buildingId}`);
    const root = renderable.get3DObject();
    if (!root) throw new Error(`measure: building #${buildingId} has no Object3D`);

    // ---------------------------------------------------------- the layers
    // A "layer" is one ShpRenderable of this building: the body sprite, the
    // bib, the (hidden) rubble sprite, each animation slot and each damage
    // fire. Every one of them either declares a shadow in its art or does not;
    // `ShpRenderable.create3DObject` builds a sibling shadow mesh exactly for
    // the ones that do (`ShpRenderable.ts:103-110`).
    // The axis art depth is applied along. `MathUtils.translateTowardsCamera`
    // (`MathUtils.ts:15-20`) rotates the object onto the camera's orientation,
    // moves it `distance * cos(camera.rotation.y)` along the object's local +Z
    // -- the camera's backward axis, i.e. TOWARDS the viewer -- and resets the
    // rotation. The world camera is orthographic (`WorldScene.ts:80,166`), so
    // that displacement is invisible in x/y on screen: it changes only the draw
    // order. That is exactly why the pixel counts below cannot see the
    // shadow-depth bug this task fixed, and why this block measures the offset
    // in world space instead.
    const towardsCamera = new Vector3();
    camera.getWorldDirection(towardsCamera);
    towardsCamera.multiplyScalar(-1).normalize();
    const cosCameraY = Math.cos(camera.rotation.y);

    const layers = [];
    const shadowMeshes = [];
    const vectorOf = (mesh) => {
        if (!mesh) return null;
        const point = new Vector3();
        mesh.getWorldPosition(point);
        return point;
    };
    const rounded = (point) => (point
        ? [Number(point.x.toFixed(3)), Number(point.y.toFixed(3)), Number(point.z.toFixed(3))]
        : null);
    const addLayer = (slot, layerRenderable, declared, extra = {}) => {
        if (!layerRenderable) return;
        const mesh = layerRenderable.get3DObject?.();
        const shadow = layerRenderable.getShadowMesh?.();
        if (shadow) shadowMeshes.push({ slot, mesh: shadow, active: !!extra.active });
        // The knob that reproduces the pre-fix engine: put the shadow mesh back
        // where a single `translateTowardsCamera(container, ...)` left it -- the
        // layer's own art depth dragging the baked shadow towards the camera
        // along with the colour sprite. Applied BEFORE the positions are read,
        // and deliberately not restored, so the whole run and its recording
        // continue against the reproduced bug.
        // Once per mesh, not once per measurement: `measure` runs three times a
        // run and an unguarded knob stacked three art depths (measured
        // 2026-09-05: the offset came out at 3 x 0.7071 instead of 0, which
        // fails the clause for the wrong reason).
        if (uncompensate && shadow && extra.depth && !shadow.userData.e2eUncompensated) {
            shadow.userData.e2eUncompensated = true;
            shadow.position.addScaledVector(towardsCamera, extra.depth * cosCameraY);
            shadow.updateMatrix();
            shadow.updateMatrixWorld(true);
        }
        const meshAt = vectorOf(mesh);
        const shadowAt = vectorOf(shadow);
        const along = meshAt && shadowAt
            ? shadowAt.clone().sub(meshAt).dot(towardsCamera)
            : null;
        layers.push({
            slot,
            active: !!extra.active,
            declaredShadow: !!declared,
            shadowMesh: !!shadow,
            visible: !!mesh?.visible,
            shadowVisible: shadow ? !!shadow.visible : null,
            frame: extra.frame ?? null,
            zAdjust: extra.zAdjust ?? null,
            ySort: extra.ySort ?? null,
            depthRank: extra.depthRank ?? null,
            // What `applyArtDepth` moved this layer's container by, and what it
            // therefore has to move the layer's shadow mesh back by.
            depth: extra.depth ?? 0,
            expectedAlong: extra.depth ? Number((-extra.depth * cosCameraY).toFixed(4)) : 0,
            shadowAlong: along === null ? null : Number(along.toFixed(4)),
            world: rounded(meshAt),
            shadowWorld: rounded(shadowAt),
        });
    };

    addLayer('body', renderable.mainObj, renderable.objectArt?.hasShadow);
    addLayer('bib', renderable.bib, renderable.objectArt?.hasShadow);
    addLayer('rubble', renderable.rubbleObj, renderable.objectArt?.hasShadow);
    for (const [type, slots] of renderable.animObjects ?? new Map()) {
        const artProps = renderable.animArtProps?.getByType?.(type) ?? [];
        slots.forEach((slot, index) => {
            const animation = renderable.animations.get(slot);
            const data = artProps[index];
            const name = data?.name ?? data?.image ?? null;
            // NAPSYA is not a bunker, so `animDepthOffset` reduces to
            // `depthRank * ANIM_DEPTH_STEP` (`BuildingAnimArtProps.ts:119-128`);
            // the occupant arm needs a unit inside the footprint.
            const depth = (data?.depthRank ?? 0) * animDepthStep;
            addLayer(`${animTypeNames[type] ?? type}[${index}]${name ? ` ${name}` : ''}`,
                slot, animation?.props?.shadow, {
                    frame: animation?.getCurrentFrame?.() ?? null,
                    active: type === activeType,
                    zAdjust: data?.zAdjust ?? null,
                    ySort: data?.ySort ?? null,
                    depthRank: data?.depthRank ?? null,
                    depth,
                });
        });
    }
    (renderable.fireObjects ?? []).forEach((fire, index) => {
        addLayer(`fire[${index}]`, fire, renderable.animations.get(fire)?.props?.shadow, {
            frame: renderable.animations.get(fire)?.getCurrentFrame?.() ?? null,
        });
    });

    // The tree's own answer, independent of the inventory above: every
    // descendant of the building root that one of the layers named as its
    // shadow mesh, plus anything else drawn at the shadow half's own opacity
    // (`ShadowRenderable.create3DObject` builds with `setOpacity(0.5)`), which
    // is what a shadow mesh belonging to no enumerated layer would look like.
    // A shadow mesh is built at opacity 0.5 (`ShadowRenderable.create3DObject`
    // calls `setOpacity(0.5)`), and with sprite batching on that 0.5 lands on
    // the `BatchedMesh`'s OWN `opacity` field while the shared
    // `PaletteBasicMaterial` stays at 1 (`ShpBuilder.updateOpacity`,
    // `ShpBuilder.ts:276-285`) -- so a detector that only reads
    // `material.opacity` can never fire in this scenario's own configuration.
    // Both are read here, and `knownAtShadowOpacity` below proves the detector
    // recognises a real shadow mesh: it must find every enumerated one.
    const shadowOpacityOf = (child) => child.opacity ?? child.material?.opacity;
    const atShadowOpacity = (child) => {
        const opacity = shadowOpacityOf(child);
        return opacity !== undefined && Math.abs(opacity - 0.5) < 1e-6;
    };
    const known = new Set(shadowMeshes.map((entry) => entry.mesh));
    let inTree = 0;
    let knownAtShadowOpacity = 0;
    const strays = [];
    root.traverse((child) => {
        if (known.has(child)) {
            inTree++;
            if (atShadowOpacity(child)) knownAtShadowOpacity++;
            return;
        }
        if (atShadowOpacity(child)) {
            strays.push({
                name: child.name || child.type,
                opacity: shadowOpacityOf(child),
                world: rounded(vectorOf(child)),
            });
        }
    });

    // ------------------------------------------------------------ the rect
    // `computeSceneViewport` (`Renderer.ts:89-107`) reproduced across the
    // page.evaluate boundary, which takes a source string with no imports; its
    // rounding is pinned by `src/test/engine/ShroudPixelGrid.test.ts:87`.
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

    // The world box the building and its shadow live in: the footprint grown
    // by `rectTiles` on every side, from the ground up to `rectTileHeights`.
    const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
    const x0 = (object.tile.rx - rectTiles) * leptonsPerTile;
    const x1 = (object.tile.rx + (foundation.width ?? 1) + rectTiles) * leptonsPerTile;
    const z0 = (object.tile.ry - rectTiles) * leptonsPerTile;
    const z1 = (object.tile.ry + (foundation.height ?? 1) + rectTiles) * leptonsPerTile;
    const yBase = tileHeightWorld * object.tile.z;
    const corners = [];
    for (const x of [x0, x1]) {
        for (const y of [yBase, yBase + rectTileHeights * tileHeightWorld]) {
            for (const z of [z0, z1]) corners.push(project(x, y, z));
        }
    }
    const read = {
        x0: Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x)))),
        y0: Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y)))),
    };
    read.w = Math.min(rect.width, Math.ceil(Math.max(...corners.map((c) => c.x)))) - read.x0;
    read.h = Math.min(rect.height, Math.ceil(Math.max(...corners.map((c) => c.y)))) - read.y0;
    if (read.w <= 0 || read.h <= 0) {
        throw new Error(`measure: the building's rect is off screen (${JSON.stringify(read)})`);
    }

    // ---------------------------------------------------------- the renders
    // Sprite batching is on in the game (`RenderableFactory` gets
    // `useSpriteBatching`), and a batched sprite is NOT drawn where it hangs:
    // `BatchedMesh` disables camera layer 0 on itself, and `MeshBatchManager`
    // merges every visible one into a batch mesh once per frame from
    // `WorldScene.update` (`WorldScene.ts:382`). So flipping `mesh.visible` and
    // rendering does nothing until the batch is rebuilt -- measured 2026-09-05:
    // the first green-looking run of this scenario reported 0 darkened pixels
    // AND 0 pixels differing between the passes at all, because all three
    // passes drew the same stale batch.
    //
    // `meshBatchManager` is `private` in TypeScript (`WorldScene.ts:100`) and
    // reached here at runtime, named so a rename greps: `updateMeshes()` alone
    // is the side-effect-free half of `update()` (no delta, no camera work, no
    // animation advanced).
    const batchManager = worldScene.meshBatchManager;
    const was = shadowMeshes.map((entry) => entry.mesh.visible);
    const render = (visibleFor) => {
        shadowMeshes.forEach((entry, index) => { entry.mesh.visible = visibleFor(entry, index); });
        batchManager?.updateMeshes();
        // Scissor the clear to this scene's rect: the app runs with
        // `autoClear = false` (`Renderer.ts:205-206`) and clears the canvas once
        // per frame for every scene, so an unscoped clear here wipes the HUD.
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(read.w * read.h * 4);
        gl.readPixels(rect.x + read.x0, rect.y + read.y0, read.w, read.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    let frames;
    try {
        frames = {
            P0: render(() => false),
            P1: render((entry, index) => was[index]),
            P2: render((entry, index) => was[index] && !entry.active),
        };
    } finally {
        // A throw mid-measurement must not leave the recording showing a
        // building with its shadow switched off.
        shadowMeshes.forEach((entry, index) => { entry.mesh.visible = was[index]; });
        batchManager?.updateMeshes();
        three.setScissorTest(false);
        debug.renderer.render();
    }

    // Darkened: no channel got brighter and at least one dropped by `threshold`.
    const darkened = (a, b, i) => {
        let drop = 0;
        for (let c = 0; c < 3; c++) {
            const d = a[i + c] - b[i + c];
            if (d < 0) return false;
            drop = Math.max(drop, d);
        }
        return drop >= threshold;
    };
    // `anyDiff` and `meanLuma` are not assertions, they are the two things that
    // tell a zero apart from a broken readback: a zero `all` with a zero
    // `anyDiff` means the passes rendered the same image, and a black crop means
    // the rect is not over the scene at all.
    const counts = { all: 0, bodyShare: 0, animOnly: 0, anyDiff: 0 };
    let luma = 0;
    const box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    for (let y = 0; y < read.h; y++) {
        for (let x = 0; x < read.w; x++) {
            const i = (y * read.w + x) * 4;
            if (darkened(frames.P0, frames.P1, i)) {
                counts.all++;
                box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x);
                box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
            }
            if (darkened(frames.P0, frames.P2, i)) counts.bodyShare++;
            if (darkened(frames.P2, frames.P1, i)) counts.animOnly++;
            if (frames.P0[i] !== frames.P1[i] || frames.P0[i + 1] !== frames.P1[i + 1]
                || frames.P0[i + 2] !== frames.P1[i + 2]) counts.anyDiff++;
            luma += frames.P1[i] + frames.P1[i + 1] + frames.P1[i + 2];
        }
    }

    return {
        tick: debug.game.currentTick,
        layers,
        shadowMeshCount: shadowMeshes.length,
        shadowMeshesInTree: inTree,
        knownAtShadowOpacity,
        strays,
        cosCameraY: Number(cosCameraY.toFixed(4)),
        towardsCamera: rounded(towardsCamera),
        uncompensated: !!uncompensate,
        activeShadowMeshes: shadowMeshes.filter((entry) => entry.active).length,
        rect,
        read,
        ratio,
        zoom: worldScene.cameraZoom?.getZoom?.() ?? null,
        tilePx: Number(tilePx.toFixed(1)),
        counts,
        darkBox: counts.all ? { ...box } : null,
        readPixels: read.w * read.h,
        meanLuma: Number((luma / (3 * read.w * read.h)).toFixed(1)),
        batched: !!renderable.useSpriteBatching,
        batchManager: !!batchManager,
    };
}, options);

export async function run({ page, expect, table, section, log, config }) {
    // The RED knob, in the shape `bridge-deck-shadow.mjs` set: it mutates the
    // engine's state from the page to reproduce the defect the task fixed --
    // here by undoing `applyArtDepth`'s shadow compensation -- so the failing
    // run is reproducible on demand instead of requiring a hand edit of
    // `src/engine/renderable/entity/building/artDepth.ts`.
    const uncompensate = /^(1|true|yes|on)$/i.test(process.env.E2E_ARTDEPTH_NO_SHADOW_COMPENSATION ?? '');
    const phases = [];
    const phase = async (name) => {
        const tick = await readTick(page);
        phases.push({ phase: name, tick, seconds: Number((tick / 60).toFixed(2)) });
    };
    let staged = null;
    try {
        section('the stage');
        const speed = await gameSpeedState(page);
        log(`  sim at lobby speed ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s`);
        expect(config.gameSpeed === 6 && speed.speed === 4,
            'the game runs at speed 6, the speed network games use (60 ticks/s -> multiplier 4)',
            { configured: config.gameSpeed, ...speed });

        staged = orFail(await stage(page, {
            buildingName: BUILDING, plantName: PLANT, plantCount: PLANTS,
            buildingType: ObjectType.Building, rectTiles: RECT_TILES,
        }), 'stage the Amplifier');
        log(`  ${BUILDING}#${staged.ampId} at ${staged.site.join(',')}`
            + ` (foundation ${staged.foundation.join('x')}), ${PLANTS} x ${PLANT} at`
            + ` ${JSON.stringify(staged.plantTiles)}, at least ${staged.plantsAtLeastTilesAway} tiles off`);
        expect(staged.theater === TheaterType.Temperate,
            `the map is temperate, so ${BUILDING}'s NewTheater art resolves to the nt* files this scenario measures`,
            { map: staged.mapName, theater: staged.theater, wanted: TheaterType.Temperate });
        expect(staged.foundation[0] === RETAIL.foundation[0] && staged.foundation[1] === RETAIL.foundation[1],
            `the Amplifier's footprint is [NAPSYA] Foundation=${RETAIL.foundation.join('x')}`
            + ' (read through a fallback it silently became 1x1 once, and the staging then'
            + ' searched for a site four cells too small)',
            { got: staged.foundation, wanted: RETAIL.foundation });
        await phase('staged');

        const art = orFail(await artProbe(page, staged.ampId), 'read the resolved art');
        log(`  body ${JSON.stringify(art.body)}, theatre extension ${art.useTheaterExtension}`);
        table('  the animation SHPs the building resolved', art.anims,
            ['anim', 'image', 'file', 'numImages', 'colourFrames', 'hasShadow']);
        const activeArt = art.anims.find((row) => (row.file ?? '').toLowerCase() === RETAIL.anim.file);
        expect((art.body.file ?? '').toLowerCase() === RETAIL.body.file
            && art.body.numImages === RETAIL.body.frames,
            `the body resolved to ${RETAIL.body.file} with ${RETAIL.body.frames} frames`
            + ` (${RETAIL.body.frames / 2} colour + ${RETAIL.body.frames / 2} shadow)`,
            { got: art.body, wanted: RETAIL.body });
        // `hasShadow` is the flag the renderer acted on: BuildingShpHelper builds
        // an `AnimProps` from the anim's art and asks it (`Shadow=yes` in
        // [NAPSYA_A]), and the aggregator then splits the strip in half --
        // `colourFrames` is that half. The `shadow` column beside it comes off
        // the art-props record `animShpFiles` is keyed by, which does not carry
        // the flag; it is reported, not asserted.
        expect(!!activeArt && activeArt.numImages === RETAIL.anim.frames
            && activeArt.hasShadow === true
            && activeArt.colourFrames === RETAIL.anim.frames / 2,
            `the ActiveAnim resolved to ${RETAIL.anim.file} with ${RETAIL.anim.frames} frames,`
            + ` half of them the shadow half (Shadow=yes in [NAPSYA_A])`,
            { got: activeArt, wanted: RETAIL.anim });

        // The two numbers the pixel expectations below are built on, counted
        // out of the very SHPs the running game loaded rather than quoted.
        const bodyShadowFrame = RETAIL.body.frames / 2 + RETAIL.body.shadowColourFrame;
        const bodyShadowPixels = art.body.shadowPixels[bodyShadowFrame];
        const animShadowCounts = Object.entries(activeArt.shadowPixels)
            .map(([frame, pixels]) => ({ frame: Number(frame), pixels }))
            .sort((a, b) => a.frame - b.frame);
        const animShadowPixels = animShadowCounts.length
            ? animShadowCounts.reduce((sum, row) => sum + row.pixels, 0) / animShadowCounts.length
            : 0;
        table('  shadow-half pixels counted in the loaded SHPs (palette index != 0)', [
            { file: art.body.file, frame: bodyShadowFrame, pixels: bodyShadowPixels,
                retail: RETAIL.body.shadowPixels },
            { file: activeArt.file, frame: `${animShadowCounts[0]?.frame}-${animShadowCounts[animShadowCounts.length - 1]?.frame}`,
                pixels: Number(animShadowPixels.toFixed(1)), retail: RETAIL.anim.shadowPixelsMean },
        ]);
        log(`  per-frame anim shadow pixels ${JSON.stringify(animShadowCounts.map((row) => row.pixels))}`);
        expect(bodyShadowPixels === RETAIL.body.shadowPixels,
            `the body's shadow frame really carries ${RETAIL.body.shadowPixels} drawn pixels`
            + ` (frame ${bodyShadowFrame} of ${art.body.file}) -- the number AC-6's expectation is built on`,
            { counted: bodyShadowPixels, retail: RETAIL.body.shadowPixels, frame: bodyShadowFrame });
        const firstShadowFrame = animShadowCounts.find((row) => row.frame === RETAIL.anim.firstShadowFrame);
        expect(firstShadowFrame?.pixels === RETAIL.anim.firstShadowFramePixels,
            `the ActiveAnim's first shadow frame (${RETAIL.anim.firstShadowFrame}) carries exactly`
            + ` ${RETAIL.anim.firstShadowFramePixels} drawn pixels -- the number the task doc quotes for this asset`,
            { counted: firstShadowFrame?.pixels, retail: RETAIL.anim.firstShadowFramePixels });
        expect(Math.abs(animShadowPixels - RETAIL.anim.shadowPixelsMean)
            <= SHADOW_PIXEL_TOLERANCE * RETAIL.anim.shadowPixelsMean
            && animShadowCounts.every((row) => row.pixels >= RETAIL.anim.shadowPixelsRange[0]
                && row.pixels <= RETAIL.anim.shadowPixelsRange[1]),
            `the ActiveAnim's shadow frames (the ${animShadowCounts.length} the LoopEnd=${RETAIL.anim.loopEnd}`
            + ` loop plays) carry ${RETAIL.anim.shadowPixelsRange.join('-')} drawn pixels each,`
            + ` mean ~${RETAIL.anim.shadowPixelsMean}`,
            { counted: Number(animShadowPixels.toFixed(1)), retail: RETAIL.anim.shadowPixelsMean,
                range: RETAIL.anim.shadowPixelsRange, perFrame: animShadowCounts });

        // ------------------------------------------------- finished and powered
        const built = await sample(page, buildProbe, {
            every: POLL_MS, times: BUILDUP_POLLS,
            arg: [staged.ampId, AnimationType.ACTIVE, AnimationType.LOW_POWER],
            // Stop on the ANIMATION being over, not on buildStatus: the sim goes
            // Ready one Building.update before the renderer swaps BUILDUP for
            // IDLE (tank-bunker.mjs measured the same one-frame lag).
            until: (row, rows) => rows.filter((r) => r.animType !== AnimationType.BUILDUP
                && r.activeVisible > 0).length >= 2,
        });
        const broken = built.find((row) => row.error);
        if (broken) throw new Error(broken.error);
        for (const row of built) row.animTypeName = ANIM_TYPE_NAMES[row.animType] ?? row.animType;
        table('  the Amplifier being built', built,
            ['t', 'tick', 'buildStatus', 'animTypeName', 'rendererPowered', 'powerLevel',
                'housePower', 'houseDrain', 'mainVisible', 'activeSlots', 'activeVisible',
                'activeFrames', 'lowPowerVisible']);
        const ready = built[built.length - 1];
        expect(ready.animType !== AnimationType.BUILDUP && ready.mainVisible,
            'the Amplifier finished its buildup and draws its body sprite', ready);
        expect(ready.powerLevel === PowerLevel.Normal && ready.rendererPowered,
            `the house is at full power and the Amplifier is powered (${PLANTS} x ${PLANT} against [NAPSYA] Power=-100)`,
            ready);
        expect(ready.activeSlots > 0 && ready.activeVisible === ready.activeSlots,
            'every ACTIVE slot is visible (ActiveAnimPowered=yes, so an unpowered building would hide it)',
            ready);
        await phase('built');

        // ---------------------------------------------------- framed and lit
        const reveal = await revealCast(page);
        expect(reveal.clear, 'the whole cast is out of the shroud', reveal);
        const framed = await frameCast(page);
        log(`  frame ${JSON.stringify(framed)}`);
        expect(framed.visible && framed.shrouded.length === 0,
            'the whole cast is on screen for the run', framed);
        expect(framed.zoom.got >= 1,
            'the scene is framed at zoom 1 or better (below it a SHP pixel is under one screen pixel'
            + ' and every count here is meaningless)', framed.zoom);
        await castSelect(page, ['amp']);
        await markAction(page, {
            caption: 'yr-building-shadow-sprite | AC-5\nPsychic Amplifier: does its shadow darken the ground at all?',
        });
        await page.waitForTimeout(SETTLE_MS);
        await phase('framed');

        const args = {
            buildingId: staged.ampId, activeType: AnimationType.ACTIVE,
            animTypeNames: ANIM_TYPE_NAMES, threshold: DARK_THRESHOLD,
            rectTiles: RECT_TILES, rectTileHeights: RECT_TILE_HEIGHTS,
            leptonsPerTile: LEPTONS_PER_TILE, tileHeightWorld: TILE_HEIGHT_WORLD,
            animDepthStep: ANIM_DEPTH_STEP, uncompensate,
        };
        if (uncompensate) {
            log('  E2E_ARTDEPTH_NO_SHADOW_COMPENSATION is set: every ranked layer\'s shadow mesh'
                + ' is pushed back onto its container, reproducing the pre-fix single translate.'
                + ' The depth section below MUST go red.');
        }

        // ------------------------------------------------------------- AC-5
        section('AC-5: the shadow layers darken the ground');
        const m1 = await measure(page, args);
        // One SHP pixel is one screen pixel at zoom 1, so an area scales with
        // (zoom x device pixel ratio)^2.
        // Asserted, not defaulted: with `zoom` null the expectation below would
        // collapse by zoom^2 (3.5x at 1.867), the AC-5 floor would drop with it,
        // and the run would still print a confident "one SHP pixel = ...".
        expect(Number.isFinite(m1.zoom) && m1.zoom > 0 && m1.zoom === framed.zoom.got,
            'the camera zoom was read back for the pixel-per-SHP-pixel scale, and is the one frameCast set',
            { zoom: m1.zoom, framed: framed.zoom.got });
        expect(Number.isFinite(m1.ratio) && m1.ratio > 0,
            'and so was the renderer pixel ratio', { ratio: m1.ratio });
        const pxPerShpPx = m1.zoom * m1.ratio;
        // Built on the SHP pixels this run counted (asserted against retail
        // above), not on the constant: the expectation and the assertion then
        // rest on the same measured asset.
        const expectedAnim = animShadowPixels * pxPerShpPx ** 2;
        const expectedBody = bodyShadowPixels * pxPerShpPx ** 2;
        log(`  readback rect ${JSON.stringify(m1.rect)} dpr ${m1.ratio}, zoom ${m1.zoom},`
            + ` tile ${m1.tilePx}px, crop ${JSON.stringify(m1.read)} (${m1.readPixels} px)`);
        log(`  one SHP pixel = ${pxPerShpPx} screen px per axis, so the counted`
            + ` ${animShadowPixels.toFixed(1)} anim / ${bodyShadowPixels} body SHP px expect`
            + ` ~${expectedAnim.toFixed(0)} / ~${expectedBody.toFixed(1)} screen px`);
        log(`  darkened box ${JSON.stringify(m1.darkBox)} (crop-local), mean channel value in the crop`
            + ` ${m1.meanLuma}, pixels differing between the passes at all ${m1.counts.anyDiff}`);
        log(`  ${m1.shadowMeshCount} shadow meshes over ${m1.layers.length} layers`
            + ` (${m1.activeShadowMeshes} on the ACTIVE slot), sprite batching ${m1.batched}`);
        log(`  layers ${JSON.stringify(m1.layers.map((row) => ({
            slot: row.slot, declared: row.declaredShadow, mesh: row.shadowMesh,
            visible: row.visible, shadowVisible: row.shadowVisible })))}`);
        table('  darkened pixels, per pass', [{
            all: m1.counts.all, bodyShare: m1.counts.bodyShare, animOnly: m1.counts.animOnly,
            expectedAnim: Number(expectedAnim.toFixed(0)), expectedBody: Number(expectedBody.toFixed(1)),
            ofRect: m1.readPixels,
        }]);
        expect(m1.counts.all > 0,
            'AC-5: the ground pixels darkened by the Amplifier\'s shadow layers are non-zero',
            { darkened: m1.counts.all, ofRect: m1.readPixels });
        expect(m1.counts.all >= AC5_MIN_FRACTION * expectedAnim,
            `AC-5: and they are the magnitude retail's shadow half predicts`
            + ` (at least ${(AC5_MIN_FRACTION * 100).toFixed(0)}% of ~${expectedAnim.toFixed(0)} px)`,
            { darkened: m1.counts.all, expected: Number(expectedAnim.toFixed(0)),
                floor: Number((AC5_MIN_FRACTION * expectedAnim).toFixed(0)), pxPerShpPx });
        await page.waitForTimeout(HOLD_MS);

        // ------------------------------------------------------------- AC-6
        section('AC-6: the darkening belongs to the ActiveAnim layer');
        await caption(page, 'yr-building-shadow-sprite | AC-6\nhide only the ActiveAnim shadow mesh: the body frame leaves 7 SHP px');
        await page.waitForTimeout(SETTLE_MS);
        const m2 = await measure(page, args);
        table('  with only the ACTIVE slot\'s shadow mesh hidden', [{
            all: m2.counts.all, bodyShare: m2.counts.bodyShare, animOnly: m2.counts.animOnly,
            bodyFraction: Number((m2.counts.bodyShare / Math.max(1, m2.counts.all)).toFixed(4)),
            shpFraction: Number((bodyShadowPixels / animShadowPixels).toFixed(4)),
            expectedBody: Number(expectedBody.toFixed(1)),
        }]);
        expect(m2.activeShadowMeshes > 0,
            'AC-6: the ACTIVE slot really carries a shadow mesh to hide',
            { activeShadowMeshes: m2.activeShadowMeshes });
        expect(m2.counts.bodyShare <= AC6_MAX_FRACTION * m2.counts.all,
            `AC-6: with the ActiveAnim's shadow mesh hidden the darkening drops to the body's share`
            + ` (at most ${(AC6_MAX_FRACTION * 100).toFixed(0)}% of the whole; the two SHP masks are`
            + ` ${bodyShadowPixels} against ${animShadowPixels.toFixed(0)} pixels)`,
            { bodyShare: m2.counts.bodyShare, all: m2.counts.all,
                limit: Number((AC6_MAX_FRACTION * m2.counts.all).toFixed(0)),
                expectedBody: Number(expectedBody.toFixed(1)) });
        expect(m2.counts.animOnly >= (1 - AC6_MAX_FRACTION) * m2.counts.all,
            'AC-6: and the ActiveAnim\'s shadow mesh alone accounts for the rest of it',
            { animOnly: m2.counts.animOnly, all: m2.counts.all });
        await page.waitForTimeout(HOLD_MS);

        // ------------------------------------------------------------- AC-7
        section('AC-7: one shadow mesh per shadow-declaring layer');
        await caption(page, 'yr-building-shadow-sprite | AC-7\none shadow mesh per shadow-declaring layer of the building');
        await page.waitForTimeout(SETTLE_MS);
        const m3 = await measure(page, args);
        table('  the building\'s sprite layers', m3.layers,
            ['slot', 'declaredShadow', 'shadowMesh', 'visible', 'shadowVisible', 'frame',
                'zAdjust', 'ySort', 'depthRank', 'depth', 'expectedAlong', 'shadowAlong',
                'world', 'shadowWorld']);
        const declaring = m3.layers.filter((row) => row.declaredShadow);
        const withMesh = m3.layers.filter((row) => row.shadowMesh);
        log(`  ${m3.layers.length} layers, ${declaring.length} declare a shadow,`
            + ` ${withMesh.length} carry a shadow mesh, ${m3.shadowMeshesInTree} of those are in the`
            + ` building's Object3D tree; ${m3.strays.length} half-opacity meshes belong to no layer`);
        expect(declaring.length > 0, 'AC-7: at least one layer declares a shadow', { declaring: declaring.length });
        expect(withMesh.length === declaring.length
            && m3.layers.every((row) => row.declaredShadow === row.shadowMesh),
            'AC-7: exactly one shadow mesh per shadow-declaring layer, and none for a layer that declares none',
            { declaring: declaring.map((row) => row.slot), withMesh: withMesh.map((row) => row.slot) });
        expect(m3.shadowMeshesInTree === m3.shadowMeshCount,
            'AC-7: every one of those shadow meshes really hangs under the building\'s Object3D',
            { inTree: m3.shadowMeshesInTree, counted: m3.shadowMeshCount });
        // The stray detector is only worth anything if it can fire, and with
        // sprite batching on it reads `BatchedMesh.opacity` rather than the
        // shared material's (see `shadowOpacityOf`). This is the proof that it
        // does fire on a real shadow mesh: it recognises every enumerated one.
        expect(m3.knownAtShadowOpacity === m3.shadowMeshCount,
            'AC-7: the 0.5-opacity detector recognises every enumerated shadow mesh'
            + ' (so the stray check below is not vacuous)',
            { recognised: m3.knownAtShadowOpacity, of: m3.shadowMeshCount });
        expect(m3.strays.length === 0,
            'AC-7: and the tree holds no shadow-opacity mesh belonging to no layer',
            { strays: m3.strays });

        // ------------------------------------------- AC-6: the depth site ran
        // The pixel counts above cannot see this, and that is the point: the
        // world camera is orthographic, so `applyArtDepth`'s translate along the
        // camera axis changes draw order and nothing else on screen. Reverting
        // the fix leaves every count in this file identical. What DOES change is
        // where the shadow mesh sits relative to its own layer container -- one
        // art depth towards the camera under the bug, back on the building's
        // common shadow plane under the fix.
        section('AC-6: the art-depth site ran, and left the shadow on the common plane');
        await caption(page, 'yr-building-shadow-sprite | AC-6\nActiveAnimZAdjust ranks the layer: the colour sprite moves, the shadow does not');
        const activeLayer = m3.layers.find((row) => row.active);
        const bodyLayer = m3.layers.find((row) => row.slot === 'body');
        log(`  camera: cos(rotation.y) ${m3.cosCameraY}, towards-camera axis ${JSON.stringify(m3.towardsCamera)}`
            + `${m3.uncompensated ? ' -- SHADOW COMPENSATION UNDONE by E2E_ARTDEPTH_NO_SHADOW_COMPENSATION' : ''}`);
        expect(!!activeLayer && !!bodyLayer, 'AC-6: the ACTIVE slot and the body layer are both in the inventory',
            { active: activeLayer?.slot, body: bodyLayer?.slot });
        // Without a non-zero rank the depth site never runs, and a scenario that
        // did not check this would be asserting about code that never executed.
        expect(activeLayer.zAdjust === RETAIL.activeAnim.zAdjust
            && (activeLayer.ySort ?? 0) === RETAIL.activeAnim.ySort,
            `AC-6: the ACTIVE slot carries retail's art keys (ActiveAnimZAdjust=${RETAIL.activeAnim.zAdjust},`
            + ' ActiveAnimYSort commented out)',
            { zAdjust: activeLayer.zAdjust, ySort: activeLayer.ySort, wanted: RETAIL.activeAnim });
        const sortKey = animSortKey({ ySort: activeLayer.ySort ?? 0, zAdjust: activeLayer.zAdjust });
        expect(activeLayer.depthRank !== 0 && activeLayer.depth !== 0,
            `AC-6: those keys rank the slot off the body plane in the LIVE game`
            + ` (animSortKey ${sortKey}, depthRank ${activeLayer.depthRank},`
            + ` depth ${activeLayer.depth} = depthRank x ANIM_DEPTH_STEP ${ANIM_DEPTH_STEP})`,
            { sortKey, depthRank: activeLayer.depthRank, depth: activeLayer.depth });
        // The baseline: the body layer carries no art depth, so whatever offset
        // its shadow mesh has from its container is the construction's own
        // (the MAGIC_OFFSET / 5 lift), not a depth.
        expect(bodyLayer.shadowAlong !== null && bodyLayer.depth === 0
            && Math.abs(bodyLayer.shadowAlong) <= INTRINSIC_SHADOW_OFFSET_MAX,
            'AC-6: the body layer carries no art depth, so its shadow mesh sits on its container'
            + ` bar ShadowRenderable's own lift (at most ${INTRINSIC_SHADOW_OFFSET_MAX} world units)`,
            { measured: bodyLayer.shadowAlong, depth: bodyLayer.depth });
        // The discriminating measurement, and the only clause in this file that
        // a reverted `applyArtDepth` fails. Under the fix the ranked layer's
        // shadow mesh sits `-depth * cos(camera.rotation.y)` FURTHER from its
        // container than the unranked body layer's does, cancelling the
        // container's move and leaving the baked shadow on the building's common
        // plane; under the pre-fix single translate the two are identical and
        // this difference is 0.
        const compensation = Number((activeLayer.shadowAlong - bodyLayer.shadowAlong).toFixed(4));
        log(`  ACTIVE shadow offset ${activeLayer.shadowAlong} - body's intrinsic ${bodyLayer.shadowAlong}`
            + ` = ${compensation} against the art depth's ${activeLayer.expectedAlong}`);
        expect(activeLayer.shadowAlong !== null
            && Math.abs(compensation - activeLayer.expectedAlong) <= DEPTH_EPSILON,
            'AC-6: the ACTIVE slot\'s shadow mesh is offset from its own container by exactly minus the'
            + ' art depth (over the unranked body layer\'s intrinsic lift), so the baked shadow stays on'
            + ' the building\'s common shadow plane while the colour sprite is ranked off it',
            { compensation, expected: activeLayer.expectedAlong,
                activeAlong: activeLayer.shadowAlong, bodyAlong: bodyLayer.shadowAlong,
                depth: activeLayer.depth, cosCameraY: m3.cosCameraY, epsilon: DEPTH_EPSILON,
                world: activeLayer.world, shadowWorld: activeLayer.shadowWorld });
        expect(Math.abs(compensation) > 0.5,
            'AC-6: and that offset is a real displacement, not float noise',
            { compensation });
        await page.waitForTimeout(HOLD_MS);

        // --------------------------------------------- the numbers are stable
        section('the measurements over the run');
        const shots = [m1, m2, m3];
        table('  every measurement', shots.map((shot, index) => ({
            i: index, tick: shot.tick, seconds: Number((shot.tick / 60).toFixed(2)),
            all: shot.counts.all, bodyShare: shot.counts.bodyShare, animOnly: shot.counts.animOnly,
            shadowMeshes: shot.shadowMeshCount, activeShadowMeshes: shot.activeShadowMeshes,
            tilePx: shot.tilePx, zoom: shot.zoom,
        })));
        const alls = shots.map((shot) => shot.counts.all);
        const spread = (Math.max(...alls) - Math.min(...alls)) / Math.max(...alls);
        expect(spread <= AC5_SPREAD,
            `AC-5: the darkened count is stable across the run (the ActiveAnim loops frames 0-13,`
            + ` so its shadow mask varies a little; spread at most ${(AC5_SPREAD * 100).toFixed(0)}%)`,
            { counts: alls, spread: Number(spread.toFixed(3)) });
        expect(shots.every((shot) => shot.shadowMeshCount === m3.shadowMeshCount),
            'AC-7: the shadow-mesh inventory did not change over the run',
            { counts: shots.map((shot) => shot.shadowMeshCount) });

        await caption(page, `yr-building-shadow-sprite\ndone: ${m1.counts.all} px darkened, ${m2.counts.bodyShare} of them from the body frame`);
        await page.waitForTimeout(HOLD_MS);
        await phase('done');
    } finally {
        table('  phases (speed 6 = 60 ticks/s)', phases, ['phase', 'tick', 'seconds']);
        if (staged && !staged.error) {
            await page.evaluate(() => {
                const cast = window.__e2eCast;
                if (!cast) return;
                for (const unit of [cast.amp, ...(cast.plants ?? [])]) {
                    if (!unit) continue;
                    if (unit.isSpawned) cast.game.unspawnObject(unit);
                    unit.dispose();
                }
            }).catch((error) => log(`  (could not despawn the cast: ${error})`));
        }
    }
}
