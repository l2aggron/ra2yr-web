// The instrument for yr-pixel-scale-cursor-precision: it MEASURES the camera's
// sub-pixel behaviour while the map scrolls, and asserts the bounds that hold
// once the pointer inverse carries the zoom term (commit 558afc1).
//
// Discharges AC-3 (stored pan vs the pan the camera is drawn with, in device
// pixels -- the drawn pan is read back out of `camera.position`, so the check
// fails if the camera stops honouring the device-pixel snap, and the rows are
// measured at a deliberately fractional pan so the snap is not a no-op),
// AC-4 (pointer -> tile round-trip error in logical pixels, across the FULL
// width of the world viewport, edges included), AC-5 (the effective
// texel-per-device-pixel ratio per configuration) and AC-6 (the change in a
// static sprite's sub-device-pixel sampling phase while the camera scrolls).
//
// Ground truth is the camera itself, never the helper under test: a screen point
// is unprojected onto the ground plane through `worldScene.camera` -- the same
// path `RaycastHelper` takes for units, and the one `PointerTileMapping.test.ts`
// pins the unit case against -- and a world position is projected through the
// public `WorldViewportHelper.distanceToViewportCenter`, which goes through
// `camera.project`. `MapTileIntersectHelper` only ever answers; it never
// certifies itself.
//
// Two deliberate departures from the neighbouring scenarios:
//  * `parkCamera` is not used. It parks on the centre of the pan limits, which
//    is a half pixel by construction and is itself a candidate cause of what
//    this scenario measures; every configuration sets the pan explicitly with
//    `panTo` (integral by construction) instead.
//  * the pointer is never moved. Every sample is a synthetic screen point fed
//    straight to the helper, so no edge scroll can start under the probe and
//    two reads of the same point cannot legitimately disagree.
//
// Retail has no sub-device-pixel phase to slide: `TacticalClass::TacticalPos` is
// a `Vector2D<int>`, so the whole scene translates by whole pixels. A phase that
// moves between scroll steps is therefore a real divergence, and a constant one
// is invisible; AC-6 reports which it is.
import { Coords } from '../../src/game/Coords.ts';
import { ObjectType, spawnCast, revealCast, frameCast, markAction, caption, panTo, castSelect } from '../lib/game.mjs';
import { layoutState } from '../lib/layout.mjs';
import { expectClose } from '../lib/report.mjs';

export const description =
    'Measures pan snapping, pointer-to-tile round-trip error across the full viewport width, the '
    + 'texel-per-device-pixel ratio and a static sprite sampling phase while the camera scrolls';

// The scenario owns the camera: every configuration sets its own zoom and pan,
// so the runner must not frame the game at config.zoom first.
export const frame = false;

// Sample fractions of the world viewport. The zoom error is
// |point - viewport centre| x (zoom - 1) -- zero in the middle, largest at the
// edges -- so the edges are the samples that matter and 0.05 / 0.95 are in.
// Uneven on purpose: an evenly spaced grid lands every sample on the same
// fractional position inside its tile, so one unlucky pan skips the whole grid.
const SAMPLE_FX = [0.05, 0.14, 0.27, 0.38, 0.5, 0.61, 0.73, 0.86, 0.95];
const SAMPLE_FY = [0.25, 0.5, 0.75];
// A pointer this close to a tile edge is one float wobble away from the
// neighbour, and the helper decides it by triangle containment rather than by a
// floor(). Such samples are reported but not asserted on.
const EDGE_BAND = 0.05;
// Scroll steps per configuration. MapScrollHandler moves 30 pan units per
// applied frame, so 4 steps move the view 120 pan units (240 logical px at
// zoom 2) -- enough to walk the sampling phase, little enough to keep the cast
// on screen.
const SCROLL_STEPS = 4;
const SCROLL_UNITS = 30;
const STEP_SETTLE_MS = 250;
// Half a device pixel is what Math.round in snapPanToDevicePixels can leave
// between the stored pan and the pan the camera is drawn with.
const SNAP_BOUND = 0.5 + 1e-6;
// How far off a whole device pixel the DRAWN pan may land, and how far the
// helper's getSnappedPan() may sit from it. Both are read through float matrix
// arithmetic, so the budget is float noise (measured ~1e-9 px), not half a pixel.
const DEVICE_GRID_BOUND = 1e-3;
// The fractional pan the AC-3 rows are measured at. Whole pan units are already
// whole device pixels at every configuration here, which would make every AC-3
// number identically 0 no matter what the camera did.
const PAN_NUDGE = { x: 0.37, y: 0.23 };
// The sampling phase is read off the camera's projection matrices, so it carries
// float noise rather than being bit-exact.
const PHASE_BOUND = 0.02;

const LEPTONS_PER_TILE = Coords.LEPTONS_PER_TILE;
const WORLD_Y_PER_LEVEL = Coords.tileHeightToWorld(1);

const frac = (value) => value - Math.floor(value);
const round = (value, digits = 3) => Number(value.toFixed(digits));

/** Zoom, pan, pixel ratio and the tick, in one read. */
const cameraState = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const scene = debug.worldScene;
    const pan = scene.cameraPan.getPan();
    const snapped = scene.getSnappedPan();
    const limits = scene.cameraPan.getPanLimits();
    return {
        zoom: scene.cameraZoom.getZoom(),
        ratio: debug.renderer.constructor.activePixelRatio,
        pan, snapped, limits,
        tick: debug.game.currentTick,
        viewport: {
            x: scene.viewport.x, y: scene.viewport.y,
            width: scene.viewport.width, height: scene.viewport.height,
        },
    };
});

/**
 * Where the camera draws every cast member, and whether it is inside the world
 * viewport. `distanceToViewportCenter` is WorldViewportHelper's public read and
 * goes through `camera.project`, so this is the drawn position, not arithmetic
 * repeated on this side.
 */
const castOnScreen = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const scene = debug.worldScene;
    const helper = debug.worldInteraction.entityIntersectHelper.worldViewportHelper;
    const viewport = scene.viewport;
    const centre = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
    const rows = [];
    for (const [key, member] of Object.entries(window.__e2eCast)) {
        if (key === 'game') continue;
        for (const unit of Array.isArray(member) ? member : [member]) {
            const world = unit.position.worldPosition;
            const offset = helper.distanceToViewportCenter(world);
            const screen = { x: centre.x + offset.x, y: centre.y + offset.y };
            rows.push({
                key, id: unit.id,
                screen,
                inside: screen.x >= viewport.x && screen.x <= viewport.x + viewport.width
                    && screen.y >= viewport.y && screen.y <= viewport.y + viewport.height,
            });
        }
    }
    return rows;
});

/**
 * The camera's own answer for a screen point, and the helper's, side by side.
 *
 * The point is unprojected onto the plane at the HEIGHT OF THE TILE THE HELPER
 * PICKED rather than onto y = 0: on real terrain the two differ by the tile's
 * elevation, and the question here is whether the pointer really lies inside
 * that tile as the camera draws it.
 */
const roundTripProbe = ([fxs, fys, lepton, worldYPerLevel]) => {
    const debug = window.__ra2debug;
    const THREE = window.THREE;
    const scene = debug.worldScene;
    const camera = scene.camera;
    const viewport = scene.viewport;
    const helper = debug.worldInteraction.entityIntersectHelper.mapTileIntersectHelper;
    const point = new THREE.Vector3();
    const direction = new THREE.Vector3();
    const rows = [];
    for (const fy of fys) {
        for (const fx of fxs) {
            const p = { x: viewport.x + fx * viewport.width, y: viewport.y + fy * viewport.height };
            const tile = helper.getTileAtScreenPoint(p, 0);
            if (!tile) {
                rows.push({ fx, fy, px: p.x, py: p.y, tile: null });
                continue;
            }
            point.set(
                ((p.x - viewport.x) / viewport.width) * 2 - 1,
                1 - 2 * ((p.y - viewport.y) / viewport.height),
                -1,
            ).unproject(camera);
            camera.getWorldDirection(direction);
            // Orthographic: the view direction is constant, so walking it to the
            // tile's own height plane is exact.
            const planeY = tile.z * worldYPerLevel;
            point.addScaledVector(direction, (planeY - point.y) / direction.y);
            const gx = point.x / lepton;
            const gy = point.z / lepton;
            const cameraTile = { rx: Math.floor(gx), ry: Math.floor(gy), z: tile.z };
            const helperCentre = helper.getTileCenterScreenPoint(tile, 0);
            const cameraCentre = helper.getTileCenterScreenPoint(cameraTile, 0);
            rows.push({
                fx, fy, px: p.x, py: p.y,
                tile: { rx: tile.rx, ry: tile.ry, z: tile.z },
                cameraTile,
                dRx: tile.rx - cameraTile.rx,
                dRy: tile.ry - cameraTile.ry,
                // The tile disagreement expressed in logical pixels, through the
                // forward map the same helper draws tile centres with.
                errX: helperCentre.x - cameraCentre.x,
                errY: helperCentre.y - cameraCentre.y,
                // How far the picked tile's centre is from the pointer: bounded
                // by half a tile (30 x zoom, 15 x zoom) when the two agree.
                residX: helperCentre.x - p.x,
                residY: helperCentre.y - p.y,
                fracX: gx - Math.floor(gx),
                fracY: gy - Math.floor(gy),
            });
        }
    }
    return rows;
};

/**
 * The forward map, both ways round: the helper's arithmetic tile centre against
 * the camera's projection of the same world point. `wanted` carries tile
 * centres whose world positions were computed on the node side with the
 * engine's own `Coords`, so nothing is re-derived in the page.
 */
const forwardProbe = (wanted) => {
    const debug = window.__ra2debug;
    const scene = debug.worldScene;
    const viewport = scene.viewport;
    const centre = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
    const tiles = debug.worldInteraction.entityIntersectHelper.mapTileIntersectHelper;
    const world = debug.worldInteraction.entityIntersectHelper.worldViewportHelper;
    return wanted.map(({ tile, position }) => {
        const arithmetic = tiles.getTileCenterScreenPoint(tile, 0);
        const offset = world.distanceToViewportCenter(position);
        const projected = { x: centre.x + offset.x, y: centre.y + offset.y };
        return {
            tile,
            arithmetic, projected,
            dx: arithmetic.x - projected.x,
            dy: arithmetic.y - projected.y,
        };
    });
};

/** One force-scroll step through the game's own scroll handler. */
const scrollStep = (page, direction) => page.evaluate((dir) => {
    const scroll = window.__ra2debug.worldInteraction.customScrollHandler;
    // Requesting and cancelling inside one evaluate is what makes a STEP:
    // MapScrollHandler applies the direction on its next frame and clears it at
    // the end of that same frame, so exactly one 30-unit pan lands per call.
    scroll.requestScroll(dir);
    scroll.cancel();
    return dir;
}, direction);

/**
 * Stored pan, the pan the CAMERA was drawn with, the helper's answer, and where
 * the camera draws one static sprite.
 *
 * `drawn` is read off `camera.position`, not recomputed: WorldScene.updateCamera
 * puts the camera at pan.x x (right - left) / viewport.width along the view
 * basis' right vector and -pan.y x (top - bottom) / viewport.height along its up
 * vector, so projecting the position back onto that orthonormal basis and
 * undoing the two scales returns the pan the frame was actually drawn with. That
 * is the ground truth AC-3 asks for; `snapped` (getSnappedPan) is an ANSWER
 * being judged against it, never the reference.
 */
const panPhaseProbe = (key) => {
    const debug = window.__ra2debug;
    const scene = debug.worldScene;
    const helper = debug.worldInteraction.entityIntersectHelper.worldViewportHelper;
    const viewport = scene.viewport;
    const camera = scene.camera;
    const centre = { x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2 };
    const member = window.__e2eCast[key];
    const unit = Array.isArray(member) ? member[0] : member;
    const world = unit.position.worldPosition;
    const offset = helper.distanceToViewportCenter(world);
    const e = camera.matrix.elements;
    const p = camera.position;
    const alongRight = p.x * e[0] + p.y * e[1] + p.z * e[2];
    const alongUp = p.x * e[4] + p.y * e[5] + p.z * e[6];
    return {
        tick: debug.game.currentTick,
        zoom: scene.cameraZoom.getZoom(),
        ratio: debug.renderer.constructor.activePixelRatio,
        pan: scene.cameraPan.getPan(),
        snapped: scene.getSnappedPan(),
        // The drawn pan ends on half a device pixel where the view has an odd size.
        centre: {
            x: (Math.round(viewport.width * debug.renderer.constructor.activePixelRatio) % 2) / 2,
            y: (Math.round(viewport.height * debug.renderer.constructor.activePixelRatio) % 2) / 2,
        },
        drawn: {
            x: (alongRight * viewport.width) / (camera.right - camera.left),
            y: -(alongUp * viewport.height) / (camera.top - camera.bottom),
        },
        world: { x: world.x, y: world.y, z: world.z },
        screen: { x: centre.x + offset.x, y: centre.y + offset.y },
    };
};

/**
 * Moves the stored pan off the device-pixel grid, so the snap has something to
 * do. On an integral pan (what panTo leaves) pan x zoom x ratio is already whole
 * at every configuration this scenario visits, and every AC-3 number would be
 * exactly 0 whether or not the camera snapped anything.
 */
const nudgePanOffGrid = (page, delta) => page.evaluate((d) => {
    const scene = window.__ra2debug.worldScene;
    const cameraPan = scene.cameraPan;
    const snap = scene.cameraZoom.getZoom() * window.__ra2debug.renderer.constructor.activePixelRatio;
    const offGrid = (value) => Math.abs(value * snap - Math.round(value * snap));
    const start = cameraPan.getPan();
    cameraPan.setPan({ x: start.x + d.x, y: start.y + d.y });
    // The pan limits clamp, and a clamped axis lands back on a whole pan unit --
    // i.e. back on the device grid, which is exactly the case that makes the
    // AC-3 numbers vacuous. Retry such an axis in the other direction.
    let pan = cameraPan.getPan();
    const retry = { x: offGrid(pan.x) < 1e-6 ? -d.x : 0, y: offGrid(pan.y) < 1e-6 ? -d.y : 0 };
    if (retry.x || retry.y) {
        cameraPan.setPan({ x: pan.x + retry.x, y: pan.y + retry.y });
        pan = cameraPan.getPan();
    }
    return { pan, retried: retry, offGrid: { x: offGrid(pan.x), y: offGrid(pan.y) } };
}, delta);

/** The tiles the cast stands on, with the z the world positions need. */
const castTiles = (page) => page.evaluate(() => {
    const rows = [];
    for (const [key, member] of Object.entries(window.__e2eCast)) {
        if (key === 'game') continue;
        for (const unit of Array.isArray(member) ? member : [member]) {
            rows.push({ key, rx: unit.tile.rx, ry: unit.tile.ry, z: unit.tile.z ?? 0 });
        }
    }
    return rows;
});

export async function run({ page, config, expect, table, section, log }) {
    const layout = await layoutState(page);
    log(`  display: dpr ${layout.dpr}, activePixelRatio ${layout.ratio},`
        + ` canvas ${layout.logical} logical / ${layout.backing} device,`
        + ` world viewport ${layout.worldViewport}`);

    // --- the scene ----------------------------------------------------------
    // Three tanks in a tight cluster, frozen on the spot: the cast has to fit
    // the viewport at zoom 2 as well as at zoom 1, and AC-6 needs a sprite that
    // does not move in the world while the camera does.
    const cast = await spawnCast(page, {
        anchorTank: ['MTNK', ObjectType.Vehicle, 0, 4],
        leftTank: ['MTNK', ObjectType.Vehicle, -2, 5],
        rightTank: ['MTNK', ObjectType.Vehicle, 2, 5],
    }, { freeze: ['anchorTank', 'leftTank', 'rightTank'] });
    log(`  cast ${JSON.stringify(cast)}`);
    await castSelect(page, ['anchorTank', 'leftTank', 'rightTank']);

    const reveal = await revealCast(page);
    section('the scene the recording shows');
    expect(reveal.clear === true, 'every participant is out of the shroud',
        { shrouded: reveal.shrouded });
    // Padding 0.6 leaves slack for the scroll steps below to move the view
    // without pushing anyone off screen.
    const framed = await frameCast(page, null, { padding: 0.6 });
    expect(framed.visible === true, 'every participant is on screen', framed);
    await markAction(page, {
        caption: 'scroll-pointer-drift: pan snapping and pointer precision\n'
            + 'setup: three frozen Grizzlies, framed (AC-3/4/5/6)',
    });

    const centreTile = {
        rx: (framed.box.minRx + framed.box.maxRx + 1) / 2 - 0.5,
        ry: (framed.box.minRy + framed.box.maxRy + 1) / 2 - 0.5,
    };
    const tiles = await castTiles(page);
    const forwardWanted = tiles.map(({ rx, ry, z }) => {
        const position = Coords.tile3dToWorld(rx + 0.5, ry + 0.5, z);
        return { tile: { rx, ry, z }, position: { x: position.x, y: position.y, z: position.z } };
    });

    const start = await cameraState(page);
    log(`  game speed ${config.gameSpeed}; every table below reports the tick it was read at`);
    log(`  pan limits ${JSON.stringify(start.limits)}`);

    // The SPEC-PX-8 lattice: zoomOnDeviceGrid quantises the zoom to k / (15 x
    // pixelRatio), so 1 +- 1/(15 x ratio) are zoom 1's own neighbours on THIS
    // display. Derived from the live ratio rather than written as 14/15, which
    // is only the neighbour when the ratio is 1.
    const latticeStep = 1 / (15 * start.ratio);
    const configs = [
        { label: 'zoom 1 (lattice point)', want: 1 },
        { label: 'one lattice step out', want: 1 - latticeStep },
        { label: 'one lattice step in', want: 1 + latticeStep },
        { label: 'zoom 2 (wheel maximum)', want: 2 },
    ];

    const texelRows = [];
    const snapRows = [];
    const phaseRows = [];
    const roundTripRows = [];
    const errorOf = (row) => Math.hypot(row.errX, row.errY);

    for (const { label, want } of configs) {
        section(`configuration: ${label}`);
        const applied = await page.evaluate((wanted) => {
            const zoom = window.__ra2debug.worldScene.cameraZoom;
            zoom.setZoom(wanted);
            return zoom.getZoom();
        }, want);
        const panned = await panTo(page, centreTile);
        await page.waitForTimeout(500);
        const state = await cameraState(page);
        log(`  zoom asked ${round(want, 5)} -> ${round(applied, 5)};`
            + ` pan wanted ${panned.wanted.x},${panned.wanted.y}`
            + ` -> stored ${round(panned.pan.x, 3)},${round(panned.pan.y, 3)} (tick ${state.tick})`);

        const visible = await castOnScreen(page);
        expect(visible.every((row) => row.inside),
            `${label}: every participant is inside the world viewport before measuring`,
            { outside: visible.filter((row) => !row.inside).map((row) => row.key) });

        // --- AC-5: texels per device pixel ---------------------------------
        await caption(page, `AC-5: texel per device pixel\n${label}: zoom ${round(applied, 4)} x ratio ${round(state.ratio, 4)}`);
        const texel = applied * state.ratio;
        const latticeQuantum = texel * 15; // one iso lattice step, in device px
        texelRows.push({
            config: label,
            zoom: round(applied, 6),
            ratio: round(state.ratio, 6),
            texelPerDevicePx: round(texel, 6),
            offWhole: round(Math.abs(texel - Math.round(texel)), 6),
            latticeStepDevicePx: round(latticeQuantum, 6),
            latticeOffWhole: round(Math.abs(latticeQuantum - Math.round(latticeQuantum)), 6),
        });
        expectClose(latticeQuantum, Math.round(latticeQuantum), 1e-3,
            `${label}: the 15 px iso lattice step is a whole number of device pixels (SPEC-PX-8)`);

        // --- AC-4: pointer -> tile round trip, full width -------------------
        await caption(page, `AC-4: pointer to tile round trip, full viewport width\n${label}: samples 0.05 .. 0.95`);
        const samples = await page.evaluate(roundTripProbe,
            [SAMPLE_FX, SAMPLE_FY, LEPTONS_PER_TILE, WORLD_Y_PER_LEVEL]);
        const onMap = samples.filter((row) => row.tile);
        const judged = onMap.filter((row) =>
            row.fracX > EDGE_BAND && row.fracX < 1 - EDGE_BAND
            && row.fracY > EDGE_BAND && row.fracY < 1 - EDGE_BAND);
        const worst = judged.reduce((a, b) => (errorOf(b) > errorOf(a) ? b : a), judged[0]);
        const maxResidX = Math.max(...onMap.map((row) => Math.abs(row.residX)));
        const maxResidY = Math.max(...onMap.map((row) => Math.abs(row.residY)));
        roundTripRows.push({
            config: label, when: 'at the set pan',
            samples: samples.length, onMap: onMap.length, judged: judged.length,
            offMap: samples.length - onMap.length,
            maxErrPx: judged.length ? round(errorOf(worst), 3) : null,
            worstAt: judged.length ? `${worst.fx},${worst.fy}` : null,
            worstTiles: judged.length ? `${worst.dRx},${worst.dRy}` : null,
            maxResidX: round(maxResidX, 2), maxResidY: round(maxResidY, 2),
        });
        table(`  ${label}: pointer -> tile per sample`, samples.map((row) => ({
            fx: row.fx, fy: row.fy,
            screen: `${round(row.px, 1)},${round(row.py, 1)}`,
            helperTile: row.tile ? `${row.tile.rx},${row.tile.ry}` : 'none',
            cameraTile: row.cameraTile ? `${row.cameraTile.rx},${row.cameraTile.ry}` : '-',
            dTiles: row.tile ? `${row.dRx},${row.dRy}` : '-',
            errPx: row.tile ? round(errorOf(row), 2) : null,
            residPx: row.tile ? `${round(row.residX, 1)},${round(row.residY, 1)}` : '-',
            edge: row.tile
                ? !(row.fracX > EDGE_BAND && row.fracX < 1 - EDGE_BAND
                    && row.fracY > EDGE_BAND && row.fracY < 1 - EDGE_BAND)
                : false,
        })), ['fx', 'fy', 'screen', 'helperTile', 'cameraTile', 'dTiles', 'errPx', 'residPx', 'edge']);

        expect(judged.length >= 12,
            `${label}: enough samples land on the map away from a tile edge to judge`,
            { judged: judged.length, onMap: onMap.length, of: samples.length });
        expect(judged.every((row) => row.dRx === 0 && row.dRy === 0),
            `${label}: the pointer resolves to the tile the camera draws under it, edges included`,
            { maxErrPx: round(errorOf(worst), 3), worstAt: `${worst.fx},${worst.fy}`,
                offBy: `${worst.dRx},${worst.dRy}` });
        // Half a tile is 30 x zoom logical px across and 15 x zoom down; a
        // residual past that would mean the forward map and the inverse
        // disagree even where they pick the same tile.
        expect(maxResidX <= 30 * applied + 1 && maxResidY <= 15 * applied + 1,
            `${label}: the picked tile centre stays within half a tile of the pointer`,
            { maxResidX: round(maxResidX, 2), maxResidY: round(maxResidY, 2),
                bound: `${round(30 * applied + 1, 1)},${round(15 * applied + 1, 1)}` });

        // The other direction: the helper's forward map against the camera's.
        const forward = await page.evaluate(forwardProbe, forwardWanted);
        const forwardWorst = Math.max(...forward.map((row) => Math.hypot(row.dx, row.dy)));
        log(`  ${label}: forward map (tile centre) vs the camera projection,`
            + ` worst ${round(forwardWorst, 3)} logical px over ${forward.length} tiles`);
        expect(forwardWorst <= 1,
            `${label}: the helper draws a tile centre where the camera projects it`,
            { worstPx: round(forwardWorst, 3),
                rows: forward.map((row) => `${row.tile.rx},${row.tile.ry}:${round(Math.hypot(row.dx, row.dy), 2)}`) });

        // --- AC-3 + AC-6: scrolling ----------------------------------------
        await caption(page, `AC-3/AC-6: ${SCROLL_STEPS} scroll steps\n${label}: stored vs drawn pan, static sprite phase`);
        // Scroll TOWARDS the cast, so the run cannot end with a participant off
        // screen: screen x = (world - pan) x zoom + centre, so raising the pan
        // moves the scene left, i.e. brings a cast sitting right of the centre
        // back to it. Near a map edge `panTo` is clamped and the cast can start
        // several hundred pixels off centre (measured: 670 px at zoom 1), which
        // is exactly when scrolling the other way pushes it out.
        //
        // The chosen sign is flipped when that side of the pan limits has less
        // room than the run needs -- a scroll that sits on a clamp measures
        // nothing.
        const centre = { x: state.viewport.x + state.viewport.width / 2, y: state.viewport.y + state.viewport.height / 2 };
        const castCentre = {
            x: visible.reduce((sum, row) => sum + row.screen.x, 0) / visible.length,
            y: visible.reduce((sum, row) => sum + row.screen.y, 0) / visible.length,
        };
        const travel = SCROLL_STEPS * SCROLL_UNITS;
        // The off-grid nudge below happens AFTER this pick and moves the pan by
        // up to PAN_NUDGE on the axis, in either sign (it retries the opposite
        // sign when a limit clamps it back on-grid). Reserving that room here
        // keeps the last scroll step off the clamp: without it a `room` in
        // [travel, travel + nudge) picks a direction that then runs out, the
        // run ends on the pan limit, and if that limit happens to be on-grid it
        // fails the vacuity guard for a reason unrelated to the code under test.
        const pick = (offset, pan, min, size, nudge) => {
            const wanted = offset >= 0 ? 1 : -1;
            const room = wanted > 0 ? min + size - pan : pan - min;
            return room >= travel + Math.abs(nudge) ? wanted : -wanted;
        };
        const direction = {
            x: pick(castCentre.x - centre.x, state.pan.x, state.limits.x, state.limits.width, PAN_NUDGE.x),
            y: pick(castCentre.y - centre.y, state.pan.y, state.limits.y, state.limits.height, PAN_NUDGE.y),
        };
        // Diagonal steps alone would prove less than they look: a 30-unit pan on
        // both axes at once is an exact whole-tile step of the iso lattice, so
        // every sample below lands at the same fractional position inside its
        // tile as before the scroll (measured: identical residuals to the digit).
        // Every other step is therefore cardinal -- 30 units in x is HALF a tile
        // across -- so the run really visits a second phase.
        const stepDirections = Array.from({ length: SCROLL_STEPS }, (_, index) =>
            (index % 2 === 0
                ? { ...direction }
                : (index % 4 === 1
                    ? { x: direction.x, y: 0 }
                    : { x: 0, y: direction.y })));
        // Off the device grid first, so the snap is doing something at every row
        // below; +0.37 / +0.23 pan units survive the 30-unit scroll steps
        // unchanged, so the whole sequence is measured off-grid.
        const nudged = await nudgePanOffGrid(page, PAN_NUDGE);
        await page.waitForTimeout(STEP_SETTLE_MS);
        log(`  ${label}: pan nudged off the device grid to`
            + ` ${round(nudged.pan.x, 3)},${round(nudged.pan.y, 3)}`
            + ` (retried ${nudged.retried.x},${nudged.retried.y};`
            + ` off grid by ${round(nudged.offGrid.x, 4)},${round(nudged.offGrid.y, 4)} device px)`);
        const before = await page.evaluate(panPhaseProbe, 'anchorTank');
        const steps = [before];
        for (const step of stepDirections) {
            await scrollStep(page, step);
            await page.waitForTimeout(STEP_SETTLE_MS);
            steps.push(await page.evaluate(panPhaseProbe, 'anchorTank'));
        }
        const offGrid = (value) => Math.abs(value - Math.round(value));
        const rows = steps.map((step, index) => {
            const snap = step.zoom * step.ratio;
            const deviceX = step.screen.x * step.ratio;
            const deviceY = step.screen.y * step.ratio;
            const previous = index ? steps[index - 1] : null;
            return {
                step: index,
                dir: index ? `${stepDirections[index - 1].x},${stepDirections[index - 1].y}` : 'start',
                tick: step.tick,
                pan: `${round(step.pan.x, 3)},${round(step.pan.y, 3)}`,
                // Read back off camera.position, not from getSnappedPan().
                drawnPan: `${round(step.drawn.x, 3)},${round(step.drawn.y, 3)}`,
                // AC-3: the difference between the STORED pan and the pan the
                // camera was DRAWN with, in DEVICE pixels.
                panDiffDeviceX: round((step.pan.x - step.drawn.x) * snap, 4),
                panDiffDeviceY: round((step.pan.y - step.drawn.y) * snap, 4),
                // Was the STORED pan off the device grid, i.e. did the snap have
                // anything to do on this row? Zero here makes the row vacuous.
                storedOffGridX: round(Math.abs(step.pan.x * snap - Math.round(step.pan.x * snap)), 6),
                storedOffGridY: round(Math.abs(step.pan.y * snap - Math.round(step.pan.y * snap)), 6),
                // Is the drawn pan on the device-pixel grid at all? This is the
                // number that goes non-zero the moment the camera stops snapping.
                drawnOffGridX: round(offGrid(step.drawn.x * snap - step.centre.x), 6),
                drawnOffGridY: round(offGrid(step.drawn.y * snap - step.centre.y), 6),
                // And does the pan the pointer inverse maps with (getSnappedPan)
                // equal the pan the camera drew with?
                helperOffDeviceX: round((step.snapped.x - step.drawn.x) * snap, 6),
                helperOffDeviceY: round((step.snapped.y - step.drawn.y) * snap, 6),
                spriteDeviceX: round(deviceX, 3),
                spriteDeviceY: round(deviceY, 3),
                // AC-6: the sub-device-pixel sampling phase of a static sprite.
                phaseX: round(frac(deviceX), 4),
                phaseY: round(frac(deviceY), 4),
                dPhaseX: previous
                    ? round(Math.abs(frac(deviceX) - frac(previous.screen.x * previous.ratio)), 4) : null,
                dPhaseY: previous
                    ? round(Math.abs(frac(deviceY) - frac(previous.screen.y * previous.ratio)), 4) : null,
                worldMoved: previous
                    ? round(Math.hypot(step.world.x - previous.world.x, step.world.z - previous.world.z), 3) : 0,
            };
        });
        table(`  ${label}: ${SCROLL_STEPS} scroll steps of ${SCROLL_UNITS} pan units, towards ${direction.x},${direction.y}`,
            rows, ['step', 'dir', 'tick', 'pan', 'drawnPan', 'panDiffDeviceX', 'panDiffDeviceY',
                'storedOffGridX', 'storedOffGridY', 'drawnOffGridX', 'drawnOffGridY',
                'helperOffDeviceX', 'helperOffDeviceY',
                'spriteDeviceX', 'spriteDeviceY', 'phaseX', 'phaseY', 'dPhaseX', 'dPhaseY', 'worldMoved']);
        const last = steps.at(-1);
        const moved = Math.hypot(last.pan.x - before.pan.x, last.pan.y - before.pan.y);
        const seconds = (SCROLL_STEPS * STEP_SETTLE_MS) / 1000;
        log(`  ${label}: the camera moved ${round(moved, 2)} pan units over ${SCROLL_STEPS} steps`
            + ` / ${last.tick - before.tick} ticks / ~${seconds}s at game speed ${config.gameSpeed}`);

        const maxSnapX = Math.max(...rows.map((row) => Math.abs(row.panDiffDeviceX)));
        const maxSnapY = Math.max(...rows.map((row) => Math.abs(row.panDiffDeviceY)));
        const maxOffGrid = Math.max(...rows.map((row) => Math.max(row.drawnOffGridX, row.drawnOffGridY)));
        const maxHelperOff = Math.max(...rows.map((row) =>
            Math.max(Math.abs(row.helperOffDeviceX), Math.abs(row.helperOffDeviceY))));
        // A row whose STORED pan was already on the device grid proves nothing
        // about the snap -- the drawn pan equals it either way. The nudge above
        // is what keeps that from happening silently, and this counts it.
        const offGridRows = rows.filter((row) =>
            row.storedOffGridX > DEVICE_GRID_BOUND && row.storedOffGridY > DEVICE_GRID_BOUND).length;
        // A phase is circular: 0.99 and 0.01 are 0.02 apart, not 0.98.
        const phases = rows.filter((row) => row.dPhaseX !== null);
        const maxPhaseX = Math.max(...phases.map((row) => Math.min(row.dPhaseX, 1 - row.dPhaseX)));
        const maxPhaseY = Math.max(...phases.map((row) => Math.min(row.dPhaseY, 1 - row.dPhaseY)));
        snapRows.push({
            config: label, steps: SCROLL_STEPS, panUnitsMoved: round(moved, 2),
            ticks: last.tick - before.tick, seconds,
            maxPanDiffDeviceX: round(maxSnapX, 4), maxPanDiffDeviceY: round(maxSnapY, 4),
            storedRowsOffGrid: `${offGridRows}/${rows.length}`,
            maxDrawnOffGrid: round(maxOffGrid, 6),
            maxHelperOffDevice: round(maxHelperOff, 6),
        });
        phaseRows.push({
            config: label,
            phaseXfirst: rows[0].phaseX, phaseXlast: rows.at(-1).phaseX,
            phaseYfirst: rows[0].phaseY, phaseYlast: rows.at(-1).phaseY,
            maxDPhaseX: round(maxPhaseX, 4), maxDPhaseY: round(maxPhaseY, 4),
            verdict: maxPhaseX <= PHASE_BOUND && maxPhaseY <= PHASE_BOUND ? 'constant' : 'sliding',
        });

        section(`${label}: what the scroll showed`);
        expect(moved > 0, `${label}: the scroll steps really moved the camera`,
            { panUnitsMoved: round(moved, 2), direction });
        // AC-3, three claims, all against the pan read off the camera:
        //  * the rows were measured somewhere the snap actually moves the pan,
        //  * the camera draws on whole device pixels,
        //  * and the pan the pointer inverse maps with is that same drawn pan.
        expect(offGridRows === rows.length,
            `${label}: every AC-3 row was measured at a stored pan that is off the device grid on both axes`,
            { offGridRows, rows: rows.length,
                storedOffGrid: rows.map((row) => `${row.storedOffGridX},${row.storedOffGridY}`) });
        expect(maxSnapX <= SNAP_BOUND && maxSnapY <= SNAP_BOUND,
            `${label}: the drawn pan is within half a device pixel of the stored pan (AC-3)`,
            { maxPanDiffDeviceX: round(maxSnapX, 4), maxPanDiffDeviceY: round(maxSnapY, 4) });
        expect(maxOffGrid <= DEVICE_GRID_BOUND,
            `${label}: the tile lattice is drawn on whole device pixels (AC-3)`,
            { maxDrawnOffGrid: round(maxOffGrid, 6), bound: DEVICE_GRID_BOUND });
        expect(maxHelperOff <= DEVICE_GRID_BOUND,
            `${label}: getSnappedPan() is the pan the camera was drawn with (AC-3)`,
            { maxHelperOffDevice: round(maxHelperOff, 6), bound: DEVICE_GRID_BOUND });
        expect(rows.every((row) => row.worldMoved === 0),
            `${label}: the sprite AC-6 reads on stayed still in the world`,
            { moved: rows.map((row) => row.worldMoved) });
        expect(maxPhaseX <= PHASE_BOUND && maxPhaseY <= PHASE_BOUND,
            `${label}: the static sprite keeps its sub-device-pixel sampling phase while scrolling (AC-6)`,
            { maxDPhaseX: round(maxPhaseX, 4), maxDPhaseY: round(maxPhaseY, 4), bound: PHASE_BOUND });

        // The pan is now wherever the scroll left it. AC-4 again, from there.
        const after = await page.evaluate(roundTripProbe,
            [SAMPLE_FX, SAMPLE_FY, LEPTONS_PER_TILE, WORLD_Y_PER_LEVEL]);
        const afterOnMap = after.filter((row) => row.tile);
        const afterJudged = afterOnMap.filter((row) =>
            row.fracX > EDGE_BAND && row.fracX < 1 - EDGE_BAND
            && row.fracY > EDGE_BAND && row.fracY < 1 - EDGE_BAND);
        const afterWorst = afterJudged.reduce((a, b) => (errorOf(b) > errorOf(a) ? b : a), afterJudged[0]);
        roundTripRows.push({
            config: label, when: 'after the scroll',
            samples: after.length, onMap: afterOnMap.length, judged: afterJudged.length,
            offMap: after.length - afterOnMap.length,
            maxErrPx: afterJudged.length ? round(errorOf(afterWorst), 3) : null,
            worstAt: afterJudged.length ? `${afterWorst.fx},${afterWorst.fy}` : null,
            worstTiles: afterJudged.length ? `${afterWorst.dRx},${afterWorst.dRy}` : null,
            maxResidX: round(Math.max(...afterOnMap.map((row) => Math.abs(row.residX))), 2),
            maxResidY: round(Math.max(...afterOnMap.map((row) => Math.abs(row.residY))), 2),
        });
        expect(afterJudged.length >= 12 && afterJudged.every((row) => row.dRx === 0 && row.dRy === 0),
            `${label}: the mapping still holds at the pan the scroll left behind (AC-4)`,
            { judged: afterJudged.length,
                maxErrPx: afterJudged.length ? round(errorOf(afterWorst), 3) : null });

        const stillVisible = await castOnScreen(page);
        expect(stillVisible.every((row) => row.inside),
            `${label}: every participant is still inside the world viewport after the scroll`,
            { outside: stillVisible.filter((row) => !row.inside).map((row) => row.key) });
    }

    await caption(page, 'scroll-pointer-drift: done\nAC-3 pan snap, AC-4 round trip, AC-5 texels, AC-6 phase');
    section('what the probe measured');
    table('  AC-5: texels per device pixel', texelRows,
        ['config', 'zoom', 'ratio', 'texelPerDevicePx', 'offWhole', 'latticeStepDevicePx', 'latticeOffWhole']);
    table('  AC-3: stored pan vs the pan read off the camera, in device pixels', snapRows,
        ['config', 'steps', 'panUnitsMoved', 'ticks', 'seconds', 'maxPanDiffDeviceX', 'maxPanDiffDeviceY',
            'storedRowsOffGrid', 'maxDrawnOffGrid', 'maxHelperOffDevice']);
    // A phase is circular, and it is read off a float: 0.9999 printed as 1 is
    // the same phase as 0, which is why the verdict uses min(d, 1 - d).
    table('  AC-6: static sprite sampling phase across the scroll (phase 1 == phase 0)', phaseRows,
        ['config', 'phaseXfirst', 'phaseXlast', 'phaseYfirst', 'phaseYlast', 'maxDPhaseX', 'maxDPhaseY', 'verdict']);
    table('  AC-4: pointer -> tile round trip, logical pixels', roundTripRows,
        ['config', 'when', 'samples', 'onMap', 'judged', 'offMap', 'maxErrPx', 'worstAt', 'worstTiles', 'maxResidX', 'maxResidY']);
}
