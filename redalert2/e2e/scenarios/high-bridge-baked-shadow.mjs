// A high bridge draws the shadow half of its SHP onto the ground under the
// span, as retail does for every overlay, and the deck covers it
// (task yr-high-bridge-baked-shadow, yr-port 5.5ae bridge part).
//
// Retail: `0x6D6D10` walks the visible overlay cells twice -- every overlay's
// colour sprite through `0x47F6A0`, then every shadow through `0x47F510`
// (`gamemd.exe.c:101751-101844`; ReSource's names are wrong). The shadow is
// frame `OverlayData + numFrames / 2`, flags 0x4601 (ZRead 0x4000), zAdjust
// `-2 - 15 * Level`: the cell's ground level, without the bridge's +4. It is
// drawn at the colour sprite's screen point, shifted (-15, +7) px on a
// high-bridge cell with OverlayData 9..17. The deck, drawn at Level + 4,
// covers the part of the shadow under it.
//
// Grouped scene, one map (Meat Grinder, for its high bridges), speed 6:
//   AC-6  act 1: `numImages` of the images of overlays 24, 25, 237, 238, and
//         whether every shadow frame N/2 + v has pixels; fails if a frame in
//         use on the map is empty.
//   AC-7  act 2: the baked shadow of the span, toggled, darkens at least
//         200 px (scaled by (tilePx / 67.1)^2) outside the deck sprites.
//   AC-8  act 2: the same toggle changes 0 pixels inside the deck sprites.
//   AC-9  act 3: each piece's shadow mesh projects its SHP origin at the deck
//         sprite's origin plus the shift, within 1 game px.
//
// Evidence is a readback of the world scene rendered four times in one
// `page.evaluate`, the deck sprites and the bridge shadows of the span toggled:
//     A  deck on,  shadow on      B  deck on,  shadow off
//     C  deck off, shadow on      D  deck off, shadow off
// `mask` = B differs from D: the deck sprites' own pixels. AC-8 counts the
// mask pixels inside the silhouette (all eight neighbours in the mask) where
// A differs from B at all; silhouette pixels are reported apart, because the
// multisampled resolve blends a partly covered edge pixel with the ground
// behind it (measured 2026-11-25 before the split: 30 changed px out of
// 189174 mask px). AC-7 counts pixels outside the mask
// where A is darker than B. A fifth render (deck off, shadow on, depth test
// off) says how much of the shadow the depth test cuts: bank terrain in front
// of the riverbed hides it, which is what retail's ZRead does.
//
// Run:  E2E_GAME_SPEED=6 E2E_KEEP_GOING=1 python scripts/e2e/e2e-run.py high-bridge-shadow
//         --tree <worktree> -- bun e2e/run.mjs high-bridge-baked-shadow
// RED knob: E2E_GROUND_SHADOW_SLOT_OVERRIDE=legacy (set on `__ra2debug` at the
//       menu, before the meshes are built) makes the bridge shadow transparent
//       at the deck's order 1 with no depth test (`drawInCasterSlot`,
//       bridgeRenderOrder.ts; `Overlay.prepareHighBridgeShadow`). It then draws
//       after the opaque deck and darkens it: AC-8 fails.
import { toSkirmish } from '../lib/browser.mjs';
import { ObjectType, revealCast, frameCast, markAction, caption } from '../lib/game.mjs';
import { Coords } from '../../src/game/Coords.ts';

export const description =
    'A high bridge draws its baked SHP shadow on the ground under the span; the deck covers it and is not darkened';

export const boot = 'menu';
export const consoleFilter = /error|uncaught/i;

const MAP_FILE = 'grinder.map';
const MAP_KEY = '_r_lastMap';
const LEGACY_SLOT = 'legacy';
const HIGH_BRIDGE_IDS = [24, 25, 237, 238];
const SHADOW_NAME = 'high_bridge_shadow';
const DARK_THRESHOLD = 8;
/** AC-7's floor at 67.1 device px per tile (zoom 2, dpr 1), scaled by (tilePx / 67.1)^2. */
const MIN_SHADOW_PX = 200;
const REFERENCE_TILE_PX = 67.1;
// Twice the 30 edge px measured at 55.9 px per tile, rescaled to the reference tile.
const MAX_DECK_EDGE_PX = 72;
/** One tile along x projects to (30, 15) game px: the zoom-1 length of a tile. */
const GAME_TILE_PX = Math.hypot(30, 15);
const ANCHOR_TOLERANCE_PX = 1;
const PADDING = 0.7;
const LEPTONS_PER_TILE = Coords.LEPTONS_PER_TILE;

const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

/**
 * The longest high span on the map, from the engine's own bridge index
 * (head tiles -> specs -> tiles), and the four high-bridge images read through
 * a piece's own renderable (its `imageFinder`, `art` and `rules`).
 */
const stageSpan = (page, ids, overlayType) => page.evaluate(([wanted, overlay]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const heads = map.bridges.findMapHighBridgeHeadTiles();
    if (!heads.size) return { error: 'this map has no high-bridge head tiles' };
    const specs = map.bridges.findBridgeSpecsForHeadTiles(heads).filter((spec) => spec.isHigh);
    const spans = [];
    for (const spec of specs) {
        const tiles = [];
        const pieces = new Set();
        for (const tile of map.bridges.findAllBridgeTiles(spec)) {
            const bridge = map.tileOccupation.getBridgeOnTile(tile);
            if (!bridge?.isHighBridge?.()) continue;
            tiles.push(tile);
            pieces.add(bridge);
        }
        if (pieces.size) spans.push({ tiles, pieces: [...pieces], axis: spec.start.rx !== spec.end.rx ? 'rx' : 'ry' });
    }
    if (!spans.length) return { error: 'no high span carried a bridge piece' };
    spans.sort((a, b) => b.pieces.length - a.pieces.length);
    const span = spans[0];
    const manager = debug.renderableManager;
    const renderables = span.pieces.map((piece) => manager.getRenderableByGameObject(piece));
    const probe = renderables.find((r) => r?.imageFinder && r?.art && r?.rules);
    if (!probe) return { error: 'no renderable of the span carries an imageFinder' };

    // Every high-bridge overlay value in use on the map, per overlay id.
    const inUse = {};
    for (const tile of map.tiles.getAll()) {
        const bridge = map.tileOccupation.getBridgeOnTile(tile);
        if (!bridge?.isHighBridge?.()) continue;
        (inUse[bridge.overlayId] ??= new Set()).add(bridge.value);
    }
    const images = wanted.map((id) => {
        const name = probe.rules.getOverlayName(id);
        let shp = null;
        let error = null;
        try {
            shp = probe.imageFinder.findByObjectArt(probe.art.getObject(name, overlay));
        } catch (e) {
            error = String(e);
        }
        if (!shp) return { id, name, error: error ?? 'no image' };
        const half = Math.floor(shp.numImages / 2);
        const empty = [];
        for (let v = 0; v < half; v++) {
            if (!shp.getImage(half + v).imageData.length) empty.push(v);
        }
        const used = [...(inUse[id] ?? [])].sort((a, b) => a - b);
        return {
            id, name, file: shp.filename ?? null, numImages: shp.numImages, half,
            emptyShadowFrames: empty, valuesOnMap: used,
            emptyInUse: used.filter((v) => empty.includes(v) || v >= half),
        };
    });

    // The live draw state of each piece's shadow mesh.
    const meshes = renderables.map((r, i) => {
        const main = r?.mainRenderable;
        const shadow = main?.getShadowMesh?.();
        const deck = main?.getShapeMesh?.();
        return {
            piece: span.pieces[i].id, overlayId: span.pieces[i].overlayId, value: span.pieces[i].value,
            hasShadow: !!shadow, name: shadow?.name ?? null,
            renderOrder: shadow?.renderOrder ?? null,
            transparent: shadow?.material?.transparent ?? null,
            depthTest: shadow?.material?.depthTest ?? null,
            depthWrite: shadow?.material?.depthWrite ?? null,
            deckRenderOrder: deck?.renderOrder ?? null,
            deckTransparent: deck?.material?.transparent ?? null,
            sharesDeckMaterial: !!shadow && shadow.material === deck?.material,
        };
    });

    // Bank tiles one past each end of the span along its axis, so the framing
    // holds the whole drop shadow and the banks that cut it.
    const along = span.tiles.map((t) => t[span.axis]);
    const lo = Math.min(...along);
    const hi = Math.max(...along);
    const ends = [];
    for (const tile of span.tiles) {
        if (tile[span.axis] !== lo && tile[span.axis] !== hi) continue;
        const step = tile[span.axis] === lo ? -2 : 2;
        const rx = span.axis === 'rx' ? tile.rx + step : tile.rx;
        const ry = span.axis === 'ry' ? tile.ry + step : tile.ry;
        if (map.tiles.getByMapCoords(rx, ry)) ends.push({ rx, ry });
    }
    window.__e2eCast = { game };
    window.__e2eSpan = { pieces: span.pieces };
    return {
        spans: spans.length, axis: span.axis, pieces: span.pieces.length,
        tiles: span.tiles.map((t) => ({ rx: t.rx, ry: t.ry })), ends,
        images, meshes,
    };
}, [ids, overlayType]);

/** Act 2: the five renders over the whole world viewport. Counts only. */
const spanReadback = (page, options) => page.evaluate(({ threshold, leptonsPerTile, shadowName }) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;
    // `computeSceneViewport` (Renderer.ts:89-107), reproduced as in
    // bridge-deck-shadow.mjs: a page.evaluate source string takes no imports.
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
    const project = (v) => {
        const p = v.clone().project(camera);
        return { x: (p.x + 1) / 2 * rect.width, y: (p.y + 1) / 2 * rect.height };
    };
    const origin = project(new Vector3(0, 0, 0));
    const oneTile = project(new Vector3(leptonsPerTile, 0, 0));
    const tilePx = Math.hypot(oneTile.x - origin.x, oneTile.y - origin.y);

    const decks = [];
    const shadows = [];
    for (const piece of window.__e2eSpan.pieces) {
        const main = debug.renderableManager.getRenderableByGameObject(piece)?.mainRenderable;
        const deck = main?.getShapeMesh?.();
        const shadow = main?.getShadowMesh?.();
        if (deck) decks.push(deck);
        if (shadow && shadow.name === shadowName) shadows.push(shadow);
    }
    if (!decks.length) throw new Error('spanReadback: no deck sprite on the span');

    // Every participant on screen: the projected box of each deck sprite and
    // each shadow mesh inside the world viewport.
    scene.updateMatrixWorld(false);
    const boxOf = (mesh) => {
        const position = mesh.geometry.getAttribute('position');
        const v = new Vector3();
        let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
        for (let i = 0; i < position.count; i++) {
            v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
            const p = project(v);
            x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
        }
        return { x0, y0, x1, y1 };
    };
    const outside = [...decks, ...shadows].map(boxOf)
        .filter((b) => b.x0 < 0 || b.y0 < 0 || b.x1 > rect.width || b.y1 > rect.height).length;

    const batchManager = worldScene.meshBatchManager;
    if (!batchManager?.updateMeshes) throw new Error('spanReadback: WorldScene has no meshBatchManager.updateMeshes');
    const rebuild = () => { scene.updateMatrixWorld(false); batchManager.updateMeshes(); };
    const wasDeck = decks.map((m) => m.visible);
    const wasShadow = shadows.map((m) => m.visible);
    const shadowMaterials = [...new Set(shadows.map((m) => m.material))];
    const wasDepthTest = shadowMaterials.map((m) => m.depthTest);
    const render = (deckOn, shadowOn, depthTest = null) => {
        decks.forEach((m) => { m.visible = deckOn; });
        shadows.forEach((m) => { m.visible = shadowOn; });
        shadowMaterials.forEach((m, i) => { m.depthTest = depthTest ?? wasDepthTest[i]; });
        rebuild();
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    let A; let B; let C; let D; let E;
    try {
        A = render(true, true); B = render(true, false); C = render(false, true); D = render(false, false);
        E = render(false, true, false);
    } finally {
        decks.forEach((m, i) => { m.visible = wasDeck[i]; });
        shadows.forEach((m, i) => { m.visible = wasShadow[i]; });
        shadowMaterials.forEach((m, i) => { m.depthTest = wasDepthTest[i]; });
        rebuild();
        three.setScissorTest(false);
        debug.renderer.render();
    }
    const differs = (a, b, i) => a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2];
    const darkened = (without, withShadow, i) => {
        let drop = 0;
        for (let c = 0; c < 3; c++) {
            const d = without[i + c] - withShadow[i + c];
            if (d < 0) return false;
            drop = Math.max(drop, d);
        }
        return drop >= threshold;
    };
    const counts = {
        mask: 0, onDeck: 0, onDeckInterior: 0, onDeckEdge: 0, onDeckDark: 0, exposure: 0,
        shadowOut: 0, shadowAll: 0, noDepthAll: 0, cutByDepth: 0,
    };
    const w = rect.width;
    const h = rect.height;
    const mask = new Uint8Array(w * h);
    for (let p = 0, i = 0; p < mask.length; p++, i += 4) mask[p] = differs(B, D, i) ? 1 : 0;
    // A mask pixel with a neighbour outside the mask lies on the deck sprite's
    // silhouette. The renderer is multisampled (Renderer.ts:197 `antialias:
    // true`): where a quad edge only partly covers a pixel, the resolve mixes
    // the deck with whatever lies behind it, the shadow included. Retail has
    // no such blend, so AC-8 judges the interior; the edge count is reported.
    const interior = (p) => {
        const x = p % w;
        const y = (p - x) / w;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return false;
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (!mask[p + dy * w + dx]) return false;
            }
        }
        return true;
    };
    for (let p = 0, i = 0; i < A.length; p++, i += 4) {
        if (mask[p]) {
            counts.mask++;
            if (differs(A, B, i)) {
                counts.onDeck++;
                if (interior(p)) counts.onDeckInterior++; else counts.onDeckEdge++;
            }
            if (darkened(B, A, i)) counts.onDeckDark++;
            if (darkened(D, C, i)) counts.exposure++;
        } else if (darkened(B, A, i)) {
            counts.shadowOut++;
        }
        const withDepth = darkened(D, C, i);
        const withoutDepth = darkened(D, E, i);
        if (withDepth) counts.shadowAll++;
        if (withoutDepth) counts.noDepthAll++;
        if (withoutDepth && !withDepth) counts.cutByDepth++;
    }
    return {
        tilePx: Number(tilePx.toFixed(1)), rect, ratio, decks: decks.length, shadows: shadows.length,
        outside, counts,
    };
}, options);

/** Act 3: each piece's SHP origin on screen, deck sprite vs shadow mesh, in game px. */
const anchorProbe = (page, options) => page.evaluate(({ gameTilePx, leptonsPerTile }) => {
    const debug = window.__ra2debug;
    const worldScene = debug.worldScene;
    const camera = worldScene.camera;
    const Vector3 = camera.position.constructor;
    const vp = worldScene.viewport;
    const project = (v) => {
        const p = v.clone().project(camera);
        // CSS px, y down, like the game's own screen.
        return { x: (p.x + 1) / 2 * vp.width, y: (1 - p.y) / 2 * vp.height };
    };
    const origin = project(new Vector3(0, 0, 0));
    const oneTile = project(new Vector3(leptonsPerTile, 0, 0));
    const scale = Math.hypot(oneTile.x - origin.x, oneTile.y - origin.y) / gameTilePx;
    worldScene.scene.updateMatrixWorld(false);
    const topLeft = (mesh) => {
        const position = mesh.geometry.getAttribute('position');
        const v = new Vector3();
        let x0 = Infinity; let y0 = Infinity;
        for (let i = 0; i < position.count; i++) {
            v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
            const p = project(v);
            x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
        }
        return { x: x0, y: y0 };
    };
    const rows = [];
    for (const piece of window.__e2eSpan.pieces) {
        const main = debug.renderableManager.getRenderableByGameObject(piece)?.mainRenderable;
        const deck = main?.getShapeMesh?.();
        const shadow = main?.getShadowMesh?.();
        if (!deck || !shadow) {
            rows.push({ piece: piece.id, value: piece.value, error: 'no deck or no shadow mesh' });
            continue;
        }
        const shp = main.builder.shpFile;
        const deckFrame = main.builder.getFrame();
        const shadowFrame = main.shadowRenderable.builder.getFrame();
        const deckImage = shp.getImage(deckFrame);
        const shadowImage = shp.getImage(shadowFrame);
        const d = topLeft(deck);
        const s = topLeft(shadow);
        // SHP canvas origin in game px: the box corner less the frame's own x, y.
        const deckAnchor = { x: d.x / scale - deckImage.x, y: d.y / scale - deckImage.y };
        const shadowAnchor = { x: s.x / scale - shadowImage.x, y: s.y / scale - shadowImage.y };
        rows.push({
            piece: piece.id, overlayId: piece.overlayId, value: piece.value, deckFrame, shadowFrame,
            dx: Number((shadowAnchor.x - deckAnchor.x).toFixed(2)),
            dy: Number((shadowAnchor.y - deckAnchor.y).toFixed(2)),
        });
    }
    return { scale: Number(scale.toFixed(3)), rows };
}, options);

export async function run({ page, expect, table, section, log, config }) {
    const previousMap = await page.evaluate((key) => localStorage.getItem(key), MAP_KEY);
    await page.evaluate(([key, file]) => localStorage.setItem(key, file), [MAP_KEY, MAP_FILE]);
    const slotOverride = process.env.E2E_GROUND_SHADOW_SLOT_OVERRIDE || null;
    if (slotOverride !== null && slotOverride !== LEGACY_SLOT) {
        throw new Error(`E2E_GROUND_SHADOW_SLOT_OVERRIDE must be "${LEGACY_SLOT}" or unset; got "${slotOverride}"`);
    }
    await page.evaluate((value) => { (window.__ra2debug ??= {}).groundShadowSlotOverride = value; }, slotOverride);
    const phases = [];
    const phase = async (name) => {
        const tick = await readTick(page);
        phases.push({ phase: name, tick, seconds: Number((tick / 60).toFixed(2)) });
    };
    try {
        const speed = await toSkirmish(page);
        log(`  skirmish running at speed ${config.gameSpeed} (lobby ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
        expect(speed.speed === 4 && config.gameSpeed === 6,
            'the game runs at speed 6, the speed network games use (60 ticks/s -> multiplier 4)', speed);
        const mapName = await page.evaluate(() => window.__ra2debug.game.gameOpts.mapName);
        expect(mapName.toLowerCase() === MAP_FILE, 'the skirmish is on Meat Grinder', { mapName, wanted: MAP_FILE });
        await phase('map up');

        // ------------------------------------------------ act 1: the frame layout
        section('AC-6: the high-bridge images and their shadow halves');
        const span = await stageSpan(page, HIGH_BRIDGE_IDS, ObjectType.Overlay);
        expect(!span.error, 'a high span is staged', span);
        if (span.error) return;
        log(`  span: ${span.pieces} pieces on the ${span.axis} axis, ${span.tiles.length} tiles (${span.spans} high spans on the map)`);
        table('  high-bridge images (shadow frame = numImages/2 + v)', span.images.map((row) => ({
            id: row.id, name: row.name, file: row.file, numImages: row.numImages, half: row.half,
            empty: (row.emptyShadowFrames ?? []).join(',') || '-', valuesOnMap: (row.valuesOnMap ?? []).join(',') || '-',
            error: row.error ?? '',
        })));
        for (const row of span.images) {
            expect(!row.error && row.numImages > 0, `AC-6: overlay ${row.id} (${row.name}) has an image`, row);
            expect(!row.error && row.emptyInUse.length === 0,
                `AC-6: every shadow frame overlay ${row.id} uses on this map has pixels`, row);
        }
        table('  shadow meshes of the span', span.meshes);
        const legacy = slotOverride === LEGACY_SLOT;
        expect(span.meshes.every((m) => m.hasShadow && m.name === SHADOW_NAME && !m.sharesDeckMaterial),
            'every piece of the span has its own baked shadow mesh, not sharing the deck material', span.meshes);
        expect(span.meshes.every((m) => (legacy
            ? m.transparent === true && m.renderOrder === 1 && m.depthTest === false
            : m.transparent === false && Math.abs(m.renderOrder + 0.75) < 1e-9 && m.depthTest === true && m.depthWrite === false)),
            legacy ? 'RED: the legacy transparent shadow at the deck\'s order 1, no depth test, is in force'
                : 'the shadow draws in the overlay layer\'s shadow slot: opaque list, order -0.75, depth test on, no depth write',
            span.meshes);
        expect(span.meshes.every((m) => m.deckRenderOrder === 1 && m.deckTransparent === false),
            'the deck sprites are unchanged: opaque, order 1', span.meshes);
        await phase('act 1');

        // ------------------------------------------------ act 2: the pixels
        section('AC-7 / AC-8: the baked shadow on the ground, none on the deck');
        const extraTiles = [...span.tiles, ...span.ends];
        const reveal = await revealCast(page, [], { extraTiles });
        expect(reveal.clear, 'the whole span and its banks are out of the shroud', reveal.shrouded);
        const framed = await frameCast(page, [], { extraTiles, padding: PADDING });
        log(`  frame ${JSON.stringify({ zoom: framed.zoom, visible: framed.visible, fits: framed.fits })}`);
        expect(framed.visible, 'the whole span is on screen', framed);
        await markAction(page, {
            caption: 'yr-high-bridge-baked-shadow | AC-7, AC-8\nhigh span: baked shadow on the ground, deck sprite unchanged',
        });
        await phase('framed');
        const shot = await spanReadback(page, { threshold: DARK_THRESHOLD, leptonsPerTile: LEPTONS_PER_TILE, shadowName: SHADOW_NAME });
        await phase('act 2 readback');
        const floor = MIN_SHADOW_PX * (shot.tilePx / REFERENCE_TILE_PX) ** 2;
        table('  pixels (mask = deck sprites; onDeck = any change there; shadowOut = darkened outside the deck)', [{
            tilePx: shot.tilePx, dpr: shot.ratio, decks: shot.decks, shadows: shot.shadows, offScreen: shot.outside,
            ...shot.counts, floor: Number(floor.toFixed(1)),
        }]);
        expect(shot.outside === 0, 'every deck sprite and shadow mesh of the span projects inside the viewport', shot);
        expect(shot.counts.shadowOut >= floor,
            'AC-7: the baked shadow darkens at least 200 px (zoom-scaled) outside the deck sprites',
            { shadowOut: shot.counts.shadowOut, floor });
        // The MSAA resolve only touches the deck quads' geometric borders;
        // measured 30 px at 55.9 px per tile. A shadow drawn over the deck
        // outline would exceed this ceiling, scaled with the edge length.
        const edgeCeiling = MAX_DECK_EDGE_PX * (shot.tilePx / REFERENCE_TILE_PX);
        expect(shot.counts.onDeckEdge <= edgeCeiling,
            'AC-8: silhouette-edge changes stay within the MSAA resolve ceiling',
            { onDeckEdge: shot.counts.onDeckEdge, edgeCeiling });
        expect(shot.counts.onDeckInterior === 0,
            'AC-8: the baked shadow changes 0 pixels inside the deck sprites (silhouette pixels are the MSAA resolve)',
            { onDeckInterior: shot.counts.onDeckInterior, onDeckEdge: shot.counts.onDeckEdge,
                onDeckDark: shot.counts.onDeckDark, mask: shot.counts.mask, slotOverride });
        log(`  depth test: ${shot.counts.cutByDepth} of ${shot.counts.noDepthAll} shadow px hidden by terrain in front`
            + ` (retail ZRead); ${shot.counts.exposure} shadow px lie under the deck sprites`);
        await page.waitForTimeout(2000);

        // ------------------------------------------------ act 3: the anchor
        section('AC-9: each shadow at its deck sprite\'s point plus the shift');
        await caption(page, 'yr-high-bridge-baked-shadow | AC-9\nshadow anchor = deck anchor + (-15,+7) for values 9..17');
        await page.waitForTimeout(1500);
        const anchors = await anchorProbe(page, { gameTilePx: GAME_TILE_PX, leptonsPerTile: LEPTONS_PER_TILE });
        await phase('act 3 probe');
        const rows = anchors.rows.map((row) => {
            const shift = row.value >= 9 && row.value <= 17 ? { x: -15, y: 7 } : { x: 0, y: 0 };
            const error = row.error ? null : Math.max(Math.abs(row.dx - shift.x), Math.abs(row.dy - shift.y));
            return { ...row, wantX: shift.x, wantY: shift.y, error: row.error ?? Number(error.toFixed(2)) };
        });
        table(`  shadow origin minus deck origin, game px (scale ${anchors.scale} css px per game px)`, rows);
        const worst = Math.max(...rows.map((row) => (typeof row.error === 'number' ? row.error : Infinity)));
        expect(rows.length > 0 && worst <= ANCHOR_TOLERANCE_PX,
            'AC-9: every shadow mesh projects at its deck sprite\'s origin plus the shift, within 1 game px',
            { worst, shifted: rows.filter((r) => r.wantX !== 0).length, unshifted: rows.filter((r) => r.wantX === 0).length });
        await page.waitForTimeout(1500);
    } finally {
        table('  phases (ticks at speed 6, 60 ticks/s)', phases);
        await page.evaluate(([key, value]) => {
            if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value);
        }, [MAP_KEY, previousMap]).catch((e) => log(`  could not restore the lobby map: ${e}`));
    }
}
