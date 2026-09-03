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

/** Spawn a unit the local player owns on an exact tile. Returns its id. */
export const spawnOwnedOnTile = (page, name, objectType, tile) =>
    page.evaluate(([unitName, type, rx, ry]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const rules = game.rules.getObject(unitName, type);
        const unit = game.createUnitForPlayer(rules, debug.localPlayer);
        const target = game.map.tiles.getByMapCoords(rx, ry);
        if (!target) return { error: `no tile at ${rx},${ry}` };
        try {
            game.spawnObject(unit, target);
        } catch (error) {
            return { error: `could not spawn ${unitName}: ${error}` };
        }
        return { id: unit.id, name: unit.name, tile: { rx, ry } };
    }, [name, objectType, tile.rx, tile.ry]);

/** Throw with the page-side reason when a setup step reported one. */
export const orFail = (result, what) => {
    if (result?.error) throw new Error(`${what}: ${result.error}`);
    return result;
};

export { AnimationState } from '../../src/engine/Animation.ts';
export { PowerLevel } from '../../src/game/player/trait/PowerTrait.ts';
