// The in-page api the auto-acquire scenarios drive: spawn a unit for either
// house at exact map coordinates, read its attack state back, and time the
// engagement -- all inside one `page.evaluate`, because a sweep that crossed
// the bridge once per 200 ms poll would measure the bridge, not the sim.
//
// `installProbe` also answers the question every distance sweep starts with:
// where on this map is there a straight run of free, passable ground long
// enough to place a hostile at each distance under test.

/**
 * Install `window.__aq` and return the start of a free corridor `corridor`
 * tiles long near the local player's start, plus the hostile house's name.
 */
export const installProbe = (page, corridor = 20) => page.evaluate((length) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const players = game.playerList.getAll
        ? game.playerList.getAll()
        : (game.playerList.players ?? []);
    const enemy = players.find((player) => player !== me
        && (player.isCombatant?.() ?? true) && !game.alliances.areAllied(me, player));
    if (!enemy) throw new Error('no hostile house in this skirmish');

    const api = {
        game, me, enemy,
        tile: (rx, ry) => game.map.tiles.getByMapCoords(rx, ry),
        spawn(name, player, rx, ry, subCell) {
            const rules = game.rules.vehicleRules.get(name) ?? game.rules.infantryRules.get(name);
            if (!rules) throw new Error('no rules for ' + name);
            const tile = api.tile(rx, ry);
            if (!tile) throw new Error(`no tile at ${rx},${ry}`);
            const unit = game.createUnitForPlayer(rules, player);
            try {
                if (subCell !== undefined && unit.isInfantry()) unit.position.subCell = subCell;
                game.spawnObject(unit, tile);
            } catch (error) {
                unit.owner.removeOwnedObject(unit);
                unit.dispose();
                throw error;
            }
            return unit;
        },
        kill(unit) {
            try {
                game.unspawnObject(unit);
                unit.dispose();
            } catch (error) {
                console.log('[e2e] kill failed', error.message);
            }
        },
        state(unit) {
            const attack = unit.attackTrait;
            return {
                id: unit.id, rx: unit.tile?.rx, ry: unit.tile?.ry, hp: unit.healthTrait?.health,
                range: unit.primaryWeapon?.range, sight: unit.sight, guardMode: unit.guardMode,
                target: attack?.currentTarget?.obj?.id ?? null,
                retal: attack?.retaliateTarget?.id ?? null,
                oppFire: !!attack?.opportunityFireTask,
                tasks: unit.unitOrderTrait?.getTasks?.().map((task) => task.constructor.name) ?? [],
            };
        },
        engaged(unit) {
            const s = api.state(unit);
            return s.target !== null || s.retal !== null || s.oppFire || s.tasks.length > 0;
        },
        dist: (a, b) => Math.max(Math.abs(a.tile.rx - b.tile.rx), Math.abs(a.tile.ry - b.tile.ry)),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        tick: () => game.currentTick,
        /** Wait `ticks` sim ticks (not wall time), polling every 50 ms. */
        async waitTicks(ticks) {
            const until = game.currentTick + ticks;
            while (game.currentTick < until) await api.sleep(50);
        },
        /** A stand-in that neither moves nor shoots: the shot it "fires" is `hit`. */
        freeze(unit) {
            unit.unitOrderTrait.cancelAllTasks();
            unit.moveTrait?.setDisabled(true);
            unit.attackTrait?.setDisabled(true);
        },
        /**
         * One hit on `victim` credited to `attacker`'s primary weapon, through
         * the same `inflictDamage` a landed shot calls -- so the measurement is
         * the retaliation alone, with no projectile flight and no line of fire.
         */
        hit(victim, attacker, damage = 20) {
            victim.healthTrait.inflictDamage(damage, { obj: attacker, weapon: attacker.primaryWeapon }, game);
        },
        /**
         * Order `units` through the hostile bot's OWN ActionsApi -- the object
         * the built-in bot issues every order with (BotManager.init gives each
         * bot one) -- so the order reaches the unit by the bot's route.
         */
        botOrder(units, orderType, rx, ry) {
            const bot = game.botManager?.bots?.get(enemy);
            if (!bot?.actionsApi) throw new Error(`the hostile house ${enemy.name} has no running bot`);
            bot.actionsApi.orderUnits(units.map((unit) => unit.id), orderType, rx, ry);
        },
        /** Count every order that reaches `unit` from now on, whoever issued it. */
        countOrders(unit) {
            const orders = unit.unitOrderTrait;
            const original = orders.addOrder.bind(orders);
            const seen = { count: 0, types: [] };
            orders.addOrder = (order, queued) => {
                seen.count++;
                seen.types.push(order.orderType);
                return original(order, queued);
            };
            return seen;
        },
        /** Name the actors for revealCast / frameCast (game.mjs reads window.__e2eCast). */
        cast(members) {
            window.__e2eCast = { game, ...members };
        },
    };
    window.__aq = api;

    const base = me.getOwnedObjects()[0];
    // Keep the midpoint away from the camera clamp at the map boundary.
    const local = game.map.mapBounds.getLocalSize();
    let best;
    let nearest = Infinity;
    for (let dy = -20; dy <= 20; dy++) {
        for (let dx = -20; dx <= 20; dx++) {
            const rx = base.tile.rx + dx;
            const ry = base.tile.ry + dy;
            const mid = api.tile(rx + Math.floor(length / 2), ry);
            if (!mid) continue;
            const distance = Math.hypot(mid.dx - local.x - local.width / 2, mid.dy - local.y - local.height / 2);
            if (distance >= nearest) continue;
            let k = -1;
            for (; k <= length; k++) {
                const tile = api.tile(rx + k, ry);
                if (!tile || tile.z !== mid.z || tile.rampType !== 0
                    || game.map.tileOccupation.getObjectsOnTile(tile).length
                    || !(game.map.terrain.getPassableSpeed(tile, base.rules.speedType, false, false) > 0)) break;
            }
            if (k > length) {
                best = { rx, ry, height: mid.z, enemy: enemy.name };
                nearest = distance;
            }
        }
    }
    if (best) return best;
    throw new Error('no free corridor near the start position');
}, corridor);

/**
 * Frame the whole corridor once, before anyone stands on it, and lift the
 * shroud along it: every row of a sweep then plays inside one fixed view, and
 * the recording never pans. Returns the reveal and the frame for the
 * scenario to assert (`clear`, `visible`) before it calls `markAction`.
 */
export async function stageCorridor(page, corridor, length, { revealCast, frameCast }) {
    const tiles = [];
    for (let k = 0; k <= length; k += 4) tiles.push({ rx: corridor.rx + k, ry: corridor.ry });
    tiles.push({ rx: corridor.rx + length, ry: corridor.ry });
    await page.evaluate(() => window.__aq.cast({}));
    const reveal = await revealCast(page, [], { extraTiles: tiles });
    // One tile of margin above and below the row, so the hulls are not cut.
    // Near a map edge the pan clamp can push the row off screen at the first
    // zoom; a smaller padding zooms out until the whole row is visible.
    const extraTiles = [...tiles, { rx: corridor.rx, ry: corridor.ry - 2 }, { rx: corridor.rx + length, ry: corridor.ry + 2 }];
    let frame;
    for (const padding of [0.85, 0.7, 0.55, 0.45]) {
        frame = await frameCast(page, [], { extraTiles, padding });
        if (frame.visible) break;
    }
    return { reveal, frame };
}
