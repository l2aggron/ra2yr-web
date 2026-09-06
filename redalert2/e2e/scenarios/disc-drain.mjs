// The Floating Disc's whole drain machine in one scene: the idle permaspin of
// a disc parked one tile off an enemy plant it must NOT drain, the DiskLaser
// beam, the link starting once the disc is over a 2x2 plant, what one link
// does to the three power plants of one house, two discs stacking on one
// building, the link breaking when the disc leaves the cell, the 4x3
// refinery's coordinate, and the longest approach the map offers.
//
// Why grouped: every claim below reads the same three pieces of state -- the
// disc's lepton position, `drainTrait.getTarget()`, and the victim house's
// power -- and half of them are about a TRANSITION rather than a state (the
// link must start only once the disc is over the foundation, and must die
// within 16 ticks of it leaving). Splitting them would cost six boots to watch
// one machine, and the transitions need the disc to already be where the
// previous phase left it.
//
// Runs at game speed 6 -- the speed network games run at, not the skirmish
// default of 5 (`E2E_GAME_SPEED` defaults to 6 in `e2e/lib/config.mjs`); the
// run logs the speed it actually booted at and reports every duration in ticks
// next to seconds, because the one number this scenario turns on -- the
// 16-tick cell test -- is 0.27 s at speed 6 (60 ticks/s) and 0.36 s at the
// skirmish default of 5 (45 ticks/s, `GameSpeed.computeGameSpeed`), so a
// seconds-only report of the break would read as a different rule per speed.
//
// Discharges the live checks of kflow/tasks/ACTIVE/yr-disk-drain-cell-break:
//   AC-1 phase 6  the link is released on the 16-tick cell test, not by range
//   AC-4 phase 6  the link ends within 16 ticks of the disc leaving the cell
//   AC-5 phases 3, 6  a looping DISKRAY and no mind-control beam while the
//                     link holds; both gone once it ends
//   AC-6 phase 1  a disc idling one tile off an enemy plant (inside the drain
//                 weapon's Range=1.5) holds no target and never moves
//   AC-7 the stage  the run opens framed and out of the shroud, and every
//                   phase captions its behaviour and the criterion it settles
// and re-runs the house-wide animation rule of
// kflow/tasks/REVIEW/yr-disc-drain-power-anim, plus the coordinate, stacking
// and beam claims that carry no AC of their own
// (SPEC-DRAIN-3/5/7/12/15/16/17/19/20/21/22/23, SPEC-TSPIN-2, SPEC-LASER-2).
//
// Retail reference: TechnoClass drain-link start 0x70FD70 (`GetCell()->
// GetBuilding() == target`), UnitClass::Update 0x7360C0 (the 16-tick cell
// test), BuildingClass::GetCoords 0x447AC0 (`Location + Foundation x 128 -
// 128`), UnitClass::UpdateRotation 0x736A8E (`(facing >> 8) + 8`),
// HouseClass::UpdatePower 0x508C30 / BuildingClass::UpdatePowerAnims 0x4549B0.
import {
    AnimationState, AnimationType, LandType, ObjectType, OrderType, PowerLevel,
    spawnCast, spawnOnTile, orderUnits, orFail, despawnOwned,
    sample, markAction, caption, frameCast, revealCast,
} from '../lib/game.mjs';

export const description =
    'Floating Disc drain: permaspin, DiskLaser beam, the link on a 2x2 plant, three plants of one house, '
    + 'two discs on one point, the cell-break, the 4x3 refinery coordinate and a crossing';

export const consoleFilter = /drain|Drain|DISKRAY/;

const POLL_MS = 150;
/** Give up on an approach that never reaches its building. */
const APPROACH_POLLS = 140;
/** Give up on a link that never dies after the disc is ordered away. */
const BREAK_POLLS = 60;
/** How long a settled state is watched before it is asserted. */
const HOLD_POLLS = 8;
/** Buildings spawn in BuildUp; give the sequence time before reading anims. */
const BUILDUP_MS = 6000;

/**
 * Retail's cell test period for a held drain link, mirrored from
 * `DrainTrait.CELL_CHECK_PERIOD` (UnitClass::Update 0x7360C0). Not imported:
 * a scenario file cannot pull `.ts` in, and this is the number the assertion
 * of AC-4 is stated in -- 16 ticks, 267 ms at speed 6.
 */
const CELL_CHECK_PERIOD = 16;

const LEPTONS = 256;
/** Retail's building coordinate: Location + Foundation x 128 - 128 leptons. */
const HALF_TILE = 128;

const stateName = (value) =>
    Object.keys(AnimationState).find((key) => AnimationState[key] === value) ?? String(value);
const levelName = (value) =>
    Object.keys(PowerLevel).find((key) => PowerLevel[key] === value) ?? String(value);

// ---------------------------------------------------------------- page probes

/**
 * Where one cast disc is, whether it stands on `buildingKey`'s foundation, and
 * what it is linked to. The three travel together on purpose: every claim about
 * the link is a claim about the cell the drainer occupies.
 */
const discProbe = ([key, buildingKey]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const disc = window.__e2eCast[key];
    if (!disc) return { error: `no cast member '${key}'` };
    const building = buildingKey ? window.__e2eCast[buildingKey] : undefined;
    const offset = disc.position.getTileOffset();
    return {
        tick: game.currentTick,
        spawned: !!disc.isSpawned,
        tile: `${disc.tile.rx},${disc.tile.ry}`,
        x: Number((disc.tile.rx * 256 + offset.x).toFixed(2)),
        y: Number((disc.tile.ry * 256 + offset.y).toFixed(2)),
        over: building ? game.map.tileOccupation.isTileOccupiedBy(disc.tile, building) : null,
        facing: Number(disc.turretTrait?.facing?.toFixed(2) ?? -1),
        drainTarget: disc.drainTrait?.getTarget()?.id ?? null,
        tasks: disc.unitOrderTrait?.getTasks?.().length ?? 0,
    };
};

/** The victim house's power book plus one building's animation slots. */
const buildingProbe = ([key, activeType, lowPowerType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const building = window.__e2eCast[key];
    if (!building) return { error: `no cast member '${key}'` };
    const renderable = debug.renderableManager.getRenderableByGameObject(building);
    if (!renderable) return { error: `no renderable for '${key}'` };
    const slots = (type) => (renderable.animObjects.get(type) ?? []).map((object) => {
        const animation = renderable.animations.get(object);
        return {
            visible: !!object.get3DObject().visible,
            state: animation?.getState?.(),
            frame: animation?.getCurrentFrame?.(),
        };
    });
    const active = slots(activeType);
    const lowPower = slots(lowPowerType);
    const owner = building.owner;
    const power = owner.powerTrait?.debugGetState?.() ?? {};
    return {
        tick: game.currentTick,
        drained: !!building.drainableTrait?.isDrained(),
        houseDrained: !!owner.powerTrait?.isDrained?.(),
        powerLevel: owner.powerTrait?.level,
        houseOutput: power.power,
        houseDrain: power.drain,
        activeSlots: active.length,
        activeVisible: active.filter((slot) => slot.visible).length,
        activeStates: [...new Set(active.map((slot) => slot.state))],
        activeFrames: active.map((slot) => slot.frame),
        lowPowerSlots: lowPower.length,
        lowPowerVisible: lowPower.filter((slot) => slot.visible).length,
    };
};

/** What the world scene actually holds, by 3D-object name. */
const sceneProbe = ([names]) => {
    const scene = window.__ra2debug.worldScene.scene;
    const found = Object.fromEntries(names.map((name) => [name, { total: 0, visible: 0, colors: [] }]));
    scene.traverse((object) => {
        const bag = found[object.name];
        if (!bag) return;
        bag.total++;
        // An object is only drawn when every ancestor is visible too.
        let visible = true;
        for (let node = object; node; node = node.parent) {
            if (node.visible === false) { visible = false; break; }
        }
        if (visible) bag.visible++;
        const color = object.material?.uniforms?.color?.value ?? object.material?.color;
        if (color?.getHexString) bag.colors.push(color.getHexString());
    });
    return found;
};

/**
 * Reveal the shroud around a tile for the local player, through the game's own
 * `MapShroud.revealAround`, and report whether it took.
 *
 * Not cosmetic: `AttackOrder` refuses a target whose tile is shrouded for the
 * ordering player (`AttackOrder.ts:77`), so an order at an unscouted building
 * is dropped in silence -- the first run of phase 8 watched a disc sit still
 * for 42 s with no task at all. A scenario that spawns an enemy base out of
 * nothing has to scout it too.
 */
const reveal = async (page, tile, radius) => {
    const queued = await page.evaluate(([rx, ry, size]) => {
        const debug = window.__ra2debug;
        const target = debug.game.map.tiles.getByMapCoords(rx, ry);
        if (!target) return { error: `no tile at ${rx},${ry}` };
        debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer).revealAround(target, size);
        return { queued: true };
    }, [tile.rx, tile.ry, radius]);
    if (queued.error) return queued;
    // `revealAround` only queues an invalidation; `MapShroud.update` applies it
    // on the next tick, so reading the flag back in the same evaluate always
    // says "still shrouded".
    await page.waitForTimeout(500);
    return page.evaluate(([rx, ry]) => {
        const debug = window.__ra2debug;
        const target = debug.game.map.tiles.getByMapCoords(rx, ry);
        return { shrouded: debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer).isShrouded(target) };
    }, [tile.rx, tile.ry]);
};

/** Add an already-spawned object to the page-side cast. */
const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`no object #${objectId} to register as '${name}'`);
    window.__e2eCast[name] = object;
    const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
    return {
        key: name, id: object.id, name: object.name, owner: object.owner?.name,
        tile: { rx: object.tile.rx, ry: object.tile.ry },
        foundation: { width: foundation.width, height: foundation.height },
    };
}, [key, id]);

/**
 * The tile `spawnCast` measured its offsets from, plus the direction the stage
 * has room to grow in. Start locations sit near a map edge -- the first run of
 * this scenario put the stage off the east edge of the lobby's default map --
 * so the offsets below are laid out toward whichever side of the anchor holds
 * more of the playable rectangle.
 */
const castAnchor = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const anchor = debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned);
    const local = debug.game.map.mapBounds.getLocalSize();
    const room = {
        rx: anchor.tile.rx - local.x, ry: anchor.tile.ry - local.y,
    };
    return {
        rx: anchor.tile.rx, ry: anchor.tile.ry,
        local: { x: local.x, y: local.y, width: local.width, height: local.height },
        sx: room.rx > local.width - room.rx ? -1 : 1,
        sy: room.ry > local.height - room.ry ? -1 : 1,
    };
});

/**
 * Watch the disc and its link on EVERY rendered frame, so the two ticks that
 * decide the cell-break rule are read at tick resolution rather than at the
 * poll's. `until` in `sample` cannot do it: the release happens on the first
 * `currentTick % 16 == 2` after the disc leaves the foundation, i.e. inside
 * 16 ticks = 0.27 s at speed 6, and a 150 ms poll would round it to nothing.
 */
const watchLink = (page, discKey, buildingKey) => page.evaluate(([disc, building]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const drainer = window.__e2eCast[disc];
    const victim = window.__e2eCast[building];
    const seen = {
        frames: 0,
        startTick: game.currentTick,
        // The last frame on which each fact was still true, and the first on
        // which it stopped being true.
        lastOverTick: null, firstOffTick: null,
        lastLinkedTick: null, firstUnlinkedTick: null,
        framesLinkedOffFoundation: 0,
    };
    window.__e2eLinkWatch = seen;
    const step = () => {
        if (window.__e2eLinkWatch !== seen) return;
        seen.frames++;
        const tick = game.currentTick;
        const over = game.map.tileOccupation.isTileOccupiedBy(drainer.tile, victim);
        const linked = drainer.drainTrait?.getTarget() === victim;
        if (over) seen.lastOverTick = tick;
        else if (seen.firstOffTick === null) seen.firstOffTick = tick;
        if (linked) seen.lastLinkedTick = tick;
        else if (seen.firstUnlinkedTick === null) seen.firstUnlinkedTick = tick;
        if (linked && !over) seen.framesLinkedOffFoundation++;
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
}, [discKey, buildingKey]);

const stopWatchingLink = (page) => page.evaluate(() => {
    const seen = window.__e2eLinkWatch;
    window.__e2eLinkWatch = undefined;
    return seen;
});

/**
 * Watch one disc's turret on every rendered frame: the sim facing it asks for
 * and the rotation the renderable actually applied. The permaspin is a
 * per-frame fact (11.25 degrees per tick, a full turn in 32), so a poll would
 * only ever see a scatter of angles and could not tell a spin from a jump.
 */
const watchSpin = (page, discKey) => page.evaluate((key) => {
    const debug = window.__ra2debug;
    const disc = window.__e2eCast[key];
    const renderable = debug.renderableManager.getRenderableByGameObject(disc);
    const seen = {
        frames: 0, facings: [], rotations: [], hasTurret: !!renderable?.turret,
        offGrid: [], movedTiles: 0,
    };
    const startTile = disc.tile;
    window.__e2eSpinWatch = seen;
    const step = () => {
        if (window.__e2eSpinWatch !== seen) return;
        seen.frames++;
        const facing = disc.turretTrait?.facing;
        if (facing !== undefined) {
            if (!seen.facings.includes(facing)) seen.facings.push(facing);
            // Retail's grid is 1/256 of a turn stepped by 8 -- 11.25 degrees.
            if (Math.abs(facing / 11.25 - Math.round(facing / 11.25)) > 1e-6) {
                seen.offGrid.push(facing);
            }
        }
        const turret = renderable?.turret;
        if (turret) {
            const rotation = Number(turret.rotation.y.toFixed(5));
            if (!seen.rotations.includes(rotation)) seen.rotations.push(rotation);
        }
        if (disc.tile !== startTile) seen.movedTiles++;
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return true;
}, discKey);

const stopWatchingSpin = (page) => page.evaluate(() => {
    const seen = window.__e2eSpinWatch;
    window.__e2eSpinWatch = undefined;
    return seen;
});

/**
 * The hardest approach this map offers: a free 2x2 spot 14-18 tiles from the
 * anchor, preferring the one whose straight line from the anchor crosses the
 * most water. That is the check's "across water, map edge" case -- and since a
 * disc flies, it is also the only sense in which a building can be hard to
 * reach for one, which is what phase 8 measures rather than assumes.
 */
const farPlantSpot = (page) => page.evaluate((waterLand) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const anchor = debug.localPlayer.getOwnedObjects()
        .find((object) => object.isUnit?.() && object.isSpawned).tile;
    const tiles = game.map.tiles;
    const free = (rx, ry) => {
        for (let dx = 0; dx < 2; dx++) {
            for (let dy = 0; dy < 2; dy++) {
                const tile = tiles.getByMapCoords(rx + dx, ry + dy);
                if (!tile || tile.landType === waterLand) return false;
                if (game.map.tileOccupation.getObjectsOnTile(tile).length) return false;
            }
        }
        return true;
    };
    const waterOnLine = (rx, ry) => {
        const steps = Math.max(Math.abs(rx - anchor.rx), Math.abs(ry - anchor.ry));
        let count = 0;
        for (let step = 1; step < steps; step++) {
            const tile = tiles.getByMapCoords(
                Math.round(anchor.rx + ((rx - anchor.rx) * step) / steps),
                Math.round(anchor.ry + ((ry - anchor.ry) * step) / steps));
            if (tile?.landType === waterLand) count++;
        }
        return count;
    };
    // The camera has to hold the disc AND the target, and `CameraPan` clamps at
    // the map edge -- a spot in the corner is framed with the pair half off
    // screen, which a first run duly failed on. So candidates keep clear of the
    // playable rectangle's edges, and ties go to the one nearest its middle.
    const local = game.map.mapBounds.getLocalSize();
    const inset = 12;
    const middle = { rx: local.x + local.width / 2, ry: local.y + local.height / 2 };
    const toMiddle = (rx, ry) => Math.hypot(rx - middle.rx, ry - middle.ry);
    let best = null;
    for (let ring = 14; ring <= 18; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                const rx = anchor.rx + dx;
                const ry = anchor.ry + dy;
                if (rx < local.x + inset || rx > local.x + local.width - inset) continue;
                if (ry < local.y + inset || ry > local.y + local.height - inset) continue;
                if (!free(rx, ry)) continue;
                const water = waterOnLine(rx, ry);
                const candidate = { rx, ry, water, distance: ring, toMiddle: Math.round(toMiddle(rx, ry)) };
                if (!best || water > best.water
                    || (water === best.water && candidate.toMiddle < best.toMiddle)) {
                    best = candidate;
                }
            }
        }
    }
    return best ?? { error: 'no free 2x2 spot 14-18 tiles from the anchor and clear of the map edge' };
}, LandType.Water);

/** Order a cast unit to attack a cast object through the UI's own action api. */
const orderAttack = async (page, unitKey, targetKey) => {
    const ids = await page.evaluate(([unit, target]) => {
        const cast = window.__e2eCast;
        return [cast[unit].id, cast[target].id];
    }, [unitKey, targetKey]);
    await orderUnits(page, [ids[0]], OrderType.Attack, ids[1]);
    return ids;
};

/**
 * Order a cast unit to a bare tile. `lib/game.mjs`'s `orderUnits` passes an
 * object id; `ActionsApi.orderUnits` takes `rx, ry` instead when the
 * destination is ground, which is what moving a disc OFF a building needs.
 */
const orderMove = (page, unitKey, rx, ry) => page.evaluate(([key, order, x, y]) => {
    window.__ra2debug.actionsApi.orderUnits([window.__e2eCast[key].id], order, x, y);
    return true;
}, [unitKey, OrderType.Move, rx, ry]);

const DISC_COLUMNS = ['t', 'tick', 'tile', 'x', 'y', 'over', 'facing', 'drainTarget', 'tasks'];
const BUILDING_COLUMNS = ['t', 'tick', 'drained', 'houseDrained', 'power', 'houseOutput',
    'houseDrain', 'activeSlots', 'activeVisible', 'states', 'activeFrames',
    'lowPowerSlots', 'lowPowerVisible'];

const decorate = (rows) => {
    for (const row of rows) {
        if (row.activeStates) row.states = row.activeStates.map(stateName).join('/');
        if (row.powerLevel !== undefined) row.power = levelName(row.powerLevel);
    }
    return rows;
};

const buildingPhase = async (page, key, times = HOLD_POLLS) => {
    const rows = decorate(await sample(page, buildingProbe, {
        every: POLL_MS, times, arg: [key, AnimationType.ACTIVE, AnimationType.LOW_POWER],
    }));
    const broken = rows.find((row) => row.error);
    if (broken) throw new Error(broken.error);
    return rows;
};

const framesMoved = (rows) => {
    const first = JSON.stringify(rows[0].activeFrames);
    return rows.some((row) => JSON.stringify(row.activeFrames) !== first);
};
const allVisible = (rows) =>
    rows.every((row) => row.activeSlots > 0 && row.activeVisible === row.activeSlots);
const noneVisible = (rows) => rows.every((row) => row.activeVisible === 0);
const allPaused = (rows) =>
    rows.every((row) => row.activeStates.length === 1 && row.activeStates[0] === AnimationState.PAUSED);
const anyPaused = (rows) => rows.some((row) => row.activeStates.includes(AnimationState.PAUSED));

/** Retail's building coordinate for a spawned building, in absolute leptons. */
const retailCoord = (spawned) => ({
    x: spawned.tile.rx * LEPTONS + spawned.foundation.width * HALF_TILE,
    y: spawned.tile.ry * LEPTONS + spawned.foundation.height * HALF_TILE,
});

/**
 * Fly `unitKey` at `targetKey` and poll until it has both linked AND come to
 * rest. The two are separate events and the order matters: retail's link start
 * asks only that the drainer's cell belongs to the building (SPEC-DRAIN-17,
 * any foundation tile), while the approach goes on to the building's own
 * coordinate (SPEC-DRAIN-19, one exact point), so a disc entering a 2x2 from
 * a corner links about a second before it settles. Asserting the coordinate on
 * the linking poll measures the flight, not the parking spot.
 */
async function approachAndLink(page, unitKey, targetKey, log, { polls = APPROACH_POLLS, requireLink = true } = {}) {
    const [, targetId] = await orderAttack(page, unitKey, targetKey);
    const rows = [];
    let linkedAt = null;
    let still = 0;
    for (let poll = 0; poll < polls; poll++) {
        await page.waitForTimeout(POLL_MS);
        const row = { t: Number((((poll + 1) * POLL_MS) / 1000).toFixed(2)), ...(await page.evaluate(discProbe, [unitKey, targetKey])) };
        // A link to some OTHER building (the one the previous phase left the
        // disc holding) is not this phase's link.
        row.linked = row.drainTarget === targetId;
        rows.push(row);
        if (row.linked && linkedAt === null) {
            linkedAt = row;
            log(`  ${unitKey} linked to #${row.drainTarget} after ${row.t}s = `
                + `${row.tick - rows[0].tick} ticks (tick ${row.tick}, tile ${row.tile})`);
        }
        const previous = rows[rows.length - 2];
        still = previous && previous.x === row.x && previous.y === row.y ? still + 1 : 0;
        // The second disc onto an already drained building never gets a link
        // (SPEC-DRAIN-3), so it is watched for the parking spot alone.
        if ((linkedAt !== null || (!requireLink && row.over)) && still >= 3) {
            log(`  ${unitKey} came to rest at ${row.x},${row.y} after ${row.t}s = `
                + `${row.tick - rows[0].tick} ticks (tick ${row.tick})`);
            return { rows, linked: linkedAt !== null, linkedAt, settled: row };
        }
    }
    log(`  ${unitKey} never linked-and-settled on ${targetKey} in ${polls} polls = `
        + `${rows[rows.length - 1].tick - rows[0].tick} ticks`);
    return { rows, linked: linkedAt !== null, linkedAt, settled: rows[rows.length - 1] };
}

export async function run({ page, config, expect, table, section, log }) {
    // ------------------------------------------------------------- the stage
    // The speed the run actually booted at, read from the sim rather than
    // assumed: `game.speed.value` is the multiplier over the base 15 ticks/s,
    // so speed 6 -- the speed network games run at -- is x4 = 60 ticks/s and
    // the 16-tick cell test of phase 6 is 0.27 s of wall time.
    const multiplier = await page.evaluate(() => window.__ra2debug.game.speed.value);
    const ticksPerSecond = multiplier * 15;
    log(`  game speed ${config.gameSpeed} (E2E_GAME_SPEED; x${multiplier} = ${ticksPerSecond} ticks/s); `
        + `polling every ${POLL_MS} ms, so one poll spans ~${Math.round((POLL_MS / 1000) * ticksPerSecond)} ticks`
        + ` and the ${CELL_CHECK_PERIOD}-tick cell test is `
        + `${((CELL_CHECK_PERIOD / ticksPerSecond) * 1000).toFixed(0)} ms`);

    const anchor = await castAnchor(page);
    const at = (dx, dy) => ({ rx: anchor.rx + anchor.sx * dx, ry: anchor.ry + anchor.sy * dy });
    log(`  cast anchor tile ${anchor.rx},${anchor.ry}; playable ${JSON.stringify(anchor.local)}; `
        + `stage laid out toward ${anchor.sx > 0 ? '+x' : '-x'} ${anchor.sy > 0 ? '+y' : '-y'}`);

    const cast = await spawnCast(page, {
        discA: ['DISK', ObjectType.Vehicle, anchor.sx * 2, anchor.sy * -2],
    });
    log(`  cast ${JSON.stringify(cast)}`);

    // Four enemy buildings on ONE house, so the house-wide rule of
    // SPEC-DRAIN-21 (one drained plant takes every plant of the house offline)
    // is exercised by a single link.
    const wanted = [
        ['plant', 'GAPOWR', at(8, -6)],
        ['reactor', 'NANRCT', at(12, -6)],
        ['bio', 'YAPOWR', at(8, 4)],
        ['refinery', 'GAREFN', at(12, 1)],
    ];
    const built = {};
    for (const [key, name, tile] of wanted) {
        const spawned = orFail(await spawnOnTile(page, name, ObjectType.Building, tile, { house: 'enemy' }),
            `spawn ${name}`);
        built[key] = await addToCast(page, key, spawned.id);
        orFail(await reveal(page, spawned.tile, 6), `reveal ${name}`);
        log(`  ${key}: ${built[key].name}#${built[key].id} of ${built[key].owner} at `
            + `${built[key].tile.rx},${built[key].tile.ry}, foundation `
            + `${built[key].foundation.width}x${built[key].foundation.height}`);
    }

    // The second disc goes down on the tile immediately west of the plant --
    // a foundation grows east and south from its top-left tile, so `rx - 1` is
    // always outside it, and one tile is inside the drain weapon's Range=1.5.
    // That is the review check "a disc left idle NEXT TO an enemy power plant
    // no longer drains on its own": at this range retail's passive acquisition
    // would have to pick the plant for the claim to mean anything.
    const idleTile = { rx: built.plant.tile.rx - 1, ry: built.plant.tile.ry };
    const discB = orFail(await spawnOnTile(page, 'DISK', ObjectType.Vehicle, idleTile), 'spawn discB');
    const discBCast = await addToCast(page, 'discB', discB.id);
    // The tile it actually came down on, in `discProbe`'s own `rx,ry` form:
    // AC-6's "never moved" half is asserted against this, not against the tile
    // that was asked for -- `spawnOnTile` echoes its own argument back, while
    // `addToCast` reads `object.tile` off the live object.
    const idleBTile = `${discBCast.tile.rx},${discBCast.tile.ry}`;
    log(`  discB#${discB.id} parked at ${idleBTile}, one tile off the plant`);

    // The disc's laser needs a target that is NOT drainable, or the weapon
    // selection hands it the drain weapon instead (SPEC-DRAIN-9). Far enough
    // from both discs that neither acquires it during the idle-spin phase.
    const rhino = orFail(await spawnOnTile(page, 'HTNK', ObjectType.Vehicle, at(14, -2), { house: 'enemy' }),
        'spawn the laser target');
    const rhinoCast = await addToCast(page, 'rhino', rhino.id);
    log(`  laser target ${rhinoCast.name}#${rhinoCast.id} of ${rhinoCast.owner} at `
        + `${rhinoCast.tile.rx},${rhinoCast.tile.ry}`);

    // Reveal, then frame, then mark: the recording opens on the framed and
    // unshrouded stage rather than on the black map the spawns landed in.
    // `revealCast` is the standing check -- it walks every cast member and each
    // building's whole foundation, which the per-spawn `reveal` above (a single
    // radius around the top-left tile) does not promise; the two are not
    // redundant, the local one is what keeps an attack order from being dropped
    // for shroud the moment a building appears.
    section('the stage -- framed and out of the shroud (AC-7)');
    const revealed = await revealCast(page);
    log(`  revealed ${JSON.stringify(revealed)}`);
    expect(revealed.clear, 'every cast member of the drain stage is out of the shroud', revealed);

    const framed = await frameCast(page);
    log(`  framed ${JSON.stringify(framed)}`);
    expect(framed.fits, 'the whole stage fits the viewport at the zoom that took', framed);
    // `visible` is the criterion, not `fits`: a map-edge clamp on the camera pan
    // can hold `fits` true with an actor pushed off screen.
    expect(framed.visible, 'every actor of the drain stage is on screen', framed);

    await markAction(page, {
        caption: `disc-drain · game speed ${config.gameSpeed}`
            + '\nAC-7 · framed and unshrouded stage',
    });

    await page.waitForTimeout(BUILDUP_MS);

    // The YAPOWR as it looks with no link anywhere on the map -- the baseline
    // phase 4 compares the drained YAPOWR against (SPEC-DRAIN-23). Taken here,
    // before the spin watch opens, so it costs the run nothing extra and stays
    // out of phase 1's rendered-frame window.
    const bioBefore = await buildingPhase(page, 'bio');
    table('  YAPOWR before any link exists (the SPEC-DRAIN-23 baseline)', bioBefore, BUILDING_COLUMNS);

    // ------------------------------------------------- phase 1: the permaspin
    await caption(page, 'Phase 1 · AC-6 · an idle disc drains nothing'
        + '\nand it permaspins: 11.25 deg per tick, a turn in 32 (SPEC-TSPIN-2)');
    await watchSpin(page, 'discA');
    const idle = await sample(page, discProbe, { every: POLL_MS, times: HOLD_POLLS, arg: ['discA', 'plant'] });
    const idleB = await sample(page, discProbe, { every: POLL_MS, times: HOLD_POLLS, arg: ['discB', 'plant'] });
    table('  discA idling', idle, DISC_COLUMNS);
    table('  discB idling one tile off the GAPOWR', idleB, DISC_COLUMNS);
    const spin = await stopWatchingSpin(page);
    log(`  spin watch: ${spin.frames} rendered frames, ${spin.facings.length} distinct facings, `
        + `${spin.rotations.length} distinct turret rotations, turret ${spin.hasTurret ? 'present' : 'MISSING'}`);

    section('phase 1 -- the idle disc (AC-6) and the permaspin (SPEC-TSPIN-2)');
    expect(spin.frames >= 30, 'the spin was watched over enough rendered frames',
        { frames: spin.frames });
    expect(spin.offGrid.length === 0, 'every sim facing sits on retail 1/256 grid stepped by 8 (11.25 deg)',
        { offGrid: spin.offGrid.slice(0, 8), distinct: spin.facings.length });
    expect(spin.facings.length >= 16,
        'the disc walked at least half a turn of distinct facings while idle',
        { distinct: spin.facings.length, sample: spin.facings.slice(0, 8) });
    expect(spin.hasTurret, 'the disc renderable really has a turret object to rotate',
        { hasTurret: spin.hasTurret });
    expect(spin.rotations.length >= 16, 'and the renderer applied at least that many distinct rotations',
        { distinct: spin.rotations.length, sample: spin.rotations.slice(0, 6) });
    expect(idleB.every((row) => row.over === false),
        'discB really idles OFF the plant, inside the drain weapon\'s 1.5 cells',
        { tiles: [...new Set(idleB.map((row) => row.tile))], plant: built.plant.tile });
    expect(idleB.every((row) => row.drainTarget === null) && idle.every((row) => row.drainTarget === null),
        'a disc left idle one tile from an enemy power plant drains nothing on its own (AC-6; SPEC-DRAIN-12, -17)',
        { discB: idleB.map((row) => row.drainTarget), discA: idle.map((row) => row.drainTarget) });
    // AC-6's second half, and it has to be measured on discB: discA is the disc
    // the spin watch follows, and it sits at the cast anchor nowhere near the
    // plant, so its stillness says nothing about passive acquisition.
    expect(idleB.every((row) => row.tile === idleBTile),
        'and discB never left the tile it was parked on to go and get one (AC-6)',
        { spawnedOn: idleBTile, tiles: [...new Set(idleB.map((row) => row.tile))],
            plant: built.plant.tile });
    expect(spin.movedTiles === 0,
        'the spinning discA held its tile too: a permaspin is rotation, not movement (SPEC-TSPIN-2)',
        { framesOffStart: spin.movedTiles });

    // ------------------------------------------------- phase 2: the DiskLaser
    await caption(page, 'Phase 2 · SPEC-LASER-2 · the DiskLaser beam'
        + '\n[DiskLaser] DiskLaser=yes, LaserInnerColor 216,0,184');
    await orderAttack(page, 'discA', 'rhino');
    const beams = [];
    for (let poll = 0; poll < APPROACH_POLLS; poll++) {
        await page.waitForTimeout(100);
        const row = {
            t: Number((((poll + 1) * 100) / 1000).toFixed(2)),
            ...(await page.evaluate(sceneProbe, [['fx_laser', 'fx_mclink']])),
        };
        beams.push(row);
        if (row.fx_laser.visible > 0) break;
    }
    const withBeam = beams.filter((row) => row.fx_laser.total > 0);
    // `sceneProbe` reads the three.js scene, not the sim, so it carries no tick
    // of its own; the tick column is the poll's wall time at the speed this run
    // booted at, which is what makes a beam latency comparable between speeds.
    const beamTicks = (seconds) => Math.round(seconds * ticksPerSecond);
    table(`  the scene while the disc engages the Rhino (speed ${config.gameSpeed}`
        + `, ${ticksPerSecond} ticks/s)`,
    beams.slice(-6).map((row) => ({
        t: row.t, ticks: beamTicks(row.t), lasers: row.fx_laser.total, visible: row.fx_laser.visible,
        colors: [...new Set(row.fx_laser.colors)].join(','), mclinks: row.fx_mclink.total,
    })), ['t', 'ticks', 'lasers', 'visible', 'colors', 'mclinks']);

    section('phase 2 -- the beam (SPEC-LASER-2)');
    expect(withBeam.length > 0, 'the disc drew a beam when it fired',
        { polls: beams.length, seconds: beams[beams.length - 1]?.t,
            ticks: beamTicks(beams[beams.length - 1]?.t ?? 0) });
    expect(withBeam.some((row) => row.fx_laser.visible > 0), 'and the beam mesh was visible',
        { visible: withBeam.map((row) => row.fx_laser.visible) });
    const beamColors = [...new Set(withBeam.flatMap((row) => row.fx_laser.colors))];
    expect(beamColors.length > 0 && beamColors.every((color) => color === 'd800b8'),
        'in the retail [DiskLaser] LaserInnerColor 216,0,184 = d800b8',
        { colors: beamColors });
    await page.evaluate(() => window.__e2eCast.discA.unitOrderTrait.cancelAllTasks());

    // -------------------------------------- phase 3: the link on the 2x2 plant
    await caption(page, 'Phase 3 · AC-5 · the link: DISKRAY on, no mc beam'
        + '\nit starts only OVER the foundation (SPEC-DRAIN-17)');
    const approach = await approachAndLink(page, 'discA', 'plant', log);
    table('  discA flying onto the GAPOWR', approach.rows.slice(-8), DISC_COLUMNS);
    expect(approach.linked, 'the disc linked to the 2x2 plant', {
        polls: approach.rows.length, last: approach.rows[approach.rows.length - 1],
    });

    const settledA = approach.settled;
    const wantPlant = retailCoord(built.plant);
    section('phase 3 -- the coordinate and the link (AC-5; SPEC-DRAIN-19, -17, -15)');
    // The link claims come before the parking claim on purpose: the link is
    // what happens first, and a broken hover-park would otherwise mask the
    // "never linked off the foundation" reading behind a coordinate failure.
    const linkedOff = approach.rows.filter((row) => row.linked && row.over === false);
    expect(approach.rows.some((row) => row.over === false),
        'the series really contains polls taken off the foundation, so the next test bites',
        { polls: approach.rows.length, off: approach.rows.filter((row) => row.over === false).length });
    expect(linkedOff.length === 0,
        'no poll ever showed a link while the disc was off the plant\'s foundation (SPEC-DRAIN-17)',
        { offFoundationLinks: linkedOff.map((row) => `${row.t}s ${row.tile}`),
            linkedAt: approach.linkedAt && `${approach.linkedAt.t}s ${approach.linkedAt.tile}` });
    expect(settledA.x === wantPlant.x && settledA.y === wantPlant.y,
        'the disc sits on retail\'s coordinate of the 2x2 plant, delta 0,0',
        { got: { x: settledA.x, y: settledA.y }, want: wantPlant,
            delta: { x: settledA.x - wantPlant.x, y: settledA.y - wantPlant.y },
            tile: built.plant.tile, foundation: built.plant.foundation });

    const linkedScene = await page.evaluate(sceneProbe, [['anim_DISKRAY', 'fx_mclink']]);
    log(`  scene while linked: ${JSON.stringify(linkedScene)}`);
    expect(linkedScene.anim_DISKRAY.visible > 0,
        'the looping DISKRAY drain anim is in the scene and visible while the link holds (AC-5; SPEC-DRAIN-15)',
        linkedScene.anim_DISKRAY);
    expect(linkedScene.fx_mclink.total === 0,
        'and the borrowed mind-control beam is not drawn at all (AC-5)',
        linkedScene.fx_mclink);

    // ------------------------ phase 4: what one link does to a whole house
    await caption(page, 'Phase 4 · SPEC-DRAIN-21 · one link, three plants'
        + '\nthe drain flag is house-wide, not per building');
    const plantDrained = await buildingPhase(page, 'plant');
    const reactorDrained = await buildingPhase(page, 'reactor');
    const bioDrained = await buildingPhase(page, 'bio');
    table('  GAPOWR while the house is drained', plantDrained, BUILDING_COLUMNS);
    table('  NANRCT while the house is drained', reactorDrained, BUILDING_COLUMNS);
    table('  YAPOWR while the house is drained', bioDrained, BUILDING_COLUMNS);

    section('phase 4 -- the house-wide animation rule (SPEC-DRAIN-5, -21, -22, -23)');
    expect(plantDrained.every((row) => row.drained && row.houseDrained),
        'the GAPOWR itself is the drained building',
        { drained: plantDrained.map((row) => row.drained) });
    expect(plantDrained.every((row) => row.powerLevel === PowerLevel.Low),
        'and the whole house reads Low power while drained, whatever its surplus',
        { level: plantDrained.map((row) => row.power), output: plantDrained[0].houseOutput,
            drain: plantDrained[0].houseDrain });
    expect(noneVisible(plantDrained) && allPaused(plantDrained) && !framesMoved(plantDrained),
        'the drained GAPOWR\'s ACTIVE slots are hidden, paused and frozen',
        { visible: plantDrained.map((row) => row.activeVisible),
            states: plantDrained.map((row) => row.states),
            frames: plantDrained.map((row) => row.activeFrames) });
    expect(!reactorDrained.every((row) => row.drained) && reactorDrained.every((row) => row.houseDrained),
        'the NANRCT holds no link of its own -- only the house flag',
        { drained: reactorDrained.map((row) => row.drained),
            house: reactorDrained.map((row) => row.houseDrained) });
    expect(noneVisible(reactorDrained) && allPaused(reactorDrained),
        'and it stops anyway, because the flag is house-wide',
        { visible: reactorDrained.map((row) => row.activeVisible),
            states: reactorDrained.map((row) => row.states) });
    expect(reactorDrained.every((row) => row.lowPowerSlots > 0 && row.lowPowerVisible === row.lowPowerSlots),
        'the NANRCT shows its LowPower art in place of the stopped slots',
        { visible: reactorDrained.map((row) => row.lowPowerVisible), slots: reactorDrained[0].lowPowerSlots });
    // The baseline has to be worth comparing against: a YAPOWR drawing no
    // ACTIVE slot at all would satisfy the identity below with 0 === 0.
    expect(bioBefore.every((row) => row.activeSlots > 0 && row.activeVisible > 0) && !anyPaused(bioBefore),
        'the undrained YAPOWR baseline draws a running ACTIVE look at all',
        { slots: bioBefore.map((row) => row.activeSlots),
            visible: bioBefore.map((row) => row.activeVisible),
            states: bioBefore.map((row) => row.states) });
    // An identity against that baseline, not a slot count: YAPOWR may
    // legitimately draw one of its two ACTIVE looks rather than both, and what
    // SPEC-DRAIN-23 claims is that the drain changes NOTHING -- the rules key
    // `PoweredSpecial=yes` without the matching art key -- not that any
    // particular number of slots is on screen. Pinning the number would redden
    // on an art change that the clause does not speak about.
    expect(bioDrained.every((row) => row.activeSlots === bioBefore[0].activeSlots
            && row.activeVisible === bioBefore[0].activeVisible)
            && !anyPaused(bioDrained) && framesMoved(bioDrained),
        'the YAPOWR keeps turning: the rules key without the art key changes nothing',
        { baselineSlots: bioBefore[0].activeSlots, baselineVisible: bioBefore[0].activeVisible,
            slots: bioDrained.map((row) => row.activeSlots),
            visible: bioDrained.map((row) => row.activeVisible),
            states: bioDrained.map((row) => row.states),
            frames: bioDrained.map((row) => row.activeFrames) });

    // ------------------------------- phase 5: two discs on one building
    await caption(page, 'Phase 5 · SPEC-DRAIN-20 · two discs, one point'
        + '\nretail stacks them; only one holds the link');
    const second = await approachAndLink(page, 'discB', 'plant', log, { requireLink: false });
    table('  discB joining discA on the plant', second.rows.slice(-8), DISC_COLUMNS);
    const pair = await page.evaluate(() => {
        const cast = window.__e2eCast;
        const read = (disc) => {
            const offset = disc.position.getTileOffset();
            return {
                id: disc.id, tile: `${disc.tile.rx},${disc.tile.ry}`,
                x: disc.tile.rx * 256 + offset.x, y: disc.tile.ry * 256 + offset.y,
                drainTarget: disc.drainTrait?.getTarget()?.id ?? null,
            };
        };
        return { a: read(cast.discA), b: read(cast.discB) };
    });
    log(`  discA ${JSON.stringify(pair.a)}  discB ${JSON.stringify(pair.b)}`);

    section('phase 5 -- two discs stack on one coordinate (SPEC-DRAIN-20, -3)');
    expect(second.settled.over === true,
        'the second disc reached the plant\'s foundation rather than being turned away',
        { polls: second.rows.length, settled: second.settled });
    expect(pair.b.x === wantPlant.x && pair.b.y === wantPlant.y,
        'the second disc settled on the same retail coordinate, delta 0,0',
        { got: { x: pair.b.x, y: pair.b.y }, want: wantPlant,
            delta: { x: pair.b.x - wantPlant.x, y: pair.b.y - wantPlant.y } });
    expect(pair.a.x === pair.b.x && pair.a.y === pair.b.y && pair.a.tile === pair.b.tile,
        'both discs occupy the identical point, the second hidden behind the first',
        pair);
    expect((pair.a.drainTarget !== null) !== (pair.b.drainTarget !== null),
        'exactly one of them holds the link -- one drainer per building',
        { a: pair.a.drainTarget, b: pair.b.drainTarget, plant: built.plant.id });

    // ------------------------------------------- phase 6: the cell break
    await caption(page, 'Phase 6 · AC-1 · AC-4 · AC-5 · the cell break'
        + '\nno range test: every 16 ticks, whose cell is this?');
    const holder = pair.a.drainTarget !== null ? 'discA' : 'discB';
    const passenger = holder === 'discA' ? 'discB' : 'discA';
    log(`  ${holder} holds the link; ordering it one tile off the foundation`);
    // Three tiles back toward the anchor: off the foundation, still inside the
    // framed stage and on no other building, so the break is watched rather
    // than inferred.
    const away = { rx: built.plant.tile.rx - anchor.sx * 3, ry: built.plant.tile.ry + anchor.sy * 3 };
    log(`  moving ${holder} to ${away.rx},${away.ry}`);
    await watchLink(page, holder, 'plant');
    await orderMove(page, holder, away.rx, away.ry);
    const breaking = [];
    for (let poll = 0; poll < BREAK_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const row = { t: Number((((poll + 1) * POLL_MS) / 1000).toFixed(2)), ...(await page.evaluate(discProbe, [holder, 'plant'])) };
        breaking.push(row);
        if (row.drainTarget === null && row.over === false) break;
    }
    const link = await stopWatchingLink(page);
    table(`  ${holder} leaving the plant`, breaking.slice(0, 12), DISC_COLUMNS);
    log(`  link watch: ${JSON.stringify(link)}`);

    section(`phase 6 -- the ${CELL_CHECK_PERIOD}-tick cell test (AC-1, AC-4, AC-5; SPEC-DRAIN-7)`);
    expect(link.firstOffTick !== null, 'the disc really left the foundation (AC-4)',
        { lastOver: link.lastOverTick, firstOff: link.firstOffTick, frames: link.frames });
    expect(link.firstUnlinkedTick !== null, 'and the link really ended (AC-4)',
        { lastLinked: link.lastLinkedTick, firstUnlinked: link.firstUnlinkedTick });
    // The grace below is derived from `requestAnimationFrame` samples, so a run
    // that rendered a handful of coarse frames could straddle the departure and
    // the release in one of them and collapse a 40-tick violation to `grace = 0`.
    // What forbids that is sampling DENSITY, not a frame count: unlike phase 1's
    // fixed window, this one is self-terminating -- it exits at the first poll
    // where the disc is off and unlinked -- so an absolute floor both passes a
    // long, sparsely sampled watch (the collapse case itself) and reddens a
    // short, perfectly resolved one. One rendered frame per two ticks watched is
    // the quantity that actually makes a single frame too short to span the
    // departure and the release, and it holds at any game speed and any window
    // length; the small absolute floor below it only catches a watch that
    // rendered essentially nothing.
    expect(link.frames * 2 >= link.firstUnlinkedTick - link.startTick,
        'the break was sampled densely enough to resolve it -- at least one rendered frame per two ticks watched',
        { frames: link.frames, ticksWatched: link.firstUnlinkedTick - link.startTick,
            startTick: link.startTick, firstUnlinkedTick: link.firstUnlinkedTick });
    expect(link.frames >= 8, 'and the break was watched over rendered frames at all',
        { frames: link.frames, startTick: link.startTick });
    const grace = link.firstUnlinkedTick - link.firstOffTick;
    log(`  the link outlived the disc's departure by ${grace} ticks = `
        + `${((grace / ticksPerSecond) * 1000).toFixed(0)} ms at speed ${config.gameSpeed}; `
        + `the cell test runs every ${CELL_CHECK_PERIOD} ticks `
        + `(${((CELL_CHECK_PERIOD / ticksPerSecond) * 1000).toFixed(0)} ms)`);
    // What `grace >= 0` actually bites is a release fired while the disc was
    // still standing on the foundation -- a link torn down on the move ORDER
    // rather than on the cell test. It is NOT the no-range-test claim: a
    // weapon-range release fires strictly after the disc leaves the building,
    // so it would yield a positive grace and slip past this leg.
    expect(grace >= 0,
        'the link survived the move order itself -- it outlived the disc\'s departure from the foundation',
        { firstOffTick: link.firstOffTick, firstUnlinkedTick: link.firstUnlinkedTick, graceTicks: grace });
    // Deliberately `>= 0` and not `> 0`, against the round-5 brief: the release
    // lands on the first `currentTick % 16 == CELL_CHECK_PHASE` after the disc
    // leaves (`DrainTrait.ts:83`), so a departure that happens ON that tick is
    // released in the same tick and a grace of 0 is retail-legal, not a defect.
    // Demanding `> 0` would make the test fail on 1 run in 16 for a correct
    // engine -- it would be a test of tick phase, not of the rule.
    //
    // The window is where AC-1 lives, together with the unit-level range
    // counter ('AC-2: no weapon-range test remains' in
    // src/test/game/FloatingDiscDrain.test.ts): the disc spends the approach
    // and the move-off inside and then outside the weapon's 1.5 cells, and
    // nothing happens to the link until its own cell stops being the plant's,
    // at which point the very next cell test kills it. This window bounds WHEN
    // the release happened, not WHAT decided it -- a range test with a reach of
    // about a cell would also fire inside 16 ticks, since the disc crosses a
    // tile in far less than that; what excludes a range test is the unit-level
    // range-read counter cited above, not this bound. The exact period -- 16 and
    // not 8 -- is pinned in the unit test ('AC-1: the period is exactly 16
    // ticks'), which drives `currentTick` by hand; a live bound cannot. One
    // break samples a recurrence exactly once, so a live assertion on the period
    // is only right for the departure phases where a period-8 engine agrees with
    // a period-16 one -- about half of them -- and tick-aligning the watcher
    // would not change that, so do not "improve" this into a tick-aligned probe.
    expect(grace <= CELL_CHECK_PERIOD,
        'and it died on the next cell test, inside the retail '
        + `${CELL_CHECK_PERIOD}-tick window -- the link is held by the cell, not by range (AC-1, AC-4)`,
        { graceTicks: grace, graceMs: Math.round((grace / ticksPerSecond) * 1000),
            windowTicks: CELL_CHECK_PERIOD, gameSpeed: config.gameSpeed, ticksPerSecond,
            framesLinkedOffFoundation: link.framesLinkedOffFoundation });

    const released = await buildingPhase(page, 'plant');
    const reactorReleased = await buildingPhase(page, 'reactor');
    table('  GAPOWR after the link broke', released, BUILDING_COLUMNS);
    table('  NANRCT after the link broke', reactorReleased, BUILDING_COLUMNS);
    const afterScene = await page.evaluate(sceneProbe, [['anim_DISKRAY', 'fx_mclink']]);
    log(`  scene after the break: ${JSON.stringify(afterScene)}`);

    expect(released.every((row) => !row.drained && !row.houseDrained),
        'the plant and the house are undrained again',
        { drained: released.map((row) => row.drained) });
    expect(released.every((row) => row.powerLevel === PowerLevel.Normal),
        'and the house is back to Normal power',
        { level: released.map((row) => row.power) });
    expect(allVisible(released) && !anyPaused(released) && framesMoved(released),
        'the GAPOWR animates again',
        { visible: released.map((row) => row.activeVisible), frames: released.map((row) => row.activeFrames) });
    expect(allVisible(reactorReleased) && reactorReleased.every((row) => row.lowPowerVisible === 0),
        'the NANRCT is back too, its LowPower art hidden again',
        { visible: reactorReleased.map((row) => row.activeVisible),
            lowPower: reactorReleased.map((row) => row.lowPowerVisible) });
    expect(afterScene.anim_DISKRAY.visible === 0,
        'the DISKRAY loop stopped with the link (AC-5; SPEC-DRAIN-15)', afterScene.anim_DISKRAY);
    // AC-5's second half is about BOTH marks: the mind-control beam the drain
    // used to borrow must be absent after the break as it was during it.
    expect(afterScene.fx_mclink.total === 0,
        'and no mind-control beam appeared when the link ended either (AC-5)', afterScene.fx_mclink);

    // ------------------------------------- phase 7: the 4x3 refinery
    await caption(page, 'Phase 7 · SPEC-DRAIN-19 · a 4x3 foundation'
        + '\nthe coordinate is foundation x 128, not the centre tile');
    await page.evaluate((key) => window.__e2eCast[key].unitOrderTrait.cancelAllTasks(), passenger);
    const refinery = await approachAndLink(page, holder, 'refinery', log);
    table(`  ${holder} flying onto the GAREFN`, refinery.rows.slice(-8), DISC_COLUMNS);
    const settledR = await page.evaluate(discProbe, [holder]);
    const wantRefinery = retailCoord(built.refinery);

    section('phase 7 -- the refinery coordinate (SPEC-DRAIN-19)');
    expect(refinery.linked, 'the disc linked to the 4x3 refinery',
        { polls: refinery.rows.length, last: refinery.rows[refinery.rows.length - 1] });
    expect(settledR.x === wantRefinery.x && settledR.y === wantRefinery.y,
        'and sits on retail\'s coordinate of the 4x3, delta 0,0',
        { got: { x: settledR.x, y: settledR.y }, want: wantRefinery,
            delta: { x: settledR.x - wantRefinery.x, y: settledR.y - wantRefinery.y },
            foundation: built.refinery.foundation, tile: built.refinery.tile });

    // -------------------------------- phase 8: the building it cannot reach
    const far = orFail(await farPlantSpot(page), 'find a far building spot');
    await caption(page, `Phase 8 · SPEC-DRAIN-16 · a plant ${far.distance} tiles away`
        + `\n${far.water} water tiles on the way; no stopping at weapon range`);
    log(`  far spot ${far.rx},${far.ry}: ${far.distance} tiles from the anchor, `
        + `${far.water} water tiles on the straight line`);
    const farSpawn = orFail(await spawnOnTile(page, 'GAPOWR', ObjectType.Building, far, { house: 'enemy' }),
        'spawn the far plant');
    built.far = await addToCast(page, 'far', farSpawn.id);
    const scouted = orFail(await reveal(page, farSpawn.tile, 6), 'reveal the far plant');
    log(`  far plant ${built.far.name}#${built.far.id} of ${built.far.owner} at `
        + `${built.far.tile.rx},${built.far.tile.ry}; shrouded after the reveal: ${scouted.shrouded}`);
    expect(scouted.shrouded === false,
        'the far plant is scouted, so the attack order is not dropped for shroud',
        scouted);

    // The one camera move of the run: the far plant is by construction outside
    // the stage's frame, and nothing may be asserted off camera.
    // The FREE disc, not the one still holding the refinery: a drainer keeps
    // its link until it leaves the cell, and what an order given to an already
    // draining disc does is a different question from this one -- measured
    // while writing this scenario, such a disc does not move at all.
    await page.evaluate((key) => window.__e2eCast[key].unitOrderTrait.cancelAllTasks(), passenger);
    // Reveal before framing here too (AC-7): the local `reveal` above cleared a
    // radius around the plant's top-left tile for the ORDER, `revealCast` is
    // what promises the disc AND the plant's whole 2x2 are out of the black for
    // the camera -- the crossing is asserted on, so it may not happen in the
    // shroud any more than off screen.
    const farRevealed = await revealCast(page, [passenger, 'far']);
    log(`  revealed for the crossing ${JSON.stringify(farRevealed)}`);
    expect(farRevealed.clear, 'the crossing disc and the far plant are both out of the shroud (AC-7)',
        farRevealed);
    const farFramed = await frameCast(page, [passenger, 'far']);
    log(`  reframed on the crossing ${JSON.stringify(farFramed)}`);
    expect(farFramed.visible,
        'the disc and the far plant are both on screen for the crossing (AC-7)', farFramed);

    const crossingStart = await page.evaluate(discProbe, [passenger, 'far']);
    expect(crossingStart.drainTarget === null, 'the disc that flies the crossing starts free of any link',
        crossingStart);
    const crossing = await approachAndLink(page, passenger, 'far', log, { polls: APPROACH_POLLS * 2 });
    const wantFar = retailCoord(built.far);
    const crossingStartTick = crossing.rows[0].tick;
    const distances = crossing.rows.map((row) => ({
        t: row.t, ticks: row.tick - crossingStartTick,
        tile: row.tile, over: row.over, tasks: row.tasks, drainTarget: row.drainTarget,
        // Carried over explicitly: the last assertion of the phase filters on
        // `linked`, and `discProbe` reports only `drainTarget` -- a row without
        // this field made that filter read `undefined` and pass on anything.
        linked: row.drainTarget === built.far.id,
        toCoord: Math.round(Math.hypot(row.x - wantFar.x, row.y - wantFar.y)),
    }));
    table(`  the crossing, in leptons to the target coordinate (speed ${config.gameSpeed}`
        + `, ${ticksPerSecond} ticks/s)`, distances,
    ['t', 'ticks', 'tile', 'toCoord', 'over', 'tasks', 'drainTarget']);

    section('phase 8 -- a building across the map (SPEC-DRAIN-19, -16)');
    const startDistance = distances[0].toCoord;
    const endDistance = distances[distances.length - 1].toCoord;
    expect(startDistance > 8 * LEPTONS,
        'the target really was a long way off when the order was given',
        { leptons: startDistance, tiles: Number((startDistance / LEPTONS).toFixed(1)) });
    expect(crossing.linked, 'the disc crossed the map and linked -- a flying drainer has no unreachable building',
        { polls: crossing.rows.length, last: distances[distances.length - 1] });
    expect(endDistance === 0,
        'it ended ON the coordinate, not standing off at the drain weapon\'s 1.5-cell range (384 leptons)',
        { endLeptons: endDistance, weaponRangeLeptons: Math.round(1.5 * LEPTONS),
            closest: Math.min(...distances.map((row) => row.toCoord)) });
    const settledFar = crossing.settled;
    expect(settledFar.x === wantFar.x && settledFar.y === wantFar.y,
        'on retail\'s coordinate for that plant too, delta 0,0',
        { got: { x: settledFar.x, y: settledFar.y }, want: wantFar,
            delta: { x: settledFar.x - wantFar.x, y: settledFar.y - wantFar.y } });
    expect(distances.filter((row) => row.linked && row.over === false).length === 0,
        'and no link to it existed for a single poll of the flight',
        { offFoundationLinks: distances.filter((row) => row.linked && row.over === false) });

    await page.evaluate(() => {
        const cast = window.__e2eCast;
        for (const key of ['discA', 'discB']) cast[key].unitOrderTrait.cancelAllTasks();
    });
    const ids = await page.evaluate(() => [window.__e2eCast.discA.id, window.__e2eCast.discB.id]);
    await despawnOwned(page, ids);
    await caption(page, 'disc-drain · done'
        + '\nAC-1 · AC-4 · AC-5 · AC-6 · AC-7 discharged');
}
