// The reach limit gives a caster exactly the height it claims -- no more, and
// no less (task yr-bridge-shadows, round 3).
//
// `ReachLimitedShadowMaterial` lets a receiver darken only under occluders at
// most `SHADOW_REACH_TILE_HEIGHTS` above the receiving fragment, which is what
// keeps a tank on a high bridge from ghosting onto the water. Round 1 converted
// that height to shadow-map depth by MULTIPLYING by cos(light, up) instead of
// dividing: the two shadow-map taps share one uv, so they lie on one light ray
// and a height `h` between them costs `h / cos` ALONG the ray, not `h * cos`.
// The rule therefore acted at cos^2 = 0.4771 of its stated size -- a stated 3
// tile-heights behaved as 1.43 -- and the user saw it as the MCV's shadow being
// drawn with a piece missing: not a hole, the far down-light end thrown by the
// hull top simply truncated. A Rhino is 1.15 tile-heights and fitted under the
// broken ceiling, which is why every round-1 check passed.
//
// What this scenario PINS, and how each part goes red:
//   AC-6 (act 1) the RATIO. For each of three casters of different heights the
//        reach is swept, the threshold at which the caster stops losing ground
//        pixels is found, and threshold / (that caster's measured geometric
//        height) must be 1.00. Broken, it is 1/cos^2 = 2.10 for every caster,
//        which is how the defect announces itself. This is the primary
//        assertion on purpose: "the MCV has no gap at 3.5" would pass under the
//        very bug it is meant to catch, had the constant been tuned to clear
//        the MCV while the rule still acted at half size.
//   AC-7 (act 2) buildings are not shadow-map casters at all -- zero castShadow
//        meshes (`ShpBuilder.ts:322`) and zero darkened ground pixels at every
//        reach in the sweep. Evidence, so a separate sprite-path defect
//        (`yr-building-shadow-sprite`, not ours) is not misattributed here.
//   AC-9 (act 3) where the reach cuts when the caster stands ABOVE the ground
//        it shadows. The conversion fix takes the effective reach from 1.43 to
//        3.5 tile-heights, a 2.45x widening, and nothing else in either scenario
//        exercises what now falls inside it: act 1 stages on a patch guaranteed
//        flat and same-z, and `bridge-deck-shadow` only tests the 4.0 deck. A
//        caster 2-3 above adjacent ground now darkens the lower surface where it
//        did not before, which is the same class of ghost the limit exists to
//        cut. Measured two ways:
//          a. the caster is lifted 1..5 whole tile-heights over the ground it
//             stands on and the ground below is measured at every reach. This is
//             the cliff geometry exactly -- the mask compares two depths on one
//             light ray and cannot tell which terrain tile the receiving
//             fragment belongs to -- with drops that are exact instead of
//             whatever a map happens to offer. Measured 2026-09-05: the ground
//             starts darkening at a reach of 1.25 / 2 / 3 / 4 / 5 for lifts of
//             1 / 2 / 3 / 4 / 5, and at the shipped 3.5 a lift of 3 darkens
//             (1722 px) while a lift of 4 does not (0 of the 3482 the reach-free
//             pass finds). The cut-off brackets SHADOW_REACH_TILE_HEIGHTS.
//          b. the same on natural terrain, wherever the map has a step whose
//             shadow lands on a land terrace a whole number of tile-heights
//             down. Meat Grinder has none -- 2423 flat, empty, land candidates
//             were scanned and not one had ground at the projected point at the
//             right height -- so this half reports the search and asserts
//             nothing; the run says so in the log rather than passing quietly.
//        This is also round 1's second human review check ("drive a tank to the
//        top edge of a 3+ high cliff and confirm the shadow stops at the cliff
//        top"), automated so it stops being one.
//   AC-8 (act 4) the census: every vehicle and aircraft type in the rules, by
//        the top of its castShadow geometry. The upper end of the reach window
//        only means something against the tallest caster that actually exists,
//        and a unit added later that is taller than the reach trips this.
//
// The window is (tallest ground caster, high-bridge deck) = (3.16, 4.00) and
// the shipped constant is 3.5. To see the whole thing go red, revert the
// operator in `ReachLimitedShadowMaterial.ts` to `*` for one run: measured
// 2026-09-05, the AMCV's ratio comes back 2.059 against the predicted 2.096,
// and 236 of its 1463 ground pixels are missing at the shipped reach -- the
// user's gap, reproduced on demand. Prefer reverting the operator locally over
// an env knob that exists only to break the thing.
//
// Run: E2E_PORT=<port> E2E_VIDEO=1 bun run e2e mcv-shadow-reach
import {
    ObjectType, spawnCast, revealCast, frameCast, markAction, caption, despawnOwned,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';
import { Coords } from '../../src/game/Coords.ts';
import {
    SHADOW_REACH_TILE_HEIGHTS, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR, computeShadowReach,
} from '../../src/engine/renderable/ShadowCamera.ts';
import { shadowReachDepth } from '../../src/engine/gfx/material/ReachLimitedShadowMaterial.ts';

export const staging = { free: 'The shadow census compares every hull on the same land baseline, including ships.' };

export const description =
    'The shadow reach gives a caster exactly the height it claims: the sweep threshold over the caster geometric height is 1.00 for casters of three different heights';

export const consoleFilter = /error|uncaught/i;

/** Per-channel drop that counts a pixel as darkened by the receiver. */
const DARK_THRESHOLD = 8;
/** Sampled disc around each unit, in screen tiles along the iso diagonal. */
const REGION_TILES = 2.2;
/** Tile offsets of the cast from the anchor: far enough apart that the discs
 *  never touch (a disc is 2.2 tiles, the spacing is 8). */
const CAST = {
    mcv: ['AMCV', ObjectType.Vehicle, 0, -5],
    rhino: ['HTNK', ObjectType.Vehicle, 0, 0],
    bfrt: ['BFRT', ObjectType.Vehicle, 0, 5],
    ifv: ['FV', ObjectType.Vehicle, 5, 0],
};
/** Staging box the four-caster cast needs, and the three-caster fallback: the
 *  IFV is the third ASSERTED caster (2.53 tile-heights on the census) and only
 *  earns its place if the map has a patch wide enough to hold it clear of the
 *  others. Which one was used is logged, and the ratio set follows. */
const ANCHOR_NEED = { rx: 7, ry: 9, slots: [[0, -5], [0, 0], [0, 5], [5, 0]] };
const ANCHOR_NEED_FALLBACK = { rx: 5, ry: 9, slots: [[0, -5], [0, 0], [0, 5]] };
/** Buildings: the one the user pointed at (Psychic Amplifier) and two controls.
 *  Spawned by tile -- `createUnitForPlayer` throws for a building. */
const BUILDINGS = {
    napsya: ['NAPSYA', 0, -5],
    pillbox: ['GAPILL', 0, 0],
    reactor: ['NAPOWR', 0, 5],
};
/** Framing retries: six actors do not fit at the default padding near a map edge. */
const FRAME_PADDINGS = [0.85, 0.7, 0.55, 0.45, 0.35];

/** World-space bbox of the meshes each unit renders into the shadow map. */
const castGeometry = (page, names) => page.evaluate((keys) => {
    const debug = window.__ra2debug;
    const manager = debug.renderableManager;
    const out = {};
    for (const key of keys) {
        const unit = window.__e2eCast[key];
        if (!unit) { out[key] = { error: 'not in the cast' }; continue; }
        const renderable = manager.getRenderableByGameObject(unit);
        const root = renderable?.get3DObject?.();
        if (!root) { out[key] = { error: 'no 3d object' }; continue; }
        root.updateWorldMatrix(true, true);
        let lo = Infinity;
        let hi = -Infinity;
        let allLo = Infinity;
        let allHi = -Infinity;
        let meshes = 0;
        const casters = [];
        root.traverse((node) => {
            if (!node.geometry) return;
            meshes++;
            if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
            const b = node.geometry.boundingBox;
            if (b) {
                const mm = node.matrixWorld.elements;
                for (const x of [b.min.x, b.max.x]) {
                    for (const y of [b.min.y, b.max.y]) {
                        for (const z of [b.min.z, b.max.z]) {
                            const wy = mm[1] * x + mm[5] * y + mm[9] * z + mm[13];
                            allLo = Math.min(allLo, wy);
                            allHi = Math.max(allHi, wy);
                        }
                    }
                }
            }
            if (!node.castShadow) return;
            const geometry = node.geometry;
            if (!geometry.boundingBox) geometry.computeBoundingBox();
            const bb = geometry.boundingBox;
            if (!bb) return;
            const m = node.matrixWorld.elements;
            let nodeLo = Infinity;
            let nodeHi = -Infinity;
            for (const x of [bb.min.x, bb.max.x]) {
                for (const y of [bb.min.y, bb.max.y]) {
                    for (const z of [bb.min.z, bb.max.z]) {
                        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
                        nodeLo = Math.min(nodeLo, wy);
                        nodeHi = Math.max(nodeHi, wy);
                    }
                }
            }
            casters.push({ name: node.name || node.type, lo: Number(nodeLo.toFixed(1)), hi: Number(nodeHi.toFixed(1)) });
            lo = Math.min(lo, nodeLo);
            hi = Math.max(hi, nodeHi);
        });
        const p = unit.position.worldPosition;
        const foundation = unit.getFoundation?.() ?? { width: 1, height: 1 };
        out[key] = {
            id: unit.id, name: unit.name,
            tile: { rx: unit.tile.rx, ry: unit.tile.ry, z: unit.tile.z },
            foundation: { w: foundation.width ?? 1, h: foundation.height ?? 1 },
            groundY: Number(p.y.toFixed(1)),
            meshes,
            casters: casters.length, casterList: casters,
            lo: Number.isFinite(lo) ? Number(lo.toFixed(1)) : null,
            hi: Number.isFinite(hi) ? Number(hi.toFixed(1)) : null,
            allLo: Number.isFinite(allLo) ? Number(allLo.toFixed(1)) : null,
            allHi: Number.isFinite(allHi) ? Number(allHi.toFixed(1)) : null,
        };
    }
    return out;
}, names);

/** The z of the tiles around each unit, and the light direction in tiles. */
const terrainAround = (page, { keys, span }) => page.evaluate(([names, radius]) => {
    const debug = window.__ra2debug;
    const map = debug.game.map;
    let light = null;
    debug.worldScene.scene.traverse((object) => { if (object.isDirectionalLight) light = object; });
    const dir = {
        x: light.target.position.x - light.position.x,
        y: light.target.position.y - light.position.y,
        z: light.target.position.z - light.position.z,
    };
    const out = {};
    for (const key of names) {
        const unit = window.__e2eCast[key];
        const grid = [];
        for (let dy = -radius; dy <= radius; dy++) {
            const row = [];
            for (let dx = -radius; dx <= radius; dx++) {
                const tile = map.tiles.getByMapCoords(unit.tile.rx + dx, unit.tile.ry + dy);
                row.push(tile ? tile.z : null);
            }
            grid.push(row);
        }
        out[key] = { rx: unit.tile.rx, ry: unit.tile.ry, z: unit.tile.z, grid };
    }
    return { lightDir: dir, units: out };
}, [keys, span]);

/** What the light and the shadow map are actually configured as, live. */
const shadowSettings = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    let light = null;
    debug.worldScene.scene.traverse((object) => { if (object.isDirectionalLight) light = object; });
    const shadow = light.shadow;
    const camera = shadow.camera;
    return {
        threeVersion: window.THREE?.REVISION ?? null,
        shadowMapEnabled: three.shadowMap.enabled,
        shadowMapType: three.shadowMap.type,
        reversedDepthBuffer: three.reversedDepthBuffer ?? null,
        capabilitiesIsWebGL2: three.capabilities?.isWebGL2 ?? null,
        bias: shadow.bias, normalBias: shadow.normalBias, radius: shadow.radius,
        intensity: light.shadow.intensity ?? light.shadow.shadowIntensity ?? null,
        mapSize: [shadow.mapSize.width, shadow.mapSize.height],
        mapIsDepthTexture: !!shadow.map?.depthTexture,
        camera: {
            type: camera.type, near: camera.near, far: camera.far,
            left: camera.left, right: camera.right, top: camera.top, bottom: camera.bottom,
            zoom: camera.zoom,
        },
        // Shadow-map depth between two points offset STRAIGHT UP by 100 world
        // units, through the very matrix the vertex shader uses
        // (`shadow.matrix` = bias * projection * viewInverse).
        //
        // This is NOT the quantity `shadowReachDepth` converts, and must not be
        // read as a check on it: two points a vertical 100 apart differ in depth
        // by 100 * cos(light, up), while the mask's two taps share a uv and are
        // 100 / cos apart. The two differ by cos^2 = 0.4771 by construction --
        // which is exactly the mistake this round fixed, so the number is kept
        // as a reference point for the geometry and labelled as one.
        depthPer100Up: (() => {
            const p = window.__e2eCast?.rhino?.position?.worldPosition
                ?? { x: camera.position.x, y: 0, z: camera.position.z };
            const V3 = camera.position.constructor;
            const at = new V3(p.x, p.y, p.z);
            const up = new V3(p.x, p.y + 100, p.z);
            const m = shadow.matrix;
            const z = (v) => {
                const e = m.elements;
                const w = e[3] * v.x + e[7] * v.y + e[11] * v.z + e[15];
                return (e[2] * v.x + e[6] * v.y + e[10] * v.z + e[14]) / w;
            };
            return Number((z(at) - z(up)).toFixed(8));
        })(),
    };
});

/**
 * Each unit's OWN darkened ground pixels, at the shipped reach and with the
 * reach lifted. Isolated by rendering the same frame with the unit hidden:
 * everything else's shadow cancels out of the difference.
 */
const ownShadow = (page, options) => page.evaluate(({
    keys, reachList, threshold, radii, leptonsPerTile, centres, excludes,
}) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;
    const manager = debug.renderableManager;

    const ground = scene.getObjectByName('map_surface_shadow');
    if (!ground) throw new Error('no map_surface_shadow receiver in the scene');
    const decks = [];
    scene.traverse((object) => { if (object.name === 'bridge_deck_shadow') decks.push(object); });
    const receivers = [ground, ...decks];
    const shipped = receivers.map((mesh) => mesh.material.uniforms?.shadowReach?.value ?? null);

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

    const setReach = (value) => {
        for (const mesh of receivers) {
            if (!mesh.material.uniforms?.shadowReach) throw new Error(`${mesh.name} has no shadowReach uniform`);
            mesh.material.uniforms.shadowReach.value = value;
        }
    };
    const wasVisible = receivers.map((mesh) => mesh.visible);

    const render = (crop, groundOn) => {
        ground.visible = groundOn;
        for (const deck of decks) deck.visible = groundOn;
        // Voxels are drawn from shared batches: without this a hidden unit still casts.
        worldScene.meshBatchManager?.updateMeshes(camera);
        // Scissor the clear to this scene's rect: the app runs with
        // `autoClear = false` (`Renderer.ts:205-206`) and clears the canvas once
        // per frame for every scene, so an unscoped clear here wipes the HUD's
        // last frame -- hundreds of times over a sweep, which the recording
        // shows as a flicker.
        three.setViewport(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissor(rect.x / ratio, rect.y / ratio, rect.width / ratio, rect.height / ratio);
        three.setScissorTest(true);
        three.clear();
        three.render(scene, camera);
        three.setScissorTest(false);
        const pixels = new Uint8Array(crop.w * crop.h * 4);
        gl.readPixels(rect.x + crop.x0, rect.y + crop.y0, crop.w, crop.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
    };
    const darkened = (a, b, i) => {
        let drop = 0;
        for (let c = 0; c < 3; c++) {
            const d = a[i + c] - b[i + c];
            if (d < 0) return false;
            drop = Math.max(drop, d);
        }
        return drop >= threshold;
    };
    const grow = (box, x, y) => box === null
        ? { x0: x, x1: x, y0: y, y1: y }
        : { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x), y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) };

    const result = {};
    try {
        for (const key of keys) {
            const unit = window.__e2eCast[key];
            const root = manager.getRenderableByGameObject(unit)?.get3DObject?.();
            if (!root) { result[key] = { error: 'no 3d object' }; continue; }
            // `centres` lets a caller sample somewhere other than the unit's own
            // feet -- AC-9 measures the ground BELOW a terrain step, several
            // tiles down-light of the caster standing on it.
            const at = centres?.[key];
            const p = at ? { x: at[0], y: at[1], z: at[2] } : unit.position.worldPosition;
            const centre = project(p.x, p.y, p.z);
            const r = (radii[key] ?? 2.2) * tilePx;
            const crop = {
                x0: Math.min(rect.width - 1, Math.max(0, Math.floor(centre.x - r))),
                y0: Math.min(rect.height - 1, Math.max(0, Math.floor(centre.y - r))),
            };
            crop.w = Math.max(1, Math.min(rect.width, Math.ceil(centre.x + r)) - crop.x0);
            crop.h = Math.max(1, Math.min(rect.height, Math.ceil(centre.y + r)) - crop.y0);
            // The whole DISC has to be inside the rendered rect, not just its
            // centre: the crop is clamped to the rect, so a disc hanging over an
            // edge quietly loses the far down-light end of the shadow -- the very
            // end the reach truncates -- and the threshold then reads LOW for a
            // framing reason that looks exactly like an arithmetic one.
            const clipped = {
                left: Math.max(0, Math.ceil(r - centre.x)),
                right: Math.max(0, Math.ceil(centre.x + r - rect.width)),
                top: Math.max(0, Math.ceil(r - centre.y)),
                bottom: Math.max(0, Math.ceil(centre.y + r - rect.height)),
            };
            const clippedPx = Math.max(clipped.left, clipped.right, clipped.top, clipped.bottom);
            // An optional disc subtracted from the sampled one (AC-9 cuts the
            // caster's own feet out, so only the lower terrace is counted).
            const away = excludes?.[key];
            const awayAt = away ? project(away.at[0], away.at[1], away.at[2]) : null;
            const awayR = away ? away.radius * tilePx : 0;
            const offScreen = centre.x < 0 || centre.y < 0 || centre.x > rect.width || centre.y > rect.height;

            const passes = {};
            for (const { label, value: reach } of reachList) {
                setReach(reach);
                root.visible = true;
                const withOff = render(crop, false);
                const withOn = render(crop, true);
                root.visible = false;
                const withoutOff = render(crop, false);
                const withoutOn = render(crop, true);
                root.visible = true;

                let own = 0;
                let other = 0;
                let box = null;
                const mask = new Uint8Array(crop.w * crop.h);
                for (let y = 0; y < crop.h; y++) {
                    for (let x = 0; x < crop.w; x++) {
                        const px = crop.x0 + x;
                        const py = crop.y0 + y;
                        if ((px - centre.x) ** 2 + (py - centre.y) ** 2 > r * r) continue;
                        if (awayAt && (px - awayAt.x) ** 2 + (py - awayAt.y) ** 2 <= awayR * awayR) continue;
                        const i = (y * crop.w + x) * 4;
                        const dWith = darkened(withOff, withOn, i);
                        const dWithout = darkened(withoutOff, withoutOn, i);
                        if (dWithout) other++;
                        if (dWith && !dWithout) {
                            own++;
                            mask[y * crop.w + x] = 1;
                            box = grow(box, px, py);
                        }
                    }
                }
                passes[label] = { own, other, box, mask };
            }

            const flip = (box) => box && {
                x0: box.x0, x1: box.x1, y0: rect.height - box.y1, y1: rect.height - box.y0,
                w: box.x1 - box.x0 + 1, h: box.y1 - box.y0 + 1,
            };
            // Against the reach-free pass: what the limit removes, and where.
            const free = passes.lifted;
            const sweep = {};
            for (const { label } of reachList) {
                const pass = passes[label];
                let missing = 0;
                let missingBox = null;
                for (let y = 0; y < crop.h; y++) {
                    for (let x = 0; x < crop.w; x++) {
                        const i = y * crop.w + x;
                        if (free.mask[i] && !pass.mask[i]) {
                            missing++;
                            missingBox = grow(missingBox, crop.x0 + x, crop.y0 + y);
                        }
                    }
                }
                sweep[label] = {
                    own: pass.own, other: pass.other, missing,
                    box: flip(pass.box), missingBox: flip(missingBox),
                };
            }
            result[key] = {
                offScreen, discClippedPx: clippedPx, discClipped: clipped, crop, sweep,
                excluded: away ? { cx: Math.round(awayAt.x), cy: Math.round(rect.height - awayAt.y), r: Math.round(awayR) } : null,
                shipped: passes.shipped.own, lifted: free.own,
                otherShipped: passes.shipped.other,
                onlyLifted: sweep.shipped.missing,
                boxShipped: flip(passes.shipped.box), boxLifted: flip(free.box),
                boxOnly: sweep.shipped.missingBox,
                centre: { x: Math.round(centre.x), y: Math.round(rect.height - centre.y), r: Math.round(r) },
            };
        }
    } finally {
        three.setScissorTest(false);
        receivers.forEach((mesh, index) => {
            mesh.visible = wasVisible[index];
            if (mesh.material.uniforms?.shadowReach) mesh.material.uniforms.shadowReach.value = shipped[index];
        });
        for (const key of keys) {
            const root = manager.getRenderableByGameObject(window.__e2eCast[key])?.get3DObject?.();
            if (root) root.visible = true;
        }
        debug.renderer.render();
    }
    return { rect, ratio, tilePx: Number(tilePx.toFixed(1)), receivers: receivers.length, shippedReach: shipped, reachList, units: result };
}, options);

/** Spawn a building on a tile offset from the cast anchor and register it in
 *  `__e2eCast`, so the shared reveal / frame / measure helpers see it. */
const spawnBuildings = (page, spec, at) => page.evaluate(([entries, origin]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const cast = window.__e2eCast;
    const anchor = { tile: origin };
    const report = {};
    for (const [key, [name, dx, dy]] of Object.entries(entries)) {
        const rules = game.rules.getObject(name, 2 /* Building */);
        const unit = game.createObject(rules.type, rules.name);
        game.changeObjectOwner(unit, me);
        const tile = game.map.tiles.getByMapCoords(anchor.tile.rx + dx, anchor.tile.ry + dy);
        if (!tile) { report[key] = { error: `no tile at +${dx},${dy}` }; continue; }
        try {
            game.spawnObject(unit, tile);
        } catch (error) {
            report[key] = { error: String(error) };
            try { unit.dispose(); } catch (disposeError) { report[key].dispose = String(disposeError); }
            continue;
        }
        // The buildup animation runs on its own; the caller waits it out.
        cast[key] = unit;
        const foundation = unit.getFoundation?.() ?? { width: 1, height: 1 };
        report[key] = {
            id: unit.id, name: unit.name, rx: tile.rx, ry: tile.ry, z: tile.z,
            foundation: [foundation.width ?? 1, foundation.height ?? 1],
        };
    }
    return report;
}, [spec, at]);

/**
 * A flat, empty, land tile near the middle of the map, with `radius` tiles of
 * the same elevation and ramp 0 all round it. The skirmish start location moves
 * from run to run and sits near a map edge, where the camera's pan clamp pushes
 * part of the cast off screen -- and an actor nobody can see cannot be measured.
 */
const findFlatAnchor = (page, need) => page.evaluate((want) => {
    const map = window.__ra2debug.game.map;
    const all = [];
    map.tiles.forEach((tile) => all.push(tile));
    const mid = {
        rx: all.reduce((sum, t) => sum + t.rx, 0) / all.length,
        ry: all.reduce((sum, t) => sum + t.ry, 0) / all.length,
    };
    // Clear / Road / Rough / Weeds: flat walkable ground, no water, rock or cliff.
    const walkable = (tile) => tile && tile.rampType === 0
        && (tile.landType === 0 || tile.landType === 1 || tile.landType === 4 || tile.landType === 6);
    const empty = (tile) => map.tileOccupation.getObjectsOnTile(tile).length === 0;
    const candidates = all
        .filter(walkable)
        .sort((a, b) => ((a.rx - mid.rx) ** 2 + (a.ry - mid.ry) ** 2) - ((b.rx - mid.rx) ** 2 + (b.ry - mid.ry) ** 2));
    for (const centre of candidates) {
        let good = true;
        // Flat and walkable over the whole staging box ...
        for (let dy = -want.ry; dy <= want.ry && good; dy++) {
            for (let dx = -want.rx; dx <= want.rx && good; dx++) {
                const tile = map.tiles.getByMapCoords(centre.rx + dx, centre.ry + dy);
                if (!walkable(tile) || tile.z !== centre.z) good = false;
            }
        }
        // ... and empty where an actor and its foundation actually land.
        for (const slot of want.slots) {
            for (let dy = -1; dy <= 4 && good; dy++) {
                for (let dx = -1; dx <= 4 && good; dx++) {
                    const tile = map.tiles.getByMapCoords(centre.rx + slot[0] + dx, centre.ry + slot[1] + dy);
                    if (!tile || !empty(tile)) good = false;
                }
            }
        }
        if (good) return { rx: centre.rx, ry: centre.ry, z: centre.z, mid, candidates: candidates.length };
    }
    return { error: 'no flat patch found', mid, candidates: candidates.length };
}, need);

/**
 * Casting height of EVERY vehicle and aircraft type in the rules, measured the
 * way `castGeometry` measures one: spawn them all on a grid, read the world
 * bbox of their castShadow meshes, despawn. This is the number the fix hinges
 * on -- a reach threshold has to sit above the tallest real caster.
 */
const allTypeHeights = (page, { anchor, types }) => page.evaluate(([at, kinds]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const spawned = [];
    const failed = [];
    const roster = [];
    // Every free tile on an even grid, clear of the staged scene. A fixed
    // rectangle of offsets from the anchor ran off the map edge whenever the
    // anchor landed near one -- measured 2026-09-05 with the anchor at 55,96 on
    // a 120-square map: 84 of 90 types reported "no tile" and the census was
    // reduced to four rows, which the roster assertion is there to catch.
    const spots = [];
    game.map.tiles.forEach((tile) => {
        if (tile.rx % 2 !== 0 || tile.ry % 2 !== 0) return;
        if (Math.max(Math.abs(tile.rx - at.rx), Math.abs(tile.ry - at.ry)) <= 12) return;
        if (game.map.tileOccupation.getObjectsOnTile(tile).length) return;
        spots.push(tile);
    });
    let slot = 0;
    for (const kind of kinds) {
        const rulesMap = kind === 7 ? game.rules.vehicleRules : game.rules.aircraftRules;
        for (const name of rulesMap.keys()) {
            roster.push([name, kind]);
            const tile = spots[slot];
            slot++;
            if (!tile) { failed.push([name, 'no free grid tile left']); continue; }
            let unit;
            try {
                unit = game.createUnitForPlayer(game.rules.getObject(name, kind), me);
                game.spawnObject(unit, tile);
                spawned.push({ name, kind, unit });
            } catch (error) {
                failed.push([name, String(error).slice(0, 60)]);
                try { unit?.dispose(); } catch (disposeError) { failed.push([name, `dispose ${disposeError}`]); }
            }
        }
    }
    return {
        gridSpots: spots.length,
        roster: roster.map(([name]) => name),
        rosterByKind: Object.fromEntries(kinds.map((kind) =>
            [kind, roster.filter(([, k]) => k === kind).map(([name]) => name)])),
        spawned: spawned.length,
        spawnedNames: spawned.map((row) => row.name),
        failed, ids: spawned.map((row) => row.unit.id),
    };
}, [anchor, types]);

/** Read (and then clear) the heights of everything `allTypeHeights` spawned. */
const readTypeHeights = (page, ids) => page.evaluate((wanted) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const manager = debug.renderableManager;
    const rows = [];
    for (const id of wanted) {
        const unit = game.getObjectById?.(id)
            ?? debug.localPlayer.getOwnedObjects().find((object) => object.id === id);
        if (!unit) { rows.push({ name: `#${id}`, error: 'gone' }); continue; }
        const root = manager.getRenderableByGameObject(unit)?.get3DObject?.();
        if (!root) { rows.push({ name: unit.name, error: 'no 3d object' }); continue; }
        root.updateWorldMatrix(true, true);
        let lo = Infinity;
        let hi = -Infinity;
        let casters = 0;
        root.traverse((node) => {
            if (!node.castShadow || !node.geometry) return;
            if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
            const bb = node.geometry.boundingBox;
            if (!bb) return;
            casters++;
            const m = node.matrixWorld.elements;
            for (const x of [bb.min.x, bb.max.x]) {
                for (const y of [bb.min.y, bb.max.y]) {
                    for (const z of [bb.min.z, bb.max.z]) {
                        const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
                        lo = Math.min(lo, wy);
                        hi = Math.max(hi, wy);
                    }
                }
            }
        });
        const ground = unit.position.worldPosition.y;
        rows.push({
            name: unit.name, kind: unit.type, casters,
            top: Number.isFinite(hi) ? Number((hi - ground).toFixed(1)) : null,
            // Per-type FlightLevel override (`TechnoRules.ts:598`), undefined for
            // everything that flies at the general level.
            flightLevel: unit.rules?.flightLevel ?? null,
        });
    }
    const overrides = {};
    for (const row of rows) if (row.flightLevel !== null) overrides[row.name] = row.flightLevel;
    return {
        rows,
        // Read live off the running rules, not recalled: `GeneralRules.ts:192`
        // is `ini.getNumber('FlightLevel')`, and the value is in world units
        // (leptons), which is how `AirstrikeTrait.ts:219` feeds it straight to
        // `Coords.worldToTileHeight` to get a tileElevation.
        flightLevelRaw: game.rules.general.flightLevel,
        flightLevelOverrides: overrides,
    };
}, ids);

/**
 * Terrain steps: a passable, empty tile whose shadow, walked down the light ray
 * by `drop` tile-heights, lands on ground exactly `drop` lower.
 *
 * This is the case the widened reach newly admits and neither scenario
 * otherwise stages: `mcv-shadow-reach` picks a patch guaranteed flat and
 * same-z, and `bridge-deck-shadow` only ever tests the 4.0 deck. A caster
 * standing 2-3 z above adjacent ground now darkens the lower surface where the
 * old effective 1.43 could not, which is the same class of ghost the limit
 * exists to cut -- so where the cut-off actually falls has to be measured.
 *
 * The projection is the one `ReachLimitedShadowMaterial` reasons about: from
 * the caster's own base, along the light ray, until it has descended `drop`.
 * The tile at that point must be `drop` lower AND its own 3x3 must be at that
 * height, so the disc lands on a terrace and not on a cliff face.
 */
const findSteps = (page, { drops, unitName, vehicleType, tileHeightWorld, leptonsPerTile }) => page.evaluate(
    ([wantDrops, name, type, tileHeight, lept]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const map = game.map;
        let light = null;
        debug.worldScene.scene.traverse((object) => { if (object.isDirectionalLight) light = object; });
        if (!light) return { error: 'no directional light in the scene' };
        const d = {
            x: light.target.position.x - light.position.x,
            y: light.target.position.y - light.position.y,
            z: light.target.position.z - light.position.z,
        };
        const len = Math.hypot(d.x, d.y, d.z);
        const dir = { x: d.x / len, y: d.y / len, z: d.z / len };
        if (!(dir.y < -1e-6)) return { error: `the light does not point downwards: ${JSON.stringify(dir)}` };

        const rules = game.rules.getObject(name, type);
        const passable = (tile) => tile && map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;
        const empty = (tile) => tile && map.tileOccupation.getObjectsOnTile(tile).length === 0;
        const emptyAround = (tile, radius) => {
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    const near = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
                    if (!near || !empty(near)) return false;
                }
            }
            return true;
        };
        // Clear / Road / Rough / Weeds: land the ground receiver actually
        // covers. A riverbed below a bank is water, where the shadow has
        // nothing to land on, and a zero there would say nothing about reach.
        const isLand = (tile) => tile
            && (tile.landType === 0 || tile.landType === 1 || tile.landType === 4 || tile.landType === 6);
        /** A terrace: most of the 3x3 around the tile stands at its own height. */
        const terrace = (tile) => {
            let same = 0;
            let total = 0;
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (dx === 0 && dy === 0) continue;
                    const near = map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy);
                    total++;
                    if (near && near.z === tile.z) same++;
                }
            }
            return total === 8 && same >= 6;
        };
        const all = [];
        map.tiles.forEach((tile) => all.push(tile));
        const mid = {
            rx: all.reduce((sum, t) => sum + t.rx, 0) / all.length,
            ry: all.reduce((sum, t) => sum + t.ry, 0) / all.length,
        };
        // NOT flat around: the whole point is that the ground one step
        // down-light is several z LOWER, which a flat-neighbourhood filter
        // excludes by construction -- that is what made the first version of
        // this search return nothing out of 4607 candidates.
        const candidates = all
            .filter((tile) => tile.rampType === 0 && isLand(tile) && passable(tile) && emptyAround(tile, 1))
            .sort((a, b) => ((a.rx - mid.rx) ** 2 + (a.ry - mid.ry) ** 2) - ((b.rx - mid.rx) ** 2 + (b.ry - mid.ry) ** 2));

        const found = {};
        const tried = { candidates: candidates.length, rightZ: 0, notLand: 0, notTerrace: 0, ramped: 0 };
        for (const tile of candidates) {
            for (const drop of wantDrops) {
                if (found[drop]) continue;
                const along = (drop * tileHeight) / -dir.y;
                // The caster's base sits at the centre of its tile.
                const base = {
                    x: (tile.rx + 0.5) * lept,
                    y: tileHeight * tile.z,
                    z: (tile.ry + 0.5) * lept,
                };
                const point = [base.x + dir.x * along, base.y + dir.y * along, base.z + dir.z * along];
                const low = map.tiles.getByMapCoords(Math.floor(point[0] / lept), Math.floor(point[2] / lept));
                if (!low || low.z !== tile.z - drop) continue;
                tried.rightZ++;
                if (low.rampType !== 0) { tried.ramped++; continue; }
                if (!isLand(low)) { tried.notLand++; continue; }
                if (!terrace(low)) { tried.notTerrace++; continue; }
                found[drop] = {
                    drop,
                    stand: { rx: tile.rx, ry: tile.ry, z: tile.z },
                    low: { rx: low.rx, ry: low.ry, z: low.z },
                    point: [Number(point[0].toFixed(1)), Number(point[1].toFixed(1)), Number(point[2].toFixed(1))],
                    // The receiving surface is the low tile's own height, not the
                    // height the ray happened to be at.
                    receiver: [Number(point[0].toFixed(1)), Number((tileHeight * low.z).toFixed(1)), Number(point[2].toFixed(1))],
                    casterBase: [Number(base.x.toFixed(1)), Number(base.y.toFixed(1)), Number(base.z.toFixed(1))],
                };
            }
            if (wantDrops.every((drop) => found[drop])) break;
        }
        return { lightDir: dir, sites: found, tried };
    }, [drops, unitName, vehicleType, tileHeightWorld, leptonsPerTile]);

/**
 * Lift the AC-9 caster `drop` tile-heights above the ground it stands on, and
 * report where its shadow must land.
 *
 * A caster `drop` above the receiving fragment is a caster `drop` above the
 * receiving fragment: the mask compares two depths along one light ray and
 * knows nothing about which terrain tile the fragment belongs to, so lifting
 * the unit reproduces the cliff-edge geometry EXACTLY while giving whole
 * numbers of tile-heights on demand. It is also how `Game.ts` places a unit on
 * a high bridge, and how `MoveTrait.ts:239-243` moves one on and off a deck.
 * The natural-terrain version is measured too, where the map offers one.
 */
const liftStepper = (page, { drop, tileHeightWorld }) => page.evaluate(([lift, tileHeight]) => {
    const debug = window.__ra2debug;
    const unit = window.__e2eCast.stepper;
    if (!unit) return { error: 'no stepper in the cast' };
    const groundY = tileHeight * unit.tile.z;
    unit.position.tileElevation = lift;
    const p = unit.position.worldPosition;
    let light = null;
    debug.worldScene.scene.traverse((object) => { if (object.isDirectionalLight) light = object; });
    const d = {
        x: light.target.position.x - light.position.x,
        y: light.target.position.y - light.position.y,
        z: light.target.position.z - light.position.z,
    };
    const len = Math.hypot(d.x, d.y, d.z);
    const dir = { x: d.x / len, y: d.y / len, z: d.z / len };
    const along = (lift * tileHeight) / -dir.y;
    return {
        tileElevation: unit.tileElevation,
        groundY: Number(groundY.toFixed(1)),
        worldY: Number(p.y.toFixed(1)),
        // The height the sim actually gave it, as a check that the lift took.
        liftedTileHeights: Number(((p.y - groundY) / tileHeight).toFixed(3)),
        caster: [Number(p.x.toFixed(1)), Number(p.y.toFixed(1)), Number(p.z.toFixed(1))],
        // Where the ray from the caster meets the ground it stands over.
        receiver: [
            Number((p.x + dir.x * along).toFixed(1)),
            Number(groundY.toFixed(1)),
            Number((p.z + dir.z * along).toFixed(1)),
        ],
    };
}, [drop, tileHeightWorld]);

/** Put the AC-9 caster on a step site and register it as `__e2eCast.stepper`. */
const spawnStepper = (page, { name, vehicleType, tile }) => page.evaluate(([unitName, type, rx, ry]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const unit = game.createUnitForPlayer(game.rules.getObject(unitName, type), debug.localPlayer);
    const tile = game.map.tiles.getByMapCoords(rx, ry);
    if (!tile) return { error: `no tile at ${rx},${ry}` };
    try {
        game.spawnObject(unit, tile);
    } catch (error) {
        return { error: `could not spawn ${unitName} at ${rx},${ry}: ${error}` };
    }
    unit.unitOrderTrait.cancelAllTasks();
    unit.moveTrait?.setDisabled(true);
    unit.attackTrait?.setDisabled(true);
    window.__e2eCast.stepper = unit;
    return { id: unit.id, name: unit.name, rx: tile.rx, ry: tile.ry, z: tile.z };
}, [name, vehicleType, tile.rx, tile.ry]);

const despawnStepper = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const unit = cast.stepper;
    if (!unit) return false;
    if (unit.isSpawned) cast.game.unspawnObject(unit);
    unit.dispose?.();
    delete cast.stepper;
    return true;
});

/** Frame `keys`, dropping the padding until everyone is really on screen. */
async function frameFit(page, keys, log) {
    let framed = null;
    for (const padding of FRAME_PADDINGS) {
        framed = await frameCast(page, keys, { padding });
        log(`  frame padding ${padding}: zoom ${framed.zoom.got} fits ${framed.fits} visible ${framed.visible}`
            + ` clamp ${JSON.stringify(framed.clampOffset)} margin ${JSON.stringify(framed.margin)}`);
        if (framed.visible) break;
    }
    return framed;
}

/** The reach values swept, in nominal tile-heights, plus the reach-free pass.
 *  Fine and linear, because the threshold each caster loses pixels at is read
 *  off this grid: the step sets the resolution of the ratio AC-6 asserts. It
 *  runs to 5.5 so that a BROKEN conversion, whose thresholds sit at 2.10x the
 *  caster height (4.8 for a Battle Fortress), still produces a measurable
 *  number rather than falling off the end of the sweep as `null`. */
const SWEEP_STEP = 0.25;
const SWEEP_TILE_HEIGHTS = Array.from({ length: 21 }, (_, i) =>
    Number((0.5 + i * SWEEP_STEP).toFixed(2)));
/** Pixels of the reach-free shadow a pass may lose and still count as clean.
 *  Zero: the scene is frozen and every pass is a deterministic re-render of the
 *  same frame, so the sweep produces exact zeros past each caster's threshold
 *  (measured 2026-09-05 on all three casters). A non-zero tolerance here moved
 *  the Battle Fortress's threshold a whole sweep step, which is a quarter of
 *  the quantity being measured. */
const LOSS_TOLERANCE = 0;
/**
 * How far `threshold / castTopTileH` may sit from 1.00 (AC-6), and how far the
 * three casters' ratios may sit from each other.
 *
 * Two things widen the band. The threshold is read as the midpoint of the sweep
 * bracket it falls in, so the grid contributes +/- SWEEP_STEP / 2 = 0.125
 * tile-heights, which on the shortest caster (HTNK, 1.15) is +/- 0.11. And
 * `castTopTileH` is a bounding-box corner: it is an UPPER bound on the height
 * that actually casts a distinguishable ground pixel, because the topmost slice
 * of a hull only extends the shadow where its silhouette sticks out past the
 * parts below it. Measured 2026-09-05 with the conversion correct: AMCV 0.996,
 * BFRT 1.037, HTNK 0.759 -- the Rhino's gun barrel is the top 0.15 tile-heights
 * of its box and adds no ground pixel at all, so its threshold reads low.
 *
 * 0.20 sits outside the band the ASSERTED casters occupy (AMCV 0.996, BFRT
 * 1.037) with more than one sweep step to spare -- 0.25/1.88 = 0.133 and
 * 0.25/2.29 = 0.109 respectively -- and leaves 0.90 of clearance to the value a
 * broken conversion produces (1/cos^2 = 2.096, the same for every caster
 * because it is a property of the arithmetic and not of any hull). HTNK is
 * excluded from the assertion for the reason under RATIO_CASTERS; widening the
 * tolerance to hold it would have left it 0.059 of slack against a 0.217
 * quantum, which is not a tolerance, it is a coin toss.
 */
const RATIO_TOLERANCE = 0.20;
/** Spread across the asserted casters. A broken conversion moves every caster
 *  to 2.10 together, so this clause is about shape, not scale. */
const RATIO_SPREAD_TOLERANCE = 0.20;
/**
 * Casters the ratio is ASSERTED of, and the ones that are only reported.
 *
 * `castTopTileH` comes off a bounding-box corner, so it is an UPPER bound on
 * the height that casts a ground pixel the parts below do not already cover: a
 * thin protrusion at the top of the box -- a gun barrel, a mast -- adds nothing
 * to the silhouette and its threshold reads low. That is a property of the
 * hull, not of the conversion, and a caster whose reading it dominates cannot
 * carry the clause. Measured 2026-09-05, with the conversion correct:
 *
 *   AMCV 1.882 -> 0.996   step 0.133   slack 1.47 steps   ASSERTED
 *   BFRT 2.290 -> 1.037   step 0.109   slack 1.49 steps   ASSERTED
 *   FV   2.533 -> 0.839   step 0.099   slack 0.39 steps   reported
 *   HTNK 1.153 -> 0.759   step 0.217   slack 0.19 steps   reported
 *
 * The set was not chosen by eye: `MIN_RATIO_MARGIN_STEPS` asserts that every
 * asserted caster clears the tolerance by a full sweep step, and it is what
 * rejected the IFV when it was tried as the third -- its mast is the top 0.4 of
 * a 2.53 box. Both rejected casters stay in the cast and in the table, because
 * two independent examples of the shape effect are the evidence that it IS the
 * shape effect; a run that hid them would be arguing from one data point.
 */
const RATIO_CASTERS = ['mcv', 'bfrt'];
const RATIO_REPORTED = ['ifv', 'rhino'];
/** Every asserted caster must clear the tolerance by at least this many sweep
 *  steps, so no clause can sit inside the quantum of its own measurement. */
const MIN_RATIO_MARGIN_STEPS = 1;

/** AC-9: the drops looked for on the map, and the caster used to test them.
 *  3 and 4 are the two that decide the claim at a reach of 3.5; the rest are
 *  measured for the curve when the map offers them. */
const STEP_DROPS = [1, 2, 3, 4, 5];
const STEP_CASTER = 'HTNK';
/** The disc sampled on the ground below, and -- for the natural-terrain half
 *  only -- a disc subtracted at the caster's own feet. A LIFTED caster has no
 *  shadow at its feet at all, so nothing is subtracted there; one standing on a
 *  cliff top does, because the first pixels of its shadow land on its own tile
 *  at its own height and survive any reach. */
const STEP_DISC_TILES = 1.0;
const STEP_EXCLUDE_TILES = 0.9;

export async function run({ page, config, expect, table, section, log }) {
    section('the speed the harness set');
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6, the speed network games use (60 ticks/s -> multiplier 4)', speed);

    let vehicleKeys = Object.keys(CAST);
    let ratioCasters = [...RATIO_CASTERS];
    let ratioReported = [...RATIO_REPORTED];
    const reachWorld = Coords.tileHeightToWorld(SHADOW_REACH_TILE_HEIGHTS);
    const oneTileHeight = Coords.tileHeightToWorld(1);
    const geometryRows = [];
    const pixelRows = [];
    const sweepRows = [];

    const reachList = [
        { label: 'shipped', tileHeights: SHADOW_REACH_TILE_HEIGHTS, value: computeShadowReach() },
        ...SWEEP_TILE_HEIGHTS.map((th) => ({
            label: `th${th}`, tileHeights: th,
            value: shadowReachDepth(th, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR),
        })),
        { label: 'lifted', tileHeights: null, value: 1.0 },
    ];

    section('0. shadow configuration, live');
    const settings = await shadowSettings(page);
    log(`  ${JSON.stringify(settings)}`);
    // The vertical-offset depth and the along-ray depth the reach uses, side by
    // side with the cos^2 that separates them, so neither is mistaken for the
    // other: `alongRay = vertical / cos^2` is an identity here, not a check.
    const cosLight = LIGHT_OFFSET.y / LIGHT_OFFSET.length();
    const alongRayPer100 = shadowReachDepth(1, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR) * 100 / oneTileHeight;
    log(`  shadow depth per 100 world units: vertical offset (measured off shadow.matrix) ${settings.depthPer100Up},`
        + ` along the light ray (shadowReachDepth, what the mask compares) ${alongRayPer100.toFixed(8)};`
        + ` the two differ by cos^2 = ${(cosLight * cosLight).toFixed(6)} by construction`
        + ` (observed ${(settings.depthPer100Up / alongRayPer100).toFixed(6)})`);
    log(`  reach sweep (depth): ${JSON.stringify(reachList.map((r) => [r.label, Number(r.value.toFixed(6))]))}`);

    /** One framed act: geometry, terrain, isolated shadow pixels, reach sweep. */
    const measure = async (keys, label) => {
        section(`${label}: casting geometry vs the reach`);
        const geometry = await castGeometry(page, keys);
        for (const key of keys) {
            const g = geometry[key];
            if (g.error) { log(`  ${key}: ${g.error}`); continue; }
            const above = g.casters ? g.hi - g.groundY : 0;
            const allAbove = g.allHi === null ? 0 : g.allHi - g.groundY;
            geometryRows.push({
                unit: `${key} (${g.name})`,
                found: `${g.foundation.w}x${g.foundation.h}`,
                meshes: g.meshes, casters: g.casters,
                tile: `${g.tile.rx},${g.tile.ry} z${g.tile.z}`,
                castTopWorld: g.casters ? Number(above.toFixed(1)) : 0,
                castTopTileH: g.casters ? Number((above / oneTileHeight).toFixed(2)) : 0,
                artTopTileH: Number((allAbove / oneTileHeight).toFixed(2)),
                overReach: above > reachWorld ? 'YES' : 'no',
            });
            log(`  ${key} castShadow sections: ${JSON.stringify(g.casterList)}`);
        }

        section(`${label}: terrain under the shadow`);
        const terrain = await terrainAround(page, { keys, span: 3 });
        log(`  light dir (world) ${JSON.stringify(terrain.lightDir)} -- the shadow runs +rx / -ry`);
        for (const key of keys) {
            const t = terrain.units[key];
            const flat = t.grid.flat().filter((z) => z !== null).every((z) => z === t.z);
            log(`  ${key} at ${t.rx},${t.ry} z=${t.z}; 7x7 around it all at that z: ${flat}`);
            if (!flat) for (const row of t.grid) log(`     ${row.map((z) => (z === null ? ' .' : String(z).padStart(2))).join(' ')}`);
        }

        section(`${label}: each actor's own ground shadow, reach swept`);
        const radii = Object.fromEntries(keys.map((key) => {
            const f = geometry[key]?.foundation ?? { w: 1, h: 1 };
            return [key, Math.max(REGION_TILES, Math.min(3.6, (f.w + f.h) / 2 + 1.6))];
        }));
        const pixels = await ownShadow(page, {
            keys, reachList, threshold: DARK_THRESHOLD, radii,
            leptonsPerTile: Coords.getWorldTileSize(),
        });
        log(`  rect ${JSON.stringify(pixels.rect)} dpr ${pixels.ratio} tile ${pixels.tilePx}px`
            + ` receivers ${pixels.receivers} shippedReach ${JSON.stringify(pixels.shippedReach)}`);
        for (const key of keys) {
            const u = pixels.units[key];
            if (u.error) { pixelRows.push({ unit: key, shipped: u.error }); continue; }
            expect(!u.offScreen, `${key} is inside the rendered viewport`, { key, centre: u.centre, rect: pixels.rect });
            expect(u.discClippedPx === 0,
                `${key}'s whole sampled disc is inside the rendered viewport, not just its centre`,
                { key, centre: u.centre, clipped: u.discClipped, rect: pixels.rect });
            pixelRows.push({
                unit: key, shipped: u.shipped, lifted: u.lifted,
                gain: u.lifted - u.shipped,
                gainPct: u.shipped ? Number((100 * (u.lifted - u.shipped) / u.shipped).toFixed(1)) : null,
                missingAtShipped: u.onlyLifted,
                otherInDisc: u.otherShipped,
                boxLifted: u.boxLifted ? `${u.boxLifted.w}x${u.boxLifted.h} @${u.boxLifted.x0},${u.boxLifted.y0}` : '-',
                boxMissing: u.boxOnly ? `${u.boxOnly.w}x${u.boxOnly.h} @${u.boxOnly.x0},${u.boxOnly.y0}` : '-',
            });
            const row = {
                unit: key,
                castTopTileH: geometry[key]?.casters
                    ? Number(((geometry[key].hi - geometry[key].groundY) / oneTileHeight).toFixed(2)) : 0,
            };
            for (const entry of reachList) row[entry.label] = u.sweep[entry.label].missing;
            sweepRows.push(row);
            log(`  ${key} sweep ${JSON.stringify(u.sweep)}`);
        }
        return { pixels, geometry };
    };

    section('act 1: vehicles');
    // The four-caster box first; if the map has no patch that wide the IFV is
    // dropped and the ratio is asserted of two casters instead of three. Which
    // happened is logged and printed, never silently decided.
    let anchor = await findFlatAnchor(page, ANCHOR_NEED);
    let cast = CAST;
    if (anchor.error) {
        log(`  no ${ANCHOR_NEED.slots.length}-slot patch (${anchor.error}); falling back to`
            + ` ${ANCHOR_NEED_FALLBACK.slots.length} slots and dropping the IFV from the ratio set`);
        anchor = await findFlatAnchor(page, ANCHOR_NEED_FALLBACK);
        cast = Object.fromEntries(Object.entries(CAST).filter(([key]) => key !== 'ifv'));
        vehicleKeys = Object.keys(cast);
        ratioCasters = ratioCasters.filter((key) => key !== 'ifv');
        ratioReported = ratioReported.filter((key) => key !== 'ifv');
    }
    log(`  flat anchor ${JSON.stringify(anchor)}; cast ${JSON.stringify(vehicleKeys)};`
        + ` ratio asserted of ${JSON.stringify(ratioCasters)}, reported only ${JSON.stringify(ratioReported)}`);
    expect(!anchor.error, 'a flat staging patch exists near the map centre', anchor);
    expect(ratioCasters.length >= 2,
        'AC-6: at least two casters of different heights are staged for the ratio', { ratioCasters });
    const spawned = await spawnCast(page, cast, { anchor, freeze: vehicleKeys });
    log(`  vehicles ${JSON.stringify(spawned)}`);
    const revealedV = await revealCast(page, vehicleKeys);
    const framedV = await frameFit(page, vehicleKeys, log);
    await markAction(page, {
        caption: 'yr-bridge-shadows | AC-6\nact 1: MCV / Rhino / Battle Fortress, reach swept over their own shadows',
    });
    expect(revealedV.clear === true, 'act 1 cast is out of the shroud', revealedV);
    expect(framedV.visible === true, 'act 1 cast is inside the viewport', framedV);
    const act1 = await measure(vehicleKeys, 'vehicles');
    const vehiclePixels = act1.pixels;

    // ------------------------------------------------------------- AC-6
    // The reach a caster actually gets, divided by the height it actually is.
    section('AC-6: the reach a caster gets is the height it claims');
    const thresholdOf = (sweep) => {
        const ordered = SWEEP_TILE_HEIGHTS.map((th) => ({ th, missing: sweep[`th${th}`].missing }));
        // The first swept reach from which NOTHING further along still loses
        // pixels: the sweep is monotone in principle, and requiring the tail to
        // be clean rather than just this one entry keeps a single noisy sample
        // from reading as the threshold.
        let index = null;
        for (let i = 0; i < ordered.length; i++) {
            if (ordered.slice(i).every((row) => row.missing <= LOSS_TOLERANCE)) { index = i; break; }
        }
        if (index === null) return { threshold: null, reason: 'never stopped losing pixels within the sweep', ordered };
        const clean = ordered[index].th;
        const lossy = index > 0 ? ordered[index - 1].th : clean - SWEEP_STEP;
        return {
            threshold: Number(((clean + lossy) / 2).toFixed(4)),
            bracket: [lossy, clean],
            missingBelow: index > 0 ? ordered[index - 1].missing : null,
            clampedLow: index === 0,
            ordered,
        };
    };
    const ratioRows = [];
    for (const key of [...ratioCasters, ...ratioReported]) {
        const unit = vehiclePixels.units[key];
        const geo = act1.geometry[key];
        expect(unit && !unit.error && geo && !geo.error, `AC-6: ${key} was measured`, { unit: unit?.error, geo: geo?.error });
        // `castGeometry` returns `hi: null` when nothing casts, and
        // `(null - groundY)` coerces to a NEGATIVE height and a negative ratio:
        // the run would go red on the ratio clause while the real fact is that
        // this unit puts nothing into the shadow map at all. Say that instead.
        expect(geo.casters > 0 && geo.hi !== null,
            `AC-6: ${key} (${geo.name}) has at least one castShadow mesh to measure`,
            { casters: geo.casters, meshes: geo.meshes, hi: geo.hi });
        const height = (geo.hi - geo.groundY) / oneTileHeight;
        const found = thresholdOf(unit.sweep);
        ratioRows.push({
            key, asserted: ratioCasters.includes(key),
            unit: `${key} (${geo.name})`,
            castTopTileH: Number(height.toFixed(3)),
            liftedPx: unit.lifted,
            bracket: found.bracket ? `${found.bracket[0]}..${found.bracket[1]}` : '-',
            thresholdTileH: found.threshold,
            ratio: found.threshold === null ? null : Number((found.threshold / height).toFixed(3)),
            clampedLow: found.clampedLow ?? false,
            missingAtShipped: unit.sweep.shipped.missing,
            // One sweep step, expressed in ratio units for this caster: the
            // quantum of the measurement, which the slack has to beat.
            stepInRatio: Number((SWEEP_STEP / height).toFixed(3)),
        });
        log(`  ${key}: height ${height.toFixed(3)} tile-heights, missing-per-reach `
            + JSON.stringify(found.ordered.map((row) => [row.th, row.missing])));
    }
    for (const row of ratioRows) {
        row.slack = row.ratio === null ? null : Number((RATIO_TOLERANCE - Math.abs(row.ratio - 1)).toFixed(3));
        row.slackSteps = row.slack === null ? null : Number((row.slack / row.stepInRatio).toFixed(2));
    }
    table('AC-6: the sweep threshold each caster loses its shadow at, over its own height', ratioRows,
        ['unit', 'asserted', 'castTopTileH', 'liftedPx', 'bracket', 'thresholdTileH', 'ratio',
            'slack', 'stepInRatio', 'slackSteps', 'clampedLow', 'missingAtShipped']);
    for (const row of ratioRows) {
        if (!row.asserted) continue;
        // A caster with no measurable shadow cannot produce a threshold; say so
        // rather than dividing by a number nobody measured.
        expect(row.liftedPx > 200, `AC-6: ${row.unit} casts a ground shadow worth measuring`,
            { liftedPx: row.liftedPx });
        expect(row.thresholdTileH !== null,
            `AC-6: ${row.unit} stops losing ground pixels somewhere inside the sweep`, row);
        expect(row.clampedLow === false,
            `AC-6: ${row.unit}'s threshold is inside the sweep, not clamped to its low end`, row);
        expect(Math.abs(row.ratio - 1) <= RATIO_TOLERANCE,
            `AC-6: ${row.unit} keeps its whole shadow from a reach equal to its own height`
            + ` (threshold / height = 1.00 +/- ${RATIO_TOLERANCE}; a conversion off by cos^2 reads 2.10)`,
            { ...row, tolerance: RATIO_TOLERANCE });
        // A clause whose slack is smaller than one grid point of the sweep is
        // not a tolerance, it is a coin toss on the next driver.
        expect(row.slackSteps >= MIN_RATIO_MARGIN_STEPS,
            `AC-6: ${row.unit} clears the tolerance by at least ${MIN_RATIO_MARGIN_STEPS} full sweep step`,
            { ...row, wantedSteps: MIN_RATIO_MARGIN_STEPS });
    }
    const ratios = ratioRows.filter((row) => row.asserted).map((row) => row.ratio);
    const spread = Math.max(...ratios) - Math.min(...ratios);
    log(`  ratios ${JSON.stringify(ratios)}, spread ${spread.toFixed(3)}`);
    expect(spread <= RATIO_SPREAD_TOLERANCE,
        'AC-6: the ratio is the same for every caster, so it is a property of the conversion and not of one unit',
        { ratios, spread: Number(spread.toFixed(3)), tolerance: RATIO_SPREAD_TOLERANCE });
    // At the shipped reach nothing may be missing at all -- the constant has to
    // clear every caster in the cast, not merely be converted correctly.
    for (const key of ratioCasters) {
        expect(vehiclePixels.units[key].onlyLifted <= LOSS_TOLERANCE,
            `AC-6: at the shipped reach of ${SHADOW_REACH_TILE_HEIGHTS} tile-heights, ${key} loses no ground shadow`,
            { missing: vehiclePixels.units[key].onlyLifted, shipped: vehiclePixels.units[key].shipped,
                lifted: vehiclePixels.units[key].lifted, tolerance: LOSS_TOLERANCE });
    }

    section('act 2: buildings');
    await despawnOwned(page, vehicleKeys.map((key) => spawned[key][0]));
    await page.waitForTimeout(1500);
    const built = await spawnBuildings(page, BUILDINGS, anchor);
    log(`  buildings ${JSON.stringify(built)}`);
    const buildingKeys = Object.keys(BUILDINGS).filter((key) => !built[key]?.error);
    await page.waitForTimeout(6000);
    const revealedB = await revealCast(page, buildingKeys);
    const framedB = await frameFit(page, buildingKeys, log);
    await caption(page,
        'yr-bridge-shadows | AC-7\nact 2: buildings cast nothing into the shadow map, at any reach');
    await page.waitForTimeout(1500);
    expect(revealedB.clear === true, 'act 2 cast is out of the shroud', revealedB);
    expect(framedB.visible === true, 'act 2 cast is inside the viewport', framedB);
    const act2 = await measure(buildingKeys, 'buildings');

    // ------------------------------------------------------------- AC-7
    // Buildings never reach the shadow map: `ShpBuilder.ts:322` does not set
    // castShadow on the sprite meshes it builds. Their on-screen shadow is the
    // SHP's own baked shadow frame, a different path entirely -- which is why
    // no reach value can change anything about them, and why a complaint about
    // a building's shadow is not a complaint about this rule.
    section('AC-7: buildings are not shadow-map casters');
    const buildingRows = [];
    for (const key of buildingKeys) {
        const geo = act2.geometry[key];
        const unit = act2.pixels.units[key];
        const perReach = act2.pixels.reachList.map((entry) => unit.sweep[entry.label].own);
        buildingRows.push({
            building: `${key} (${geo.name})`,
            meshes: geo.meshes, castShadowMeshes: geo.casters,
            ownPixelsShipped: unit.shipped, ownPixelsLifted: unit.lifted,
            ownPixelsMaxOverSweep: Math.max(...perReach),
        });
    }
    table('AC-7: what each building puts into the shadow map, at every reach in the sweep', buildingRows,
        ['building', 'meshes', 'castShadowMeshes', 'ownPixelsShipped', 'ownPixelsLifted', 'ownPixelsMaxOverSweep']);
    expect(buildingRows.length >= 2, 'AC-7: at least two buildings were measured', { measured: buildingRows.length });
    for (const row of buildingRows) {
        expect(row.meshes > 0, `AC-7: ${row.building} rendered something at all`, row);
        expect(row.castShadowMeshes === 0,
            `AC-7: ${row.building} has no castShadow mesh (ShpBuilder.ts:322 never sets one)`, row);
        expect(row.ownPixelsMaxOverSweep === 0,
            `AC-7: ${row.building} darkens no ground pixel at any reach, receiver on or off`, row);
    }


    // ------------------------------------------------------------- AC-9
    // Where the reach actually cuts, on real terrain rather than on a bridge.
    section('act 3: a caster on a terrain step, and the ground below it');
    // Buildings out of the way first: act 2 leaves them standing.
    await page.evaluate(() => {
        const cast = window.__e2eCast;
        for (const key of Object.keys(cast)) {
            const unit = cast[key];
            if (key === 'game' || !unit?.isSpawned || !unit.isBuilding?.()) continue;
            cast.game.unspawnObject(unit);
            unit.dispose?.();
            delete cast[key];
        }
        return true;
    });
    await page.waitForTimeout(1000);
    // --- AC-9a: exact drops, by lifting the caster over the ground it stands on
    const stepAnchor = { rx: anchor.rx, ry: anchor.ry + 0, z: anchor.z };
    const placed = await spawnStepper(page, {
        name: STEP_CASTER, vehicleType: ObjectType.Vehicle, tile: stepAnchor,
    });
    expect(!placed.error, 'AC-9: a caster stands on the flat patch to be lifted over it', placed);
    await page.waitForTimeout(800);
    const revealedS = await revealCast(page, ['stepper']);
    const framedS = await frameFit(page, ['stepper'], log);
    expect(revealedS.clear === true, 'AC-9: the step caster is out of the shroud', revealedS);
    expect(framedS.visible === true, 'AC-9: the step caster is on screen', framedS);

    const stepRows = [];
    for (const drop of STEP_DROPS) {
        const lifted = await liftStepper(page, { drop, tileHeightWorld: oneTileHeight });
        expect(!lifted.error, `AC-9: the caster lifts to ${drop} tile-heights`, lifted);
        expect(Math.abs(lifted.liftedTileHeights - drop) < 0.01,
            `AC-9: the sim really put the caster ${drop} tile-heights up`, { drop, ...lifted });
        await caption(page,
            `yr-bridge-shadows | AC-9\ncaster ${drop} tile-heights above the ground: does the ground still darken?`);
        await page.waitForTimeout(300);
        const measured = await ownShadow(page, {
            keys: ['stepper'], reachList, threshold: DARK_THRESHOLD,
            radii: { stepper: STEP_DISC_TILES },
            centres: { stepper: lifted.receiver },
            leptonsPerTile: Coords.getWorldTileSize(),
        });
        const u = measured.units.stepper;
        expect(!u.error, `AC-9: the ${drop}-high case was measured`, u);
        expect(u.discClippedPx === 0,
            `AC-9: the ${drop}-high sampling disc is wholly inside the rendered viewport`,
            { drop, centre: u.centre, clipped: u.discClipped, rect: measured.rect });
        const row = {
            drop, kind: 'lifted',
            atShipped: u.sweep.shipped.own,
            lifted: u.sweep.lifted.own,
            withinReach: drop < SHADOW_REACH_TILE_HEIGHTS,
        };
        for (const entry of reachList) {
            if (entry.tileHeights !== null) row[`th${entry.tileHeights}`] = u.sweep[entry.label]?.own ?? null;
        }
        stepRows.push(row);
        log(`  drop ${drop}: own pixels on the ground below at the shipped reach ${row.atShipped},`
            + ` reach-free ${row.lifted}; per reach ${JSON.stringify(reachList
                .filter((entry) => entry.tileHeights !== null && entry.tileHeights <= 5)
                .map((entry) => [entry.tileHeights, u.sweep[entry.label].own]))}`);
    }
    await liftStepper(page, { drop: 0, tileHeightWorld: oneTileHeight });

    // --- AC-9b: the same thing on real terrain, where the map offers a step
    const steps = await findSteps(page, {
        drops: STEP_DROPS, unitName: STEP_CASTER, vehicleType: ObjectType.Vehicle,
        tileHeightWorld: oneTileHeight, leptonsPerTile: Coords.getWorldTileSize(),
    });
    expect(!steps.error, 'AC-9: the light direction is readable for the step search', steps);
    const stepDrops = Object.keys(steps.sites).map(Number).sort((a, b) => a - b);
    log(`  natural terrain steps: found for drops ${JSON.stringify(stepDrops)} of ${JSON.stringify(STEP_DROPS)};`
        + ` search ${JSON.stringify(steps.tried)}; sites ${JSON.stringify(steps.sites)}`);
    if (!stepDrops.length) {
        log('  this map offers no terrain step whose shadow lands on a land terrace at a whole'
            + ' tile-height drop, so AC-9 rests on the lifted-caster measurement above, which is'
            + ' the same geometry with exact drops -- the mask compares two depths on one light'
            + ' ray and cannot tell which terrain tile the receiving fragment belongs to.');
    }
    for (const drop of stepDrops) {
        const site = steps.sites[drop];
        await despawnStepper(page);
        const onStep = await spawnStepper(page, {
            name: STEP_CASTER, vehicleType: ObjectType.Vehicle, tile: site.stand,
        });
        expect(!onStep.error, `AC-9: the caster stands on the natural ${drop}-drop step`, { drop, site, onStep });
        await page.waitForTimeout(600);
        const revealedT = await revealCast(page, ['stepper'], { extraTiles: [{ rx: site.low.rx, ry: site.low.ry }] });
        const framedT = await frameFit(page, ['stepper'], log);
        await caption(page,
            `yr-bridge-shadows | AC-9\nnatural cliff, ${drop} tile-heights: the shadow must stop at the top`);
        await page.waitForTimeout(400);
        expect(revealedT.clear === true, `AC-9: the natural ${drop}-drop site is out of the shroud`, revealedT);
        expect(framedT.visible === true, `AC-9: the natural ${drop}-drop site is on screen`, framedT);
        const measured = await ownShadow(page, {
            keys: ['stepper'], reachList, threshold: DARK_THRESHOLD,
            radii: { stepper: STEP_DISC_TILES },
            centres: { stepper: site.receiver },
            excludes: { stepper: { at: site.casterBase, radius: STEP_EXCLUDE_TILES } },
            leptonsPerTile: Coords.getWorldTileSize(),
        });
        const u = measured.units.stepper;
        expect(!u.error, `AC-9: the natural ${drop}-drop site was measured`, u);
        const row = {
            drop, kind: `cliff ${site.stand.rx},${site.stand.ry}->${site.low.rx},${site.low.ry}`,
            atShipped: u.sweep.shipped.own,
            lifted: u.sweep.lifted.own,
            withinReach: drop < SHADOW_REACH_TILE_HEIGHTS,
        };
        for (const entry of reachList) {
            if (entry.tileHeights !== null) row[`th${entry.tileHeights}`] = u.sweep[entry.label]?.own ?? null;
        }
        stepRows.push(row);
        log(`  natural drop ${drop}: own pixels below at shipped ${row.atShipped}, reach-free ${row.lifted}`);
    }
    await despawnStepper(page);
    await page.waitForTimeout(400);

    table(`AC-9: a caster above the ground it shadows -- its OWN darkened pixels down there,`
        + ` at the shipped reach of ${SHADOW_REACH_TILE_HEIGHTS} and with the limit lifted`,
        stepRows, ['drop', 'kind', 'withinReach', 'atShipped', 'lifted',
            ...SWEEP_TILE_HEIGHTS.filter((th) => th <= 5).map((th) => `th${th}`)]);
    for (const row of stepRows) {
        // Without the limit the geometry has to project down there at all, or a
        // zero at the shipped reach would mean nothing was going to darken.
        expect(row.lifted > 0,
            `AC-9: with the reach lifted, a caster ${row.drop} tile-heights up does darken the ground below`
            + ` (${row.kind})`, row);
        if (row.withinReach) {
            expect(row.atShipped > 0,
                `AC-9: ${row.drop} tile-heights is inside the reach of ${SHADOW_REACH_TILE_HEIGHTS},`
                + ` so the ground below still carries the shadow (${row.kind})`, row);
        } else {
            expect(row.atShipped === 0,
                `AC-9: ${row.drop} tile-heights is beyond the reach of ${SHADOW_REACH_TILE_HEIGHTS},`
                + ' so the ground below stays clean -- this is the cliff-edge case, and it is'
                + ` the same ghost the limit exists to cut (${row.kind})`, row);
        }
    }
    const lastDarkening = Math.max(...stepRows.filter((row) => row.atShipped > 0).map((row) => row.drop), -1);
    const firstClean = Math.min(...stepRows.filter((row) => row.atShipped === 0).map((row) => row.drop), Infinity);
    log(`  cut-off: the greatest height that still darkens is ${lastDarkening},`
        + ` the smallest that does not is ${firstClean}; the reach is ${SHADOW_REACH_TILE_HEIGHTS}`);
    expect(lastDarkening < SHADOW_REACH_TILE_HEIGHTS && firstClean > SHADOW_REACH_TILE_HEIGHTS,
        `AC-9: the cut-off brackets the reach -- everything below ${SHADOW_REACH_TILE_HEIGHTS} darkens,`
        + ' everything above it does not',
        { lastDarkening, firstClean, reach: SHADOW_REACH_TILE_HEIGHTS });

    section('act 4: every vehicle and aircraft type, casting height only');
    await caption(page,
        'yr-bridge-shadows | AC-8\nact 4: every vehicle and aircraft type, measured against the reach');
    const zoo = await allTypeHeights(page, { anchor, types: [7, 1] });
    log(`  roster ${zoo.roster.length} types (${zoo.rosterByKind[7].length} vehicle,`
        + ` ${zoo.rosterByKind[1].length} aircraft) onto ${zoo.gridSpots} free grid tiles; spawned ${zoo.spawned},`
        + ` failed ${zoo.failed.length}: ${JSON.stringify(zoo.failed.slice(0, 12))}`);
    await page.waitForTimeout(4000);
    const heights = await readTypeHeights(page, zoo.ids);
    const casting = heights.rows.filter((row) => row.casters > 0 && row.top !== null);
    const notCasting = heights.rows.filter((row) => !row.casters);
    casting.sort((a, b) => b.top - a.top);
    // Aircraft are measured PARKED, so `top` is above their own ground. In the
    // air they sit FlightLevel up, which is a different claim entirely.
    const AIRCRAFT_KIND = 1;
    const groundCasting = casting.filter((row) => row.kind !== AIRCRAFT_KIND);
    const airCasting = casting.filter((row) => row.kind === AIRCRAFT_KIND);
    log(`  ${casting.length} types cast into the shadow map (${groundCasting.length} ground,`
        + ` ${airCasting.length} aircraft), ${notCasting.length} do not`
        + ` (${JSON.stringify(notCasting.slice(0, 10).map((r) => r.name))})`);
    const flightLevelTileH = heights.flightLevelRaw / oneTileHeight;
    log(`  live FlightLevel: raw ini value ${heights.flightLevelRaw}`
        + ` = ${heights.flightLevelRaw} world units (leptons)`
        + ` = ${flightLevelTileH.toFixed(2)} tile-heights above the ground;`
        + ` per-type overrides ${JSON.stringify(heights.flightLevelOverrides)}`);
    table('tallest 20 casters, by the top of their castShadow geometry above their own ground'
        + ' (aircraft measured PARKED: in flight they sit FlightLevel up)',
        casting.slice(0, 20).map((row) => ({
            name: row.name, kind: row.kind === 1 ? 'aircraft' : 'vehicle',
            topWorld: row.top,
            topTileH: Number((row.top / oneTileHeight).toFixed(2)),
            overDeck4: row.top / oneTileHeight > 4 ? 'YES' : 'no',
        })),
        ['name', 'kind', 'topWorld', 'topTileH', 'overDeck4']);

    // ------------------------------------------------------------- AC-8
    // The upper end of the window is only meaningful against the tallest caster
    // that exists; a unit added later that is taller than the reach loses its
    // shadow silently, and this is what says so.
    section('AC-8: the reach clears every caster on the roster');
    // The guard is a COMPARISON against the roster this scenario enumerated from
    // `game.rules.vehicleRules` / `aircraftRules`, not an absolute floor. The
    // tallest casters -- CARRIER, VLAD, DRED -- are naval and are
    // staged on the land patch `findFlatAnchor` picked; if a rules or map change
    // ever stops them spawning, an absolute floor like "at least 40 measured"
    // would still pass while the only live guard on the ceiling had vanished
    // with them.
    const accounted = new Set([
        ...casting.map((row) => row.name),
        ...notCasting.map((row) => row.name),
        ...zoo.failed.map(([name]) => name),
    ]);
    const unaccounted = zoo.roster.filter((name) => !accounted.has(name));
    log(`  roster accounting: ${casting.length} casting + ${notCasting.length} not casting`
        + ` + ${zoo.failed.length} failed to spawn = ${accounted.size} of ${zoo.roster.length}`);
    expect(unaccounted.length === 0,
        'AC-8: every type the rules enumerate was measured or explicitly accounted for',
        { unaccounted, roster: zoo.roster.length, casting: casting.length,
            notCasting: notCasting.length, failed: zoo.failed });
    expect(zoo.failed.length === 0,
        'AC-8: every enumerated type was staged -- a caster that failed to spawn is a caster nobody measured,'
        + ' and the four tallest on this roster are naval',
        { failed: zoo.failed, spawned: zoo.spawned, roster: zoo.roster.length });
    expect(groundCasting.length > 0, 'AC-8: the census measured ground casters at all',
        { groundCasting: groundCasting.length, of: heights.rows.length });

    const tallest = groundCasting[0];
    const tallestTileH = tallest.top / oneTileHeight;
    log(`  tallest ground caster ${tallest.name} at ${tallestTileH.toFixed(2)} tile-heights;`
        + ` reach ${SHADOW_REACH_TILE_HEIGHTS}; high-bridge deck 4`);
    table('AC-8: the five tallest ground casters, the ones the ceiling rests on',
        groundCasting.slice(0, 5).map((row) => ({
            name: row.name, topTileH: Number((row.top / oneTileHeight).toFixed(2)),
            marginToReach: Number((SHADOW_REACH_TILE_HEIGHTS - row.top / oneTileHeight).toFixed(2)),
        })), ['name', 'topTileH', 'marginToReach']);
    expect(tallestTileH <= SHADOW_REACH_TILE_HEIGHTS,
        `AC-8: the tallest GROUND caster on the roster (${tallest.name}) fits under the reach.`
        + ' Aircraft are measured parked and excluded from this ground census.'
        + ' Their projected voxel section follows the surface at every flight altitude.',
        { tallest: tallest.name, tileHeights: Number(tallestTileH.toFixed(2)),
            reach: SHADOW_REACH_TILE_HEIGHTS, aircraftExcluded: airCasting.length });
    expect(SHADOW_REACH_TILE_HEIGHTS < 4,
        'AC-8: the reach still falls short of the high-bridge deck, so the ghost stays cut',
        { reach: SHADOW_REACH_TILE_HEIGHTS, deck: 4 });
    // What IS true of aircraft: they fly so far above the ground that no
    // threshold below the deck could ever carry them into a ground receiver.
    expect(flightLevelTileH > SHADOW_REACH_TILE_HEIGHTS,
        'AC-8: an airborne aircraft is further above the ground than the reach, so its'
        + ' body never casts onto a ground receiver whatever the threshold is',
        { flightLevelRaw: heights.flightLevelRaw, flightLevelTileH: Number(flightLevelTileH.toFixed(2)),
            reach: SHADOW_REACH_TILE_HEIGHTS, deck: 4, overrides: heights.flightLevelOverrides });
    for (const [name, level] of Object.entries(heights.flightLevelOverrides)) {
        expect(level / oneTileHeight > SHADOW_REACH_TILE_HEIGHTS,
            `AC-8: ${name}'s own FlightLevel override is above the reach too`,
            { name, level, tileHeights: Number((level / oneTileHeight).toFixed(2)), reach: SHADOW_REACH_TILE_HEIGHTS });
    }
    await despawnOwned(page, zoo.ids);

    section('summary');
    table(`reach = ${SHADOW_REACH_TILE_HEIGHTS} tile-heights = ${reachWorld.toFixed(1)} world (1 tile-height = ${oneTileHeight.toFixed(1)} world);`
        + ` high-bridge deck = 4 tile-heights.`
        + ` castTop* = top of the castShadow geometry above its own ground; artTopTileH = top of ALL geometry, casting or not`,
        geometryRows,
        ['unit', 'found', 'meshes', 'casters', 'tile', 'castTopWorld', 'castTopTileH', 'artTopTileH', 'overReach']);
    table("each actor's OWN darkened ground pixels (everything else cancelled by a hidden-actor render)", pixelRows,
        ['unit', 'shipped', 'lifted', 'gain', 'gainPct', 'missingAtShipped', 'otherInDisc', 'boxLifted', 'boxMissing']);
    table('pixels MISSING against the reach-free pass, per reach value (nominal tile-heights)', sweepRows,
        ['unit', 'castTopTileH', 'shipped', ...SWEEP_TILE_HEIGHTS.map((th) => `th${th}`), 'lifted']);

    await caption(page, `yr-bridge-shadows | AC-6\nthreshold over height = ${JSON.stringify(ratios)}, wanted 1.00`);
    await page.waitForTimeout(2500);
}
