// One row of the sim state the Magnetron scenarios build their tables from:
// the victim's health, elevation, fate and cell membership, the hold link,
// where the Magnetron's turret is pointing, and the Magnetron's veterancy.
//
// The cast is `window.__e2eCast` (lib/game.mjs `spawnCast`) with a `lifter` and
// a `victim`; the sim objects never cross the bridge.

export const magnetronState = (page) => page.evaluate(() => {
    const { lifter, victim, game } = window.__e2eCast;
    const occupation = game.map.tileOccupation;
    return {
        t: game.currentTick,
        // A destroyed victim keeps its handle: Game.destroyObject ends in
        // obj.dispose(), but GameObject.dispose() only disposes the traits and
        // empties the tick cache -- isSpawned, isDestroyed, tile and position
        // stay readable, so the probe survives the kill; the health trait reads
        // 0 then, and `dead` says which of the two it is.
        hp: victim.isDestroyed ? 0 : victim.healthTrait.getHitPoints(),
        dead: !victim.isSpawned || !!victim.isDestroyed,
        // The landing cell's terrain, for the fate the drop decides by it.
        land: victim.tile.landType,
        elev: +victim.position.tileElevation.toFixed(3),
        zone: victim.zone,
        held: !!victim.magnetizedTrait?.isActive(),
        beam: victim.magnetizedTrait?.getLifter()?.id ?? null,
        // The hold must not evict the victim from its cell: Warhead.detonate
        // collects victims from the raw per-cell set, so a lifted tank that is
        // in no cell is unreachable by every warhead in the game.
        inCell: occupation.getObjectsOnTile(victim.tile).includes(victim),
        inGroundLayer: occupation.getGroundObjectsOnTile(victim.tile).includes(victim),
        vic: [victim.tile.rx, victim.tile.ry],
        lift: [lifter.tile.rx, lifter.tile.ry],
        turret: +(lifter.turretTrait?.facing ?? -1).toFixed(1),
        hull: +lifter.direction.toFixed(1),
        target: lifter.attackTrait?.currentTarget?.obj?.id ?? null,
        magnetronVictim: lifter.magnetronVictim?.id ?? null,
        tasks: lifter.unitOrderTrait.getTasks().length,
        // The Magnetron's own record: a drop that kills a hostile is its kill.
        // `xp` is VeteranTrait's private field, read raw for the table.
        xp: lifter.veteranTrait?.xp ?? null,
        vet: lifter.veteranLevel,
    };
});

/** Shortest angular distance between two facings, in degrees. */
export const arc = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Watch the pull from inside the page and Stop the Magnetron on the FIRST
 * sample that has the victim held over a foundation cell of the cast member
 * `overKey` (a building's cells are its whole foundation) at elevation above
 * `minElev` -- the watch and the Stop run in one evaluate, so no bridge
 * round-trip sits between seeing the crossing and ending it. Samples every
 * ~15 ms (about one tick at speed 6); returns the sample that fired (`stopped`,
 * null when `maxMs` ran out or the victim died first), the last `keep`
 * samples, how many were taken, and the cells the victim was seen over -- the
 * geometry a failure line needs.
 */
export const stopWhenOver = (page, overKey, { maxMs = 30_000, keep = 10, minElev = 2 } = {}) =>
    page.evaluate(async ([key, budget, tail, floor]) => {
        const { lifter, victim, game } = window.__e2eCast;
        const under = window.__e2eCast[key];
        if (!under) throw new Error(`stopWhenOver: no cast member '${key}'`);
        const foundation = under.getFoundation?.() ?? { width: 1, height: 1 };
        const cells = new Set();
        for (let dx = 0; dx < (foundation.width ?? 1); dx++) {
            for (let dy = 0; dy < (foundation.height ?? 1); dy++) {
                cells.add(`${under.tile.rx + dx},${under.tile.ry + dy}`);
            }
        }
        const read = () => ({
            t: game.currentTick,
            held: !!victim.magnetizedTrait?.isActive(),
            elev: +victim.position.tileElevation.toFixed(3),
            vic: [victim.tile.rx, victim.tile.ry],
            lift: [lifter.tile.rx, lifter.tile.ry],
            hp: victim.isDestroyed ? 0 : victim.healthTrait.getHitPoints(),
            dead: !victim.isSpawned || !!victim.isDestroyed,
            over: cells.has(`${victim.tile.rx},${victim.tile.ry}`),
        });
        const recent = [];
        const seen = new Set();
        let taken = 0;
        const started = performance.now();
        while (performance.now() - started < budget) {
            const state = read();
            taken++;
            seen.add(state.vic.join(','));
            recent.push(state);
            if (recent.length > tail) recent.shift();
            if (state.dead) break;
            if (state.held && state.over && state.elev > floor) {
                lifter.unitOrderTrait.cancelAllTasks();
                return { stopped: state, recent, taken, seen: [...seen], cells: [...cells] };
            }
            await new Promise((resolve) => setTimeout(resolve, 15));
        }
        return { stopped: null, recent, taken, seen: [...seen], cells: [...cells] };
    }, [overKey, maxMs, keep, minElev]);

/** Add an already-spawned object (a `spawnOnTile` building) to the page-side cast. */
export const addToCast = (page, key, id) => page.evaluate(([name, objectId]) => {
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
 * A building's hit points and the landing arithmetic the sim would apply to it:
 * [CombatDamage] FallingDamageMultiplier and CurrentStrengthDamage read from the
 * rules, never hard-coded.
 */
export const buildingState = (page, key) => page.evaluate((name) => {
    const { game } = window.__e2eCast;
    const building = window.__e2eCast[name];
    const combat = game.rules.combatDamage;
    return {
        t: game.currentTick,
        id: building.id,
        name: building.name,
        strength: building.rules.strength,
        hp: building.isDestroyed ? 0 : building.healthTrait.getHitPoints(),
        dead: !building.isSpawned || !!building.isDestroyed,
        at: [building.tile.rx, building.tile.ry],
        multiplier: combat.fallingDamageMultiplier,
        currentStrengthDamage: combat.currentStrengthDamage,
        crushWarhead: combat.crushWarhead,
    };
}, key);

/**
 * Record every hit and every heal a building takes, in-page, from now on:
 * wraps `healthTrait.inflictDamage(amount, source, world)` and
 * `healBy(amount, source, world)` (HealthTrait.ts) on the cast member `key`
 * and pushes `{ amount, tick, source }` onto
 * `window.__buildingDamage[key].hits` / `.heals` before calling through, so
 * several spied buildings keep separate records. Why an event and not an hp
 * diff: the AI house repairs its damaged building (AutoRepairTrait, 8 hp a
 * step), so an hp read a bridge poll after the touchdown is the landing minus
 * however many repair steps have run -- measured 2026-09-05 as 750 -> 368 for
 * a 400-hp drop. The hit itself is one number that no repair can blur.
 */
export const spyBuildingDamage = (page, key) => page.evaluate((name) => {
    const building = window.__e2eCast[name];
    if (!building) throw new Error(`spyBuildingDamage: no cast member '${name}'`);
    const game = window.__e2eCast.game;
    const health = building.healthTrait;
    const hits = [];
    const heals = [];
    window.__buildingDamage = { ...(window.__buildingDamage ?? {}), [name]: { hits, heals } };
    // A landing hit arrives with the Magnetron's attack-source record
    // ({ player, weapon, obj }), a repair heal with the building itself.
    const label = (source) => source?.name ?? source?.rules?.name ?? source?.obj?.name
        ?? (source ? String(source) : 'none');
    const inflict = health.inflictDamage;
    const heal = health.healBy;
    health.inflictDamage = function (amount, source, world) {
        hits.push({ amount, tick: game.currentTick, source: label(source) });
        return inflict.call(this, amount, source, world);
    };
    health.healBy = function (amount, source, world) {
        heals.push({ amount, tick: game.currentTick, source: label(source) });
        return heal.call(this, amount, source, world);
    };
    return { key: name, id: building.id, tick: game.currentTick };
}, key);

/** The hits and heals `spyBuildingDamage` has recorded for cast member `key` so far. */
export const buildingHits = (page, key) => page.evaluate((name) => {
    const record = window.__buildingDamage?.[name];
    if (!record) throw new Error(`buildingHits: cast member '${name}' was never spied (spyBuildingDamage first)`);
    return { hits: [...record.hits], heals: [...record.heals] };
}, key);

/**
 * Every magnetic-wave mesh the world scene currently holds, with the color the
 * shader is actually tinted with, plus [AudioVisual] MagnaBeamColor read from
 * the rules for the comparison (never hard-coded).
 *
 * The meshes are `fx_magwave` (MagneticWaveFx.create3DObject), and there can be
 * more than one: MagnetBeamPlugin keeps a persistent band while
 * MagnetizedTrait.getLifter() answers, and Projectile.ts draws a second,
 * per-shot wave for 40 frames off the IsMagBeam weapon flag (SPEC-MAG-60) -- so
 * "the beam is drawn" is `waves.length >= 1`, never `=== 1`.
 *
 * `uColor` is a THREE.Color; the plugin builds it as MagnaBeamColor / 255, so
 * the comparison is against `magnaBeamColor.map((c) => c / 255)`.
 */
export const beamState = (page) => page.evaluate(() => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const waves = [];
    const walk = (object) => {
        if (object.name === 'fx_magwave') {
            const color = object.material?.uniforms?.uColor?.value ?? null;
            waves.push({
                uuid: object.uuid,
                visible: object.visible,
                color: color ? { r: color.r, g: color.g, b: color.b } : null,
            });
        }
        object.children?.forEach(walk);
    };
    const root = debug.worldScene?.scene ?? null;
    if (root) walk(root);
    return {
        t: game.currentTick,
        waves,
        magnaBeamColor: [...game.rules.audioVisual.magnaBeamColor],
    };
});

/** One line for a table cell: `8, 8, 2 by <source>` or `none`. */
export const healsLine = (heals) => heals.length
    ? `${heals.map((h) => h.amount).join(', ')} by ${[...new Set(heals.map((h) => h.source))].join('/')}`
    : 'none';
