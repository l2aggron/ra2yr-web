// Helpers for a match between retail AI houses that the local player watches as an
// observer (scenarios bot-full-game and ai-team-alliance; task bot-full-game,
// yr-port 5.6a).
//
// Three groups:
//   * lobby -- `toBotMatch` seats the observer and N bots (country, difficulty,
//     start position, team), starts the game at the requested speed and reads
//     back what the engine actually built;
//   * framing -- `frameBots` zooms the free camera out over every bot's start
//     area, past the observer's missing shroud; `botsOnScreen` / `recheckFrame`
//     re-check every bot object during the run and zoom out when one left;
//   * the tap -- `installBotTap` copies, per bot, what the bot built, mined,
//     produced, fired and hit into `window.__e2eBots`, every `every` ticks and
//     on the engine's own events. Observation only: it wraps `game.update` and
//     `ReturnOreTask.prototype.onTick` to read, never to write.
//
// The verdicts drawn from the tap live in `botVerdicts.mjs` (pure, unit-tested).
import { openSkirmish, toMenu, setLobbyMap, setLobbySpeed, setLobbySuperWeapons, gameSpeedState } from './browser.mjs';
import { EventType, revealMap, revealCast, frameCast } from './game.mjs';
import { config } from './config.mjs';
import { OrderType } from '../../src/game/order/OrderType.ts';
import { ObjectType } from '../../src/engine/type/ObjectType.ts';
import { IsoCoords } from '../../src/engine/IsoCoords.ts';
import { NO_TEAM_ID, OBS_COUNTRY_ID } from '../../src/game/gameopts/constants.ts';

const openLobby = async (page) => {
    await openSkirmish(page);
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
};

/**
 * From the main menu into a started skirmish where the local player observes and
 * `bots` play.
 *
 * `bots`: `[{ country, difficulty, start, team }]`, one per bot slot in order.
 * `country` is a countryId number or a country name (regex source, case
 * insensitive, matched against the lobby's own list); `difficulty` an
 * `AiDifficulty`; `team` a team id (0..3) or NO_TEAM_ID. Every knob is a
 * localStorage preference read when the lobby is BUILT
 * (`PregameController.initOptions`), so the keys are written and the page is
 * reloaded to the menu before the lobby that is started; a country given by
 * name costs one extra lobby, opened only to read the country list. An observer
 * adds one slot to the map's maximum (`PregameController.ts:544`).
 *
 * `onStart(page)` runs the moment `__ra2debug.game` exists, before any settle
 * wait (a deliberate break goes there, so the bot it silences has not acted).
 */
export async function toBotMatch(page, log, { bots, map, speed, superWeapons = null, onStart = null }) {
    let countries = null;
    if (bots.some((b) => !(typeof b.country === 'number' || /^\d+$/.test(String(b.country))))) {
        await openLobby(page);
        countries = await page.evaluate(() => window.__ra2debug.skirmishLobby.formModel?.availablePlayerCountries ?? []);
        await toMenu(page);
    }
    // The form list prepends Random and Observer; countryId indexes the playable ones.
    const resolve = (want) => {
        if (typeof want === 'number' || /^\d+$/.test(String(want))) return Number(want);
        const index = countries.findIndex((name, i) => i >= 2 && new RegExp(want, 'i').test(name)) - 2;
        if (index < 0) throw new Error(`toBotMatch: no country matching /${want}/ in [${countries.join(', ')}]`);
        return index;
    };
    const saved = [null, ...bots.map((b) => ({
        d: b.difficulty, c: resolve(b.country), s: b.start, t: b.team ?? NO_TEAM_ID,
    }))];
    await page.evaluate(([country, botsJson]) => {
        localStorage.setItem('_r_lastCountry', String(country));
        localStorage.setItem('_r_lastBots', botsJson);
        localStorage.setItem('_r_lastMode', '1');
    }, [OBS_COUNTRY_ID, JSON.stringify(saved)]);
    await setLobbyMap(page, map);
    await toMenu(page);
    await openLobby(page);
    const lobby = await page.evaluate((n) => {
        const l = window.__ra2debug.skirmishLobby;
        const ai = l.gameOpts.aiPlayers.slice(1, n + 1);
        return {
            map: l.gameOpts.mapName, mode: l.gameOpts.gameMode, maxSlots: l.gameOpts.maxSlots,
            observer: l.gameOpts.humanPlayers?.[0]?.countryId ?? null,
            countries: ai.map((a) => a?.countryId ?? null),
            difficulties: ai.map((a) => a?.difficulty ?? null),
            starts: ai.map((a) => a?.startPos ?? null),
            teams: ai.map((a) => a?.teamId ?? null),
            shown: (l.formModel?.playerSlots ?? []).slice(1, n + 1).map((s) => s?.team ?? null),
            teamsAllowed: l.formModel?.teamsAllowed,
            countryNames: (l.formModel?.availablePlayerCountries ?? []).slice(2),
        };
    }, bots.length);
    log(`  lobby ${JSON.stringify(lobby)}`);
    await setLobbySpeed(page, speed);
    if (superWeapons !== null) await setLobbySuperWeapons(page, superWeapons);
    lobby.superWeapons = await page.evaluate(() => window.__ra2debug.skirmishLobby.gameOpts.superWeapons);
    log(`  lobby superWeapons ${lobby.superWeapons}`);
    await page.evaluate(() => window.__ra2debug.skirmishLobby.startGame());
    await page.waitForFunction(() => !!window.__ra2debug?.game && !!window.__ra2debug?.helpers, null, { timeout: config.bootTimeoutMs });
    if (onStart) await onStart(page);
    await page.waitForTimeout(3000);
    const seat = await page.evaluate((n) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const me = debug.localPlayer;
        const players = Array.from({ length: n }, (_, i) => game.getPlayerByName(game.getAiPlayerName(i + 1)));
        const at = (p) => {
            const l = game.map.startingLocations[p?.startLocation];
            return l ? { rx: l.x, ry: l.y } : null;
        };
        return {
            map: game.gameOpts.mapName,
            speed: game.gameOpts.gameSpeed,
            observer: { name: me.name, isObserver: Boolean(me.isObserver), combatant: game.playerList.getCombatants().includes(me) },
            combatants: game.playerList.getCombatants().map((p) => p.name),
            bots: players.map((p, i) => ({
                slot: i + 1, name: p?.name ?? null, isAi: Boolean(p?.isAi), country: p?.country?.name ?? null,
                side: p?.country?.side ?? null, startLocation: p?.startLocation ?? null, at: at(p),
                team: game.gameOpts.aiPlayers[i + 1]?.teamId ?? null, difficulty: game.gameOpts.aiPlayers[i + 1]?.difficulty ?? null,
            })),
            hostile: players.map((a) => players.map((b) => a !== b && !game.alliances.areAllied(a, b))),
            alliances: game.alliances.debugGetState().map((a) => [a.first.name, a.second.name, a.status]),
        };
    }, bots.length);
    log(`  seat ${JSON.stringify(seat)}`);
    return { lobby, seat, saved, speed: await gameSpeedState(page) };
}

/**
 * Zoom the free camera out over every bot's base area and report the framing
 * checks (`revealCast.clear`, `frameCast.visible`).
 *
 * The cast is every object each bot owns now, plus a box of `pad` tiles around
 * each start location so the frame holds the bases as they grow. The local
 * observer has no shroud at all (MapShroudTrait keeps none for it, and
 * revealMap throws on that), so nothing is in the black for it. The shared
 * revealCast / frameCast read the local player's shroud unconditionally; for
 * the few hundred ms they run, a shroud that hides nothing stands in for the
 * missing one, and the real lookup is put back. A maxZoom above 2 turns the
 * free camera on (zoom floor 0.1, no pan limits, CameraZoom.setZoom).
 */
export async function frameBots(page, { pad = 10, padding = 0.95, maxZoom = 2.5 } = {}) {
    const extraTiles = await page.evaluate((margin) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const bots = game.playerList.getCombatants().filter((p) => p !== debug.localPlayer);
        window.__e2eCast = Object.fromEntries(bots.map((p) => [p.name, p.getOwnedObjects().filter((o) => o.isSpawned && o.tile)]));
        const size = game.map.tiles.getMapSize?.() ?? null;
        const tiles = [];
        for (const p of bots) {
            const l = game.map.startingLocations[p.startLocation];
            if (!l) continue;
            for (const [dx, dy] of [[-margin, -margin], [margin, -margin], [-margin, margin], [margin, margin], [0, 0]]) {
                const tile = game.map.tiles.getByMapCoords(l.x + dx, l.y + dy);
                if (tile) tiles.push({ rx: tile.rx, ry: tile.ry });
            }
        }
        return { tiles, size };
    }, pad);
    const observerShroud = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const trait = debug.game.mapShroudTrait;
        if (trait.getPlayerShroud(debug.localPlayer)) return false;
        const real = trait.getPlayerShroud;
        const none = { revealAround: () => undefined, revealAll: () => undefined, isShrouded: () => false };
        trait.getPlayerShroud = (player) => (player === debug.localPlayer ? none : real.call(trait, player));
        window.__botRealShroud = real;
        return true;
    });
    if (!observerShroud) await revealMap(page);
    let revealed;
    let framed;
    try {
        revealed = await revealCast(page, null, { extraTiles: extraTiles.tiles });
        framed = await frameCast(page, null, { padding, maxZoom, extraTiles: extraTiles.tiles });
    } finally {
        if (observerShroud) {
            await page.evaluate(() => {
                const trait = window.__ra2debug.game.mapShroudTrait;
                trait.getPlayerShroud = window.__botRealShroud;
                delete window.__botRealShroud;
            });
        }
    }
    return { observerShroud, revealed, framed, extraTiles: extraTiles.tiles.length };
}

/**
 * Whether every object of every bot is on screen and out of the shroud right
 * now, without moving the camera: the in-run half of the framing rule, which
 * `frameBots` satisfies only at the moment it runs. Each spawned object's
 * foundation tiles are projected with the engine's `IsoCoords`, as
 * `shroudOnScreen` does (the pan is the view centre in zoom-1 screen pixels, the
 * view spans `viewport / zoom` of them); an object is on screen when the centre
 * of every foundation tile is inside the view. The observer has no shroud
 * (see `frameBots`), so `shrouded` stays empty for it.
 *
 * Returns `{ objects, off: [{ owner, name, id, rx, ry }], shrouded: [...], zoom }`,
 * or null once the game screen is gone.
 */
export async function botsOnScreen(page) {
    const scene = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug?.game;
        if (!game) return null; // the game screen is gone (after onEnd)
        const shroud = game.mapShroudTrait.getPlayerShroud(debug.localPlayer);
        const bots = game.playerList.getCombatants().filter((p) => p !== debug.localPlayer);
        const objects = [];
        for (const p of bots) {
            for (const o of p.getOwnedObjects()) {
                if (!o.isSpawned || !o.tile) continue;
                const f = o.getFoundation?.() ?? { width: 1, height: 1 };
                const tiles = [];
                let shrouded = false;
                for (let dx = 0; dx < (f.width ?? 1); dx++) {
                    for (let dy = 0; dy < (f.height ?? 1); dy++) {
                        const tile = game.map.tiles.getByMapCoords(o.tile.rx + dx, o.tile.ry + dy);
                        tiles.push([o.tile.rx + dx, o.tile.ry + dy, tile?.z ?? o.tile.z ?? 0]);
                        if (shroud && (!tile || shroud.isShrouded(tile, o.tileElevation ?? 0))) shrouded = true;
                    }
                }
                objects.push({ owner: p.name, name: o.name, id: o.id, rx: o.tile.rx, ry: o.tile.ry, tiles, shrouded });
            }
        }
        const world = debug.worldScene;
        return {
            objects, pan: world.cameraPan.getPan(), zoom: world.cameraZoom.getZoom(),
            viewport: { width: world.viewport.width, height: world.viewport.height },
        };
    });
    if (!scene) return null;
    const inView = viewProjection(scene);
    const strip = ({ owner, name, id, rx, ry }) => ({ owner, name, id, rx, ry });
    return {
        objects: scene.objects.length,
        off: scene.objects.filter((o) => !o.tiles.every(inView)).map(strip),
        shrouded: scene.objects.filter((o) => o.shrouded).map(strip),
        zoom: scene.zoom,
    };
}

/**
 * One in-run framing re-check: read `botsOnScreen`; when an object is off the
 * frame or in the black, re-run `frameBots` (which zooms out over every object
 * and the padded start areas) and read again. The row records both reads;
 * null when the game screen is already gone.
 */
export async function recheckFrame(page, { pad, padding }) {
    const tick = await page.evaluate(() => window.__ra2debug?.game?.currentTick ?? null);
    const before = await botsOnScreen(page);
    if (!before) return null;
    const row = { tick, objects: before.objects, off: before.off.length, shrouded: before.shrouded.length,
        offSample: before.off.slice(0, 6), zoomBefore: before.zoom, reframed: false, offAfter: before.off.length,
        shroudedAfter: before.shrouded.length, offAfterSample: [], zoomAfter: before.zoom };
    if (!before.off.length && !before.shrouded.length) return row;
    await frameBots(page, { pad, padding });
    const after = await botsOnScreen(page);
    if (!after) return { ...row, reframed: true };
    return { ...row, reframed: true, offAfter: after.off.length, shroudedAfter: after.shrouded.length,
        offAfterSample: after.off.slice(0, 6), zoomAfter: after.zoom };
}

/**
 * Install the per-bot tap. `window.__e2eBots`:
 *   installTick, lastTick, every, radius, oreValue, gemValue,
 *   ended / endTick / endStatus / defeatedAtEnd / stalemate (from `game.onEnd`),
 *   defeats (PlayerDefeated events), pairs (damage HP by `from->to` house pair),
 *   yards (each bot's first construction yard: centre tile and tick),
 *   bots[name] = {
 *     slot, country, side, team, buildable (the combat types its country can build
 *     per the rules: count, side-exclusive count),
 *     cyTick, hasYard, buildings, maxBuildings, types (building name -> count now),
 *     refineries, firstRefineryTick, collectors, maxCollectors, twoCollectorsTick,
 *     income { base, credited, unloads, firstTick }, credits,
 *     produced[name] = { count, firstTick, combat, exclusive, buildable },
 *     swBuilt[name] = tick (first sample with a superweapon building of that name),
 *     swLost[name] = [{ tick, rebuiltTick }] (each sample where the bot no longer
 *       held any building of a name in swBuilt, and the sample where one stood
 *       again, null while none has), swReady [{ name, type, tick, lostTick }],
 *     swActivated [{ type, tick }],
 *     swNoSite[name] = [ticks] (a finished superweapon building that the house gave
 *       back, because `placeNode` refused it),
 *     intrusion { tick, unit, dist, yardOf } | null,
 *     structureHits { hits, hp, firstTick, last [rows] } on the strict rule (the
 *       attacker's own target, a hostile tapped bot's building), loose { hits, hp }
 *       on the looser one,
 *     structureDamage[attacker name] = { hits, hp, strict, aimedNone, aimedOther }:
*       every hit on a building of a hostile tapped bot, whatever the attacker
*       aimed at (strict = its own target was that building, aimedNone = it had
*       no target, aimedOther = it aimed at some other object); a diagnosis
*       field, no verdict reads it,
*     unitDamage { hits, hp }: hits on non-building objects of a hostile tapped bot,
*     allyAimed / allySplash { count, hp, rows },
 *     defeatedTick, timeline [{ tick, credits, buildings, refineries, collectors, income, combat }]
 *   }
 *
 * Ore income is counted where ore becomes credits: the unload branch of
 * `ReturnOreTask.onTick` (src/game/gameobject/task/harvester/ReturnOreTask.ts:193-210).
 * The wrapper reads the harvester's load before the call; a call that empties a
 * loaded harvester is one unload, worth `ore * [Riparius] Value + gems *
 * [Cruentus] Value` (`base`) and credited to the refinery's owner. `credited` is
 * that owner's credit change across the same call, so it adds the purifier and
 * AIVirtualPurifiers bonus; a sale, a refund or a crate never passes through it.
 */
export const installBotTap = (page, { every = 30, radius = 15, timelineEvery = 600 } = {}) => page.evaluate(async ([types, sampleEvery, near, lineEvery]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const { ReturnOreTask } = await import('/src/game/gameobject/task/harvester/ReturnOreTask.ts');
    const players = game.playerList.getCombatants().filter((p) => p !== me && !p.isObserver);
    // aiPlayers[i] plays as getAiPlayerName(i); an empty slot has no player.
    const slotByName = new Map();
    game.gameOpts.aiPlayers.forEach((ai, i) => { if (ai) slotByName.set(game.getAiPlayerName(i), i); });
    const slotOf = new Map(players.map((p) => [p, slotByName.get(p.name) ?? null]));
    const allied = (a, b) => a === b || game.alliances.areAllied(a, b);
    const isUnit = (o) => o.isInfantry?.() || o.isVehicle?.() || o.isAircraft?.();
    // A combat type carries a weapon and is not a miner, an engineer (DefuseKit
    // and VirtualScanner are virtual weapons) or a spy (MakeupKit).
    const combatRules = (r) => Boolean(r.primary || r.secondary || r.weaponCount > 0)
        && !r.harvester && !r.resourceGatherer && !r.constructionYard && !r.engineer && !r.agent;
    const collectorRules = (r) => Boolean(r.harvester || r.resourceGatherer);
    const countries = game.rules.getMultiplayerCountries();
    const sideOfCountry = new Map(countries.map((c) => [c.name, c.side]));
    // The bot's buildable set straight from the rules: TechLevel set, the country
    // on Owner=, RequiredHouses (if any) naming it, ForbiddenHouses not naming it,
    // no stolen-tech requirement (TechnoRules.ts:392-400).
    const buildableFor = (r, country) => r.techLevel >= 0 && r.owner.includes(country)
        && (!r.requiredHouses.length || r.requiredHouses.includes(country))
        && !r.forbiddenHouses.includes(country)
        && !r.requiresStolenAlliedTech && !r.requiresStolenSovietTech && !r.requiresStolenThirdTech;
    // Exclusive to a side: every multiplayer country that may build it (the
    // RequiredHouses list when set, else Owner=) sits on that side.
    const exclusiveTo = (r, side) => {
        const houses = (r.requiredHouses.length ? r.requiredHouses : r.owner)
            .filter((h) => sideOfCountry.has(h) && !r.forbiddenHouses.includes(h));
        return houses.length > 0 && houses.every((h) => sideOfCountry.get(h) === side);
    };
    const allUnitRules = [...game.rules.infantryRules.values(), ...game.rules.vehicleRules.values(), ...game.rules.aircraftRules.values()];
    const rec = {
        installTick: game.currentTick, lastTick: game.currentTick, every: sampleEvery, radius: near,
        oreValue: game.rules.getTiberium(0).value, gemValue: game.rules.getTiberium(1).value,
        ended: false, endTick: null, endStatus: null, defeatedAtEnd: null, stalemate: null,
        defeats: [], pairs: {}, yards: {}, bots: {}, updateErrors: [],
    };
    const state = new Map();
    for (const p of players) {
        const country = p.country.name;
        const buildable = allUnitRules.filter((r) => buildableFor(r, country) && combatRules(r));
        const s = {
            slot: slotOf.get(p) ?? null, country, side: p.country.side, team: game.gameOpts.aiPlayers[slotOf.get(p)]?.teamId ?? null,
            buildable: { combat: buildable.length, exclusive: buildable.filter((r) => exclusiveTo(r, p.country.side)).length,
                exclusiveNames: buildable.filter((r) => exclusiveTo(r, p.country.side)).map((r) => r.name) },
            cyTick: null, hasYard: false, buildings: 0, maxBuildings: 0, types: {},
            refineries: 0, firstRefineryTick: null, collectors: 0, maxCollectors: 0, twoCollectorsTick: null,
            income: { base: 0, credited: 0, unloads: 0, firstTick: null }, credits: p.credits,
            produced: {}, swBuilt: {}, swLost: {}, swNoSite: {}, swReady: [], swActivated: [],
            intrusion: null, structureHits: { hits: 0, hp: 0, firstTick: null, last: [], loose: { hits: 0, hp: 0 } },
            structureDamage: {}, unitDamage: { hits: 0, hp: 0 },
            allyAimed: { count: 0, hp: 0, rows: [] }, allySplash: { count: 0, hp: 0, rows: [] },
            defeatedTick: null, timeline: [],
        };
        rec.bots[p.name] = s;
        state.set(p, s);
    }

    // `updateBuilding` abandons a finished building only when its placement is refused.
    // An abandon from outside it is the house saving money for a miner: not counted.
    const production = game.houseProduction;
    if (production) {
        const { updateBuilding, abandon } = production;
        let updating = null;
        production.updateBuilding = function (building) {
            updating = building;
            try {
                return updateBuilding.call(this, building);
            } finally {
                updating = null;
            }
        };
        production.abandon = function (building, house) {
            const item = this.item(building);
            const s = state.get(house);
            if (s && building === updating && item?.isComplete && item.rules.superWeapon) (s.swNoSite[item.rules.name] ??= []).push(game.currentTick);
            return abandon.call(this, building, house);
        };
    }

    const sample = () => {
        const tick = game.currentTick;
        for (const [p, s] of state) {
            const owned = p.getOwnedObjects();
            const buildings = owned.filter((o) => o.isBuilding?.() && !o.rules.insignificant);
            const yards = buildings.filter((o) => o.rules.constructionYard);
            s.hasYard = yards.length > 0;
            if (s.hasYard && s.cyTick === null) s.cyTick = tick;
            if (yards.length && !rec.yards[p.name]) {
                const y = yards[0];
                const f = y.getFoundation?.() ?? { width: 1, height: 1 };
                rec.yards[p.name] = { rx: y.tile.rx + (f.width - 1) / 2, ry: y.tile.ry + (f.height - 1) / 2, tick, name: y.name };
            }
            s.buildings = buildings.length;
            s.maxBuildings = Math.max(s.maxBuildings, buildings.length);
            s.types = {};
            for (const b of buildings) s.types[b.name] = (s.types[b.name] ?? 0) + 1;
            s.refineries = buildings.filter((o) => o.rules.refinery).length;
            if (s.refineries > 0 && s.firstRefineryTick === null) s.firstRefineryTick = tick;
            const units = owned.filter((o) => isUnit(o));
            s.collectors = units.filter((o) => collectorRules(o.rules)).length;
            s.maxCollectors = Math.max(s.maxCollectors, s.collectors);
            if (s.collectors >= 2 && s.twoCollectorsTick === null) s.twoCollectorsTick = tick;
            s.credits = p.credits;
            for (const b of buildings) if (b.rules.superWeapon && s.swBuilt[b.name] === undefined) s.swBuilt[b.name] = tick;
            // A loss (destroyed, sold, captured) and the next appearance of a
            // superweapon building name, so AC-18 can judge one stand of a lab.
            for (const name of Object.keys(s.swBuilt)) {
                const losses = s.swLost[name] ?? [];
                const last = losses[losses.length - 1];
                const standing = !last || last.rebuiltTick !== null;
                const held = s.types[name] > 0;
                if (standing && !held) s.swLost[name] = [...losses, { tick, rebuiltTick: null }];
                else if (!standing && held) last.rebuiltTick = tick;
            }
            const swNames = new Set((p.superWeaponsTrait?.getAll() ?? []).map((sw) => sw.name));
            for (const r of s.swReady) if (!r.activatedTick && r.lostTick === null && !swNames.has(r.name)) r.lostTick = tick;
            const combat = units.filter((o) => o.isSpawned && o.tile && combatRules(o.rules));
            if (!s.intrusion) {
                for (const [enemyName, y] of Object.entries(rec.yards)) {
                    const enemy = game.getPlayerByName(enemyName);
                    if (!enemy || allied(p, enemy)) continue;
                    for (const u of combat) {
                        const dist = Math.hypot(u.tile.rx - y.rx, u.tile.ry - y.ry);
                        if (dist <= near) {
                            s.intrusion = { tick, unit: u.name, id: u.id, dist: Number(dist.toFixed(1)), yardOf: enemyName };
                            break;
                        }
                    }
                    if (s.intrusion) break;
                }
            }
            if (tick % lineEvery === 0) {
                s.timeline.push({ tick, credits: p.credits, buildings: s.buildings, refineries: s.refineries,
                    collectors: s.collectors, income: s.income.base, combat: combat.length });
            }
        }
    };

    // A throw out of game.update puts the turn manager in its error state and
    // the match stops (GameAnimationLoop.tickGame); the first one is kept with
    // its stack, then rethrown unchanged.
    const original = game.update.bind(game);
    game.update = () => {
        try {
            original();
        } catch (error) {
            rec.updateErrors.push({ tick: game.currentTick, message: String(error?.message ?? error), stack: String(error?.stack ?? '').slice(0, 2000) });
            throw error;
        }
        rec.lastTick = game.currentTick;
        if (game.currentTick % sampleEvery === 0 && !rec.ended) sample();
    };

    const originalOnTick = ReturnOreTask.prototype.onTick;
    ReturnOreTask.prototype.onTick = function (unit) {
        const ht = unit?.harvesterTrait;
        const ore = ht?.ore ?? 0;
        const gems = ht?.gems ?? 0;
        const ownerBefore = this.target?.owner;
        const creditsBefore = ownerBefore?.credits;
        const result = originalOnTick.call(this, unit);
        if (ht && ore + gems > 0 && ht.ore + ht.gems === 0) {
            const owner = this.target?.owner;
            const s = owner && state.get(owner);
            if (s) {
                s.income.unloads++;
                s.income.base += ore * rec.oreValue + gems * rec.gemValue;
                if (owner === ownerBefore) s.income.credited += owner.credits - creditsBefore;
                if (s.income.firstTick === null) s.income.firstTick = game.currentTick;
            }
        }
        return result;
    };

    const typeInfo = new Map();
    game.events.subscribe(types.produce, (e) => {
        const unit = e.target;
        const s = unit && state.get(unit.owner);
        if (!s) return;
        let info = typeInfo.get(`${s.country}:${unit.name}`);
        if (!info) {
            info = { combat: combatRules(unit.rules), exclusive: exclusiveTo(unit.rules, unit.owner.country.side),
                buildable: buildableFor(unit.rules, s.country) };
            typeInfo.set(`${s.country}:${unit.name}`, info);
        }
        const row = s.produced[unit.name] ??= { count: 0, firstTick: game.currentTick, ...info };
        row.count++;
    });
    game.events.subscribe(types.swReady, (e) => {
        const sw = e.target;
        const s = sw && state.get(sw.owner);
        if (s) s.swReady.push({ name: sw.name, type: sw.rules?.type ?? null, tick: game.currentTick, lostTick: null, activatedTick: null });
    });
    game.events.subscribe(types.swActivate, (e) => {
        const s = state.get(e.owner);
        if (!s) return;
        const tick = game.currentTick;
        s.swActivated.push({ type: e.target, tick });
        const pending = s.swReady.find((r) => r.type === e.target && r.activatedTick === null && r.tick <= tick);
        if (pending) pending.activatedTick = tick;
    });
    const owner = (src) => src?.player ?? src?.obj?.owner ?? src?.owner;
    // The firer's own target at its last shot. An aircraft drops its target as
    // soon as its missiles leave, so at impact its current target is gone;
    // the target it held when it fired is what it aimed at (task 5.6i).
    const shotAt = new WeakMap();
    game.events.subscribe(types.fire, (e) => {
        const target = e.gameObject?.attackTrait?.currentTarget?.obj;
        if (e.gameObject && target) shotAt.set(e.gameObject, target);
    });
    game.events.subscribe(types.damage, (e) => {
        const from = owner(e.attacker);
        const to = e.target?.owner;
        if (!from || !to || from === to) return;
        const key = `${from.name}->${to.name}`;
        rec.pairs[key] = (rec.pairs[key] ?? 0) + e.damageHitPoints;
        const s = state.get(from);
        if (!s) return;
        // Two rules for "aimed", one per direction of error.
        //   loose  -- the attacker's own target was the object it hurt, or
        //             another object of the same house (ai-team-alliance's
        //             classification). Used ONLY for the ally check AC-13, where
        //             counting too much errs toward FAIL.
        //   strict -- the attacker's own target, now or at its last shot, was
        //             the very object it hurt. AC-10 counts a structure hit
        //             only on this rule, and only on a building of a tapped bot
        //             hostile to the attacker, so splash on a structure next to
        //             the target never passes it.
        const current = e.attacker?.obj?.attackTrait?.currentTarget?.obj;
        const shot = e.attacker?.obj ? shotAt.get(e.attacker.obj) : undefined;
        const aimedAt = current ?? shot;
        const aimed = Boolean((current && (current === e.target || current.owner === to))
            || (shot && (shot === e.target || shot.owner === to)));
        const aimedStrict = current === e.target || shot === e.target;
        const row = { tick: game.currentTick, to: to.name, attacker: e.attacker?.obj?.name ?? null,
            weapon: e.attacker?.weapon?.name ?? null, target: e.target?.name ?? null, aimedAt: aimedAt?.name ?? null, hp: e.damageHitPoints };
        if (game.alliances.areAllied(from, to)) {
            const bucket = aimed ? s.allyAimed : s.allySplash;
            bucket.count++;
            bucket.hp += e.damageHitPoints;
            if (bucket.rows.length < 30) bucket.rows.push(row);
            return;
        }
        // Diagnosis counters (no verdict reads them): every hit on a hostile
        // tapped bot's object, regardless of aim; neutral owners are not tapped.
        if (state.has(to)) {
            if (e.target?.isBuilding?.()) {
                const name = e.attacker?.obj?.name ?? 'none';
                const b = s.structureDamage[name] ??= { hits: 0, hp: 0, strict: 0, aimedNone: 0, aimedOther: 0 };
                b.hits++;
                b.hp += e.damageHitPoints;
                if (aimedStrict) b.strict++;
                else if (!aimedAt) b.aimedNone++;
                else b.aimedOther++;
            } else {
                s.unitDamage.hits++;
                s.unitDamage.hp += e.damageHitPoints;
            }
        }
        if (!e.target?.isBuilding?.()) return;
        if (aimed) {
            s.structureHits.loose.hits++;
            s.structureHits.loose.hp += e.damageHitPoints;
        }
        if (aimedStrict && state.has(to)) {
            s.structureHits.hits++;
            s.structureHits.hp += e.damageHitPoints;
            if (s.structureHits.firstTick === null) s.structureHits.firstTick = game.currentTick;
            if (s.structureHits.last.length < 10) s.structureHits.last.push(row);
        }
    });
    game.events.subscribe(types.defeated, (e) => {
        rec.defeats.push({ player: e.target?.name, tick: game.currentTick });
        const s = state.get(e.target);
        if (s && s.defeatedTick === null) s.defeatedTick = game.currentTick;
    });
    game.onEnd.subscribe(() => {
        rec.ended = true;
        rec.endTick = game.currentTick;
        rec.endStatus = game.status;
        rec.defeatedAtEnd = game.getNonNeutralPlayers().map((p) => ({ name: p.name, observer: Boolean(p.isObserver), defeated: Boolean(p.defeated) }));
        rec.stalemate = Boolean(game.stalemateDetectTrait?.isStale());
        sample();
    });
    sample();
    window.__e2eBots = rec;
    return { tick: game.currentTick, bots: players.map((p) => ({ name: p.name, slot: slotOf.get(p), country: p.country.name })) };
}, [{
    produce: EventType.FactoryProduceUnit, swReady: EventType.SuperWeaponReady, swActivate: EventType.SuperWeaponActivate,
    damage: EventType.InflictDamage, defeated: EventType.PlayerDefeated, fire: EventType.WeaponFire,
}, every, radius, timelineEvery]);

export async function pollBotState(read, lastTick) {
    try {
        const state = await read();
        if (state != null) return state;
    } catch (error) {
        if (!String(error).includes('Execution context was destroyed')) throw error;
    }
    throw new Error(`Bot match page reloaded, last observed tick ${lastTick}`);
}

/** A plain copy of the tap's record (it survives the bridge and the game screen). */
export const botTapState = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__e2eBots ?? null)));

/** The tick the page is on, or the last one the tap saw once the game is gone. */
export const botMatchTick = (page) => page.evaluate(() =>
    window.__ra2debug?.game?.currentTick ?? window.__e2eBots?.lastTick ?? null);

/** Retail choices and actual factory progress, sampled only for diagnostics. */
export const botBuildProbe = page => page.evaluate(() => {
    const game = window.__ra2debug?.game;
    if (!game?.houseProduction) return null;
    const { houses, items } = game.houseProduction.debugState();
    const bots = game.getAllPlayers().flatMap((p, i) => p.isAi ? [{
        name: p.name, credits: p.credits, choices: houses[i].choices,
        factories: items.filter(item => game.getObjectById(item.building)?.owner === p),
    }] : []);
    return { tick: game.currentTick, bots };
});

export const botAttackProbe = page => page.evaluate(() => {
    const game = window.__ra2debug?.game;
    if (!game?.aiTriggers) return null;
    const bots = game.getCombatants().filter(p => p.isAi).map(p => ({
        name: p.name, active: p.aiTriggersActive, selection: game.aiTriggers.state(p),
        teams: game.teams.filter(t => t.owner === p).map(t => ({
            name: t.type.name, created: t.creationTick, members: t.members.map(m => m.id),
        })),
    }));
    return { tick: game.currentTick, bots };
});

function viewProjection(scene) {
    IsoCoords.init({ x: 0, y: 0 });
    const origin = IsoCoords.worldToScreen(0, 0);
    const halfWidth = scene.viewport.width / (2 * scene.zoom);
    const halfHeight = scene.viewport.height / (2 * scene.zoom);
    return ([rx, ry, z]) => {
        const screen = IsoCoords.tile3dToScreen(rx + 0.5, ry + 0.5, z);
        return Math.abs(screen.x - origin.x - scene.pan.x) <= halfWidth
            && Math.abs(screen.y - origin.y - scene.pan.y) <= halfHeight;
    };
}

export const tileInView = (scene, tile) => viewProjection(scene)(tile);
