// One Yuri stage, two mechanisms that share the same men: the Bio Reactor's
// absorption (the batteries that make power) and urban combat (the same men
// shooting out of a building).
//
// The scene runs once, in order: a Bio Reactor is filled one GI at a time and
// the house's power meter is read after every man; the entrants retail refuses
// are refused live (a tank under `UnitAbsorb=no`, an oversized Animal T-Rex
// under `SizeLimit`, a sixth man under `Passengers`); the reactor is shot down
// to half health and the meter is read again; deploying it hands all five back
// alive, and those same five walk into a garrisonable civilian block and a
// Battle Bunker and start shooting.
//
// Why grouped: absorption and garrisoning were one mechanism in this engine
// until `yr-bio-reactor-data-driven` split them, and the split is only visible
// when both are on screen at once -- the reactor holding five men must stay
// unarmed while the block holding one is armed. The firing half then needs the
// same occupants three times over (the rate-of-fire division by head count, the
// range replacement, the per-shot weapon rotation), so one boot covers what
// four scenarios would have paid four boots for.
//
// Discharges live checks on kflow/tasks/REVIEW/yr-bio-reactor-data-driven
// (the power climbs 100 per man, the sixth is refused, the deploy hands five
// back alive, damage drops the whole number) and on
// kflow/tasks/REVIEW/yr-garrison-firing-occupant-weapon (a promoted occupant
// upgrades the garrison's gun on HIS turns only), and re-runs the shared scene
// of kflow/tasks/REVIEW/yr-garrison-combat-modifiers live.
//
// SPEC ids: SPEC-BIOR-5/-6/-7/-11/-17/-18/-20 (kflow/specs/bio-reactor.md),
// SPEC-GAR-1/-3/-4/-6/-9/-10/-11 (kflow/specs/garrison.md).
//
// The defect this scenario was written against, now fixed: a Bio Reactor shot
// from 700 to 350 hit points with five men aboard kept paying 650 where
// SPEC-BIOR-11 wants trunc(0.5 x 650) = 325 -- the house's power never followed
// a building's health. The formula was never at fault (a hand recompute of the
// same reactor answered 325); `HealthTrait.applyHitPoints` filtered
// `world.traits` on the OBJECT symbol from
// `src/game/gameobject/trait/interface/NotifyHealthChange`, while the world
// `PowerTrait` listens on the different Symbol exported by
// `src/game/trait/interface/NotifyHealthChange`, so its [onChange] arm was
// unreachable. `HealthTrait` now imports both. The last section is the guard
// against that regression, which is why it is still measured in phase 3 and
// asserted at the end of the run.
//
// Retail reference: BuildingClass::ReceiveCommand(QueryCanEnter=15) @0x43C2D0,
// BuildingClass::GetPowerOutput @0x44E7B0, BuildingClass::CanOccupyFire
// @0x458DD0, BuildingClass::GetOccupyRangeBonus @0x458E00,
// BuildingClass::GetWeapon @0x4526F0, TechnoClass::GetROF @0x6FCFA0.
import { layoutAnchor } from '../lib/castLayout.mjs';
import {
    ObjectType, OrderType,
    spawnCast, spawnOnTile, castAttack, castSelect, orderUnits, orFail, despawnOwned,
    sample, markAction, caption, frameCast,
} from '../lib/game.mjs';

export const description =
    'Yuri power and urban combat: a Bio Reactor filled man by man, and the same men '
    + 'firing out of a 4x4 block and a Battle Bunker';

const POLL_MS = 100;
/** How long one man gets to walk into a building before the scenario gives up. */
const ENTRY_POLLS = 140;
/** How long an entry retail refuses is watched before it counts as refused. */
const REFUSAL_POLLS = 40;

// [YAPOWR] Power=150, ExtraPower=100, Passengers=5, SizeLimit=15, Strength=700.
const REACTOR_BASE_POWER = 150;
const REACTOR_PER_MAN = 100;
const REACTOR_CAPACITY = 5;
const REACTOR_MAX_HP = 700;

/**
 * The two looks of one occupancy state, in `ActiveAnim`/`ActiveAnimTwo` order:
 * `[YAPOWR]` ActiveAnim=YAPOWR_A is the EMPTY reactor and ActiveAnimTwo=
 * YAPOWR_B the garrisoned one, and retail draws exactly one of them
 * (BuildingClass::UpdateAnimations @0x4509D0:59-73). The mask below is the
 * ACTIVE family's per-slot `get3DObject().visible`, so `[false, true]` is
 * "YAPOWR_B alone" and `[true, false]` is "YAPOWR_A alone"; the defect
 * yr-unload-animation-missing fixed drew `[true, true]` for ever.
 */
const MASK_GARRISONED = 'false,true';
const MASK_EMPTY = 'true,false';
/** How long the five men get to reach the map after the deploy order. */
const RELEASE_POLLS = 60;
/** AC-5: per-channel difference (0..255) that counts a pixel as changed. */
const PIXEL_DELTA = 24;
/**
 * AC-5: half-size of the reactor's own box, in tiles along the iso diagonal.
 * [YAPOWR] is a 2x2 with a sprite that stands taller than its footprint, so the
 * box is the foundation plus the body above it and nothing beyond -- the five
 * men land outside it, and they are hidden for the read besides.
 */
const REACTOR_RADIUS_TILES = 2;

// [CombatDamage] OccupyWeaponRange=5, so trunc(min(w,h)/2) + 5.
const OCCUPY_WEAPON_RANGE = 5;
// [UCPara] / [UCPsychicJab] both declare Range=6 and ROF=15.
const UC_WEAPON_RANGE = 6;
const UC_PARA_ROF = 15;

/**
 * Retail TechnoClass::GetROF @0x6FD150, the two truncating divisions, with
 * OccupyROFMultiplier held as a float32 (1.20000004768...) exactly as
 * GarrisonTrait.applyOccupyRof does. ROF=15 therefore gives 12 / 5 / 4 / 2
 * ticks at 1 / 2 / 3 / 5 occupants.
 */
const occupyRof = (rof, occupants) =>
    Math.trunc(Math.trunc(rof / occupants) / Math.fround(1.2));

/** The mean reload over the draws 0, 1 and 2 that retail adds before the divisions (SPEC-DIFF-10). */
const meanOccupyRof = (rof, occupants) =>
    [0, 1, 2].reduce((sum, draw) => sum + occupyRof(rof + draw, occupants), 0) / 3;

/** 4x4 garrisonables with CanOccupyFire=yes; the first whose art loads is used. */
// Not CACITY01..04: retail left their Palette=City commented out, so the unit palette turns them to noise.
const BLOCK_CANDIDATES = ['CANEWY01', 'CAWASH04',
    'CALA04', 'CARUS01', 'CASEAT02', 'CAEGYP02', 'CAWA2A'];

// ---------------------------------------------------------------- page probes

/**
 * The house's power tally plus everything the reactor says about itself --
 * including what its renderable DRAWS, which is what AC-4 is about.
 *
 * `activeVisible` is the ACTIVE family's per-slot `get3DObject().visible`, read
 * off the renderable manager's renderable for the reactor (the same route
 * tank-bunker's `stageProbe` takes to the bunker's SPECIAL halves), and
 * `activeNames` is the art `BuildingAnimArtProps` parsed for those same slots,
 * so an assertion reads in YAPOWR_A / YAPOWR_B rather than in bare indices.
 * Read from the renderable and not from a trait field or an event on purpose:
 * the criterion is about what reaches the screen.
 */
const reactorProbe = () => {
    const debug = window.__ra2debug;
    const reactor = window.__e2eCast.reactor;
    const power = debug.localPlayer.powerTrait.debugGetState();
    const renderable = debug.renderableManager.getRenderableByGameObject(reactor);
    // AnimationType.ACTIVE = 2 (the enum cannot cross the bridge into the page).
    const activeObjects = renderable?.animObjects?.get(2) ?? [];
    const activeArt = renderable?.animArtProps?.getByType?.(2) ?? [];
    const activeVisible = activeObjects.map((object) => !!object.get3DObject().visible);
    return {
        tick: debug.game.currentTick,
        activeVisible,
        activeNames: activeArt.map((data) => data.name),
        activeDrawn: activeVisible
            .map((visible, index) => (visible ? activeArt[index]?.name ?? `slot${index}` : null))
            .filter((name) => name !== null)
            .join(' ') || '-',
        power: power.power,
        drain: power.drain,
        men: reactor.absorbTrait?.getPassengerCount() ?? -1,
        hp: reactor.healthTrait.getHitPoints(),
        health: Math.round(reactor.healthTrait.health),
        garrison: !!reactor.garrisonTrait,
        armed: !!reactor.armedTrait?.primaryWeapon,
        occupants: reactor.garrisonTrait?.units.length ?? 0,
    };
};

/** Where one cast unit is and what state it is in. */
const unitProbe = ([key, index]) => {
    const cast = window.__e2eCast;
    const member = cast[key];
    const unit = index === undefined ? member : member[index];
    return {
        id: unit.id,
        name: unit.name,
        spawned: !!unit.isSpawned,
        destroyed: !!unit.isDestroyed,
        limbo: !unit.isSpawned && !unit.isDestroyed,
        hp: unit.isDestroyed ? 0 : unit.healthTrait.getHitPoints(),
        tile: unit.tile ? `${unit.tile.rx},${unit.tile.ry}` : '-',
        veteran: unit.veteranLevel,
    };
};

/**
 * One garrison, at one instant.
 *
 * `shots` is a counter of this scenario's own: the first probe of a building
 * wraps that trait's `advanceFiringOccupant`, which `Weapon.fire` calls exactly
 * once per bullet, and counts the calls in `trait.__e2eShots`. The difference
 * between two reads is the number of shots that left the building in between.
 * `GarrisonTrait.firingOccupantIndex` cannot serve: retail's TechnoClass::Fire
 * wraps it modulo the occupant count at every shot
 * (TechnoClass_Fire_0x6FDD50.c:622-624) and resets it when the garrison
 * empties, so it is the turn marker (`turn`), no longer a counter.
 */
const garrisonProbe = ([key]) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[key];
    const trait = building.garrisonTrait;
    if (!trait) return { error: `${key} has no garrisonTrait` };
    if (trait.__e2eShots === undefined) {
        trait.__e2eShots = 0;
        const advance = trait.advanceFiringOccupant;
        trait.advanceFiringOccupant = function (...args) {
            trait.__e2eShots++;
            return advance.apply(this, args);
        };
    }
    const weapon = building.armedTrait?.primaryWeapon;
    const foundation = building.getFoundation();
    return {
        tick: debug.game.currentTick,
        occupants: trait.units.length,
        foundation: `${foundation.width}x${foundation.height}`,
        canOccupyFire: !!trait.canOccupyFire(),
        armed: !!weapon,
        installed: weapon?.rules.name ?? null,
        resolved: trait.getOccupantWeaponName() ?? null,
        weaponRange: weapon?.range ?? null,
        weaponOwnRange: weapon?.rules.range ?? null,
        weaponRof: weapon?.rof ?? null,
        weaponOwnRof: weapon?.rules.rof ?? null,
        shots: trait.__e2eShots,
        turn: trait.firingOccupantIndex % Math.max(trait.units.length, 1),
        crew: trait.units.map((unit) => `${unit.name}:${unit.veteranLevel}`).join(' '),
        hp: building.healthTrait.getHitPoints(),
    };
};

/** Hit points of a cast target, and whether it is still there. */
const targetProbe = ([key]) => {
    const target = window.__e2eCast[key];
    return {
        hp: target.isDestroyed ? 0 : target.healthTrait.getHitPoints(),
        dead: !!target.isDestroyed,
        spawned: !!target.isSpawned,
    };
};

// ------------------------------------------------------------- page utilities

/** Register a spawned object in the page-side cast, so frameCast and castAttack see it. */
const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    window.__e2eCast[name] = object;
    return { key: name, id: object.id, name: object.name, tile: `${object.tile.rx},${object.tile.ry}` };
}, [key, id]);

/** The tile `spawnCast` measured its offsets from -- the MCV. */
const castAnchor = (page) => page.evaluate(() => {
    const anchor = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    return { rx: anchor.tile.rx, ry: anchor.tile.ry };
});

const castIds = (page, key) => page.evaluate((name) => {
    const member = window.__e2eCast[name];
    return (Array.isArray(member) ? member : [member]).map((unit) => unit.id);
}, key);

/**
 * Hold a target at full health from inside the page, on every rendered frame.
 *
 * The rate-of-fire phase fires up to thirty shots a second at one building;
 * anything that dies mid-window ends the measurement, and a target that dies
 * also promotes the occupant that killed it, which would change the very
 * cooldown being measured. `setHitPoints` restores without raising
 * NotifyDamage or NotifyHealthChange, so nothing else in the sim reacts.
 */
const keepAlive = (page, key) => page.evaluate((name) => {
    const target = window.__e2eCast[name];
    const tag = {};
    window.__e2eKeepAlive = tag;
    const step = () => {
        if (window.__e2eKeepAlive !== tag) return;
        if (!target.isDestroyed) {
            target.healthTrait.setHitPoints(target.healthTrait.maxHitPoints);
        }
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
}, key);

const stopKeepAlive = (page) => page.evaluate(() => {
    window.__e2eKeepAlive = undefined;
    return true;
});

/**
 * Take a building down to `fraction` of its hit points through the engine's own
 * damage path -- `HealthTrait.inflictDamage`, the one every bullet goes
 * through -- and report the house's power contribution on both sides of it.
 */
const damageTo = (page, key, fraction) => page.evaluate(([name, wanted]) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[name];
    const health = building.healthTrait;
    const power = debug.localPlayer.powerTrait;
    const contribution = () => ({
        house: power.debugGetState().power,
        output: power.contributionByObject.get(building)?.output ?? null,
    });
    const target = Math.floor(health.maxHitPoints * wanted);
    const before = { hp: health.getHitPoints(), health: health.health, ...contribution() };
    health.inflictDamage(health.getHitPoints() - target, building, debug.game);
    return { hp: health.getHitPoints(), health: health.health, before, after: contribution() };
}, [key, fraction]);

/**
 * Ask the house to recompute one building's contribution by hand, the way
 * `AbsorbTrait.release` does -- so a wrong FORMULA can be told apart from a
 * recomputation that never happened. That distinction is what identified the
 * NotifyHealthChange symbol mismatch: the damage left the meter at 650 while
 * this answered 325. With the wiring fixed it is a no-op (325 -> 325), and it
 * stays because it is what makes the failure legible if the wiring breaks again.
 */
const recomputePower = (page, key) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[name];
    const power = debug.localPlayer.powerTrait;
    const before = power.debugGetState().power;
    power.updateFrom(building, 'update', debug.game);
    return { before, after: power.debugGetState().power };
}, key);

/**
 * Record which ACTIVE slots the reactor DRAWS, on every rendered frame.
 *
 * A poll cannot answer AC-4: the claim is about every frame after the men land,
 * and the swap itself is a one-frame event that a 100 ms poll steps over. So
 * the sampling hangs off the scene's own `onAfterRender`: every render of the
 * world is one row, whatever frame rate the machine reaches.
 *
 * One row per frame -- tick and mask -- because the assertion has to be able to
 * say WHICH frames it covered: `AbsorbTrait.release` and the renderable's
 * occupancy latch (`Building.update` -> `setActiveAnimationVisible`) run on
 * different ticks, so the window the mask must be `[true, false]` over starts
 * at the tick the men were seen on the map, not at the order.
 */
const watchActive = (page, key) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[name];
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    if (!renderable) throw new Error(`watchActive: no renderable for '${name}'`);
    const seen = { rows: [], masks: {}, dropped: 0 };
    const { scene } = debug.worldScene;
    const afterRender = scene.onAfterRender;
    window.__e2eActive = { seen, scene, afterRender };
    scene.onAfterRender = function (...args) {
        afterRender.apply(this, args);
        const slots = renderable.animObjects.get(2) ?? [];   // AnimationType.ACTIVE
        const mask = slots.map((object) => !!object.get3DObject().visible).join(',');
        seen.masks[mask] = (seen.masks[mask] ?? 0) + 1;
        // Bounded, so a window that runs long cannot grow without limit; the
        // count of what was dropped is reported rather than silently lost.
        if (seen.rows.length < 4000) seen.rows.push({ tick: debug.game.currentTick, mask });
        else seen.dropped++;
    };
    return true;
}, key);

const stopWatchingActive = (page) => page.evaluate(() => {
    const { seen, scene, afterRender } = window.__e2eActive;
    scene.onAfterRender = afterRender;
    window.__e2eActive = undefined;
    return seen;
});

/**
 * AC-5's pixel half: render the world NOW and read a box over the reactor out
 * of the drawing buffer.
 *
 * `page.screenshot` captures this canvas black on this machine (e2e/README.md),
 * so the pixels come from `gl.readPixels` right after an explicit
 * `renderer.render` in the same task -- the context is created with
 * `preserveDrawingBuffer: false`, so a readback taken after the frame is
 * composited returns nothing. Same route as dominator-strike's reader, cut down
 * to the two reads this criterion needs.
 *
 * Three modes:
 * - `store` keeps the box as the baseline;
 * - `diff` counts the pixels that differ from it (a number to report: a delta
 *   over seconds carries the pip row and the anim loop with it, so it proves
 *   nothing on its own);
 * - `identity` is the reading AC-5 rests on: grab the live frame, then
 *   re-render the same frame with the ACTIVE family forced to `empty` and to
 *   `garrisoned`, and diff each against the live one. All three renders happen
 *   inside this one synchronous task, so no tick and no animation frame can run
 *   between them and everything but the forced slots cancels exactly. What is
 *   drawn must BE the empty look (zero away from it) and must not be the
 *   garrisoned one (non-zero away); a build that draws both matches neither.
 *
 * `hide` takes cast keys (arrays included) out of the frame for every grab, so
 * the five men on the map cannot contribute to `diff` either -- the crop is
 * belt, this is braces.
 */
const reactorPixels = (page, key, spec) => page.evaluate(([name, options]) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[name];
    const worldScene = debug.worldScene;
    const three = debug.renderer.renderer;
    const camera = worldScene.camera;
    const gl = three.getContext();
    const Vector3 = camera.position.constructor;
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    if (!renderable) throw new Error(`reactorPixels: no renderable for '${name}'`);

    // The viewport arithmetic reproduces `Renderer.render`'s exactly (device
    // pixels, GL origin bottom-left), so the readback lines up with what the
    // game draws.
    const ratio = debug.renderer.pixelRatio ?? three.getPixelRatio();
    const canvasHeight = three.domElement.height;
    const vp = worldScene.viewport;
    const top = Math.round(vp.y * ratio);
    const view = {
        x: Math.round(vp.x * ratio),
        width: Math.max(1, Math.round(vp.width * ratio)),
        height: Math.min(Math.max(1, Math.round(vp.height * ratio)), Math.max(1, canvasHeight - top)),
    };
    view.y = canvasHeight - top - view.height;

    const project = (x, y, z) => {
        const v = new Vector3(x, y, z).project(camera);
        return { x: ((v.x + 1) / 2) * view.width, y: ((v.y + 1) / 2) * view.height };
    };
    // The building's own draw position: the world translation of its renderable,
    // which is where its sprite and every ACTIVE slot hang. World units are
    // leptons, so +256 along x is one tile and gives the box its scale.
    const world = renderable.get3DObject().matrixWorld.elements;
    const centre = project(world[12], world[13], world[14]);
    const side = project(world[12] + 256, world[13], world[14]);
    const tilePx = Math.hypot(side.x - centre.x, side.y - centre.y);
    const half = Math.max(2, Math.round(options.radiusTiles * tilePx));
    const x0 = Math.max(0, Math.round(centre.x) - half);
    const y0 = Math.max(0, Math.round(centre.y) - half);
    const x1 = Math.min(view.width, Math.round(centre.x) + half);
    const y1 = Math.min(view.height, Math.round(centre.y) + half);
    const box = { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) };

    const batches = worldScene.meshBatchManager;
    const rebuild = () => {
        worldScene.scene.updateMatrixWorld(false);
        batches?.updateMeshes();
    };
    const grab = () => {
        three.clear();
        three.setViewport(view.x / ratio, view.y / ratio, view.width / ratio, view.height / ratio);
        three.render(worldScene.scene, camera);
        const read = new Uint8Array(box.width * box.height * 4);
        gl.readPixels(view.x + box.x, view.y + box.y, box.width, box.height, gl.RGBA, gl.UNSIGNED_BYTE, read);
        return read;
    };
    const diff = (before, after) => {
        let changed = 0;
        let maxDelta = 0;
        for (let i = 0; i < after.length; i += 4) {
            let delta = 0;
            for (let c = 0; c < 3; c++) {
                delta = Math.max(delta, Math.abs(after[i + c] - before[i + c]));
            }
            if (delta >= options.threshold) changed++;
            if (delta > maxDelta) maxDelta = delta;
        }
        return { changed, maxDelta };
    };

    // Take the named cast members out of the frame for the whole call. Their
    // own visibility is restored below, whatever the mode did.
    const hidden = [];
    for (const hideKey of options.hide ?? []) {
        const member = window.__e2eCast[hideKey];
        for (const unit of Array.isArray(member) ? member : [member]) {
            const unitRenderable = unit && debug.renderableManager.getRenderableByGameObject(unit);
            const object3D = unitRenderable?.get3DObject?.();
            if (!object3D) continue;
            hidden.push([object3D, object3D.visible]);
            object3D.visible = false;
        }
    }
    if (hidden.length) rebuild();

    const slots = renderable.animObjects.get(2) ?? [];   // AnimationType.ACTIVE
    const realMask = slots.map((object) => !!object.get3DObject().visible);
    let result;
    try {
        if (options.mode === 'identity') {
            // The live frame first, exactly as the game is drawing it, then the
            // same frame re-rendered with the ACTIVE family FORCED to each of
            // the two looks. Three renders, one synchronous task: no tick and
            // no animation frame can run between them, so the reactor's own
            // ActiveAnim sits on one loop frame throughout and everything
            // except the forced slots cancels exactly.
            const live = grab();
            const force = (mask) => {
                slots.forEach((object, index) => { object.get3DObject().visible = !!mask[index]; });
                rebuild();
                return grab();
            };
            const asEmpty = diff(force(options.empty), live);
            const asGarrisoned = diff(force(options.garrisoned), live);
            result = {
                // AC-5: zero means the live frame IS the empty look, pixel for
                // pixel. A build that draws both looks matches neither render.
                pxVsEmpty: asEmpty.changed, pxVsEmptyMax: asEmpty.maxDelta,
                // ... and non-zero here is what says the crop can tell the two
                // looks apart at all, so the identity above is a measurement
                // and not a blind box.
                pxVsGarrisoned: asGarrisoned.changed, pxVsGarrisonedMax: asGarrisoned.maxDelta,
                empty: options.empty.join(','), garrisoned: options.garrisoned.join(','),
            };
        } else {
            const pixels = grab();
            let lit = 0;
            for (let i = 0; i < pixels.length; i += 4) {
                if (pixels[i] > 8 || pixels[i + 1] > 8 || pixels[i + 2] > 8) lit++;
            }
            if (options.mode === 'store') {
                window.__e2eReactorBase = { box, pixels };
                result = { pxLit: lit, pxStored: true, pxChanged: null };
            } else {
                const base = window.__e2eReactorBase;
                if (!base) throw new Error('reactorPixels: no baseline was stored');
                if (base.box.x !== box.x || base.box.y !== box.y
                    || base.box.width !== box.width || base.box.height !== box.height) {
                    throw new Error(`reactorPixels: the box moved, ${JSON.stringify(base.box)}`
                        + ` -> ${JSON.stringify(box)}`);
                }
                const against = diff(base.pixels, pixels);
                result = { pxLit: lit, pxChanged: against.changed, pxMaxDelta: against.maxDelta };
            }
        }
    } finally {
        // Both restores here and not in the try: a throw between two renders
        // would otherwise leave the reactor drawing a forced mask for the rest
        // of the run, and the `render()` below would commit that fabrication to
        // the recording.
        slots.forEach((object, index) => { object.get3DObject().visible = realMask[index]; });
        for (const [object3D, wasVisible] of hidden) object3D.visible = wasVisible;
        rebuild();
        // Leave the canvas as the game draws it: the grabs above cleared the
        // whole buffer and the HUD lives in another scene, so a recording frame
        // taken in between would show a bare world.
        debug.renderer.render();
    }
    return {
        ...result,
        pxBox: `${box.width}x${box.height}@${box.x},${box.y}`,
        pxTotal: box.width * box.height,
        pxUnclamped: 2 * half * (2 * half),
        pxTilePx: Number(tilePx.toFixed(1)),
        hidden: hidden.length,
        mask: realMask.join(','),
    };
}, [key, spec]);

/**
 * Try each candidate until one spawns with a 4x4 foundation AND gets a
 * renderable: the garrisonable civilian blocks are theatre art, and a block
 * whose SHP the running map cannot supply would be asserted about off screen.
 */
async function spawnBlock(page, start, cast, cell, log) {
    for (const name of BLOCK_CANDIDATES) {
        let anchor;
        try {
            anchor = await layoutAnchor(page, {
                name: `yuri-power-garrison ${name}`, start, radius: 20, cast,
                buildings: [[name, ...cell(1, -4)], ['YAPOWR', ...cell(-4, -3)], ['NABNKR', ...cell(1, 5)],
                    ['NAPOWR', ...cell(10, 1)], ['NAPOWR', ...cell(6, 7)]],
            });
        } catch (error) {
            if (!error.message.includes('No clear yuri-power-garrison')) throw error;
            log(error.message);
            continue;
        }
        const [dx, dy] = cell(1, -4);
        const tile = { rx: anchor.rx + dx, ry: anchor.ry + dy };
        const spawned = await spawnOnTile(page, name, ObjectType.Building, tile);
        if (spawned.error) {
            log(`  ${name}: ${spawned.error}`);
            continue;
        }
        await page.waitForTimeout(400);
        const state = await page.evaluate((id) => {
            const debug = window.__ra2debug;
            const building = debug.game.getObjectById(id);
            if (!building) return { gone: true };
            const foundation = building.getFoundation();
            return {
                foundation: `${foundation.width}x${foundation.height}`,
                renderable: !!debug.renderableManager.getRenderableByGameObject(building),
                canBeOccupied: !!building.rules.canBeOccupied,
                canOccupyFire: !!building.rules.canOccupyFire,
                maxOccupants: building.rules.maxNumberOccupants,
            };
        }, spawned.id);
        log(`  ${name}: ${JSON.stringify(state)}`);
        if (state.foundation === '4x4' && state.renderable && state.canOccupyFire) {
            return { ...spawned, ...state, anchor };
        }
        await page.evaluate((id) => {
            const debug = window.__ra2debug;
            debug.game.destroyObject(debug.game.getObjectById(id), undefined, true);
        }, spawned.id);
    }
    throw new Error(`none of ${BLOCK_CANDIDATES.join(', ')} gave a usable 4x4 garrisonable block`);
}

/**
 * Order one man into `buildingKey` and poll until the building says it holds
 * him. Answers what the counter did, so a refusal is a measurement rather than
 * a timeout that reads like a bug.
 */
async function walkIn(page, unitId, buildingKey, countOf, polls, log, label) {
    const buildingId = await page.evaluate((name) => window.__e2eCast[name].id, buildingKey);
    const before = await page.evaluate(countOf, [buildingKey]);
    await orderUnits(page, [unitId], OrderType.Occupy, buildingId);
    for (let poll = 0; poll < polls; poll++) {
        await page.waitForTimeout(POLL_MS);
        const count = await page.evaluate(countOf, [buildingKey]);
        if (count > before) {
            const seconds = Number((((poll + 1) * POLL_MS) / 1000).toFixed(2));
            log(`  ${label} entered ${buildingKey} after ${seconds}s -> ${count} inside`);
            return { entered: true, count, seconds };
        }
    }
    log(`  ${label} did NOT enter ${buildingKey} in ${(polls * POLL_MS) / 1000}s (still ${before} inside)`);
    return { entered: false, count: before };
}

const absorbCount = ([key]) => window.__e2eCast[key].absorbTrait.getPassengerCount();
const occupantCount = ([key]) => window.__e2eCast[key].garrisonTrait.units.length;

/**
 * Tile distance between two cast objects' foundation centres -- the measure
 * this engine's range test uses, and the reason SPEC-TGT-13 allows each
 * building end half its own footprint on top of the weapon's range.
 */
const castDistance = (page, fromKey, toKey) => page.evaluate(([a, b]) => {
    const centre = (object) => {
        const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
        return {
            x: object.tile.rx + foundation.width / 2 - 0.5,
            y: object.tile.ry + foundation.height / 2 - 0.5,
        };
    };
    const from = centre(window.__e2eCast[a]);
    const to = centre(window.__e2eCast[b]);
    return Number(Math.hypot(from.x - to.x, from.y - to.y).toFixed(2));
}, [fromKey, toKey]);

/**
 * Record WHO every shot of `key` was aimed at, on every rendered frame.
 *
 * The garrisonProbe shot counter counts every bullet the building fires, at
 * whatever target the sim gave it -- a garrison acquires and returns fire on
 * its own (DONE/yr-garrison-return-fire), so a bare count answers "did it
 * shoot", never "did it shoot THAT". The victim is read off
 * `AttackTrait.currentTarget` on the frame the counter moves. The counter is
 * installed by the first garrisonProbe of the building (measureFireRate
 * probes before it watches).
 */
const watchShots = (page, key) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const building = window.__e2eCast[name];
    const trait = building.garrisonTrait;
    const centre = (object) => {
        const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
        return {
            x: object.tile.rx + foundation.width / 2 - 0.5,
            y: object.tile.ry + foundation.height / 2 - 0.5,
        };
    };
    const seen = { frames: 0, from: trait.__e2eShots, shots: [] };
    window.__e2eShots = seen;
    let last = trait.__e2eShots;
    const step = () => {
        if (window.__e2eShots !== seen) return;
        seen.frames++;
        const now = trait.__e2eShots;
        if (now !== last) {
            const victim = building.attackTrait?.currentTarget?.obj;
            const here = centre(building);
            seen.shots.push({
                at: now,
                victim: victim ? `${victim.name}#${victim.id}` : 'no target',
                owner: victim?.owner?.name ?? null,
                tile: victim ? `${victim.tile.rx},${victim.tile.ry}` : null,
                distance: victim
                    ? Number(Math.hypot(here.x - centre(victim).x, here.y - centre(victim).y).toFixed(2))
                    : null,
                tick: debug.game.currentTick,
            });
            last = now;
        }
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
}, key);

const stopWatchingShots = (page) => page.evaluate(() => {
    const seen = window.__e2eShots;
    window.__e2eShots = undefined;
    return seen;
});

/** `name#id` of a cast member, the way `watchShots` names a victim. */
const castTag = (page, key) => page.evaluate((name) => {
    const member = window.__e2eCast[name];
    return `${member.name}#${member.id}`;
}, key);

/**
 * Watch a garrison fire for `seconds` of wall time and answer the ticks it took
 * per shot. The window is bounded by the sim's own tick counter, not by the
 * sampler's, so a slow frame lengthens the sample rather than corrupting it.
 */
async function measureFireRate(page, key, seconds, log, { at = null, order = null } = {}) {
    const tag = at ? await castTag(page, at) : null;
    const targetBefore = at ? await page.evaluate(targetProbe, [at]) : null;
    const start = await page.evaluate(garrisonProbe, [key]);
    // The watcher goes on BEFORE the fire order, so no shot can slip into the
    // gap between the two and go unattributed: `shots` (the index delta) may
    // then run one behind `shotLog`, never ahead of it.
    await watchShots(page, key);
    if (order) await order();
    await page.waitForTimeout(seconds * 1000);
    const watched = await stopWatchingShots(page);
    const end = await page.evaluate(garrisonProbe, [key]);
    const targetAfter = at ? await page.evaluate(targetProbe, [at]) : null;
    const shots = end.shots - start.shots;
    const ticks = end.tick - start.tick;
    const perShot = shots ? Number((ticks / shots).toFixed(2)) : null;
    const victims = {};
    for (const shot of watched.shots) {
        victims[shot.victim] = (victims[shot.victim] ?? 0) + 1;
    }
    const atNamed = tag ? watched.shots.filter((shot) => shot.victim === tag).length : 0;
    log(`  ${key} with ${end.occupants} occupant(s): ${shots} shots in ${ticks} ticks `
        + `= ${perShot} ticks/shot (the weapon reports rof ${end.weaponRof})`);
    if (watched.shots.length) {
        log(`    aimed at ${JSON.stringify(victims)}${tag ? `; ${atNamed} of them at ${tag}` : ''}`);
        log(`    first shot: ${JSON.stringify(watched.shots[0])}`);
    }
    return {
        shots, ticks, perShot, occupants: end.occupants, rof: end.weaponRof, start, end,
        victims, atNamed, shotLog: watched.shots,
        targetHp: targetBefore ? { before: targetBefore.hp, after: targetAfter.hp } : null,
    };
}

const GARRISON_COLUMNS = ['t', 'tick', 'occupants', 'canOccupyFire', 'armed', 'installed',
    'resolved', 'weaponRange', 'weaponRof', 'shots', 'turn', 'crew'];
const REACTOR_COLUMNS = ['t', 'tick', 'power', 'drain', 'men', 'hp', 'health', 'armed', 'occupants',
    'activeDrawn'];
const UNIT_COLUMNS = ['id', 'name', 'spawned', 'limbo', 'destroyed', 'hp', 'tile', 'veteran'];

export async function run({ page, expect, table, section, log }) {
    // ------------------------------------------------------------- the stage
    await markAction(page, { caption: 'Yuri: the Bio Reactor and urban combat\nbuilding the stage' });

    // Six GIs (five fit the reactor, the sixth is the refusal), one Initiate
    // for the mixed garrison, one tank for the UnitAbsorb refusal and one
    // Animal T-Rex for the SizeLimit refusal.
    // A start location sits in a map corner, and which corner decides which way
    // the camera's pan limit bites: the stage is therefore laid out along the
    // screen-x diagonal AWAY from the nearer edge, so `frameCast` can centre on
    // it whichever corner this skirmish handed out. Measured: an unleaned stage
    // asks for a pan 170 px past the limit at either corner, against 137 px of
    // slack around the box.
    const start = await castAnchor(page);
    const map = await page.evaluate(([rx, ry]) => {
        const size = window.__ra2debug.game.map.mapBounds.getFullSize();
        const centre = size.width / 2 - size.height / 2;
        return { size, centre, diagonal: rx - ry, lean: rx - ry > centre ? -1 : 1 };
    }, [start.rx, start.ry]);
    const LEAN = 4 * map.lean;
    const cell = (dx, dy) => [dx + LEAN, dy - LEAN];
    let block;
    const place = async cast => {
        block = await spawnBlock(page, start, cast, cell, log);
        return block.anchor;
    };
    const cast = await spawnCast(page, {
        gis: [
            ['E1', ObjectType.Infantry, ...cell(-6, -1)],
            ['E1', ObjectType.Infantry, ...cell(-6, 0)],
            ['E1', ObjectType.Infantry, ...cell(-6, 1)],
            ['E1', ObjectType.Infantry, ...cell(-5, -1)],
            ['E1', ObjectType.Infantry, ...cell(-5, 0)],
            ['E1', ObjectType.Infantry, ...cell(-5, 1)],
        ],
        initiate: ['INIT', ObjectType.Infantry, ...cell(-6, 2)],
        bront: ['DNOA', ObjectType.Infantry, ...cell(-5, 2)],
        tank: ['HTNK', ObjectType.Vehicle, ...cell(-4, 2)],
    }, { anchor: place });
    const { anchor } = block;
    const at = (dx, dy) => ({ rx: anchor.rx + dx + LEAN, ry: anchor.ry + dy - LEAN });
    log(`  cast anchor tile ${anchor.rx},${anchor.ry}; map ${map.size.width}x${map.size.height}, `
        + `start diagonal ${map.diagonal} vs centre ${map.centre} -> stage leans ${LEAN}`);
    log(`  cast ${JSON.stringify(cast)}`);
    const giIds = await castIds(page, 'gis');

    const reactor = orFail(await spawnOnTile(page, 'YAPOWR', ObjectType.Building, at(-4, -3)),
        'spawn the Bio Reactor');
    await addToCast(page, 'reactor', reactor.id);
    log(`  reactor ${reactor.name}#${reactor.id} at ${reactor.tile.rx},${reactor.tile.ry}`);

    await addToCast(page, 'block', block.id);
    log(`  the 4x4 garrisonable block is ${block.name}#${block.id} `
        + `(${block.foundation}, MaxNumberOccupants=${block.maxOccupants})`);

    const bunker = orFail(await spawnOnTile(page, 'NABNKR', ObjectType.Building, at(1, 5)),
        'spawn the Battle Bunker');
    await addToCast(page, 'bunker', bunker.id);

    // Two enemy targets. `farTarget` sits at about the same distance from BOTH
    // shooters, in the band between what a 2x2 garrison reaches and what a 4x4
    // one does: this engine measures centre to centre and allows
    // ceil(min(w,h)/2) at each building end on top of the weapon's range
    // (SPEC-TGT-13), so the 2x2 reaches roughly 6+1+1 tiles and the 4x4 roughly
    // 7+2+1. The distances are measured and printed rather than assumed, and
    // both garrisons hold the same [E1] with the same [UCPara] Range=6 -- so
    // the only thing that differs between the two legs is the foundation, which
    // is what SPEC-GAR-9 is about. `nearTarget` is what the bunker's mixed
    // garrison shoots while its weapon rotates.
    const farTarget = orFail(await spawnOnTile(page, 'NAPOWR', ObjectType.Building, at(10, 1), { house: 'enemy' }),
        'spawn the far target');
    await addToCast(page, 'farTarget', farTarget.id);
    const nearTarget = orFail(await spawnOnTile(page, 'NAPOWR', ObjectType.Building, at(6, 7), { house: 'enemy' }),
        'spawn the near target');
    await addToCast(page, 'nearTarget', nearTarget.id);
    log(`  enemy ${farTarget.house}: far target #${farTarget.id} at ${farTarget.tile.rx},${farTarget.tile.ry}, `
        + `near target #${nearTarget.id} at ${nearTarget.tile.rx},${nearTarget.tile.ry}`);

    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(framed.fits, 'the whole stage fits the viewport at the zoom that took', framed);
    expect(framed.visible, 'every actor of the stage is on screen', framed);

    const blockToFar = await castDistance(page, 'block', 'farTarget');
    const bunkerToFar = await castDistance(page, 'bunker', 'farTarget');
    const wantedBlockRange = 4 / 2 + OCCUPY_WEAPON_RANGE;
    const wantedBunkerRange = 2 / 2 + OCCUPY_WEAPON_RANGE;
    expect(blockToFar <= wantedBlockRange + 2 + 1, 'far target is within block reach', { blockToFar });
    expect(bunkerToFar > wantedBunkerRange + 1 + 1, 'far target is beyond bunker reach', { bunkerToFar });
    const bunkerToNear = await castDistance(page, 'bunker', 'nearTarget');
    log(`  distances (tiles, foundation centre to target tile): block->far ${blockToFar}, `
        + `bunker->far ${bunkerToFar}, bunker->near ${bunkerToNear}`);

    // ------------------------------------------------ the reactor takes men in
    await caption(page, 'Phase 1: the Bio Reactor\nevery man aboard is worth ExtraPower=100');
    await page.waitForTimeout(2500);   // let the buildup finish before reading power

    const empty = await page.evaluate(reactorProbe);
    log(`  the empty reactor: ${JSON.stringify(empty)}`);

    const perMan = [{ t: 0, ...empty }];
    const walkOneIn = async (man) => {
        await castSelect(page, 'gis');
        const entry = await walkIn(page, giIds[man], 'reactor', absorbCount, ENTRY_POLLS, log, `GI ${man + 1}`);
        if (!entry.entered) return false;
        await page.waitForTimeout(300);
        perMan.push({ t: man + 1, ...(await page.evaluate(reactorProbe)) });
        return true;
    };
    // Three men first, so the two refusals below are decided by the entrant's
    // class and size while there is still room: a refusal measured on a FULL
    // reactor would be the capacity cap answering for all three.
    for (let man = 0; man < 3; man++) {
        if (!(await walkOneIn(man))) break;
    }

    await caption(page, 'Phase 2: who the reactor refuses\nnot everything fits in a battery bay');
    const roomLeft = await page.evaluate(reactorProbe);
    log(`  the reactor holds ${roomLeft.men} of ${REACTOR_CAPACITY}: there is room for both refusals`);
    const tankId = (await castIds(page, 'tank'))[0];
    await castSelect(page, 'tank');
    const tankTry = await walkIn(page, tankId, 'reactor', absorbCount, REFUSAL_POLLS, log, 'the Rhino tank');
    const tankState = await page.evaluate(unitProbe, ['tank']);
    const brontId = (await castIds(page, 'bront'))[0];
    await castSelect(page, 'bront');
    const brontTry = await walkIn(page, brontId, 'reactor', absorbCount, REFUSAL_POLLS, log, 'the Animal T-Rex');
    // A refusal has to be a refusal, not an entrant that could never have made
    // the trip: the T-Rex's own state says whether the order was taken up.
    // [DNOB], the other Size=30 animal, is MovementZone=Water and never walks
    // anywhere -- it would be 'refused' by a stubbed gate just as readily.
    const brontState = await page.evaluate(() => {
        const bront = window.__e2eCast.bront;
        const reactor = window.__e2eCast.reactor;
        return {
            spawned: !!bront.isSpawned,
            destroyed: !!bront.isDestroyed,
            tile: `${bront.tile.rx},${bront.tile.ry}`,
            tasks: bront.unitOrderTrait?.getTasks?.().map((task) => task.constructor.name) ?? null,
            infantry: bront.isInfantry(),
            size: bront.rules.size,
            sizeLimit: reactor.rules.sizeLimit,
            speedType: bront.rules.speedType,
            locomotor: bront.rules.locomotor,
            movementZone: bront.rules.movementZone,
        };
    });
    log(`  the T-Rex after the order: ${JSON.stringify(brontState)}`);
    // [DNOA] carries DefaultToGuardArea=yes, so a refused T-Rex left standing
    // goes hunting and drags the rest of the scene around with it. It has
    // answered its question; take it off the map (README: clean up after
    // yourself inside the game).
    await despawnOwned(page, [brontId]);

    for (let man = 3; man < REACTOR_CAPACITY; man++) {
        if (!(await walkOneIn(man))) break;
    }
    const sixth = await walkIn(page, giIds[5], 'reactor', absorbCount, REFUSAL_POLLS, log, 'the sixth GI');
    table('  the house power tally, one man at a time', perMan, REACTOR_COLUMNS);

    section(`absorption: the batteries (SPEC-BIOR-11, SPEC-BIOR-20, ${'yr-bio-reactor-data-driven'} AC-2)`);
    expect(perMan.length === REACTOR_CAPACITY + 1,
        'all five men were taken aboard, one at a time',
        { rows: perMan.length - 1, capacity: REACTOR_CAPACITY });
    const wantedPower = perMan.map((row) => REACTOR_BASE_POWER + row.men * REACTOR_PER_MAN);
    expect(perMan.every((row, index) => row.power === wantedPower[index]),
        'the house power climbs by exactly 100 per man, from 150 to 650',
        { measured: perMan.map((row) => row.power), wanted: wantedPower, men: perMan.map((row) => row.men) });
    expect(perMan.every((row) => row.men === row.t),
        'and the reactor holds one passenger per man that walked in',
        { men: perMan.map((row) => row.men) });
    expect(perMan.every((row) => !row.garrison && !row.armed && row.occupants === 0),
        'a reactor full of men is not a garrison: no GarrisonTrait, no weapon, no occupants '
        + '(SPEC-BIOR-4, SPEC-GAR-2)',
        { garrison: empty.garrison, armed: perMan.map((row) => row.armed), occupants: perMan.map((row) => row.occupants) });

    // --------------------------------------------------- the three refusals
    const refused = await sample(page, reactorProbe, { every: 200, times: 5 });
    table('  the reactor after the three refusals', refused, REACTOR_COLUMNS);
    // Each refused entrant as it stood the moment its own entry was refused --
    // the T-Rex is off the map by now, and a state read later would say so.
    const outside = [tankState, brontState, await page.evaluate(unitProbe, ['gis', 5])];
    table('  the three refused entrants, each at its own refusal', outside, UNIT_COLUMNS);

    section('absorption: the gate (SPEC-BIOR-5, -6, -7)');
    expect(!tankTry.entered,
        `a Rhino tank is refused with ${roomLeft.men} of ${REACTOR_CAPACITY} bays free: `
        + '[YAPOWR] UnitAbsorb=no (SPEC-BIOR-7)',
        { ...tankTry, roomLeft: REACTOR_CAPACITY - roomLeft.men });
    expect(!brontTry.entered,
        `the Animal T-Rex (Size=30) is refused with ${roomLeft.men} of ${REACTOR_CAPACITY} bays `
        + 'free: SizeLimit=15 (SPEC-BIOR-6)',
        { ...brontTry, roomLeft: REACTOR_CAPACITY - roomLeft.men });
    expect(!sixth.entered, 'and a sixth man is refused by Passengers=5 (SPEC-BIOR-5)', sixth);
    expect(outside.every((row) => row.spawned && !row.destroyed),
        'and all three were still standing on the map when they were turned away, not consumed',
        { rows: outside.map((row) => `${row.name ?? 'DNOA'}:${row.spawned}`) });
    expect(refused.every((row) => row.men === REACTOR_CAPACITY && row.power === 650),
        'the reactor still holds exactly five men and still makes 650',
        { men: refused.map((row) => row.men), power: refused.map((row) => row.power) });

    // ----------------------------------------------- damage halves the whole
    await caption(page, 'Phase 3: a damaged reactor\nthe men are INSIDE the health scaling');
    await castSelect(page, 'reactor');
    const halved = await damageTo(page, 'reactor', 0.5);
    await page.waitForTimeout(500);
    const damagedPower = await sample(page, reactorProbe, { every: 200, times: 5 });
    table('  the reactor at half health, still holding five men', damagedPower, REACTOR_COLUMNS);
    log(`  the damage: ${JSON.stringify(halved)}`);
    const ratio = damagedPower[0].hp / REACTOR_MAX_HP;
    const retail = Math.trunc(ratio * (REACTOR_BASE_POWER + REACTOR_CAPACITY * REACTOR_PER_MAN));
    // Told apart from a wrong formula: asking the house to recompute the same
    // building by hand answers retail's number, so what is missing is the
    // recomputation, not the arithmetic.
    const byHand = await recomputePower(page, 'reactor');
    log(`  recomputing the reactor's contribution by hand: ${byHand.before} -> ${byHand.after} `
        + `(retail wants ${retail})`);

    section('absorption: one truncated product (SPEC-BIOR-11)');
    expect(damagedPower.every((row) => row.men === REACTOR_CAPACITY),
        'the men stay aboard through the damage', { men: damagedPower.map((row) => row.men) });
    expect(byHand.after === retail,
        `the power formula itself is retail's: a hand recompute of the same reactor at `
        + `${Math.round(ratio * 100)}% health pays trunc(healthRatio x (150 + 5 x 100)) = ${retail}`,
        { recomputed: byHand.after, retail });
    // The measured claim of this phase -- that DAMAGE moves the meter -- is
    // asserted at the very end of the run: `expect` aborts, and a regression
    // here would otherwise take the seven phases below down with it before they
    // report a number. See `damage moves the meter`.

    // ------------------------------------------------------- the deploy hands them back
    await caption(page, 'Phase 4: deploy the reactor (AC-4, AC-5)\n'
        + 'five batteries come back alive and YAPOWR_B gives way to YAPOWR_A');
    const reactorId = (await castIds(page, 'reactor'))[0];

    // The watcher goes on FIRST, before the reads below and well before the
    // order: the release lands on the sim tick after the order, which is inside
    // the same rendered frame, so a watcher installed just before the order
    // catches the garrisoned look on one frame if it catches it at all.
    await watchActive(page, 'reactor');

    // What the full reactor draws, and the pixels of it, BEFORE the order.
    const beforeDeploy = await page.evaluate(reactorProbe);
    log(`  the full reactor draws ${beforeDeploy.activeDrawn} `
        + `(ACTIVE slots ${JSON.stringify(beforeDeploy.activeNames)} -> `
        + `${JSON.stringify(beforeDeploy.activeVisible)})`);
    const pixelSpec = { radiusTiles: REACTOR_RADIUS_TILES, threshold: PIXEL_DELTA, hide: ['gis'] };
    const pixelBase = await reactorPixels(page, 'reactor', { ...pixelSpec, mode: 'store' });
    log(`  the reactor's pixel box: ${JSON.stringify(pixelBase)}`);

    // Give the watcher a handful of frames of the garrisoned look before the
    // order: the reads above are page tasks and block rendering, and a window
    // that opened one frame before the release would make "the mask started at
    // the garrisoned look" a race rather than a measurement.
    await page.waitForTimeout(500);
    await orderUnits(page, [reactorId], OrderType.DeploySelected);

    // The tick the men were seen standing on the map. AC-4's window starts
    // HERE and not at the order: `AbsorbTrait.release` and the renderable's
    // occupancy latch (`Building.update` -> `setActiveAnimationVisible`) run on
    // different ticks, so between the order and the men landing the mask is
    // legitimately still the garrisoned one for a frame or two. Anchoring on
    // the men makes the claim the one AC-4 states -- "after the men are on the
    // map" -- rather than a race with the order.
    let menTick = null;
    let menPolls = 0;
    for (; menPolls < RELEASE_POLLS; menPolls++) {
        await page.waitForTimeout(POLL_MS);
        const out = await page.evaluate(([count]) => {
            const cast = window.__e2eCast;
            return {
                tick: window.__ra2debug.game.currentTick,
                onMap: cast.gis.slice(0, count).filter((unit) => unit.isSpawned).length,
            };
        }, [REACTOR_CAPACITY]);
        if (out.onMap >= REACTOR_CAPACITY) {
            menTick = out.tick;
            break;
        }
    }
    log(`  all ${REACTOR_CAPACITY} men were standing on the map at tick ${menTick} `
        + `(${((menPolls + 1) * POLL_MS) / 1000}s after the order)`);

    // Captioned here rather than after the reads below: this is the moment the
    // caption describes, and the 2 s wait keeps it on screen long enough to be
    // read in the recording.
    await caption(page, 'Phase 4: only the empty look is drawn (AC-4, AC-5)\n'
        + 'YAPOWR_A alone on every frame, and the reactor\'s own pixels changed');
    await page.waitForTimeout(2000);
    const released = [];
    for (let index = 0; index < REACTOR_CAPACITY; index++) {
        released.push(await page.evaluate(unitProbe, ['gis', index]));
    }
    table('  the five men after the deploy', released, UNIT_COLUMNS);
    const afterDeploy = await page.evaluate(reactorProbe);
    log(`  the emptied reactor: ${JSON.stringify(afterDeploy)}`);

    const watchedActive = await stopWatchingActive(page);
    // The two pixel reads, with the men taken out of the frame for both: the
    // box against the pre-order baseline, and the two looks against each other
    // inside one synchronous task.
    const pixelAfter = await reactorPixels(page, 'reactor', { ...pixelSpec, mode: 'diff' });
    const pixelIdentity = await reactorPixels(page, 'reactor',
        { ...pixelSpec, mode: 'identity', empty: [true, false], garrisoned: [false, true] });

    section('absorption: the release (SPEC-BIOR-17, -18)');
    expect(released.every((row) => row.spawned && !row.destroyed),
        'all five are back on the map alive, none consumed',
        { men: released.map((row) => `${row.id}:${row.spawned ? 'out' : 'gone'}`) });
    expect(released.every((row) => row.hp === 125),
        'each at its own full 125 hit points ([E1] Strength=125)',
        { hp: released.map((row) => row.hp) });
    expect(afterDeploy.men === 0,
        'the reactor is empty', { men: afterDeploy.men });
    expect(afterDeploy.power === Math.trunc(ratio * REACTOR_BASE_POWER),
        `and pays only its damaged base again: trunc(healthRatio x 150) = ${Math.trunc(ratio * REACTOR_BASE_POWER)}`,
        { power: afterDeploy.power });

    // --------------------------------- the look swaps with the occupancy
    // The frames the watcher recorded, split at the tick the men were seen on
    // the map. Only differences are interesting, so the series is reported as
    // its transitions plus the per-mask frame counts.
    const activeRows = watchedActive.rows;
    const transitions = activeRows.filter((row, index) => index === 0 || row.mask !== activeRows[index - 1].mask);
    const afterMen = activeRows.filter((row) => row.tick > menTick);
    const wrongAfter = afterMen.filter((row) => row.mask !== MASK_EMPTY);
    table('  the ACTIVE mask over the deploy, at every change',
        transitions.map((row) => ({ tick: row.tick, mask: row.mask, men: row.tick > menTick ? 'on the map' : 'aboard' })),
        ['tick', 'mask', 'men']);
    log(`  ${watchedActive.rows.length} frames watched (${watchedActive.dropped} dropped), `
        + `per mask ${JSON.stringify(watchedActive.masks)}; the men landed at tick ${menTick}, `
        + `${afterMen.length} frames after it`);
    log(`  pixels over the reactor's own box ${pixelAfter.pxBox} (${pixelAfter.pxTotal} px, `
        + `${pixelAfter.hidden} men hidden for the read), the live frame against the same box `
        + `re-rendered with the ACTIVE family forced: ${pixelIdentity.pxVsEmpty} px away from `
        + `YAPOWR_A alone (max delta ${pixelIdentity.pxVsEmptyMax}), ${pixelIdentity.pxVsGarrisoned} px `
        + `away from YAPOWR_B alone (max delta ${pixelIdentity.pxVsGarrisonedMax})`);
    // Reported, never asserted. A diff against a baseline grabbed before the order is not
    // evidence for AC-5: the pip row hangs off the building's own Object3D (Building.ts:384-386)
    // and draws from `(garrisonTrait ?? absorbTrait)?.units.length` (PipOverlay.ts:1065), so five
    // pips vanish with the release INSIDE this crop on any build whatsoever, and the reactor's own
    // ActiveAnim advances a loop frame between two reads 2.5 s apart. Measured with the fix
    // reverted: 1701 px and 2162 px, both comfortably over zero. The identity read discriminates.
    log(`  (reported, not asserted) the same box moved ${pixelAfter.pxChanged} px against the `
        + `pre-order baseline, max delta ${pixelAfter.pxMaxDelta}, lit ${pixelAfter.pxLit} -- a number `
        + 'the pip row and the anim loop supply on any build, the fix reverted included');

    section('absorption: the ACTIVE look follows the occupancy '
        + '(yr-unload-animation-missing AC-4, AC-5)');
    expect(beforeDeploy.activeNames.join(' ') === 'YAPOWR_A YAPOWR_B',
        'the reactor carries both looks: ActiveAnim=YAPOWR_A (empty) and ActiveAnimTwo=YAPOWR_B (garrisoned)',
        { names: beforeDeploy.activeNames });
    expect(beforeDeploy.activeVisible.join(',') === MASK_GARRISONED,
        'a reactor holding five men draws YAPOWR_B alone: the empty look is hidden, not stacked under it',
        { mask: beforeDeploy.activeVisible, drawn: beforeDeploy.activeDrawn, men: beforeDeploy.men });
    expect(afterMen.length < activeRows.length && watchedActive.dropped === 0,
        'the watcher recorded every render of the deploy, from before the men landed',
        { frames: activeRows.length, framesBefore: activeRows.length - afterMen.length, dropped: watchedActive.dropped });
    expect(afterMen.length > 0,
        'and kept recording after the men were on the map',
        { framesAfter: afterMen.length, menTick, lastTick: activeRows.at(-1)?.tick });
    expect(wrongAfter.length === 0,
        'every frame rendered after the five men are on the map draws YAPOWR_A alone (AC-4): '
        + 'the engine before this fix drew [true, true] for ever',
        { framesAfter: afterMen.length, wrong: wrongAfter.length,
            masksSeenAfter: [...new Set(afterMen.map((row) => row.mask))],
            firstWrong: wrongAfter[0] ?? null });
    // Non-vacuity: a run in which the mask never moved must fail here, whatever
    // the frames after the landing happen to say. Stated as the whole series --
    // garrisoned for the frames before the release, empty for every frame
    // after, and exactly one step between them -- because that is the shape a
    // stuck mask (of either value) and a flickering one both break.
    expect(transitions.length === 2
        && transitions[0].mask === MASK_GARRISONED && transitions[1].mask === MASK_EMPTY,
        `the mask really moved, exactly once, ${MASK_GARRISONED} -> ${MASK_EMPTY}: `
        + 'it was not in its final state all along, and it does not flicker',
        { perMask: watchedActive.masks, transitions: transitions.map((row) => `${row.tick}:${row.mask}`),
            releasedAtTick: transitions[1]?.tick ?? null, menOnMapAtTick: menTick });
    expect(pixelAfter.pxLit > pixelAfter.pxTotal / 2,
        'the readback really saw the drawn scene rather than a black canvas',
        { pxLit: pixelAfter.pxLit, pxTotal: pixelAfter.pxTotal });
    // AC-5 in the identity form. A delta against a baseline taken seconds ago
    // cannot carry this claim: the pip row inside the same crop empties with the
    // release on every build. What can is the live frame against the same frame
    // re-rendered with the family forced to each look, all three renders in one
    // synchronous task -- the live frame must BE the empty look and must not be
    // the garrisoned one. A build that draws both matches neither.
    expect(pixelIdentity.pxVsEmpty === 0,
        'the reactor as it is drawn after the release is pixel-identical to the same frame '
        + 'rendered with YAPOWR_A alone forced: what reaches the screen IS the empty look (AC-5)',
        { pxAwayFromEmpty: pixelIdentity.pxVsEmpty, maxDelta: pixelIdentity.pxVsEmptyMax,
            forced: pixelIdentity.empty, pxBox: pixelAfter.pxBox, hidden: pixelAfter.hidden });
    expect(pixelIdentity.pxVsGarrisoned > 0,
        `and it is ${pixelIdentity.pxVsGarrisoned} px away from the same frame rendered with `
        + 'YAPOWR_B alone forced -- so the crop can tell the two looks apart, and the identity '
        + 'above is a measurement rather than a blind box (AC-5)',
        { pxAwayFromGarrisoned: pixelIdentity.pxVsGarrisoned,
            maxDelta: pixelIdentity.pxVsGarrisonedMax, forced: pixelIdentity.garrisoned });

    // --------------------------------------------- the same men garrison the block
    await caption(page, 'Phase 5: the same men garrison a 4x4 block\nan empty garrisonable carries no weapon');
    const emptyBlock = await page.evaluate(garrisonProbe, ['block']);
    log(`  the empty block: ${JSON.stringify(emptyBlock)}`);

    const firstIn = await walkIn(page, giIds[0], 'block', occupantCount, ENTRY_POLLS, log, 'the first GI');
    await page.waitForTimeout(400);
    const onePlusRows = await sample(page, garrisonProbe, { every: 200, times: 4, arg: ['block'] });
    table('  the block with one GI inside', onePlusRows, GARRISON_COLUMNS);
    const onePlus = onePlusRows.at(-1);

    section('CanOccupyFire (SPEC-GAR-1, -3, -4)');
    expect(!emptyBlock.canOccupyFire && !emptyBlock.armed,
        'an empty CanBeOccupied building is not occupy-firing and carries no weapon',
        { canOccupyFire: emptyBlock.canOccupyFire, armed: emptyBlock.armed, installed: emptyBlock.installed });
    expect(firstIn.entered, 'a GI walks in', firstIn);
    expect(onePlus.canOccupyFire && onePlus.armed,
        'one occupant switches the building on and arms it with his OccupyWeapon',
        { canOccupyFire: onePlus.canOccupyFire, installed: onePlus.installed, occupants: onePlus.occupants });
    expect(onePlus.installed === 'UCPara',
        'and the weapon is [E1] OccupyWeapon=UCPara, not the block\'s own (it has none)',
        { installed: onePlus.installed });

    // ------------------------------------------------------- the range replacement
    await caption(page, 'Phase 6: the range is the foundation\'s, not the weapon\'s\n4x4 -> 7, 2x2 -> 6');
    const bunkerFirst = await walkIn(page, giIds[1], 'bunker', occupantCount, ENTRY_POLLS, log, 'a GI');
    await page.waitForTimeout(400);
    const bunkerOne = await page.evaluate(garrisonProbe, ['bunker']);
    log(`  the bunker with one GI: ${JSON.stringify(bunkerOne)}`);

    section('the range replacement (SPEC-GAR-9)');
    expect(bunkerFirst.entered, 'a GI digs into the Battle Bunker', bunkerFirst);
    expect(onePlus.weaponOwnRange === UC_WEAPON_RANGE && bunkerOne.weaponOwnRange === UC_WEAPON_RANGE,
        'both men carry the same [UCPara] Range=6',
        { block: onePlus.weaponOwnRange, bunker: bunkerOne.weaponOwnRange });
    expect(onePlus.weaponRange === wantedBlockRange,
        `the 4x4 block fires at min(4,4)/2 + 5 = ${wantedBlockRange}, one further than the weapon's own 6`,
        { foundation: onePlus.foundation, range: onePlus.weaponRange, weaponOwn: onePlus.weaponOwnRange });
    expect(bunkerOne.weaponRange === wantedBunkerRange,
        `the 2x2 bunker fires at min(2,2)/2 + 5 = ${wantedBunkerRange}, the same man in a smaller footprint`,
        { foundation: bunkerOne.foundation, range: bunkerOne.weaponRange });

    // The behaviour the two numbers buy: one target, two shooters, and only the
    // bigger footprint reaches it.
    await castSelect(page, 'bunker');
    const bunkerReach = await measureFireRate(page, 'bunker', 4, log,
        { at: 'farTarget', order: () => castAttack(page, 'bunker', 'farTarget') });
    await castSelect(page, 'block');
    const blockReach = await measureFireRate(page, 'block', 4, log,
        { at: 'farTarget', order: () => castAttack(page, 'block', 'farTarget') });
    const targetAfter = await page.evaluate(targetProbe, ['farTarget']);
    log(`  the far target: ${JSON.stringify(targetAfter)}`);

    // Counted per victim, not per bullet, and this is not a nicety: an earlier
    // version asserted on the bare index delta and went red on a run where the
    // bunker had fired 3 shots -- at an enemy unit that had strayed inside its
    // own six, not at the far target. Reproduced deliberately by planting a
    // hostile 2.92 tiles away: the bare count read 9 (5 at the plant, 3 at an
    // AI Attack Dog that arrived on its own, 1 unattributed) while the far
    // target took nothing. The bunker and the far target are both buildings, so
    // that distance never changes; a range test that admitted the shot would
    // admit it every run. What must be zero is shots AT the far target, and the
    // hit points it keeps are the corroboration.
    expect(bunkerReach.atNamed === 0,
        `and the numbers bite: the 2x2 bunker, ordered to fire at a target ${bunkerToFar} tiles `
        + 'away, never gets a shot off at it',
        { atTheFarTarget: bunkerReach.atNamed, anyShots: bunkerReach.shots,
            aimedAt: bunkerReach.victims, distance: bunkerToFar, range: bunkerOne.weaponRange });
    expect(bunkerReach.targetHp.after === bunkerReach.targetHp.before,
        'and the far target loses not one hit point while only the bunker is shooting',
        { hp: bunkerReach.targetHp, ticks: bunkerReach.ticks });
    expect(blockReach.atNamed > 0,
        `while the 4x4 block reaches the same target at ${blockToFar} tiles -- the same GI, `
        + `the same [UCPara] Range=${UC_WEAPON_RANGE}, a bigger footprint`,
        { atTheFarTarget: blockReach.atNamed, anyShots: blockReach.shots,
            aimedAt: blockReach.victims, distance: blockToFar, range: onePlus.weaponRange });
    expect(blockReach.targetHp.after < blockReach.targetHp.before,
        'and the far target really loses hit points to it',
        { hp: blockReach.targetHp });

    // ------------------------------------------- the rate of fire by head count
    await caption(page, 'Phase 7: a full garrison fires far more often\none shared cooldown, divided by heads');
    await keepAlive(page, 'farTarget');
    await castAttack(page, 'block', 'farTarget');
    const oneMan = await measureFireRate(page, 'block', 5, log);

    for (const index of [2, 3, 4, 5]) {
        await castSelect(page, 'gis');
        await walkIn(page, giIds[index], 'block', occupantCount, ENTRY_POLLS, log, `GI ${index + 1}`);
    }
    await castSelect(page, 'block');
    await castAttack(page, 'block', 'farTarget');
    const fullHouse = await measureFireRate(page, 'block', 5, log);
    await stopKeepAlive(page);

    const rofRows = [
        { men: oneMan.occupants, shots: oneMan.shots, ticks: oneMan.ticks, perShot: oneMan.perShot, rof: oneMan.rof },
        { men: fullHouse.occupants, shots: fullHouse.shots, ticks: fullHouse.ticks, perShot: fullHouse.perShot, rof: fullHouse.rof },
    ];
    table('  shots off one shared cooldown', rofRows, ['men', 'shots', 'ticks', 'perShot', 'rof']);

    section('the rate of fire by occupant count (SPEC-GAR-6)');
    const wantedOne = occupyRof(UC_PARA_ROF, oneMan.occupants);
    const wantedMany = occupyRof(UC_PARA_ROF, fullHouse.occupants);
    const meanOne = meanOccupyRof(UC_PARA_ROF, oneMan.occupants);
    const meanMany = meanOccupyRof(UC_PARA_ROF, fullHouse.occupants);
    expect(oneMan.rof === wantedOne,
        `with ${oneMan.occupants} occupant the cooldown is trunc(trunc(15/${oneMan.occupants})/1.2f) = ${wantedOne} ticks`,
        { measured: oneMan.rof, wanted: wantedOne, weaponOwnRof: UC_PARA_ROF });
    expect(fullHouse.rof === wantedMany,
        `with ${fullHouse.occupants} occupants it is trunc(trunc(15/${fullHouse.occupants})/1.2f) = ${wantedMany} ticks`,
        { measured: fullHouse.rof, wanted: wantedMany });
    expect(oneMan.shots > 0 && fullHouse.shots > 0,
        'both windows really fired', { one: oneMan.shots, many: fullHouse.shots });
    // The observable half: shots per tick, not the number the getter returns.
    // The observable half: how many shots really left the building over a
    // window of the sim's own ticks, against the count that cooldown allows.
    // Counted in shots rather than in the ticks-per-shot average, because the
    // window's two edges cost up to one shot either way and one shot out of
    // twenty-five is 4% of the average.
    const wantedShots = (ticks, cooldown) => ticks / cooldown;
    expect(Math.abs(oneMan.shots - wantedShots(oneMan.ticks, meanOne)) <= 1.5,
        `and one man really got off ${oneMan.shots} shots in ${oneMan.ticks} ticks, `
        + `the ${Math.round(wantedShots(oneMan.ticks, meanOne))} a mean ${meanOne.toFixed(1)}-tick cooldown allows`,
        { shots: oneMan.shots, wanted: wantedShots(oneMan.ticks, meanOne),
            ticksPerShot: oneMan.perShot, cooldown: meanOne });
    expect(Math.abs(fullHouse.shots - wantedShots(fullHouse.ticks, meanMany)) <= 1.5,
        `and ${fullHouse.occupants} men got off ${fullHouse.shots} in ${fullHouse.ticks} ticks, `
        + `the ${Math.round(wantedShots(fullHouse.ticks, meanMany))} a mean ${meanMany.toFixed(1)}-tick cooldown allows`,
        { shots: fullHouse.shots, wanted: wantedShots(fullHouse.ticks, meanMany),
            ticksPerShot: fullHouse.perShot, cooldown: meanMany });
    const speedUp = Number((oneMan.perShot / fullHouse.perShot).toFixed(2));
    const wantedSpeedUp = Number((meanOne / meanMany).toFixed(2));
    expect(Math.abs(speedUp - wantedSpeedUp) <= 0.6,
        `so a full garrison fires ${speedUp}x as often as a single man, where the engine `
        + 'before yr-garrison-combat-modifiers fired 1.0x -- nothing divided by the head count',
        { speedUp, wanted: wantedSpeedUp });

    // ---------------------------------- the weapon is the FIRING occupant's
    await caption(page, 'Phase 8: whose gun fires\nthe man whose turn it is, with HIS elite-ness');
    await castSelect(page, 'bunker');
    const initiateId = (await castIds(page, 'initiate'))[0];
    await castSelect(page, 'initiate');
    const initiateIn = await walkIn(page, initiateId, 'bunker', occupantCount, ENTRY_POLLS, log, 'the Initiate');
    await castSelect(page, 'bunker');
    await keepAlive(page, 'nearTarget');
    await castAttack(page, 'bunker', 'nearTarget');
    const mixed = await sample(page, garrisonProbe, { every: 150, times: 24, arg: ['bunker'] });
    table('  the mixed garrison, shot by shot', mixed.filter((_, index) => index % 2 === 0), GARRISON_COLUMNS);

    section('the weapon of the firing occupant (SPEC-GAR-10)');
    expect(initiateIn.entered, 'the Initiate joins the GI in the bunker', initiateIn);
    expect(mixed.at(-1).shots > mixed[0].shots,
        `the same bunker that got no shot off at ${bunkerToFar} tiles fires at ${bunkerToNear}: `
        + 'its silence in phase 6 was the range, not an inability to shoot',
        { from: mixed[0].shots, to: mixed.at(-1).shots, atTheFarTarget: bunkerReach.atNamed });
    const greenWeapons = ['UCPara', 'UCPsychicJab'];
    const greenWrong = mixed.filter((row) => row.resolved !== greenWeapons[row.turn]);
    expect(greenWrong.length === 0,
        'every sample resolves to the weapon of the man whose turn it is: '
        + 'even index -> the GI\'s UCPara, odd -> the Initiate\'s UCPsychicJab',
        { wrong: greenWrong.map((row) => `${row.shots}:${row.turn}:${row.resolved}`), samples: mixed.length });
    expect(new Set(mixed.map((row) => row.turn)).size === 2,
        'and both men really got their turn inside the window',
        { turns: mixed.map((row) => row.turn) });

    // ------------------------------------------- a promoted occupant upgrades it
    await caption(page, 'Phase 9: a promoted occupant\nhis turns fire UCElitePara, his neighbour\'s do not');
    // Promotion through the engine's own path: VeteranTrait.promote is what
    // handlePromotion runs off a kill, so the elite flag arrives the way it
    // does in play - on the MAN, never on the building.
    const promoted = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const bunker = window.__e2eCast.bunker;
        const gi = bunker.garrisonTrait.units.find((unit) => unit.name === 'E1');
        const initiate = bunker.garrisonTrait.units.find((unit) => unit.name === 'INIT');
        gi.veteranTrait.promote(2, debug.game);
        return {
            gi: { id: gi.id, level: gi.veteranLevel },
            initiate: { id: initiate.id, level: initiate.veteranLevel },
            buildingLevel: bunker.veteranLevel,
        };
    });
    log(`  after the promotion: ${JSON.stringify(promoted)}`);
    await castAttack(page, 'bunker', 'nearTarget');
    const elite = await sample(page, garrisonProbe, { every: 150, times: 24, arg: ['bunker'] });
    table('  the same garrison with an elite GI', elite.filter((_, index) => index % 2 === 0), GARRISON_COLUMNS);
    await stopKeepAlive(page);

    section('the elite occupant (SPEC-GAR-11)');
    expect(promoted.gi.level === 2 && promoted.initiate.level === 0,
        'exactly one occupant is Elite; his neighbour stays green',
        promoted);
    expect(elite.at(-1).shots > elite[0].shots,
        'the garrison kept firing after the promotion',
        { from: elite[0].shots, to: elite.at(-1).shots });
    const eliteWeapons = ['UCElitePara', 'UCPsychicJab'];
    const eliteWrong = elite.filter((row) => row.resolved !== eliteWeapons[row.turn]);
    expect(eliteWrong.length === 0,
        'the elite GI\'s turns fire [E1] EliteOccupyWeapon=UCElitePara and the green '
        + 'Initiate\'s still fire UCPsychicJab',
        { wrong: eliteWrong.map((row) => `${row.shots}:${row.turn}:${row.resolved}`), samples: elite.length });
    expect(elite.every((row) => row.resolved !== 'UCPara'),
        'the green UCPara is never resolved again: the upgrade is the MAN\'s, not the building\'s',
        { resolved: [...new Set(elite.map((row) => row.resolved))], buildingLevel: promoted.buildingLevel });
    expect(new Set(elite.map((row) => row.turn)).size === 2,
        'and both men kept taking their turns', { turns: [...new Set(elite.map((row) => row.turn))] });

    // The one-tick swap window (SPEC-GAR-13's Known gap) is what makes the
    // INSTALLED weapon lag the RESOLVED one; asserted as a bound, so widening
    // it would go red rather than pass unnoticed.
    const lagging = [...mixed, ...elite].filter((row) => row.installed !== row.resolved);
    log(`  installed lagged resolved on ${lagging.length} of ${mixed.length + elite.length} samples `
        + '(the one-tick swap window, kflow/specs/garrison.md Known gaps)');
    expect(lagging.length <= 4,
        'the installed weapon follows the resolution rather than lagging it: at most the '
        + 'odd sample catches the one-tick swap window',
        { lagging: lagging.length, samples: mixed.length + elite.length });

    // ------------------------------------- the deferred claim of phase 3
    // Last on purpose, the way tank-bunker defers its sandwich claim: `expect`
    // aborts the run, and every phase above has numbers worth reporting. The
    // figures are phase 3's, measured there and not re-read.
    //
    // This is the clause that was red before `HealthTrait.applyHitPoints` was
    // taught the world-trait symbol; it is the regression guard for that fix.
    await caption(page, 'Last: damage moves the power meter\nthe number phase 3 measured');
    section('damage moves the meter (SPEC-BIOR-11, yr-bio-reactor-data-driven AC-2)');
    log(`  measured in phase 3: ${halved.before.hp} hit points and ${halved.before.house} power `
        + `-> ${halved.hp} hit points and ${halved.after.house} power`);
    expect(damagedPower.every((row) => row.power === retail),
        `a reactor shot to ${Math.round(ratio * 100)}% health with five men aboard pays `
        + `trunc(healthRatio x (150 + 5 x 100)) = ${retail}`,
        { measured: damagedPower.map((row) => row.power), retail,
            hitPoints: `${damagedPower[0].hp}/${REACTOR_MAX_HP}`,
            beforeTheDamage: halved.before.house, handRecompute: byHand.after });

    await caption(page, 'Done: the tables above hold every number asserted');
}
