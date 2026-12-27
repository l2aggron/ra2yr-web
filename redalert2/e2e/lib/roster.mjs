// Staging and judging for skirmish-roster-live: one live check of every type in
// the Infantry, Vehicles, Aircraft and Buildings tables of kflow/wiki/skirmish-roster.md.
//
// Node side: the page parser (`rosterTypes`), the stage planner, the budgets and
// the JSON writer. Page side (`installRoster`, evaluated once): the rules reader
// (`classify`), the block search, the support base, the subject and dummy spawns,
// and the per-tick recorders (distance moved, InflictDamage hits, dummy health).
// A page function cannot see this module's closures, so everything it needs is
// inside `installRoster` or passed in.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.mjs';

export const ROSTER_PAGE = process.env.E2E_ROSTER_PAGE
    ?? path.join(config.repoRoot, 'kflow', 'wiki', 'skirmish-roster.md');

/** Page heading -> kind the scenario stages. Same four tables `scripts/skirmish-roster.py` checks. */
const HEADINGS = { infantry: 'infantry', vehicles: 'vehicle', aircraft: 'aircraft', buildings: 'building' };

/**
 * The type rows of the page, parsed the way `parse_page` in scripts/skirmish-roster.py does:
 * table lines under a `## <Kind>` heading, the header and the separator skipped.
 * `kinds`, `sides` and `ids` are optional filters (arrays of lowercase kind names,
 * `Allied|Soviet|Yuri`, rules ids).
 */
export function rosterTypes({ kinds = null, sides = null, ids = null, page = ROSTER_PAGE } = {}) {
    const rows = [];
    let kind = null;
    for (const line of fs.readFileSync(page, 'utf8').split('\n')) {
        if (line.startsWith('## ')) { kind = HEADINGS[line.slice(3).trim().toLowerCase()] ?? null; continue; }
        if (line.startsWith('# ')) { kind = null; continue; }
        if (!kind) continue;
        const match = /^\|(.+)\|\s*$/.exec(line.trimEnd());
        if (!match) continue;
        const cells = match[1].split('|').map((cell) => cell.trim());
        const id = cells[0].replace(/[` ]/g, '');
        if (id.toLowerCase() === 'id' || /^[-: ]*$/.test(cells[0])) continue;
        const sideCell = cells[2] ?? '';
        rows.push({ id, kind, sides: ['Allied', 'Soviet', 'Yuri'].filter((side) => sideCell.includes(side)), standing: cells[3] ?? '' });
    }
    return rows.filter((row) => (!kinds || kinds.includes(row.kind))
        && (!sides || row.sides.some((side) => sides.includes(side)))
        && (!ids || ids.includes(row.id)));
}

const CELLS_MOVE = 6;
const MAX_D = 6;

/** Stage budgets in ticks (60 per second at speed 6). */
export const BUDGET = {
    appear: 240,
    move: { fast: 300, slow: 600 },
    fire: { normal: 600, slow: 900 },
};
const SLOW_FIRE = new Set(['V3', 'DRED', 'BSUB', 'CARRIER', 'IVAN']);

/** The stage class of one classified type: which ground it needs and how long it gets. */
export function stageClass(info) {
    if (info.kind === 'infantry') return 'infantry';
    if (info.kind === 'aircraft') return 'aircraft';
    if (info.kind === 'building') return info.waterBound ? 'building-water' : 'building';
    if (info.naval) return 'naval';
    // LocomotorType: Hover 3, Jumpjet 5 (Statue 0, Aircraft 1, Chrono 2, Infantry 4, Missile 6, Ship 7, Vehicle 8)
    if ([1, 3, 5].includes(info.locomotor)) return 'vehicle-air';
    return 'vehicle';
}

/** Which of the ONLY filter names a stage class answers to. */
export const onlyName = (cls) => (cls.startsWith('building') ? 'building' : cls.startsWith('vehicle') ? 'vehicle' : cls);

export const budgets = (info) => {
    const cls = stageClass(info);
    const slowMove = cls === 'naval' || cls === 'vehicle-air' || cls === 'aircraft';
    const slowFire = cls === 'aircraft' || cls === 'naval' || SLOW_FIRE.has(info.id);
    return {
        move: slowMove ? BUDGET.move.slow : BUDGET.move.fast,
        fire: slowFire ? BUDGET.fire.slow : BUDGET.fire.normal,
    };
};

/**
 * Chunks of one class into stages of at most `max` subjects and `maxWidth` tiles.
 * The lane width is the foundation plus one empty column; a unit takes 2.
 */
export function chunk(infos, { max = 10, maxWidth = 34 } = {}) {
    const stages = [];
    let current = [];
    let width = 0;
    for (const info of infos) {
        const lane = (info.kind === 'building' ? info.w : 1) + 1;
        if (current.length && (current.length >= max || width + lane > maxWidth)) {
            stages.push(current);
            current = [];
            width = 0;
        }
        current.push(info);
        width += lane;
    }
    if (current.length) stages.push(current);
    return stages;
}

/** Lane columns and block size of one stage, from the foundations. */
export function layout(infos) {
    let x = 0;
    const lanes = infos.map((info) => {
        const lane = { dx: x, w: info.kind === 'building' ? info.w : 1, h: info.kind === 'building' ? info.h : 1 };
        x += lane.w + 1;
        return lane;
    });
    const tallest = Math.max(...lanes.map((lane) => lane.h));
    const mobile = infos.some((info) => info.kind !== 'building');
    return { lanes, w: x, h: tallest + (mobile ? CELLS_MOVE : 0) + MAX_D + 3 };
}

/** Dummy distance in cells: one inside the weapon's range, past its minimum range, at most MAX_D. */
export const dummyDistance = (range, minRange) =>
    Math.max(1, Math.min(MAX_D, Math.floor(Number.isFinite(range) ? range : MAX_D) - 1), Math.floor(minRange ?? 0) + 1);

/** Dummy classes a stage can put in front of a weapon, in the order they are tried. */
export const dummyClasses = (cls) => (cls === 'naval' || cls === 'building-water'
    ? ['naval', 'air']
    : ['ground', 'infantry', 'building', 'air']);

/** Write `E2E_OUT_DIR/skirmish-roster-live.json`; returns its path. */
export function writeVerdicts(doc, outDir = config.outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const file = path.join(outDir, 'skirmish-roster-live.json');
    fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
    return file;
}

/**
 * In-page, evaluated once with `k` = { water, damage, zoneAir }: the enum values
 * of LandType.Water, EventType.InflictDamage and ZoneType.Air. Installs
 * `window.__roster`.
 */
export const installRoster = (k) => {
    if (window.__roster) return true;
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const OT = { aircraft: 1, building: 2, infantry: 3, vehicle: 7 };
    const st = {
        subjects: [], dummies: [], hits: [], base: [], keep: new Set(), baseLost: [], trackMove: false, phaseStart: 0,
        block: null, destroyed: [],
    };
    const tileAt = (rx, ry) => game.map.tiles.getByMapCoords(rx, ry);
    const enemyHouse = () => game.playerList.getCombatants().find((player) =>
        player !== me && !player.isObserver && !game.alliances.areAllied(player, me));
    const cheb = (a, b) => Math.max(Math.abs(a.rx - b.rx), Math.abs(a.ry - b.ry));
    // The search centre is where the start units stood at install: the units themselves may be gone by the last stage.
    const first = me.getOwnedObjects().find((object) => object.isUnit?.() && object.isSpawned);
    if (!first) throw new Error('no owned unit to anchor the roster scene on');
    const home = { tile: { rx: first.tile.rx, ry: first.tile.ry } };
    const anchor = () => home;

    // Recorders. One wrap of game.update runs after every tick.
    const original = game.update.bind(game);
    game.update = (...args) => {
        const before = game.currentTick;
        const result = original(...args);
        if (game.currentTick === before) return result;
        const tick = game.currentTick;
        for (const dummy of st.dummies) {
            if (dummy.dead) continue;
            const obj = dummy.obj;
            if (obj.isDestroyed || !obj.isSpawned) {
                // A dummy that is gone after an attack is an effect too (an erase weapon destroys without damage).
                if (dummy.effect === null) dummy.effect = { tick: tick - st.phaseStart, mark: obj.isDestroyed ? 'destroyed' : 'unspawned' };
                dummy.dead = true;
                continue;
            }
            // Health is held at full so an early kill does not end the firing window being counted.
            obj.healthTrait?.setHitPoints(obj.healthTrait.maxHitPoints);
            if (dummy.effect === null) {
                const mark = obj.owner !== dummy.owner ? 'owner'
                    : obj.warpedOutTrait?.isInvulnerable?.() ? 'warped'
                        : obj.berserkTrait?.isActive?.() ? 'berserk'
                        : obj.tntChargeTrait?.hasCharge?.() ? 'bomb'
                            : (dummy.cls !== 'air' && (obj.tileElevation ?? 0) > 0) ? 'lifted'
                                : null;
                if (mark) dummy.effect = { tick: tick - st.phaseStart, mark };
            }
        }
        if (st.trackMove) {
            for (const subject of st.subjects) {
                if (subject.obj.isDestroyed || !subject.obj.tile) continue;
                const d = cheb(subject.obj.tile, subject.start);
                if (d > subject.maxDist) subject.maxDist = d;
                if (d >= 2 && subject.moveTick === null) subject.moveTick = tick - st.phaseStart;
            }
        }
        return result;
    };
    game.events.subscribe(k.damage, (event) => {
        const obj = event.attacker?.obj;
        if (!obj) return;
        // A spawner's hornet or missile is credited to itself; map it back to its carrier.
        const carrier = st.subjects.find((subject) => subject.obj === obj
            || subject.obj.airSpawnTrait?.spawns?.includes(obj));
        const target = st.dummies.find((dummy) => dummy.obj === event.target);
        st.hits.push({
            tick: game.currentTick - st.phaseStart, target: event.target.id,
            dummy: target ? target.index : -1, credit: carrier ? carrier.index : -1, from: obj.id, fromName: obj.name, amount: event.damageHitPoints,
        });
    });

    // The support base must outlive the run: without its power and factories the later verdicts are wrong.
    game.events.subscribe(k.destroy, ({ target, attackerInfo }) => {
        if (!st.keep.has(target.id) || !target.isBuilding?.()) return;
        const by = attackerInfo?.obj;
        st.baseLost.push(`${target.name} at tick ${game.currentTick} by ${by ? `${by.name} of ${by.owner?.name}` : 'nobody'}`);
    });

    const EFFECT_KEYS = ['isLocomotor', 'mindControl', 'temporal', 'parasite', 'psychedelic', 'electricAssault', 'bombDisarm', 'airstrike'];
    // Off the field without a death: no rubble, debris or crater is left to block the next stage.
    const remove = (object) => {
        if (object.isSpawned) game.unspawnObject(object);
        object.dispose();
    };
    const spawnUnit = (unit, tile, radius = 0) => {
        try {
            game.spawnObject(unit, radius ? game.e2ePlacement(unit, tile, radius) : tile);
        } catch (error) {
            unit.owner.removeOwnedObject(unit);
            unit.dispose();
            throw error;
        }
    };
    const footprint = (id) => {
        const f = game.art.getObject(id, 2).foundation;
        return { w: f.width, h: f.height };
    };

    const api = {
        /** [[id, kind]] -> rules facts. */
        classify(list) {
            return list.map(([id, kind]) => {
                const rules = game.rules.getObject(id, OT[kind]);
                const info = {
                    id, kind, speed: Number(rules.speed ?? 0), primary: rules.primary ?? null, naval: !!rules.naval,
                    locomotor: rules.locomotor ?? null, waterBound: !!rules.waterBound,
                    garrison: !!rules.canBeOccupied, weaponCount: Number(rules.weaponCount ?? 0), spawns: rules.spawns ?? null,
                    takesOver: !!(rules.primary && !/^none$/i.test(rules.primary) && game.rules.getWarhead(game.rules.getWeapon(rules.primary).warhead).mindControl),
                };
                if (kind === 'building') Object.assign(info, footprint(id));
                return info;
            });
        },

        /** The nearest empty w x h block of one ground class, `gap` tiles clear of the support base. */
        findBlock({ mode, w, h, gap, buildRows = 0 }) {
            const worker = game.getConstructionWorker(me);
            const plantRules = game.rules.getBuilding('GAPOWR');
            const a = anchor();
            if (!a) throw new Error('no owned unit to search around');
            const track = game.rules.getObject('HTNK', 7).speedType;
            const foot = game.rules.getObject('E1', 3).speedType;
            const R = 90;
            const ok = (rx, ry) => {
                const tile = tileAt(rx, ry);
                if (!tile || game.map.getObjectsOnTile(tile).length !== 0) return false;
                if (mode === 'water') return tile.landType === k.water;
                return game.map.terrain.getPassableSpeed(tile, track, false, false) > 0
                    && game.map.terrain.getPassableSpeed(tile, foot, false, false) > 0;
            };
            // A building stage needs ground the construction rules accept under its foundations (the
            // first `buildRows` rows); the rows below only have to be free and passable for the dummies.
            const buildable = (rx, ry) => !!tileAt(rx, ry) && worker.isTileBuildable(tileAt(rx, ry), plantRules, undefined, false);
            const near = (rx, ry) => st.base.some((rect) => Math.max(
                rect.rx - (rx + 1), rx - (rect.rx + rect.w), rect.ry - (ry + 1), ry - (rect.ry + rect.h)) < gap);
            const size = 2 * R + w + 1;
            const grid = new Uint8Array(size * (2 * R + h + 1));
            const gridB = new Uint8Array(grid.length);
            const at = (ix, iy) => iy * size + ix;
            for (let ix = 0; ix < size; ix++) {
                for (let iy = 0; iy < 2 * R + h + 1; iy++) {
                    const rx = a.tile.rx - R + ix;
                    const ry = a.tile.ry - R + iy;
                    grid[at(ix, iy)] = ok(rx, ry) && !near(rx, ry) ? 1 : 0;
                    gridB[at(ix, iy)] = grid[at(ix, iy)] && (!buildRows || buildable(rx, ry)) ? 1 : 0;
                }
            }
            // Column run lengths, then a block is w columns of runs >= h.
            const runOf = (cells) => {
                const out = new Int32Array(cells.length);
                for (let iy = (2 * R + h) - 1; iy >= 0; iy--) {
                    for (let ix = 0; ix < size; ix++) out[at(ix, iy)] = cells[at(ix, iy)] ? 1 + (iy + 1 < 2 * R + h + 1 ? out[at(ix, iy + 1)] : 0) : 0;
                }
                return out;
            };
            const run = runOf(grid);
            const runB = runOf(gridB);
            let best = null;
            for (let dx = -R; dx <= R; dx++) {
                for (let dy = -R; dy <= R; dy++) {
                    const score = Math.max(Math.abs(dx), Math.abs(dy));
                    if (score < 3 || (best && score >= best.score)) continue;
                    const ix = a.tile.rx + dx - (a.tile.rx - R);
                    const iy = a.tile.ry + dy - (a.tile.ry - R);
                    let clear = ix + w <= size;
                    for (let i = 0; i < w && clear; i++) {
                        clear = buildRows
                            ? runB[at(ix + i, iy)] >= buildRows && run[at(ix + i, iy + buildRows)] >= h - buildRows
                            : run[at(ix + i, iy)] >= h;
                    }
                    if (clear) best = { rx: a.tile.rx + dx, ry: a.tile.ry + dy, score };
                }
            }
            return best;
        },

        /** The support base: placed once, kept for the whole run. */
        baseLost: () => st.baseLost,

        /** The bots issue no new action; their order api stays, liftDummies uses it. */
        muteBots() {
            const bots = [...game.botManager.bots.values()];
            for (const bot of bots) {
                bot.onGameTick = () => {};
                bot.onGameEvent = () => {};
            }
            return bots.length;
        },

        placeBase(names) {
            const worker = game.getConstructionWorker(me);
            const a = anchor();
            const placed = [];
            let centre = { rx: a.tile.rx, ry: a.tile.ry };
            for (const name of names) {
                const { w, h } = footprint(name);
                let site = null;
                for (let ring = 3; ring <= 40 && !site; ring++) {
                    for (let dx = -ring; dx <= ring && !site; dx++) {
                        for (let dy = -ring; dy <= ring && !site; dy++) {
                            if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
                            const tile = tileAt(centre.rx + dx, centre.ry + dy);
                            if (!tile) continue;
                            let can = false;
                            try { can = worker.canPlaceAt(name, tile, { normalizedTile: true, ignoreAdjacent: true }); } catch (error) { can = false; /* canPlaceAt walks the foundation and throws at the map edge: not a site */ }
                            if (can) site = tile;
                        }
                    }
                }
                if (!site) { placed.push({ name, error: 'no site' }); continue; }
                const [building] = worker.placeAt(name, site, true);
                st.base.push({ rx: site.rx, ry: site.ry, w, h });
                placed.push({ name, id: building.id, rx: site.rx, ry: site.ry });
                centre = { rx: site.rx, ry: site.ry };
            }
            // Everything the local player owns now stays through every cleanup.
            for (const object of me.getOwnedObjects(true)) st.keep.add(object.id);
            return placed;
        },

        /** Spawn one stage's subjects; they become cast keys s0.. so revealCast/frameCast see them. */
        spawnSubjects({ x0, y0, subjects }) {
            const worker = game.getConstructionWorker(me);
            const cast = { game };
            st.subjects = [];
            st.hits = [];
            st.dummies = [];
            const report = subjects.map((s, index) => {
                const row = { index, id: s.id };
                try {
                    const tile = tileAt(x0 + s.dx, y0);
                    if (!tile) throw new Error(`no tile at ${x0 + s.dx},${y0}`);
                    let obj;
                    if (s.kind === 'building') {
                        if (!worker.canPlaceAt(s.id, tile, { normalizedTile: true, ignoreAdjacent: true })) {
                            const why = [];
                            for (let i = 0; i < (s.w ?? 1); i++) {
                                for (let j = 0; j < (s.h ?? 1); j++) {
                                    const t = tileAt(tile.rx + i, tile.ry + j);
                                    why.push(t ? `${t.landType}/r${t.rampType}/o${game.map.getGroundObjectsOnTile(t).length}/${debug.game.mapShroudTrait.getPlayerShroud(me).isShrouded(t) ? 'shroud' : 'seen'}` : 'off-map');
                                }
                            }
                            throw new Error(`canPlaceAt refuses ${s.id} at ${tile.rx},${tile.ry} (landType/ramp/objects per foundation tile: ${why.join(' ')})`);
                        }
                        [obj] = worker.placeAt(s.id, tile, true);
                    } else {
                        const rules = game.rules.getObject(s.id, OT[s.kind]);
                        obj = game.createUnitForPlayer(rules, me);
                        spawnUnit(obj, tile);
                    }
                    const subject = {
                        index, id: s.id, kind: s.kind, obj, start: { rx: obj.tile.rx, ry: obj.tile.ry },
                        maxDist: 0, moveTick: null, fh: s.h ?? 1,
                    };
                    st.subjects.push(subject);
                    cast[`s${index}`] = obj;
                    row.objectId = obj.id;
                    row.tile = { rx: obj.tile.rx, ry: obj.tile.ry };
                    row.range = obj.primaryWeapon?.range ?? null;
                    row.minRange = obj.primaryWeapon?.minRange ?? null;
                    const warhead = obj.primaryWeapon?.warhead?.rules;
                    row.primary = obj.primaryWeapon ? {
                        weapon: obj.primaryWeapon.rules?.name ?? null, damage: obj.primaryWeapon.rules?.damage ?? null,
                        warhead: warhead?.name ?? null, flags: EFFECT_KEYS.filter((key) => warhead?.[key]),
                    } : null;
                } catch (error) {
                    row.error = String(error);
                }
                return row;
            });
            window.__e2eCast = cast;
            return report;
        },

        beginPhase({ move }) {
            st.phaseStart = game.currentTick;
            st.hits = [];
            st.trackMove = !!move;
            for (const subject of st.subjects) {
                subject.start = { rx: subject.obj.tile.rx, ry: subject.obj.tile.ry };
                subject.maxDist = 0;
                subject.moveTick = null;
            }
            return game.currentTick;
        },

        /** Chebyshev distance moved, the tick it passed 2 cells, and where each subject stands now. */
        moveStatus() {
            return Object.fromEntries(st.subjects.map((subject) => [subject.index, {
                index: subject.index, dist: subject.maxDist, moveTick: subject.moveTick,
                alive: !subject.obj.isDestroyed, built: !subject.obj.isBuilding?.() || subject.obj.buildStatus === 1, rx: subject.obj.tile?.rx ?? null, ry: subject.obj.tile?.ry ?? null,
            }]));
        },

        /** Per tile of a rectangle: objects standing on it and whether the construction rules take it (debug aid). */
        probeBlock({ x0, y0, w, h }) {
            const worker = game.getConstructionWorker(me);
            const plantRules = game.rules.getBuilding('GAPOWR');
            const rows = [];
            for (let j = 0; j < h; j++) {
                let line = '';
                for (let i = 0; i < w; i++) {
                    const tile = tileAt(x0 + i, y0 + j);
                    const n = tile ? game.map.getObjectsOnTile(tile).length : -1;
                    const b = tile ? worker.isTileBuildable(tile, plantRules, undefined, false) : false;
                    line += n > 0 ? String(Math.min(n, 9)) : b ? '.' : 'x';
                }
                rows.push(line);
            }
            return rows;
        },

        tick: () => game.currentTick,

        /** Spawn dummies of class `cls` for [{ index, rx, ry }]; reports each dummy's id and what the engine's weapon test says. */
        spawnDummies({ cls, targets }) {
            const enemy = enemyHouse();
            if (!enemy) throw new Error('no enemy combatant');
            const names = { ground: ['HTNK', 7], infantry: ['E2', 3], naval: ['DEST', 7], air: ['ZEP', 7] };
            const worker = game.getConstructionWorker(enemy);
            return targets.map(({ index, rx, ry }) => {
                const row = { index, cls };
                try {
                    const tile = tileAt(rx, ry);
                    if (!tile) throw new Error(`no tile at ${rx},${ry}`);
                    let obj;
                    if (cls === 'building') {
                        if (!worker.canPlaceAt('GAPOWR', tile, { normalizedTile: true, ignoreAdjacent: true, ignoreShroud: true })) throw new Error('canPlaceAt refuses GAPOWR');
                        [obj] = worker.placeAt('GAPOWR', tile, true);
                    } else {
                        const [name, type] = names[cls];
                        obj = game.createUnitForPlayer(game.rules.getObject(name, type), enemy);
                        spawnUnit(obj, tile, 4);
                    }
                    if (cls !== 'air') {
                        obj.unitOrderTrait?.cancelAllTasks();
                        obj.moveTrait?.setDisabled(true);
                    }
                    obj.attackTrait?.setDisabled(true);
                    st.dummies.push({ index, obj, cls, owner: obj.owner, effect: null, });
                    row.id = obj.id;
                    row.rx = obj.tile.rx;
                    row.ry = obj.tile.ry;
                } catch (error) {
                    row.error = String(error);
                }
                return row;
            });
        },

        /** An air dummy hovers: the bot's own order api moves it, then it is held in place. */
        liftDummies({ cells, order }) {
            const enemy = enemyHouse();
            const api2 = game.botManager?.bots?.get(enemy)?.actionsApi;
            if (!api2) return { error: 'the hostile house has no running bot to order the air dummy' };
            for (const { id, rx, ry } of cells) api2.orderUnits([id], order, rx, ry);
            return { ok: true };
        },

        /** Which air dummies are airborne yet; no side effect, so a poll does not cancel the lift order. */
        airStatus() {
            return st.dummies.filter((dummy) => dummy.cls === 'air')
                .map((dummy) => ({ index: dummy.index, air: dummy.obj.zone === k.zoneAir, id: dummy.obj.id }));
        },

        holdAirDummies() {
            return st.dummies.filter((dummy) => dummy.cls === 'air').map((dummy) => {
                dummy.obj.unitOrderTrait?.cancelAllTasks();
                dummy.obj.moveTrait?.setDisabled(true);
                return { index: dummy.index, air: dummy.obj.zone === k.zoneAir, id: dummy.obj.id };
            });
        },

        /** Would the engine's own weapon test let subject `index` shoot dummy `dummyId`? */
        testDummy({ index, dummyId }) {
            const subject = st.subjects.find((s) => s.index === index);
            const dummy = game.getObjectById(dummyId);
            try {
                const weapon = subject.obj.attackTrait?.selectWeaponVersus(subject.obj, dummy, game, false);
                if (!weapon) return { index, dummyId, weapon: null };
                const rules = weapon.warhead?.rules ?? {};
                return {
                    index, dummyId, weapon: weapon.rules?.name ?? weapon.name ?? '?', damage: weapon.rules?.damage ?? null,
                    range: weapon.range ?? null, minRange: weapon.minRange ?? null,
                    warhead: rules.name ?? null,
                    effect: EFFECT_KEYS.filter((key) => rules[key]),
                    heal: (weapon.rules?.damage ?? 1) < 0,
                    ivan: !!subject.obj.rules?.ivan,
                };
            } catch (error) {
                return { index, dummyId, weapon: null, error: String(error) };
            }
        },

        /** Take a rejected dummy off the field. */
        dropDummy({ dummyId }) {
            const at = st.dummies.findIndex((dummy) => dummy.obj.id === dummyId);
            if (at < 0) return false;
            const [dummy] = st.dummies.splice(at, 1);
            remove(dummy.obj);
            return true;
        },

        /** Per subject: hits credited to it, split into own-dummy and any, and each dummy's effect mark. */
        fireStatus() {
            return Object.fromEntries(st.subjects.map((subject) => {
                const dummy = st.dummies.find((d) => d.index === subject.index);
                const credited = st.hits.filter((hit) => hit.credit === subject.index);
                const own = credited.filter((hit) => hit.dummy === subject.index);
                return [subject.index, {
                    index: subject.index, dummy: dummy?.obj.id ?? null,
                    own: own.length, any: credited.length, firstTick: own[0]?.tick ?? null,
                    from: own[0]?.from ?? credited[0]?.from ?? null, fromName: own[0]?.fromName ?? credited[0]?.fromName ?? null,
                    effect: dummy?.effect ?? null, alive: !subject.obj.isDestroyed,
                    tasks: subject.obj.unitOrderTrait?.getTasks?.().map((task) => task.constructor.name) ?? [],
                }];
            }));
        },

        /** Take every stage object off the field: subjects, dummies, free units, and anything on the block. */
        cleanup({ x0, y0, w, h }) {
            st.trackMove = false;
            const doomed = new Set();
            for (const subject of st.subjects) doomed.add(subject.obj);
            for (const dummy of st.dummies) doomed.add(dummy.obj);
            for (const object of me.getOwnedObjects(true)) {
                if (!st.keep.has(object.id) && object.isSpawned) doomed.add(object);
            }
            for (let i = 0; i < w; i++) {
                for (let j = 0; j < h; j++) {
                    const tile = tileAt(x0 + i, y0 + j);
                    if (!tile) continue;
                    for (const object of game.map.getObjectsOnTile(tile)) {
                        if (!st.keep.has(object.id) && (object.isTechno?.() || object.isOverlay?.())) doomed.add(object);
                    }
                }
            }
            st.subjects = [];
            st.dummies = [];
            let count = 0;
            for (const object of doomed) {
                if (object.isDestroyed) continue;
                try {
                    remove(object);
                    count++;
                } catch (error) {
                    console.log('[roster] cleanup could not destroy', object.name, String(error));
                }
            }
            window.__e2eCast = { game };
            const left = [];
            for (let i = 0; i < w; i++) {
                for (let j = 0; j < h; j++) {
                    const tile = tileAt(x0 + i, y0 + j);
                    if (!tile) continue;
                    for (const object of game.map.getObjectsOnTile(tile)) left.push(`${object.name}@${tile.rx},${tile.ry}`);
                }
            }
            return { removed: count, left: [...new Set(left)].slice(0, 12) };
        },
    };
    window.__roster = api;
    return true;
};
