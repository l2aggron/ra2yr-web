// A loaded Battle Fortress drives closer than an empty one, in one boot: the
// transport's OWN weapon range is clamped to the shortest passenger primary,
// and a gunner's weapon is exempt from that clamp.
//
// Retail reference:
// - TechnoClass::GetWeaponRange @0x7012C0 walks an OpenTopped transport's
//   passenger list, skips anyone without a weapon and takes the minimum; the
//   transport's own range is the smaller of that and its own.  A gunner's shot
//   resolves its range on the PASSENGER, so the gunner keeps the passenger's
//   range plus [CombatDamage] OpenToppedRangeBonus.
// - ModEnc's OpenTopped page and the C&C wiki's Battle Fortress article say the
//   same thing from the player's side: a loaded Fortress closes the distance
//   instead of firing its built-in gun from where it stands.
//
// Spec: kflow/specs/open-topped.md SPEC-OT-17.  Task criterion: AC-4.
//
// Why an [ADOG] and not an [INIT] for the driving legs.  [GoodTeeth] is
// Range=1.5, FireInTransport=no, LimboLaunch=yes, so `canFireFromInside`
// refuses it twice and the dog produces NO gunner at all -- while
// `getShortestPassengerRange` still reads its primary, which is exactly the
// case SPEC-OT-17 records.  That isolates the clamp from every gunner
// behaviour, and it makes the clamp min(5.5, 1.5) = 1.5 against an empty 5.5:
// about four tiles of difference on screen.  An Initiate would only move it
// 5.5 -> 4.5, and it would shoot back from inside as well.
//
// The static leg at the end is the other half of AC-4, and the half a
// range-only check would miss: an [INIT] boarded into the EMPTY Fortress drops
// its own gun 5.5 -> 4.5, while the gunner weapon built for that Initiate still
// reports PsychicJab 4.5 + OpenToppedRangeBonus 2 = 6.5 -- the `effectSource`
// exemption.
//
// The geometry is measured, never assumed.  `foundationAllowance` is
// `ceil(min(w,h)/2)` for a building whose both dimensions exceed one, and 0 for
// everything else (`RangeHelper.foundationAllowance`); the approach stops at
// `weapon.range + allowance` (`MoveInWeaponRangeTask.isCloseEnoughToDest` ->
// `RangeHelper.isInWeaponRange`).  So the scenario reads the targets'
// foundations out of the running match rather than hard-coding a Tesla
// Reactor's 3x2.  The lane is found in-page too: a direction whose tiles are
// all passable for a [BFRT], with room for two parallel lanes.  When no
// direction works the run fails as "the stage is wrong" with the lane report
// printed, not as a behaviour failure.
import {
    ObjectType, OrderType, EventType,
    spawnCast, spawnOnTile, castSelect, castStop, orFail,
    sample, markAction, caption, captionOff, revealCast, frameCast,
} from '../lib/game.mjs';

export const description =
    'A loaded Battle Fortress drives closer than an empty one: its own weapon range '
  + 'is clamped to the shortest passenger primary';

export const map = 'bayopigs.map';

/** Sampling period. The drive covers ~14 tiles at [BFRT] Speed=4. */
const POLL_MS = 200;
/** How long the two drives get before the phase gives up (60 s at POLL_MS). */
const DRIVE_POLLS = 300;
/** How long an ordered boarding gets before the scripted load takes over. */
const BOARD_POLLS = 80;
/** How long the gunner list gets to catch up with a new passenger (~3 s). */
const GUNNER_POLLS = 15;
/** How long a spawned building gets to finish its buildup before it is shot at. */
const BUILDUP_MS = 2000;

/**
 * Tiles between the target and the Fortress that starts the lane, longest
 * first: 14 gives the empty Fortress a long, watchable drive, and 8 still
 * leaves it two tiles of approach past its 5.5-tile stand-off.
 */
const LANE_TILES = [14, 12, 10, 8];
/**
 * Tiles between the two parallel lanes, widest first, so neither Fortress
 * blocks the other and neither target's 3x2 foundation reaches the other lane.
 */
const LANE_SEPARATION = [6, 5, 4];
/** Tiles between the cast anchor (the MCV) and the near end of a lane. */
const LANE_START_GAP = 3;
/** How far a measured stop distance may sit from `range + allowance`, in tiles. */
const STOP_TOLERANCE = 1;
/** The gap between the two stops a player is meant to see, in tiles. */
const MIN_STOP_GAP = 3;

/** The two weapon ranges the whole scenario turns on, straight out of rulesmd. */
const OWN_RANGE = 5.5;      // [20mmRapid]
const DOG_RANGE = 1.5;      // [GoodTeeth]
const JAB_RANGE = 4.5;      // [PsychicJab]

// ---------------------------------------------------------------- page probes

/**
 * Find two parallel lanes a [BFRT] can actually drive, and say what was walked.
 *
 * The direction is chosen by heading toward the map's middle -- a start
 * location sits in a corner, so that is where the open ground is -- and every
 * candidate direction is then walked tile by tile: every lane tile must be
 * passable for the Fortress's speed type, the three spawn tiles and the 4x3
 * block that takes the target building must additionally hold no object, and
 * the tile behind the loaded lane's start must take infantry (the dog spawns
 * there).  Shapes are tried longest-and-widest first and relaxed from there,
 * because a start location's surroundings differ per map and per corner; the
 * shortest shape offered still leaves the empty Fortress's 5.5-tile stand-off
 * two tiles of approach.  The report lists every shape and direction walked and
 * the tile that stopped it, so a stage failure names itself.
 */
const findLanes = (page, { lengths, separations, startGap, vehicleType }) => page.evaluate(
    ([lens, seps, gap, type]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const anchor = debug.localPlayer.getOwnedObjects()
            .find((object) => object.isUnit?.() && object.isSpawned);
        if (!anchor) return { error: 'the local player owns no spawned unit to anchor the lanes on' };
        const fortRules = game.rules.getObject('BFRT', type);
        const size = game.map.mapBounds.getFullSize();
        const middle = { rx: size.width / 2, ry: size.height / 2 };
        const passable = (rx, ry, { asInfantry = false, mustBeEmpty = false } = {}) => {
            const tile = game.map.tiles.getByMapCoords(rx, ry);
            if (!tile) return { ok: false, why: `no tile at ${rx},${ry}` };
            if (mustBeEmpty && game.map.tileOccupation.getObjectsOnTile(tile).length) {
                return { ok: false, why: `${rx},${ry} is occupied` };
            }
            return game.map.terrain.getPassableSpeed(tile, fortRules.speedType, asInfantry, false) > 0
                ? { ok: true }
                : { ok: false, why: `${rx},${ry} is impassable (infantry: ${asInfantry})` };
        };
        const directions = [
            [1, 0], [0, 1], [-1, 0], [0, -1],
            [1, 1], [1, -1], [-1, 1], [-1, -1],
        ].sort((a, b) => {
            const toward = ([dx, dy]) =>
                (dx * (middle.rx - anchor.tile.rx) + dy * (middle.ry - anchor.tile.ry))
                / Math.hypot(dx, dy);
            return toward(b) - toward(a);
        });
        const report = [];
        for (const len of lens) {
            for (const sep of seps) {
                for (const [dx, dy] of directions) {
                    const perpendicular = [-dy, dx];
                    const lanes = {};
                    let failure = null;
                    for (const [name, side] of [['empty', -1], ['loaded', 1]]) {
                        const offset = side * Math.round(sep / 2);
                        const start = {
                            rx: anchor.tile.rx + dx * gap + perpendicular[0] * offset,
                            ry: anchor.tile.ry + dy * gap + perpendicular[1] * offset,
                        };
                        // The tile behind the start is where the dog spawns; the
                        // lane itself runs from the start to the target tile.
                        let step = passable(start.rx - dx, start.ry - dy,
                            { asInfantry: true, mustBeEmpty: true });
                        if (step.ok) step = passable(start.rx, start.ry, { mustBeEmpty: true });
                        for (let along = 1; step.ok && along <= len; along++) {
                            step = passable(start.rx + dx * along, start.ry + dy * along);
                        }
                        const target = { rx: start.rx + dx * len, ry: start.ry + dy * len };
                        for (let fx = 0; step.ok && fx < 4; fx++) {
                            for (let fy = 0; step.ok && fy < 3; fy++) {
                                step = passable(target.rx + fx, target.ry + fy, { mustBeEmpty: true });
                            }
                        }
                        if (!step.ok) { failure = `${name}: ${step.why}`; break; }
                        lanes[name] = { start, target };
                    }
                    report.push({
                        shape: `${len}x${sep}`, direction: `${dx},${dy}`,
                        ok: !failure, why: failure ?? '-',
                    });
                    if (!failure) {
                        return {
                            anchor: { rx: anchor.tile.rx, ry: anchor.tile.ry },
                            direction: { dx, dy },
                            length: len,
                            separation: sep,
                            speedType: fortRules.speedType,
                            lanes,
                            dog: { rx: lanes.loaded.start.rx - dx, ry: lanes.loaded.start.ry - dy },
                            report,
                        };
                    }
                }
            }
        }
        return { error: `no direction offers two lanes of any shape in ${lens.join('/')}`, report };
    }, [lengths, separations, startGap, vehicleType],
);

/**
 * Put an object `spawnCast` cannot create into the cast, by id.
 *
 * `spawnCast` builds every member through `createUnitForPlayer`, which throws
 * for a building (`Game.ts:549`), so the two targets come from `spawnOnTile`
 * and are registered here -- `revealCast`, `frameCast` and every probe below
 * address the cast by key.
 */
const castAdopt = (page, key, id) => page.evaluate(([name, objectId]) => {
    const cast = window.__e2eCast;
    if (!cast) throw new Error('castAdopt: no cast on the page (spawnCast first)');
    const object = window.__ra2debug.game.getObjectById(objectId);
    if (!object) throw new Error(`castAdopt: no object with id ${objectId}`);
    cast[name] = object;
    return { key: name, id: object.id, name: object.name, rx: object.tile.rx, ry: object.tile.ry };
}, [key, id]);

/**
 * A free tile that takes infantry within `radius` of a cast member -- where the
 * static leg's Initiate is spawned, next to a Fortress that has just finished
 * driving and whose final tile is not known before the run.
 */
const freeTileNear = (page, key, radius, speedType) => page.evaluate(([name, rings, speed]) => {
    const game = window.__ra2debug.game;
    const from = window.__e2eCast[name];
    for (let ring = 1; ring <= rings; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                const tile = game.map.tiles.getByMapCoords(from.tile.rx + dx, from.tile.ry + dy);
                if (!tile) continue;
                if (game.map.tileOccupation.getObjectsOnTile(tile).length) continue;
                if (game.map.terrain.getPassableSpeed(tile, speed, true, false) > 0) {
                    return { rx: tile.rx, ry: tile.ry, ring };
                }
            }
        }
    }
    return { error: `no free infantry tile within ${rings} tiles of ${name}` };
}, [key, radius, speedType]);

/** The rules numbers this scenario's arithmetic depends on, read out of the match. */
const stageRules = (page) => page.evaluate(() => {
    const cast = window.__e2eCast;
    const combat = window.__ra2debug.game.rules.combatDamage;
    // RangeHelper.foundationAllowance: a building's centre is half a foundation
    // away from the cell the shot crosses to, and only a building whose BOTH
    // dimensions exceed one gets the allowance.
    const allowanceOf = (object) => {
        if (!object.isBuilding?.()) return 0;
        const foundation = object.getFoundation();
        return foundation.width > 1 && foundation.height > 1
            ? Math.ceil(Math.min(foundation.width, foundation.height) / 2)
            : 0;
    };
    const foundationOf = (object) => {
        const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
        return `${foundation.width}x${foundation.height}`;
    };
    return {
        openToppedRangeBonus: combat.openToppedRangeBonus,
        fortWeapon: cast.emptyFort.primaryWeapon.rules.name,
        fortRawRange: cast.emptyFort.primaryWeapon.rules.range,
        dogWeapon: cast.dog.primaryWeapon.rules.name,
        dogRange: cast.dog.primaryWeapon.range,
        dogFireInTransport: cast.dog.primaryWeapon.rules.fireInTransport,
        dogLimboLaunch: !!cast.dog.primaryWeapon.rules.limboLaunch,
        targetA: {
            name: cast.targetA.rules.name, hp: cast.targetA.healthTrait.getHitPoints(),
            foundation: foundationOf(cast.targetA), allowance: allowanceOf(cast.targetA),
        },
        targetB: {
            name: cast.targetB.rules.name, hp: cast.targetB.healthTrait.getHitPoints(),
            foundation: foundationOf(cast.targetB), allowance: allowanceOf(cast.targetB),
        },
    };
});

/** What `Weapon.get range` answers for one Fortress's own gun right now. */
const fortState = (page, key) => page.evaluate((name) => {
    const fort = window.__e2eCast[name];
    const openTopped = fort.openToppedTrait;
    return {
        tick: window.__ra2debug.game.currentTick,
        tile: `${fort.tile.rx},${fort.tile.ry}`,
        passengers: fort.transportTrait.units.map((unit) => `${unit.name}#${unit.id}`).join(' ') || '-',
        passengerCount: fort.transportTrait.units.length,
        ownWeapon: fort.primaryWeapon.rules.name,
        ownRange: fort.primaryWeapon.range,
        ownRawRange: fort.primaryWeapon.rules.range,
        shortestPassengerRange: openTopped?.getShortestPassengerRange(fort) ?? null,
        armedPassengers: openTopped?.getArmedPassengerCount() ?? null,
        gunners: (openTopped?.getGunners() ?? []).map((gunner) =>
            `${gunner.weapon.rules.name}@${gunner.weapon.range}`).join(' ') || '-',
    };
}, key);

/** The gunner weapon the transport hosts for its passenger, if it has one yet. */
const gunnerState = (page, key) => page.evaluate((name) => {
    const gunners = window.__e2eCast[name].openToppedTrait?.getGunners() ?? [];
    const first = gunners[0];
    return {
        count: gunners.length,
        weapon: first?.weapon.rules.name ?? null,
        rawRange: first?.weapon.rules.range ?? null,
        rangeBonus: first?.weapon.rangeBonus ?? null,
        range: first?.weapon.range ?? null,
        effectSource: first?.weapon.effectSource
            ? `${first.weapon.effectSource.name}#${first.weapon.effectSource.id}` : null,
    };
}, key);

/**
 * Order both Fortresses at their targets inside ONE bridge call, so both drives
 * start on the same tick and the two stop distances are comparable.
 */
const attackBoth = (page, orders, orderType) => page.evaluate(([pairs, order]) => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    const startTick = debug.game.currentTick;
    for (const [who, target] of pairs) {
        debug.actionsApi.orderUnits([cast[who].id], order, cast[target].id);
    }
    return { startTick, endTick: debug.game.currentTick };
}, [orders, orderType]);

/** One sample of the drive: where each Fortress is, what it is doing, what it reaches. */
const driveProbe = () => {
    const debug = window.__ra2debug;
    const cast = window.__e2eCast;
    // Centre to centre, the way RangeHelper measures: a building's centre sits
    // half a foundation from its origin tile.
    const centre = (object) => {
        const foundation = object.getFoundation?.() ?? { width: 1, height: 1 };
        return {
            x: object.tile.rx + foundation.width / 2 - 0.5,
            y: object.tile.ry + foundation.height / 2 - 0.5,
        };
    };
    const leg = (fortKey, targetKey) => {
        const fort = cast[fortKey];
        const target = cast[targetKey];
        const from = centre(fort);
        const to = centre(target);
        const move = fort.moveTrait;
        return {
            distance: Number(Math.hypot(from.x - to.x, from.y - to.y).toFixed(2)),
            state: move.isIdle() ? 'Idle' : move.isMoving() ? 'Moving'
                : move.isWaiting() ? 'Waiting' : 'Planning',
            range: fort.primaryWeapon.range,
            alive: !target.isDestroyed,
        };
    };
    const empty = leg('emptyFort', 'targetA');
    const loaded = leg('loadedFort', 'targetB');
    return {
        tick: debug.game.currentTick,
        aboard: cast.loadedFort.transportTrait.units.length,
        emptyD: empty.distance, emptyState: empty.state,
        emptyRange: empty.range, emptyAlive: empty.alive,
        loadedD: loaded.distance, loadedState: loaded.state,
        loadedRange: loaded.range, loadedAlive: loaded.alive,
    };
};

/**
 * The distance a Fortress had stopped at: the first sample whose move state is
 * back to Idle after it has been seen moving, with the target still alive.
 * Null when it never moved or never settled -- which the caller reports as a
 * stage failure, not as a behaviour failure.
 */
const stopDistance = (rows, prefix) => {
    let moved = false;
    for (const row of rows) {
        if (row[`${prefix}State`] === 'Moving') moved = true;
        else if (moved && row[`${prefix}State`] === 'Idle' && row[`${prefix}Alive`]) {
            return { distance: row[`${prefix}D`], tick: row.tick, t: row.t };
        }
    }
    return null;
};

// ------------------------------------------------------------------- boarding

/**
 * Walk a passenger into the transport, and say which route got it there.
 *
 * Boarding is SETUP, not a criterion: it must not be able to fail the run. The
 * ordered route is tried first because it is the one a player uses; when the
 * pathing does not deliver inside a generous budget, the scripted load
 * reproduces `EnterTransportTask`'s EnterTransport state exactly
 * (`src/game/gameobject/task/EnterTransportTask.ts`: limbo with
 * `inTransport: true`, dispatch EnterTransportEvent + EnterObjectEvent, push
 * onto `transportTrait.units`). Which route ran is logged. The idiom is
 * `battle-fortress-erase-credit`'s, and
 * `kflow/tasks/BACKLOG/yr-battle-bunker-entry-flake` is the same shape of flake.
 */
async function boardTransport(page, passengerKey, transportKey, log) {
    const state = await page.evaluate(([p, t]) => {
        const cast = window.__e2eCast;
        return {
            passenger: cast[p].id,
            transport: cast[t].id,
            aboard: cast[t].transportTrait.units.length,
            already: cast[t].transportTrait.units.includes(cast[p]),
        };
    }, [passengerKey, transportKey]);
    if (state.already) {
        log(`  ${passengerKey} is already aboard ${transportKey}`);
        return { route: 'already', polls: 0 };
    }
    await page.evaluate(([ids, order, target]) =>
        window.__ra2debug.actionsApi.orderUnits(ids, order, target),
    [[state.passenger], OrderType.EnterTransport, state.transport]);
    for (let poll = 0; poll < BOARD_POLLS; poll++) {
        await page.waitForTimeout(POLL_MS);
        const aboard = await page.evaluate((t) =>
            window.__e2eCast[t].transportTrait.units.length, transportKey);
        if (aboard > state.aboard) {
            log(`  ${passengerKey} boarded ${transportKey} by ORDER after ${poll + 1} polls `
                + `(${((poll + 1) * POLL_MS) / 1000}s)`);
            return { route: 'order', polls: poll + 1 };
        }
    }
    const scripted = await page.evaluate(([p, t, enterTransport, enterObject]) => {
        const game = window.__ra2debug.game;
        const cast = window.__e2eCast;
        const unit = cast[p];
        const transport = cast[t];
        unit.unitOrderTrait.cancelAllTasks();
        const controlGroup = game.getUnitSelection().getOrCreateSelectionModel(unit).getControlGroupNumber();
        game.limboObject(unit, { selected: false, controlGroup, inTransport: true });
        // The event classes do not exist on this side of the bridge, and
        // GameEventBus keys purely off `event.type`, so the two shapes
        // EnterTransportEvent(target) and EnterObjectEvent(target, source) are
        // reproduced literally.
        game.events.dispatch({ type: enterTransport, target: transport });
        game.events.dispatch({ type: enterObject, target: transport, source: unit });
        transport.transportTrait.units.push(unit);
        return { aboard: transport.transportTrait.units.length, limboed: !unit.isSpawned };
    }, [passengerKey, transportKey, EventType.EnterTransport, EventType.EnterObject]);
    log(`  ${passengerKey} did not board ${transportKey} by order in `
        + `${(BOARD_POLLS * POLL_MS) / 1000}s -- SCRIPTED load used: ${JSON.stringify(scripted)}`);
    return { route: 'scripted', polls: BOARD_POLLS, ...scripted };
}

// ---------------------------------------------------------------------- tables

const DRIVE_COLUMNS = ['t', 'tick', 'aboard',
    'emptyD', 'emptyState', 'emptyRange', 'emptyAlive',
    'loadedD', 'loadedState', 'loadedRange', 'loadedAlive'];

export async function run({ page, expect, table, section, log }) {
    // -------------------------------------------------------------- the stage
    await caption(page, 'Battle Fortress passenger range (AC-4)\nbuilding the stage');

    const searched = await findLanes(page, {
        lengths: LANE_TILES,
        separations: LANE_SEPARATION,
        startGap: LANE_START_GAP,
        vehicleType: ObjectType.Vehicle,
    });
    // Printed before the check, so a stage failure hands over the whole walk
    // rather than one line saying nothing fit.
    table('  lane search: every shape and direction that was walked', searched.report,
        ['shape', 'direction', 'ok', 'why']);
    const lanes = orFail(searched, 'the stage is wrong: no drivable lane');
    log(`  anchor ${lanes.anchor.rx},${lanes.anchor.ry}; lane direction `
        + `${lanes.direction.dx},${lanes.direction.dy}, ${lanes.length} tiles long, `
        + `${lanes.separation} apart; [BFRT] speedType ${lanes.speedType}`);
    log(`  lanes ${JSON.stringify(lanes.lanes)}; the dog spawns at ${JSON.stringify(lanes.dog)}`);

    const cell = (tile) => [tile.rx - lanes.anchor.rx, tile.ry - lanes.anchor.ry];
    const cast = await spawnCast(page, {
        emptyFort: ['BFRT', ObjectType.Vehicle, ...cell(lanes.lanes.empty.start)],
        loadedFort: ['BFRT', ObjectType.Vehicle, ...cell(lanes.lanes.loaded.start)],
        dog: ['ADOG', ObjectType.Infantry, ...cell(lanes.dog)],
    });
    log(`  cast ${JSON.stringify(cast)}`);

    // The targets are BUILDINGS on purpose: they hold still, they never shoot
    // back, and they carry the foundation allowance the stop distance has to
    // account for. [NAPOWR] is unarmed and 750 hit points against a HARVWH
    // warhead that is 20% effective versus wood, so neither of them can die
    // during the approach -- which is what keeps both stop distances readable.
    for (const [key, tile] of [['targetA', lanes.lanes.empty.target],
        ['targetB', lanes.lanes.loaded.target]]) {
        const spawned = orFail(
            await spawnOnTile(page, 'NAPOWR', ObjectType.Building, tile, { house: 'enemy' }),
            `the stage is wrong: could not place ${key}`);
        log(`  ${key} ${JSON.stringify(await castAdopt(page, key, spawned.id))}`);
    }
    await page.waitForTimeout(BUILDUP_MS);

    const boarding = await boardTransport(page, 'dog', 'loadedFort', log);
    log(`  boarding route: ${boarding.route}`);

    const targetTiles = [lanes.lanes.empty.target, lanes.lanes.loaded.target];
    const revealed = await revealCast(page, null, { extraTiles: targetTiles });
    log(`  revealed ${JSON.stringify(revealed)}`);
    const framed = await frameCast(page, null, { extraTiles: targetTiles });
    log(`  framed ${JSON.stringify(framed)}`);

    section('framing');
    expect(revealed.clear, 'every actor and both target tiles are out of the shroud', revealed);
    // `fits` is not the check: a map-edge clamp keeps it true while someone is
    // off screen. `visible` is the rule.
    expect(framed.visible, 'every actor is inside the viewport', framed);

    await markAction(page, {
        caption: 'AC-4 | OpenTopped range clamp\ntwo Battle Fortresses, one dog aboard, two reactors',
    });
    // A watcher has to see WHICH two units are being measured, and the health
    // bars are how the game says so.
    await castSelect(page, ['emptyFort', 'loadedFort']);

    // ------------------------------------------------------------ the numbers
    const rules = await stageRules(page);
    log(`  rules ${JSON.stringify(rules)}`);
    const empty = await fortState(page, 'emptyFort');
    const loaded = await fortState(page, 'loadedFort');
    log(`  empty  ${JSON.stringify(empty)}`);
    log(`  loaded ${JSON.stringify(loaded)}`);

    section('the clamp, as the engine reports it (AC-4)');
    expect(loaded.passengerCount === 1 && loaded.passengers.startsWith('ADOG'),
        'the dog is the only passenger of the loaded Fortress', loaded);
    expect(empty.passengerCount === 0, 'the other Fortress is empty', empty);
    expect(rules.dogWeapon === 'GoodTeeth' && rules.dogRange === DOG_RANGE,
        'the passenger fires [GoodTeeth] at Range=1.5', rules);
    expect(rules.dogFireInTransport === false && rules.dogLimboLaunch,
        'and [GoodTeeth] is FireInTransport=no, LimboLaunch=yes -- so it can produce no gunner',
        rules);
    expect(loaded.armedPassengers === 0,
        'the loaded Fortress hosts ZERO gunners: whatever shortens its drive is the CLAMP',
        loaded);
    expect(loaded.ownRange === DOG_RANGE,
        'the loaded Fortress\'s own [20mmRapid] reads range 1.5',
        { ownRange: loaded.ownRange, raw: loaded.ownRawRange, shortest: loaded.shortestPassengerRange });
    expect(empty.ownRange === OWN_RANGE,
        'the empty Fortress\'s own [20mmRapid] reads its full range 5.5',
        { ownRange: empty.ownRange, raw: empty.ownRawRange, shortest: empty.shortestPassengerRange });

    section('the stage, measured before either Fortress moves');
    expect(rules.targetA.allowance === rules.targetB.allowance,
        'both targets are the same building, so both carry the same foundation allowance',
        { targetA: rules.targetA, targetB: rules.targetB });
    const allowance = rules.targetA.allowance;
    log(`  the targets are ${rules.targetA.foundation} buildings, foundation allowance ${allowance} tile(s); `
        + `the loaded Fortress should stop at ${DOG_RANGE + allowance} tiles and the empty one at `
        + `${OWN_RANGE + allowance}`);

    // ------------------------------------------------- the drive (AC-4, part 1)
    await caption(page, 'AC-4 | the drive: both ordered on the same tick\n'
        + 'the loaded one must close to 1.5 + allowance, the empty one to 5.5 + allowance');
    const ordered = await attackBoth(page,
        [['emptyFort', 'targetA'], ['loadedFort', 'targetB']], OrderType.Attack);
    log('  both attack orders issued inside one bridge call, ticks '
        + `${ordered.startTick}..${ordered.endTick}`);

    const drive = await sample(page, driveProbe, {
        every: POLL_MS, times: DRIVE_POLLS,
        until: (row, rows) => !!stopDistance(rows, 'empty') && !!stopDistance(rows, 'loaded'),
    });
    table('  the two drives', drive, DRIVE_COLUMNS);
    const driveEnd = drive.at(-1);
    log(`  the drive ran ${driveEnd.t}s of wall time, ticks ${drive[0].tick}..${driveEnd.tick} `
        + `(${driveEnd.tick - drive[0].tick} ticks)`);

    const emptyStop = stopDistance(drive, 'empty');
    const loadedStop = stopDistance(drive, 'loaded');
    log(`  empty  path outcome: ${emptyStop ? `stopped at ${emptyStop.distance} tiles `
        + `(t=${emptyStop.t}s, tick ${emptyStop.tick})` : 'NEVER settled'}, `
        + `from ${drive[0].emptyD} tiles`);
    log(`  loaded path outcome: ${loadedStop ? `stopped at ${loadedStop.distance} tiles `
        + `(t=${loadedStop.t}s, tick ${loadedStop.tick})` : 'NEVER settled'}, `
        + `from ${drive[0].loadedD} tiles`);

    section('the drive: both Fortresses reached a stopping point');
    expect(!!emptyStop && !!loadedStop,
        'the stage is right: both Fortresses drove and then settled',
        {
            emptyStop, loadedStop, from: { empty: drive[0].emptyD, loaded: drive[0].loadedD },
            seconds: driveEnd.t, budgetSeconds: (DRIVE_POLLS * POLL_MS) / 1000,
        });
    expect(driveEnd.emptyAlive && driveEnd.loadedAlive,
        'the stage is right: neither target died during the approach',
        { empty: driveEnd.emptyAlive, loaded: driveEnd.loadedAlive });
    expect(driveEnd.aboard === 1,
        'the dog rode the whole way -- the clamp was in force for the whole drive', driveEnd);

    section('what a player sees: the loaded Fortress drives closer (AC-4)');
    expect(Math.abs(loadedStop.distance - (DOG_RANGE + allowance)) <= STOP_TOLERANCE,
        'the loaded Fortress stopped at its clamped range plus the target\'s foundation allowance',
        {
            stop: loadedStop.distance, expected: DOG_RANGE + allowance, allowance,
            tolerance: STOP_TOLERANCE, series: drive.map((row) => row.loadedD),
        });
    expect(Math.abs(emptyStop.distance - (OWN_RANGE + allowance)) <= STOP_TOLERANCE,
        'the empty Fortress stopped at its own full range plus the same allowance',
        {
            stop: emptyStop.distance, expected: OWN_RANGE + allowance, allowance,
            tolerance: STOP_TOLERANCE, series: drive.map((row) => row.emptyD),
        });
    expect(emptyStop.distance - loadedStop.distance >= MIN_STOP_GAP,
        `the loaded Fortress ended at least ${MIN_STOP_GAP} tiles closer than the empty one`,
        {
            empty: emptyStop.distance, loaded: loadedStop.distance,
            gap: Number((emptyStop.distance - loadedStop.distance).toFixed(2)),
            required: MIN_STOP_GAP,
        });

    const afterDrive = await fortState(page, 'loadedFort');
    expect(afterDrive.armedPassengers === 0,
        'and it still hosts zero gunners: the drive was shortened by the clamp, not by a gunner',
        afterDrive);

    // ------------------------------------- the gunner exemption (AC-4, part 2)
    await caption(page, 'AC-4 | the other half: a gunner keeps its own range\n'
        + 'an Initiate boards the empty Fortress: own gun 4.5, gunner 6.5');
    await castStop(page, 'emptyFort');
    await castStop(page, 'loadedFort');

    const spot = orFail(await freeTileNear(page, 'emptyFort', 4, lanes.speedType),
        'the stage is wrong: nowhere to put the Initiate');
    const initiate = orFail(
        await spawnOnTile(page, 'INIT', ObjectType.Infantry, spot, { house: 'local' }),
        'the stage is wrong: could not place the Initiate');
    log(`  initiate ${JSON.stringify(await castAdopt(page, 'initiate', initiate.id))} `
        + `on ring ${spot.ring} of the empty Fortress`);
    const revealedInitiate = await revealCast(page, ['initiate']);
    expect(revealedInitiate.clear, 'the Initiate is out of the shroud', revealedInitiate);
    expect(spot.rx >= framed.box.minRx && spot.rx <= framed.box.maxRx
        && spot.ry >= framed.box.minRy && spot.ry <= framed.box.maxRy,
        'and it stands inside the box the camera was framed on -- the view never moved',
        { spot, box: framed.box });
    await castSelect(page, ['emptyFort', 'initiate']);

    await boardTransport(page, 'initiate', 'emptyFort', log);
    let gunner = await gunnerState(page, 'emptyFort');
    for (let poll = 0; poll < GUNNER_POLLS && gunner.count === 0; poll++) {
        await page.waitForTimeout(POLL_MS);
        gunner = await gunnerState(page, 'emptyFort');
    }
    const armed = await fortState(page, 'emptyFort');
    log(`  the Initiate-loaded Fortress ${JSON.stringify(armed)}`);
    log(`  its gunner weapon ${JSON.stringify(gunner)}`);

    section('a gunner weapon is exempt from the clamp (AC-4)');
    expect(armed.passengerCount === 1 && armed.passengers.startsWith('INIT'),
        'the Initiate is the only passenger of the formerly empty Fortress', armed);
    expect(armed.ownRange === JAB_RANGE,
        'the transport\'s OWN gun dropped 5.5 -> 4.5, the shortest passenger primary',
        { ownRange: armed.ownRange, raw: armed.ownRawRange, shortest: armed.shortestPassengerRange });
    expect(gunner.count === 1 && gunner.weapon === 'PsychicJab',
        'the transport hosts one gunner firing [PsychicJab]', gunner);
    expect(gunner.range === JAB_RANGE + rules.openToppedRangeBonus,
        'and that gunner keeps PsychicJab 4.5 + OpenToppedRangeBonus 2 = 6.5, unclamped',
        {
            range: gunner.range, raw: gunner.rawRange, bonus: gunner.rangeBonus,
            expected: JAB_RANGE + rules.openToppedRangeBonus, transportOwnRange: armed.ownRange,
        });
    expect(gunner.effectSource !== null && gunner.effectSource.startsWith('INIT'),
        'the exemption is the gunner weapon\'s effectSource: the passenger itself', gunner);

    // ---------------------------------------------------------------- tidy up
    await castStop(page, 'emptyFort');
    await caption(page, 'Done: the loaded Fortress drove '
        + `${Number((emptyStop.distance - loadedStop.distance).toFixed(1))} tiles closer;\n`
        + 'its gunner still reaches 6.5');
    await page.waitForTimeout(1500);
    await captionOff(page);
    log(`  cast keys left on the page: ${Object.keys(cast).join(' ')}`);
}
