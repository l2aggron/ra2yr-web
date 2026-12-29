// Helpers for a whole skirmish against the retail AI (scenario
// skirmish-full-match; yr-port item 0.5).
//
// Three groups:
//   * lobby -- `toMatch` pins the sides, the start positions and the bot's
//     difficulty before the lobby is built, then starts the game;
//   * the tap -- `installMatchTap` copies the engine's own end-of-match facts
//     into `window.__e2eMatch` while the game still exists, because leaving the
//     game screen clears `__ra2debug` (`GameScreen.ts` onLeave);
//   * the score screen -- `scoreScreenState` reads the GUI the engine routes to.
//
// Nothing here decides the outcome: the tap only observes `game.onEnd`, the
// `PlayerDefeated` event and the `defeated` flags the engine itself sets.
import { openSkirmish, toMenu, toSkirmish } from './browser.mjs';
import { EventType } from './game.mjs';
import { NO_TEAM_ID } from '../../src/game/gameopts/constants.ts';

/** The tick the page is on, or the last one the tap saw once the game is gone. */
export const matchTick = (page) => page.evaluate(() =>
    window.__ra2debug?.game?.currentTick ?? window.__e2eMatch?.lastTick ?? null);

/**
 * From the main menu into a started skirmish between the local player and one
 * bot.
 *
 * Every knob is a localStorage preference read when the lobby is BUILT
 * (`PregameController.initOptions`): `_r_lastCountry`, `_r_lastStartPos` and
 * `_r_lastBots` (JSON `[null, {d, c, s, t}]`, parsed by `parseSavedBots`; `d`
 * is the `AiDifficulty` enum). So the country list is read from a first lobby,
 * the keys are written, and the page is reloaded to the menu before the lobby
 * that is started. `player` / `bot` take a country name (regex source, case
 * insensitive) or a countryId number; `difficulty` is an `AiDifficulty` value.
 */
export async function toMatch(page, log, {
    map = null, player = 0, bot = 1, difficulty, playerStart = 0, botStart = 1, seed = null, customBotId, edition, speed,
} = {}) {
    await openSkirmish(page);
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    const countries = await page.evaluate(() =>
        window.__ra2debug.skirmishLobby.formModel?.availablePlayerCountries ?? []);
    // The form list prepends Random and Observer; countryId indexes the playable ones.
    const resolve = (want, what) => {
        if (typeof want === 'number' || /^\d+$/.test(String(want))) return Number(want);
        const index = countries.findIndex((name, i) => i >= 2 && new RegExp(want, 'i').test(name)) - 2;
        if (index < 0) throw new Error(`no ${what} country matching /${want}/ in [${countries.join(', ')}]`);
        return index;
    };
    const playerId = resolve(player, 'player');
    const botId = resolve(bot, 'bot');
    log(`  lobby countries [${countries.join(', ')}] -> player ${playerId}, bot ${botId}`);
    await page.evaluate(([p, ps, bots]) => {
        localStorage.setItem('_r_lastCountry', String(p));
        localStorage.setItem('_r_lastStartPos', String(ps));
        localStorage.setItem('_r_lastBots', bots);
    }, [playerId, playerStart, JSON.stringify([null, { d: difficulty, b: customBotId, c: botId, s: botStart, t: NO_TEAM_ID }])]);
    await toMenu(page, { edition });
    if (seed) await page.evaluate((values) => {
        const url = new URL(location.href);
        for (const [key, value] of Object.entries(values)) url.searchParams.set(key, value);
        history.replaceState(history.state, '', url);
    }, seed);
    const state = await toSkirmish(page, { map, frame: false, speed });
    const seat = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const me = debug.localPlayer;
        const botPlayer = game.playerList.getCombatants().find((p) => p !== me && !p.isObserver);
        const at = (p) => {
            const l = game.map.startingLocations[p?.startLocation];
            return l ? { rx: l.x, ry: l.y } : null;
        };
        return {
            map: game.gameOpts?.mapName ?? null,
            maxSlots: game.gameOpts?.maxSlots ?? null,
            shortGame: game.gameOpts?.shortGame ?? null,
            ai: (game.gameOpts?.aiPlayers ?? []).filter(Boolean).map((a) => ({ difficulty: a.difficulty })),
            player: { country: me.country?.name ?? null, startLocation: me.startLocation, at: at(me) },
            bot: botPlayer
                ? { name: botPlayer.name, country: botPlayer.country?.name ?? null, startLocation: botPlayer.startLocation, at: at(botPlayer), isAi: botPlayer.isAi }
                : null,
        };
    });
    log(`  seat ${JSON.stringify(seat)}`);
    return { speed: state, seat, countries };
}

/**
 * Subscribe to the engine's own end-of-match signals and sample the bot's base.
 * Observation only: `game.update` is wrapped to read, never to write.
 *
 * `window.__e2eMatch`: `ended`/`endTick`/`endStatus`, `defeatedAtEnd` (the
 * flags as they stood when `onEnd` fired, plus each player's `buildingsKilled`: buildings of another player it destroyed with a killer), `stalemate` (the draw route),
 * `flagTick` (the tick `game.onResultFlagged` fired; `onEnd` follows SavourDelay x 900 ticks later,
 * SPEC-END-22), `popupTick` (the tick GameScreen showed the result popup, read when `onEnd` fires),
 * `popupType` (`'victory'` or `'defeat'`, the type of that popup), `localResult` (`game.localResult`
 * at `onEnd`: `'win'` or `'lose'`, SPEC-END-23),
 * `endAtMs` (`Date.now()` when `onEnd` fired), `scoreAtMs` (`Date.now()` when the score table
 * first showed two rows, polled in the page every 50 ms for 15 s after `onEnd`),
 * `defeats` (PlayerDefeated events with their tick), and the bot sampler:
 * `cyTick` (first tick the bot owned a ConstructionYard), `maxBuildings`,
 * `newUnits` (units owned by the bot whose id was absent at install time).
 */
export const installMatchTap = (page, { sampleEvery = 30 } = {}) => page.evaluate(([defeatedType, every, destroyType]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const bot = game.playerList.getCombatants().find((p) => p !== me && !p.isObserver);
    if (!bot) throw new Error('installMatchTap: no bot combatant');
    const baseline = new Set(bot.getOwnedObjects().map((o) => o.id));
    const rec = {
        installTick: game.currentTick, lastTick: game.currentTick, botName: bot.name,
        ended: false, endTick: null, endStatus: null, defeatedAtEnd: null, stalemate: null,
        flagTick: null, popupTick: null, popupType: null, localResult: null, endAtMs: null, scoreAtMs: null,
        defeats: [], cyTick: null, maxBuildings: 0, buildingsAt: [], newUnits: [], baselineIds: baseline.size,
    };
    const seen = new Set(baseline);
    const original = game.update.bind(game);
    game.update = () => {
        original();
        rec.lastTick = game.currentTick;
        window.__e2eSampleAttack?.();
        if (game.currentTick % every !== 0 || rec.ended) return;
        const owned = bot.getOwnedObjects();
        const buildings = owned.filter((o) => o.isBuilding?.() && !o.rules.insignificant);
        if (rec.cyTick === null && buildings.some((o) => o.rules.constructionYard)) rec.cyTick = game.currentTick;
        if (buildings.length > rec.maxBuildings) {
            rec.maxBuildings = buildings.length;
            rec.buildingsAt.push({ tick: game.currentTick, buildings: buildings.length });
        }
        for (const o of owned) {
            if (!seen.has(o.id)) {
                seen.add(o.id);
                if (o.isUnit?.()) rec.newUnits.push({ id: o.id, name: o.name, tick: game.currentTick });
            }
        }
    };
    // Buildings destroyed by a killer of another player, per killer. Kills (getUnitsKilled)
    // no longer serve: since 5.5cy an owner change (a garrison, a capture) credits a Kill too.
    const buildingsDestroyedBy = new Map();
    game.events.subscribe(destroyType, (event) => {
        const target = event.target;
        const killer = event.attackerInfo?.player;
        if (!killer || !target?.isBuilding?.() || target.owner === killer) return;
        buildingsDestroyedBy.set(killer.name, (buildingsDestroyedBy.get(killer.name) ?? 0) + 1);
    });
    game.events.subscribe(defeatedType, (event) => {
        rec.defeats.push({ player: event.target?.name, tick: game.currentTick });
    });
    game.onResultFlagged.subscribe(() => {
        rec.flagTick = game.currentTick;
    });
    game.onEnd.subscribe(() => {
        rec.ended = true;
        rec.endTick = game.currentTick;
        rec.endAtMs = Date.now();
        // GameScreen subscribed before this tap, so the popup is up by now on both paths.
        rec.popupTick = window.__ra2debug.resultPopupTick ?? null;
        rec.popupType = window.__ra2debug.resultPopupType ?? null;
        rec.localResult = game.localResult ?? null;
        // Timed in the page: the scenario's own poll would add its round-trip lag.
        const watch = setInterval(() => {
            if (document.querySelectorAll('table.score-table tbody tr').length >= 2) {
                rec.scoreAtMs = Date.now();
                clearInterval(watch);
            } else if (Date.now() - rec.endAtMs > 15_000) {
                clearInterval(watch);
            }
        }, 50);
        rec.endStatus = game.status;
        // getCombatants() drops a defeated player; getNonNeutralPlayers() is the list the score table reads.
        rec.defeatedAtEnd = game.getNonNeutralPlayers().map((p) => ({
            name: p.name, local: p === me, defeated: Boolean(p.defeated),
            // Buildings of another player this one destroyed with a killer; the defeat walk has no killer.
            buildingsKilled: buildingsDestroyedBy.get(p.name) ?? 0,
        }));
        rec.stalemate = Boolean(game.stalemateDetectTrait?.isStale());
    });
    window.__e2eMatch = rec;
    return { tick: game.currentTick, baseline: baseline.size, bot: bot.name };
}, [EventType.PlayerDefeated, sampleEvery, EventType.ObjectDestroy]);

/** A copy of the tap's record that survives the bridge. */
export const matchState = (page) => page.evaluate(() => ({ ...window.__e2eMatch }));

/** A bot combat unit counts as a threat to the force within this many tiles of any force unit. */
export const THREAT_RADIUS = 6;

/**
 * What the force should attack next. Threat first: a bot combat unit within
 * `THREAT_RADIUS` tiles of any alive force unit (the unit nearest to the force
 * wins), because a unit under an Attack order on a building does not answer
 * what shoots it. Otherwise the bot's nearest qualifying building
 * (`getVictoryBlockers`). `targets` counts the qualifying assets either way.
 *
 * "Combat unit" = owned by the bot, `isSpawned` (GameObject.ts:20; unspawn/limbo
 * clears it, Game.ts:653), no `limboData` (Game.ts:654), not a building, not an
 * aircraft (GameObject.ts:65/74), and armed: `primaryWeapon`/`secondaryWeapon`
 * (Techno.ts:32-37, set by the ArmedTrait that ObjectFactory.ts:131-135 adds
 * to every techno with a Primary/Secondary weapon). Gatherers are left out by
 * `rules.harvester` (TechnoRules.ts:818, and :936-937 sets it for `Slaved=`): retail
 * arms the War Miner (`HARV Primary=20mmRapid`) and the Slave (`SLAV Primary=SHOVEL`),
 * but chasing them is not how the force breaks a base. The undeployed Slave Miner
 * (`SMIN`, armed, no `Harvester=`) stays a threat.
 */
export const pickTarget = (page, forceIds, threatRadius = THREAT_RADIUS) => page.evaluate(([ids, radius]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const botName = window.__e2eMatch.botName;
    const bot = debug.helpers.getVictoryBlockers().find((p) => p.name === botName);
    const world = game.getWorld();
    const force = ids.filter((id) => world.hasObjectId(id)).map((id) => game.getObjectById(id)).filter((u) => u && u.isSpawned && !u.isDestroyed);
    if (!force.length) return { force: 0, targets: 0 };
    const cx = force.reduce((s, u) => s + u.tile.rx, 0) / force.length;
    const cy = force.reduce((s, u) => s + u.tile.ry, 0) / force.length;
    const assets = (bot?.qualifyingAssets ?? []).filter((a) => a.isSpawned && !a.isDestroyed && a.tile);
    const base = { force: force.length, targets: assets.length, alive: force.map((u) => u.id) };
    const botPlayer = game.playerList.getCombatants().find((p) => p.name === botName);
    const nearForce = (u) => Math.min(...force.map((f) => Math.hypot(f.tile.rx - u.tile.rx, f.tile.ry - u.tile.ry)));
    // ceiling: the filter does not test whether the force can hit the threat. An airborne jumpjet
    // infantry, or a submerged or cloaked unit within the radius, would hold the force's orders: a
    // false red, never a false pass. No instance seen yet. Upgrade path: skip objects the force's
    // weapons cannot target.
    const threats = (botPlayer?.getOwnedObjects() ?? [])
        .filter((o) => o.isSpawned && !o.isDestroyed && !o.limboData && o.tile
            && !o.isBuilding() && !o.isAircraft() && !o.rules.harvester && (o.primaryWeapon || o.secondaryWeapon))
        .map((o) => ({ o, d: nearForce(o) }))
        .filter((e) => e.d <= radius)
        .sort((a, b) => a.d - b.d);
    if (threats.length) {
        const t = threats[0].o;
        return { ...base, threat: true, target: { id: t.id, name: t.name, rx: t.tile.rx, ry: t.tile.ry } };
    }
    assets.sort((a, b) => Math.hypot(a.tile.rx - cx, a.tile.ry - cy) - Math.hypot(b.tile.rx - cx, b.tile.ry - cy));
    const t = assets[0];
    return {
        ...base, threat: false,
        target: t ? { id: t.id, name: t.name, rx: t.tile.rx, ry: t.tile.ry } : null,
    };
}, [forceIds, threatRadius]);

/**
 * Deliberate-break knobs, for the scenario's own red runs. `end` silences the
 * engine's end-of-game check; `bot` pauses all retail houses, `bot:<n>` just one AI slot, and `freeze` stops the
 * sim (`game.update` becomes a no-op). Each replaces one method on the instance.
 */
export const breakEngine = (page, what) => page.evaluate((kind) => {
    const game = window.__ra2debug.game;
    if (kind === 'end') game.checkGameEndConditions = () => {};
    else if (kind === 'bot') window.__ra2debug.quietAi();
    else if (/^bot:\d+$/.test(kind)) {
        const name = game.getAiPlayerName(Number(kind.slice(4)));
        if (!window.__ra2debug.quietAi([name])) throw new Error(`No AI house named ${name}`);
        return `${kind} (${name})`;
    } else if (kind === 'freeze') game.update = () => {};
    else throw new Error(`unknown break '${kind}' (end | bot | bot:<n> | freeze)`);
    return kind;
}, what);

/** The score screen as the DOM shows it; `present: false` while it is not up. */
export const scoreScreenState = (page) => page.evaluate(() => {
    const table = document.querySelector('table.score-table');
    const text = (el, sel) => el.querySelector(sel)?.textContent.trim() ?? null;
    if (!table) return { present: false };
    const rows = [...table.querySelectorAll('tbody tr')].map((tr) => ({
        local: tr.classList.contains('local-player'),
        defeated: tr.classList.contains('defeated'),
        player: text(tr, 'td.player-col'),
        name: text(tr, 'td.player-col'),
        score: Number(text(tr, 'td.score-col')),
        kills: Number(text(tr, 'td.kills-col')),
        losses: Number(text(tr, 'td.losses-col')),
        built: Number(text(tr, 'td.built-col')),
        color: tr.style.color || null,
    }));
    return {
        present: true, rows,
        headers: [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim()),
        result: document.querySelector('.game-result')?.textContent.trim() ?? null,
        header: document.querySelector('.score-header')?.textContent.trim() ?? null,
    };
});

/**
 * Spawn the local player's force on free, passable tiles nearest `at`
 * (`{ rx, ry }`), as cast key `key` (default `force`, an array). `units` is `[[name, count], ...]`.
 * A tile the unit cannot stand on (`getPassableSpeed` is 0) or that the engine
 * refuses is skipped; the report says how many of each unit landed.
 */
export const spawnForce = (page, at, units, key = 'force') => page.evaluate(([center, spec, castKey]) => {
    const debug = window.__ra2debug;
    const game = debug.game;
    const me = debug.localPlayer;
    const taken = new Set();
    const candidates = [];
    for (let dx = -8; dx <= 8; dx++) {
        for (let dy = -8; dy <= 8; dy++) candidates.push([dx, dy]);
    }
    candidates.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    const force = [];
    const landed = {};
    for (const [name, count] of spec) {
        const rules = game.rules.getObject(name, 7 /* ObjectType.Vehicle */);
        landed[name] = 0;
        for (const [dx, dy] of candidates) {
            if (landed[name] >= count) break;
            const cell = `${dx},${dy}`;
            if (taken.has(cell)) continue;
            const tile = game.map.tiles.getByMapCoords(center.rx + dx, center.ry + dy);
            if (!tile) continue;
            const unit = game.createUnitForPlayer(rules, me);
            // createUnitForPlayer already enrolled the unit in me's owned list.
            // A discarded unit must leave it, or it stays owned while neither
            // spawned nor in limbo, and removeAllPlayerAssets throws "should be
            // in limbo but has no limboData" when this house is defeated.
            const discard = () => { me.removeOwnedObject(unit); unit.dispose(); };
            if (!(game.map.terrain.getPassableSpeed(tile, unit.rules.speedType, false, false) > 0)) {
                discard();
                continue;
            }
            try {
                game.e2ePlacement?.(unit, tile);
                game.spawnObject(unit, tile);
            } catch (error) {
                // Staging refused this tile. Try the next candidate.
                discard();
                continue;
            }
            taken.add(cell);
            force.push(unit);
            landed[name]++;
        }
    }
    window.__e2eCast = window.__e2eCast ?? { game };
    window.__e2eCast[castKey] = force;
    return { landed, ids: force.map((u) => u.id), at: center };
}, [at, units, key]);

/** Deploy the local MCV through the order path and wait for the construction yard to stand. */
export const deployLocalMcv = async (page, { timeoutTicks = 900 } = {}) => {
    const mcv = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const unit = debug.localPlayer.getOwnedObjects()
            .find((o) => o.isUnit?.() && o.isSpawned && o.isVehicle?.());
        if (!unit) return null;
        debug.actionsApi.orderUnits([unit.id], 10 /* OrderType.DeploySelected */);
        return { id: unit.id, name: unit.name, rx: unit.tile.rx, ry: unit.tile.ry };
    });
    if (!mcv) throw new Error('deployLocalMcv: the local player owns no MCV');
    const startTick = await matchTick(page);
    for (let i = 0; i < 600; i++) {
        const cy = await page.evaluate(() => {
            const me = window.__ra2debug.localPlayer;
            const b = me.getOwnedObjects().find((o) => o.isBuilding?.() && o.rules.constructionYard && o.isSpawned);
            if (!b) return null;
            window.__e2eCast = window.__e2eCast ?? { game: window.__ra2debug.game };
            window.__e2eCast.home = b;
            return { id: b.id, name: b.name, rx: b.tile.rx, ry: b.tile.ry };
        });
        if (cy) return { mcv, cy, ticks: (await matchTick(page)) - startTick };
        if ((await matchTick(page)) - startTick > timeoutTicks) break;
        await page.waitForTimeout(100);
    }
    throw new Error(`the local MCV ${JSON.stringify(mcv)} did not become a construction yard within ${timeoutTicks} ticks`);
};
