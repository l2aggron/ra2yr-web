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
        spawn(name, player, rx, ry) {
            const rules = game.rules.vehicleRules.get(name) ?? game.rules.infantryRules.get(name);
            if (!rules) throw new Error('no rules for ' + name);
            const tile = api.tile(rx, ry);
            if (!tile) throw new Error(`no tile at ${rx},${ry}`);
            const unit = game.createUnitForPlayer(rules, player);
            game.spawnObject(unit, tile);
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
    };
    window.__aq = api;

    const base = me.getOwnedObjects()[0];
    const free = (rx, ry) => {
        const tile = api.tile(rx, ry);
        return !!tile && !game.map.tileOccupation.getObjectsOnTile(tile).length
            && game.map.terrain.getPassableSpeed(tile, base.rules.speedType, false, false) > 0;
    };
    for (let dy = -20; dy <= 20; dy++) {
        for (let dx = -20; dx <= 20; dx++) {
            const rx = base.tile.rx + dx;
            const ry = base.tile.ry + dy;
            let ok = true;
            for (let k = -1; k <= length; k++) if (!free(rx + k, ry)) { ok = false; break; }
            if (ok) return { rx, ry, enemy: enemy.name };
        }
    }
    throw new Error('no free corridor near the start position');
}, corridor);
