// Two Brutal bots on one lobby team stay allies for a whole match
// (task yr-ai-team-alliance-missing; AC-1, AC-2, AC-3 of its doc).
//
// The owner's report: two Brutal bots seated on the same lobby team attacked
// each other. The lobby offers teams A-D on every map (PregameController
// maxTeams: 4), but Game.createInitialTeams walked team ids below
// gameOpts.maxSlots only, so on a 3-player map (Break, Killer, YuriPlot) team D
// (id 3) never allied: measured on the unfixed code, break.map, bots on D, D, A,
// the game started with no alliance at all and the two team-D bots dealt each
// other 3769 + 1721 HP by tick 12002 (first hit tick 2891, a dog on a GI).
// Retail MPGameModeClass::AllyTeams (gamemd.exe 0x5D74A0) allies every pair of
// non-passive houses with the same team id, with no bound from the map.
//
// The scene: the local player observes; bot 1 and bot 2 sit on team D, bot 3
// on team A, Brutal all three, on the 3-player map Break. The camera is zoomed
// out over the three bases for the whole run (free camera: they do not fit at
// the product's minimum zoom). Every damage event between two
// houses is recorded and classified:
//   aimed  -- the attacker's own target was the object it hurt, or another
//             object of the same house: a deliberate attack;
//   splash -- anything else (area damage landing on a bystander). Retail
//             warheads hurt allies in their CellSpread unless AffectsAllies=no
//             (ModEnc AffectsAllies; rulesmd.ini sets it on one warhead), so
//             splash between allies is reported, not failed.
// The assertions: the lobby teams reach Game (AC-3), exactly the D-D pair is
// allied at the start and still at the end (AC-1), the bot API hostile set of
// each ally excludes the other (AC-2), no aimed damage and no attack target
// across the alliance for the whole budget (AC-2), and the enemy pair does
// exchange damage, so the tap is shown to see fighting at all.
//
// Knobs: E2E_MAP (default break.map), E2E_ALLY_TEAMS (bot teams, default
// 3,3,0), E2E_ALLY_BUDGET_TICKS (default 12000 = 200 s at speed 6).
import { click, toMenu, setLobbyMap, setLobbySpeed } from '../lib/browser.mjs';
import { EventType, GameSpeed, caption, markAction, revealMap, revealCast, frameCast } from '../lib/game.mjs';
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';
import { OBS_COUNTRY_ID } from '../../src/game/gameopts/constants.ts';

export const description = 'Two Brutal bots on one lobby team (team D on a 3-player map) stay allied and never attack each other';
export const boot = 'menu';
export const map = 'break.map';

const env = process.env;

export async function run({ page, config, expect, table, section, log }) {
    // Ticks per second of the speed the match runs at (60 at speed 6).
    const ticksPerSecond = GameSpeed.computeGameSpeed(config.gameSpeed) * GameSpeed.BASE_TICKS_PER_SECOND;
    const secs = (ticks) => `${ticks} ticks (${(ticks / ticksPerSecond).toFixed(1)} s)`;
    const mapName = config.map ?? map;
    const budget = Number(env.E2E_ALLY_BUDGET_TICKS ?? 12000);
    const teams = (env.E2E_ALLY_TEAMS ?? '3,3,0').split(',').map(Number);
    // [null, bot1, bot2, bot3]: d = difficulty, c = country, s = start, t = team.
    const bots = [null,
        { d: AiDifficulty.Brutal, c: 0, s: 0, t: teams[0] },
        { d: AiDifficulty.Brutal, c: 1, s: 1, t: teams[1] },
        { d: AiDifficulty.Brutal, c: 6, s: 2, t: teams[2] }];

    section(`lobby: observer + 3 Brutal bots on ${mapName}, teams ${teams.join(',')}, speed ${config.gameSpeed}`);
    await page.evaluate(([country, botsJson]) => {
        localStorage.setItem('_r_lastCountry', String(country));
        localStorage.setItem('_r_lastBots', botsJson);
        localStorage.setItem('_r_lastMode', '1');
    }, [OBS_COUNTRY_ID, JSON.stringify(bots)]);
    await setLobbyMap(page, mapName);
    await toMenu(page);
    await click(page, 'Skirmish');
    await page.waitForFunction(() => !!window.__ra2debug?.skirmishLobby, null, { timeout: 120_000 });
    await page.waitForTimeout(3000);
    const lobby = await page.evaluate(() => {
        const l = window.__ra2debug.skirmishLobby;
        return { map: l.gameOpts.mapName, mode: l.gameOpts.gameMode, maxSlots: l.gameOpts.maxSlots,
            teams: l.gameOpts.aiPlayers.slice(1, 4).map((ai) => ai?.teamId ?? null),
            shown: (l.formModel?.playerSlots ?? []).slice(1, 4).map((s) => s?.team ?? null),
            teamsAllowed: l.formModel?.teamsAllowed };
    });
    log(`  lobby ${JSON.stringify(lobby)}`);
    expect(lobby.map === mapName, `the lobby is on ${mapName}`, lobby);
    expect(JSON.stringify(lobby.teams) === JSON.stringify(teams) && JSON.stringify(lobby.shown) === JSON.stringify(teams),
        `AC-3: the lobby shows and holds bot teams ${teams.join(',')}`, lobby);
    await setLobbySpeed(page, config.gameSpeed);
    await page.evaluate(() => window.__ra2debug.skirmishLobby.startGame());
    await page.waitForFunction(() => !!window.__ra2debug?.game && !!window.__ra2debug?.helpers, null, { timeout: config.bootTimeoutMs });
    await page.waitForTimeout(3000);

    const start = await page.evaluate(([damageType]) => {
        const game = window.__ra2debug.game;
        const names = [1, 2, 3].map((i) => game.getAiPlayerName(i));
        const players = names.map((n) => game.getPlayerByName(n));
        const allied = (a, b) => game.alliances.areAllied(a, b);
        const tap = {
            names, handed: game.gameOpts.aiPlayers.slice(1, 4).map((ai) => ai?.teamId ?? null),
            speed: game.gameOpts.gameSpeed,
            alliances: game.alliances.debugGetState().map((a) => [a.first.name, a.second.name, a.status]),
            pairs: {}, aimed: [], splash: [], allyTargets: [], hostileLeak: [], hostileChecks: 0, lastTick: game.currentTick,
        };
        const owner = (src) => src?.player ?? src?.obj?.owner ?? src?.owner;
        game.events.subscribe(damageType, (e) => {
            const from = owner(e.attacker);
            const to = e.target?.owner;
            if (!from || !to || from === to) return;
            const key = `${from.name}->${to.name}`;
            tap.pairs[key] = (tap.pairs[key] ?? 0) + e.damageHitPoints;
            if (!allied(from, to)) return;
            const aimedAt = e.attacker?.obj?.attackTrait?.currentTarget?.obj;
            const row = { tick: game.currentTick, from: from.name, to: to.name, attacker: e.attacker?.obj?.name,
                weapon: e.attacker?.weapon?.name, target: e.target?.name, aimedAt: aimedAt?.name ?? null, hp: e.damageHitPoints };
            const list = aimedAt && (aimedAt === e.target || aimedAt.owner === to) ? tap.aimed : tap.splash;
            if (list.length < 50) list.push(row);
            list.count = (list.count ?? 0) + 1;
        });
        // The three bases as the cast, for revealCast / frameCast.
        window.__e2eCast = Object.fromEntries(players.map((p, i) => [`bot${i + 1}`, p.getOwnedObjects()]));
        window.__allyTap = tap;
        return {
            ...tap,
            alliedPairs: [[0, 1], [0, 2], [1, 2]].map(([a, b]) => ({ a: names[a], b: names[b], allied: allied(players[a], players[b]) })),
        };
    }, [EventType.InflictDamage]);
    log(`  start ${JSON.stringify(start)}`);
    const sameTeam = (a, b) => teams[a] >= 0 && teams[a] === teams[b];
    expect(JSON.stringify(start.handed) === JSON.stringify(teams), `AC-3: Game receives bot teams ${teams.join(',')}`, start.handed);
    expect(start.speed === config.gameSpeed, `the match runs at speed ${config.gameSpeed}`, start.speed);
    for (const [index, pair] of start.alliedPairs.entries()) {
        const [a, b] = [[0, 1], [0, 2], [1, 2]][index];
        expect(pair.allied === sameTeam(a, b),
            `AC-1: at the start ${pair.a} and ${pair.b} are ${sameTeam(a, b) ? '' : 'not '}allied (teams ${teams[a]}, ${teams[b]})`, pair);
    }

    // A whole-match observation: the camera zooms out over the three bases.
    // The local observer has no shroud at all (MapShroudTrait keeps none for it,
    // and revealMap throws on that), so nothing is in the black for it. The
    // shared revealCast / frameCast read the local player's shroud
    // unconditionally; for the few hundred ms they run, a shroud that hides
    // nothing stands in for the missing one, and the real lookup is put back.
    const observerShroud = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const trait = debug.game.mapShroudTrait;
        if (trait.getPlayerShroud(debug.localPlayer)) return false;
        const real = trait.getPlayerShroud;
        const none = { revealAround: () => undefined, revealAll: () => undefined, isShrouded: () => false };
        trait.getPlayerShroud = (player) => (player === debug.localPlayer ? none : real.call(trait, player));
        window.__allyRealShroud = real;
        return true;
    });
    if (!observerShroud) await revealMap(page);
    let revealed;
    let framed;
    try {
        // The three bases of Break do not fit at the product's minimum zoom
        // (0.4), and two of them sit on the map's bottom edge where the pan
        // clamps: a maxZoom above 2 turns the free camera on (zoom floor 0.1,
        // no pan limits, CameraZoom.setZoom), so all three bases are in frame.
        revealed = await revealCast(page);
        framed = await frameCast(page, null, { padding: 0.95, maxZoom: 2.5 });
    } finally {
        if (observerShroud) {
            await page.evaluate(() => {
                const trait = window.__ra2debug.game.mapShroudTrait;
                trait.getPlayerShroud = window.__allyRealShroud;
                delete window.__allyRealShroud;
            });
        }
    }
    log(`  local player is an observer without a shroud: ${observerShroud}`);
    log(`  framing ${JSON.stringify({ clear: revealed.clear, visible: framed.visible, fits: framed.fits, zoom: framed.zoom })}`);
    expect(revealed.clear, 'all three bases are out of the shroud', revealed.shrouded);
    expect(framed.visible, 'all three bases are on screen', framed);
    await markAction(page, { caption: `ai-team-alliance: ${start.names[0]} + ${start.names[1]} on one lobby team, ${start.names[2]} the enemy\nAC-1: allied at start | AC-2: no attack across the alliance` });

    section(`the match: ${secs(budget)} at speed ${config.gameSpeed}`);
    let last = null;
    for (;;) {
        const s = await page.evaluate(() => {
            const game = window.__ra2debug?.game;
            const tap = window.__allyTap;
            if (!game) return null;
            for (const obj of game.getWorld().getAllObjects()) {
                const t = obj.isTechno?.() ? obj.attackTrait?.currentTarget?.obj : undefined;
                if (t?.owner && t.owner !== obj.owner && game.alliances.areAllied(obj.owner, t.owner) && tap.allyTargets.length < 50) {
                    tap.allyTargets.push({ tick: game.currentTick, from: obj.owner.name, obj: obj.name, to: t.owner.name, target: t.name });
                }
            }
            // AC-2 through the bots' own API: what each ally's "enemy" query returns.
            const api = game.botManager?.gameApi;
            if (api) {
                const [n1, n2] = tap.names;
                for (const [a, b] of [[n1, n2], [n2, n1]]) {
                    if (!game.alliances.areAllied(game.getPlayerByName(a), game.getPlayerByName(b))) continue;
                    const ids = new Set([...api.getVisibleUnits(a, 'enemy'), ...api.getVisibleUnits(a, 'hostile')]);
                    const leak = game.getPlayerByName(b).getOwnedObjects().filter((o) => ids.has(o.id));
                    tap.hostileChecks++;
                    if (leak.length && tap.hostileLeak.length < 20) tap.hostileLeak.push({ tick: game.currentTick, from: a, of: b, objects: leak.map((o) => o.name) });
                }
            }
            tap.lastTick = game.currentTick;
            return { tick: game.currentTick, status: game.status, pairs: tap.pairs,
                defeated: game.playerList.getAll().filter((p) => p.defeated).map((p) => p.name), aimed: tap.aimed.count ?? 0,
                splash: tap.splash.count ?? 0, allyTargets: tap.allyTargets.length,
                alliances: game.alliances.debugGetState().map((a) => [a.first.name, a.second.name, a.status]) };
        });
        if (!s) break;
        last = s;
        const enemyHp = Object.entries(s.pairs).filter(([k]) => k.includes(start.names[2]) && !k.includes('NEUTRAL')).reduce((n, [, v]) => n + v, 0);
        await caption(page, `ai-team-alliance  t=${secs(s.tick)}\nAC-2: aimed hits across the alliance ${s.aimed}, splash ${s.splash} | enemy pair HP ${enemyHp}`);
        log(`  t=${s.tick} aimed=${s.aimed} splash=${s.splash} allyTargets=${s.allyTargets} pairs=${JSON.stringify(s.pairs)} alliances=${JSON.stringify(s.alliances)}`);
        if (s.tick >= budget || s.status !== 1) break;
        await page.waitForTimeout(5000);
    }
    const end = await page.evaluate(() => window.__allyTap);

    section('expectations');
    const allyPairs = Object.entries(end.pairs).filter(([k]) => {
        const [from, to] = k.split('->');
        const [a, b] = [start.names.indexOf(from), start.names.indexOf(to)];
        return a >= 0 && b >= 0 && sameTeam(a, b);
    });
    const enemyPairs = Object.entries(end.pairs).filter(([k]) => {
        const [from, to] = k.split('->');
        const [a, b] = [start.names.indexOf(from), start.names.indexOf(to)];
        return a >= 0 && b >= 0 && !sameTeam(a, b);
    });
    table('  damage by house pair', Object.entries(end.pairs).map(([pair, hp]) => ({ pair, hp })), ['pair', 'hp']);
    log(`  splash between allies (retail AffectsAllies=yes): ${JSON.stringify(end.splash.slice(0, 10))}`);
    // The match either runs the whole budget or ends because the enemy fell to the
    // allied pair -- never because one ally beat the other.
    const enemyFell = !!last && last.defeated.includes(start.names[2]) && !last.defeated.includes(start.names[0]) && !last.defeated.includes(start.names[1]);
    expect(!!last && (last.tick >= budget || enemyFell), `the match ran ${secs(last?.tick ?? 0)} (budget ${secs(budget)}${enemyFell ? ', ended by the enemy falling' : ''})`, last && { status: last.status, defeated: last.defeated });
    expect((end.aimed.count ?? 0) === 0, `AC-2: no aimed hit across the alliance in ${secs(last?.tick ?? 0)}`, end.aimed.slice(0, 10));
    expect(end.allyTargets.length === 0, 'AC-2: no unit of either ally ever targeted the other', end.allyTargets.slice(0, 10));
    expect(end.hostileChecks > 0 && end.hostileLeak.length === 0,
        `AC-2: in ${end.hostileChecks} samples neither ally's bot API enemy/hostile query held an object of the other`, end.hostileLeak);
    // A game that vanished mid-run leaves `last` null: the expectations above
    // already failed on it, and these must not turn that into a TypeError.
    const stillAllied = !!last && last.alliances.some(([a, b, status]) => status === 1
        && [a, b].includes(start.names[0]) && [a, b].includes(start.names[1]));
    expect(stillAllied === sameTeam(0, 1), `AC-1: at ${secs(last?.tick ?? 0)} ${start.names[0]} and ${start.names[1]} are still allied`, last?.alliances ?? null);
    log(`  ally pairs ${JSON.stringify(allyPairs)}; enemy pairs ${JSON.stringify(enemyPairs)}`);
    expect(enemyPairs.reduce((n, [, hp]) => n + hp, 0) > 0, 'control: the enemy pairs exchanged damage (the tap sees fighting)', enemyPairs);
    await caption(page, `ai-team-alliance: done at ${secs(last?.tick ?? 0)}\nAC-1/AC-2: allies never attacked each other; the enemy pair fought`);
    await page.waitForTimeout(1500);
}
