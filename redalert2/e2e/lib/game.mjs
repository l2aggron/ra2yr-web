// Thin wrappers over what the running game exposes on `window.__ra2debug`
// (GameScreen.ts, `debugRoot` / `debugRoot.helpers`), plus the sampler the
// scenarios build their evidence tables from.
//
// The enums are imported from the sources rather than mirrored, so a
// renumbering in the engine cannot silently desync a scenario.
import { config } from './config.mjs';

export { OrderType } from '../../src/game/order/OrderType.ts';
export { ObjectType } from '../../src/engine/type/ObjectType.ts';
export { AnimationType } from '../../src/engine/renderable/entity/building/AnimationType.ts';
export { GameSpeed } from '../../src/game/GameSpeed.ts';
export { LandType } from '../../src/game/type/LandType.ts';
export { HarvesterStatus } from '../../src/game/gameobject/trait/HarvesterTrait.ts';
export { EventType } from '../../src/game/event/EventType.ts';
import { IsoCoords } from '../../src/engine/IsoCoords.ts';
// A re-export creates no local binding, and `boardTransport` below needs the
// VALUES of these two enums, so they are imported as well.
import { OrderType as OrderTypeValue } from '../../src/game/order/OrderType.ts';
import { EventType as EventTypeValue } from '../../src/game/event/EventType.ts';

/**
 * Evaluate `probe` in the page every `every` ms, `times` times, collecting the
 * returned objects with the elapsed seconds prepended. `until(row, rows)`
 * stops early when it returns true.
 */
export async function sample(page, probe, { every = config.sampleMs, times = 10, until = null, arg } = {}) {
    const rows = [];
    for (let index = 0; index < times; index++) {
        await page.waitForTimeout(every);
        const row = await page.evaluate(probe, arg);
        rows.push({ t: Number((((index + 1) * every) / 1000).toFixed(2)), ...row });
        if (until && until(row, rows)) break;
    }
    return rows;
}

export const ownedUnits = (page) =>
    page.evaluate(() => window.__ra2debug.helpers.getOwnedUnits());

export const spawnOwnedCopies = (page, name, count, radius) =>
    page.evaluate(([unitName, howMany, maxDistance]) =>
        window.__ra2debug.helpers.spawnOwnedUnitCopiesByName(unitName, howMany, maxDistance),
    [name, count, radius]);

export const despawnOwned = (page, ids) =>
    page.evaluate((unitIds) => window.__ra2debug.helpers.despawnOwnedUnitsByIds(unitIds), ids);

export const clickPoint = (page, name) =>
    page.evaluate((unitName) => window.__ra2debug.helpers.getOwnedUnitClickPointByName(unitName), name);

/**
 * Issue an order through the same api the UI uses
 * (`ActionsApi.orderUnits(unitIds, orderType, targetX, targetY, useBridge)`).
 *
 * With `targetY` omitted, `targetX` is an object id -- the object-target call
 * every existing caller makes. Passing both makes it a TILE target
 * (`ActionsApi.ts:167` branches on `targetY !== undefined`), which is the only
 * way to order a Move: `orderUnits(page, ids, OrderType.Move, rx, ry)`.
 */
export const orderUnits = (page, unitIds, orderType, targetX, targetY, useBridge) =>
    page.evaluate(([ids, order, x, y, bridge]) =>
        window.__ra2debug.actionsApi.orderUnits(ids, order, x, y, bridge),
    [unitIds, orderType, targetX, targetY, useBridge]);

/**
 * `orderUnits` at a TILE rather than an object: `ActionsApi.orderUnits` takes
 * `(ids, orderType, targetX, targetY, useBridge)` and the two-coordinate form
 * is what the UI uses for a move order on the ground.
 *
 * `useBridge` picks the destination's layer (`TargetBridgeMode`,
 * `ActionsApi.ts:199-202`): `true` pins the order to the bridge deck over the
 * tile, `false` to the ground under it, omitted leaves it on `Auto`. Without it
 * a Move onto a high bridge cell is free to route around the span, which is
 * exactly what a scenario about driving ACROSS the bridge must not allow.
 */
export const orderUnitsAtTile = (page, unitIds, orderType, tile, { useBridge } = {}) =>
    page.evaluate(([ids, order, rx, ry, bridge]) =>
        window.__ra2debug.actionsApi.orderUnits(ids, order, rx, ry, bridge),
    [unitIds, orderType, tile.rx, tile.ry, useBridge]);

/**
 * Try tiles for the first enemy combatant until staging accepts `name` near an
 * object the local player already owns. Returns the new object's id.
 * Runs entirely in the page: the sim objects never cross the bridge.
 */
export const spawnForEnemy = (page, name, objectType, { minRing = 3, maxRing = 12 } = {}) =>
    page.evaluate(([typeName, type, from, to]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const enemy = game.playerList.getCombatants()
            .find((player) => player !== debug.localPlayer && !player.isObserver);
        if (!enemy) return { error: 'no enemy combatant' };
        const anchor = debug.localPlayer.getOwnedObjects().find((object) => object.isSpawned);
        if (!anchor) return { error: 'local player owns nothing spawned' };
        let lastError = null;
        for (let ring = from; ring <= to; ring++) {
            for (const [dx, dy] of [[ring, 0], [0, ring], [-ring, 0], [0, -ring],
                [ring, ring], [-ring, -ring], [ring, -ring], [-ring, ring]]) {
                const tile = game.map.tiles.getByMapCoords(anchor.tile.rx + dx, anchor.tile.ry + dy);
                if (!tile) continue;
                const object = game.createObject(type, typeName);
                try {
                    game.changeObjectOwner(object, enemy);
                    game.e2ePlacement?.(object, tile);
                    game.spawnObject(object, tile);
                    return {
                        id: object.id, name: object.name, enemy: enemy.name,
                        tile: { rx: tile.rx, ry: tile.ry },
                    };
                } catch (error) {
                    lastError = String(error);
                    // The tile did not take the object; try the next one. The
                    // reason is reported if every candidate fails.
                    // changeObjectOwner enrolled it in the enemy's owned list; a
                    // discarded object left there makes removeAllPlayerAssets
                    // throw when the enemy is defeated.
                    try { object.owner?.removeOwnedObject(object); object.dispose(); } catch (disposeError) { lastError += ` | dispose: ${disposeError}`; }
                }
            }
        }
        return { error: `could not place ${typeName}: ${lastError}` };
    }, [name, objectType, minRing, maxRing]);

/**
 * Spawn an object on an exact tile for `house` -- 'local' or 'enemy', the first
 * hostile combatant. A positive radius permits the nearest legal alternative.
 * Returns the id and actual tile.
 *
 * A building takes the `createObject` + `changeObjectOwner` route rather than
 * `createUnitForPlayer`, which throws for anything but an aircraft, vehicle or
 * infantry (`Game.ts:549`); it lands in `BuildStatus.BuildUp`, so the buildup
 * sequence a scenario may want to watch really plays.
 */
export const spawnOnTile = (page, name, objectType, tile, { house = 'local', radius = 0 } = {}) =>
    page.evaluate(([unitName, type, rx, ry, owner, search]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const player = owner === 'local'
            ? debug.localPlayer
            : game.playerList.getCombatants().find((candidate) =>
                candidate !== debug.localPlayer && !candidate.isObserver
                && !game.alliances.areAllied(candidate, debug.localPlayer));
        if (!player) return { error: `no ${owner} house in this skirmish` };
        const target = game.map.tiles.getByMapCoords(rx, ry);
        if (!target) return { error: `no tile at ${rx},${ry}` };
        const rules = game.rules.getObject(unitName, type);
        let unit;
        if (rules.type === 2 /* ObjectType.Building */) {
            unit = game.createObject(rules.type, rules.name);
            game.changeObjectOwner(unit, player);
        } else {
            unit = game.createUnitForPlayer(rules, player);
        }
        try {
            const spot = game.e2ePlacement?.(unit, target, search) ?? target;
            game.spawnObject(unit, spot);
        } catch (error) {
            unit.owner.removeOwnedObject(unit);
            unit.dispose();
            return { error: `could not spawn ${unitName}: ${error}` };
        }
        return { id: unit.id, name: unit.name, house: player.name, tile: { rx: unit.tile.rx, ry: unit.tile.ry } };
    }, [name, objectType, tile.rx, tile.ry, house, radius]);

/**
 * Spawn an overlay (a wall section, say) on each of `tiles` (`[{ rx, ry }]`),
 * the way the map loader does (`Game.ts` overlay pass): `createObject` with
 * `ObjectType.Overlay`, `overlayId` from the rules, then `spawnObject`. Overlays
 * are cell data, not cast members, so they are not on `__e2eCast`; read them
 * back with `overlaysOnTile`. Returns the spawned count per tile.
 */
export const spawnOverlays = (page, name, tiles) => page.evaluate(([overlayName, list]) => {
    const game = window.__ra2debug.game;
    const id = game.rules.getOverlayId(overlayName);
    return list.map(({ rx, ry }) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        if (!tile) throw new Error(`spawnOverlays: no tile at ${rx},${ry}`);
        const overlay = game.createObject(4 /* ObjectType.Overlay */, overlayName);
        overlay.overlayId = id;
        overlay.value = 0;
        game.spawnObject(overlay, tile);
        return game.map.getGroundObjectsOnTile(tile).filter((object) => object.isOverlay?.() && object.name === overlayName).length;
    });
}, [name, tiles]);

/** Names of the overlays currently standing on `tile`. */
export const overlaysOnTile = (page, tile) => page.evaluate(([rx, ry]) => {
    const game = window.__ra2debug.game;
    const at = game.map.tiles.getByMapCoords(rx, ry);
    return game.map.getGroundObjectsOnTile(at).filter((object) => object.isOverlay?.() && !object.isDestroyed).map((object) => object.name);
}, [tile.rx, tile.ry]);

/**
 * Spawn a named cast at cell offsets from an anchor, and keep it in the page as
 * `window.__e2eCast` -- the sim objects never cross the bridge, so scenarios
 * address them by key afterwards.
 *
 * `cast` is `{ key: [rulesName, objectType, dx, dy, house?, radius?], ... }`; a value
 * that is an array of such tuples becomes an array of units under that key.
 * `house` is `'local'` (default) or `'enemy'` -- the first hostile combatant,
 * resolved the way `spawnOnTile` does -- for a victim whose kill has to score.
 *
 * The anchor is the first unit the local player owns (the MCV, where the
 * runner's camera already sits); `options.anchor = { rx, ry }` puts the cast
 * at a chosen tile instead, for a scene whose geometry the scenario found
 * in-page (a shoreline, say) rather than wherever the start location is.
 * `options.merge = true` adds the new members to the cast already on the page
 * instead of replacing it -- for a scenario that stages its second arm only
 * after the first arm's enemies are dead.
 * `options.freeze = [keys]` applies `castFreeze` to those members inside this
 * same evaluate, before the page gets a tick back: an enemy spawned in range
 * of a friendly gun otherwise fires in the ticks between two bridge calls, and
 * the friendly's RETALIATION ignores CanPassiveAquire -- on 2026-09-05 a
 * Magnetron lifted its Grizzly before the scenario had ordered anything.
 */
// An anchor callback checks the inline cast and its building sites together before any unit spawns.
export const spawnCast = async (page, cast, { anchor = null, merge = false, freeze = [] } = {}) => page.evaluate(([spec, at, keep, still]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    let origin = at;
    if (!origin) {
        const first = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
        if (!first) throw new Error('no owned unit to anchor the cast on');
        origin = { rx: first.tile.rx, ry: first.tile.ry };
    }
    const houses = {
        local: me,
        enemy: game.playerList.getCombatants().find((candidate) =>
            candidate !== me && !candidate.isObserver && !game.alliances.areAllied(candidate, me)),
    };
    const make = ([unitName, type, dx, dy, house = 'local', radius = 0]) => {
        const player = houses[house];
        if (!player) throw new Error(`no ${house} house in this skirmish`);
        const tile = game.map.tiles.getByMapCoords(origin.rx + dx, origin.ry + dy);
        if (!tile) throw new Error(`no tile at +${dx},${dy} from the anchor ${origin.rx},${origin.ry}`);
        const rules = game.rules.getObject(unitName, type);
        let unit;
        if (rules.type === 2 /* ObjectType.Building */) { // as in spawnOnTile
            unit = game.createObject(rules.type, rules.name);
            game.changeObjectOwner(unit, player);
        } else {
            unit = game.createUnitForPlayer(rules, player);
        }
        try {
            game.spawnObject(unit, radius ? game.e2ePlacement(unit, tile, radius) : tile);
        } catch (error) {
            unit.owner.removeOwnedObject(unit);
            unit.dispose();
            throw error;
        }
        return unit;
    };
    const members = keep && window.__e2eCast ? window.__e2eCast : { game };
    const report = {};
    for (const [key, value] of Object.entries(spec)) {
        if (Array.isArray(value[0])) {
            members[key] = value.map(make);
            report[key] = members[key].map((unit) => [unit.id, unit.name, unit.tile.rx, unit.tile.ry, unit.owner.name]);
        } else {
            members[key] = make(value);
            report[key] = [members[key].id, members[key].name, members[key].tile.rx, members[key].tile.ry, members[key].owner.name];
        }
    }
    for (const key of still) {
        const member = members[key];
        if (!member) throw new Error(`spawnCast: freeze names no cast member '${key}'`);
        for (const unit of Array.isArray(member) ? member : [member]) {
            unit.unitOrderTrait.cancelAllTasks();
            unit.moveTrait?.setDisabled(true);
            unit.attackTrait?.setDisabled(true);
        }
    }
    window.__e2eCast = members;
    return report;
}, [cast, typeof anchor === 'function' ? await anchor(cast) : anchor, merge, freeze]);

/**
 * Make cast key `key` refer to the member currently under `source`, so a probe
 * written against a fixed key (`magnetronState` reads `victim`) follows the
 * scenario onto its next subject -- a second faller after the first one died.
 */
export const castRebind = (page, key, source) => page.evaluate(([to, from]) => {
    const cast = window.__e2eCast;
    if (!cast[from]) throw new Error(`castRebind: no cast member '${from}'`);
    cast[to] = cast[from];
    return cast[to].id;
}, [key, source]);

/**
 * Cancel a cast member's tasks and disable its move and attack traits, so a
 * unit the AI house owns stays on the tile the scenario put it on and shoots
 * nobody -- a prop, not a combatant. MagnetizedTrait moves a held victim by
 * writing its position, not through MoveTrait, so a frozen victim is still
 * dragged; it only skips the disables it would otherwise apply itself.
 *
 * This does nothing about what OTHER units do to the frozen one: the local
 * player's own units open fire on an enemy in sight, so a scenario with an
 * enemy prop keeps every friendly gun off the field until the prop is gone.
 * And it runs a bridge call after the spawn -- ticks in which the prop may
 * already have fired; `spawnCast({ freeze })` closes that gap.
 */
export const castFreeze = (page, who) => page.evaluate((key) => {
    const member = window.__e2eCast[key];
    for (const unit of Array.isArray(member) ? member : [member]) {
        unit.unitOrderTrait.cancelAllTasks();
        unit.moveTrait?.setDisabled(true);
        unit.attackTrait?.setDisabled(true);
    }
    return true;
}, who);

/** Force-fire cast member `who`'s primary weapon at cast member `target`. */
export const castAttack = (page, who, target) => page.evaluate(([source, destination]) => {
    const cast = window.__e2eCast;
    const attackers = Array.isArray(cast[source]) ? cast[source] : [cast[source]];
    const victim = cast[destination];
    for (const attacker of attackers) {
        attacker.unitOrderTrait.cancelAllTasks();
        attacker.unitOrderTrait.addTask(attacker.attackTrait.createAttackTask(
            cast.game, victim, victim.tile, attacker.primaryWeapon, { force: true }));
    }
    return attackers[0].primaryWeapon?.rules?.name ?? null;
}, [who, target]);

/**
 * Select units by id, as a click would, so their health bars are drawn:
 * whatever a scenario measures on a unit (hit points, most often) is then
 * visible to whoever watches the run or its recording. Enemy units can be
 * selected too -- the game draws their bar the same way.
 */
export const selectUnits = (page, ids) => page.evaluate((wanted) => {
    const debug = window.__ra2debug;
    const selection = debug.unitSelection;
    selection.deselectAll();
    const world = debug.game.getWorld();
    for (const id of wanted) {
        if (world.hasObjectId(id)) selection.addToSelection(debug.game.getObjectById(id));
    }
    return selection.getSelectedUnits().map((unit) => unit.id);
}, ids);

/** `selectUnits` for a cast member (or an array member) by key.
 *  Pass several keys to select every significant object whose health bar
 *  the recording must show. */
export const castSelect = (page, who) => page.evaluate((key) => {
    const cast = window.__e2eCast;
    const keys = Array.isArray(key) ? key : [key];
    const selection = window.__ra2debug.unitSelection;
    selection.deselectAll();
    for (const name of keys) {
        const members = Array.isArray(cast[name]) ? cast[name] : [cast[name]];
        for (const unit of members) selection.addToSelection(unit);
    }
    return selection.getSelectedUnits().map((unit) => unit.id);
}, who);

/** What the Stop order (the S key) does to a cast member's task list. */
export const castStop = (page, who) => page.evaluate((key) => {
    const member = window.__e2eCast[key];
    // Arrays like castAttack and castSelect already take: a key naming several
    // units stops all of them, so a scenario can cease fire with one call.
    for (const unit of Array.isArray(member) ? member : [member]) {
        unit.unitOrderTrait.cancelAllTasks();
    }
    return true;
}, who);

/**
 * Walk a passenger into a transport, and say which route got it there.
 *
 * Boarding is SETUP, not a criterion: it must not be able to fail a run. The
 * ordered route is tried first because it is the one a player uses; when the
 * pathing does not deliver inside `polls` polls of `pollMs`, the scripted load
 * reproduces `EnterTransportTask`'s EnterTransport state exactly
 * (`src/game/gameobject/task/EnterTransportTask.ts`: limbo with
 * `inTransport: true`, dispatch EnterTransportEvent + EnterObjectEvent, push
 * onto `transportTrait.units`). Which route ran is handed to `log`, because a
 * scenario whose numbers came off a scripted load has to say so.
 * `kflow/tasks/BACKLOG/yr-battle-bunker-entry-flake` is the same shape of
 * flake, and it cost another task a whole run.
 */
export async function boardTransport(page, passengerKey, transportKey,
    { log = () => {}, polls = 80, pollMs = config.sampleMs } = {}) {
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
    await orderUnits(page, [state.passenger], OrderTypeValue.EnterTransport, state.transport);
    for (let poll = 0; poll < polls; poll++) {
        await page.waitForTimeout(pollMs);
        const aboard = await page.evaluate((t) =>
            window.__e2eCast[t].transportTrait.units.length, transportKey);
        if (aboard > state.aboard) {
            log(`  ${passengerKey} boarded ${transportKey} by ORDER after ${poll + 1} polls `
                + `(${((poll + 1) * pollMs) / 1000}s)`);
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
    }, [passengerKey, transportKey, EventTypeValue.EnterTransport, EventTypeValue.EnterObject]);
    log(`  ${passengerKey} did not board ${transportKey} by order in `
        + `${(polls * pollMs) / 1000}s -- SCRIPTED load used: ${JSON.stringify(scripted)}`);
    return { route: 'scripted', polls, ...scripted };
}

/**
 * When the scenario's action began, for the recording's cut: `frameOn` sets
 * it once the camera is on the spawned units, so the footage opens framed
 * rather than on the camera jump. The runner resets it per scenario.
 */
export const actionMark = { at: null };

/**
 * Centre the camera on `tile` (`{ rx, ry }`, fractional for a point between
 * units). Returns the pan asked for and the one that took.
 *
 * The pan is `MapPanningHelper.computeCameraPanFromTile` recomputed with the
 * engine's own `IsoCoords` on this side of the bridge: the helper is not on
 * `__ra2debug`, and the world origin it subtracts cancels in the difference,
 * so the origin is initialised at zero. `setPan` clamps to the pan limits;
 * near a map edge the tile ends up off-centre, which `pan` vs `wanted` shows.
 */
export async function panTo(page, tile) {
    const z = await page.evaluate(([rx, ry]) =>
        window.__ra2debug.game.map.tiles.getByMapCoords(Math.floor(rx), Math.floor(ry))?.z ?? 0,
    [tile.rx, tile.ry]);
    IsoCoords.init({ x: 0, y: 0 });
    const screen = IsoCoords.tile3dToScreen(tile.rx + 0.5, tile.ry + 0.5, z);
    const origin = IsoCoords.worldToScreen(0, 0);
    const wanted = { x: Math.floor(screen.x - origin.x), y: Math.floor(screen.y - origin.y) };
    const pan = await page.evaluate((next) => {
        const cameraPan = window.__ra2debug.worldScene.cameraPan;
        cameraPan.setPan(next);
        return cameraPan.getPan();
    }, wanted);
    return { wanted, pan };
}

/**
 * Mark the start of the action and hold `lead` ms of still scene before it,
 * so the recording opens on the framed map and the spawn that follows is in
 * it. For a scenario whose spawn is worth watching -- units appearing next to
 * the MCV the camera already sits on (`frameGame`) -- this goes right before
 * the spawn; no pan follows, so the footage holds one view throughout.
 */
export async function markAction(page, { lead = 1500, caption: line = null } = {}) {
    if (line) await caption(page, line);
    actionMark.at = Date.now();
    await page.waitForTimeout(lead);
}

/**
 * Centre the camera on `tile` and mark the start of the action: for a
 * scenario whose subject is far from the MCV (an enemy building) and whose
 * spawn is not the point. The pan happens after the spawn, because only then
 * is there a tile to centre on, and settles for longer than the recording's
 * lead before the mark, so the camera jump stays out of the footage. The
 * sim does not care about the camera, so scenarios call this unconditionally
 * rather than only when recording, and a recorded run is the same run.
 */
export async function frameOn(page, tile) {
    const framed = await panTo(page, tile);
    await page.waitForTimeout(1000);
    actionMark.at = Date.now();
    return framed;
}

/**
 * Write `text` into the game's own on-HUD debug line, so a recording says what
 * it is proving while it proves it.
 *
 * The engine already has the text layer: `Game.debugText` is a `BoxedVar` the
 * HUD's `DebugText` component renders at 30 Hz, gated on `runtimeVars.debugText`
 * (`ConsoleVars.ts:5`). Both survive on `__ra2debug` for the life of the match --
 * `GameScreen.clearDebugBridge` does not clear `runtimeVars` -- so a caption needs
 * no `src/` change and no DOM overlay. The sim-action route
 * (`actionsApi.setGlobalDebugText`) is gated on `localPlayer.getDebugMode()` and
 * is not the working path.
 *
 * The text is English on purpose: it is burned into a committed artefact, like a
 * log line. `DebugText` wraps at roughly 110 * width / 600 characters and splits
 * on newlines, so keep a line short and put a second clause on its own line.
 * The current caption stays two white lines at the top; the previous few slide
 * down, grey slightly and fade, so a recording still shows what just happened.
 */
export const caption = (page, text) => page.evaluate((line) => {
    const debug = window.__ra2debug;
    // The menu has no game text layer, so there the line is a plain page overlay.
    let overlay = document.getElementById('e2e-menu-caption');
    if (debug.game) {
        overlay?.remove();
        debug.runtimeVars.debugText.value = true;
        debug.game.debugText.value = line;
        return line;
    }
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'e2e-menu-caption';
        overlay.style.cssText = 'position:fixed;left:4px;top:4px;z-index:99999;pointer-events:none;color:#fff;background:#000c;font:14px sans-serif;padding:2px 6px';
        document.body.append(overlay);
    }
    overlay.textContent = line;
    return line;
}, text);

/** Clear the caption without turning the layer off (the next one reappears). */
export const captionOff = (page) => page.evaluate(() => {
    window.__ra2debug.game.debugText.value = '';
    return true;
});

/**
 * Reveal the local player's shroud around every named cast member, including
 * each building's foundation, and report who is still in the black.
 *
 * `revealAround` only queues an invalidation; `MapShroud.update` applies it on
 * the next tick, so this waits one tick's worth before reading the flags.
 * A unit on an Unexplored tile is not drawn (`isShrouded` is that check), which
 * is how a Magnetron 16 tiles from the MCV passed `frameCast.fits` and still
 * did not appear in the recording.
 *
 * Call this after spawn, before `frameCast`. The rule the recording has to
 * satisfy is `clear && visible`, not camera arithmetic alone.
 *
 * `extraTiles` (`[{ rx, ry }]`) are places the scenario asserts on that hold
 * no cast member yet -- the tile a spawned-in team will appear on -- revealed
 * and reported like a member under the key `tile:<rx>,<ry>`.
 */
export async function revealCast(page, keys = null, { extraTiles = [] } = {}) {
    await page.evaluate(([wanted, extras]) => {
        const debug = window.__ra2debug;
        const cast = window.__e2eCast;
        if (!cast) throw new Error('revealCast: no cast on the page (spawnCast first)');
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        const names = wanted ?? Object.keys(cast).filter((key) => key !== 'game');
        for (const name of names) {
            const member = cast[name];
            if (!member) throw new Error(`revealCast: no cast member '${name}'`);
            for (const unit of Array.isArray(member) ? member : [member]) {
                const foundation = unit.getFoundation?.() ?? { width: 1, height: 1 };
                const width = foundation.width ?? 1;
                const height = foundation.height ?? 1;
                const radius = Math.max(4, unit.sight ?? 0, width, height);
                shroud.revealAround(unit.tile, radius);
            }
        }
        for (const extra of extras) {
            const tile = debug.game.map.tiles.getByMapCoords(extra.rx, extra.ry);
            if (!tile) throw new Error(`revealCast: no tile at ${extra.rx},${extra.ry}`);
            shroud.revealAround(tile, 4);
        }
        return true;
    }, [keys, extraTiles]);
    await page.waitForTimeout(500);
    return page.evaluate(([wanted, extras]) => {
        const debug = window.__ra2debug;
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        const cast = window.__e2eCast;
        const names = wanted ?? Object.keys(cast).filter((key) => key !== 'game');
        const members = [];
        for (const extra of extras) {
            const tile = debug.game.map.tiles.getByMapCoords(extra.rx, extra.ry);
            members.push({
                key: `tile:${extra.rx},${extra.ry}`, id: null, unit: null,
                rx: extra.rx, ry: extra.ry, shrouded: !tile || shroud.isShrouded(tile, 0),
            });
        }
        for (const name of names) {
            const member = cast[name];
            for (const unit of Array.isArray(member) ? member : [member]) {
                const foundation = unit.getFoundation?.() ?? { width: 1, height: 1 };
                let shrouded = false;
                for (let dx = 0; dx < (foundation.width ?? 1); dx++) {
                    for (let dy = 0; dy < (foundation.height ?? 1); dy++) {
                        const tile = debug.game.map.tiles.getByMapCoords(
                            unit.tile.rx + dx, unit.tile.ry + dy,
                        );
                        if (!tile || shroud.isShrouded(tile, unit.tileElevation ?? 0)) shrouded = true;
                    }
                }
                members.push({
                    key: name, id: unit.id, unit: unit.name,
                    rx: unit.tile.rx, ry: unit.tile.ry, shrouded,
                });
            }
        }
        return {
            members,
            shrouded: members.filter((row) => row.shrouded).map((row) => row.key),
            clear: members.every((row) => !row.shrouded),
        };
    }, [keys, extraTiles]);
}

/**
 * Lift the shroud off the whole map for the local player
 * (`MapShroud.revealAll`, the call the observer mode makes), then wait for the
 * renderer to pick it up. For a scene whose frame is wider than any cast
 * member's sight: revealing around the cast leaves the ground between and
 * around them black, and a recording that is mostly black is not evidence.
 */
export async function revealMap(page) {
    await page.evaluate(() => {
        const debug = window.__ra2debug;
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        if (!shroud) throw new Error('revealMap: the local player has no shroud');
        shroud.revealAll();
        return true;
    });
    await page.waitForTimeout(300);
}

/**
 * Count the shrouded tiles the camera shows right now: every map tile whose
 * centre, projected with the engine's `IsoCoords` like `panTo` does, lies
 * inside the view (the pan is the view centre in zoom-1 screen pixels, the
 * view spans `viewport / zoom` of them, `WorldScene.ts:316-318`), widened by
 * half a tile so a tile cut by the screen edge counts too. `onScreen` is the
 * number of tiles tested, so a zero `shrouded` over zero tiles cannot pass
 * for coverage.
 */
export async function shroudOnScreen(page) {
    const scene = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        const tiles = debug.game.map.tiles.getAll();
        const flat = new Array(tiles.length * 4);
        tiles.forEach((tile, index) => {
            flat[index * 4] = tile.rx;
            flat[index * 4 + 1] = tile.ry;
            flat[index * 4 + 2] = tile.z ?? 0;
            flat[index * 4 + 3] = shroud.isShrouded(tile, 0) ? 1 : 0;
        });
        const world = debug.worldScene;
        return {
            flat,
            pan: world.cameraPan.getPan(),
            zoom: world.cameraZoom.getZoom(),
            viewport: { width: world.viewport.width, height: world.viewport.height },
        };
    });
    IsoCoords.init({ x: 0, y: 0 });
    const origin = IsoCoords.worldToScreen(0, 0);
    const tileSize = IsoCoords.getScreenTileSize();
    const halfWidth = scene.viewport.width / (2 * scene.zoom) + tileSize.width / 2;
    const halfHeight = scene.viewport.height / (2 * scene.zoom) + tileSize.height / 2;
    let onScreen = 0;
    const shrouded = [];
    for (let index = 0; index < scene.flat.length; index += 4) {
        const [rx, ry, z, isShrouded] = scene.flat.slice(index, index + 4);
        const screen = IsoCoords.tile3dToScreen(rx + 0.5, ry + 0.5, z);
        if (Math.abs(screen.x - origin.x - scene.pan.x) > halfWidth) continue;
        if (Math.abs(screen.y - origin.y - scene.pan.y) > halfHeight) continue;
        onScreen++;
        if (isShrouded) shrouded.push({ rx, ry });
    }
    return {
        onScreen, shrouded: shrouded.length, sample: shrouded.slice(0, 12),
        pan: scene.pan, zoom: scene.zoom, viewport: scene.viewport,
    };
}

/**
 * Frame the camera so every named cast member is on screen at once, and report
 * whether it actually managed it.
 *
 * `keys` names cast members (`spawnCast` keys); omitted, every member is used.
 * The bounding box is taken over their tiles *and* each building's foundation
 * (GAAIRC is 3x2; using the origin tile alone left the pad hanging off the
 * edge). Projected to screen with the engine's own `IsoCoords` on this side of
 * the bridge -- the same trick `panTo` uses, and for the same reason: the helper
 * is not on `__ra2debug` and the world origin cancels in the difference.
 *
 * Zoom is set before the pan, because a zoom change re-clamps the *current* pan
 * rather than re-centring (`WorldView.ts:53`) -- panning first and zooming after
 * is how `frameGame` ends up with its subject off screen near a map corner.
 *
 * The returned `fits` is arithmetic, not a screenshot: the box's projected
 * extent multiplied by the zoom that took, against the viewport. `visible` is
 * the rule scenarios assert on -- `fits` can still be true when a map-edge
 * clamp has pushed someone off screen. `shrouded` is who is still in the black
 * at this moment; reveal them with `revealCast` first. A scenario that asserts
 * on something must fail loudly when `visible` is false, rather than record
 * numbers about actors nobody can see.
 *
 * `extraTiles` (`[{ rx, ry }]`) widen the box to places that hold no cast
 * member yet (see `revealCast`). The returned `box` is the tile rectangle that
 * was framed, so a scenario can check later arrivals against it.
 *
 * `maxZoom` is the ceiling the framing may zoom IN to; the default 2 is the
 * product clamp `CameraZoom.MAX_ZOOM` (`CameraZoom.ts:68`), which `setZoom`
 * enforces unless `runtimeVars.freeCamera` is set (`CameraZoom.ts:92-94`). A
 * value above 2 therefore turns the free camera on for the rest of the run --
 * which ALSO lifts the pan limits (`CameraPan.ts:46`), so the camera may then
 * be panned past the map edge and `panTo` no longer clamps. That is what a
 * small cast wants: at zoom 2 a two-unit scene is a pair of specks, and the
 * recording is evidence a human reads.
 */
export async function frameCast(page, keys = null, { padding = 0.85, extraTiles = [], maxZoom = 2 } = {}) {
    const box = await page.evaluate(([wanted, extras]) => {
        const debug = window.__ra2debug;
        const cast = window.__e2eCast;
        if (!cast) throw new Error('frameCast: no cast on the page (spawnCast first)');
        const names = wanted ?? Object.keys(cast).filter((key) => key !== 'game');
        const units = [];
        for (const name of names) {
            const member = cast[name];
            if (!member) throw new Error(`frameCast: no cast member '${name}'`);
            for (const unit of Array.isArray(member) ? member : [member]) units.push(unit);
        }
        // A scene staged member by member (a distance sweep) frames its ground
        // before anyone stands on it: extraTiles alone are then the box.
        if (!units.length && !extras.length) throw new Error('frameCast: the named members are empty');
        const tiles = [];
        const shrouded = [];
        const shroud = debug.game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        for (const unit of units) {
            const foundation = unit.getFoundation?.() ?? { width: 1, height: 1 };
            const width = foundation.width ?? 1;
            const height = foundation.height ?? 1;
            for (let dx = 0; dx < width; dx++) {
                for (let dy = 0; dy < height; dy++) {
                    tiles.push({
                        rx: unit.tile.rx + dx,
                        ry: unit.tile.ry + dy,
                        z: unit.tile.z ?? 0,
                    });
                    const tile = debug.game.map.tiles.getByMapCoords(
                        unit.tile.rx + dx, unit.tile.ry + dy,
                    );
                    if (!tile || shroud.isShrouded(tile, unit.tileElevation ?? 0)) {
                        shrouded.push(unit.name);
                    }
                }
            }
        }
        for (const extra of extras) {
            const tile = debug.game.map.tiles.getByMapCoords(extra.rx, extra.ry);
            if (!tile) throw new Error(`frameCast: no tile at ${extra.rx},${extra.ry}`);
            tiles.push({ rx: extra.rx, ry: extra.ry, z: tile.z ?? 0 });
            if (shroud.isShrouded(tile, 0)) shrouded.push(`tile:${extra.rx},${extra.ry}`);
        }
        const scene = debug.worldScene;
        return {
            minRx: Math.min(...tiles.map((tile) => tile.rx)),
            maxRx: Math.max(...tiles.map((tile) => tile.rx)),
            minRy: Math.min(...tiles.map((tile) => tile.ry)),
            maxRy: Math.max(...tiles.map((tile) => tile.ry)),
            z: Math.max(...tiles.map((tile) => tile.z ?? 0)),
            viewport: { width: scene.viewport.width, height: scene.viewport.height },
            count: units.length,
            shrouded: [...new Set(shrouded)],
        };
    }, [keys, extraTiles]);

    IsoCoords.init({ x: 0, y: 0 });
    // The iso projection turns a rectangle of tiles into a diamond, so the screen
    // extent has to come from all four corners, not from the two opposite ones.
    const corners = [
        [box.minRx, box.minRy], [box.maxRx + 1, box.minRy],
        [box.minRx, box.maxRy + 1], [box.maxRx + 1, box.maxRy + 1],
    ].map(([rx, ry]) => IsoCoords.tile3dToScreen(rx, ry, box.z));
    const extent = {
        width: Math.max(...corners.map((c) => c.x)) - Math.min(...corners.map((c) => c.x)),
        height: Math.max(...corners.map((c) => c.y)) - Math.min(...corners.map((c) => c.y)),
    };

    const want = Math.min(
        (box.viewport.width * padding) / Math.max(extent.width, 1),
        (box.viewport.height * padding) / Math.max(extent.height, 1),
    );
    // No clamping DOWN here: setZoom already snaps onto the device-pixel grid and
    // clamps to [minZoom, MAX_ZOOM] (CameraZoom.ts:92-94), and minZoom is private
    // and below 1. Clamping on this side would floor the zoom at 1 and defeat the
    // whole point when the cast is too wide to fit at 1. The only ceiling applied
    // is `maxZoom`, and only above the product clamp does it need the free camera.
    const zoom = await page.evaluate(([wanted, ceiling, fit]) => {
        const debug = window.__ra2debug;
        if (ceiling > 2) debug.runtimeVars.freeCamera.value = true;
        const cameraZoom = debug.worldScene.cameraZoom;
        cameraZoom.setZoom(Math.min(wanted, ceiling));
        let got = cameraZoom.getZoom();
        // setZoom rounds to the NEAREST grid step. Where that step is too near for the
        // whole box, ask for less until a lower step takes or the zoom is at its floor.
        for (let ask = wanted; got > fit && ask > 0.1; got = cameraZoom.getZoom()) {
            ask *= 0.9;
            cameraZoom.setZoom(ask);
        }
        return got;
    }, [want, maxZoom, want / padding]);

    const centre = { rx: (box.minRx + box.maxRx + 1) / 2 - 0.5, ry: (box.minRy + box.maxRy + 1) / 2 - 0.5 };
    const framed = await panTo(page, centre);

    // A map-edge clamp is not by itself a problem: the box only leaves the screen
    // if the camera was pushed further off centre than the slack around the box.
    const shown = { width: extent.width * zoom, height: extent.height * zoom };
    const margin = {
        x: (box.viewport.width - shown.width) / 2,
        y: (box.viewport.height - shown.height) / 2,
    };
    const clampOffset = {
        x: Math.abs(framed.pan.x - framed.wanted.x),
        y: Math.abs(framed.pan.y - framed.wanted.y),
    };
    const fits = shown.width <= box.viewport.width && shown.height <= box.viewport.height;

    return {
        cast: box.count,
        box: { minRx: box.minRx, maxRx: box.maxRx, minRy: box.minRy, maxRy: box.maxRy },
        extent,
        zoom: { wanted: Number(want.toFixed(4)), got: zoom },
        pan: framed.pan,
        wantedPan: framed.wanted,
        clamped: clampOffset.x > 0 || clampOffset.y > 0,
        clampOffset,
        margin: { x: Number(margin.x.toFixed(1)), y: Number(margin.y.toFixed(1)) },
        fits,
        // The rule scenarios actually assert on: everyone is on screen.
        visible: fits && clampOffset.x <= margin.x && clampOffset.y <= margin.y,
        shrouded: box.shrouded,
    };
}

/** Throw with the page-side reason when a setup step reported one. */
export const orFail = (result, what) => {
    if (result?.error) throw new Error(`${what}: ${result.error}`);
    return result;
};

export { AnimationState } from '../../src/engine/Animation.ts';
export { PowerLevel } from '../../src/game/player/trait/PowerTrait.ts';

/**
 * Put one unit the local player owns and one hostile unit on adjacent free,
 * passable tiles near something the player already owns -- the setup every
 * Terror Drone scenario needs, where the drone must be able to reach its
 * victim immediately and neither may be dropped onto occupied ground.
 */
export const spawnAdjacentPair = (page, { own, enemy, objectType, minRing = 2, maxRing = 8, gap = 1 }) =>
    page.evaluate(([ownName, enemyName, type, from, to, apart]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const localPlayer = debug.localPlayer;
        const anchor = localPlayer.getOwnedObjects()
            .find((object) => object.isUnit?.() && object.isSpawned && object.isVehicle?.());
        if (!anchor) return { error: 'local player owns no spawned vehicle to anchor the spawn' };
        const hostile = game.playerList.getCombatants()
            .find((player) => player !== localPlayer && !game.alliances.areAllied(player, localPlayer));
        if (!hostile) return { error: 'no enemy combatant' };

        const candidates = [];
        for (let ring = from; ring <= to; ring++) {
            for (let dx = -ring; dx <= ring; dx++) {
                for (let dy = -ring; dy <= ring; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                    const tile = game.map.tiles.getByMapCoords(anchor.tile.rx + dx, anchor.tile.ry + dy);
                    if (tile && !game.map.tileOccupation.getObjectsOnTile(tile).length) candidates.push(tile);
                }
            }
        }
        const ownRules = game.rules.getObject(ownName, type);
        const enemyRules = game.rules.getObject(enemyName, type);
        const passable = (tile, rules) =>
            game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0
            && !game.map.terrain.findObstacles({ tile, onBridge: undefined }, anchor).length;
        const enemyTile = candidates.find((tile) => passable(tile, enemyRules));
        if (!enemyTile) return { error: `no passable tile for ${enemyName}` };
        const ownTile = candidates.find((tile) => tile !== enemyTile && passable(tile, ownRules)
            && Math.max(Math.abs(tile.rx - enemyTile.rx), Math.abs(tile.ry - enemyTile.ry)) === apart);
        if (!ownTile) return { error: `no passable tile ${apart} away from ${enemyName} for ${ownName}` };

        const enemyUnit = game.createUnitForPlayer(enemyRules, hostile);
        try {
            game.spawnObject(enemyUnit, enemyTile);
        } catch (error) {
            enemyUnit.owner.removeOwnedObject(enemyUnit);
            enemyUnit.dispose();
            throw error;
        }
        const ownUnit = game.createUnitForPlayer(ownRules, localPlayer);
        try {
            game.spawnObject(ownUnit, ownTile);
        } catch (error) {
            ownUnit.owner.removeOwnedObject(ownUnit);
            ownUnit.dispose();
            throw error;
        }
        return {
            ownId: ownUnit.id, enemyId: enemyUnit.id, house: hostile.name,
            enemyHp: enemyUnit.healthTrait.getHitPoints(),
            enemyWeight: enemyUnit.rules.weight,
            enemyTile: { rx: enemyTile.rx, ry: enemyTile.ry },
            ownTile: { rx: ownTile.rx, ry: ownTile.ry },
        };
    }, [own, enemy, objectType, minRing, maxRing, gap]);

/** Disable house decisions while preserving unit reflexes. */
export const muteBots = (page) => page.evaluate(() => window.__ra2debug.quietAi());
