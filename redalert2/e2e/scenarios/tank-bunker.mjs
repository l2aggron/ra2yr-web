// The Yuri Tank Bunker (NATBNK) through every state it has, in one scene:
// the buildup sequence, the empty bunker at rest, a tank driving in from the
// west, the dug-in tank firing at an enemy, the undeploy, a second tank driving
// in from the south, and a bunker walled in on its south-west side releasing
// its tank anyway.
//
// Why grouped: the four states are one machine (`bunkerAnimState.ts`) reading
// one flag (`tankBunkerTrait.isOccupied()`), and half the interesting claims
// are about a transition rather than a state -- the open pair must NOT restart
// when the occupant fires, the closing pair must run once and stop, the entry
// must be driven and not assigned. Splitting them into atomic scenarios would
// cost four boots to observe one machine.
//
// Discharges the live half of the checks on kflow/tasks/.../yr-tank-bunker-visuals
// (the bunker stays open through an engagement; a walled-in bunker still gets
// its tank out; the dug-in tank faces south) and re-runs the
// buildup claim of yr-buildup-anim-defects live.
//
// Acceptance criteria discharged: AC-1 (the occupant has a live, visible,
// centred renderable while it is stored), AC-2 (the open pair on entry, the
// closing pair once on release), AC-2a (a never-manned bunker hides all four
// SPECIAL slots), AC-3 (the occupant draws between NATBNK_A and NATBNK_B).
// AC-4 is `bun test` + typecheck and is not a live check.
// Spec clauses: SPEC-TBNK-1, -3, -8, -8a, -9, -9a, -10, -11, -13, -13a, -23,
// -39, -40, -41.
//
// Retail reference: BuildingClass::UpdateBunker @0x458E50 (drive in, halves up),
// EmptyBunker @0x4595C0 (manual undeploy: tank back on the building coordinate,
// move to the free cell nearest {x-1, y+1}), UnloadBunker @0x4593A0.
//
// Run it at the speed network games use (6), assets from the main checkout:
//
//   RA2_HTTP=1 RA2_GAMERES_DIR="<main>/gameres-export" bun --bun vite --port 4065
//   E2E_PORT=4065 E2E_GAME_SPEED=6 bun run e2e tank-bunker
//   # add E2E_VIDEO=1 for the captioned recording
import { layoutAnchor } from '../lib/castLayout.mjs';
import {
    AnimationType, ObjectType, OrderType,
    spawnCast, spawnOnTile, castAttack, castSelect, orderUnits, orFail,
    sample, markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';
import { gameSpeedState, toSkirmish } from '../lib/browser.mjs';

// The scenario boots its own skirmish so the local player's start position is
// pinned: the profile is wiped per run and an unpinned start is random, and the
// map-edge pan clamp then decides whether `frameCast.visible` holds
// (measured: start 65,19 fits, start 46,96 did not).
export const boot = 'menu';
export const map = 'bayopigs.map';
const START_POS = 0;

export const description =
    'Tank Bunker: buildup, empty, driven entry from two sides, firing while dug in, undeploy, and a walled-in release';

/** One SPECIAL slot index per art key, in SpecialAnim..SpecialAnimFour order. */
const OPEN_FRONT = 0;   // NATBNK_A, "anim in front of tank"
const OPEN_BACK = 1;    // NATBNK_B, "anim behind"
const CLOSE_FRONT = 2;  // NATBNK_A2
const CLOSE_BACK = 3;   // NATBNK_B2

const POLL_MS = 100;
const SLOW_MS = 200;
/** Give up on a drive-in that never reaches the bunker. */
const ENTRY_POLLS = 120;
/** Give up on a buildup that never finishes. */
const BUILDUP_POLLS = 120;
/** How long the dug-in tank is watched firing. */
const FIRE_POLLS = 30;
/** How long the released tank gets to drive off the bunker coordinate. */
const EXIT_POLLS = 60;

const LEPTONS_PER_TILE = 256;
// Zoomed out rather than panned: the eight wall sections widen the cast, and
// at zoom 2 the camera cannot centre on it from a map-edge start corner (the
// pan clamp), so `frameCast.visible` fails there.
const CAST_MAX_ZOOM = 1.5;

/**
 * Everything one bunker's renderable and occupant say at one instant.
 *
 * `depth` is the view depth of a 3D object: its world translation pushed
 * through the camera's inverse world matrix, negated, so a LARGER number is
 * FURTHER from the camera. That is the axis `MathUtils.translateTowardsCamera`
 * moves anim slots along (`Building.applyAnimDepth`), which makes it the one
 * number that decides whether the dug-in tank is drawn between the bunker's
 * halves or buried under both of them.
 */
const stageProbe = ([bunkerKey]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const bunker = window.__e2eCast[bunkerKey];
    if (!bunker) return { error: `no cast member '${bunkerKey}'` };
    const manager = debug.renderableManager;
    const renderable = manager.getRenderableByGameObject(bunker);
    if (!renderable) return { error: `no renderable for ${bunkerKey}` };
    const camera = debug.worldScene.camera;
    const viewDepth = (object3D) => {
        if (!object3D) return null;
        const m = object3D.matrixWorld.elements;
        const e = camera.matrixWorldInverse.elements;
        return Number((-(e[2] * m[12] + e[6] * m[13] + e[10] * m[14] + e[14])).toFixed(1));
    };
    const slots = (type) => (renderable.animObjects.get(type) ?? []).map((object) => {
        const animation = renderable.animations.get(object);
        return {
            visible: !!object.get3DObject().visible,
            state: animation?.getState?.(),
            frame: animation?.getCurrentFrame?.(),
            depth: viewDepth(object.get3DObject()),
        };
    });
    const special = slots(3);   // AnimationType.SPECIAL
    const buildup = slots(5);   // AnimationType.BUILDUP
    // The retail keys as this engine parsed them, so a depth failure says which
    // number produced it without a second run.
    const specialKeys = (renderable.animArtProps?.getByType?.(3) ?? []).map((data) => ({
        name: data.name,
        ySort: data.ySort ?? 0,
        zAdjust: data.zAdjust ?? 0,
        // occupantSortKey: against a world object the keys are absolute offsets
        // from it, so ZAdjust is summed, not negated (BuildingAnimArtProps.ts).
        occupantKey: (data.ySort ?? 0) + (data.zAdjust ?? 0),
    }));
    const occupant = bunker.tankBunkerTrait?.getUnit();
    const occupantRenderable = occupant ? manager.getRenderableByGameObject(occupant) : undefined;
    const occupantObject = occupantRenderable?.get3DObject?.();
    // A vehicle is not hidden at its root: `get3DObject()` hands back the
    // `BoxIntersectObject3D` the picker uses (Vehicle.ts:297), and the body is
    // switched off deeper, on `mainObj` (Vehicle.ts:407), which hangs off it
    // through tiltObj/dirWrapObj/rockingTiltObj (Vehicle.ts:734-746). "Drawn"
    // therefore means the body's own flag AND every flag between it and the
    // root: one `false` anywhere on that chain and nothing reaches the screen.
    const drawn = (renderable) => {
        const root = renderable?.get3DObject?.();
        if (!root) return null;
        const body = renderable.mainObj ?? root;
        const bodyVisible = !!body.visible;
        let visible = bodyVisible && !!root.visible;
        for (let node = body.parent; node && node !== root.parent; node = node.parent) {
            if (!node.visible) visible = false;
        }
        return { visible, bodyVisible, rootVisible: !!root.visible, body: renderable.mainObj ? 'mainObj' : 'root' };
    };
    const occupantDrawn = drawn(occupantRenderable);
    const leptons = (unit) => unit?.position?.tile
        ? {
            x: unit.position.tile.rx * 256 + unit.position.getTileOffset().x,
            y: unit.position.tile.ry * 256 + unit.position.getTileOffset().y,
        }
        : null;
    return {
        tick: game.currentTick,
        buildStatus: bunker.buildStatus,
        mainVisible: !!renderable.mainObj?.get3DObject().visible,
        mainDepth: viewDepth(renderable.mainObj?.get3DObject()),
        animType: renderable.currentAnimType,
        phase: renderable.bunkerAnimPhase,
        wallsUp: bunker.tankBunkerTrait.areWallsUp(),
        occupied: !!bunker.tankBunkerTrait?.isOccupied(),
        attackState: bunker.attackTrait?.attackState ?? null,
        bunkerHp: bunker.healthTrait.getHitPoints(),
        buildupVisible: buildup.map((slot) => slot.visible),
        buildupState: buildup.map((slot) => slot.state),
        buildupFrames: buildup.map((slot) => slot.frame),
        buildupDepths: buildup.map((slot) => slot.depth),
        specialVisible: special.map((slot) => slot.visible),
        specialStates: special.map((slot) => slot.state),
        specialFrames: special.map((slot) => slot.frame),
        specialDepths: special.map((slot) => slot.depth),
        specialKeys,
        occupantId: occupant?.id ?? null,
        occupantSpawned: !!occupant?.isSpawned,
        occupantInWorld: occupant ? game.getWorld().hasObjectId(occupant.id) : null,
        occupantDepth: viewDepth(occupantObject),
        // AC-1's "drawn": a stored occupant keeps a live renderable that is
        // still in the scene graph and visible all the way down to its body.
        // `isSpawned` is false by then, so nothing else in this probe would
        // notice a renderable hidden or detached instead of re-parented.
        occupantVisible: occupantDrawn ? occupantDrawn.visible : null,
        occupantBodyVisible: occupantDrawn ? occupantDrawn.bodyVisible : null,
        occupantBodyIs: occupantDrawn ? occupantDrawn.body : null,
        occupantParented: occupantObject ? !!occupantObject.parent : null,
        occupantAt: leptons(occupant),
        occupantFacing: occupant ? Math.round(occupant.direction) : null,
        // Retail's NATBNK has no MuzzleFlashN keys, so the building itself must
        // draw no flash when its passenger fires: `Building.update` only builds
        // one when `objectArt.muzzleFlash` is set, and keeps what it made in
        // `muzzleAnims` (Building.ts:559,1080).
        muzzleFlashArt: renderable.objectArt?.muzzleFlash ?? null,
        muzzleAnims: renderable.muzzleAnims?.length ?? 0,
    };
};

/** Where one cast vehicle is, in leptons, plus what it is doing. */
const unitProbe = ([key]) => {
    const unit = window.__e2eCast[key];
    const game = window.__ra2debug.game;
    return {
        tick: game.currentTick,
        spawned: !!unit.isSpawned,
        destroyed: !!unit.isDestroyed,
        hp: unit.isDestroyed ? 0 : unit.healthTrait.getHitPoints(),
        at: unit.position.tile
            ? {
                x: unit.position.tile.rx * 256 + unit.position.getTileOffset().x,
                y: unit.position.tile.ry * 256 + unit.position.getTileOffset().y,
            }
            : null,
        tile: unit.position.tile ? `${unit.position.tile.rx},${unit.position.tile.ry}` : '-',
        facing: Math.round(unit.direction),
        tasks: unit.unitOrderTrait?.getTasks?.().length ?? 0,
    };
};

/** Hit points of the thing the dug-in tank shoots at. */
const targetProbe = ([key]) => {
    const target = window.__e2eCast[key];
    return {
        hp: target.isDestroyed ? 0 : target.healthTrait.getHitPoints(),
        dead: !!target.isDestroyed,
    };
};

/**
 * Watch one bunker on EVERY rendered frame instead of every sampled poll.
 *
 * The claim under test -- "the bunker must not snap shut and re-open per shot"
 * -- is about a state that would last a frame or two: `setAnimation(SPECIAL_SHOOT)`
 * falls through to `IDLE` on every shot and, without the `objectRules.bunker ||`
 * guard, would hide the SPECIAL slots until the next `updateBunkerAnimation`.
 * A 200 ms poll would miss it, and it would also miss `AttackState.FireUp`
 * entirely -- at 60 ticks/s the state machine sits in `PrepareToFire` between
 * shots and passes through FireUp/Firing/JustFired inside a handful of ticks.
 * So the counting happens in the page, on `requestAnimationFrame`.
 */
const watchBunker = (page, key) => page.evaluate((name) => {
    const debug = window.__ra2debug;
    const bunker = window.__e2eCast[name];
    const renderable = debug.renderableManager.getRenderableByGameObject(bunker);
    const seen = {
        frames: 0, attackStates: {}, phases: {}, openFrames: {},
        framesNotOpen: 0, framesShowingClosingPair: 0, animTypes: {},
        framesOccupantHidden: 0, framesOccupantUnparented: 0, framesWithNoOccupant: 0,
        muzzleAnimsPeak: 0,
    };
    // The target is stationary. Measure the gap on every frame and inside
    // fire itself, since a frame can span several simulation ticks.
    const gap = (target) => {
        const from = bunker.position.worldPosition;
        const to = target.getWorldCoords();
        const bearing = 270 - Math.round(Math.atan2(to.z - from.z, to.x - from.x) * 180 / Math.PI);
        const facing = bunker.tankBunkerTrait.getUnit().turretTrait.facing;
        return Math.abs((facing - bearing + 540) % 360 - 180);
    };
    seen.aimFrames = 0;
    seen.closestAim = 180;
    // Passive acquisition can finish the turn before the walls settle.
    seen.framesTurningAway = 0;
    seen.shotGaps = [];
    const gun = bunker.primaryWeapon;
    const fire = gun.fire;
    gun.fire = function (target, ...args) {
        seen.shotGaps.push(gap(target));
        return fire.call(this, target, ...args);
    };
    window.__e2eRestoreGun = () => { gun.fire = fire; };
    window.__e2eWatch = seen;
    const step = () => {
        if (window.__e2eWatch !== seen) return;
        const specials = renderable.animObjects.get(3) ?? [];
        const visible = specials.map((object) => !!object.get3DObject().visible);
        seen.frames++;
        const bump = (bag, value) => { bag[value] = (bag[value] ?? 0) + 1; };
        const target = bunker.attackTrait?.currentTarget;
        if (target?.obj === window.__e2eCast.target && !target.obj.isDestroyed) {
            const error = gap(target);
            seen.aimFrames++;
            if (error > seen.closestAim) seen.framesTurningAway++;
            seen.closestAim = Math.min(seen.closestAim, error);
        }
        bump(seen.attackStates, bunker.attackTrait?.attackState);
        bump(seen.phases, renderable.bunkerAnimPhase);
        bump(seen.animTypes, renderable.currentAnimType);
        bump(seen.openFrames, renderable.animations.get(specials[0])?.getCurrentFrame?.());
        if (!(visible[0] && visible[1])) seen.framesNotOpen++;
        if (visible[2] || visible[3]) seen.framesShowingClosingPair++;
        // AC-1 on every rendered frame, not just at the sampled polls: the
        // occupant is out of the simulation, so only its 3D object says whether
        // anything is on screen between the halves.
        // "Hidden" uses the store probe's rule: the body (`mainObj`) and every
        // node between it and the root must be visible -- a vehicle is hidden
        // on its body, not at its root (Vehicle.ts:407).
        const occupant = bunker.tankBunkerTrait?.getUnit();
        const occupantRenderable = occupant
            ? debug.renderableManager.getRenderableByGameObject(occupant)
            : undefined;
        const occupantObject = occupantRenderable?.get3DObject?.();
        if (!occupantObject) seen.framesWithNoOccupant++;
        else {
            const body = occupantRenderable.mainObj ?? occupantObject;
            let drawn = !!body.visible && !!occupantObject.visible;
            for (let node = body.parent; node && node !== occupantObject.parent; node = node.parent) {
                if (!node.visible) drawn = false;
            }
            if (!drawn) seen.framesOccupantHidden++;
            if (!occupantObject.parent) seen.framesOccupantUnparented++;
        }
        seen.muzzleAnimsPeak = Math.max(seen.muzzleAnimsPeak, renderable.muzzleAnims?.length ?? 0);
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
}, key);

const stopWatching = (page) => page.evaluate(() => {
    const seen = window.__e2eWatch;
    window.__e2eRestoreGun();
    delete window.__e2eRestoreGun;
    window.__e2eWatch = undefined;
    return seen;
});

/** Poll until the opening pair stops advancing, i.e. it has reached its hold frame. */
async function waitForHoldFrame(page, key, log) {
    let last = null;
    for (let poll = 0; poll < 40; poll++) {
        await page.waitForTimeout(POLL_MS);
        const frame = (await page.evaluate(stageProbe, [key])).specialFrames[OPEN_FRONT];
        if (frame === last) {
            log(`  the opening pair reached its hold frame ${frame}`);
            return frame;
        }
        last = frame;
    }
    return last;
}

/** Put a spawned object into the page-side cast so frameCast and castAttack see it. */
const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    window.__e2eCast[name] = object;
    return { key: name, id: object.id, name: object.name, tile: `${object.tile.rx},${object.tile.ry}` };
}, [key, id]);

/** The anchor `spawnCast` measured its offsets from, so buildings can share it. */
const castAnchor = (page) => page.evaluate(() => {
    const anchor = window.__ra2debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    return { rx: anchor.tile.rx, ry: anchor.tile.ry };
});

/** The bunker's own coordinate (retail's BuildingClass coord) in leptons. */
const parkingSpot = (page, key) => page.evaluate((name) => {
    const bunker = window.__e2eCast[name];
    const spot = bunker.tankBunkerTrait.getParkingSpot(window.__ra2debug.game);
    return {
        tile: `${spot.tile.rx},${spot.tile.ry}`,
        x: spot.tile.rx * 256 + spot.offset.x,
        y: spot.tile.ry * 256 + spot.offset.y,
        exitWanted: `${bunker.tile.rx - 1},${bunker.tile.ry + 1}`,
    };
}, key);

const SPECIAL_COLUMNS = ['t', 'tick', 'phase', 'occupied', 'attackState',
    'specialVisible', 'specialStates', 'specialFrames',
    'occupantSpawned', 'occupantVisible', 'occupantFacing'];
const BUILDUP_COLUMNS = ['t', 'tick', 'buildStatus', 'animType', 'mainVisible',
    'buildupVisible', 'buildupState', 'buildupFrames', 'specialVisible'];
const UNIT_COLUMNS = ['t', 'tick', 'spawned', 'tile', 'at', 'facing', 'tasks', 'hp'];

const distance = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null);

/**
 * The largest move per game tick between two polls. Read per tick, not per
 * poll: the polls are wall-clock, and on a loaded machine (or while recording)
 * two polls can be dozens of ticks apart, which says nothing about how the tank
 * moved within one tick.
 */
const biggestStepPerTick = (rows) => {
    let biggest = 0;
    for (let index = 1; index < rows.length; index++) {
        const step = distance(rows[index - 1].at, rows[index].at);
        const ticks = rows[index].tick - rows[index - 1].tick;
        if (step !== null && ticks > 0 && step / ticks > biggest) biggest = step / ticks;
    }
    return Number(biggest.toFixed(1));
};

/** How many of the polls moved the unit at all. */
const movingPolls = (rows) => {
    let moved = 0;
    for (let index = 1; index < rows.length; index++) {
        const step = distance(rows[index - 1].at, rows[index].at);
        if (step !== null && step > 0.5) moved++;
    }
    return moved;
};

/**
 * Order `unitKey` into `bunkerKey` and sample both until it is stored.
 * Returns the unit's position series and the bunker series over the drive-in.
 */
async function driveIn(page, unitKey, bunkerKey, log) {
    const ids = await page.evaluate(([unit, bunker]) => {
        const cast = window.__e2eCast;
        // A 100 ms browser poll can skip several simulation ticks.
        const trait = cast[bunker].tankBunkerTrait;
        const game = window.__ra2debug.game;
        const timing = {};
        for (const method of ['raiseWalls', 'store']) {
            const original = trait[method];
            trait[method] = function (...args) {
                timing[method] = game.currentTick;
                delete trait[method];
                return original.apply(this, args);
            };
        }
        window.__e2eEntryTiming = timing;
        return [cast[unit].id, cast[bunker].id];
    }, [unitKey, bunkerKey]);
    await orderUnits(page, [ids[0]], OrderType.Occupy, ids[1]);
    const units = [];
    const bunkers = [];
    for (let poll = 0; poll < ENTRY_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const seconds = Number((((poll + 1) * POLL_MS) / 1000).toFixed(2));
        const unitRow = { t: seconds, ...(await page.evaluate(unitProbe, [unitKey])) };
        const bunkerRow = { t: seconds, ...(await page.evaluate(stageProbe, [bunkerKey])) };
        units.push(unitRow);
        bunkers.push(bunkerRow);
        if (bunkerRow.occupied) {
            log(`  ${unitKey} stored in ${bunkerKey} after ${seconds}s (${poll + 1} polls)`);
            const timing = await page.evaluate(() => window.__e2eEntryTiming);
            return { units, bunkers, stored: true, timing };
        }
    }
    log(`  ${unitKey} never reached ${bunkerKey} in ${ENTRY_POLLS} polls`);
    return { units, bunkers, stored: false };
}

// Record both actors per tick. Building.updateBunkerAnimation changes phase and
// SPECIAL visibility together during rendering, so only compare drawn ticks.
async function undeploy(page, bunkerKey, unitKey, polls) {
    return page.evaluate(async ([building, driver, order, ticks, stage, unit]) => {
        const { game, worldScene, actionsApi } = window.__ra2debug;
        const readBunker = new Function(`return (${stage})`)();
        const readUnit = new Function(`return (${unit})`)();
        const { scene } = worldScene;
        const update = game.update;
        const afterRender = scene.onAfterRender;
        const start = game.currentTick;
        const bunkers = [], units = [];
        let timer;
        try {
            await new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(new Error(`Undeploy stalled at tick ${game.currentTick}`)), 60000);
                game.update = function (...args) {
                    const result = update.apply(this, args);
                    const elapsed = game.currentTick - start;
                    if (elapsed > 0 && elapsed <= ticks && units.at(-1)?.tick !== game.currentTick) {
                        try {
                            const t = elapsed / 60;
                            bunkers.push({ t, ...readBunker([building]) });
                            units.push({ t, ...readUnit([driver]) });
                            if (elapsed === ticks) resolve();
                        } catch (error) {
                            reject(error);
                        }
                    }
                    return result;
                };
                scene.onAfterRender = function (...args) {
                    afterRender.apply(this, args);
                    const row = bunkers.at(-1);
                    if (row?.tick !== game.currentTick) return;
                    try {
                        Object.assign(row, readBunker([building]), { rendered: true });
                    } catch (error) {
                        reject(error);
                    }
                };
                actionsApi.orderUnits([window.__e2eCast[building].id], order);
            });
        } finally {
            clearTimeout(timer);
            game.update = update;
            scene.onAfterRender = afterRender;
        }
        return { bunkers, units };
    }, [bunkerKey, unitKey, OrderType.DeploySelected, polls * POLL_MS * 60 / 1000,
        stageProbe.toString(), unitProbe.toString()]);
}

export async function run({ page, config, expect, table, section, log }) {
    await page.evaluate((pos) => localStorage.setItem('_r_lastStartPos', String(pos)), START_POS);
    await toSkirmish(page, { map: config.map ?? map });
    const seat = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const at = debug.game.map.startingLocations[debug.localPlayer.startLocation];
        return { startLocation: debug.localPlayer.startLocation, at: at ? `${at.x},${at.y}` : null };
    });
    log(`  start location ${seat.startLocation} at ${seat.at} (pinned)`);
    expect(seat.startLocation === START_POS, 'the local player took the pinned start location', seat);

    // ------------------------------------------------------------- the stage
    // The harness set the lobby to E2E_GAME_SPEED before the game started; the
    // multiplier read back here is what proves the setting took. Everything
    // below -- the drive-in polls, the hold frame, the closing count-down -- is
    // measured at that speed.
    const speed = await gameSpeedState(page);
    section('the speed the harness set');
    log(`  game speed 6 (tick multiplier ${speed.speed}, ${speed.ticksPerSecond} ticks/s)`);
    expect(speed.speed === 4 && config.gameSpeed === 6,
        'the game runs at speed 6 (60 ticks/s -> multiplier 4)', speed);

    // Two bunkers and four vehicles on one screen. The vehicles bracket both
    // bunker footprints, which is what lets the camera be framed once, before
    // the bunkers exist, and never moved again.
    const wallCells = [[-5, 7], [-5, 8], [-4, 8], [-3, 8], [-6, 7], [-6, 8], [-5, 6], [-6, 6]];
    // Translate the whole layout together so the walled exit and firing ranges stay fixed.
    let anchor;
    const place = async cast => {
        anchor = await layoutAnchor(page, {
            name: 'tank-bunker', start: await castAnchor(page), radius: 20, cast,
            buildings: [['NATBNK', 0, -1], ['NATBNK', -4, 6], ['NAPOWR', 2, 2],
                ...wallCells.map(([x, y]) => ['NAWALL', x, y])],
        });
        return anchor;
    };
    const cast = await spawnCast(page, {
        // Drives into the west bunker first, from the west.
        driverWest: ['HTNK', ObjectType.Vehicle, -4, 0],
        // Drives into the same bunker afterwards, from the south.
        driverSouth: ['HTNK', ObjectType.Vehicle, 1, 4],
        // Drives into the walled bunker.
        driverWalled: ['HTNK', ObjectType.Vehicle, 1, 7],
    }, { anchor: place });
    log(`  cast ${JSON.stringify(cast)}`);

    log(`  cast anchor tile ${anchor.rx},${anchor.ry}`);
    const at = (dx, dy) => ({ rx: anchor.rx + dx, ry: anchor.ry + dy });

    // The dug-in tank's target: an unarmed enemy building, so the engagement
    // lasts as long as the scenario wants it to and nothing shoots the bunker
    // down mid-measurement.
    //
    // South-EAST of the bunker rather than due east, because the screen x of a
    // tile is (rx - ry): a target five tiles east widens the cast's screen
    // extent by five tiles, and the camera cannot then centre on the cast --
    // the start location sits at a pan limit (the game's own centring on the
    // MCV is already clamped by about 100 px), so the slack around the box is
    // all there is. Measured: due east gave extent 690 px, margin 175 and a
    // clamp of 178..208, i.e. `frameCast.visible` false in both start corners.
    const enemy = orFail(await spawnOnTile(page, 'NAPOWR', ObjectType.Building, at(2, 2), { house: 'enemy' }),
        'spawn the enemy power plant');
    log(`  enemy target ${enemy.name}#${enemy.id} of ${enemy.house} at ${enemy.tile.rx},${enemy.tile.ry}`);
    await addToCast(page, 'target', enemy.id);

    // The south-west side of the walled bunker's exit, boxed in with wall
    // sections: retail EmptyBunker asks for the free cell nearest
    // {cell.x-1, cell.y+1}, so these are exactly the cells it wants first.
    const walls = [];
    for (const [dx, dy] of wallCells) {
        const wall = await spawnOnTile(page, 'NAWALL', ObjectType.Building, at(dx, dy));
        if (wall.error) {
            log(`  wall at ${dx},${dy} refused: ${wall.error}`);
            continue;
        }
        walls.push({ id: wall.id, tile: `${anchor.rx + dx},${anchor.ry + dy}` });
    }
    log(`  ${walls.length}/${wallCells.length} wall sections placed: ${walls.map((w) => w.tile).join(' ')}`);
    expect(walls.length >= 6, 'the walled bunker really is boxed in on its south-west side', { walls });
    // Every wall section joins the cast: the walled-release assertions stand on
    // them, so `revealCast` and `frameCast` must cover each one, not a sample.
    for (const [index, wall] of walls.entries()) await addToCast(page, `wall${index}`, wall.id);

    // Framed BEFORE the bunkers exist, with the ground both 2x2 footprints will
    // stand on handed in as extra tiles, so the box is the one the whole run
    // uses; the second framing below proves the bunkers changed nothing, so the
    // camera is set once and never moves. Order is the one the Verify gate asks
    // for -- spawn, reveal, frame, mark -- so the recording opens on a lit,
    // framed scene and nothing asserted on happens in the black.
    const bunkerFootprints = [
        at(0, -1), at(1, -1), at(0, 0), at(1, 0),
        at(-4, 6), at(-3, 6), at(-4, 7), at(-3, 7),
    ];
    const revealed = await revealCast(page, null, { extraTiles: bunkerFootprints });
    log(`  revealed ${JSON.stringify(revealed)}`);
    const framed = await frameCast(page, null, { extraTiles: bunkerFootprints, maxZoom: CAST_MAX_ZOOM });
    log(`  framed ${JSON.stringify(framed)}`);
    section('framing');
    expect(revealed.clear, 'every actor is out of the shroud', revealed);
    expect(framed.visible, 'every actor is on screen', framed);
    await markAction(page, {
        caption: 'tank-bunker · the stage: two NATBNKs, three tanks, a walled exit · AC-1 AC-2 AC-2a AC-3',
    });

    // ------------------------------------------------------------- buildup
    await caption(page,
        'tank-bunker · buildup: the construction sequence draws at the body depth · SPEC-TBNK-8a');
    const bunkerWest = orFail(await spawnOnTile(page, 'NATBNK', ObjectType.Building, at(0, -1)),
        'spawn the west bunker');
    const bunkerWalled = orFail(await spawnOnTile(page, 'NATBNK', ObjectType.Building, at(-4, 6)),
        'spawn the walled bunker');
    await addToCast(page, 'bunker', bunkerWest.id);
    await addToCast(page, 'walledBunker', bunkerWalled.id);
    log(`  bunker#${bunkerWest.id} at ${bunkerWest.tile.rx},${bunkerWest.tile.ry}; `
        + `walledBunker#${bunkerWalled.id} at ${bunkerWalled.tile.rx},${bunkerWalled.tile.ry}`);

    const buildup = await sample(page, stageProbe, {
        every: POLL_MS, times: BUILDUP_POLLS, arg: ['bunker'],
        // Stop on the ANIMATION being over, not on buildStatus: the sim goes
        // Ready one Building.update before the renderer swaps BUILDUP for IDLE,
        // so a run that stopped on buildStatus caught zero finished polls.
        until: (row, rows) => rows.filter((r) => r.animType !== AnimationType.BUILDUP).length >= 2,
    });
    const broken = buildup.find((row) => row.error);
    if (broken) throw new Error(broken.error);
    table('  the west bunker being built', buildup, BUILDUP_COLUMNS);

    section('buildup (SPEC-TBNK-8a, yr-buildup-anim-defects AC-2)');
    const building = buildup.filter((row) => row.animType === AnimationType.BUILDUP);
    const finished = buildup.filter((row) => row.animType !== AnimationType.BUILDUP);
    expect(building.length >= 3, 'the buildup sequence really played', { polls: building.length });
    expect(finished.length >= 2, 'and finished inside the sampling window', { polls: finished.length });
    expect(building.every((row) => row.buildupVisible[0] === true),
        'the buildup slot is visible while it plays',
        { visible: building.map((row) => row.buildupVisible) });
    expect(building.every((row) => row.mainVisible === false),
        'and the finished sprite is hidden behind it, not drawn through it',
        { mainVisible: building.map((row) => row.mainVisible) });
    expect(new Set(building.map((row) => row.buildupFrames[0])).size > 1,
        'the buildup frames advance',
        { frames: building.map((row) => row.buildupFrames[0]) });
    // The regression yr-buildup-anim-defects fixed: `animDepthOffset` handed
    // the occupant plane to every slot, buildup included, which for a 2x2
    // NATBNK is 443 world units the body does not get.
    const depthGap = Math.max(...building.map((row) => Math.abs(row.buildupDepths[0] - row.mainDepth)));
    expect(depthGap < 5,
        'the buildup draws at the body\'s own depth, not on the occupant plane',
        { biggestGap: Number(depthGap.toFixed(1)), buildup: building[0].buildupDepths[0], body: building[0].mainDepth });
    expect(finished.every((row) => row.buildupVisible[0] === false && row.mainVisible === true),
        'once built, the buildup is hidden and the finished sprite is shown',
        { buildupVisible: finished.map((row) => row.buildupVisible), mainVisible: finished.map((row) => row.mainVisible) });

    // The bunkers joined the cast after the first framing, so the shroud and the
    // frame are asked again -- AFTER the buildup sample, because `revealCast`
    // waits a tick for `MapShroud.update` and the buildup anim is over in about
    // half a second at speed 6: asking first cost the sample its first polls.
    // The ground both footprints stand on was revealed and framed as extra tiles
    // already, so nothing is in the black meanwhile.
    const revealedAgain = await revealCast(page);
    log(`  revealed with the bunkers ${JSON.stringify(revealedAgain)}`);
    const reframed = await frameCast(page, null, { maxZoom: CAST_MAX_ZOOM });
    expect(revealedAgain.clear, 'both bunker foundations are out of the shroud too', revealedAgain);
    expect(reframed.visible, 'both bunkers are inside the frame the stage was set to', reframed);
    expect(reframed.zoom.got === framed.zoom.got
        && reframed.pan.x === framed.pan.x && reframed.pan.y === framed.pan.y,
        'adding the bunkers moved neither zoom nor pan (one camera for the whole run)',
        { before: { zoom: framed.zoom.got, pan: framed.pan }, after: { zoom: reframed.zoom.got, pan: reframed.pan } });

    // --------------------------------------------------------- empty at rest
    await caption(page,
        'tank-bunker · vacant bunker, all four SPECIAL slots hidden · AC-2a, SPEC-TBNK-10');
    const empty = await sample(page, stageProbe, { every: SLOW_MS, times: 5, arg: ['bunker'] });
    table('  the empty bunker at rest', empty, SPECIAL_COLUMNS);
    section('empty at rest (AC-2a, SPEC-TBNK-8a, SPEC-TBNK-10)');
    expect(empty.every((row) => row.specialVisible.length === 4),
        'the bunker has all four SPECIAL slots', { slots: empty[0].specialVisible.length });
    expect(empty.every((row) => row.specialVisible.every((visible) => visible === false)),
        'an unmanned bunker hides every SPECIAL half, so it reads as closed',
        { visible: empty.map((row) => row.specialVisible) });
    expect(empty.every((row) => !row.occupied && row.phase === 0),
        'and rests in phase Closed', { phase: empty.map((row) => row.phase), occupied: empty.map((row) => row.occupied) });

    const spot = await parkingSpot(page, 'bunker');
    log(`  the bunker's own coordinate: tile ${spot.tile}, ${spot.x}x${spot.y} leptons; `
        + `retail's exit cell ${spot.exitWanted}`);

    // ------------------------------------------------- drive in from the west
    await caption(page,
        'tank-bunker · tank drives in from the west, walls rise · AC-1 AC-2, SPEC-TBNK-39');
    await castSelect(page, 'driverWest');
    const westEntry = await driveIn(page, 'driverWest', 'bunker', log);
    table('  the western tank driving in', westEntry.units, UNIT_COLUMNS);
    table('  the bunker while it drives in', westEntry.bunkers.slice(-8), SPECIAL_COLUMNS);

    section('the drive in (AC-1, AC-2, SPEC-TBNK-1, -3, -8, -39)');
    expect(westEntry.stored, 'the western tank reaches the bunker and is stored',
        { polls: westEntry.units.length, last: westEntry.units.at(-1) });
    const westMoving = westEntry.units.filter((row) => row.spawned);
    const jump = biggestStepPerTick(westMoving);
    log(`  approach: ${movingPolls(westMoving)} of ${westMoving.length - 1} polls moved it, `
        + `biggest step ${jump} leptons per tick`);
    // Before SPEC-TBNK-39 the tank was assigned onto the foundation centre in
    // one frame -- measured at 229x128 leptons, 262 of travel in a single tick.
    expect(jump < LEPTONS_PER_TILE / 4,
        'no single tick moves the tank a quarter cell: the entry is driven, not assigned',
        { biggestLeptonsPerTick: jump, quarterCell: LEPTONS_PER_TILE / 4 });
    expect(movingPolls(westMoving) >= 3, 'the approach takes several polls of real movement',
        { movingPolls: movingPolls(westMoving), polls: westMoving.length });

    const stored = westEntry.bunkers.at(-1);
    expect(stored.occupantSpawned === false && stored.occupantInWorld === true,
        'the occupant leaves the simulation but keeps its renderable (SPEC-TBNK-1)',
        { spawned: stored.occupantSpawned, inWorld: stored.occupantInWorld });
    const parked = distance(stored.occupantAt, spot);
    expect(parked < 1, 'and is parked on the bunker\'s own coordinate (SPEC-TBNK-3)',
        { occupant: stored.occupantAt, bunkerCoord: { x: spot.x, y: spot.y }, offLeptons: parked });
    expect(stored.phase === 1
        && stored.specialVisible[OPEN_FRONT] && stored.specialVisible[OPEN_BACK]
        && !stored.specialVisible[CLOSE_FRONT] && !stored.specialVisible[CLOSE_BACK],
        'the open pair is shown and the closing pair hidden (SPEC-TBNK-8)',
        { phase: stored.phase, visible: stored.specialVisible });
    // AC-1: the tank stops existing for the simulation and has to keep on
    // existing for the eye -- a live renderable, still in the scene graph, still
    // visible, sitting on the bunker's own coordinate (asserted above).
    expect(stored.occupantVisible === true && stored.occupantParented === true,
        'the stored occupant keeps a live, visible, parented renderable (AC-1)',
        { visible: stored.occupantVisible, parented: stored.occupantParented,
            depth: stored.occupantDepth });
    // The body flag itself, on the node a vehicle is really hidden on
    // (`mainObj`): `occupantVisible` folds it in, this names it so a failure
    // says which flag went false.
    expect(stored.occupantBodyIs === 'mainObj' && stored.occupantBodyVisible === true,
        'the body (mainObj) of the stored occupant is itself visible (AC-1)',
        { body: stored.occupantBodyIs, bodyVisible: stored.occupantBodyVisible });
    function checkRise(entry) {
        const { raiseWalls, store } = entry.timing;
        expect(store - raiseWalls === 15, 'the walls rise 15 ticks before storage', entry.timing);
        const opening = entry.bunkers.find(row => row.phase === 1);
        expect(opening && !opening.occupied && opening.wallsUp &&
            opening.specialVisible[OPEN_FRONT] && opening.specialVisible[OPEN_BACK],
            'both halves open while the tank is still on the map', { opening });
        expect(opening.specialFrames[OPEN_FRONT] <= 2,
            'the opening pair starts near frame 0 (AC-2)', { frame: opening.specialFrames[OPEN_FRONT] });
        expect(entry.bunkers.filter(row => !row.wallsUp).every(row => !row.specialVisible.some(Boolean)),
            'all halves stay hidden before the rise', entry.timing);
    }
    checkRise(westEntry);
    const westStoredFacing = stored.occupantFacing;
    log(`  facing along the western approach: ${westMoving.map((row) => row.facing).join(' -> ')} `
        + `=> ${westStoredFacing} dug in`);

    // ------------------------------------------------------- the engagement
    await caption(page,
        'tank-bunker · occupied: tank between the halves, bunker holds open under fire · AC-1 AC-2 AC-3');
    const holdFrame = await waitForHoldFrame(page, 'bunker', log);
    const targetBefore = await page.evaluate(targetProbe, ['target']);
    await caption(page, 'tank-bunker | turret tracks the plant and fires within 11.25 degrees | turret AC-1 AC-2');
    await watchBunker(page, 'bunker');
    await castAttack(page, 'bunker', 'target');
    const firing = await sample(page, stageProbe, { every: SLOW_MS, times: FIRE_POLLS, arg: ['bunker'] });
    const watched = await stopWatching(page);
    const targetAfter = await page.evaluate(targetProbe, ['target']);
    table('  the bunker while its occupant fires', firing, SPECIAL_COLUMNS);
    log(`  the enemy plant: ${targetBefore.hp} -> ${targetAfter.hp} hit points`);
    log(`  per rendered frame over the engagement: ${JSON.stringify(watched)}`);

    section('firing while dug in (AC-1, AC-2, SPEC-TBNK-11)');
    // Without this the whole phase would pass on a bunker that never fired a
    // shot -- and it is exactly the SPECIAL_SHOOT -> IDLE fall-through that
    // used to slam the bunker shut.
    expect(targetAfter.hp < targetBefore.hp,
        'the dug-in tank really shot the enemy plant',
        { before: targetBefore.hp, after: targetAfter.hp });
    // AttackState 3/4/5 are FireUp/Firing/JustFired: the transient states the
    // renderer reacts to. A poll every 200 ms only ever catches PrepareToFire,
    // so the per-frame counts are what prove the shot path really ran.
    const fired = [3, 4, 5].reduce((total, state) => total + (watched.attackStates[state] ?? 0), 0);
    expect(fired > 0,
        'the bunker passed through FireUp/Firing/JustFired while shooting',
        { perFrameCounts: watched.attackStates, frames: watched.frames });
    expect(watched.aimFrames > 0 && watched.closestAim < 11.25 && watched.framesTurningAway === 0,
        'the turret tracks the plant without turning away (turret AC-1)', watched);
    expect(watched.shotGaps.length > 0 && watched.shotGaps.every((error) => error < 11.25),
        'every Rhino shot leaves within facing tolerance (turret AC-2)', watched.shotGaps);
    expect(watched.frames > 100, 'and the watcher really covered the engagement frame by frame',
        { frames: watched.frames });
    expect(firing.every((row) => row.phase === 1 && row.occupied),
        'the bunker stays in phase Open for every poll of the engagement',
        { phases: firing.map((row) => row.phase) });
    expect(watched.framesNotOpen === 0,
        'the open pair is visible on EVERY rendered frame: the bunker never snaps shut between shots',
        { framesWithAHalfHidden: watched.framesNotOpen, frames: watched.frames });
    expect(watched.framesShowingClosingPair === 0,
        'and the closing pair is never shown for a single frame while it is manned',
        { framesShowingClosingPair: watched.framesShowingClosingPair, frames: watched.frames });
    // A restart would take the held-open halves back to frame 0 and climb.
    expect(Object.keys(watched.openFrames).length === 1 && `${holdFrame}` in watched.openFrames,
        'the open halves hold their one frame on every rendered frame: the shots never restart them',
        { holdFrame, framesSeen: watched.openFrames });
    expect(holdFrame >= 9,
        'the first entry climbed from frame 0 to the hold frame 9 (AC-2)',
        { holdFrame });
    // AC-1 per rendered frame: nothing hides or detaches the dug-in tank while
    // it shoots -- a 200 ms poll would not see a frame of it.
    expect(watched.framesWithNoOccupant === 0
        && watched.framesOccupantHidden === 0 && watched.framesOccupantUnparented === 0,
        'the dug-in tank is drawn on EVERY rendered frame of the engagement (AC-1)',
        { framesWithNoOccupant: watched.framesWithNoOccupant,
            framesHidden: watched.framesOccupantHidden,
            framesUnparented: watched.framesOccupantUnparented, frames: watched.frames });
    // Retail's NATBNK art carries no MuzzleFlashN keys, so the bunker itself
    // must not draw a flash for its passenger's shots: `Building.update` gates
    // the anim on `objectArt.muzzleFlash` (Building.ts:559).
    const muzzle = firing.at(-1);
    log(`  NATBNK muzzleFlash art: ${JSON.stringify(muzzle.muzzleFlashArt)}; `
        + `muzzle anims created: ${muzzle.muzzleAnims} (peak over the engagement `
        + `${watched.muzzleAnimsPeak})`);
    expect(!muzzle.muzzleFlashArt?.length && muzzle.muzzleAnims === 0
        && watched.muzzleAnimsPeak === 0,
        'no muzzle flash is drawn for [NATBNK] (no MuzzleFlashN) · AC-2 context',
        { muzzleFlashArt: muzzle.muzzleFlashArt, anims: muzzle.muzzleAnims,
            peak: watched.muzzleAnimsPeak });

    // The MCV stood on the pad, so the dig-in sent it off, and the nearest cell
    // off the pad can be the very cell the tank is released to. It is driven
    // aside, so the exit check below measures the bunker's choice alone.
    section('the pad was cleared for the tank (dig-in AC-1)');
    const mcv = await page.evaluate(([rx, ry]) => {
        const debug = window.__ra2debug;
        const unit = debug.localPlayer.getOwnedObjects()
            .find((object) => object.isUnit?.() && object.isSpawned && object.rules.deploysInto);
        return { id: unit.id, name: unit.name, tile: `${unit.tile.rx},${unit.tile.ry}`,
            onPad: unit.tile.rx >= rx && unit.tile.rx <= rx + 1 && unit.tile.ry >= ry && unit.tile.ry <= ry + 1 };
    }, [bunkerWest.tile.rx, bunkerWest.tile.ry]);
    expect(!mcv.onPad, 'the MCV that stood on the pad is off all four of its cells', mcv);
    const aside = at(-1, -2);
    await orderUnits(page, [mcv.id], OrderType.Move, aside.rx, aside.ry);
    const mcvAside = await sample(page, (id) => {
        const unit = window.__ra2debug.localPlayer.getOwnedObjects().find((object) => object.id === id);
        return { tile: `${unit.tile.rx},${unit.tile.ry}`, moving: unit.moveTrait.isMoving() };
    }, { every: POLL_MS, times: 60, arg: mcv.id,
        until: (row) => row.tile === `${aside.rx},${aside.ry}` && !row.moving });
    expect(mcvAside.at(-1).tile !== spot.exitWanted && !mcvAside.at(-1).moving,
        'the exit cell is free before the release', { mcv: mcvAside.at(-1), exit: spot.exitWanted });

    // ---------------------------------------------------------- the undeploy
    await caption(page,
        'tank-bunker · undeploy: closing pair plays once, tank drives out · AC-2, SPEC-TBNK-40');
    const undeployed = await undeploy(page, 'bunker', 'driverWest', EXIT_POLLS);
    const closing = undeployed.bunkers.filter(row => row.rendered);
    const exit = undeployed.units;
    table('  the bunker closing', closing.slice(0, 12), SPECIAL_COLUMNS);
    table('  the released tank driving out', exit.filter((_, index) => index % 3 === 0), UNIT_COLUMNS);

    section('the undeploy (AC-2, SPEC-TBNK-9, -40, -41)');
    const closingPolls = closing.filter((row) => row.phase === 2);
    expect(closingPolls.length >= 2, 'the bunker enters phase Closing',
        { phases: closing.map((row) => row.phase) });
    expect(closingPolls.every((row) => row.specialVisible[CLOSE_FRONT] && row.specialVisible[CLOSE_BACK]),
        'the closing pair is shown while it plays (SPEC-TBNK-9)',
        { visible: closingPolls.map((row) => row.specialVisible) });
    expect(closingPolls.every((row) => !row.specialVisible[OPEN_FRONT] && !row.specialVisible[OPEN_BACK]),
        'and the open pair is hidden the moment the release lands',
        { visible: closingPolls.map((row) => row.specialVisible) });
    const closeFrames = closingPolls.map((row) => row.specialFrames[CLOSE_FRONT]);
    expect(new Set(closeFrames).size > 1, 'the closing frames really count down',
        { frames: closeFrames });
    const restingAfter = closing.filter((row) => row.phase === 0 && row.t > closingPolls.at(-1).t);
    expect(restingAfter.length >= 1
        && restingAfter.every((row) => row.specialVisible.every((visible) => visible === false)),
        'and the bunker returns to Closed with every half hidden',
        { polls: restingAfter.length, visible: restingAfter.map((row) => row.specialVisible) });

    const released = exit.find((row) => row.spawned);
    expect(!!released && !released.destroyed,
        'the tank is back on the map alive (SPEC-TBNK-40)', released ?? exit.at(-1));
    const releasedOff = distance(released.at, spot);
    expect(releasedOff < LEPTONS_PER_TILE,
        'released exactly where it was drawn, on the bunker\'s own coordinate: no exit teleport',
        { at: released.at, bunkerCoord: { x: spot.x, y: spot.y }, offLeptons: Number((releasedOff ?? 0).toFixed(1)) });
    // The measured defect SPEC-TBNK-41 closed: the exit move sat behind an
    // EnterBunkerTask that never finished, and the tank stood still for 7.4 s.
    const drove = exit.filter((row) => distance(row.at, released.at) > LEPTONS_PER_TILE / 2);
    expect(drove.length >= 1,
        'and drives off the bunker coordinate instead of standing there',
        { firstMoveAt: drove[0]?.t ?? null, lastPollAt: exit.at(-1).t, from: released.at, to: exit.at(-1).at });
    log(`  the released tank ended on tile ${exit.at(-1).tile} (retail's exit cell is ${spot.exitWanted})`);
    expect(exit.at(-1).tile === spot.exitWanted,
        'on retail\'s exit cell {x-1, y+1} (SPEC-TBNK-40)',
        { ended: exit.at(-1).tile, wanted: spot.exitWanted, series: exit.map((row) => row.tile) });

    // ------------------------------------------------ drive in from the south
    await caption(page,
        'tank-bunker · second entry from the south: the halves replay from frame 0 · AC-2');
    await castSelect(page, 'driverSouth');
    const southEntry = await driveIn(page, 'driverSouth', 'bunker', log);
    table('  the southern tank driving in', southEntry.units.filter((_, index) => index % 3 === 0), UNIT_COLUMNS);

    section('the second entry, from another side');
    expect(southEntry.stored, 'the southern tank reaches the same bunker and is stored',
        { polls: southEntry.units.length, last: southEntry.units.at(-1) });
    const southStored = southEntry.bunkers.at(-1);
    expect(southStored.phase === 1
        && southStored.specialVisible[OPEN_FRONT] && southStored.specialVisible[OPEN_BACK],
        'the bunker opens again for the second occupant (SPEC-TBNK-9a)',
        { phase: southStored.phase, visible: southStored.specialVisible });
    // The halves have to replay from the start, not resume the hold frame the
    // first occupant left them on.
    const reopening = await sample(page, stageProbe, { every: POLL_MS, times: 12, arg: ['bunker'] });
    const openSeries = reopening.map((row) => row.specialFrames[OPEN_FRONT]);
    log(`  the opening pair replays ${southStored.specialFrames[OPEN_FRONT]} -> ${openSeries.join(' -> ')}`);
    checkRise(southEntry);
    expect(Math.max(...openSeries) >= 9, 'and climbs back to its hold frame',
        { series: openSeries });

    log(`  facing along the southern approach: `
        + `${southEntry.units.filter((row) => row.spawned).map((row) => row.facing).join(' -> ')} `
        + `=> ${southStored.occupantFacing} dug in`);
    log(`  dug in: west entry ${westStoredFacing}, south entry ${southStored.occupantFacing} `
        + '(0 = north, 90 = west, 180 = south, 270 = east)');
    expect(westStoredFacing === 180, 'the western entrant faces south', { westStoredFacing });
    expect(southStored.occupantFacing === 180, 'the southern entrant faces south',
        { south: southStored.occupantFacing });

    // ---------------------------------------------------- the walled bunker
    await caption(page,
        'tank-bunker · walled-in bunker still releases its tank alive · AC-2, SPEC-TBNK-23');
    await castSelect(page, 'driverWalled');
    const walledEntry = await driveIn(page, 'driverWalled', 'walledBunker', log);
    section('the walled bunker (SPEC-TBNK-23)');
    expect(walledEntry.stored, 'the third tank digs into the walled bunker',
        { polls: walledEntry.units.length, last: walledEntry.units.at(-1) });

    const walledSpot = await parkingSpot(page, 'walledBunker');
    log(`  the walled bunker's own coordinate: tile ${walledSpot.tile}; `
        + `retail's exit cell ${walledSpot.exitWanted} is walled`);
    const hpBefore = walledEntry.units.filter((row) => row.spawned).at(-1).hp;

    const walledExit = (await undeploy(page, 'walledBunker', 'driverWalled', EXIT_POLLS)).units;
    table('  the tank leaving the walled bunker', walledExit.filter((_, index) => index % 3 === 0), UNIT_COLUMNS);

    const walledOut = walledExit.at(-1);
    const walledReleased = walledExit.find((row) => row.spawned);
    expect(!!walledReleased && !walledReleased.destroyed,
        'the walled-in bunker still puts its tank back on the map', walledReleased ?? walledExit.at(-1));
    expect(!walledOut.destroyed && walledOut.hp === hpBefore,
        'alive and undamaged: no wall crushes it and no ending kills it',
        { before: hpBefore, after: walledOut.hp, destroyed: walledOut.destroyed });
    const walledCells = new Set(walls.map((wall) => wall.tile));
    expect(!walledCells.has(walledOut.tile),
        'and it never ends up standing inside a wall section',
        { ended: walledOut.tile, walls: [...walledCells] });
    log(`  the released tank ended on ${walledOut.tile}; retail's first choice ${walledSpot.exitWanted} is walled`);
    expect(walledOut.tile !== walledSpot.exitWanted,
        'the walled exit cell was refused and another one taken',
        { ended: walledOut.tile, blocked: walledSpot.exitWanted });

    // ------------------------------------------------------------ the sandwich
    // Measured at the moment the western tank was stored (phase 3) and asserted
    // here, last, on purpose: this is the one claim that fails, and `expect`
    // aborts the scenario, so every phase above reports its tables before the
    // run goes red. The numbers are phase 3's, not re-read.
    //
    // NATBNK_A is retail's "Anim in front of tank" and NATBNK_B its "anim
    // behind"; the occupant has to be drawn between them.
    section('the sandwich (AC-3, SPEC-TBNK-13, -13a)');
    table('  the SPECIAL keys as parsed', stored.specialKeys, ['name', 'ySort', 'zAdjust', 'occupantKey']);
    log(`  view depths (larger = further from the camera): NATBNK_A ${stored.specialDepths[OPEN_FRONT]}, `
        + `occupant ${stored.occupantDepth}, NATBNK_B ${stored.specialDepths[OPEN_BACK]}, `
        + `body ${stored.mainDepth}`);
    expect(stored.specialDepths[OPEN_FRONT] < stored.occupantDepth,
        'the front half draws over the dug-in tank',
        { front: stored.specialDepths[OPEN_FRONT], occupant: stored.occupantDepth });
    expect(stored.occupantDepth < stored.specialDepths[OPEN_BACK],
        'and the back half draws behind it',
        { occupant: stored.occupantDepth, back: stored.specialDepths[OPEN_BACK],
            aheadOfTheTankBy: Number((stored.occupantDepth - stored.specialDepths[OPEN_BACK]).toFixed(1)) });

    await caption(page,
        'tank-bunker · done: the tables above say what each state did · AC-1 AC-2 AC-2a AC-3');
}
