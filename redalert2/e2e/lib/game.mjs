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

/** Issue an order through the same api the UI uses (ActionsApi.orderUnits). */
export const orderUnits = (page, unitIds, orderType, targetId) =>
    page.evaluate(([ids, order, target]) =>
        window.__ra2debug.actionsApi.orderUnits(ids, order, target),
    [unitIds, orderType, targetId]);

/**
 * Spawn `name` for the first enemy combatant on a free, passable tile near an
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
                    game.spawnObject(object, tile);
                    return {
                        id: object.id, name: object.name, enemy: enemy.name,
                        tile: { rx: tile.rx, ry: tile.ry },
                    };
                } catch (error) {
                    lastError = String(error);
                    // The tile did not take the object; try the next one. The
                    // reason is reported if every candidate fails.
                    try { object.dispose(); } catch (disposeError) { lastError += ` | dispose: ${disposeError}`; }
                }
            }
        }
        return { error: `could not place ${typeName}: ${lastError}` };
    }, [name, objectType, minRing, maxRing]);

/**
 * Spawn a unit on an exact tile for `house` -- 'local' or 'enemy', the first
 * hostile combatant. Returns its id.
 */
export const spawnOnTile = (page, name, objectType, tile, { house = 'local' } = {}) =>
    page.evaluate(([unitName, type, rx, ry, owner]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const player = owner === 'local'
            ? debug.localPlayer
            : game.playerList.getCombatants().find((candidate) =>
                candidate !== debug.localPlayer && !candidate.isObserver
                && !game.alliances.areAllied(candidate, debug.localPlayer));
        if (!player) return { error: `no ${owner} house in this skirmish` };
        const rules = game.rules.getObject(unitName, type);
        const unit = game.createUnitForPlayer(rules, player);
        const target = game.map.tiles.getByMapCoords(rx, ry);
        if (!target) return { error: `no tile at ${rx},${ry}` };
        try {
            game.spawnObject(unit, target);
        } catch (error) {
            return { error: `could not spawn ${unitName}: ${error}` };
        }
        return { id: unit.id, name: unit.name, house: player.name, tile: { rx, ry } };
    }, [name, objectType, tile.rx, tile.ry, house]);

/**
 * Spawn a named cast for the local player at cell offsets from a unit it
 * already owns, and keep it in the page as `window.__e2eCast` -- the sim
 * objects never cross the bridge, so scenarios address them by key afterwards.
 *
 * `cast` is `{ key: [rulesName, objectType, dx, dy], ... }`; a value that is an
 * array of such tuples becomes an array of units under that key.
 */
export const spawnCast = (page, cast) => page.evaluate((spec) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const anchor = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!anchor) throw new Error('no owned unit to anchor the cast on');
    const make = ([unitName, type, dx, dy]) => {
        const rules = game.rules.getObject(unitName, type);
        const unit = game.createUnitForPlayer(rules, me);
        const tile = game.map.tiles.getByMapCoords(anchor.tile.rx + dx, anchor.tile.ry + dy);
        if (!tile) throw new Error(`no tile at +${dx},${dy} from the anchor`);
        game.spawnObject(unit, tile);
        return unit;
    };
    const members = { game };
    const report = {};
    for (const [key, value] of Object.entries(spec)) {
        if (Array.isArray(value[0])) {
            members[key] = value.map(make);
            report[key] = members[key].map((unit) => [unit.id, unit.name, unit.tile.rx, unit.tile.ry]);
        } else {
            members[key] = make(value);
            report[key] = [members[key].id, members[key].name, members[key].tile.rx, members[key].tile.ry];
        }
    }
    window.__e2eCast = members;
    return report;
}, cast);

/** Force-fire cast member `who`'s primary weapon at cast member `target`. */
export const castAttack = (page, who, target) => page.evaluate(([source, destination]) => {
    const cast = window.__e2eCast;
    const attacker = cast[source];
    const victim = cast[destination];
    attacker.unitOrderTrait.cancelAllTasks();
    attacker.unitOrderTrait.addTask(attacker.attackTrait.createAttackTask(
        cast.game, victim, victim.tile, attacker.primaryWeapon, { force: true }));
    return attacker.primaryWeapon?.rules?.name ?? null;
}, [who, target]);

/** What the Stop order (the S key) does to a cast member's task list. */
export const castStop = (page, who) => page.evaluate((key) => {
    window.__e2eCast[key].unitOrderTrait.cancelAllTasks();
    return true;
}, who);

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
export const spawnAdjacentPair = (page, { own, enemy, objectType, minRing = 2, maxRing = 8 }) =>
    page.evaluate(([ownName, enemyName, type, from, to]) => {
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
            && Math.max(Math.abs(tile.rx - enemyTile.rx), Math.abs(tile.ry - enemyTile.ry)) === 1);
        if (!ownTile) return { error: `no passable tile adjacent to ${enemyName} for ${ownName}` };

        const enemyUnit = game.createUnitForPlayer(enemyRules, hostile);
        game.spawnObject(enemyUnit, enemyTile);
        const ownUnit = game.createUnitForPlayer(ownRules, localPlayer);
        game.spawnObject(ownUnit, ownTile);
        return {
            ownId: ownUnit.id, enemyId: enemyUnit.id, house: hostile.name,
            enemyHp: enemyUnit.healthTrait.getHitPoints(),
            enemyWeight: enemyUnit.rules.weight,
            enemyTile: { rx: enemyTile.rx, ry: enemyTile.ry },
            ownTile: { rx: ownTile.rx, ry: ownTile.ry },
        };
    }, [own, enemy, objectType, minRing, maxRing]);
