// A shadow-casting vehicle DRIVING across a high bridge shadows the surface it
// is standing on at every moment of the crossing -- the deck while it is on the
// bridge, the ground while it is not -- and never the layer below
// (task yr-bridge-shadows, round 3).
//
// The shadow map has two receivers: the ground quad (`map_surface_shadow`) and
// one `bridge_deck_shadow` quad per high-bridge piece, both reach-limited
// (`ReachLimitedShadowMaterial`: a receiver ignores an occluder more than
// SHADOW_REACH_TILE_HEIGHTS nearer the light than itself). Before the reach
// limit the ground quad under a bridge also darkened ~1.7 tiles down-right of a
// tank on the deck -- a ghost retail never draws, and the defect the user
// reported: the shadow falls on the water instead of the bridge, and shows
// through the deck as if projected in the wrong place.
//
// Grouped scene, one map (Meat Grinder, for its high bridges), speed 6:
//   AC-1  a Rhino PLACED on the deck darkens the deck receiver under itself and
//         leaves the ground receiver below it alone; a Rhino on flat ground
//         still has its normal shadow on the ground receiver.
//   AC-2  an empty bridge renders identically whether its deck receivers are
//         visible or hidden (the receiver is fully transparent where nothing
//         casts).
//   AC-4  a fresh Rhino DRIVES bank -> head -> deck -> head -> far bank and
//         back, twice, with NO onBridge preset: the sim flips `onBridge` and
//         adds the bridge's `tileElevation` itself (MoveTrait.ts:239-243). At
//         every sample the receiver at the tank's own elevation carries its
//         shadow, and ground more than SHADOW_REACH_TILE_HEIGHTS below the tank
//         stays clean.
//   AC-5  across each `onBridge` flip the shadow does not jump: the centroid of
//         the darkened pixels stays within one tile of the tank's own projected
//         screen position.
//
// Evidence is a readback of the world scene rendered with the receivers toggled
// (R0 none, R1 ground only, R2 deck only, R3 both) and diffed per pixel inside
// regions projected from the sim positions -- `page.screenshot` captures the
// canvas black on this machine, so the pixels come from `gl.readPixels` right
// after a render in the same task. Only counts, boxes and centroids cross the
// bridge. For the moving act the sim read, the light direction, every region
// centre and the render all happen in ONE `page.evaluate`, so a moving tank's
// projection can never be a tick stale; that readback is cropped to the
// regions' bounding box, which is about a third of the viewport.
//
// Run:  E2E_PORT=<port> E2E_VIDEO=1 bun run e2e bridge-deck-shadow
// Knob: E2E_SHADOW_REACH_OVERRIDE=<ndc depth> sets both receivers' `shadowReach`
//       uniform before the readback and is deliberately NOT restored, so the
//       whole run continues reach-free; `1.0` disables the reach limit and is
//       how the RED run reproduces the ghost on purpose.
//       `E2E_SHADOW_REACH_OVERRIDE_AT=moving` holds the override back until the
//       drive, so the static acts still pass and the run reaches AC-4.
//       RED shape, measured 2026-09-05 on Meat Grinder's ry spans:
//         - AC-1, override from the start: the coarse `ghost` annulus under the
//           placed tank goes 0 -> ~3.5 k px while `deck` stays where it was
//           (3512 against 234 on the ry 108-130 span).
//         - the drive, override held to `moving`: the run dies on the first
//           sample whose projected shadow point lands on ground out of reach --
//           sample 5 of the run, two steps past the bridge head -- on the AC-4
//           clause `no ghost on the ground 4 tile-heights below`. `ghost.R1`
//           goes 0 -> ~3 k and `band.R1` with it, while `own.R2` is UNCHANGED
//           around 800 (the deck receiver sits at the caster's own level and
//           was always within reach) and `own.R1` stays 0, because the ghost
//           lands ~1.7 tiles down-light, outside the r 0.9 disc. That last
//           number is the user's report exactly: the shadow is not under the
//           tank, it is on the layer below and to the side. AC-5's centroid
//           offset climbs past 2 tiles over the same samples, but it is judged
//           after the drive on purpose, so AC-4's own clauses fail first.
//       Both spans of Meat Grinder are staged by the same code and either may
//       be picked, so the pixel counts above are quoted as magnitudes; the run
//       prints the exact numbers it measured.
//
// Act "under the span" (task yr-under-bridge-shadow-on-deck, yr-port 5.5ad),
// between AC-2 and the drive:
//   5.5ad AC-1  a Rhino standing on the GROUND under the high span: the ground
//               receiver darkens 0 pixels of the deck sprite above it.
//   5.5ad AC-2  a tree standing on the ground under the span: the terrain
//               layer's baked shadow batch darkens 0 pixels of the deck sprite.
//   5.5ad AC-7  is the rest of this scenario (the deck still darkens under a
//               tank on it): AC-1 and AC-4 above.
// Five renders per caster in one `page.evaluate`, the deck sprites of the span
// toggled (MeshBatchManager rebuilt, as in bridge-end-cells.mjs) and the
// shadow source toggled:
//     A  deck on,  source on      B  deck on,  source off
//     C  deck off, source on      D  deck off, source off
// `mask` = B differs from D: the deck sprite's own pixels. `exposure` = mask
// pixels where C is darker than D: the caster's shadow that lies under the
// deck at all, i.e. the SIZE of the test -- a cell whose shadow the ravine
// wall hides would report 0 on the deck and mean nothing by it, so the act
// walks the deck cells nearest mid-span until the exposure clears a floor.
// `onDeck` = mask pixels the deck covers fully where A differs from B at all: the
// shadow showing through the deck. `onOutline` = the same where the multisampled
// edge of a deck piece mixes in what lies behind it (SPEC-SHDW-29): the outline,
// and the one-pixel seam between two pieces. Render E (B without the terrain
// surface) tells them apart: only a mixed pixel changes with the terrain.
// Retail draws a shadow inside its caster's draw call, so the deck covers it;
// the assertions are onDeck === 0 and onOutline under a cap.
// RED knob: E2E_GROUND_SHADOW_SLOT_OVERRIDE=legacy restores the pre-fix
//       transparent ground receiver (order 5) and transparent tree-shadow
//       batch (`drawInCasterSlot`, bridgeRenderOrder.ts). It is set on
//       `__ra2debug` from the menu, before the map loads and the meshes are
//       built. Under it onDeck climbs towards the exposure for both casters.
import { toSkirmish } from '../lib/browser.mjs';
import {
    ObjectType, OrderType, revealCast, frameCast, markAction, caption, castSelect,
    orderUnitsAtTile,
} from '../lib/game.mjs';
import { Coords } from '../../src/game/Coords.ts';
import { SHADOW_REACH_TILE_HEIGHTS } from '../../src/engine/renderable/ShadowCamera.ts';

export const staging = { free: 'The occlusion controls require a land tank and a turret beneath the same span over water.' };

export const description =
    'A tank driving across a high bridge keeps its shadow on the surface it stands on -- the deck while on the bridge, the ground while off it -- and never on the layer below';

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

/** Region radii for the moving act, in screen tiles.
 *  `own` is the receiver at the tank's own elevation; `ghost` is the tight disc
 *  at the point the tank's shadow WOULD land on the ground below if the reach
 *  limit were off; `band` is round 1's coarse annulus; `wide` is the same disc
 *  without the hole, whose centroid AC-5 measures (a centroid taken inside
 *  `own` alone is bounded by `own`'s radius and would prove nothing). */
const MOVING = { own: 0.9, ghost: 1.5, band: 4.0, wide: 4.0 };
/** Ground darkening the coarse annulus may still show mid-span (round 1's number). */
const BAND_ALLOWANCE = 60;
/** A moving hull is rotated and the r 0.9 disc clips a diagonal shadow harder
 *  than a standing one, so the floor is a smaller fraction of the static
 *  control shadow than round 1's 0.5. */
const FLOOR_FRACTION = 0.35;
const FRAME_PADDINGS = [0.85, 0.7, 0.55, 0.45, 0.35];
/** Cheap probe period, and the longest a readback may be skipped for. */
const PROBE_MS = 80;
const READBACK_MS = 1200;
/** Only read back while the tank is this close to the span. */
const NEAR_SPAN_TILES = 4;
/** How many steps either side of a span end count as the seam, where the bank
 *  ground and the deck quad stand at the same absolute height. */
const SEAM_TILES = 2;
/** How many `deck`-class axis steps the span must offer, per crossing. A step
 *  is `deck` only past the seam at either end, so the span has to be
 *  MIN_DECK_STEPS + 2 * (SEAM_TILES + 1) cells long before the AC-4 deck
 *  clauses can be claimed at all -- and a span that cannot reach it is a
 *  STAGING failure, not a red assertion about the engine. */
const MIN_DECK_STEPS = 4;
const MIN_LANE_CELLS = MIN_DECK_STEPS + 2 * (SEAM_TILES + 1);
/** How many samples must have actually EVALUATED each conditional clause. A
 *  clause whose precondition never held discharges nothing, and a run in which
 *  that happened must go red rather than green. */
const MIN_GHOST_SAMPLES = 4;
const MIN_MIDSPAN_SAMPLES = 2;
/** Per crossing, how many distinct deck steps of the span the READBACK samples
 *  must reach. Not a share of the span: a readback stalls the page for
 *  hundreds of ms (measured 2026-11-25: tick gaps up to 33 between samples,
 *  65-71% of a 17-step span per crossing), so the share it reaches is a fact
 *  about this machine, not about the engine. Which steps the tank actually
 *  drove is recorded in the page on every game tick instead, and that record
 *  must be complete. */
const MIN_DECK_STEPS_PER_CROSSING = MIN_DECK_STEPS;
/** Standing still this long, off the leg target, is a stuck drive. */
const STUCK_SECONDS = 6;
/** Per leg. A Rhino crosses a Meat Grinder span in well under this. */
const LEG_SECONDS = 90;
/** AC-5 tolerance: the shadow's centroid stays within one tile of the tank. */
const CENTROID_TILES = 1;

/** Under-span act: the disc around the caster's ground point, in screen tiles. */
const UNDER_RADIUS = 3.0;
/** Under-span act: the least exposure (shadow pixels under the deck sprite with
 *  the deck hidden) that makes onDeck === 0 mean anything, at 67.1 px per tile;
 *  scaled by (tilePx / 67.1)^2 like SPEC-SHDW-23's floors. */
const UNDER_MIN_EXPOSURE = 40;
const UNDER_REFERENCE_TILE_PX = 67.1;
// Stock infantry SHPs hold no shadow pixels (measured 2026-12-27: gi, cons, dog, init, seal...), so no soldier here.
// 5.5by: sprites that draw their own baked shadow: cast key, kind, type, exposure floor.
const BAKED_CASTERS = [
    ['underBuilding', 'building', 'NALASR', UNDER_MIN_EXPOSURE],
];
/** Outline pixels a shadow may change at UNDER_REFERENCE_TILE_PX: the cap of 5.5ae AC-8. */
const UNDER_OUTLINE_CAP = 72;
const underOutlineCap = (shot) => UNDER_OUTLINE_CAP * (shot.tilePx / UNDER_REFERENCE_TILE_PX) ** 2;
/** Under-span act: deck cells tried per caster, nearest mid-span first. */
const UNDER_TRIES = 8;
/** Under-span act: a fresh caster's renderable and the shadow map need a few frames. */
const UNDER_SETTLE_MS = 500;
const LEGACY_SLOT = 'legacy';

const TILE_HEIGHT_WORLD = Coords.tileHeightToWorld(1);
const LEPTONS_PER_TILE = Coords.LEPTONS_PER_TILE;

const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);
const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));

/**
 * Stage the whole scene from the engine's own bridge index rather than a tile
 * sweep: high-bridge head tiles -> the bridge specs they belong to -> every
 * tile of each high span (`Bridges.ts:485,496,506`). The LONGEST high span
 * within reach of the MCV wins -- round 1 took the nearest deck cell, which
 * says nothing about whether a tank can drive the span end to end.
 *
 * Places: one tank ON the mid-span deck cell with `onBridge` preset (AC-1, the
 * way Game.ts places a map-authored unit on a bridge) and one on flat open
 * ground away from every bridge (AC-1's control). The moving act's tank is
 * spawned later, on a bank, with nothing preset.
 */
const stageRoute = (page, tankName, minSeparationTiles, routeClearanceTiles, minLaneCells) => page.evaluate(
    ([unitName, vehicleType, minSeparation, routeClearance, minLane]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const me = debug.localPlayer;
        const map = game.map;
        const mcv = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
        if (!mcv) return { error: 'the local player owns no spawned vehicle to anchor on' };
        const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
        const highBridgeAt = (tile) => {
            const bridge = tile && map.tileOccupation.getBridgeOnTile(tile);
            return bridge?.isHighBridge?.() ? bridge : null;
        };

        const heads = map.bridges.findMapHighBridgeHeadTiles();
        if (!heads.size) return { error: 'this map has no high-bridge head tiles' };
        const specs = map.bridges.findBridgeSpecsForHeadTiles(heads).filter((spec) => spec.isHigh);
        if (!specs.length) return { error: 'no high bridge spec on this map' };

        const spans = [];
        const axisOf = (span) => span.axis;
        for (const spec of specs) {
            const axis = spec.start.rx !== spec.end.rx ? 'rx' : 'ry';
            const cross = axis === 'rx' ? 'ry' : 'rx';
            const deck = [];
            for (const tile of map.bridges.findAllBridgeTiles(spec)) {
                const bridge = highBridgeAt(tile);
                if (bridge && tile.onBridgeLandType !== undefined) deck.push({ tile, bridge });
            }
            if (!deck.length) continue;
            // One drivable lane: the median cross coordinate at each step along
            // the axis, so the route is a line and not the 3-wide deck.
            const byAxis = new Map();
            for (const cell of deck) {
                const key = cell.tile[axis];
                if (!byAxis.has(key)) byAxis.set(key, []);
                byAxis.get(key).push(cell);
            }
            const lane = [...byAxis.entries()].sort((a, b) => a[0] - b[0]).map(([, cells]) => {
                cells.sort((a, b) => a.tile[cross] - b.tile[cross]);
                return cells[Math.floor(cells.length / 2)];
            });
            spans.push({ spec, axis, cross, deck, lane });
        }
        if (!spans.length) return { error: 'no high span carried a drivable deck tile' };

        const reachable = spans.filter((span) => {
            const mid = span.lane[Math.floor(span.lane.length / 2)].tile;
            return cheb(mid, mcv.tile) <= 25;
        });
        const pool = reachable.length ? reachable : spans;
        pool.sort((a, b) => b.lane.length - a.lane.length);
        const span = pool[0];
        if (span.lane.length < minLane) {
            return { error: `the longest high span near the MCV runs ${span.lane.length} cells along`
                + ` ${axisOf(span)} from ${span.lane[0].tile.rx},${span.lane[0].tile.ry} to`
                + ` ${span.lane[span.lane.length - 1].tile.rx},${span.lane[span.lane.length - 1].tile.ry};`
                + ` ${minLane} are needed before any of them is far enough from a bridge head to`
                + ` count as deck (spans on this map: ${spans.map((s) => s.lane.length).join(', ')})` };
        }

        const rules = game.rules.getObject(unitName, vehicleType);
        const passable = (tile) => map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;

        // Banks: from each end of the lane step OUTWARD along the span axis to
        // the first tile carrying no bridge, then two more, to a free passable
        // cell -- the staging spot the crossing starts and ends on.
        const bankFrom = (endCell, step) => {
            const axis = span.axis;
            const base = endCell.tile;
            let offBridge = null;
            for (let offset = 1; offset <= 12; offset++) {
                const rx = axis === 'rx' ? base.rx + step * offset : base.rx;
                const ry = axis === 'ry' ? base.ry + step * offset : base.ry;
                const tile = map.tiles.getByMapCoords(rx, ry);
                if (!tile) break;
                if (!map.tileOccupation.getBridgeOnTile(tile)) { offBridge = { tile, offset }; break; }
            }
            if (!offBridge) return null;
            for (let extra = 2; extra <= 6; extra++) {
                const rx = axis === 'rx' ? base.rx + step * (offBridge.offset + extra) : base.rx;
                const ry = axis === 'ry' ? base.ry + step * (offBridge.offset + extra) : base.ry;
                const tile = map.tiles.getByMapCoords(rx, ry);
                if (!tile || map.tileOccupation.getBridgeOnTile(tile)) continue;
                if (!passable(tile) || map.tileOccupation.getObjectsOnTile(tile).length) continue;
                return tile;
            }
            return null;
        };
        const bankA = bankFrom(span.lane[0], -1);
        const bankB = bankFrom(span.lane[span.lane.length - 1], +1);
        if (!bankA || !bankB) {
            return { error: `no free passable bank staging cell off ${bankA ? 'the far' : 'the near'} end of the span` };
        }

        // Runtime proof this really is a HIGH bridge and not a low, passable one.
        const midCell = span.lane[Math.floor(span.lane.length / 2)];
        const proof = {
            isHighBridge: midCell.bridge.isHighBridge(),
            tileElevation: midCell.bridge.tileElevation,
            onBridgeLandType: midCell.tile.onBridgeLandType,
            bankZ: Math.min(bankA.z, bankB.z),
            deckZ: midCell.tile.z,
            bankMinusDeckZ: Math.min(bankA.z, bankB.z) - midCell.tile.z,
        };

        // The route really crosses the deck: the pathfinder's own answer, not
        // ours. `Terrain.computePath`'s second parameter is *isInfantry*
        // (misnamed `onBridge` in the port), hence the `false`.
        const path = map.terrain.computePath(rules.speedType, false, bankA, false, bankB, false, {});
        const pathNodes = path.map((node) => ({
            rx: node.tile.rx, ry: node.tile.ry, z: node.tile.z,
            onBridge: !!node.onBridge, high: !!node.onBridge?.isHighBridge?.(),
        }));
        const onSpan = pathNodes.filter((node) => node.high).length;

        // Open ground for the control tank: flat, passable, off any bridge, and
        // nothing standing in its 5x5 neighbourhood -- a tree one cell over
        // hides the shadow (round 1's first pick sat behind a bush: 82 px).
        // At the BANKS' height, not the deck tile's: the ground under a high
        // bridge is the riverbed, and a control tank staged there dropped most
        // of its shadow onto water, which the ground receiver does not cover
        // (measured 2026-09-05: 138 darkened px in the whole view, against
        // round 1's 872). The banks are also the surface the moving tank
        // actually drives on off the bridge, so the control matches it.
        const controlZ = Math.min(bankA.z, bankB.z);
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
        // Screen distance in tile-diagonals (one tile along x projects to
        // (30, 15) px at zoom 1), so the control tank's shadow skirt stays
        // outside every disc the scenario samples: ring 5 on the map diagonal is
        // only 4.5 tiles on screen, which put a legitimate shadow in the band.
        const screenTiles = (dx, dy) => Math.hypot((dx - dy) * 30, (dx + dy) * 15) / Math.hypot(30, 15);
        const routeCells = [bankA, ...span.lane.map((cell) => cell.tile), bankB];
        const clearOfRoute = (tile) => Math.min(...routeCells.map((cell) =>
            screenTiles(tile.rx - cell.rx, tile.ry - cell.ry)));
        const findControl = (routeClearanceWanted) => {
            for (let ring = 5; ring <= 14; ring++) {
                for (let dx = -ring; dx <= ring; dx++) {
                    for (let dy = -ring; dy <= ring; dy++) {
                        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                        const tile = map.tiles.getByMapCoords(midCell.tile.rx + dx, midCell.tile.ry + dy);
                        if (!tile || !openGround(tile) || tile.z !== controlZ) continue;
                        if (screenTiles(dx, dy) < minSeparation) continue;
                        if (routeClearanceWanted !== null && clearOfRoute(tile) < routeClearanceWanted) continue;
                        let nearBridge = false;
                        for (let ox = -3; ox <= 3 && !nearBridge; ox++) {
                            for (let oy = -3; oy <= 3; oy++) {
                                const near = map.tiles.getByMapCoords(tile.rx + ox, tile.ry + oy);
                                if (near && map.tileOccupation.getBridgeOnTile(near)) { nearBridge = true; break; }
                            }
                        }
                        if (!nearBridge) return tile;
                    }
                }
            }
            return null;
        };
        let controlClearance = routeClearance;
        let control = findControl(routeClearance);
        if (!control) { controlClearance = null; control = findControl(null); }
        if (!control) return { error: `no flat open ground within 14 tiles of the deck cell ${midCell.tile.rx},${midCell.tile.ry}` };

        const bridgeTank = game.createUnitForPlayer(rules, me);
        bridgeTank.onBridge = true;
        bridgeTank.position.tileElevation = midCell.bridge.tileElevation ?? 4;
        game.spawnObject(bridgeTank, midCell.tile);
        const controlTank = game.createUnitForPlayer(rules, me);
        game.spawnObject(controlTank, control);

        window.__e2eCast = { game, bridge: bridgeTank, control: controlTank, deck: midCell.bridge };
        window.__e2eRoute = { bankA, bankB, mid: midCell.tile, axis: span.axis };
        // Every deck cell and bridge piece of the span, for the under-span act
        // (yr-under-bridge-shadow-on-deck): it hides the pieces' sprites and
        // stands casters on the ground below the deck cells.
        window.__e2eSpan = {
            deckTiles: span.deck.map((cell) => cell.tile),
            bridges: [...new Set(span.deck.map((cell) => cell.bridge))],
            mid: midCell.tile, axis: span.axis, cross: span.cross,
        };
        return {
            mcv: [mcv.tile.rx, mcv.tile.ry],
            spans: spans.length, laneCells: span.lane.length, deckCells: span.deck.length,
            axis: span.axis,
            deck: [midCell.tile.rx, midCell.tile.ry, midCell.tile.z],
            deckPiece: midCell.bridge.name,
            bankA: [bankA.rx, bankA.ry, bankA.z],
            bankB: [bankB.rx, bankB.ry, bankB.z],
            lane: span.lane.map((cell) => [cell.tile.rx, cell.tile.ry]),
            deckTiles: span.deck.map((cell) => [cell.tile.rx, cell.tile.ry]),
            proof,
            pathLength: pathNodes.length, pathOnSpan: onSpan, pathNodes,
            bridgeId: bridgeTank.id, controlId: controlTank.id,
            control: [control.rx, control.ry, control.z],
            controlRouteClearance: Number(clearOfRoute(control).toFixed(2)),
            controlClearanceWanted: controlClearance,
            separationTiles: Number(screenTiles(control.rx - midCell.tile.rx, control.ry - midCell.tile.ry).toFixed(2)),
        };
    }, [tankName, ObjectType.Vehicle, minSeparationTiles, routeClearanceTiles, minLaneCells]);

/** Where the placed bridge tank is, as the sim sees it (AC-1's settle probe). */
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

/** Spawn the moving act's tank on bank A with NOTHING preset: the sim itself
 *  has to set `onBridge` and add the deck's `tileElevation` as it drives. */
const spawnMover = (page, tankName) => page.evaluate(([unitName, vehicleType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const route = window.__e2eRoute;
    const rules = game.rules.getObject(unitName, vehicleType);
    const unit = game.createUnitForPlayer(rules, debug.localPlayer);
    try {
        game.spawnObject(unit, route.bankA);
    } catch (error) {
        return { error: `could not spawn the mover on bank A: ${error}` };
    }
    window.__e2eCast.mover = unit;
    return {
        id: unit.id, tile: [unit.tile.rx, unit.tile.ry, unit.tile.z],
        onBridge: !!unit.onBridge, elev: unit.tileElevation,
        hp: unit.healthTrait.getHitPoints(),
    };
}, [tankName, ObjectType.Vehicle]);

/** Cheap per-poll sim state of the moving tank (no render, ~15 ms). */
const moverProbe = () => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const tank = cast.mover;
    const game = cast.game;
    const bridge = game.map.tileOccupation.getBridgeOnTile(tank.tile);
    const shroud = game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
    return {
        tick: game.currentTick,
        rx: tank.tile.rx, ry: tank.tile.ry, tileZ: tank.tile.z,
        onBridge: !!tank.onBridge, elev: tank.tileElevation,
        bridgeElev: bridge?.tileElevation ?? null,
        high: !!bridge?.isHighBridge?.(),
        hp: tank.healthTrait.getHitPoints(),
        tasks: tank.unitOrderTrait.getTasks().length,
        // `MoveTrait.moveState` is `private` in TypeScript (`MoveTrait.ts:103`)
        // and read here at runtime, for the stuck-drive diagnosis only; a rename
        // turns this column null without failing anything, so the symbol is
        // named for the grep.
        moveState: tank.moveTrait?.moveState ?? null,
        shrouded: shroud.isShrouded(tank.tile, tank.tileElevation ?? 0),
    };
};

/**
 * Render the world scene with the receivers toggled and count, inside each
 * region, the pixels a receiver darkened. Runs entirely in the page and returns
 * numbers only. `reachOverride`, when set, is written into both receivers'
 * `shadowReach` uniform first (the RED knob).
 *
 * Two modes. With `regions` (the static acts) the caller supplies world points
 * it read earlier. With `mover` (the moving act) the tank's live position, the
 * light direction and every region centre are computed HERE, in the same task
 * as the render, and the readback is cropped to their bounding box.
 */
const readback = (page, options) => page.evaluate(({
    reachOverride, regions, mover, moving, tightBox, threshold, crop,
    tileHeightWorld, leptonsPerTile,
}) => {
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
    if (reachOverride !== null && reachOverride !== undefined) {
        for (const mesh of receivers) {
            if (!mesh.material.uniforms?.shadowReach) throw new Error(`${mesh.name} has no shadowReach uniform to override`);
            mesh.material.uniforms.shadowReach.value = reachOverride;
        }
    }

    // The exact rect Renderer.render hands to GL for this scene (device px,
    // GL origin at the bottom-left), so a readback lines up with the projection.
    // This is `computeSceneViewport` (`src/engine/gfx/Renderer.ts:89-107`)
    // reproduced line for line -- the duplication is forced by the
    // `page.evaluate` boundary, which takes a source string with no imports.
    // Its rounding rule is pinned by `src/test/engine/ShroudPixelGrid.test.ts:87`;
    // a change there has to be mirrored here or every region centre shifts.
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

    // Sim position -> device pixel inside `rect` (GL orientation). This needs
    // only the camera matrices, which the game's own render loop keeps current,
    // so it is safe to project BEFORE the toggled renders below.
    const project = (x, y, z) => {
        const v = new Vector3(x, y, z).project(camera);
        return { x: (v.x + 1) / 2 * rect.width, y: (v.y + 1) / 2 * rect.height };
    };
    // One tile along the iso diagonal, in device pixels, for the region radii.
    const origin = project(0, 0, 0);
    const oneTile = project(leptonsPerTile, 0, 0);
    const tilePx = Math.hypot(oneTile.x - origin.x, oneTile.y - origin.y);

    // ---- the moving act computes its own regions from the live sim state ----
    let sim = null;
    if (mover) {
        const tank = window.__e2eCast[mover];
        if (!tank) throw new Error(`readback: no cast member '${mover}'`);
        const game = debug.game;
        const p = tank.position.worldPosition;
        let light = null;
        scene.traverse((object) => { if (object.isDirectionalLight) light = object; });
        if (!light) throw new Error('no directional light in the scene');
        const dir = new Vector3(
            light.target.position.x - light.position.x,
            light.target.position.y - light.position.y,
            light.target.position.z - light.position.z,
        ).normalize();
        const elevation = tank.tileElevation ?? 0;
        // Both ends of the drop are absolute heights in tile units, the way
        // `ObjectPosition.setWorldPosition` builds one (`ObjectPosition.ts:204`:
        // `tileHeightToWorld(tile.z + rampHeight + tileElevation)`). The tank's
        // end comes straight off its world Y, so its own ramp height is already
        // in it; the ground's end adds the landing tile's ramp height through
        // the engine's own interpolation rather than a mirrored formula.
        // Dropping `rampHeight` on one side alone puts the ghost centre a whole
        // terrain step out wherever the ground under the span is not flat.
        // `ObjectPosition.interpolateRampHeight` (`ObjectPosition.ts:184`) carries
        // no access modifier, so this is a public method reached across the
        // page boundary -- named here only so a rename greps; it would throw on
        // this line rather than fail an assertion, which is the loud outcome.
        const rampInterp = tank.position.interpolateRampHeight.bind(tank.position);
        const surfaceOf = (tile) => tile.z + (tile.rampType !== 0 ? rampInterp(0.5, 0.5, tile.rampType) : 0);
        const tankHeightTiles = p.y / tileHeightWorld;
        let ghostAt = null;
        let ghostTile = null;
        let ghostDrop = null;
        if (dir.y < -1e-6) {
            // Two passes: the first lands somewhere using the tank's own tile
            // as the guess for the surface, the second re-aims at the height of
            // the tile it actually landed on.
            let surfaceTiles = surfaceOf(tank.tile);
            for (let pass = 0; pass < 2; pass++) {
                const drop = (tankHeightTiles - surfaceTiles) * tileHeightWorld;
                if (!(drop > 0)) { ghostAt = null; ghostTile = null; ghostDrop = null; break; }
                const along = drop / -dir.y;
                ghostAt = [p.x + dir.x * along, p.y + dir.y * along, p.z + dir.z * along];
                // Floor, not round: `Math.floor(world / LEPTONS_PER_TILE)` is how
                // the engine itself turns a world point into a tile
                // (Projectile.ts:895, DockTrait.ts:241).
                const tile = game.map.tiles.getByMapCoords(
                    Math.floor(ghostAt[0] / leptonsPerTile), Math.floor(ghostAt[2] / leptonsPerTile));
                if (!tile) { ghostTile = null; ghostDrop = null; break; }
                ghostTile = { rx: tile.rx, ry: tile.ry, z: tile.z, ramp: tile.rampType };
                surfaceTiles = surfaceOf(tile);
                ghostDrop = Number((tankHeightTiles - surfaceTiles).toFixed(3));
            }
        }
        const centre = [p.x, p.y, p.z];
        regions = { own: { at: centre, radius: moving.own } };
        if (ghostAt) regions.ghost = { at: ghostAt, radius: moving.ghost };
        regions.wide = { at: centre, radius: moving.wide };
        regions.band = { at: centre, radius: moving.band, minus: 'own' };
        const bridge = game.map.tileOccupation.getBridgeOnTile(tank.tile);
        const shroud = game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        const screen = project(p.x, p.y, p.z);
        sim = {
            tick: game.currentTick,
            rx: tank.tile.rx, ry: tank.tile.ry, tileZ: tank.tile.z,
            onBridge: !!tank.onBridge, elev: elevation,
            bridgeElev: bridge?.tileElevation ?? null,
            high: !!bridge?.isHighBridge?.(),
            hp: tank.healthTrait.getHitPoints(),
            tasks: tank.unitOrderTrait.getTasks().length,
            moveState: tank.moveTrait?.moveState ?? null,
            shrouded: shroud.isShrouded(tank.tile, elevation),
            world: [p.x, p.y, p.z],
            lightDir: [Number(dir.x.toFixed(4)), Number(dir.y.toFixed(4)), Number(dir.z.toFixed(4))],
            ghostAt, ghostTile, ghostDrop,
            screen: { x: screen.x, y: rect.height - screen.y },
        };
    }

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

    // Read only what the regions can reach: `gl.readPixels` and the pixel loop
    // are the whole cost of a sample, and the moving act takes dozens of them.
    let read = { x0: 0, y0: 0, w: rect.width, h: rect.height };
    if (crop) {
        const pad = 16;
        const lo = { x: Infinity, y: Infinity };
        const hi = { x: -Infinity, y: -Infinity };
        for (const disc of Object.values(discs)) {
            lo.x = Math.min(lo.x, disc.cx - disc.r); hi.x = Math.max(hi.x, disc.cx + disc.r);
            lo.y = Math.min(lo.y, disc.cy - disc.r); hi.y = Math.max(hi.y, disc.cy + disc.r);
        }
        const x0 = Math.max(0, Math.floor(lo.x - pad));
        const y0 = Math.max(0, Math.floor(lo.y - pad));
        const x1 = Math.min(rect.width, Math.ceil(hi.x + pad));
        const y1 = Math.min(rect.height, Math.ceil(hi.y + pad));
        if (x1 > x0 && y1 > y0) read = { x0, y0, w: x1 - x0, h: y1 - y0 };
    }

    const wasVisible = receivers.map((mesh) => mesh.visible);
    const render = (groundOn, deckOn) => {
        ground.visible = groundOn;
        for (const deck of decks) deck.visible = deckOn;
        // Scissor the clear to this scene's own rect. The app runs with
        // `autoClear = false` (`Renderer.ts:205-206`) and clears the whole
        // canvas ONCE per frame before drawing every scene in turn, so an
        // unscoped `clear()` here wipes the HUD's last frame as well -- once
        // per toggled render, four times a sample, ~46 samples a run, which
        // reads as a flicker in the recording.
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
        frames = { R0: render(false, false), R1: render(true, false), R2: render(false, true), R3: render(true, true) };
    } finally {
        // A throw mid-run must not leave the recording showing a world with its
        // shadow receivers switched off: restore and redraw whatever happened.
        receivers.forEach((mesh, index) => { mesh.visible = wasVisible[index]; });
        three.setScissorTest(false);
        debug.renderer.render();
    }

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
    const index = (x, y) => ((y - read.y0) * read.w + (x - read.x0)) * 4;
    const darkened = (a, b, x, y) => {
        const i = index(x, y);
        let drop = 0;
        for (let c = 0; c < 3; c++) {
            const d = a[i + c] - b[i + c];
            if (d < 0) return false;
            drop = Math.max(drop, d);
        }
        return drop >= threshold;
    };
    const differs = (a, b, x, y) => {
        const i = index(x, y);
        return a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2];
    };

    const names = Object.keys(regions);
    const counts = {};
    const boxes = {};
    const sums = {};
    for (const name of names) {
        counts[name] = { R1: 0, R2: 0, R3: 0 };
        boxes[name] = { R1: null, R2: null };
        sums[name] = { R1: [0, 0], R2: [0, 0], R3: [0, 0] };
    }
    const grow = (box, x, y) => box === null
        ? { x0: x, x1: x, y0: y, y1: y }
        : { x0: Math.min(box.x0, x), x1: Math.max(box.x1, x), y0: Math.min(box.y0, y), y1: Math.max(box.y1, y) };
    let wholeR1 = 0;
    let deckBoxDiff = null;
    let deckBoxGround = 0;
    let deckBoxPixels = 0;
    for (let y = read.y0; y < read.y0 + read.h; y++) {
        for (let x = read.x0; x < read.x0 + read.w; x++) {
            const d1 = darkened(frames.R0, frames.R1, x, y);
            const d2 = darkened(frames.R0, frames.R2, x, y);
            const d3 = darkened(frames.R0, frames.R3, x, y);
            if (d1) wholeR1++;
            if (d1 || d2 || d3) {
                for (const name of names) {
                    if (!inRegion(name, x, y)) continue;
                    if (d1) { counts[name].R1++; boxes[name].R1 = grow(boxes[name].R1, x, y); sums[name].R1[0] += x; sums[name].R1[1] += y; }
                    if (d2) { counts[name].R2++; boxes[name].R2 = grow(boxes[name].R2, x, y); sums[name].R2[0] += x; sums[name].R2[1] += y; }
                    if (d3) { counts[name].R3++; sums[name].R3[0] += x; sums[name].R3[1] += y; }
                }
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
    const centroids = {};
    for (const name of names) {
        centroids[name] = {};
        for (const pass of ['R1', 'R2', 'R3']) {
            const n = counts[name][pass];
            centroids[name][pass] = n === 0 ? null : {
                x: Number((sums[name][pass][0] / n).toFixed(1)),
                y: Number((rect.height - sums[name][pass][1] / n).toFixed(1)),
            };
        }
    }
    return {
        rect, read, ratio, tilePx: Number(tilePx.toFixed(1)),
        receivers: receivers.length, reaches, reachOverride: reachOverride ?? null,
        regions: Object.fromEntries(Object.entries(discs).map(([name, disc]) => [name, toTopLeft(disc)])),
        counts, centroids, sim,
        boxes: Object.fromEntries(Object.entries(boxes).map(([name, pair]) => [name, Object.fromEntries(
            Object.entries(pair).map(([k, box]) => [k, box && { x0: box.x0, x1: box.x1, y0: rect.height - box.y1, y1: rect.height - box.y0 }]))])),
        wholeR1,
        deckBox: deckBox && { ...deckBox, y0: rect.height - deckBox.y1, y1: rect.height - deckBox.y0 },
        deckBoxPixels, deckBoxDiff, deckBoxGround,
    };
}, options);

/**
 * Under-span act: the free deck cells of the span, ground a Rhino can stand on
 * first, then nearest mid-span; and a tree type that already stands on this
 * map, so its art is in the terrain layer's aggregate (MapSpriteBatchLayer
 * throws on a type it did not aggregate).
 */
const underCandidates = (page, tankName) => page.evaluate(([unitName, vehicleType]) => {
    const game = window.__ra2debug.game;
    const map = game.map;
    const span = window.__e2eSpan;
    if (!span) return { error: 'no span record: stageRoute did not run' };
    const rules = game.rules.getObject(unitName, vehicleType);
    const land = (tile) => map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;
    const occupied = (tile) => map.tileOccupation.getObjectsOnTile(tile).some((object) => !object.isOverlay?.());
    const rows = span.deckTiles.filter((tile) => !occupied(tile)).map((tile) => ({
        rx: tile.rx, ry: tile.ry, z: tile.z, land: land(tile),
        fromMid: Math.abs(tile[span.axis] - span.mid[span.axis]) + 0.1 * Math.abs(tile[span.cross] - span.mid[span.cross]),
    }));
    rows.sort((a, b) => (Number(b.land) - Number(a.land)) || a.fromMid - b.fromMid);
    let tree = null;
    let other = null;
    for (const tile of map.tiles.getAll()) {
        for (const object of map.tileOccupation.getObjectsOnTile(tile)) {
            if (!object.isTerrain?.() || object.rules?.isAnimated || !object.art?.hasShadow) continue;
            if (/^tree/i.test(object.name)) tree ??= object.name; else other ??= object.name;
        }
        if (tree) break;
    }
    return { candidates: rows, tree: tree ?? other };
}, [tankName, ObjectType.Vehicle]);

/** Under-span act: (re)place cast member `key` -- a vehicle or a terrain object -- on `at`. */
const placeUnder = (page, key, kind, typeName, at) => page.evaluate(([who, what, name, tile, types]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const target = game.map.tiles.getByMapCoords(tile.rx, tile.ry);
    if (!target) return { error: `no tile at ${tile.rx},${tile.ry}` };
    if (cast[who]) {
        if (cast[who].isSpawned) game.unspawnObject(cast[who]);
        cast[who].dispose?.();
        delete cast[who];
    }
    const type = types[what];
    const object = what === 'vehicle' || what === 'infantry'
        ? game.createUnitForPlayer(game.rules.getObject(name, type), debug.localPlayer)
        : game.createObject(type, name);
    if (what === 'building') game.changeObjectOwner(object, debug.localPlayer);
    try {
        game.spawnObject(object, target);
    } catch (error) {
        return { error: `could not place ${name} at ${tile.rx},${tile.ry}: ${error}` };
    }
    cast[who] = object;
    return {
        rx: target.rx, ry: target.ry, z: target.z, name: object.name,
        onBridge: !!object.onBridge, elev: object.tileElevation ?? 0,
        worldY: Number(object.position.worldPosition.y.toFixed(1)),
    };
}, [key, kind, typeName, at, {
    vehicle: ObjectType.Vehicle, infantry: ObjectType.Infantry, building: ObjectType.Building, terrain: ObjectType.Terrain,
}]);

/**
 * Under-span act: the renders A-E (see the head of this file) around cast
 * member `who`, with `source` 'ground' (the `map_surface_shadow` receiver),
 * 'trees' (the terrain layer's `map_terrain_layer_shadow` batches) or 'baked'
 * (the subject's own visible `baked_shadow` meshes). Returns
 * counts only.
 */
const underReadback = (page, options) => page.evaluate(({ source, who, radiusTiles, threshold, leptonsPerTile }) => {
    const debug = window.__ra2debug;
    const three = debug.renderer.renderer;
    const worldScene = debug.worldScene;
    const scene = worldScene.scene;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;
    const subject = window.__e2eCast[who];
    if (!subject) throw new Error(`underReadback: no cast member '${who}'`);

    // `computeSceneViewport` (Renderer.ts:89-107) again; see `readback` above
    // for why it is reproduced rather than imported.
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
    const p = subject.position.worldPosition;
    const centre = project(p.x, p.y, p.z);
    const r = radiusTiles * tilePx;
    const x0 = Math.max(0, Math.floor(centre.x - r));
    const y0 = Math.max(0, Math.floor(centre.y - r));
    const read = { x0, y0, w: Math.min(rect.width, Math.ceil(centre.x + r)) - x0, h: Math.min(rect.height, Math.ceil(centre.y + r)) - y0 };
    if (!(read.w > 0 && read.h > 0)) {
        return { error: 'the caster projects outside the world viewport', tilePx, rect };
    }

    // The deck SPRITES of the span: every mesh under each piece's root except
    // its own deck receiver and its baked shadow (yr-high-bridge-baked-shadow),
    // which must keep drawing in every render -- hiding the baked shadow
    // with the deck would put its ground pixels into the mask.
    const deckSprites = [];
    for (const object of window.__e2eSpan.bridges) {
        const root = debug.renderableManager?.getRenderableByGameObject(object)?.get3DObject?.();
        if (!root) continue;
        root.traverse((child) => {
            if (child.isMesh && child.name !== 'bridge_deck_shadow' && child.name !== 'high_bridge_shadow') {
                deckSprites.push(child);
            }
        });
    }
    if (!deckSprites.length) throw new Error('underReadback: found no deck sprite object for the span');
    const sources = [];
    if (source === 'ground') {
        const ground = scene.getObjectByName('map_surface_shadow');
        if (ground) sources.push(ground);
    } else if (source === 'baked') {
        debug.renderableManager?.getRenderableByGameObject(subject)?.get3DObject?.()?.traverse((object) => {
            if (object.name === 'baked_shadow' && object.visible) sources.push(object);
        });
    } else {
        scene.traverse((object) => { if (object.name === 'map_terrain_layer_shadow') sources.push(object); });
    }
    if (!sources.length) throw new Error(`underReadback: no '${source}' shadow mesh in the scene`);
    const state = sources.map((mesh) => ({
        name: mesh.name, transparent: mesh.material.transparent, renderOrder: mesh.renderOrder,
        depthWrite: mesh.material.depthWrite, blending: mesh.material.blending,
    }));

    // Sprites are batched by MeshBatchManager, rebuilt only in WorldScene.update:
    // a visibility flip reaches the GPU only after `updateMeshes`
    // (bridge-end-cells.mjs, measured 2026-09-06). `meshBatchManager` is
    // private in TypeScript (WorldScene.ts) and read here at runtime.
    const batchManager = worldScene.meshBatchManager;
    if (!batchManager?.updateMeshes) throw new Error('underReadback: WorldScene has no meshBatchManager.updateMeshes');
    const rebuild = () => { scene.updateMatrixWorld(false); batchManager.updateMeshes(); };
    const wasDeck = deckSprites.map((mesh) => mesh.visible);
    const wasSource = sources.map((mesh) => mesh.visible);
    const render = (deckOn, sourceOn) => {
        deckSprites.forEach((mesh) => { mesh.visible = deckOn; });
        sources.forEach((mesh) => { mesh.visible = sourceOn; });
        rebuild();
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
    // MapTileLayer.ts: the terrain surface, first in the opaque list.
    const terrain = [];
    scene.traverse((object) => { if (object.isMesh && object.renderOrder === -2 && object.visible) terrain.push(object); });
    if (!terrain.length) throw new Error('underReadback: no terrain surface mesh (renderOrder -2)');
    let A; let B; let C; let D; let E;
    try {
        A = render(true, true); B = render(true, false); C = render(false, true); D = render(false, false);
        terrain.forEach((mesh) => { mesh.visible = false; });
        E = render(true, false);
    } finally {
        terrain.forEach((mesh) => { mesh.visible = true; });
        deckSprites.forEach((mesh, index) => { mesh.visible = wasDeck[index]; });
        sources.forEach((mesh, index) => { mesh.visible = wasSource[index]; });
        rebuild();
        three.setScissorTest(false);
        debug.renderer.render();
    }

    const differs = (a, b, i) => a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2];
    // Darker in `withShadow` than in `without`: no channel brighter, one dropped by `threshold`.
    const darkened = (without, withShadow, i) => {
        let drop = 0;
        for (let c = 0; c < 3; c++) {
            const d = without[i + c] - withShadow[i + c];
            if (d < 0) return false;
            drop = Math.max(drop, d);
        }
        return drop >= threshold;
    };
    const counts = { disc: 0, mask: 0, shadow: 0, exposure: 0, onDeck: 0, onDeckDark: 0, onOutline: 0 };
    for (let y = read.y0; y < read.y0 + read.h; y++) {
        for (let x = read.x0; x < read.x0 + read.w; x++) {
            if ((x - centre.x) ** 2 + (y - centre.y) ** 2 > r * r) continue;
            counts.disc++;
            const i = ((y - read.y0) * read.w + (x - read.x0)) * 4;
            const shadowed = darkened(D, C, i);
            if (shadowed) counts.shadow++;
            if (!differs(B, D, i)) continue;
            counts.mask++;
            if (shadowed) counts.exposure++;
            if (differs(E, B, i)) {
                if (differs(A, B, i)) counts.onOutline++;
                continue;
            }
            if (differs(A, B, i)) counts.onDeck++;
            if (darkened(B, A, i)) counts.onDeckDark++;
        }
    }
    return {
        tilePx: Number(tilePx.toFixed(1)), rect, read,
        centre: { x: Math.round(centre.x), y: Math.round(rect.height - centre.y) },
        deckSprites: deckSprites.length, sources: state, counts,
    };
}, options);

/**
 * Poll the moving tank every `probeMs` and hand each row to `each`, which
 * decides whether the row is worth a full readback. The shared `sample()` does
 * not fit and must not be bent to fit: it has a fixed period, no async per-row
 * hook and no way to trigger off a tile change, and every other scenario uses it.
 */
async function driveWatch(page, { budgetTicks, each, until, probeMs = PROBE_MS }) {
    const rows = [];
    const first = await page.evaluate(moverProbe);
    const startTick = first.tick;
    for (;;) {
        await page.waitForTimeout(probeMs);
        const row = await page.evaluate(moverProbe);
        rows.push(row);
        if (each) await each(row, rows);
        if (until && until(row, rows)) return { rows, done: true, ticks: row.tick - startTick };
        if (row.tick - startTick >= budgetTicks) return { rows, done: false, ticks: row.tick - startTick };
    }
}

export async function run({ page, expect, table, section, log, sample, config }) {
    const previousMap = await page.evaluate((key) => localStorage.getItem(key), MAP_KEY);
    await page.evaluate(([key, file]) => localStorage.setItem(key, file), [MAP_KEY, MAP_FILE]);
    // `"0"` is a meaningful setting (zero reach), so the test is against
    // undefined and blank, not falsiness; anything that is not a finite number
    // would otherwise land in the `shadowReach` uniform as NaN and silently
    // disable every comparison in the shader.
    const rawReach = process.env.E2E_SHADOW_REACH_OVERRIDE;
    let reachOverride = null;
    if (rawReach !== undefined && rawReach.trim() !== '') {
        reachOverride = Number(rawReach);
        if (!Number.isFinite(reachOverride)) {
            throw new Error(`E2E_SHADOW_REACH_OVERRIDE must be a finite number; got "${rawReach}"`);
        }
    }
    // Where the knob starts biting. The override is never restored, so applying
    // it at AC-1 ends the run there; `moving` is how the drive's own assertions
    // get to see a reach-free engine.
    const overrideAt = (process.env.E2E_SHADOW_REACH_OVERRIDE_AT ?? 'ac1').toLowerCase();
    const staticReach = overrideAt === 'moving' ? null : reachOverride;
    const phases = [];
    const phase = async (name) => {
        const tick = await readTick(page);
        phases.push({ phase: name, tick, seconds: Number((tick / 60).toFixed(2)) });
    };
    // The under-span act's RED knob. `drawInCasterSlot` reads it each time it
    // builds a shadow mesh, which happens at map load, so setting it here at the
    // menu is early enough. Written even when unset, so nothing left over on
    // the page can stand in for it.
    const slotOverride = process.env.E2E_GROUND_SHADOW_SLOT_OVERRIDE || null;
    if (slotOverride !== null && slotOverride !== LEGACY_SLOT) {
        throw new Error(`E2E_GROUND_SHADOW_SLOT_OVERRIDE must be "${LEGACY_SLOT}" or unset; got "${slotOverride}"`);
    }
    await page.evaluate((value) => { (window.__ra2debug ??= {}).groundShadowSlotOverride = value; }, slotOverride);
    let cast = null;
    const samples = [];
    const sampleColumns = ['i', 'crossing', 'leg', 'tick', 'tile', 'cls', 'onBridge', 'elev',
        'own1', 'own2', 'own3', 'ghost1', 'band1', 'ghostDrop', 'ghostOk', 'midSpan', 'centroidTiles', 'shrouded'];
    try {
        const speed = await toSkirmish(page);
        const ticksPerSecond = speed.ticksPerSecond;
        log(`  skirmish running at speed ${config.gameSpeed} (lobby ${speed.lobbySpeed}, x${speed.speed} = ${ticksPerSecond} ticks/s)`);
        expect(speed.speed === 4 && config.gameSpeed === 6,
            'the game runs at speed 6, the speed network games use (60 ticks/s -> multiplier 4)', speed);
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
        const slotState = await page.evaluate(() => {
            const debug = window.__ra2debug;
            const ground = debug.worldScene.scene.getObjectByName('map_surface_shadow');
            return {
                installed: debug.groundShadowSlotOverride ?? null,
                ground: ground && { transparent: ground.material.transparent, renderOrder: ground.renderOrder,
                    depthWrite: ground.material.depthWrite },
            };
        });
        log(`  ground shadow slot: ${JSON.stringify(slotState)}`);
        expect(slotState.installed === slotOverride && slotState.ground
            && slotState.ground.transparent === (slotOverride === LEGACY_SLOT)
            && slotState.ground.renderOrder === (slotOverride === LEGACY_SLOT ? 5 : 0.5),
            slotOverride
                ? 'RED: the legacy transparent ground receiver at order 5 is in force'
                : 'the ground receiver draws in the caster slot: opaque list, order 0.5', slotState);
        await phase('map up');

        section('the route and the cast');
        cast = await stageRoute(page, TANK, REGION.ghost + 2, MOVING.band + 1.5, MIN_LANE_CELLS);
        expect(!cast.error, 'the high-bridge route is staged', cast);
        log(`  span: ${cast.laneCells} lane cells on the ${cast.axis} axis (${cast.deckCells} deck tiles,`
            + ` ${cast.spans} high spans on the map); bank ${JSON.stringify(cast.bankA)} -> deck`
            + ` ${JSON.stringify(cast.deck)} -> bank ${JSON.stringify(cast.bankB)}`);
        log(`  lane ${JSON.stringify(cast.lane)}`);
        log(`  control tank at ${JSON.stringify(cast.control)}, ${cast.separationTiles} screen tiles from the deck cell,`
            + ` ${cast.controlRouteClearance} from the nearest route cell`
            + (cast.controlClearanceWanted === null ? ' (route clearance relaxed: no candidate held it)' : ''));
        // It really is a high bridge, not a low passable one -- every clause of
        // that stated as a number rather than assumed from the map's name.
        expect(cast.proof.isHighBridge === true, 'the span reports isHighBridge()', cast.proof);
        expect(cast.proof.tileElevation === 4, 'the span carries tileElevation 4', cast.proof);
        expect(cast.proof.onBridgeLandType !== undefined,
            'the mid-span cell has an onBridgeLandType (it is drivable deck)', cast.proof);
        expect(cast.proof.bankMinusDeckZ >= 3,
            'the banks stand at least 3 tile-heights above the deck tile', cast.proof);
        table('  the pathfinder crossing bank to bank', cast.pathNodes, ['rx', 'ry', 'z', 'onBridge', 'high']);
        expect(cast.pathOnSpan >= 3, 'the bank-to-bank path really runs over the high span',
            { onSpan: cast.pathOnSpan, of: cast.pathLength });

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
            reachOverride: staticReach,
            threshold: DARK_THRESHOLD,
            tightBox: null,
            mover: null, moving: null, crop: false,
            tileHeightWorld: TILE_HEIGHT_WORLD, leptonsPerTile: LEPTONS_PER_TILE,
            regions: {
                deck: { at: positions.bridge, radius: REGION.deck },
                ghost: { at: positions.bridge, radius: REGION.ghost, minus: 'deck' },
                control: { at: positions.control, radius: REGION.control },
            },
        });
        await phase('AC-1 readback');
        log(`  readback rect ${JSON.stringify(measured.rect)} dpr ${measured.ratio}, tile ${measured.tilePx}px,`
            + ` ${measured.receivers} receivers, reach ${JSON.stringify([...new Set(measured.reaches)])}`
            + (staticReach !== null ? ` OVERRIDDEN to ${staticReach}`
                : reachOverride !== null ? ` (override ${reachOverride} held back until the drive)` : ''));
        log(`  regions ${JSON.stringify(measured.regions)}`);
        log(`  darkened boxes ${JSON.stringify(measured.boxes)}; ground-darkened over the whole view ${measured.wholeR1}`);
        const rows = Object.entries(measured.counts).map(([region, counts]) => ({
            region, centre: `${measured.regions[region].cx},${measured.regions[region].cy}`,
            radiusPx: measured.regions[region].r, minus: measured.regions[region].minus,
            groundOnly: counts.R1, deckOnly: counts.R2, both: counts.R3,
        }));
        table('  darkened pixels vs no receivers (per-channel threshold ' + DARK_THRESHOLD + ')', rows);
        expect(measured.counts.control.R1 > 200,
            'AC-1: the tank on flat ground still has its shadow on the ground receiver',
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
            reachOverride: staticReach,
            threshold: 1,
            tightBox: positions.bridge,
            mover: null, moving: null, crop: false,
            tileHeightWorld: TILE_HEIGHT_WORLD, leptonsPerTile: LEPTONS_PER_TILE,
            regions: { deck: { at: positions.bridge, radius: REGION.deck } },
        });
        await phase('AC-2 readback');
        log(`  deck receiver box ${JSON.stringify(empty.deckBox)} (${empty.deckBoxPixels} px)`);
        expect(empty.deckBox !== null, 'a deck receiver covers the cell the tank stood on', empty.deckBox);
        table('  pixels differing from no receivers over the bridge piece (threshold 0)', [
            { box: `${empty.deckBox.x0},${empty.deckBox.y0}-${empty.deckBox.x1},${empty.deckBox.y1}`,
                pixels: empty.deckBoxPixels, deckOnly: empty.deckBoxDiff, groundOnly: empty.deckBoxGround },
        ]);
        expect(empty.deckBoxDiff === 0,
            'AC-2: deck receivers visible vs hidden differ in zero pixels over the bridge piece',
            { differing: empty.deckBoxDiff, of: empty.deckBoxPixels, groundOnlyThere: empty.deckBoxGround });
        await page.waitForTimeout(1500);

        // ------------------------- 5.5ad AC-1 / AC-2: casters under the span
        section('5.5ad AC-1 / AC-2: a tank and a tree on the ground under the span');
        await caption(page, 'yr-under-bridge-shadow-on-deck | AC-1, AC-2\n'
            + 'staging a tank and a tree on the ground under the high span');
        const deckTileXY = cast.deckTiles.map(([rx, ry]) => ({ rx, ry }));
        const spanReveal = await revealCast(page, [], { extraTiles: deckTileXY });
        expect(spanReveal.clear, '5.5ad: every deck cell of the span is out of the shroud', spanReveal.shrouded);
        const UNDER_PADDING = 0.7;
        const spanFrame = await frameCast(page, [], { extraTiles: deckTileXY, padding: UNDER_PADDING });
        log(`  span framed: zoom ${JSON.stringify(spanFrame.zoom)}, visible ${spanFrame.visible}`);
        expect(spanFrame.visible, '5.5ad: the whole span is on screen', spanFrame);
        await phase('5.5ad span framed');

        const under = await underCandidates(page, TANK);
        expect(!under.error && under.candidates.length >= 2,
            '5.5ad: the span offers at least two free deck cells to stand casters under', under);
        expect(!!under.tree, '5.5ad: a non-animated terrain type with a baked shadow stands on this map', under.tree);
        log(`  under-span candidates (land first, nearest mid-span): ${JSON.stringify(under.candidates.slice(0, UNDER_TRIES))};`
            + ` tree type ${under.tree}`);

        /** Place `kind` on the candidates in turn until its shadow under the
         *  deck sprite clears the exposure floor. Where to stand is staging;
         *  the verdict below is measured once, on the cell this picks. */
        const pickCell = async (key, kind, typeName, source, skip, minExposure = UNDER_MIN_EXPOSURE) => {
            const tries = [];
            let pick = null;
            for (const cell of under.candidates.filter((c) => !skip(c)).slice(0, UNDER_TRIES)) {
                const placed = await placeUnder(page, key, kind, typeName, cell);
                expect(!placed.error, `5.5ad: ${typeName} is placed under the span`, placed);
                await page.waitForTimeout(UNDER_SETTLE_MS);
                const shot = await underReadback(page, {
                    source, who: key, radiusTiles: UNDER_RADIUS, threshold: DARK_THRESHOLD,
                    leptonsPerTile: LEPTONS_PER_TILE,
                });
                expect(!shot.error, `5.5ad: ${typeName} projects inside the world viewport`, shot);
                const floor = minExposure * (shot.tilePx / UNDER_REFERENCE_TILE_PX) ** 2;
                tries.push({ cell: `${cell.rx},${cell.ry}`, z: cell.z, land: cell.land, ...shot.counts,
                    floor: Number(floor.toFixed(1)), onBridge: placed.onBridge, elev: placed.elev });
                if (shot.counts.exposure >= floor) { pick = { cell, placed, shot, floor }; break; }
            }
            table(`  ${typeName}: deck cells tried (exposure = its shadow under the deck sprite, deck hidden)`, tries,
                ['cell', 'z', 'land', 'onBridge', 'elev', 'disc', 'mask', 'shadow', 'exposure', 'floor', 'onDeck', 'onDeckDark', 'onOutline']);
            return { pick, tries };
        };

        const tankPick = await pickCell('underTank', 'vehicle', TANK, 'ground', () => false);
        expect(tankPick.pick !== null,
            '5.5ad staging: a deck cell where the tank\'s ground shadow lies under the deck sprite', tankPick.tries);
        // E2E_KEEP_GOING carries a run past a failed expect, so nothing below
        // may dereference a pick that staging did not produce.
        const tankCell = tankPick.pick?.cell ?? null;
        expect(tankCell !== null && tankPick.pick.placed.onBridge === false && tankPick.pick.placed.elev === 0,
            '5.5ad: the tank stands on the ground under the deck, not on the deck', tankPick.pick?.placed);
        const treePick = await pickCell('underTree', 'terrain', under.tree, 'trees',
            (c) => tankCell !== null && Math.max(Math.abs(c.rx - tankCell.rx), Math.abs(c.ry - tankCell.ry)) <= 1);
        expect(treePick.pick !== null,
            '5.5ad staging: a deck cell where the tree\'s baked shadow lies under the deck sprite', treePick.tries);
        if (tankPick.pick && treePick.pick) {
            const underCastReveal = await revealCast(page, ['underTank', 'underTree'], { extraTiles: deckTileXY });
            expect(underCastReveal.clear, '5.5ad: the tank, the tree and the span are out of the shroud', underCastReveal);
            // The same box as `spanFrame` (both casters stand on deck cells), so the
            // same camera the picks were measured at.
            const underFrame = await frameCast(page, ['underTank', 'underTree'], { extraTiles: deckTileXY, padding: UNDER_PADDING });
            expect(underFrame.visible, '5.5ad: the tank, the tree and the whole span are on screen', underFrame);
            await phase('5.5ad cast staged');

            await caption(page, 'yr-under-bridge-shadow-on-deck | AC-1\n'
                + 'tank on the ground under the high span: no shadow on the deck sprite');
            await page.waitForTimeout(1500);
            const tankShot = await underReadback(page, {
                source: 'ground', who: 'underTank', radiusTiles: UNDER_RADIUS, threshold: DARK_THRESHOLD,
                leptonsPerTile: LEPTONS_PER_TILE,
            });
            await phase('5.5ad AC-1 readback');
            await caption(page, 'yr-under-bridge-shadow-on-deck | AC-2\n'
                + 'tree on the ground under the high span: no baked shadow on the deck sprite');
            await page.waitForTimeout(1500);
            const treeShot = await underReadback(page, {
                source: 'trees', who: 'underTree', radiusTiles: UNDER_RADIUS, threshold: DARK_THRESHOLD,
                leptonsPerTile: LEPTONS_PER_TILE,
            });
            await phase('5.5ad AC-2 readback');
            table('  5.5ad verdict: pixels inside the deck sprite mask (onDeck = any change, onDeckDark = drop >= '
                + DARK_THRESHOLD + ')', [
                { caster: `${TANK} at ${tankCell.rx},${tankCell.ry}`, source: 'ground receiver', tilePx: tankShot.tilePx,
                    ...tankShot.counts, floor: Number(tankPick.pick.floor.toFixed(1)) },
                { caster: `${under.tree} at ${treePick.pick.cell.rx},${treePick.pick.cell.ry}`, source: 'tree shadow batch',
                    tilePx: treeShot.tilePx, ...treeShot.counts, floor: Number(treePick.pick.floor.toFixed(1)) },
            ], ['caster', 'source', 'tilePx', 'disc', 'mask', 'shadow', 'exposure', 'floor', 'onDeck', 'onDeckDark', 'onOutline']);
            log(`  sources: ${JSON.stringify([...tankShot.sources, ...treeShot.sources])}`);
            expect(tankShot.counts.exposure >= tankPick.pick.floor,
                '5.5ad AC-1 precondition: the tank\'s shadow lies under the deck sprite (the size of the test)',
                { exposure: tankShot.counts.exposure, floor: tankPick.pick.floor });
            expect(tankShot.counts.onDeck === 0,
                '5.5ad AC-1: the ground receiver changes 0 pixels of the deck sprite above a tank standing under the span',
                { onDeck: tankShot.counts.onDeck, onDeckDark: tankShot.counts.onDeckDark, exposure: tankShot.counts.exposure,
                    mask: tankShot.counts.mask, slotOverride });
            expect(tankShot.counts.onOutline <= underOutlineCap(tankShot),
                "5.5ad AC-1: and the tank's shadow stays under the cap on the deck's multisampled outline",
                { onOutline: tankShot.counts.onOutline, cap: underOutlineCap(tankShot) });
            expect(treeShot.counts.exposure >= treePick.pick.floor,
                '5.5ad AC-2 precondition: the tree\'s baked shadow lies under the deck sprite (the size of the test)',
                { exposure: treeShot.counts.exposure, floor: treePick.pick.floor });
            expect(treeShot.counts.onDeck === 0,
                '5.5ad AC-2: the tree shadow batch changes 0 pixels of the deck sprite above a tree standing under the span',
                { onDeck: treeShot.counts.onDeck, onDeckDark: treeShot.counts.onDeckDark, exposure: treeShot.counts.exposure,
                    mask: treeShot.counts.mask, slotOverride });
            expect(treeShot.counts.onOutline <= underOutlineCap(treeShot),
                "5.5ad AC-2: and the tree's shadow stays under the cap on the deck's multisampled outline",
                { onOutline: treeShot.counts.onOutline, cap: underOutlineCap(treeShot) });
            await page.waitForTimeout(1500);
        }

        // -------------------- 5.5by AC-6: sprites with a baked shadow of their own
        section('5.5by AC-6: a building on the ground under the span');
        const taken = [tankCell, treePick.pick?.cell];
        for (const [key, kind, typeName, minExposure] of BAKED_CASTERS) {
            await caption(page, `yr-under-bridge-baked-shadows | AC-6\n${typeName} on the ground under the high span:`
                + ' no baked shadow on the deck sprite');
            const { pick, tries } = await pickCell(key, kind, typeName, 'baked', (c) => taken.some((other) =>
                other && Math.max(Math.abs(c.rx - other.rx), Math.abs(c.ry - other.ry)) <= 1), minExposure);
            expect(pick !== null, `5.5by staging: a deck cell where the baked shadow of ${typeName} lies under the deck sprite`, tries);
            if (!pick) continue;
            taken.push(pick.cell);
            log(`  ${typeName}: ${JSON.stringify({ ...pick.shot.counts, sources: pick.shot.sources })}`);
            expect(pick.placed.onBridge === false && pick.placed.elev === 0,
                `5.5by: ${typeName} stands on the ground under the deck`, pick.placed);
            expect(pick.shot.counts.onDeck === 0,
                `5.5by AC-6: the baked shadow of ${typeName} changes 0 pixels of the deck sprite above it`,
                { ...pick.shot.counts, slotOverride });
            expect(pick.shot.counts.onOutline <= underOutlineCap(pick.shot),
                `5.5by AC-6: and the shadow of ${typeName} stays under the cap on the deck's multisampled outline`,
                { onOutline: pick.shot.counts.onOutline, cap: underOutlineCap(pick.shot) });
            await page.waitForTimeout(1500);
            await phase(`5.5by ${typeName}`);
        }
        // Off the stage before the drive: their shadows would land in the
        // moving act's ground discs.
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            for (const key of ['underTank', 'underTree', 'underBuilding']) {
                const object = cast[key];
                if (!object) continue;
                if (object.isSpawned) cast.game.unspawnObject(object);
                object.dispose?.();
                delete cast[key];
            }
        });

        // ---------------------------------------------- AC-4 / AC-5: the drive
        section('AC-4 / AC-5: a tank driving the span, twice');
        // The control tank has done its job (it set the floor) and is now in the
        // way: a shadow of its own inside the moving discs would be a false
        // positive, and keeping it on screen costs zoom over a span this long.
        // Despawned, "every actor is framed" stays literally true over the route.
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            if (cast.control?.isSpawned) cast.game.unspawnObject(cast.control);
            cast.control?.dispose();
            cast.controlGone = true;
        });
        const mover = await spawnMover(page, TANK);
        expect(!mover.error, 'a fresh tank stands on bank A with nothing preset', mover);
        expect(mover.onBridge === false && mover.elev === 0,
            'the moving tank starts off the bridge: the sim, not the scenario, will set onBridge',
            { onBridge: mover.onBridge, elev: mover.elev });
        log(`  mover ${JSON.stringify(mover)}`);

        const routeTiles = [
            { rx: cast.bankA[0], ry: cast.bankA[1] },
            ...cast.lane.map(([rx, ry]) => ({ rx, ry })),
            { rx: cast.bankB[0], ry: cast.bankB[1] },
        ];
        const revealedRoute = await revealCast(page, ['mover'], { extraTiles: routeTiles });
        expect(revealedRoute.clear, 'the whole route and the tank are out of the shroud', revealedRoute.shrouded);
        let routeFrame = null;
        for (const padding of FRAME_PADDINGS) {
            routeFrame = await frameCast(page, ['mover'], { padding, extraTiles: routeTiles });
            routeFrame.padding = padding;
            log(`  framed the route at padding ${padding}: zoom ${JSON.stringify(routeFrame.zoom)},`
                + ` visible ${routeFrame.visible}, box ${JSON.stringify(routeFrame.box)}`);
            if (routeFrame.visible) break;
        }
        expect(routeFrame.visible, 'every cell the tank will drive, and the tank, are on screen at once', routeFrame);
        expect(routeFrame.zoom.got >= 1.0,
            'the route is framed at zoom 1 or better (below it every pixel count is meaningless)', routeFrame.zoom);
        await castSelect(page, ['mover']);
        await phase('route framed');

        // The floor, rescaled by the zoom the moving act actually got: a pixel
        // count scales with area, so with the square of the tile size.
        const staticTilePx = measured.tilePx;
        const firstMoving = await readback(page, {
            reachOverride, threshold: DARK_THRESHOLD, tightBox: null,
            mover: 'mover', moving: MOVING, crop: true, regions: {},
            tileHeightWorld: TILE_HEIGHT_WORLD, leptonsPerTile: LEPTONS_PER_TILE,
        });
        const zoomScale = (firstMoving.tilePx / staticTilePx) ** 2;
        const FLOOR = FLOOR_FRACTION * measured.counts.control.R1 * zoomScale;
        log(`  floor ${FLOOR.toFixed(1)} px = ${FLOOR_FRACTION} x control ${measured.counts.control.R1}`
            + ` x (tile ${firstMoving.tilePx}px moving / ${staticTilePx}px static)^2 = x${zoomScale.toFixed(3)}`);
        log(`  crop ${JSON.stringify(firstMoving.read)} of rect ${firstMoving.rect.width}x${firstMoving.rect.height}`
            + ` (${((firstMoving.read.w * firstMoving.read.h) / (firstMoving.rect.width * firstMoving.rect.height) * 100).toFixed(0)}%)`);
        log(`  light direction ${JSON.stringify(firstMoving.sim.lightDir)}`);

        const bankATile = { rx: cast.bankA[0], ry: cast.bankA[1] };
        const bankBTile = { rx: cast.bankB[0], ry: cast.bankB[1] };
        const axisWord = cast.axis === 'rx' ? ['west', 'east'] : ['north', 'south'];
        // One leg per crossing, bank to bank, with `useBridge` left on Auto:
        // both endpoints are plain ground carrying no bridge, so there is
        // nothing to disambiguate. The span cannot be routed around anyway:
        // the pathfinder's own bank-to-bank answer is asserted above to run
        // over the deck, and the per-crossing coverage check below fails if
        // the per-tick record misses any deck step in a crossing.
        const legs = [
            { name: `crossing 1 of 2: ${axisWord[0]} bank -> ${axisWord[1]} bank`, target: bankBTile, crossing: 1 },
            { name: `crossing 2 of 2: back to the ${axisWord[0]} bank`, target: bankATile, crossing: 2 },
        ];

        const laneAxisValues = new Set(cast.lane.map(([rx, ry]) => (cast.axis === 'rx' ? rx : ry)));
        const laneCross = cast.axis === 'rx'
            ? cast.lane[Math.floor(cast.lane.length / 2)][1]
            : cast.lane[Math.floor(cast.lane.length / 2)][0];
        const coverage = new Map([[1, new Set()], [2, new Set()]]);
        // The anti-detour half of the coverage clause, independent of the
        // readbacks: a wrapper on `game.update` records, on every game tick,
        // the lane step the tank stands on while it is on the high bridge, per
        // crossing. A readback stalls the page but not the record: the ticks
        // the stall delays all run through the wrapper when it ends.
        await page.evaluate((axis) => {
            const cast = window.__e2eCast;
            const game = cast.game;
            cast.tickSeen = { 1: {}, 2: {} };
            cast.crossing = 0;
            cast.realUpdate = game.update;
            const update = game.update.bind(game);
            game.update = () => {
                update();
                const tank = cast.mover;
                if (!cast.crossing || !tank?.onBridge) return;
                const bridge = game.map.tileOccupation.getBridgeOnTile(tank.tile);
                if (!bridge?.isHighBridge?.()) return;
                cast.tickSeen[cast.crossing][axis === 'rx' ? tank.tile.rx : tank.tile.ry] = true;
            };
        }, cast.axis);
        const readbackCostMs = [];
        let sampleIndex = 0;
        const captionsShown = new Set();
        const startHp = mover.hp;

        const nearSpan = (row) => {
            const value = cast.axis === 'rx' ? row.rx : row.ry;
            const cross = cast.axis === 'rx' ? row.ry : row.rx;
            const distance = Math.min(...[...laneAxisValues].map((v) => Math.abs(v - value)));
            return distance <= NEAR_SPAN_TILES && Math.abs(cross - laneCross) <= NEAR_SPAN_TILES + 2;
        };
        // Every deck tile of the span, not just the driven lane: the deck is
        // three cells wide, and "mid-span" means the tank's whole 3x3
        // neighbourhood is deck, which the lane alone can never satisfy.
        const deckTileKeys = new Set(cast.deckTiles.map(([rx, ry]) => `${rx},${ry}`));
        const isDeckCell = (rx, ry) => deckTileKeys.has(`${rx},${ry}`);
        const laneMin = Math.min(...laneAxisValues);
        const laneMax = Math.max(...laneAxisValues);
        // Purely POSITIONAL: where the tank stands, never how it got there.
        // Within SEAM_TILES of either end of the span both receivers are
        // legitimately in play -- a high bridge has no ramp tile under the
        // unit, because the pathfinder joins a deck node to a neighbour only at
        // equal ABSOLUTE height (Terrain.ts:359-361), so the bank ground and
        // the deck quad meet at one height at the head and a tank standing on
        // either drops part of its shadow on the other (measured 2026-09-05: a
        // tank one cell short of the head, off the bridge, put 267 px on the
        // deck receiver). Everywhere else the R1/R2 split is claimed in full.
        // A history-based rule -- "the class changed since the last sample" --
        // would let a readback slower than one cell of travel manufacture a
        // seam mid-span and skip exactly the assertion the span is here for.
        const classify = (shot) => {
            const onDeck = shot.onBridge && shot.high && shot.elev === shot.bridgeElev;
            const axisValue = cast.axis === 'rx' ? shot.rx : shot.ry;
            const fromEnd = Math.min(Math.abs(axisValue - laneMin), Math.abs(axisValue - laneMax));
            return fromEnd <= SEAM_TILES ? 'seam' : (onDeck ? 'deck' : 'ground');
        };

        /** One readback, classified and asserted on the spot: a RED run has to
         *  fail on the FIRST bad sample, not in a summary at the end. */
        const takeSample = async (leg) => {
            const t0 = Date.now();
            const shot = await readback(page, {
                reachOverride, threshold: DARK_THRESHOLD, tightBox: null,
                mover: 'mover', moving: MOVING, crop: true, regions: {},
                tileHeightWorld: TILE_HEIGHT_WORLD, leptonsPerTile: LEPTONS_PER_TILE,
            });
            readbackCostMs.push(Date.now() - t0);
            const sim = shot.sim;
            const kind = classify(sim);
            const counts = shot.counts;
            // The ghost disc only means anything where the ground under it is
            // out of the material's reach; near the seam the bank is
            // legitimately within it (SHADOW_REACH_TILE_HEIGHTS is 3.5, and the
            // deck stands 4 above the riverbed).
            // Strictly further than the reach, not `>=`: at exactly
            // SHADOW_REACH_TILE_HEIGHTS the fragment sits on the shader's own
            // compare boundary, where the engine is undefined rather than
            // committed, and the AC is about ground MORE than the reach below.
            //
            // Margin note: `ghostDrop` comes off integer tile z values, so with
            // the reach at 3.5 only a full 4.0 drop qualifies -- on this staging
            // that is the deck over the riverbed, which every mid-span sample
            // has. Measured 2026-09-05: 31 of 46 samples qualified, against
            // MIN_GHOST_SAMPLES = 4, so the floor has 7x of headroom. A bed that
            // rose one z under part of the span would drop those samples out of
            // `ghostChecked` silently; the floor is what notices, and it is set
            // low on purpose so it fails only when the staging has genuinely
            // stopped producing the case rather than on a shallow bank.
            const ghostValid = counts.ghost !== undefined
                && sim.ghostDrop !== null && sim.ghostDrop > SHADOW_REACH_TILE_HEIGHTS;
            const midSpan = kind === 'deck'
                && [-1, 0, 1].every((dx) => [-1, 0, 1].every((dy) => isDeckCell(sim.rx + dx, sim.ry + dy)));
            const centroid = shot.centroids.wide.R3;
            const distancePx = centroid === null ? null
                : Math.hypot(centroid.x - sim.screen.x, centroid.y - sim.screen.y);
            const record = {
                i: sampleIndex, crossing: leg.crossing, leg: leg.name.slice(0, 30), tick: sim.tick,
                tile: `${sim.rx},${sim.ry}`, cls: kind,
                onBridge: sim.onBridge, elev: sim.elev,
                own1: counts.own.R1, own2: counts.own.R2, own3: counts.own.R3,
                ghost1: counts.ghost ? counts.ghost.R1 : null,
                band1: counts.band.R1, wide3: counts.wide.R3,
                ghostDrop: sim.ghostDrop, ghostOk: ghostValid, midSpan,
                centroidPx: distancePx === null ? null : Number(distancePx.toFixed(1)),
                centroidTiles: distancePx === null ? null : Number((distancePx / shot.tilePx).toFixed(2)),
                hp: sim.hp, shrouded: sim.shrouded,
                tilePx: shot.tilePx, screen: sim.screen, centroid,
                axis: cast.axis === 'rx' ? sim.rx : sim.ry,
            };
            samples.push(record);
            if (sim.onBridge && sim.high) {
                coverage.get(leg.crossing).add(cast.axis === 'rx' ? sim.rx : sim.ry);
            }
            const where = { ...record, ghostTile: sim.ghostTile, screen: sim.screen, centroid };

            // Preconditions: a shrouded tank is not drawn at all, and a ghost
            // count of 0 for that reason is the loudest false green in the design.
            expect(sim.shrouded === false,
                `AC-4 sample ${sampleIndex}: the tank is out of the shroud`, where);
            expect(sim.hp === startHp,
                `AC-4 sample ${sampleIndex}: the tank is unharmed (a dead tank casts no shadow)`,
                { ...where, startHp });

            if (kind === 'ground') {
                expect(counts.own.R1 >= FLOOR,
                    `AC-4 sample ${sampleIndex} (ground): the ground receiver carries the tank's shadow`,
                    { ...where, floor: Number(FLOOR.toFixed(1)) });
                expect(counts.own.R2 === 0,
                    `AC-4 sample ${sampleIndex} (ground): no deck receiver darkens under a tank on the ground`, where);
            } else if (kind === 'deck') {
                expect(counts.own.R2 >= FLOOR,
                    `AC-4 sample ${sampleIndex} (deck): the bridge deck carries the tank's shadow`,
                    { ...where, floor: Number(FLOOR.toFixed(1)) });
                expect(counts.own.R1 === 0,
                    `AC-4 sample ${sampleIndex} (deck): the ground receiver does not darken at the tank`, where);
                if (ghostValid) {
                    expect(counts.ghost.R1 === 0,
                        `AC-4 sample ${sampleIndex} (deck): no ghost on the ground ${sim.ghostDrop} tile-heights below`, where);
                }
                if (midSpan) {
                    expect(counts.band.R1 <= BAND_ALLOWANCE,
                        `AC-4 sample ${sampleIndex} (deck, mid-span): the ground around the tank stays clean`,
                        { ...where, allowance: BAND_ALLOWANCE });
                }
            } else {
                expect(counts.own.R3 >= FLOOR,
                    `AC-4 sample ${sampleIndex} (seam): with both receivers on, the tank still has its shadow`,
                    { ...where, floor: Number(FLOOR.toFixed(1)) });
                if (ghostValid) {
                    expect(counts.ghost.R1 === 0,
                        `AC-4 sample ${sampleIndex} (seam): no ghost on the ground ${sim.ghostDrop} tile-heights below`, where);
                }
            }

            // AC-5 is a CROSS-sample criterion -- it brackets each onBridge
            // flip -- so it is not asserted here; the offset is recorded on
            // every sample and judged after the drive. Asserting it in this
            // block also let it fire before AC-4's own per-sample clauses in a
            // reach-free run, which is exactly the evidence AC-4 needs.
            sampleIndex++;
            return { kind, sim };
        };

        const showCaption = async (key, text) => {
            if (captionsShown.has(key)) return;
            captionsShown.add(key);
            await caption(page, text);
        };

        for (const leg of legs) {
            await caption(page, `yr-bridge-shadows | AC-4\n${leg.name}`);
            await page.evaluate((crossing) => { window.__e2eCast.crossing = crossing; }, leg.crossing);
            await orderUnitsAtTile(page, [mover.id], OrderType.Move, leg.target);
            let lastChange = null;
            let lastKey = null;
            let lastReadbackAt = 0;
            let lastCell = null;
            const arrived = (row) => cheb(row, leg.target) <= 1 && row.tasks === 0;
            const watch = await driveWatch(page, {
                budgetTicks: LEG_SECONDS * ticksPerSecond,
                until: (row) => arrived(row),
                each: async (row) => {
                    const key = `${row.rx},${row.ry},${row.onBridge},${row.tasks}`;
                    if (key !== lastKey) { lastKey = key; lastChange = row.tick; }
                    if (lastChange !== null && row.tick - lastChange >= STUCK_SECONDS * ticksPerSecond && !arrived(row)) {
                        expect(false, `AC-4: the tank is stuck on "${leg.name}"`,
                            { tile: `${row.rx},${row.ry}`, target: leg.target, onBridge: row.onBridge,
                                moveState: row.moveState, tasks: row.tasks,
                                stillSeconds: Number(((row.tick - lastChange) / ticksPerSecond).toFixed(1)) });
                    }
                    expect(row.hp === startHp, 'AC-4: the tank survives the crossing untouched',
                        { hp: row.hp, startHp, tile: `${row.rx},${row.ry}` });
                    const cell = `${row.rx},${row.ry}`;
                    const moved = cell !== lastCell;
                    const stale = Date.now() - lastReadbackAt >= READBACK_MS;
                    if (!nearSpan(row)) { lastCell = cell; return; }
                    if (!moved && !stale) return;
                    lastCell = cell;
                    lastReadbackAt = Date.now();
                    const taken = await takeSample(leg);
                    if (taken.kind === 'deck') {
                        await showCaption('deck',
                            'yr-bridge-shadows | AC-4\non the deck: shadow on the bridge, none on the ground below');
                    } else if (taken.kind === 'seam') {
                        await showCaption('seam',
                            'yr-bridge-shadows | AC-5\nthe seam: onBridge flips, the shadow must not jump');
                    }
                },
            });
            const finalRow = watch.rows[watch.rows.length - 1];
            expect(watch.done, `AC-4: the tank finished the leg "${leg.name}" within ${LEG_SECONDS} s`,
                { tile: `${finalRow.rx},${finalRow.ry}`, target: leg.target, tasks: finalRow.tasks,
                    onBridge: finalRow.onBridge, moveState: finalRow.moveState,
                    seconds: Number((watch.ticks / ticksPerSecond).toFixed(1)) });
            log(`  leg "${leg.name}" done in ${(watch.ticks / ticksPerSecond).toFixed(1)} s,`
                + ` ${watch.rows.length} probes, ${samples.length} samples so far`);
            await phase(`leg: ${leg.name}`);
        }
        await phase('drive done');

        section('AC-4 / AC-5: what the drive measured');
        table('  every sample', samples, sampleColumns);
        const deckSamples = samples.filter((row) => row.cls === 'deck');
        const groundSamples = samples.filter((row) => row.cls === 'ground');
        const seamSamples = samples.filter((row) => row.cls === 'seam');
        const gaps = samples.slice(1).map((row, i) => row.tick - samples[i].tick);
        const sortedCost = readbackCostMs.slice().sort((a, b) => a - b);
        log(`  ${samples.length} samples: ${groundSamples.length} ground, ${deckSamples.length} deck,`
            + ` ${seamSamples.length} seam; readback cost min/median/max`
            + ` ${sortedCost[0]}/${sortedCost[sortedCost.length >> 1]}/${sortedCost[sortedCost.length - 1]} ms;`
            + ` max tick gap between samples ${Math.max(...gaps)}`
            + ` (${(Math.max(...gaps) / ticksPerSecond).toFixed(1)} s)`);
        expect(deckSamples.length >= MIN_DECK_STEPS, 'AC-4: the drive was sampled on the deck',
            { deck: deckSamples.length, of: samples.length, wanted: MIN_DECK_STEPS });
        expect(groundSamples.length >= 2, 'AC-4: the drive was sampled off the bridge too',
            { ground: groundSamples.length });
        expect(seamSamples.length >= 2, 'AC-5: the drive crossed the seam and was sampled there',
            { seam: seamSamples.length });
        const minOwn = Math.min(...samples.map((row) => Math.max(row.own1, row.own2, row.own3)));
        log(`  min own count over every sample ${minOwn} (floor ${FLOOR.toFixed(1)})`);

        // ---- the conditional clauses, and whether they ever actually ran ----
        // `ghost.R1 === 0` and `band.R1 <= allowance` are the only two clauses
        // that can catch the reported defect, and both sit behind a
        // precondition. A run in which neither precondition ever held would
        // pass every count above with AC-4's "ground more than the reach below
        // shall not darken" discharged by nothing at all, so the number of
        // samples on which each clause was EVALUATED is itself asserted.
        // `own.R1 === 0` does not stand in for them: it is 0 in the reach-free
        // case too, because the ghost lands outside the r 0.9 disc.
        const ghostChecked = samples.filter((row) => row.ghostOk);
        const ghostMeasuredNotChecked = samples.filter((row) => !row.ghostOk && row.ghost1 !== null).length;
        const ghostNotMeasured = samples.filter((row) => row.ghost1 === null).length;
        const midSpanChecked = samples.filter((row) => row.midSpan);
        log(`  ghost disc: asserted on ${ghostChecked.length} samples,`
            + ` measured-but-within-reach on ${ghostMeasuredNotChecked}, never computed on ${ghostNotMeasured};`
            + ` band annulus asserted on ${midSpanChecked.length} mid-span samples`);
        expect(ghostChecked.length >= MIN_GHOST_SAMPLES,
            `AC-4: the ghost clause was evaluated on at least ${MIN_GHOST_SAMPLES} samples`
            + ' (a precondition that never held discharges nothing)',
            { evaluated: ghostChecked.length, withinReach: ghostMeasuredNotChecked,
                neverComputed: ghostNotMeasured, of: samples.length });
        for (const crossing of [1, 2]) {
            const onCrossing = ghostChecked.filter((row) => row.crossing === crossing).length;
            expect(onCrossing >= 1, `AC-4: the ghost clause was evaluated on crossing ${crossing}`,
                { evaluated: onCrossing });
        }
        expect(midSpanChecked.length >= MIN_MIDSPAN_SAMPLES,
            `AC-4: the band clause was evaluated on at least ${MIN_MIDSPAN_SAMPLES} mid-span samples`,
            { evaluated: midSpanChecked.length, of: deckSamples.length });
        // Aggregates over the EVALUATED samples only: folding a never-evaluated
        // sample in as 0 is how a table reads as evidence it is not.
        const maxGhost = Math.max(...ghostChecked.map((row) => row.ghost1));
        const maxBand = Math.max(...midSpanChecked.map((row) => row.band1));
        expect(maxGhost === 0,
            `AC-4: over the ${ghostChecked.length} samples where the ground under the projected shadow`
            + ` was more than ${SHADOW_REACH_TILE_HEIGHTS} tile-heights below the tank, it never darkened`,
            { maxGhost, worst: ghostChecked.find((row) => row.ghost1 === maxGhost) });
        expect(maxBand <= BAND_ALLOWANCE,
            `AC-4: over the ${midSpanChecked.length} mid-span samples the ground around the tank stayed clean`,
            { maxBand, allowance: BAND_ALLOWANCE, worst: midSpanChecked.find((row) => row.band1 === maxBand) });

        // ---- AC-5, across the flips, over the samples bracketing each one ----
        const flips = [];
        for (let index = 1; index < samples.length; index++) {
            if (samples[index].onBridge === samples[index - 1].onBridge) continue;
            if (samples[index].crossing !== samples[index - 1].crossing) continue;
            flips.push(index);
        }
        const bracket = new Set();
        for (const index of flips) {
            for (const near of [index - 1, index, index + 1]) {
                if (near >= 0 && near < samples.length) bracket.add(near);
            }
        }
        const bracketed = [...bracket].sort((a, b) => a - b).map((index) => samples[index]);
        table('  AC-5: the samples bracketing each onBridge flip', bracketed,
            ['i', 'tick', 'tile', 'cls', 'onBridge', 'centroidPx', 'centroidTiles', 'own1', 'own2', 'ghost1']);
        expect(flips.length >= 4, 'AC-5: the drive flipped onBridge four times (on and off, twice)',
            { flips: flips.length, at: flips.map((index) => samples[index].tile) });
        const worstBracket = bracketed.reduce((worst, row) =>
            (row.centroidTiles ?? Infinity) > (worst?.centroidTiles ?? -1) ? row : worst, null);
        expect(bracketed.every((row) => row.centroidTiles !== null && row.centroidTiles <= CENTROID_TILES),
            `AC-5: across every onBridge flip the darkened centroid stayed within ${CENTROID_TILES} tile`
            + ' of the projected position of the tank itself',
            { worst: worstBracket, limitTiles: CENTROID_TILES, bracketed: bracketed.length });
        const maxCentroid = Math.max(...samples.map((row) => row.centroidTiles ?? 0));
        log(`  max centroid offset over every sample ${maxCentroid} tiles,`
            + ` over the ${bracketed.length} bracketing samples ${worstBracket?.centroidTiles}`);

        // ---- coverage: the per-tick record complete in each crossing ----
        // The anti-detour guarantee is the pathfinder proof plus the per-tick
        // record, which must have seen the tank, on the high bridge, on every
        // deck step of the span in EACH crossing. The readbacks, which carry
        // the shadow clauses, must reach MIN_DECK_STEPS_PER_CROSSING distinct
        // steps per crossing; their share of the span is logged, not judged.
        const tickSeen = await page.evaluate(() => {
            const cast = window.__e2eCast;
            cast.crossing = 0;
            if (cast.realUpdate) cast.game.update = cast.realUpdate;
            return cast.tickSeen;
        });
        const laneSteps = [...laneAxisValues].sort((a, b) => a - b);
        for (const crossing of [1, 2]) {
            const driven = new Set(Object.keys(tickSeen[crossing]).map(Number));
            const notDriven = laneSteps.filter((value) => !driven.has(value));
            expect(notDriven.length === 0,
                `AC-4: in crossing ${crossing}, the per-tick record saw the tank with onBridge true`
                + ' on every deck step of the span',
                { notDriven, lane: laneSteps, driven: [...driven].sort((a, b) => a - b) });
            const sampled = laneSteps.filter((value) => coverage.get(crossing).has(value));
            log(`  crossing ${crossing}: readbacks on ${sampled.length}/${laneSteps.length} deck steps`
                + ` (${(100 * sampled.length / laneSteps.length).toFixed(0)}%), max tick gap ${Math.max(...gaps)}`);
            expect(sampled.length >= MIN_DECK_STEPS_PER_CROSSING,
                `AC-4: crossing ${crossing} carried readbacks on at least ${MIN_DECK_STEPS_PER_CROSSING}`
                + ' distinct deck steps',
                { sampled, lane: laneSteps, maxTickGap: Math.max(...gaps) });
        }
        await caption(page, `yr-bridge-shadows\ndone: ${samples.length} samples, deck floor held, ghost stayed at zero`);
        await page.waitForTimeout(2500);
        await phase('done');
    } finally {
        if (samples.length) table('  samples up to the end of the run', samples, sampleColumns);
        table('  phases (speed 6 = 60 ticks/s)', phases, ['phase', 'tick', 'seconds']);
        await page.evaluate(([key, previous]) => {
            if (previous === null) localStorage.removeItem(key); else localStorage.setItem(key, previous);
        }, [MAP_KEY, previousMap]).catch((error) => log(`  (could not restore ${MAP_KEY}: ${error})`));
        if (cast && !cast.error) {
            await page.evaluate(() => {
                const cast = window.__e2eCast;
                if (!cast) return;
                for (const key of ['bridge', 'control', 'mover', 'underTank', 'underTree']) {
                    const unit = cast[key];
                    if (!unit) continue;
                    if (key === 'bridge' && cast.bridgeGone) continue;
                    if (key === 'control' && cast.controlGone) continue;
                    if (unit.isSpawned) cast.game.unspawnObject(unit);
                    unit.dispose?.();
                }
            }).catch((error) => log(`  (could not despawn the cast: ${error})`));
        }
    }
}
