// A vehicle on a high bridge shadows the deck it stands on, not the ground
// four tile-heights below it (task yr-bridge-shadows, round 2).
//
// The shadow map has two receivers: the ground quad (`map_surface_shadow`) and
// one `bridge_deck_shadow` quad per high-bridge piece, both reach-limited
// (`ReachLimitedShadowMaterial`: a receiver ignores an occluder more than
// SHADOW_REACH_TILE_HEIGHTS nearer the light than itself). Before the reach
// limit the ground quad under a bridge also darkened ~1.7 tiles down-right of a
// tank driving over the deck -- a ghost retail never draws.
//
// Grouped scene, one map (Meat Grinder, for its high bridges), speed 6:
//   AC-1  a Rhino on the deck darkens the deck receiver under itself and leaves
//         the ground receiver below it alone; a Rhino on flat ground still has
//         its normal shadow on the ground receiver.
//   AC-2  an empty bridge renders identically whether its deck receivers are
//         visible or hidden (the receiver is fully transparent where nothing
//         casts).
//
// Evidence is a readback of the world scene rendered with the receivers toggled
// (R0 none, R1 ground only, R2 deck only, R3 both) and diffed per pixel inside
// regions projected from the sim positions -- `page.screenshot` captures the
// canvas black on this machine, so the pixels come from `gl.readPixels` right
// after a render in the same task. Only counts and boxes cross the bridge.
//
// Run:  E2E_PORT=<port> E2E_VIDEO=1 bun run e2e bridge-deck-shadow
// Knob: E2E_SHADOW_REACH_OVERRIDE=<ndc depth> sets both receivers' `shadowReach`
//       uniform before the readback; `1.0` disables the reach limit and is how
//       the RED run reproduces the ghost on purpose.
import { toSkirmish } from '../lib/browser.mjs';
import { ObjectType, revealCast, frameCast, markAction, caption, castSelect } from '../lib/game.mjs';

export const description =
    'A tank on a high bridge shadows the deck and not the ground below; an empty bridge is unchanged by its deck receivers';

export const boot = 'menu';
// A render-loop exception stops the sim at tick 0 with no other symptom; echo it.
export const consoleFilter = /error|uncaught/i;

const MAP_FILE = 'grinder.map';
const MAP_KEY = '_r_lastMap';
const TANK = 'HTNK';
/** Per-channel difference that counts a pixel as darkened by a receiver. */
const DARK_THRESHOLD = 8;
/** Screen radius, in tiles along the iso diagonal, of each sampled region. */
const REGION = { deck: 0.9, ghost: 4.0, control: 1.6 };
/** The PCF fringe the ground receiver may still show around the deck cell
 *  (measured 2026-09-05 at zoom 2: 0 px with the reach limit, 3514 px without). */
const GHOST_ALLOWANCE = 60;

const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

/**
 * Place the cast: one tank ON the nearest high-bridge deck cell to the MCV
 * (spawned with `onBridge` preset, the way Game.ts places a map-authored unit
 * on a bridge), one on flat open ground a few tiles away from any bridge, and
 * the deck piece itself as a framing member. Kept on the page as `__e2eCast`
 * so the shared reveal/frame helpers work on it.
 */
const placeCast = (page, tankName, minSeparationTiles) => page.evaluate(([unitName, vehicleType, minSeparation]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const map = game.map;
    const mcv = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
    if (!mcv) return { error: 'the local player owns no spawned vehicle to anchor on' };
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

    const deckCells = [];
    map.tiles.forEach((tile) => {
        const bridge = map.tileOccupation.getBridgeOnTile(tile);
        if (bridge?.isHighBridge?.() && tile.onBridgeLandType !== undefined) deckCells.push({ tile, bridge });
    });
    if (!deckCells.length) return { error: 'this map has no high bridge' };
    deckCells.sort((a, b) => cheb(a.tile, mcv.tile) - cheb(b.tile, mcv.tile));
    // Prefer a cell whose whole 3x3 neighbourhood is deck, so the shadow lands
    // mid-span and not on the ramp where the ground comes up to meet the deck.
    const isDeck = (rx, ry) => {
        const tile = map.tiles.getByMapCoords(rx, ry);
        return !!tile && !!map.tileOccupation.getBridgeOnTile(tile)?.isHighBridge?.();
    };
    const midSpan = deckCells.find(({ tile }) => {
        let count = 0;
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (isDeck(tile.rx + dx, tile.ry + dy)) count++;
        return count >= 5;
    });
    const deck = midSpan ?? deckCells[0];

    const rules = game.rules.getObject(unitName, vehicleType);
    const passable = (tile) => map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;
    // Open ground: flat, passable, off any bridge, and nothing standing on the
    // tile or its 5x5 neighbourhood -- a tree one cell over hides the shadow
    // (measured: the first pick sat behind a bush and showed 82 px of it).
    const openGround = (tile) => {
        if (tile.onBridgeLandType !== undefined || tile.rampType !== 0 || !passable(tile)) return false;
        for (let ox = -2; ox <= 2; ox++) {
            for (let oy = -2; oy <= 2; oy++) {
                const near = map.tiles.getByMapCoords(tile.rx + ox, tile.ry + oy);
                if (!near || near.z !== tile.z || map.tileOccupation.getObjectsOnTile(near).length) return false;
            }
        }
        return true;
    };
    // Screen distance from the deck cell in tile-diagonals (one tile along x
    // projects to (30, 15) px at zoom 1), so the control tank and its shadow
    // skirt stay outside the ghost disc: ring 5 on the map diagonal is only
    // 4.5 tiles on screen, which put a legitimate shadow inside the band.
    const screenTiles = (dx, dy) => Math.hypot((dx - dy) * 30, (dx + dy) * 15) / Math.hypot(30, 15);
    let control = null;
    for (let ring = 5; ring <= 14 && !control; ring++) {
        for (let dx = -ring; dx <= ring && !control; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                const tile = map.tiles.getByMapCoords(deck.tile.rx + dx, deck.tile.ry + dy);
                if (!tile || !openGround(tile) || tile.z !== deck.tile.z) continue;
                if (screenTiles(dx, dy) < minSeparation) continue;
                // Far enough from every bridge cell that its shadow cannot touch one.
                let nearBridge = false;
                for (let ox = -3; ox <= 3 && !nearBridge; ox++) {
                    for (let oy = -3; oy <= 3; oy++) {
                        const near = map.tiles.getByMapCoords(tile.rx + ox, tile.ry + oy);
                        if (near && map.tileOccupation.getBridgeOnTile(near)) { nearBridge = true; break; }
                    }
                }
                if (!nearBridge) { control = tile; break; }
            }
        }
    }
    if (!control) return { error: `no flat open ground within 14 tiles of the deck cell ${deck.tile.rx},${deck.tile.ry}` };

    const bridgeTank = game.createUnitForPlayer(rules, me);
    bridgeTank.onBridge = true;
    bridgeTank.position.tileElevation = deck.bridge.tileElevation ?? 4;
    game.spawnObject(bridgeTank, deck.tile);
    const controlTank = game.createUnitForPlayer(rules, me);
    game.spawnObject(controlTank, control);

    window.__e2eCast = { game, bridge: bridgeTank, control: controlTank, deck: deck.bridge };
    return {
        mcv: [mcv.tile.rx, mcv.tile.ry],
        deckCells: deckCells.length,
        deck: [deck.tile.rx, deck.tile.ry, deck.tile.z],
        bridgeId: bridgeTank.id, controlId: controlTank.id,
        control: [control.rx, control.ry, control.z],
        deckPiece: deck.bridge.name,
        separationTiles: Number(screenTiles(control.rx - deck.tile.rx, control.ry - deck.tile.ry).toFixed(2)),
    };
}, [tankName, ObjectType.Vehicle, minSeparationTiles]);

/** Where the bridge tank is, as the sim sees it. */
const bridgeTankState = () => {
    const cast = window.__e2eCast;
    const tank = cast.bridge;
    return {
        tick: cast.game.currentTick,
        rx: tank.tile.rx, ry: tank.tile.ry,
        onBridge: tank.onBridge, elev: tank.tileElevation,
        y: Number(tank.position.worldPosition.y.toFixed(1)),
    };
};

/**
 * Render the world scene with the receivers toggled and count, inside each
 * region, the pixels a receiver darkened. Runs entirely in the page and returns
 * numbers only. `reachOverride`, when set, is written into both receivers'
 * `shadowReach` uniform first (the RED knob).
 */
const readback = (page, options) => page.evaluate(({ reachOverride, regions, tightBox, threshold }) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;

    const ground = scene.getObjectByName('map_surface_shadow');
    const decks = [];
    scene.traverse((object) => { if (object.name === 'bridge_deck_shadow') decks.push(object); });
    if (!ground) throw new Error('no map_surface_shadow receiver in the scene');
    if (!decks.length) throw new Error('no bridge_deck_shadow receiver in the scene');
    const receivers = [ground, ...decks];
    const reaches = receivers.map((mesh) => mesh.material.uniforms?.shadowReach?.value ?? null);
    // Intentionally not restored: the knob stands for the whole run, so the
    // recording and every later readback show the reach-free engine.
    if (reachOverride !== null) {
        for (const mesh of receivers) {
            if (!mesh.material.uniforms?.shadowReach) throw new Error(`${mesh.name} has no shadowReach uniform to override`);
            mesh.material.uniforms.shadowReach.value = reachOverride;
        }
    }

    // The exact rect Renderer.render hands to GL for this scene (device px,
    // GL origin at the bottom-left), so a readback lines up with the projection.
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

    const wasVisible = receivers.map((mesh) => mesh.visible);
    const render = (groundOn, deckOn) => {
        ground.visible = groundOn;
        for (const deck of decks) deck.visible = deckOn;
        three.clear();
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.render(scene, camera);
        const pixels = new Uint8Array(rect.width * rect.height * 4);
        gl.readPixels(rect.x, rect.y, rect.width, rect.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const frames = { R0: render(false, false), R1: render(true, false), R2: render(false, true), R3: render(true, true) };
    receivers.forEach((mesh, index) => { mesh.visible = wasVisible[index]; });
    // Leave the canvas as the game draws it: the next animation frame redraws
    // everything anyway, but a recording frame taken in between should not show
    // a bare world with the HUD missing.
    debug.renderer.render();

    // Sim position -> device pixel inside `rect` (GL orientation).
    const project = (x, y, z) => {
        const v = new Vector3(x, y, z).project(camera);
        return { x: (v.x + 1) / 2 * rect.width, y: (v.y + 1) / 2 * rect.height };
    };
    // One tile along the iso diagonal, in device pixels, for the region radii.
    const tileLeptons = 256;
    const origin = project(0, 0, 0);
    const oneTile = project(tileLeptons, 0, 0);
    const tilePx = Math.hypot(oneTile.x - origin.x, oneTile.y - origin.y);

    const discs = {};
    for (const [name, spec] of Object.entries(regions)) {
        const centre = project(spec.at[0], spec.at[1], spec.at[2]);
        discs[name] = { cx: centre.x, cy: centre.y, r: spec.radius * tilePx, minus: spec.minus ?? null };
    }
    const inDisc = (disc, x, y) => (x - disc.cx) ** 2 + (y - disc.cy) ** 2 <= disc.r ** 2;
    const inRegion = (name, x, y) => {
        const disc = discs[name];
        if (!inDisc(disc, x, y)) return false;
        return !(disc.minus && inDisc(discs[disc.minus], x, y));
    };

    // Bounding box, in device pixels, of the deck receiver(s) whose footprint
    // contains `tightBox` (a world point), for the AC-2 comparison.
    let deckBox = null;
    if (tightBox) {
        const corners = [];
        for (const deck of decks) {
            deck.geometry.computeBoundingBox();
            const bb = deck.geometry.boundingBox;
            const min = bb.min.clone().applyMatrix4(deck.matrixWorld);
            const max = bb.max.clone().applyMatrix4(deck.matrixWorld);
            const lo = { x: Math.min(min.x, max.x), z: Math.min(min.z, max.z) };
            const hi = { x: Math.max(min.x, max.x), z: Math.max(min.z, max.z) };
            if (tightBox[0] < lo.x || tightBox[0] > hi.x || tightBox[2] < lo.z || tightBox[2] > hi.z) continue;
            for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
                const p = new Vector3(x, y, z).applyMatrix4(deck.matrixWorld);
                corners.push(project(p.x, p.y, p.z));
            }
        }
        if (corners.length) {
            deckBox = {
                x0: Math.max(0, Math.floor(Math.min(...corners.map((c) => c.x)))),
                x1: Math.min(rect.width - 1, Math.ceil(Math.max(...corners.map((c) => c.x)))),
                y0: Math.max(0, Math.floor(Math.min(...corners.map((c) => c.y)))),
                y1: Math.min(rect.height - 1, Math.ceil(Math.max(...corners.map((c) => c.y)))),
            };
        }
    }

    // Darkened: no channel got brighter and at least one dropped by `threshold`.
    const darkened = (a, b, x, y) => {
        const i = (y * rect.width + x) * 4;
        let drop = 0;
        for (let c = 0; c < 3; c++) {
            const d = a[i + c] - b[i + c];
            if (d < 0) return false;
            drop = Math.max(drop, d);
        }
        return drop >= threshold;
    };
    const differs = (a, b, x, y) => {
        const i = (y * rect.width + x) * 4;
        return a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2];
    };

    const counts = {};
    const boxes = {};
    for (const name of Object.keys(regions)) {
        counts[name] = { R1: 0, R2: 0, R3: 0 };
        boxes[name] = { R1: null, R2: null };
    }
    const grow = (box, x, y) => box === null
        ? { x0: x, x1: x, y0: y, y1: y }
        : { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x), y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) };
    let wholeR1 = 0;
    let deckBoxDiff = null;
    let deckBoxGround = 0;
    let deckBoxPixels = 0;
    for (let y = 0; y < rect.height; y++) {
        for (let x = 0; x < rect.width; x++) {
            if (darkened(frames.R0, frames.R1, x, y)) wholeR1++;
            for (const name of Object.keys(regions)) {
                if (!inRegion(name, x, y)) continue;
                if (darkened(frames.R0, frames.R1, x, y)) { counts[name].R1++; boxes[name].R1 = grow(boxes[name].R1, x, y); }
                if (darkened(frames.R0, frames.R2, x, y)) { counts[name].R2++; boxes[name].R2 = grow(boxes[name].R2, x, y); }
                if (darkened(frames.R0, frames.R3, x, y)) counts[name].R3++;
            }
            if (deckBox && x >= deckBox.x0 && x <= deckBox.x1 && y >= deckBox.y0 && y <= deckBox.y1) {
                deckBoxPixels++;
                if (deckBoxDiff === null) deckBoxDiff = 0;
                // AC-2 is about the deck receiver alone: R0 vs R2. The ground
                // receiver's own darkening in the box (another unit's shadow) is
                // reported, not asserted.
                if (differs(frames.R0, frames.R2, x, y)) deckBoxDiff++;
                if (differs(frames.R0, frames.R1, x, y)) deckBoxGround++;
            }
        }
    }
    const toTopLeft = (disc) => ({
        cx: Math.round(disc.cx), cy: Math.round(rect.height - disc.cy), r: Math.round(disc.r), minus: disc.minus,
    });
    return {
        rect, ratio, tilePx: Number(tilePx.toFixed(1)),
        receivers: receivers.length, reaches, reachOverride,
        regions: Object.fromEntries(Object.entries(discs).map(([name, disc]) => [name, toTopLeft(disc)])),
        counts,
        boxes: Object.fromEntries(Object.entries(boxes).map(([name, pair]) => [name, Object.fromEntries(
            Object.entries(pair).map(([k, box]) => [k, box && { x0: box.x0, x1: box.x1, y0: rect.height - box.y1, y1: rect.height - box.y0 }]))])),
        wholeR1,
        deckBox: deckBox && { ...deckBox, y0: rect.height - deckBox.y1, y1: rect.height - deckBox.y0 },
        deckBoxPixels, deckBoxDiff, deckBoxGround,
    };
}, options);

export async function run({ page, expect, table, section, log, sample, config }) {
    const previousMap = await page.evaluate((key) => localStorage.getItem(key), MAP_KEY);
    await page.evaluate(([key, file]) => localStorage.setItem(key, file), [MAP_KEY, MAP_FILE]);
    const reachOverride = process.env.E2E_SHADOW_REACH_OVERRIDE ? Number(process.env.E2E_SHADOW_REACH_OVERRIDE) : null;
    const phases = [];
    const phase = async (name) => {
        const tick = await readTick(page);
        phases.push({ phase: name, tick, seconds: Number((tick / 60).toFixed(2)) });
    };
    let cast = null;
    try {
        const speed = await toSkirmish(page);
        log(`  skirmish running at speed ${config.gameSpeed} (lobby ${speed.lobbySpeed}, x${speed.speed} = ${speed.ticksPerSecond} ticks/s)`);
        const mapName = await page.evaluate(() => window.__ra2debug.game.gameOpts.mapName);
        expect(mapName.toLowerCase() === MAP_FILE, 'the skirmish is on Meat Grinder', { mapName, wanted: MAP_FILE });
        const ticking = await page.evaluate(async () => {
            const game = window.__ra2debug.game;
            const t0 = game.currentTick;
            await new Promise((resolve) => setTimeout(resolve, 1000));
            return { status: game.status, speed: game.speed.value, t0, t1: game.currentTick };
        });
        log(`  sim ${JSON.stringify(ticking)}`);
        expect(ticking.t1 > ticking.t0, 'the sim is ticking', ticking);
        await phase('map up');

        section('the cast');
        cast = await placeCast(page, TANK, REGION.ghost + 2);
        expect(!cast.error, 'the cast is placed', cast);
        log(`  cast ${JSON.stringify(cast)}`);
        const settled = await sample(page, bridgeTankState, {
            every: 250, times: 20,
            until: (row) => row.onBridge && row.elev === 4 && row.rx === cast.deck[0] && row.ry === cast.deck[1],
        });
        table('  bridge tank', settled, ['t', 'tick', 'rx', 'ry', 'onBridge', 'elev', 'y']);
        const last = settled[settled.length - 1];
        expect(last.onBridge && last.elev === 4 && last.rx === cast.deck[0] && last.ry === cast.deck[1],
            'the tank stands on the high-bridge deck cell at tileElevation 4', last);
        await castSelect(page, ['bridge', 'control']);

        const reveal = await revealCast(page);
        expect(reveal.clear, 'the whole cast is out of the shroud', reveal);
        const framed = await frameCast(page);
        log(`  frame ${JSON.stringify(framed)}`);
        expect(framed.visible && framed.shrouded.length === 0, 'the whole cast is on screen', framed);
        await markAction(page, {
            caption: 'yr-bridge-shadows | AC-1\ntank on the high bridge: shadow on the deck, none on the ground below',
        });
        await phase('framed');

        section('AC-1: where the receivers darken');
        const positions = await page.evaluate(() => {
            const cast = window.__e2eCast;
            const bridge = cast.bridge.position.worldPosition;
            const control = cast.control.position.worldPosition;
            return {
                bridge: [bridge.x, bridge.y, bridge.z],
                control: [control.x, control.y, control.z],
                elev: cast.bridge.tileElevation, tileZ: cast.bridge.tile.z,
            };
        });
        const measured = await readback(page, {
            reachOverride,
            threshold: DARK_THRESHOLD,
            tightBox: null,
            regions: {
                deck: { at: positions.bridge, radius: REGION.deck },
                ghost: { at: positions.bridge, radius: REGION.ghost, minus: 'deck' },
                control: { at: positions.control, radius: REGION.control },
            },
        });
        await phase('AC-1 readback');
        log(`  readback rect ${JSON.stringify(measured.rect)} dpr ${measured.ratio}, tile ${measured.tilePx}px,`
            + ` ${measured.receivers} receivers, reach ${JSON.stringify([...new Set(measured.reaches)])}`
            + (reachOverride !== null ? ` OVERRIDDEN to ${reachOverride}` : ''));
        log(`  regions ${JSON.stringify(measured.regions)}`);
        log(`  darkened boxes ${JSON.stringify(measured.boxes)}; ground-darkened over the whole view ${measured.wholeR1}`);
        const rows = Object.entries(measured.counts).map(([region, counts]) => ({
            region, centre: `${measured.regions[region].cx},${measured.regions[region].cy}`,
            radiusPx: measured.regions[region].r, minus: measured.regions[region].minus,
            groundOnly: counts.R1, deckOnly: counts.R2, both: counts.R3,
        }));
        table('  darkened pixels vs no receivers (per-channel threshold ' + DARK_THRESHOLD + ')', rows);
        expect(measured.counts.control.R1 > 200, 'AC-1: the tank on flat ground still has its shadow on the ground receiver',
            { groundOnly: measured.counts.control.R1 });
        // Same tank, same zoom: the deck must carry a comparable shadow, not a
        // sliver clipping its edge (measured 590 deck vs 872 control).
        expect(measured.counts.deck.R2 >= 0.5 * measured.counts.control.R1,
            'AC-1: the deck receiver darkens under the tank on the bridge, at least half the control shadow',
            { deckOnly: measured.counts.deck.R2, controlGroundOnly: measured.counts.control.R1 });
        expect(measured.counts.ghost.R1 <= GHOST_ALLOWANCE,
            'AC-1: the ground receiver does not darken below the tank on the bridge (no ghost)',
            { groundOnly: measured.counts.ghost.R1, allowance: GHOST_ALLOWANCE, deckOnlyThere: measured.counts.ghost.R2 });

        // Hold the AC-1 scene for whoever watches before the tank vanishes.
        await page.waitForTimeout(2500);

        section('AC-2: an empty bridge is unchanged by its deck receivers');
        await caption(page, 'yr-bridge-shadows | AC-2\nempty bridge: deck receivers visible vs hidden, zero pixels differ');
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            cast.game.unspawnObject(cast.bridge);
            cast.bridge.dispose();
            cast.bridgeGone = true;
        });
        await page.waitForTimeout(500);
        const empty = await readback(page, {
            reachOverride,
            threshold: 1,
            tightBox: positions.bridge,
            regions: { deck: { at: positions.bridge, radius: REGION.deck } },
        });
        await phase('AC-2 readback');
        log(`  deck receiver box ${JSON.stringify(empty.deckBox)} (${empty.deckBoxPixels} px)`);
        expect(empty.deckBox !== null, 'a deck receiver covers the cell the tank stood on', empty.deckBox);
        table('  pixels differing from no receivers over the bridge piece (threshold 0)', [
            { box: `${empty.deckBox.x0},${empty.deckBox.y0}-${empty.deckBox.x1},${empty.deckBox.y1}`, pixels: empty.deckBoxPixels,
                deckOnly: empty.deckBoxDiff, groundOnly: empty.deckBoxGround },
        ]);
        expect(empty.deckBoxDiff === 0, 'AC-2: deck receivers visible vs hidden differ in zero pixels over the bridge piece',
            { differing: empty.deckBoxDiff, of: empty.deckBoxPixels, groundOnlyThere: empty.deckBoxGround });
        await page.waitForTimeout(2500);
        await phase('done');
    } finally {
        table('  phases (speed 6 = 60 ticks/s)', phases, ['phase', 'tick', 'seconds']);
        await page.evaluate(([key, previous]) => {
            if (previous === null) localStorage.removeItem(key); else localStorage.setItem(key, previous);
        }, [MAP_KEY, previousMap]).catch((error) => log(`  (could not restore ${MAP_KEY}: ${error})`));
        if (cast && !cast.error) {
            await page.evaluate(() => {
                const cast = window.__e2eCast;
                if (!cast) return;
                for (const key of ['bridge', 'control']) {
                    const unit = cast[key];
                    if (!unit || (key === 'bridge' && cast.bridgeGone)) continue;
                    if (unit.isSpawned) cast.game.unspawnObject(unit);
                    unit.dispose();
                }
            }).catch((error) => log(`  (could not despawn the cast: ${error})`));
        }
    }
}
