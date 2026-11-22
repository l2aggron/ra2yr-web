// A man mutated on a high bridge leaves his Brute ON THE DECK, not on the
// ground under it (task yr-mutator-bridge-spawn-level).
//
// Retail: YR patch 1.001 gave the Genetic Mutator its bridge case -- the wiki's
// changelog entry reads "using a Genetic Mutator on infantry on a bridge turns
// them into Brutes instead of killing them"
// (kflow/sources/cnc-wiki-genetic-mutator-wikitext.md:83). The Mutator itself
// picks no product: SuperClass::Launch @0x6CC390 case 9 detonates
// [SpecialWeapons] MutateExplosionWarhead, whose InfDeath=9 arm swaps the death
// for the [GENDEATH] animation, and that animation's MakeInfantry hook creates
// [General] AnimToInfantry[0] = BRUTE when it ends. The placement of that Brute
// is AnimClass::Update @0x423AC0 (out/AnimClass_Update_0x423AC0.c:541-554):
// after Unlimbo it re-reads the cell and, when `cell->Flags & 0x100` (a bridge
// stands here) and the cell floor is strictly below the animation's Z, it does
// Mark(0) / OnBridge = 1 / Mark(1). The animation's Z is the victim's own
// Location, taken when he died (out/InfantryClass_ReceiveDamage_0x517FA0.c:
// 303-306, 347-350) -- so a man who died standing on the deck leaves his Brute
// on the deck.
//
// A high-bridge overlay carries tileElevation 4 in our units (Game.ts:252),
// which IS retail's BridgeHeight of 416 leptons (see bridgeLevel.ts's header).
// Before this branch AnimToInfantryTrait spawned the Brute with the default
// triple -- onBridge false, tileElevation 0, ground zone -- so the Brute
// appeared four levels down, standing under the deck. The fix calls
// `placeOnBridgeLevel(...)` immediately before `game.spawnObject`, which is the
// one place the three fields are allowed to move together.
//
// Atomic scene, one map (Carville's Ambush, whose high bridges span drivable
// ground, so the same cell offers a deck AND a floor under it), speed 6 =
// 60 ticks/s:
//   AC-7  the Genetic Mutator is fired at a GI standing on a high bridge deck;
//         the Brute it leaves is in the scene graph and its PROJECTED SCREEN
//         POSITION sits on the deck plane -- a measured, non-zero number of
//         pixels above where the same body renders at ground level in the same
//         cell. Corroborated by a second Brute placed on that cell's floor,
//         which renders at the ground plane.
//   AC-8  with E2E_MUTATOR_BRIDGE_PLACEMENT=ground the pre-fix placement is
//         forced back on and this same scenario fails on the AC-7 pixel
//         assertion.
//
// The assertion is deliberately not a trait read. `onBridge` and
// `tileElevation` are printed as supporting evidence, but what decides AC-7 is
// where the Brute's own THREE.Object3D -- found in the world scene by
// `userData.id`, the id the renderable stamps on it (Infantry.ts:145) -- lands
// once projected through the game's own camera. The renderable's position IS
// the sim world position (RenderableManager.ts:140 feeds
// `gameObject.position.worldPosition` straight into it), and under this
// orthographic iso camera a tile elevation is a pure screen-Y displacement, so
// the pixel gap between the two planes is a genuine render-side observable.
//
// Run:  E2E_PORT=<port> E2E_VIDEO=1 bun run e2e mutator-bridge-brute
// Knob: E2E_MUTATOR_BRIDGE_PLACEMENT=ground reinstates the pre-fix placement on
//       the Brute the moment it is spawned -- onBridge false, tileElevation 0,
//       ground zone, which is exactly the triple `createUnitForPlayer` leaves
//       and `spawnObject` used to keep -- and is how the RED run is produced.
//       The elevation setter recomputes the world position and fires
//       `onPositionChange` (ObjectPosition.ts:72-78), so the renderable really
//       follows the Brute down; nothing here fakes the failure.
import {
    ObjectType, revealCast, frameCast, markAction, caption, castSelect, castFreeze,
} from '../lib/game.mjs';
import { labelBodies, labelsOff } from '../lib/bodyLabels.mjs';

export const description =
    'A GI mutated by the Genetic Mutator on a high bridge leaves his Brute drawn on the deck, not on the ground under it';

export const map = 'carville.map';
// A render-loop exception stops the sim at tick 0 with no other symptom; echo it.
export const consoleFilter = /error|uncaught/i;

const VICTIM = 'E1';            // GI: SpeedType Foot, the man the Mutator kills
const DECK_ELEVATION = 4;       // a high-bridge overlay's tileElevation (Game.ts:252)
// Speed 6 -- the speed network games run at -- is 60 ticks/s. Every tick count
// this scenario prints is divided by it, so a run at another E2E_GAME_SPEED is
// refused rather than silently reported in the wrong units.
const GAME_SPEED = 6;
const TICKS_PER_SECOND = 60;
/** How long the [GENDEATH] animation gets to end and hand over its Brute. */
const MUTATION_TIMEOUT_SECONDS = 20;
const MUTATION_POLL_MS = 250;
/**
 * Screen-Y slack when placing a sprite on one of the two planes, in CSS pixels.
 * The planes are a whole deck height apart (tens of pixels at zoom 2), so this
 * is loose enough for rounding and far tighter than the gap it has to resolve.
 */
const PLANE_TOLERANCE_PX = 1.5;

const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

const seconds = (tick) => Number((tick / TICKS_PER_SECOND).toFixed(2));

/**
 * The cell this scenario needs: a mid-span HIGH bridge deck a man can stand on,
 * whose own floor is walkable too, and which is flat.
 *
 * - deck AND floor walkable: the floor is where the pre-fix Brute ended up, so
 *   the control body that pins the ground plane has somewhere legal to stand,
 *   and the cell is one where "on the deck" and "on the ground" are both real
 *   places rather than one being nonsense. Most RA2 high bridges span water and
 *   offer no such cell -- measured 2026-09-05 on the sibling task: Meat Grinder
 *   has 204 deck cells and not one of them, Carville's Ambush has 105.
 * - mid-span (3+ deck neighbours): a bridge head is a ramp, and the man would
 *   be standing on the join rather than on the deck proper.
 * - `rampType === 0`: the ground plane of a ramped cell is an interpolated
 *   height (ObjectPosition.ts:184-191), while this scenario's two planes are
 *   the flat `tileHeightToWorld(z)` and `tileHeightToWorld(z + 4)`. Excluding
 *   ramps keeps the arithmetic identical to the engine's.
 * - `free`: nothing but overlays standing there, so the GI, the Brute and the
 *   control body are the only bodies the measurement can pick up.
 *
 * The walkability verdict is the engine's own `terrain.getPassableSpeed` with
 * the GI's SpeedType: picking a cell the engine treats as unwalkable produces a
 * mutation that never fires (AnimToInfantryTrait.scheduleMutation refuses it)
 * and a scenario that measures nothing.
 */
const findDeckCell = (page, victimName) => page.evaluate(([unitName, infantryType, deckElevation]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const rules = game.rules.getObject(unitName, infantryType);
    const speedType = rules.speedType;
    const speed = (tile, onDeck) => map.terrain.getPassableSpeed(tile, speedType, true, onDeck);
    const deckOn = (tile) => {
        const bridge = tile ? map.tileOccupation.getBridgeOnTile(tile) : null;
        return bridge?.isHighBridge?.() && bridge.tileElevation === deckElevation ? bridge : null;
    };
    const free = (tile) => !map.tileOccupation.getObjectsOnTile(tile).some((object) => !object.isOverlay());
    const midSpan = (tile) => {
        let neighbours = 0;
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                if ((dx || dy) && deckOn(map.tiles.getByMapCoords(tile.rx + dx, tile.ry + dy))) neighbours++;
            }
        }
        return neighbours >= 3;
    };
    const candidates = [];
    map.tiles.forEach((tile) => {
        const bridge = deckOn(tile);
        if (!bridge || tile.rampType !== 0) return;
        if (!(speed(tile, true) > 0) || !free(tile) || !midSpan(tile)) return;
        candidates.push({ tile, bridge, floorWalkable: speed(tile, false) > 0 });
    });
    const withFloor = candidates.filter((entry) => entry.floorWalkable);
    if (!withFloor.length) {
        return {
            error: `none of the ${candidates.length} flat mid-span high-bridge cells on this map`
                + ` has a floor a ${unitName} can stand on`,
        };
    }
    const chosen = withFloor[0];
    return {
        deckCells: candidates.length,
        withFloor: withFloor.length,
        speedType,
        cell: {
            rx: chosen.tile.rx, ry: chosen.tile.ry, z: chosen.tile.z,
            rampType: chosen.tile.rampType,
            piece: chosen.bridge.name,
            deckSpeed: Number(speed(chosen.tile, true).toFixed(3)),
            floorSpeed: Number(speed(chosen.tile, false).toFixed(3)),
        },
    };
}, [victimName, ObjectType.Infantry, DECK_ELEVATION]);

/**
 * Put an enemy GI on the deck of the chosen cell and keep the scene on the page
 * as `__e2eCast`, so the shared reveal/frame/select helpers reach it.
 * `onBridge` + `tileElevation` before the spawn is how Game.ts:396-401 places a
 * map-authored unit on a bridge, and it is the same triple `placeOnBridgeLevel`
 * sets.
 *
 * Also reports the rules this scenario depends on: the Mutator's blast branch
 * ([General] MutateExplosion), the warhead it detonates and that warhead's
 * InfDeath. Without InfDeath=9 the GI simply dies and no Brute is ever due,
 * which would fail AC-7 for a reason that is not this bug.
 */
const stageVictim = (page, victimName, cell) => page.evaluate(([unitName, infantryType, at, deckElevation]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) return { error: 'no hostile house in this skirmish' };
    const tile = game.map.tiles.getByMapCoords(at.rx, at.ry);
    const rules = game.rules.getObject(unitName, infantryType);
    const victim = game.createUnitForPlayer(rules, enemy);
    victim.onBridge = true;
    victim.position.tileElevation = deckElevation;
    victim.zone = game.map.getTileZone(tile, false);
    game.spawnObject(victim, tile);
    const piece = game.map.tileOccupation.getBridgeOnTile(tile);
    window.__e2eCast = { game, victim, piece };
    const warheadName = game.rules.specialWeapons.mutateExplosionWarhead;
    const warhead = warheadName ? game.rules.getWarhead(warheadName) : null;
    return {
        victim: [victim.id, victim.tile.rx, victim.tile.ry, victim.tileElevation, !!victim.onBridge, victim.owner.name],
        victimWorldY: Number(victim.position.worldPosition.y.toFixed(2)),
        mutateExplosion: game.rules.general.mutateExplosion,
        mutateAnim: game.rules.general.infantryMutate,
        animToInfantry: game.rules.general.animToInfantry,
        warheadName,
        warheadInfDeath: warhead?.infDeath ?? null,
        pieceHitPoints: piece?.healthTrait?.getHitPoints?.() ?? null,
        owner: me.name,
    };
}, [victimName, ObjectType.Infantry, cell, DECK_ELEVATION]);

/**
 * The RED knob. Reinstates the pre-fix placement on every Brute the moment the
 * world announces it: `onBridge` false, `tileElevation` 0, the ground zone --
 * the triple a freshly created unit carries, which is what `spawnObject` used
 * to keep before `placeOnBridgeLevel` was put in front of it.
 *
 * RenderableManager subscribes to `onObjectSpawned` when the game starts, so it
 * has already built the Brute's renderable and registered its position listener
 * by the time this handler runs; the elevation setter then drives the sprite
 * down through `onPositionChange`. The failure this produces is therefore the
 * real thing being drawn in the wrong place, not a rewritten assertion.
 */
const installGroundPlacementOverride = (page, bruteName) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const world = debug.game.getWorld();
    window.__e2eForcedToGround = [];
    // EventDispatcher.dispatch calls listener(DATA, source) -- the object comes
    // first (src/util/event.ts:27).
    window.__e2ePlacementSub = (object) => {
        if (!object?.isInfantry?.() || object.name !== name) return;
        object.onBridge = false;
        object.position.tileElevation = 0;
        object.zone = debug.game.map.getTileZone(object.tile, true);
        window.__e2eForcedToGround.push(object.id);
    };
    world.onObjectSpawned.subscribe(window.__e2ePlacementSub);
    return { installed: true, forcing: name };
}, bruteName);

const removeGroundPlacementOverride = (page) => page.evaluate(() => {
    if (!window.__e2ePlacementSub) return [];
    window.__ra2debug.game.getWorld().onObjectSpawned.unsubscribe(window.__e2ePlacementSub);
    window.__e2ePlacementSub = null;
    return window.__e2eForcedToGround ?? [];
});

/**
 * Fire the Genetic Mutator at the cell. This is the shipped superweapon effect,
 * imported into the page and started by hand -- `GeneticConverterEffect.onStart`
 * is the whole of SuperClass::Launch case 9, and its `type` field is only ever
 * stored, so a launch needs nothing but the owner and the target cell.
 */
const fireMutator = (page, cell) => page.evaluate(async (at) => {
    const { GeneticConverterEffect } = await import('/src/game/superweapon/GeneticConverterEffect.ts');
    const debug = window.__ra2debug;
    const game = debug.game;
    const tile = game.map.tiles.getByMapCoords(at.rx, at.ry);
    const effect = new GeneticConverterEffect(null, debug.localPlayer, tile);
    const before = game.currentTick;
    effect.onStart(game);
    return { tick: before, target: `${tile.rx},${tile.ry}` };
}, cell);

/** Who is standing in the cell right now, on either layer, and how the victim fares. */
const cellState = () => {
    const cast = window.__e2eCast;
    const game = cast.game;
    const tile = cast.tile ?? cast.victim.tile;
    const bodies = game.map.tileOccupation.getObjectsOnTile(tile)
        .filter((object) => object.isInfantry?.());
    return {
        tick: game.currentTick,
        victimAlive: !!cast.victim && !cast.victim.isDestroyed && cast.victim.isSpawned,
        victimHp: cast.victim && !cast.victim.isDestroyed ? cast.victim.healthTrait.getHitPoints() : 0,
        pieceHp: cast.piece?.healthTrait?.getHitPoints?.() ?? null,
        bodies: bodies.map((object) => `${object.name}#${object.id}`
            + `@${Number(object.tileElevation.toFixed(2))}${object.onBridge ? '/deck' : '/ground'}`).join(' '),
    };
};

/** The first Brute standing in the cell, or null while the animation still runs. */
const findBrute = (page, bruteName) => page.evaluate((name) => {
    const cast = window.__e2eCast;
    const tile = cast.tile ?? cast.victim.tile;
    const brute = cast.game.map.tileOccupation.getObjectsOnTile(tile)
        .find((object) => object.isInfantry?.() && object.name === name && !object.isDestroyed);
    if (!brute) return null;
    cast.tile = tile;
    cast.brute = brute;
    return {
        id: brute.id, name: brute.name, owner: brute.owner.name,
        rx: brute.tile.rx, ry: brute.tile.ry, z: brute.tile.z,
        onBridge: !!brute.onBridge,
        tileElevation: Number(brute.tileElevation.toFixed(3)),
        zone: brute.zone,
        worldY: Number(brute.position.worldPosition.y.toFixed(2)),
        tick: cast.game.currentTick,
    };
}, bruteName);

/**
 * Every infantryman the world spawns from here on, with the tick, owner and
 * layer it arrived with: the record that settles who each body on screen is.
 * The 2026-09-07 review asked whether the second Brute under the deck was a
 * duplicate made by the mutation; this ledger answers it from the engine's own
 * spawn event rather than from the scenario's account of itself.
 */
const startSpawnLedger = (page) => page.evaluate(() => {
    const world = window.__ra2debug.game.getWorld();
    window.__e2eSpawnLedger = [];
    window.__e2eSpawnLedgerSub = (object) => {
        if (!object?.isInfantry?.()) return;
        window.__e2eSpawnLedger.push({
            id: object.id, name: object.name, owner: object.owner?.name,
            tick: window.__ra2debug.game.currentTick,
            cell: `${object.tile.rx},${object.tile.ry}`,
            layer: object.onBridge ? 'deck' : 'ground',
            tileElevation: Number(object.tileElevation.toFixed(2)),
        });
    };
    world.onObjectSpawned.subscribe(window.__e2eSpawnLedgerSub);
    return true;
});

const readSpawnLedger = (page) => page.evaluate(() => window.__e2eSpawnLedger ?? []);

const stopSpawnLedger = (page) => page.evaluate(() => {
    if (!window.__e2eSpawnLedgerSub) return false;
    window.__ra2debug.game.getWorld().onObjectSpawned.unsubscribe(window.__e2eSpawnLedgerSub);
    window.__e2eSpawnLedgerSub = null;
    return true;
});

/** A second Brute, placed on the cell's FLOOR: the measured ground-plane body. */
const stageGroundControl = (page, bruteName) => page.evaluate(([name, infantryType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const cast = window.__e2eCast;
    const control = game.createUnitForPlayer(game.rules.getObject(name, infantryType), debug.localPlayer);
    game.spawnObject(control, cast.tile);
    cast.control = control;
    return {
        id: control.id, rx: control.tile.rx, ry: control.tile.ry,
        owner: control.owner.name, tick: game.currentTick,
        onBridge: !!control.onBridge,
        tileElevation: Number(control.tileElevation.toFixed(3)),
        worldY: Number(control.position.worldPosition.y.toFixed(2)),
    };
}, [bruteName, ObjectType.Infantry]);

/**
 * The measurement. For each named cast member: find its THREE.Object3D in the
 * world scene by the `userData.id` its renderable stamps on it, take that
 * object's WORLD position, and project it through the game's own camera into
 * viewport pixels (screen Y growing downwards). Then project, at the very same
 * x/z, the two planes the body could be standing on -- the cell floor
 * `tileHeightToWorld(tile.z)` and the deck `tileHeightToWorld(tile.z + 4)` --
 * and report where the sprite actually is against both.
 *
 * `planeGap` is the pixel displacement a deck height is worth at this camera:
 * the number AC-7 is about. It is computed per body at that body's own x/z,
 * because two infantrymen in one cell sit on different sub-cells and the iso
 * projection turns an x/z difference into a screen-Y difference too; comparing
 * each body only against its own two planes keeps sub-cell placement out of the
 * verdict entirely.
 *
 * `simMatchesScene` is the assumption the whole method rests on, measured
 * rather than assumed: the renderable's Object3D carries the sim world position
 * with no container offset. If some ancestor ever translates the world, that
 * goes false and the scenario says so instead of quietly biasing every Y it
 * prints.
 */
const measurePlanes = (page, keys, deckElevation) => page.evaluate(async ([names, deckLevels]) => {
    const { Coords } = await import('/src/game/Coords.ts');
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const worldScene = debug.worldScene;
    const camera = worldScene.camera;
    const viewport = worldScene.viewport;
    const Vector3 = camera.position.constructor;
    // Sim world position -> viewport pixel, screen Y downwards, which is how a
    // reader of the recording sees it: a body higher up the screen has the
    // SMALLER y.
    const project = (x, y, z) => {
        const v = new Vector3(x, y, z).project(camera);
        return {
            x: Number(((v.x + 1) / 2 * viewport.width).toFixed(2)),
            y: Number(((1 - v.y) / 2 * viewport.height).toFixed(2)),
        };
    };
    const rows = [];
    for (const key of names) {
        const body = cast[key];
        if (!body) throw new Error(`measurePlanes: no cast member '${key}'`);
        let object3d = null;
        worldScene.scene.traverse((object) => {
            if (!object3d && object.userData?.id === body.id) object3d = object;
        });
        if (!object3d) {
            rows.push({ key, id: body.id, name: body.name, inScene: false });
            continue;
        }
        const world = object3d.getWorldPosition(new Vector3());
        const sim = body.position.worldPosition;
        const tile = body.tile;
        const groundY = Coords.tileHeightToWorld(tile.z);
        const deckY = Coords.tileHeightToWorld(tile.z + deckLevels);
        const actual = project(world.x, world.y, world.z);
        const onGround = project(world.x, groundY, world.z);
        const onDeck = project(world.x, deckY, world.z);
        rows.push({
            key, id: body.id, name: body.name, inScene: true, node: object3d.name,
            cell: `${tile.rx},${tile.ry}`, tileZ: tile.z,
            // Supporting evidence only -- the verdict is the pixel columns.
            onBridge: !!body.onBridge, tileElevation: Number(body.tileElevation.toFixed(3)),
            simWorldY: Number(sim.y.toFixed(2)), sceneWorldY: Number(world.y.toFixed(2)),
            simMatchesScene: Math.abs(world.x - sim.x) < 1 && Math.abs(world.y - sim.y) < 1
                && Math.abs(world.z - sim.z) < 1,
            screenX: actual.x, screenY: actual.y,
            deckPlaneY: onDeck.y, groundPlaneY: onGround.y,
            planeGap: Number((onGround.y - onDeck.y).toFixed(2)),
            aboveGroundPlane: Number((onGround.y - actual.y).toFixed(2)),
            offDeckPlane: Number(Math.abs(actual.y - onDeck.y).toFixed(2)),
            offGroundPlane: Number(Math.abs(actual.y - onGround.y).toFixed(2)),
        });
    }
    return {
        rows,
        viewport: { width: viewport.width, height: viewport.height },
        zoom: worldScene.cameraZoom.getZoom(),
    };
}, [keys, deckElevation]);

export async function run({ page, expect, table, section, log, sample, config }) {
    // `"ground"` is the only setting; anything else is a typo the run must not
    // swallow, because a silently ignored knob turns the RED run green.
    const rawPlacement = process.env.E2E_MUTATOR_BRIDGE_PLACEMENT;
    const forceGround = rawPlacement !== undefined && rawPlacement.trim() !== '';
    if (forceGround && rawPlacement.trim().toLowerCase() !== 'ground') {
        throw new Error(`E2E_MUTATOR_BRIDGE_PLACEMENT accepts only "ground"; got "${rawPlacement}"`);
    }
    const phases = [];
    const phase = async (name) => {
        const tick = await readTick(page);
        phases.push({ phase: name, tick, seconds: seconds(tick) });
        return tick;
    };
    try {
        const mapName = await page.evaluate(() => window.__ra2debug.game.gameOpts.mapName);
        expect(mapName.toLowerCase() === map, `the skirmish is on ${map}`, { mapName });
        const ticking = await page.evaluate(async () => {
            const game = window.__ra2debug.game;
            const t0 = game.currentTick;
            await new Promise((resolve) => setTimeout(resolve, 1000));
            return { status: game.status, speed: game.speed.value, t0, t1: game.currentTick };
        });
        expect(ticking.t1 > ticking.t0 && config.gameSpeed === GAME_SPEED,
            `the sim is ticking at speed ${GAME_SPEED} (${TICKS_PER_SECOND} ticks/s), the speed network games use`,
            { ...ticking, gameSpeed: config.gameSpeed });
        await phase('map up');

        section('the ground: a flat mid-span high-bridge cell with a walkable floor');
        const geometry = await findDeckCell(page, VICTIM);
        expect(!geometry.error,
            `the map offers a high-bridge deck a ${VICTIM} can stand on, over a floor he could stand on too`,
            geometry);
        log(`  geometry ${JSON.stringify(geometry)}`);
        table('  cell', [{ role: 'deck (AC-7/AC-8)', ...geometry.cell }],
            ['role', 'rx', 'ry', 'z', 'rampType', 'piece', 'deckSpeed', 'floorSpeed']);

        const staged = await stageVictim(page, VICTIM, geometry.cell);
        expect(!staged.error, `a ${VICTIM} stands on the deck, owned by the hostile house`, staged);
        log(`  staged ${JSON.stringify(staged)}`);
        expect(staged.mutateExplosion === true,
            'AC-7 precondition: [General] MutateExplosion=yes, so the Mutator takes its blast branch (the one retail ships)',
            staged);
        expect(staged.warheadInfDeath === 9,
            `AC-7 precondition: [SpecialWeapons] MutateExplosionWarhead [${staged.warheadName}] carries InfDeath=9,`
            + ' the arm that mutates instead of killing', staged);
        const bruteName = staged.animToInfantry?.[0];
        expect(!!bruteName,
            `AC-7 precondition: [General] AnimToInfantry names a product for ${staged.mutateAnim} MakeInfantry=0`,
            { animToInfantry: staged.animToInfantry, mutateAnim: staged.mutateAnim });
        log(`  the mutation will produce "${bruteName}" through ${staged.mutateAnim}`);
        // Pin the GI where he was put. Left alone, an idle enemy infantryman
        // wanders -- measured on the first run of this scenario, he had walked
        // from 59,53 to 59,54 by the time the Mutator went off, which moves the
        // whole measurement to a cell the framing was not asserted on.
        await castFreeze(page, 'victim');
        await labelBodies(page, { victim: 'GI hit by the Mutator' });

        await castSelect(page, ['victim']);
        const reveal = await revealCast(page, ['victim']);
        expect(reveal.clear,
            'the victim -- and so the cell every body of this run stands in -- is out of the shroud', reveal);
        const framed = await frameCast(page, ['victim']);
        log(`  frame ${JSON.stringify(framed)}`);
        expect(framed.visible && framed.shrouded.length === 0, 'the cell is on screen', framed);
        await markAction(page, {
            caption: forceGround
                ? 'mutator-bridge-brute | AC-8 (override E2E_MUTATOR_BRIDGE_PLACEMENT=ground)\n'
                    + 'the pre-fix placement is forced back on: the AC-7 pixel check must FAIL'
                : 'mutator-bridge-brute | AC-7\n'
                    + 'a GI on a high bridge deck, about to be hit by the Genetic Mutator',
        });
        await phase('framed');

        if (forceGround) {
            const knob = await installGroundPlacementOverride(page, bruteName);
            log(`  override installed ${JSON.stringify(knob)} -- every "${bruteName}" spawned from here on is put`
                + ' back on the ground, the way the tree behaved before the fix');
        }

        // ----------------------------------------------------------- the shot
        section('AC-7: the Genetic Mutator is fired at the man on the deck');
        await caption(page, 'mutator-bridge-brute | AC-7\n'
            + 'Genetic Mutator fired at the deck: the GI mutates into a Brute');
        await startSpawnLedger(page);
        const fired = await fireMutator(page, geometry.cell);
        log(`  Genetic Mutator launched at ${fired.target} on tick ${fired.tick}`);
        const watching = await sample(page, cellState, {
            every: MUTATION_POLL_MS,
            times: (MUTATION_TIMEOUT_SECONDS * 1000) / MUTATION_POLL_MS,
            until: (row) => !row.victimAlive && row.bodies.includes(bruteName),
        });
        table('  the cell, from the blast to the Brute', watching,
            ['t', 'tick', 'victimAlive', 'victimHp', 'pieceHp', 'bodies']);
        const mutatedAt = await phase('brute due');
        const brute = await findBrute(page, bruteName);
        expect(!!brute,
            `AC-7: the Mutator killed the GI and a ${bruteName} took his place in the cell within`
            + ` ${MUTATION_TIMEOUT_SECONDS} s (${MUTATION_TIMEOUT_SECONDS * TICKS_PER_SECOND} ticks)`,
            { brute, lastSample: watching[watching.length - 1], ticks: mutatedAt - fired.tick });
        log(`  brute ${JSON.stringify(brute)} (${mutatedAt - fired.tick} ticks`
            + ` = ${seconds(mutatedAt - fired.tick)} s after the launch)`);
        await labelBodies(page, { brute: 'Brute made by the Mutator' });
        expect(brute.rx === geometry.cell.rx && brute.ry === geometry.cell.ry,
            'the Brute arrived in the very cell the Mutator was fired at and the camera was framed on,'
            + ' not in a NearByLocation fallback somewhere else',
            { brute: `${brute.rx},${brute.ry}`, cell: `${geometry.cell.rx},${geometry.cell.ry}` });
        if (forceGround) {
            const forced = await removeGroundPlacementOverride(page);
            log(`  the override fired on ${forced.length} body(ies) ${JSON.stringify(forced)};`
                + ' detached now, so the control body is placed by the engine alone');
            expect(forced.includes(brute.id),
                'AC-8 precondition: the override really did rewrite THIS Brute back to the pre-fix placement',
                { forced, brute: brute.id });
        }
        // The bridge has to still be standing for "on the deck" to mean anything.
        const pieceNow = watching[watching.length - 1].pieceHp;
        expect(staged.pieceHitPoints === null || pieceNow === staged.pieceHitPoints,
            'AC-7 precondition: the blast left the bridge piece itself untouched, so the deck the Brute stands on'
            + ' still exists', { before: staged.pieceHitPoints, after: pieceNow });

        // ------------------------------------------------- the ground control
        section("the control body: a second Brute on the same cell's floor");
        await caption(page, 'mutator-bridge-brute | AC-7 (rework item 1)\n'
            + 'the test places its OWN control Brute on the floor below: a reference, not a duplicate');
        const control = await stageGroundControl(page, bruteName);
        log(`  control ${JSON.stringify(control)}`);
        await labelBodies(page, { control: 'control Brute placed by the test (floor reference)' });
        const ledger = await readSpawnLedger(page);
        await stopSpawnLedger(page);
        table('  every infantryman spawned since the shot (engine spawn event)', ledger,
            ['id', 'name', 'owner', 'tick', 'cell', 'layer', 'tileElevation']);
        const brutes = ledger.filter((row) => row.name === bruteName);
        expect(brutes.length === 2 && brutes[0].id === brute.id && brutes[1].id === control.id
            && brutes[1].tick === control.tick && brutes[0].tick < brutes[1].tick,
            'rework item 1: the mutation made exactly ONE Brute; the second body is the control the test placed'
            + ` itself, ${control.tick - brutes[0]?.tick} ticks later`, { brutes, brute: brute.id, control });
        // Neither body may wander between the framing and the readback either.
        await castFreeze(page, 'brute');
        await castFreeze(page, 'control');
        expect(!control.onBridge && control.tileElevation === 0,
            'the control body stands on the cell floor, off the bridge', control);
        await castSelect(page, ['brute', 'control']);
        const reveal2 = await revealCast(page, ['brute', 'control']);
        expect(reveal2.clear, 'both bodies are out of the shroud', reveal2);
        const framed2 = await frameCast(page, ['brute', 'control']);
        log(`  frame ${JSON.stringify(framed2)}`);
        expect(framed2.visible && framed2.shrouded.length === 0, 'both bodies are on screen', framed2);
        // A moment for the renderer to place the new body before the readback,
        // and for whoever watches the recording to see both of them standing.
        await page.waitForTimeout(1500);

        // ---------------------------------------------------- the measurement
        section('AC-7: where the two bodies are actually drawn');
        const measured = await measurePlanes(page, ['brute', 'control'], DECK_ELEVATION);
        log(`  viewport ${JSON.stringify(measured.viewport)} at zoom ${measured.zoom}`);
        table('  projected screen position, in viewport pixels (y grows downwards)', measured.rows,
            ['key', 'id', 'name', 'inScene', 'cell', 'tileZ', 'onBridge', 'tileElevation',
                'screenY', 'deckPlaneY', 'groundPlaneY', 'planeGap', 'offDeckPlane', 'offGroundPlane']);
        const bruteRow = measured.rows.find((row) => row.key === 'brute');
        const controlRow = measured.rows.find((row) => row.key === 'control');
        await phase('measured');
        await page.waitForTimeout(1500);

        expect(bruteRow?.inScene === true,
            'AC-7: the Brute has a renderable in the world scene graph at the sampled tick', bruteRow);
        expect(controlRow?.inScene === true,
            'the ground-level control body has a renderable in the world scene graph too', controlRow);
        expect(bruteRow.simMatchesScene && controlRow.simMatchesScene,
            'the scene nodes carry the sim world positions with no container offset, so a projected pixel is'
            + ' comparable with a projected plane', { brute: bruteRow, control: controlRow });
        expect(bruteRow.planeGap > 0,
            `a deck height is worth ${bruteRow.planeGap} px of screen Y at this camera, so the two planes are`
            + ' genuinely distinguishable in the projection', bruteRow);
        expect(bruteRow.offDeckPlane <= PLANE_TOLERANCE_PX,
            `AC-7: the Brute is drawn ON THE DECK PLANE -- screen y ${bruteRow.screenY} against the deck plane's`
            + ` ${bruteRow.deckPlaneY} (${bruteRow.offDeckPlane} px off, tolerance ${PLANE_TOLERANCE_PX} px)`,
            bruteRow);
        expect(bruteRow.aboveGroundPlane >= bruteRow.planeGap - PLANE_TOLERANCE_PX,
            `AC-7: and that is ${bruteRow.aboveGroundPlane} px ABOVE where the same body renders at ground level in`
            + ` this cell (screen y ${bruteRow.groundPlaneY}) -- a full deck height of ${bruteRow.planeGap} px`,
            bruteRow);
        expect(controlRow.offGroundPlane <= PLANE_TOLERANCE_PX,
            "AC-7 corroboration: a Brute actually standing on this cell's floor renders at the ground plane"
            + ` (screen y ${controlRow.screenY} against ${controlRow.groundPlaneY}), which is where the pre-fix`
            + ' Brute appeared', controlRow);
        // Supporting evidence, checked last on purpose: the pixels decide AC-7,
        // and a trait read that agrees with them adds confidence without ever
        // being allowed to stand in for them.
        expect(bruteRow.onBridge === true && bruteRow.tileElevation === DECK_ELEVATION,
            "AC-7 (supporting): the Brute's own placement triple says deck too -- onBridge"
            + ` ${bruteRow.onBridge}, tileElevation ${bruteRow.tileElevation}`, bruteRow);
    } finally {
        table('  phases (speed 6 = 60 ticks/s)', phases, ['phase', 'tick', 'seconds']);
        // Teardown runs after a failed assertion too, when the page may already
        // be gone; letting either of these throw would replace the real failure
        // with a teardown error.
        await removeGroundPlacementOverride(page)
            .catch((error) => log(`  (could not detach the placement override: ${error})`));
        await stopSpawnLedger(page).catch((error) => log(`  (could not detach the spawn ledger: ${error})`));
        await labelsOff(page).catch((error) => log(`  (could not remove the body labels: ${error})`));
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            if (!cast) return;
            for (const key of ['victim', 'brute', 'control']) {
                const unit = cast[key];
                if (!unit) continue;
                if (unit.isSpawned) cast.game.unspawnObject(unit);
                unit.dispose();
            }
        }).catch((error) => log(`  (could not despawn the cast: ${error})`));
    }
}
