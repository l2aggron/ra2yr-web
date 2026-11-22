// A voxel vehicle darkens the ground under it on BOTH voxel paths: the WebGL2
// instanced one (VxlBatchedBuilder) and the per-object one (VxlNonBatchedBuilder)
// (task yr-vehicle-shadows-desktop, re-check 2026-11-22; SPEC-SHDW-23..26).
//
// The Three.js shadow map is the only consumer of voxel castShadow and
// `map_surface_shadow` the only receiver (SPEC-SHDW-1). Instancing landed after
// the original fix, so every act runs once per path.
//
// Staging goes through the game's own rules (owner, e2e-staging-through-game-rules):
// the site is flat ground with nothing on it, every vehicle tile passes
// `terrain.getPassableSpeed` for that vehicle, every building passes its owner's
// `ConstructionWorker.canPlaceAt` and is placed by `placeAt`. Adjacency is the one
// check waived (`ignoreAdjacent`): the site is far from the base on purpose, so
// that no other caster's shadow reaches a measured crop (at least 8 tiles).
//
// Act 1 (AC-4, AC-5, AC-6): the builders are the path's class, every voxel section
//   of the cast casts, each vehicle darkens at least its type's floor, nothing
//   brightens, and the two paths agree within 1%.
// Act 2 (AC-7, AC-8): the shadow quality option through the real setting path
//   (`worldScene.shadowQuality`, the BoxedVar the options screen writes).
// Act 3 (AC-9): SPEC-SHDW-5. Buildings with a VOXEL turret cast no map shadow at
//   any facing: no casting turret mesh, zero ground pixels darkened.
// Act 4 (AC-10): a tank driven out and back by real Move orders, a turn included,
//   keeps its shadow under it.
//
// Every darkening number is an off/on render pair inside one task, so no sim tick
// or animation frame falls between the two images.
//
// E2E_SHADOW_ACTS=1,2,3,4 picks the acts (default all).
// RED knob: E2E_VXL_NO_CAST=1 calls setShadow(false) on the cast's voxel builders
// before AC-5 counts them.
//
// Run: E2E_PORT=<port> E2E_VIDEO=1 bun run e2e vehicle-shadow-paths
import {
    ObjectType, OrderType, spawnCast, castSelect, markAction, revealCast, revealMap, frameCast,
    caption, orderUnitsAtTile,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description =
    'Voxel vehicles cast a ground shadow on both voxel paths, per quality, moving; voxel turrets cast none (AC-4..10)';
export const map = 'grinder.map';
export const consoleFilter = /error|uncaught/i;

/** Per-channel change that counts a pixel as darkened or brightened. */
const DARK_THRESHOLD = 8;
const REGION_TILES = 2.2;
const BUILDING_REGION_TILES = 3;
const LEPTONS_PER_TILE = 256;
/** The tile size, in device pixels, at which SHADOW_FLOOR was measured. */
const FLOOR_TILE_PX = 67.1;
/**
 * About 80-85% of each type's measured darkened pixels (2026-11-22, three sites:
 * HTNK 874-942, MTNK 991-998, AMCV 2070-2085). The known MCV defect (SPEC-SHDW-10:
 * 2070 to about 930 px) falls under its floor. A count scales with area, so with
 * tilePx squared.
 */
const SHADOW_FLOOR = { HTNK: 750, MTNK: 800, AMCV: 1650 };
const floorFor = (type, tilePx) => Math.round(SHADOW_FLOOR[type] * (tilePx / FLOOR_TILE_PX) ** 2);
/** Largest difference between the two voxel paths, as a share of the larger count. */
const PATH_TOLERANCE = 0.01;
/** Low's footprint against High's: the coarser map grows it (measured +10%). */
const LOW_FOOTPRINT = { min: 1.05, max: 1.25 };
/** Most the shadow's centroid may sit from the driving tank, in tiles (measured up to 0.85). */
const MOVING_OFFSET_MAX_TILES = 1;
/**
 * A Rhino's footprint follows its facing: 566-1452 px over 24 hull x 8 turret facings
 * parked, 492 px the lowest seen in a turn. So the driving floor sits under all of them.
 */
const MOVING_FLOOR_PX = 350;
const MOVING_MIN_CELLS = 5;
const MOVING_MIN_SAMPLES = 6;

/** The patch of flat, empty ground the whole staging fits in, relative to its origin. */
const SITE = { x0: 0, y0: 0, width: 7, height: 7 };
/**
 * No vehicle or aircraft outside the cast stands closer to the patch than this.
 * Only voxels reach the shadow map (SPEC-SHDW-1), so a building or infantry is no
 * caster; it is kept off the patch itself by the empty-ground test.
 */
const MIN_OTHER_CASTER_TILES = 8;
/**
 * No building stands closer to the patch than this. A building draws over the
 * ground shadow inside a crop, and an animated one (measured beside CAAIRP: AMCV
 * 1821 vs 1936 px between two acts) changes the count from frame to frame.
 */
const MIN_BUILDING_TILES = 6;
const SITE_SEARCH_RINGS = 70;
const VEHICLES = {
    a: ['HTNK', ObjectType.Vehicle, 0, 1],
    b: ['MTNK', ObjectType.Vehicle, 0, 6],
    c: ['AMCV', ObjectType.Vehicle, 5, 1],
};
const VEHICLE_KEYS = Object.keys(VEHICLES);
const DRIVER = { mover: ['HTNK', ObjectType.Vehicle, 0, 3] };
const DRIVE_TARGET = { dx: 6, dy: 3 };
const DRIVE_TIMEOUT_MS = 20000;
const DRIVE_SAMPLE_MS = 150;
/** One building of each kind the act samples, YAGGUN's rules value being `True`. */
const BUILDINGS = {
    cannon: ['GTGCAN', 0, 0],
    patriot: ['NASAM', 5, 0],
    flak: ['NAFLAK', 0, 5],
    gatling: ['YAGGUN', 5, 5],
};
const BUILDING_READY_TIMEOUT_MS = 30000;
/** Turret facings in degrees (`TurretTrait.facing`). */
const TURRET_FACINGS = [0, 90, 180, 270];
const QUALITY_LEVELS = [
    { name: 'Off', value: 0 }, { name: 'Low', value: 1 },
    { name: 'Medium', value: 2 }, { name: 'High', value: 3 },
];
const CAPTION_HOLD_MS = 2500;
const PATHS = [
    { label: 'instanced', on: true, builder: 'VxlBatchedBuilder' },
    { label: 'per-object', on: false, builder: 'VxlNonBatchedBuilder' },
];

const setInstancing = (page, on) => page.evaluate((flag) => {
    const factory = window.__ra2debug.worldView.renderableManager.renderableFactory;
    factory.vxlBuilderFactory.useBatching = flag;
    factory.useMeshInstancing = flag;
}, on);

/** Take the cast out of the world without wrecks or craters, so the next act finds clean ground. */
const clearScene = async (page) => {
    await page.evaluate(() => {
        const cast = window.__e2eCast;
        for (const [name, member] of Object.entries(cast)) {
            if (name === 'game') continue;
            for (const unit of Array.isArray(member) ? member : [member]) {
                if (unit.isSpawned) cast.game.unspawnObject(unit);
                unit.dispose();
            }
        }
        window.__e2eCast = { game: cast.game };
    });
    await page.waitForTimeout(300);
};

/**
 * The nearest patch of `SITE` around the anchor: every tile inside the map bounds,
 * level with the patch origin, no ramp, no bridge, no ground object but a smudge,
 * passable for each staged vehicle's own speed type, on buildable land, no
 * vehicle or aircraft within `minOther` tiles and no building within `minBuilding`.
 */
const findSite = (page, vehicles) => page.evaluate(({ site, minOther, minBuilding, rings, names, vehicleType }) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const anchor = debug.localPlayer.getOwnedObjects().find((o) => o.isUnit?.() && o.isSpawned);
    if (!anchor) throw new Error('findSite: no owned unit to search around');
    const speedTypes = [...new Set(names.map((name) => game.rules.getObject(name, vehicleType).speedType))];
    const others = game.getWorld().getAllObjects()
        .filter((o) => (o.isVehicle?.() || o.isAircraft?.()) && o.isSpawned && o.tile)
        .map((o) => ({ rx: o.tile.rx, ry: o.tile.ry }));
    const buildings = game.getWorld().getAllObjects()
        .filter((o) => o.isBuilding?.() && o.isSpawned && o.tile)
        .map((o) => ({ rx: o.tile.rx, ry: o.tile.ry }));
    const tileOk = (rx, ry, z) => {
        const tile = map.tiles.getByMapCoords(rx, ry);
        if (!tile || !map.isWithinBounds(tile)) return false;
        if (tile.z !== z || tile.rampType !== 0 || tile.onBridgeLandType !== undefined) return false;
        if (!game.rules.getLandRules(tile.landType).buildable) return false;
        if (map.getGroundObjectsOnTile(tile).some((o) => !o.isSmudge())) return false;
        return speedTypes.every((speed) => map.terrain.getPassableSpeed(tile, speed, false, false) > 0);
    };
    const patchOk = (ox, oy) => {
        const x0 = ox + site.x0;
        const y0 = oy + site.y0;
        const x1 = x0 + site.width - 1;
        const y1 = y0 + site.height - 1;
        for (const other of others) {
            const gap = Math.max(x0 - other.rx, other.rx - x1, y0 - other.ry, other.ry - y1);
            if (gap < minOther) return false;
        }
        for (const building of buildings) {
            const gap = Math.max(x0 - building.rx, building.rx - x1, y0 - building.ry, building.ry - y1);
            if (gap < minBuilding) return false;
        }
        const origin = map.tiles.getByMapCoords(ox, oy);
        if (!origin) return false;
        for (let x = x0; x <= x1; x++) {
            for (let y = y0; y <= y1; y++) if (!tileOk(x, y, origin.z)) return false;
        }
        return true;
    };
    for (let ring = 0; ring <= rings; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                const rx = anchor.tile.rx + dx;
                const ry = anchor.tile.ry + dy;
                if (patchOk(rx, ry)) {
                    const gap = Math.min(...others.map((other) => Math.max(
                        rx + site.x0 - other.rx, other.rx - (rx + site.x0 + site.width - 1),
                        ry + site.y0 - other.ry, other.ry - (ry + site.y0 + site.height - 1),
                    )));
                    return { found: true, rx, ry, anchor: [anchor.tile.rx, anchor.tile.ry], nearestOtherTiles: gap };
                }
            }
        }
    }
    return { found: false, anchor: [anchor.tile.rx, anchor.tile.ry], others: others.length };
}, {
    site: SITE, minOther: MIN_OTHER_CASTER_TILES, minBuilding: MIN_BUILDING_TILES, rings: SITE_SEARCH_RINGS,
    names: vehicles, vehicleType: ObjectType.Vehicle,
});

/** Shared in-page setup: the viewport rect, a projector, and an off/on render pair. */
const PAGE_RENDER_KIT = `
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const manager = debug.worldView.renderableManager;
    const gl = three.getContext();
    const V3 = camera.position.constructor;
    const { threshold, lpt } = arg;
    let light = null;
    scene.traverse((o) => { if (o.isDirectionalLight) light = o; });
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const vp = worldScene.viewport;
    const top = Math.round(vp.y * ratio);
    const rect = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, three.domElement.height - top)),
    };
    rect.y = three.domElement.height - top - rect.height;
    const project = (x, y, z) => {
        const v = new V3(x, y, z).project(camera);
        return { x: (v.x + 1) / 2 * rect.width, y: (v.y + 1) / 2 * rect.height };
    };
    const o0 = project(0, 0, 0);
    const o1 = project(lpt, 0, 0);
    const tilePx = Math.hypot(o1.x - o0.x, o1.y - o0.y);
    const cropAround = (p, tiles) => {
        const c = project(p.x, p.y, p.z);
        const r = tiles * tilePx;
        const x0 = Math.max(0, Math.floor(c.x - r));
        const y0 = Math.max(0, Math.floor(c.y - r));
        return {
            x0, y0,
            w: Math.max(1, Math.min(rect.width, Math.ceil(c.x + r)) - x0),
            h: Math.max(1, Math.min(rect.height, Math.ceil(c.y + r)) - y0),
        };
    };
    const read = (crop) => {
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        three.setScissorTest(false);
        const px = new Uint8Array(crop.w * crop.h * 4);
        gl.readPixels(rect.x + crop.x0, rect.y + crop.y0, crop.w, crop.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
    };
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
    // Both images come from this one task: no sim tick and no animation frame
    // falls between them. The light is left as 'casting' says.
    const diffPair = (crop, casting) => {
        light.castShadow = false;
        const off = read(crop);
        light.castShadow = casting;
        const on = read(crop);
        let darker = 0;
        let lighter = 0;
        let sumX = 0;
        let sumY = 0;
        for (let i = 0; i < on.length; i += 4) {
            let drop = 0;
            let rise = 0;
            for (let k = 0; k < 3; k++) {
                drop = Math.max(drop, off[i + k] - on[i + k]);
                rise = Math.max(rise, on[i + k] - off[i + k]);
            }
            if (rise >= threshold) lighter++;
            if (drop >= threshold) {
                darker++;
                const pixel = i / 4;
                sumX += crop.x0 + (pixel % crop.w);
                sumY += crop.y0 + Math.floor(pixel / crop.w);
            }
        }
        return { darker, lighter, cx: darker ? sumX / darker : null, cy: darker ? sumY / darker : null };
    };
    const buildersOf = (unit) => {
        const builders = manager.getRenderableByGameObject(unit)?.vxlBuilders;
        return builders instanceof Map ? [...builders.values()]
            : Array.isArray(builders) ? builders : Object.values(builders ?? {});
    };
`;
const inPage = (body) => `(async (arg) => {${PAGE_RENDER_KIT}${body}})`;
/** Run an `inPage` source in the page with one argument (a string evaluate would not call it). */
const runInPage = (page, body, arg) =>
    page.evaluate(({ src, a }) => (0, eval)(src)(a), {
        src: inPage(body),
        a: { threshold: DARK_THRESHOLD, lpt: LEPTONS_PER_TILE, ...arg },
    });

/**
 * The cast's voxel builders and section meshes. With `strip`, setShadow(false)
 * runs BEFORE the count, so the RED knob is seen by the assertion it feeds.
 */
const voxelCensus = (page, keys, strip) => runInPage(page, `
    const classes = {};
    let sections = 0;
    let casting = 0;
    for (const key of arg.keys) {
        for (const builder of buildersOf(window.__e2eCast[key])) {
            classes[builder.constructor.name] = (classes[builder.constructor.name] ?? 0) + 1;
            if (arg.strip) builder.setShadow(false);
            for (const mesh of builder.sections?.values() ?? []) {
                sections++;
                if (mesh.castShadow) casting++;
            }
        }
    }
    return { classes, sections, casting };
`, { keys, strip });

/** Darkened ground pixels around each cast vehicle: light casting vs not. */
const groundShadow = (page, keys) => runInPage(page, `
    const wasCasting = light.castShadow;
    const out = {};
    try {
        for (const key of arg.keys) {
            const unit = window.__e2eCast[key];
            const crop = cropAround(unit.position.worldPosition, arg.tiles);
            const { darker, lighter } = diffPair(crop, true);
            out[key] = { type: unit.name, darker, lighter, crop: [crop.w, crop.h], tilePx: Number(tilePx.toFixed(1)) };
        }
    } finally {
        light.castShadow = wasCasting;
    }
    return out;
`, { keys, tiles: REGION_TILES });

/**
 * One vehicle's ground shadow at each shadow quality, set through the real option
 * (`worldScene.shadowQuality`, whose onChange runs `updateShadowQuality`). Each
 * level is its own off/on pair; 'on' keeps whatever castShadow the setting left.
 */
const qualitySweep = (page, key, levels) => runInPage(page, `
    const unit = window.__e2eCast[arg.key];
    const crop = cropAround(unit.position.worldPosition, arg.tiles);
    const original = worldScene.shadowQuality.value;
    const out = [];
    try {
        for (const level of arg.levels) {
            worldScene.shadowQuality.value = level.value;
            await frame();
            const castShadow = light.castShadow;
            const { darker, lighter } = diffPair(crop, castShadow);
            out.push({
                level: level.name, castShadow,
                mapSize: castShadow ? light.shadow.mapSize.width : 0,
                darkened: darker, lighter,
            });
        }
    } finally {
        worldScene.shadowQuality.value = original;
    }
    return {
        rows: out,
        tilePx: Number(tilePx.toFixed(1)),
        coarsePointer: !!window.matchMedia?.('(pointer: coarse)').matches,
        maxTextureSize: three.capabilities.maxTextureSize,
    };
`, { key, levels, tiles: REGION_TILES });

/**
 * Place the buildings as a player does: the owner's `canPlaceAt` decides, its
 * `placeAt` builds. A rejected building is reported, not forced onto the tile.
 */
const placeBuildings = (page, origin, specs) => page.evaluate(({ at, list }) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const worker = game.getConstructionWorker(debug.localPlayer);
    const cast = window.__e2eCast ?? { game };
    const report = {};
    for (const [key, [name, dx, dy]] of Object.entries(list)) {
        const tile = game.map.tiles.getByMapCoords(at.rx + dx, at.ry + dy);
        const placeable = !!tile && worker.canPlaceAt(name, tile, { normalizedTile: true, ignoreAdjacent: true });
        report[key] = { name, rx: at.rx + dx, ry: at.ry + dy, placeable };
        if (placeable) [cast[key]] = worker.placeAt(name, tile, true);
    }
    window.__e2eCast = cast;
    return report;
}, { at: origin, list: specs });

/** Per building: turret castShadow meshes, and ground pixels darkened at each facing. */
const turretShadow = (page, keys, facings) => runInPage(page, `
    const wasCasting = light.castShadow;
    const out = {};
    try {
        for (const key of arg.keys) {
            const building = window.__e2eCast[key];
            const renderable = manager.getRenderableByGameObject(building);
            let turretCasters = 0;
            let turretMeshes = 0;
            renderable.turretRot?.traverse((o) => {
                if (o.isMesh || o.isInstancedMesh) { turretMeshes++; if (o.castShadow) turretCasters++; }
            });
            const crop = cropAround(building.position.worldPosition, arg.tiles);
            const sweep = [];
            for (const deg of arg.facings) {
                building.turretTrait.facing = deg;
                building.turretTrait.desiredFacing = deg;
                await frame();
                await frame();
                const { darker } = diffPair(crop, true);
                sweep.push({ deg, rotY: Number((renderable.turretRot?.rotation.y ?? NaN).toFixed(3)), darker });
            }
            out[key] = { name: building.name, turretMeshes, turretCasters, sweep };
        }
    } finally {
        light.castShadow = wasCasting;
    }
    return out;
`, { keys, facings, tiles: BUILDING_REGION_TILES });

/** One off/on pair around the moving tank: the shadow's centroid relative to the tank, in tiles. */
const driveSample = (page, key) => runInPage(page, `
    const unit = window.__e2eCast[arg.key];
    const wasCasting = light.castShadow;
    const position = unit.position.worldPosition;
    const at = project(position.x, position.y, position.z);
    const crop = cropAround(position, arg.tiles);
    let pair;
    try {
        pair = diffPair(crop, true);
    } finally {
        light.castShadow = wasCasting;
    }
    return {
        tick: debug.game.currentTick,
        rx: unit.tile.rx, ry: unit.tile.ry,
        darker: pair.darker,
        tilePx: Number(tilePx.toFixed(1)),
        offX: pair.cx === null ? null : Number(((pair.cx - at.x) / tilePx).toFixed(3)),
        offY: pair.cy === null ? null : Number(((pair.cy - at.y) / tilePx).toFixed(3)),
    };
`, { key, tiles: REGION_TILES });

export async function run({ page, expect, table, section, log, config }) {
    const strip = /^(1|true|yes|on)$/i.test(process.env.E2E_VXL_NO_CAST ?? '');
    const acts = new Set((process.env.E2E_SHADOW_ACTS ?? '1,2,3,4').split(','));
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    await revealMap(page);
    const site = await findSite(page, [...new Set([...Object.values(VEHICLES), ...Object.values(DRIVER)].map(([name]) => name))]);
    expect(site.found && site.nearestOtherTiles >= MIN_OTHER_CASTER_TILES,
        `the site is flat, empty, passable and at least ${MIN_OTHER_CASTER_TILES} tiles from any other voxel caster (${site.nearestOtherTiles})`, site);
    log(`  site ${JSON.stringify(site)}`);
    const origin = { rx: site.rx, ry: site.ry };

    // One mark for the whole clip: a later mark would cut the earlier acts out of it.
    let marked = false;
    const announce = async (line) => {
        if (marked) {
            await caption(page, line);
            await page.waitForTimeout(CAPTION_HOLD_MS / 2);
        } else {
            marked = true;
            await markAction(page, { caption: line });
        }
    };
    const showCast = async (label, keys, line) => {
        const revealed = await revealCast(page);
        const framed = await frameCast(page);
        expect(revealed.clear && framed.visible && framed.shrouded.length === 0,
            `${label}: the cast is on screen and out of the shroud`, { revealed, framed });
        await castSelect(page, keys);
        await announce(line);
    };
    const stageVehicles = async (spec, label, line, { freeze = true } = {}) => {
        const report = await spawnCast(page, spec, { anchor: origin, freeze: freeze ? Object.keys(spec) : [] });
        log(`  cast ${JSON.stringify(report)}`);
        await showCast(label, Object.keys(spec), line);
        await page.waitForTimeout(500);
    };

    const perPath = {};
    try {
        if (acts.has('1')) {
            for (const path of PATHS) {
                section(`Act 1, ${path.label}: AC-4, AC-5, AC-6`);
                await setInstancing(page, path.on);
                await stageVehicles(VEHICLES, path.label,
                    `vehicle-shadow-paths: act 1, ${path.label} voxel path\nAC-4..6: three vehicles, ground shadow by readback`);
                const census = await voxelCensus(page, VEHICLE_KEYS, strip);
                if (strip) log('  E2E_VXL_NO_CAST: setShadow(false) on the cast before the count');
                expect(Object.keys(census.classes).length > 0
                    && Object.keys(census.classes).every((cls) => cls === path.builder),
                `AC-4 ${path.label}: every voxel builder is ${path.builder}`, census.classes);
                expect(census.sections > 0 && census.casting === census.sections,
                    `AC-5 ${path.label}: all ${census.sections} voxel section meshes of the cast cast a shadow (${census.casting})`, census);
                await page.waitForTimeout(500);
                const shadow = await groundShadow(page, VEHICLE_KEYS);
                table(`  ground pixels darkened by the shadow map, ${path.label}`,
                    Object.entries(shadow).map(([key, v]) => ({ key, floor: floorFor(v.type, v.tilePx), ...v })),
                    ['key', 'type', 'darker', 'floor', 'lighter', 'crop', 'tilePx']);
                for (const [key, v] of Object.entries(shadow)) {
                    expect(v.lighter === 0,
                        `AC-6 ${path.label}: ${v.type} (${key}) brightens no ground pixel (${v.lighter})`, v);
                    const floor = floorFor(v.type, v.tilePx);
                    expect(v.darker >= floor,
                        `AC-6 ${path.label}: ${v.type} (${key}) darkens at least its floor of ${floor} px (${v.darker})`, v);
                }
                perPath[path.label] = shadow;
                await caption(page, `vehicle-shadow-paths: act 1, ${path.label}\nAC-6 darkened px: `
                    + Object.values(shadow).map((v) => `${v.type} ${v.darker}`).join(', '));
                await page.waitForTimeout(CAPTION_HOLD_MS);
                await clearScene(page);
            }
            section('Act 1: AC-6, the two paths agree');
            const [first, second] = PATHS.map((path) => perPath[path.label]);
            const parity = VEHICLE_KEYS.map((key) => {
                const max = Math.max(first[key].darker, second[key].darker);
                return {
                    key, type: first[key].type, instanced: first[key].darker, perObject: second[key].darker,
                    share: Number((Math.abs(first[key].darker - second[key].darker) / max).toFixed(4)),
                };
            });
            table('  darkened ground pixels per path', parity, ['key', 'type', 'instanced', 'perObject', 'share']);
            for (const row of parity) {
                expect(row.share <= PATH_TOLERANCE,
                    `AC-6: ${row.type} on the two paths differs by at most ${PATH_TOLERANCE * 100}% (${row.instanced} vs ${row.perObject})`, row);
            }
        }
        if (acts.has('2')) {
            for (const path of PATHS) {
                section(`Act 2, ${path.label}: AC-7, AC-8, the shadow quality option`);
                await setInstancing(page, path.on);
                await stageVehicles(VEHICLES, `quality ${path.label}`,
                    `vehicle-shadow-paths: act 2, ${path.label}: shadow quality\nAC-7, AC-8: Rhino at Off / Low / Medium / High`);
                const sweep = await qualitySweep(page, 'a', QUALITY_LEVELS);
                table(`  Rhino ground shadow per shadow quality, ${path.label}`, sweep.rows,
                    ['level', 'castShadow', 'mapSize', 'darkened', 'lighter']);
                const by = Object.fromEntries(sweep.rows.map((row) => [row.level, row]));
                const floor = floorFor('HTNK', sweep.tilePx);
                expect(by.Off.darkened === 0 && by.Off.castShadow === false,
                    `AC-7 ${path.label}: quality Off turns the light off and darkens no ground pixel`, by.Off);
                for (const name of ['Low', 'Medium', 'High']) {
                    expect(by[name].castShadow && by[name].darkened >= floor && by[name].lighter === 0,
                        `AC-7 ${path.label}: quality ${name} darkens at least ${floor} px and brightens none (${by[name].darkened}, ${by[name].lighter})`, by[name]);
                }
                // SPEC-SHDW-24 scopes the map sizes to this device class; a run
                // outside it would make the three checks below say nothing.
                expect(!sweep.coarsePointer && sweep.maxTextureSize >= 4096,
                    `AC-8 ${path.label}: the run has a fine pointer and a driver limit of at least 4096 (${sweep.maxTextureSize})`, sweep);
                expect(by.Low.mapSize < by.High.mapSize,
                    `AC-8 ${path.label}: the Low shadow map (${by.Low.mapSize}) is smaller than the High one (${by.High.mapSize})`, by);
                const lowShare = by.Low.darkened / by.High.darkened;
                expect(lowShare >= LOW_FOOTPRINT.min && lowShare <= LOW_FOOTPRINT.max,
                    `AC-8 ${path.label}: Low's footprint is ${LOW_FOOTPRINT.min}..${LOW_FOOTPRINT.max} of High's (${by.Low.darkened} / ${by.High.darkened} = ${lowShare.toFixed(3)})`, by);
                expect(by.Medium.mapSize === by.High.mapSize && by.Medium.darkened === by.High.darkened,
                    `AC-8 ${path.label}: Medium and High render the same shadow (both at the 4096 budget, SPEC-SHDW-2)`, by);
                await caption(page, `vehicle-shadow-paths: act 2, ${path.label}\ndarkened px Off ${by.Off.darkened} / Low ${by.Low.darkened} / Medium ${by.Medium.darkened} / High ${by.High.darkened}`);
                await page.waitForTimeout(CAPTION_HOLD_MS);
                await clearScene(page);
            }
        }
        if (acts.has('3')) {
            for (const path of PATHS) {
                section(`Act 3, ${path.label}: AC-9, voxel turrets cast no map shadow`);
                await setInstancing(page, path.on);
                const built = await placeBuildings(page, origin, BUILDINGS);
                log(`  buildings ${JSON.stringify(built)}`);
                expect(Object.values(built).every((row) => row.placeable),
                    `AC-9 ${path.label}: ConstructionWorker.canPlaceAt accepts every building`, built);
                const keys = Object.keys(BUILDINGS);
                await page.waitForFunction((names) => names.every((key) => window.__e2eCast[key].buildStatus === 1),
                    keys, { timeout: BUILDING_READY_TIMEOUT_MS });
                await showCast(`turrets ${path.label}`, keys,
                    `vehicle-shadow-paths: act 3, ${path.label}: building turrets at four facings\nAC-9: a voxel turret casts no map shadow`);
                await page.waitForTimeout(500);
                const turrets = await turretShadow(page, keys, TURRET_FACINGS);
                const flat = Object.entries(turrets).flatMap(([key, v]) =>
                    v.sweep.map((row) => ({ key, name: v.name, turretMeshes: v.turretMeshes, turretCasters: v.turretCasters, ...row })));
                table(`  turret meshes and ground pixels darkened per facing, ${path.label}`, flat,
                    ['key', 'name', 'turretMeshes', 'turretCasters', 'deg', 'rotY', 'darker']);
                for (const v of Object.values(turrets)) {
                    expect(v.turretMeshes > 0, `AC-9 ${path.label}: ${v.name} has voxel turret meshes to test`, v);
                    expect(v.turretCasters === 0, `AC-9 ${path.label}: ${v.name}: no turret mesh casts into the shadow map`, v);
                    expect(new Set(v.sweep.map((row) => row.rotY)).size === TURRET_FACINGS.length,
                        `AC-9 ${path.label}: ${v.name}: the turret object really turned through ${TURRET_FACINGS.length} facings`, v);
                    const counts = v.sweep.map((row) => row.darker);
                    expect(counts.every((count) => count === 0),
                        `AC-9 ${path.label}: ${v.name} darkens no ground pixel at any facing (${counts.join(', ')})`, v);
                }
                await caption(page, `vehicle-shadow-paths: act 3, ${path.label}\nAC-9 held: Grand Cannon, Patriot, Flak Cannon, Gatling Cannon`);
                await page.waitForTimeout(CAPTION_HOLD_MS);
                await clearScene(page);
            }
        }
        if (acts.has('4')) {
            for (const path of PATHS) {
                section(`Act 4, ${path.label}: AC-10, the shadow moves with the tank`);
                await setInstancing(page, path.on);
                await stageVehicles(DRIVER, `drive ${path.label}`,
                    `vehicle-shadow-paths: act 4, ${path.label}: a tank drives\nAC-10: the shadow stays under it`, { freeze: false });
                const target = { rx: origin.rx + DRIVE_TARGET.dx, ry: origin.ry + DRIVE_TARGET.dy };
                const moverId = await page.evaluate(() => window.__e2eCast.mover.id);
                const start = await driveSample(page, 'mover');
                const samples = [];
                const driveTo = async (tile) => {
                    await orderUnitsAtTile(page, [moverId], OrderType.Move, tile);
                    const deadline = Date.now() + DRIVE_TIMEOUT_MS;
                    while (Date.now() < deadline) {
                        await page.waitForTimeout(DRIVE_SAMPLE_MS);
                        const row = await driveSample(page, 'mover');
                        samples.push(row);
                        if (row.rx === tile.rx && row.ry === tile.ry) return true;
                    }
                    return false;
                };
                const reachedTarget = await driveTo(target);
                const reachedHome = reachedTarget && await driveTo({ rx: start.rx, ry: start.ry });
                table(`  tank and shadow while driving, ${path.label}`, samples,
                    ['tick', 'rx', 'ry', 'darker', 'offX', 'offY']);
                const last = samples[samples.length - 1];
                const cells = new Set(samples.map((row) => `${row.rx},${row.ry}`));
                expect(reachedHome && samples.length >= MOVING_MIN_SAMPLES && cells.size >= MOVING_MIN_CELLS,
                    `AC-10 ${path.label}: the tank drove ${start.rx},${start.ry} to ${target.rx},${target.ry} and back over ${cells.size} cells in ${samples.length} samples, ticks ${samples[0]?.tick}..${last?.tick}`,
                    { start, last, reachedTarget, reachedHome, cells: cells.size });
                // The centroid first: a shadow left behind still has its full
                // pixel count until it leaves the crop, so only this names it.
                const farthest = Math.max(...samples.filter((row) => row.offX !== null)
                    .map((row) => Math.hypot(row.offX, row.offY)));
                expect(farthest <= MOVING_OFFSET_MAX_TILES,
                    `AC-10 ${path.label}: the shadow's centroid stays within ${MOVING_OFFSET_MAX_TILES} tile of the tank (farthest ${farthest.toFixed(2)})`, { farthest });
                const floor = Math.round(MOVING_FLOOR_PX * (start.tilePx / FLOOR_TILE_PX) ** 2);
                const weakest = Math.min(...samples.map((row) => row.darker));
                expect(weakest >= floor,
                    `AC-10 ${path.label}: every sample keeps a shadow of at least ${floor} px (weakest ${weakest})`, { weakest, floor });
                await caption(page, `vehicle-shadow-paths: act 4, ${path.label}\nAC-10: ${cells.size} cells, weakest ${weakest} px, offset within ${farthest.toFixed(2)} tile`);
                await page.waitForTimeout(CAPTION_HOLD_MS);
                await clearScene(page);
            }
        }
    } finally {
        await setInstancing(page, true);
    }
}
