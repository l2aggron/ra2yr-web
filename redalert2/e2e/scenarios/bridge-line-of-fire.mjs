// Who may shoot whom around a high bridge, and where the shell stops
// (task yr-bridge-line-of-fire).
//
// Retail keys the fight on the SHOOTER's cell. TechnoClass::CheckTargetLOS
// 0x6F7220 first rewrites the target's Z to `GetGroundHeight() + BridgeHeight`
// whenever the target's cell carries a bridge (Cell->Flags & 0x100) -- with no
// OnBridge term, so a target UNDER the deck is measured ON it -- and then
// refuses the shot while the shooter itself stands in a bridge cell below that
// deck. TechnoClass::GetFireError 0x6FC0B0 refuses the same crossing from the
// other side. BulletClass::Update 0x4666E0 clamps a bullet that crosses the
// deck to the deck height and detonates it there, which is how a shot aimed at
// a tank on the bridge chews the bridge instead when it is fired from below.
//
// Grouped scene, one map (Carville's Ambush, whose high bridges span drivable
// ground rather than water), speed 6 = 60 ticks/s:
//   AC-19  a tank under the deck and an enemy tank on the deck directly above
//          it never exchange fire -- no damage, no bullet between the two.
//   AC-10  the under-deck tank, ORDERED to attack the tank above it, leaves the
//          bridge cell for one the gate allows and fires from there.
//   AC-11  and it never drops the attack in silence: over the same window it
//          either fires or moves, instead of the acquire -> aim -> drop ->
//          re-acquire stand-off this branch replaced.
//   AC-20  a shell fired from flat ground beside the bridge -- below the deck,
//          within the arcing gate's 3 levels of it -- at a tank on the deck
//          stops AT the deck elevation, not above or below it.
//   AC-21  and the bridge piece under that tank starts at [CombatDamage]
//          BridgeStrength and loses whole damage stages of ceil(maxHP/2)
//          (task yr-bridge-collapse-roll AC-16), never a Verses-scaled nibble.
//          Retail MapClass::DamageArea 0x489280 rolls once per blast,
//          Random::Range(1, BridgeStrength) < raw damage -- 89/1500 for the
//          Rhino's 90 -- so at stock odds a window may end with no stage lost,
//          and "0 stages" would pass a whole-multiple check without the roll
//          ever firing. For this window the scenario therefore FORCES the
//          roll: it puts a getter on the page's [CombatDamage] BridgeStrength
//          that answers 1 (every roll succeeds) until the piece has lost its
//          first stage, then 1e9 (a success is ~1e-7), so exactly one stage
//          goes and the bridge does not collapse under the AC-20 shells. The
//          stage size is fixed at spawn (maxHP = the stock 1500), so the
//          override does not change it. The stock value is put back after the
//          window. [AP] (the Rhino's 120mm warhead) carries Wall=yes; a warhead
//          without it never rolls.
//
// Evidence: a 15 ms in-page recorder that walks the world's projectiles and
// keeps every sample of each one (source, target, tile, elevation, world y),
// plus the world's onObjectRemoved event, which fires with the shell still
// holding the position it detonated at -- the deck clamp happens inside the
// tick that removes the shell, so no poll can see it.
//
// Run:  E2E_PORT=<port> E2E_VIDEO=1 bun run e2e bridge-line-of-fire
import {
    ObjectType, OrderType, revealCast, frameCast, markAction, caption, castSelect, orderUnits,
} from '../lib/game.mjs';

export const description =
    'Around a high bridge: no fire through the deck, an ordered unit steps off the bridge to shoot, and a shell from beside the bridge stops on the deck';

export const map = 'carville.map';
// A render-loop exception stops the sim at tick 0 with no other symptom; echo it.
export const consoleFilter = /error|uncaught/i;

const TANK = 'HTNK';            // Rhino: 120mm, warhead [AP] (Wall=yes), range 5.75
const DECK_ELEVATION = 4;       // a high-bridge overlay's tileElevation (Game.ts:252)
// Speed 6 -- the speed network games run at -- is 60 ticks/s. Every tick count
// this scenario prints is divided by it, so a run at another E2E_GAME_SPEED is
// refused rather than silently reported in the wrong units.
const GAME_SPEED = 6;
const TICKS_PER_SECOND = 60;
const AC19_SECONDS = 20;
const AC11_SECONDS = 30;
/** How long the ordered unit gets to leave the bridge cell (AC-10). */
const AC10_TICK_BUDGET = 20 * TICKS_PER_SECOND;
/** World-y slack when comparing a shell's last height against the deck's. */
const DECK_Y_TOLERANCE = 1;

const readTick = (page) => page.evaluate(() => window.__ra2debug.game.currentTick);

const seconds = (tick) => Number((tick / TICKS_PER_SECOND).toFixed(2));

/**
 * Find the cells this scenario needs. Two arms, each with its own bridge piece:
 *
 *  - `deck` (AC-19/10/11): a mid-span high-bridge cell whose deck AND whose
 *    ground are both passable for a Rhino, so one tank stands on the bridge and
 *    another directly underneath it. Most RA2 high bridges span water and offer
 *    no such cell at all -- measured 2026-09-05, Meat Grinder has 204 deck
 *    cells and not one of them; Carville's Ambush has 105.
 *  - `deck2` + `ground` (AC-20/21): a second deck cell, on a different bridge
 *    piece so AC-21 measures full hit points, and flat open ground off the
 *    bridge and BELOW the deck to shoot it from.
 *
 * `ground` is not merely "beside the bridge": the Rhino's 120mm is an ARCING
 * weapon (projectile [Cannon], Arcing=yes), and this branch's arcing gate
 * refuses a lob onto a deck 3 or more levels above the shooter
 * (MAX_ARCING_LEVELS_ONTO_BRIDGE, RangeHelper.ts). A high bridge deck is
 * exactly 4 levels above the ground it spans, so from the valley floor no tank
 * cannon may fire at it at all -- measured 2026-09-05: of 37 open cells around
 * one deck cell, every one of the 34 on the valley floor was refused and only
 * the 3 at deck height were allowed, with the raw 3D range and the line of
 * sight passing in all 37. The shot has to come from ground within 3 levels of
 * the deck, which is what makes the shell cross the deck plane from below.
 *
 * The verdict comes from the engine's own RangeHelper and LosHelper, imported
 * into the page: picking a firing cell the engine would refuse produces a
 * scenario that measures nothing.
 */
const findGeometry = (page, tankName) => page.evaluate(async ([unitName, vehicleType, deckElevation]) => {
    const { RangeHelper } = await import('/src/game/gameobject/unit/RangeHelper.ts');
    const { LosHelper } = await import('/src/game/gameobject/unit/LosHelper.ts');
    const debug = window.__ra2debug;
    const game = debug.game;
    const map = game.map;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) return { error: 'no hostile house in this skirmish' };
    const rules = game.rules.getObject(unitName, vehicleType);
    const rangeHelper = new RangeHelper(map.tileOccupation);
    const losHelper = new LosHelper(map.tiles, map.tileOccupation);
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    const speed = (tile, onDeck) => map.terrain.getPassableSpeed(tile, rules.speedType, false, onDeck);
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
    const standable = [];
    map.tiles.forEach((tile) => {
        const bridge = deckOn(tile);
        if (bridge && speed(tile, true) > 0 && free(tile) && midSpan(tile)) {
            standable.push({ tile, bridge, under: speed(tile, false) > 0 });
        }
    });
    const withUnder = standable.filter((entry) => entry.under);
    if (!withUnder.length) return { error: 'this map has no high-bridge cell a vehicle can both stand on and stand under' };

    // Candidate firing cells: flat, open, off the bridge, strictly below the
    // deck and within the arcing gate's 3 levels of it.
    const pairs = [];
    for (const deck of standable) {
        const deckZ = deck.tile.z + deckElevation;
        for (let dx = -5; dx <= 5; dx++) {
            for (let dy = -5; dy <= 5; dy++) {
                const tile = map.tiles.getByMapCoords(deck.tile.rx + dx, deck.tile.ry + dy);
                if (!tile || tile.rampType !== 0) continue;
                if (map.tileOccupation.getBridgeOnTile(tile) || tile.onBridgeLandType !== undefined) continue;
                if (tile.z >= deckZ || deckZ - tile.z > 3) continue;
                if (!(speed(tile, false) > 0) || map.tileOccupation.getObjectsOnTile(tile).length) continue;
                const home = withUnder
                    .map((entry) => ({ entry, distance: cheb(entry.tile, deck.tile) }))
                    .filter((row) => row.distance >= 3 && row.entry.bridge !== deck.bridge)
                    .sort((a, b) => a.distance - b.distance)[0];
                if (!home) continue;
                pairs.push({ deck, shooter: tile, home: home.entry, apart: home.distance });
            }
        }
    }
    if (!pairs.length) {
        return { error: `none of the ${standable.length} standable deck cells has open ground within 3 levels below it` };
    }
    // Closest arms first, so the two segments frame with the least camera travel.
    pairs.sort((a, b) => a.apart - b.apart);
    const tried = [];
    for (const pair of pairs.slice(0, 24)) {
        const victim = game.createUnitForPlayer(rules, enemy);
        victim.onBridge = true;
        victim.position.tileElevation = deckElevation;
        game.spawnObject(victim, pair.deck.tile);
        const shooter = game.createUnitForPlayer(rules, me);
        game.spawnObject(shooter, pair.shooter);
        const inRange = rangeHelper.isInWeaponRange(shooter, victim, shooter.primaryWeapon, game.rules);
        const los = losHelper.hasLineOfSight(shooter, victim, shooter.primaryWeapon);
        const distance = Number((rangeHelper.distance3(shooter, victim) / 256).toFixed(2));
        game.unspawnObject(shooter); shooter.dispose();
        game.unspawnObject(victim); victim.dispose();
        tried.push({ shooter: `${pair.shooter.rx},${pair.shooter.ry}`, deck: `${pair.deck.tile.rx},${pair.deck.tile.ry}`, inRange, los, distance });
        if (!inRange || !los) continue;
        return {
            standable: standable.length, withUnder: withUnder.length, pairs: pairs.length, tried,
            deck: { rx: pair.home.tile.rx, ry: pair.home.tile.ry, z: pair.home.tile.z, piece: pair.home.bridge.name },
            deck2: {
                rx: pair.deck.tile.rx, ry: pair.deck.tile.ry, z: pair.deck.tile.z, piece: pair.deck.bridge.name,
                hitPoints: pair.deck.bridge.healthTrait?.getHitPoints?.() ?? null,
            },
            ground: { rx: pair.shooter.rx, ry: pair.shooter.ry, z: pair.shooter.z, belowDeck: pair.deck.tile.z + deckElevation - pair.shooter.z },
            armsApart: pair.apart,
            shotDistance: distance,
            bridgeStrength: game.rules.combatDamage?.bridgeStrength ?? null,
            samePiece: pair.home.bridge === pair.deck.bridge,
        };
    }
    return { error: `none of ${pairs.length} sub-deck firing cells is one the engine lets a ${unitName} shoot from`, tried };
}, [tankName, ObjectType.Vehicle, DECK_ELEVATION]);

/**
 * Put a tank under the deck (local) and an enemy tank on the deck above it, on
 * the SAME cell, and keep them on the page as `__e2eCast` so the shared
 * reveal/frame/select helpers work on them. `onBridge` + `tileElevation` is how
 * Game.ts places a map-authored unit on a bridge.
 */
const stagePair = (page, tankName, deck) => page.evaluate(([unitName, vehicleType, at, deckElevation]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    if (!enemy) return { error: 'no hostile house in this skirmish' };
    const tile = game.map.tiles.getByMapCoords(at.rx, at.ry);
    const rules = game.rules.getObject(unitName, vehicleType);
    const under = game.createUnitForPlayer(rules, me);
    game.spawnObject(under, tile);
    const above = game.createUnitForPlayer(rules, enemy);
    above.onBridge = true;
    above.position.tileElevation = deckElevation;
    game.spawnObject(above, tile);
    window.__e2eCast = { game, under, above };
    return {
        under: [under.id, under.tile.rx, under.tile.ry, under.tileElevation, !!under.onBridge, under.owner.name],
        above: [above.id, above.tile.rx, above.tile.ry, above.tileElevation, !!above.onBridge, above.owner.name],
        weapon: under.primaryWeapon?.rules?.name ?? null,
        warhead: under.primaryWeapon?.rules?.warhead ?? null,
        // The [CombatDamage] rule that decides AC-21: no Wall=yes, no bridge damage.
        wall: game.rules.getWarhead(under.primaryWeapon.rules.warhead).wall,
        range: under.primaryWeapon?.range ?? null,
    };
}, [tankName, ObjectType.Vehicle, deck, DECK_ELEVATION]);

/** The AC-20/21 arm: a shooter on flat ground and a fresh victim on the deck. */
const stageShooter = (page, tankName, ground, deck2) => page.evaluate(([unitName, vehicleType, at, deck, deckElevation]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const cast = window.__e2eCast;
    const enemy = game.playerList.getCombatants().find((candidate) =>
        candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me));
    const rules = game.rules.getObject(unitName, vehicleType);
    const shooter = game.createUnitForPlayer(rules, me);
    game.spawnObject(shooter, game.map.tiles.getByMapCoords(at.rx, at.ry));
    const deckTile = game.map.tiles.getByMapCoords(deck.rx, deck.ry);
    const victim = game.createUnitForPlayer(rules, enemy);
    victim.onBridge = true;
    victim.position.tileElevation = deckElevation;
    game.spawnObject(victim, deckTile);
    // The piece AC-21 measures: the deck overlay standing on the victim's cell.
    const piece = game.map.tileOccupation.getBridgeOnTile(deckTile);
    cast.shooter = shooter;
    cast.victim = victim;
    cast.piece = piece;
    return {
        shooter: [shooter.id, shooter.tile.rx, shooter.tile.ry, shooter.tileElevation],
        victim: [victim.id, victim.tile.rx, victim.tile.ry, victim.tileElevation, !!victim.onBridge],
        piece: piece?.name ?? null,
        pieceHitPoints: piece?.healthTrait?.getHitPoints?.() ?? null,
        pieceMaxHitPoints: piece?.healthTrait?.maxHitPoints ?? null,
        deckWorldY: Number(victim.position.worldPosition.y.toFixed(2)),
    };
}, [tankName, ObjectType.Vehicle, ground, deck2, DECK_ELEVATION]);

/**
 * Stop a cast member from driving away without taking its gun off it: the
 * scenario needs both tanks to STAY where it put them while it watches whether
 * they shoot. `castFreeze` in e2e/lib/game.mjs disables the attack trait too,
 * which would decide AC-19 by fiat, so this scenario carries its own.
 */
const holdStill = (page, keys, disabled) => page.evaluate(([names, off]) => {
    const cast = window.__e2eCast;
    const state = {};
    for (const name of names) {
        const unit = cast[name];
        if (!unit) throw new Error(`holdStill: no cast member '${name}'`);
        if (off) unit.unitOrderTrait.cancelAllTasks();
        unit.moveTrait?.setDisabled(off);
        state[name] = { move: !!unit.moveTrait?.isDisabled(), attack: !!unit.attackTrait?.isDisabled() };
    }
    return state;
}, [keys, disabled]);

/**
 * Record every projectile in the world every 15 ms: who fired it, what it was
 * aimed at, and its whole flight path. A shell crossing a bridge lives for well
 * under a second, so the LAST sample before it leaves the world is what AC-20
 * measures, and nothing slower than the render loop would catch it.
 */
const installShotRecorder = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    if (window.__e2eShotTimer) clearInterval(window.__e2eShotTimer);
    window.__e2eShots = new Map();
    // The snapped position is written INSIDE the tick that detonates the shell,
    // so a poll never sees it: the projectile is gone by the next frame. The
    // removal event fires with the object still holding its final position,
    // which is the number AC-20 is actually about.
    const world = debug.game.getWorld();
    if (window.__e2eShotSub) world.onObjectRemoved.unsubscribe(window.__e2eShotSub);
    // EventDispatcher.dispatch calls listener(DATA, source) -- the object comes
    // first (src/util/event.ts:27). Taking the arguments the other way round is
    // silent: the handler then tests the World for isProjectile and drops every
    // shell.
    window.__e2eShotSub = (object) => {
        if (!object.isProjectile?.()) return;
        const shot = window.__e2eShots.get(object.id);
        if (!shot) return;
        shot.final = {
            tick: debug.game.currentTick,
            rx: object.tile?.rx ?? null, ry: object.tile?.ry ?? null, z: object.tile?.z ?? null,
            elev: Number((object.position.tileElevation ?? 0).toFixed(3)),
            y: Number(object.position.worldPosition.y.toFixed(2)),
        };
    };
    world.onObjectRemoved.subscribe(window.__e2eShotSub);
    window.__e2eShotTimer = setInterval(() => {
        const game = debug.game;
        if (!game) return;
        for (const object of game.getWorld().getAllObjects()) {
            if (!object.isProjectile?.()) continue;
            let shot = window.__e2eShots.get(object.id);
            if (!shot) {
                shot = {
                    id: object.id, name: object.name,
                    from: object.fromObject?.id ?? null,
                    fromName: object.fromObject?.name ?? null,
                    target: object.target?.obj?.id ?? null,
                    firstTick: game.currentTick, samples: [],
                };
                window.__e2eShots.set(object.id, shot);
            }
            shot.lastTick = game.currentTick;
            if (shot.samples.length < 500) {
                shot.samples.push({
                    tick: game.currentTick,
                    rx: object.tile?.rx ?? null, ry: object.tile?.ry ?? null, z: object.tile?.z ?? null,
                    elev: Number((object.position.tileElevation ?? 0).toFixed(2)),
                    y: Number(object.position.worldPosition.y.toFixed(2)),
                });
            }
        }
    }, 15);
    return true;
});

const stopShotRecorder = (page) => page.evaluate(() => {
    if (window.__e2eShotTimer) clearInterval(window.__e2eShotTimer);
    window.__e2eShotTimer = null;
    if (window.__e2eShotSub) {
        window.__ra2debug.game.getWorld().onObjectRemoved.unsubscribe(window.__e2eShotSub);
        window.__e2eShotSub = null;
    }
    return true;
});

/** Every shot recorded since `sinceTick`, flattened for the bridge. */
const readShots = (page, sinceTick) => page.evaluate((since) =>
    [...window.__e2eShots.values()]
        .filter((shot) => shot.firstTick >= since)
        .map((shot) => ({
            id: shot.id, name: shot.name, from: shot.from, fromName: shot.fromName, target: shot.target,
            firstTick: shot.firstTick, lastTick: shot.lastTick,
            samples: shot.samples.length,
            first: shot.samples[0] ?? null,
            last: shot.samples[shot.samples.length - 1] ?? null,
            final: shot.final ?? null,
        })), sinceTick);

/** The state both segments watch: where each tank is, and how hurt it is. */
const pairState = () => {
    const cast = window.__e2eCast;
    const read = (unit) => unit && !unit.isDestroyed ? {
        rx: unit.tile.rx, ry: unit.tile.ry, elev: Number(unit.tileElevation.toFixed(2)),
        onBridge: !!unit.onBridge, hp: unit.healthTrait.getHitPoints(),
        firing: !!unit.isFiring, target: unit.attackTrait?.currentTarget?.obj?.id ?? null,
        state: unit.attackTrait?.attackState ?? null,
        tasks: unit.unitOrderTrait?.getTasks?.().length ?? null,
    } : null;
    return {
        tick: cast.game.currentTick,
        under: read(cast.under),
        above: read(cast.above),
    };
};

/**
 * Take the AC-21 getter off [CombatDamage] BridgeStrength and put a plain
 * value back. Returns the roll counts, or null when no getter is installed
 * (the teardown call after a normal finish). `stock` null is the teardown
 * after a failure, before the window could restore it.
 */
const restoreBridgeStrength = (page, stock) => page.evaluate(([value]) => {
    const combat = window.__ra2debug?.game?.rules?.combatDamage;
    const counts = window.__e2eBridgeRolls;
    if (!combat || !counts) return null;
    delete combat.bridgeStrength;
    combat.bridgeStrength = value ?? counts.stock;
    delete window.__e2eBridgeRolls;
    return { ...counts, restoredTo: combat.bridgeStrength };
}, [stock]);

export async function run({ page, expect, table, section, log, sample, config }) {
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

        section('the ground: a deck a tank can stand on and under');
        const geometry = await findGeometry(page, TANK);
        expect(!geometry.error, 'the map offers a deck cell, the ground under it and open ground beside', geometry);
        log(`  geometry ${JSON.stringify(geometry)}`);
        table('  cells', [
            { role: 'deck (AC-19/10/11)', ...geometry.deck },
            { role: 'deck2 (AC-20/21)', ...geometry.deck2 },
            { role: 'ground (AC-20/21 shooter)', ...geometry.ground },
        ], ['role', 'rx', 'ry', 'z', 'piece', 'hitPoints']);

        const pair = await stagePair(page, TANK, geometry.deck);
        expect(!pair.error, 'a tank stands under the deck and an enemy tank on it, same cell', pair);
        log(`  pair ${JSON.stringify(pair)}`);
        expect(pair.wall === true,
            `AC-21 precondition: the ${TANK}'s warhead [${pair.warhead}] carries Wall=yes, so it can hurt a bridge`,
            { warhead: pair.warhead, wall: pair.wall });
        const placed = await page.evaluate(() => {
            const cast = window.__e2eCast;
            return {
                underElev: cast.under.tileElevation, underOnBridge: !!cast.under.onBridge,
                aboveElev: cast.above.tileElevation, aboveOnBridge: !!cast.above.onBridge,
                sameTile: cast.under.tile === cast.above.tile,
                underY: Number(cast.under.position.worldPosition.y.toFixed(2)),
                aboveY: Number(cast.above.position.worldPosition.y.toFixed(2)),
            };
        });
        log(`  placement ${JSON.stringify(placed)}`);
        expect(placed.sameTile && placed.aboveOnBridge && !placed.underOnBridge
            && placed.aboveElev - placed.underElev === DECK_ELEVATION,
            'the enemy tank is exactly one deck height above ours, on the same cell', placed);

        await castSelect(page, ['under', 'above']);
        // The second arm is staged on another bridge piece, `armsApart` cells
        // away, and gets its own reveal and framing when its segment opens --
        // with the two arms in one box the pair under the deck would be a
        // couple of pixels of tank. Each segment frames its own participants,
        // and asserts it.
        const extraTiles = geometry.armsApart <= 6 ? [geometry.ground, geometry.deck2] : [];
        const reveal = await revealCast(page, null, { extraTiles });
        expect(reveal.clear, 'the whole cast is out of the shroud', reveal);
        const framed = await frameCast(page, null, { extraTiles });
        log(`  frame ${JSON.stringify(framed)} (arms ${geometry.armsApart} cells apart, extra tiles framed: ${extraTiles.length})`);
        expect(framed.visible && framed.shrouded.length === 0,
            'the whole cast is on screen', framed);
        await markAction(page, {
            caption: 'bridge-line-of-fire | AC-19\nunder the deck vs on the deck: neither may shoot the other',
        });
        await installShotRecorder(page);
        await phase('framed');

        // ---------------------------------------------------------------- AC-19
        section(`AC-19: ${AC19_SECONDS} s with both guns live and nobody able to shoot`);
        // Both keep their guns; only their wheels are locked, so "no fire" is
        // the engine's answer and not the scenario's.
        log(`  held still ${JSON.stringify(await holdStill(page, ['under', 'above'], true))}`);
        const ac19From = await phase('AC-19 start');
        const standoff = await sample(page, pairState, { every: 1000, times: AC19_SECONDS });
        table('  the pair, unordered', standoff.map((row) => ({
            t: row.t, tick: row.tick,
            underHp: row.under?.hp, underTarget: row.under?.target, underFiring: row.under?.firing,
            aboveHp: row.above?.hp, aboveTarget: row.above?.target, aboveFiring: row.above?.firing,
            underAt: `${row.under?.rx},${row.under?.ry}@${row.under?.elev}`,
            aboveAt: `${row.above?.rx},${row.above?.ry}@${row.above?.elev}`,
        })));
        const ac19To = await phase('AC-19 end');
        const ac19Shots = await readShots(page, ac19From);
        table('  projectiles in flight during AC-19', ac19Shots, ['id', 'name', 'from', 'fromName', 'target', 'firstTick', 'lastTick']);
        const underId = pair.under[0];
        const aboveId = pair.above[0];
        const between = ac19Shots.filter((shot) =>
            (shot.from === underId && shot.target === aboveId) || (shot.from === aboveId && shot.target === underId));
        const ac19 = {
            ticks: ac19To - ac19From, seconds: seconds(ac19To - ac19From),
            underHp: [standoff[0].under?.hp, standoff[standoff.length - 1].under?.hp],
            aboveHp: [standoff[0].above?.hp, standoff[standoff.length - 1].above?.hp],
            shotsBetween: between.length, shotsAnywhere: ac19Shots.length,
            underEverFired: standoff.some((row) => row.under?.firing),
            aboveEverFired: standoff.some((row) => row.above?.firing),
        };

        // ------------------------------------------------------------ AC-10/11
        section(`AC-10 / AC-11: ordered to attack through the deck, over ${AC11_SECONDS} s`);
        await caption(page, 'bridge-line-of-fire | AC-10 + AC-11\nordered to attack the tank above: it leaves the bridge cell and fires');
        log(`  released ${JSON.stringify(await holdStill(page, ['under'], false))}`);
        const ac10From = await phase('AC-10 start');
        const order = await orderUnits(page, [underId], OrderType.Attack, aboveId);
        log(`  order: Attack ${aboveId} -> ${JSON.stringify(order)}`);
        const chase = await sample(page, pairState, { every: 500, times: AC11_SECONDS * 2 });
        table('  the ordered tank', chase.map((row) => ({
            t: row.t, tick: row.tick,
            at: `${row.under?.rx},${row.under?.ry}`, elev: row.under?.elev, onBridge: row.under?.onBridge,
            tasks: row.under?.tasks, state: row.under?.state, target: row.under?.target, firing: row.under?.firing,
            aboveHp: row.above?.hp, underHp: row.under?.hp,
        })));
        const ac10To = await phase('AC-10 end');
        const chaseShots = await readShots(page, ac10From);
        table('  projectiles in flight during AC-10/11', chaseShots,
            ['id', 'name', 'from', 'fromName', 'target', 'firstTick', 'lastTick', 'first', 'last']);
        const startCell = `${geometry.deck.rx},${geometry.deck.ry}`;
        const leftAt = chase.find((row) => row.under && `${row.under.rx},${row.under.ry}` !== startCell);
        const firedRow = chase.find((row) => row.under?.firing);
        const ourShots = chaseShots.filter((shot) => shot.from === underId);
        const ac10 = {
            startCell,
            leftCell: leftAt ? `${leftAt.under.rx},${leftAt.under.ry}` : null,
            leftAfterTicks: leftAt ? leftAt.tick - ac10From : null,
            leftAfterSeconds: leftAt ? seconds(leftAt.tick - ac10From) : null,
            firedAfterTicks: ourShots.length ? ourShots[0].firstTick - ac10From : null,
            shotsFired: ourShots.length,
            firingSeen: !!firedRow,
            aboveHp: [chase[0].above?.hp, chase[chase.length - 1].above?.hp],
            budget: AC10_TICK_BUDGET,
            windowTicks: ac10To - ac10From,
        };
        // AC-11 asks the opposite of AC-19: the branch this replaced ended the
        // attack task on a bridge refusal, so the unit re-acquired the same
        // target every scan and stood there in silence for ever. Either half of
        // "fires or moves" discharges it; neither is the bug.
        const ac11 = {
            moved: !!leftAt,
            fired: ourShots.length > 0 || !!firedRow,
            distinctCells: [...new Set(chase.filter((row) => row.under).map((row) => `${row.under.rx},${row.under.ry}`))].length,
            targetHeldTicks: chase.filter((row) => row.under?.target === aboveId).length * 30,
        };

        // ------------------------------------------------------------ AC-20/21
        section('AC-20 / AC-21: a shell from beside the bridge stops on the deck and chews it');
        await caption(page, 'bridge-line-of-fire | AC-20 + AC-21\nfrom flat ground at a tank on the deck: the shell stops at the deck;\nthe bridge roll is forced to succeed once, so the piece loses exactly one whole stage');
        // Clear the first arm out: the ordered tank has driven off and its
        // target is riddled, and neither belongs in the AC-20 frame.
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            for (const key of ['under', 'above']) {
                const unit = cast[key];
                if (unit && unit.isSpawned) cast.game.unspawnObject(unit);
                if (unit) unit.dispose();
                delete cast[key];
            }
            return true;
        });
        const arm = await stageShooter(page, TANK, geometry.ground, geometry.deck2);
        expect(!arm.error, 'a tank stands on flat ground beside the bridge, a fresh enemy on the deck', arm);
        log(`  arm ${JSON.stringify(arm)}`);
        // Only the victim is pinned. A shooter with its wheels locked loses the
        // attack outright the moment AttackTask.CheckRange wants a step
        // (`!obj.moveTrait || isDisabled() -> return true`, AttackTask.ts:515),
        // and then auto-acquires whatever else is in sight -- measured on the
        // first run of this scenario, which shot two AI units instead.
        await holdStill(page, ['victim'], true);
        await castSelect(page, ['shooter', 'victim']);
        const reveal2 = await revealCast(page);
        expect(reveal2.clear, 'the second arm is out of the shroud', reveal2);
        const framed2 = await frameCast(page);
        log(`  frame ${JSON.stringify(framed2)}`);
        expect(framed2.visible && framed2.shrouded.length === 0, 'the second arm is on screen', framed2);
        // AC-21: force the bridge roll (see the header). Only the in-page rules
        // object is touched; the getter counts every roll it answers.
        const forcing = await page.evaluate(([stock]) => {
            const game = window.__ra2debug.game;
            const combat = game.rules.combatDamage;
            const piece = window.__e2eCast.piece;
            const full = piece?.healthTrait?.getHitPoints?.() ?? null;
            const counts = { rolls: 0, forced: 0, stock };
            window.__e2eBridgeRolls = counts;
            // The getter answers every Wall roll on every bridge in the
            // window, keyed on cast.piece's HP only: another bridge hit while
            // cast.piece is still full also succeeds and counts as forced.
            // The deciding assert is stagesLost on cast.piece.
            Object.defineProperty(combat, 'bridgeStrength', {
                configurable: true,
                get() {
                    counts.rolls++;
                    if (piece?.healthTrait?.getHitPoints?.() === full) {
                        counts.forced++;
                        return 1;
                    }
                    return 1e9;
                },
            });
            return { destroyableBridges: game.gameOpts.destroyableBridges, stock, full };
        }, [geometry.bridgeStrength]);
        log(`  forcing ${JSON.stringify(forcing)}`);
        const ac20From = await phase('AC-20 start');
        const shooterId = arm.shooter[0];
        const victimId = arm.victim[0];
        // The player's own order, not a hand-built task: a force-attack order
        // survives the passive scan, which is what stops the shooter drifting
        // onto some other enemy the AI walked past.
        const fire = await orderUnits(page, [shooterId], OrderType.ForceAttack, victimId);
        log(`  order: ForceAttack ${victimId} -> ${JSON.stringify(fire)}`);
        const shellState = () => {
            const cast = window.__e2eCast;
            const shooter = cast.shooter;
            return {
                tick: cast.game.currentTick,
                pieceHp: cast.piece?.healthTrait?.getHitPoints?.() ?? null,
                victimHp: cast.victim?.isDestroyed ? 0 : cast.victim?.healthTrait.getHitPoints() ?? null,
                at: shooter && !shooter.isDestroyed ? `${shooter.tile.rx},${shooter.tile.ry}` : null,
                onBridge: !!shooter?.onBridge,
                state: shooter?.attackTrait?.attackState ?? null,
                target: shooter?.attackTrait?.currentTarget?.obj?.id ?? null,
                tasks: shooter?.unitOrderTrait?.getTasks?.().map((task) => task.constructor.name).join('+') ?? null,
                firing: !!shooter?.isFiring,
                shots: window.__e2eShots.size,
            };
        };
        // Fine grain first: whether the attack task survives its first seconds
        // is the whole question, and a 500 ms sampler walks straight past it.
        const opening = await sample(page, shellState, { every: 100, times: 30 });
        table('  the shooter, first 3 s after the order', opening,
            ['t', 'tick', 'at', 'onBridge', 'tasks', 'state', 'target', 'firing']);
        const shelling = await sample(page, shellState, { every: 500, times: 30 });
        table('  the bridge piece under fire', shelling,
            ['t', 'tick', 'pieceHp', 'victimHp', 'at', 'onBridge', 'state', 'target', 'firing', 'shots']);
        const ac20To = await phase('AC-20 end');
        const rolls = await restoreBridgeStrength(page, geometry.bridgeStrength);
        await stopShotRecorder(page);
        const allShots = await readShots(page, ac20From);
        table('  every projectile during AC-20/21', allShots,
            ['id', 'name', 'from', 'fromName', 'target', 'firstTick', 'lastTick']);
        const shells = allShots.filter((shot) => shot.from === shooterId && shot.target === victimId);
        table('  shells fired from the ground', shells.map((shot) => ({
            id: shot.id, name: shot.name, target: shot.target, samples: shot.samples,
            firstY: shot.first?.y, lastY: shot.last?.y,
            firstElev: shot.first ? shot.first.z + shot.first.elev : null,
            lastElev: shot.last ? shot.last.z + shot.last.elev : null,
            lastCell: shot.last ? `${shot.last.rx},${shot.last.ry}` : null,
            ticks: shot.lastTick - shot.firstTick,
        })));
        const deckAbsoluteElevation = geometry.deck2.z + DECK_ELEVATION;
        // `final` is the position at the removal event -- after the deck clamp
        // and the detonation. `last` is the newest 15 ms poll, which is a tick
        // short of it.
        const landed = shells.filter((shot) => shot.final ?? shot.last).map((shot) => {
            const at = shot.final ?? shot.last;
            return {
                id: shot.id, source: shot.final ? 'removal event' : 'last poll',
                stopElev: Number((at.z + at.elev).toFixed(3)),
                stopY: at.y,
                cell: `${at.rx},${at.ry}`,
                onDeck: Math.abs(at.z + at.elev - deckAbsoluteElevation) <= 0.01,
                yMatchesDeck: Math.abs(at.y - arm.deckWorldY) <= DECK_Y_TOLERANCE,
            };
        });
        table('  where each shell stopped', landed);
        const ac20 = {
            shells: shells.length,
            // Where the muzzle was: below the deck means the shot really came
            // from the ground beside the bridge and not from the deck itself.
            firedBelowDeck: shells.every((shot) => shot.first && shot.first.z + shot.first.elev < deckAbsoluteElevation),
            muzzleElevations: [...new Set(shells.filter((shot) => shot.first).map((shot) => shot.first.z + shot.first.elev))],
            shooterEverOnBridge: [...opening, ...shelling].some((row) => row.onBridge),
            deckElevation: deckAbsoluteElevation, deckWorldY: arm.deckWorldY,
            stoppedOnDeck: landed.filter((row) => row.onDeck).length,
            elevations: [...new Set(landed.map((row) => row.stopElev))],
            measuredFrom: [...new Set(landed.map((row) => row.source))],
            windowTicks: ac20To - ac20From, windowSeconds: seconds(ac20To - ac20From),
        };
        const bridgeStage = geometry.bridgeStrength === null ? null : Math.ceil(geometry.bridgeStrength / 2);
        const ac21 = {
            bridgeStrength: geometry.bridgeStrength,
            stage: bridgeStage,
            startHitPoints: arm.pieceHitPoints,
            endHitPoints: shelling[shelling.length - 1].pieceHp,
            lost: arm.pieceHitPoints === null ? null : arm.pieceHitPoints - shelling[shelling.length - 1].pieceHp,
            shellsOnDeck: landed.filter((row) => row.onDeck).length,
            destroyableBridges: forcing.destroyableBridges,
            rolls: rolls?.rolls ?? null,
            forcedRolls: rolls?.forced ?? null,
            restoredTo: rolls?.restoredTo ?? null,
        };
        ac21.stagesLost = ac21.lost === null || !bridgeStage ? null : ac21.lost / bridgeStage;
        await page.waitForTimeout(2000);
        await phase('done');

        // ------------------------------------------------------------ verdicts
        section('expectations');
        log(`  AC-19 ${JSON.stringify(ac19)}`);
        log(`  AC-10 ${JSON.stringify(ac10)}`);
        log(`  AC-11 ${JSON.stringify(ac11)}`);
        log(`  AC-20 ${JSON.stringify(ac20)}`);
        log(`  AC-21 ${JSON.stringify(ac21)}`);
        expect(ac19.underHp[0] === ac19.underHp[1] && ac19.aboveHp[0] === ac19.aboveHp[1],
            `AC-19: over ${ac19.seconds} s (${ac19.ticks} ticks) neither tank's hit points move`, ac19);
        expect(ac19.shotsBetween === 0,
            'AC-19: not one projectile flies between the tank under the deck and the tank on it', ac19);
        expect(ac10.leftCell !== null && ac10.leftAfterTicks <= AC10_TICK_BUDGET,
            `AC-10: ordered to attack through the deck, the tank leaves cell ${startCell} within ${AC10_TICK_BUDGET} ticks`, ac10);
        expect(ac10.shotsFired > 0,
            'AC-10: and once off the bridge cell it fires at the target the gate refused from below', ac10);
        expect(ac11.moved || ac11.fired,
            `AC-11: over ${AC11_SECONDS} s the refused attacker never just stands silent -- it moves or it fires`, ac11);
        expect(ac20.shells > 0, 'AC-20: the tank beside the bridge got a shell into the air at the tank on the deck', ac20);
        expect(ac20.firedBelowDeck,
            'AC-20 precondition: every measured shell left a muzzle below the deck, i.e. from the ground beside the bridge', ac20);
        expect(ac20.stoppedOnDeck === ac20.shells && ac20.shells > 0,
            `AC-20: every shell stops exactly at the deck elevation ${deckAbsoluteElevation}`
            + ` (tile z ${geometry.deck2.z} + ${DECK_ELEVATION}), not above or below it`,
            ac20);
        expect(ac21.startHitPoints === ac21.bridgeStrength,
            `AC-21: the piece under the target starts at [CombatDamage] BridgeStrength ${ac21.bridgeStrength}`, ac21);
        expect(ac21.destroyableBridges === true,
            'AC-21 precondition: the game runs with destroyable bridges, so a Wall blast may roll', ac21);
        expect(ac21.rolls > 0,
            `AC-21: the shells on the deck drew the bridge roll (${ac21.rolls} rolls, ${ac21.forcedRolls} forced)`, ac21);
        expect(ac21.stagesLost !== null && ac21.stagesLost >= 1 && Number.isInteger(ac21.stagesLost),
            `AC-21 (yr-bridge-collapse-roll AC-16): with the roll forced, the piece loses at least one stage, and only`
            + ` whole stages of ceil(BridgeStrength/2) = ${ac21.stage}, never a Verses-scaled amount`, ac21);
        expect(ac21.restoredTo === ac21.bridgeStrength,
            `AC-21 teardown: [CombatDamage] BridgeStrength is back at ${ac21.bridgeStrength}`, ac21);
    } finally {
        table('  phases (speed 6 = 60 ticks/s)', phases, ['phase', 'tick', 'seconds']);
        // Teardown runs after a failed assertion too, when the page may already
        // be gone; a recorder that cannot be detached costs nothing, and letting
        // it throw here would replace the real failure with a teardown error.
        await stopShotRecorder(page).catch((error) => log(`  (could not stop the shot recorder: ${error})`));
        await restoreBridgeStrength(page, null).catch((error) => log(`  (could not restore BridgeStrength: ${error})`));
        await page.evaluate(() => {
            const cast = window.__e2eCast;
            if (!cast) return;
            for (const key of ['under', 'above', 'shooter', 'victim']) {
                const unit = cast[key];
                if (!unit) continue;
                if (unit.isSpawned) cast.game.unspawnObject(unit);
                unit.dispose();
            }
        }).catch((error) => log(`  (could not despawn the cast: ${error})`));
    }
}
