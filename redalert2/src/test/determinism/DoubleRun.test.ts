// Determinism double run (yr-port 8.2e, task determinism-double-run).
//
// Two real games - retail data, a stock map, retail AI houses and one scripted
// player - are built from one seed and played one after the other; the
// per-tick `Game.getHash()` after `update()` must match on every tick. This
// is the cheap same-engine net under risks D4 (Map/Set iteration order) and
// D5 (sort comparators) of kflow/runs/yr-port/survey/netplay-study.md § 2:
// any simulation state that depends on something outside the seed and the
// action log (wall clock, Math.random, module-level state left by an earlier
// game, an order that is not a function of the sim) shows up here as the
// first tick whose hashes differ.
//
// Guarding against a vacuous pass: the games must visibly live (bots build,
// the scripted player's own actions take effect, the hash keeps changing),
// and the comparator is fired on purpose by a run that draws one extra
// random number before update() of a known tick (AC-2), and by a run that
// changes one object field without touching the generator (AC-9), by a run
// that adds a quarter of experience to one object (task hash-coverage AC-21), and by a run
// that swaps one building's owner (task hash-coverage-objects AC-11), and by a run that sets the
// countdown with no other change (task hash-coverage-game AC-9). Acceptance
// criteria AC-1..AC-9 of kflow/tasks/ACTIVE/determinism-double-run; each test names the one it
// decides (AC-6, B created only after A finished, is getRuns below; AC-8 is the
// measured time of this file).
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import type { MapFile } from '@/data/MapFile';
import { Engine } from '@/engine/Engine';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ActionsApi } from '@/game/api/ActionsApi';
import { GameApi } from '@/game/api/GameApi';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { OrderType } from '@/game/order/OrderType';
import { QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { Rules } from '@/game/rules/Rules';
import { ObjectType } from '@/engine/type/ObjectType';
import { foldGameParts, type GameHashParts } from '@/game/HashParts';
import { diffDesyncReports } from '@/network/desync/DesyncDiff';
import { buildDesyncReport, captureDesyncState, parseDesyncReport, type DesyncReport } from '@/network/desync/DesyncReport';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import {
    createHeadlessGame,
    loadHeadlessEngine,
    loadMapFile,
    locateGameRes,
    type HeadlessEngine,
} from '@/test/support/headlessGame';

/**
 * Ticks per full run: 267 s on the game clock (15 ticks per game second), 67 s
 * of play at network speed 6; by then both bots run a refinery and a war
 * factory. AC-8 allows the file 90 s under lowprio.py. Measured 2026-12-14 at
 * 5000 ticks: 46 s on a quiet machine, 68 s with other agents holding the CPU
 * at 100%; 4000 ticks took 41 s, which keeps a margin for a loaded machine.
 */
const TICKS = 4000;
/** The tick before whose update() a perturbed run changes the game (AC-2, AC-9). */
const PERTURB_TICK = 1200;
/** The perturbed run stops a few ticks past PERTURB_TICK: AC-2 needs only the first mismatch. */
const PERTURB_RUN_TICKS = PERTURB_TICK + 20;
/** Small 4-start temperate Battle map (60x71). */
const MAP_NAME = 'xeb5.map';
const BATTLE_MODE_ID = 1;
const SEED_GAME_ID = 'determinism-double-run';
const SEED_TIMESTAMP = 1_765_670_400_000;
const SCRIPTED_PLAYER = 'Scripted';
const RUN_TIMEOUT_MS = 300_000; // 45 s on a free machine, past 120 s on the loaded laptop

// ---------------------------------------------------------------------------
// Comparator

interface HashMismatch {
    tick: number;
    hashA: number | undefined;
    hashB: number | undefined;
}

/**
 * The first tick whose hashes differ, comparing the first `ticks` entries of
 * both runs (default: the longer run, so a run that stopped early mismatches
 * at its first missing tick). Null when they agree.
 */
function firstMismatch(a: number[], b: number[], ticks = Math.max(a.length, b.length)): HashMismatch | null {
    for (let tick = 0; tick < ticks; tick++) {
        if (a[tick] !== b[tick]) return { tick, hashA: a[tick], hashB: b[tick] };
    }
    return null;
}

const hex = (hash: number | undefined) => (hash === undefined ? 'none' : '0x' + (hash >>> 0).toString(16).padStart(8, '0'));

function describeMismatch(mismatch: HashMismatch): string {
    return `game hashes diverge first at tick ${mismatch.tick}: run A ${hex(mismatch.hashA)}, run B ${hex(mismatch.hashB)}`;
}

/** Throws, naming the first differing tick and both hashes, when the runs disagree. */
function assertSameHashes(a: number[], b: number[], ticks?: number): void {
    const mismatch = firstMismatch(a, b, ticks);
    if (mismatch) throw new Error(describeMismatch(mismatch));
}

// ---------------------------------------------------------------------------
// Game options

function buildGameOpts(mapFile: MapFile): GameOpts {
    // Engine.rules, not Engine.getRules(): the getter prints the whole IniFile.
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    const countryId = (name: string) => {
        const id = countries.indexOf(name);
        if (id < 0) throw new Error(`Country ${name} is not a multiplayer country: ${countries.join(', ')}`);
        return id;
    };
    return {
        gameMode: BATTLE_MODE_ID,
        gameSpeed: 6,
        credits: 10000,
        unitCount: 0,
        shortGame: true,
        superWeapons: false,
        buildOffAlly: false,
        mcvRepacks: true,
        cratesAppear: false,
        destroyableBridges: true,
        multiEngineer: false,
        noDogEngiKills: false,
        mapName: MAP_NAME,
        mapTitle: mapFile.getOrCreateSection('Basic').getString('Name'),
        mapDigest: '',
        mapSizeBytes: 0,
        maxSlots: 4,
        mapOfficial: true,
        humanPlayers: [
            { name: SCRIPTED_PLAYER, countryId: countryId('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID },
        ],
        aiPlayers: [
            { difficulty: AiDifficulty.Brutal, countryId: countryId('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID },
            { difficulty: AiDifficulty.Brutal, countryId: countryId('YuriCountry'), colorId: 2, startPos: 2, teamId: NO_TEAM_ID },
            undefined,
        ],
    };
}

// ---------------------------------------------------------------------------
// Scripted player

/**
 * The scripted player's action log, as a function of its own game: deploy the
 * MCV, build a power plant and a barracks next to the Construction Yard, train
 * GIs and send them across the map. Every decision reads only the game state
 * (never the random generator or the clock), so two games in the same state
 * produce the same actions on the same tick.
 */
function createScript(game: any): (tick: number) => any[] {
    const player = game.getPlayerByName(SCRIPTED_PLAYER);
    const actionFactory = new ActionFactory();
    new ActionFactoryReg().register(actionFactory, game, SCRIPTED_PLAYER);
    const queue = new ActionQueue();
    const actions = new ActionsApi(game, actionFactory, queue, { name: SCRIPTED_PLAYER, getDebugMode: () => false });
    const gameApi = new GameApi(game, true);
    const buildOrder = ['GAPOWR', 'GAPILE'];
    let infantryQueued = false;
    let infantrySent = false;
    const owned = (predicate: (obj: any) => boolean) => player.getOwnedObjects().filter(predicate);

    const placeNear = (anchor: any, buildingName: string): boolean => {
        for (let radius = 3; radius <= 12; radius++) {
            for (let dx = -radius; dx <= radius; dx++) {
                for (let dy = -radius; dy <= radius; dy++) {
                    if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
                    const tile = { rx: anchor.tile.rx + dx, ry: anchor.tile.ry + dy };
                    if (gameApi.canPlaceBuilding(SCRIPTED_PLAYER, buildingName, tile)) {
                        actions.placeBuilding(buildingName, tile.rx, tile.ry);
                        return true;
                    }
                }
            }
        }
        return false;
    };

    return (tick: number) => {
        if (tick === 15) {
            const mcv = owned((obj) => obj.isVehicle() && obj.rules.deploysInto)[0];
            if (mcv) actions.orderUnits([mcv.id], OrderType.DeploySelected);
        }
        // Decisions every 15 ticks keep the log small and its timing a function of state.
        if (tick % 15 === 0) {
            const conYard = owned((obj) => obj.isBuilding() && obj.rules.constructionYard)[0];
            const structures = player.production.getQueue(QueueType.Structures);
            if (conYard && buildOrder.length) {
                const next = buildOrder[0];
                if (structures.status === QueueStatus.Ready) {
                    if (placeNear(conYard, next)) buildOrder.shift();
                } else if (structures.status === QueueStatus.Idle) {
                    actions.queueForProduction(QueueType.Structures, ObjectType.Building, next, 1);
                }
            }
            const barracks = owned((obj) => obj.isBuilding() && obj.name === 'GAPILE')[0];
            if (barracks && !infantryQueued) {
                actions.queueForProduction(QueueType.Infantry, ObjectType.Infantry, 'E1', 5);
                infantryQueued = true;
            }
            const gis = owned((obj) => obj.isInfantry() && obj.name === 'E1');
            if (gis.length >= 3 && !infantrySent) {
                const center = { rx: Math.floor(game.map.mapBounds.getFullSize().width / 2), ry: Math.floor(game.map.mapBounds.getFullSize().height / 2) };
                actions.orderUnits(gis.map((gi: any) => gi.id), OrderType.AttackMove, center.rx, center.ry);
                infantrySent = true;
            }
        }
        return queue.dequeueAll();
    };
}

// ---------------------------------------------------------------------------
// Runner

interface PlayerCensus {
    objects: number;
    buildingIds: number[];
    buildingNames: string[];
    /** Buildings that are not a Construction Yard: a yard can come from the starting MCV, these only from production. */
    producedBuildingIds: number[];
}

interface RunResult {
    /** hashes[t] = game.getHash() after update() of tick t. */
    hashes: number[];
    /** Owned-object census per player name, after update() of tick 0 and after the last tick. */
    start: Map<string, PlayerCensus>;
    end: Map<string, PlayerCensus>;
    botNames: string[];
    /** Scripted actions sent, by action class name. */
    scriptedActions: string[];
    /** The desync report this run would save: parts after tick PERTURB_TICK, state at PERTURB_RUN_TICKS (task desync-report). */
    report: DesyncReport;
    /** `foldGameParts(getHashParts())` beside `getHash()` at checkpoints of the run (desync-report AC-1). */
    foldChecks: Array<{ tick: number; fold: number; hash: number }>;
    /** Two `getHash()` calls in a row after tick PERTURB_TICK, before the third that fills `hashes[PERTURB_TICK]`, and the generator's last value around the two (hash-coverage AC-19, AC-20). */
    hashTwice: { first: number; second: number; lastRandomBefore: number; lastRandomAfter: number };
}

function census(game: any): Map<string, PlayerCensus> {
    const result = new Map<string, PlayerCensus>();
    for (const player of game.getCombatants()) {
        const buildings = player.getOwnedObjects().filter((obj: any) => obj.isBuilding());
        result.set(player.name, {
            objects: player.getOwnedObjects().length,
            buildingIds: buildings.map((obj: any) => obj.id),
            buildingNames: buildings.map((obj: any) => obj.name),
            producedBuildingIds: buildings.filter((obj: any) => !obj.rules.constructionYard).map((obj: any) => obj.id),
        });
    }
    return result;
}

/**
 * Builds one game and plays `ticks` ticks the way the solo turn manager plays
 * them: the scripted player's actions for a tick are queued, then
 * SoloPlayTurnManager.doGameTurn processes them and runs update() (which
 * runs the bots). `perturb` is called before each tick's turn.
 */
async function runGame(ticks: number, perturb?: (game: any, tick: number) => void): Promise<RunResult> {
    const mapFile = loadMapFile(engine!, MAP_NAME);
    const game = await createHeadlessGame({
        mapFile,
        gameOpts: buildGameOpts(mapFile),
        gameId: SEED_GAME_ID,
        timestamp: SEED_TIMESTAMP,
        localPlayerName: SCRIPTED_PLAYER,
    });
    let turnManager: SoloPlayTurnManager | undefined;
    try {
        const startedAt = performance.now();
        const localPlayer = game.getPlayerByName(SCRIPTED_PLAYER);
        const input = new ActionQueue();
        turnManager = new SoloPlayTurnManager(game, localPlayer, input);
        turnManager.init();
        game.start();
        const script = createScript(game);
        const hashes: number[] = [];
        const scriptedActions: string[] = [];
        let start: Map<string, PlayerCensus> | undefined;
        let parts: GameHashParts | undefined;
        let state: unknown = null;
        let stopTick = -1;
        let hashTwice: RunResult['hashTwice'] | undefined;
        const foldChecks: RunResult['foldChecks'] = [];
        for (let n = 0; n < ticks; n++) {
            const tick = game.currentTick;
            const actions = script(tick);
            for (const action of actions) scriptedActions.push(action.constructor.name);
            input.push(...actions);
            perturb?.(game, tick);
            turnManager.doGameTurn(0);
            if (game.currentTick !== tick + 1) {
                throw new Error(`tick ${tick} did not advance the game (status ${game.status}, now ${game.currentTick})`);
            }
            if (tick === PERTURB_TICK) {
                const prng = (game as any).prng;
                const lastRandomBefore = prng.getLastRandom();
                const first = game.getHash();
                const second = game.getHash();
                hashTwice = { first, second, lastRandomBefore, lastRandomAfter: prng.getLastRandom() };
                // A third call of its own, so AC-19 compares the pair with a value neither of them supplied.
                hashes.push(game.getHash());
            } else {
                hashes.push(game.getHash());
            }
            if (tick === PERTURB_TICK || tick % 400 === 0) {
                const checked = game.getHashParts();
                foldChecks.push({ tick, fold: foldGameParts(checked), hash: hashes[tick] });
                if (tick === PERTURB_TICK) parts = checked;
            }
            if (tick === PERTURB_RUN_TICKS - 1) {
                state = captureDesyncState(game);
                stopTick = game.currentTick;
            }
            if (n === 0) start = census(game);
        }
        const end = census(game);
        console.log(`[DoubleRun] ${ticks} ticks in ${Math.round(performance.now() - startedAt)} ms; `
            + `${new Set(hashes).size} distinct hashes; owned objects at the end: `
            + [...end].map(([name, c]) => `${name} ${c.objects} (${c.buildingNames.join(' ')})`).join('; '));
        return {
            hashes,
            start: start!,
            end,
            botNames: game.getCombatants().filter((player: any) => player.isAi).map((player: any) => player.name),
            scriptedActions,
            foldChecks,
            hashTwice: hashTwice!,
            report: buildDesyncReport({
                gameId: SEED_GAME_ID, buildId: 'test', localPlayer: SCRIPTED_PLAYER, remotePeerId: 'other',
                tick: PERTURB_TICK, stopTick, localHash: hashes[PERTURB_TICK], remoteHash: 0,
                checkpointParts: parts!, state, turns: [],
            }),
        };
    } finally {
        turnManager?.dispose();
        game.dispose();
    }
}

// ---------------------------------------------------------------------------
// Tests

describe('locateGameRes', () => {
    test('AC-7: returns no directory, and names every path it tried, when none holds the retail data', () => {
        const missing = [path.join(import.meta.dir, 'no-such-dir-determinism-test', 'gameres-export')];
        const located = locateGameRes(missing);
        expect(located.dir).toBeNull();
        expect(located.searched).toEqual(missing);
    });
});

const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[DoubleRun] gameres-export not found; determinism double run skipped. Searched: ${gameRes.searched.join(', ')}`);
}
let engine: HeadlessEngine | undefined;

/** Runs A and B once per file, sequentially: B is created only after A has played all its ticks (AC-6). */
let runs: Promise<{ a: RunResult; b: RunResult }> | undefined;
function getRuns() {
    runs ??= (async () => {
        engine = await loadHeadlessEngine(gameRes.dir!);
        const a = await runGame(TICKS);
        const b = await runGame(TICKS);
        return { a, b };
    })();
    return runs;
}

/**
 * The two perturbed runs, each played once per file and read by the hash tests (AC-2, AC-9) and
 * the report tests (desync-report AC-3..6): the same game, the same single change.
 */
const perturbedState: {
    prngAt?: number;
    hp?: { tick: number; before: number; after: number; conYardId: number };
    xp?: { tick: number; before: number; after: number; objectId: number; name: string };
    owner?: { tick: number; objectId: number; name: string; from: string; to: string };
    countdown?: { tick: number; before: number; after: number };
} = {};
let prngRun: Promise<RunResult> | undefined;
let hpRun: Promise<RunResult> | undefined;
let xpRun: Promise<RunResult> | undefined;
let ownerRun: Promise<RunResult> | undefined;
let countdownRun: Promise<RunResult> | undefined;
function getPrngRun() {
    prngRun ??= runGame(PERTURB_RUN_TICKS, (game, tick) => {
        if (tick !== PERTURB_TICK) return;
        game.generateRandom();
        perturbedState.prngAt = tick;
    });
    return prngRun;
}
function getHpRun() {
    hpRun ??= runGame(PERTURB_RUN_TICKS, (game, tick) => {
        if (tick !== PERTURB_TICK) return;
        const conYard = game.getPlayerByName(SCRIPTED_PLAYER).getOwnedObjects()
            .find((obj: any) => obj.isBuilding() && obj.rules.constructionYard);
        if (!conYard) return;
        // HealthTrait.getHash folds hitPoints into the object hash; setHitPoints draws no random number.
        const health = conYard.healthTrait;
        const before = health.getHitPoints();
        health.setHitPoints(before - 1);
        perturbedState.hp = { tick, before, after: health.getHitPoints(), conYardId: conYard.id };
    });
    return hpRun;
}
/**
 * Task hash-coverage AC-21/22: a quarter of experience on the first object that has a
 * VeteranTrait. Before 8.2c-1 no getHash read `xp`, and a fraction folded through
 * ToInt32 would vanish even if one did; pushHashDouble keeps it.
 */
function getXpRun() {
    xpRun ??= runGame(PERTURB_RUN_TICKS, (game, tick) => {
        if (tick !== PERTURB_TICK) return;
        const veteran = game.world.getAllObjects().find((obj: any) => obj.veteranTrait);
        if (!veteran) return;
        const trait = veteran.veteranTrait;
        const before = trait.xp;
        trait.xp = before + 0.25;
        perturbedState.xp = { tick, before, after: trait.xp, objectId: veteran.id, name: veteran.name };
    });
    return xpRun;
}

/**
 * Task hash-coverage-objects AC-11/12: one weaponless building of the scripted player gets the
 * civilian house as its owner, by the field alone (no ownership bookkeeping, no random draw). An AI
 * house would start production in it on the same tick, and the diff would name that first. Before
 * 8.2c-3 no getHash read the owner, so the hash of that tick stayed equal.
 */
function getOwnerRun() {
    ownerRun ??= runGame(PERTURB_RUN_TICKS, (game, tick) => {
        if (tick !== PERTURB_TICK) return;
        const from = game.getPlayerByName(SCRIPTED_PLAYER);
        const building = from.getOwnedObjects().find((obj: any) => obj.isBuilding() && !obj.armedTrait);
        const to = game.getCivilianPlayer();
        if (!building || !to) return;
        building.owner = to;
        perturbedState.owner = { tick, objectId: building.id, name: building.name, from: from.name, to: to.name };
    });
    return ownerRun;
}

/**
 * Task hash-coverage-game AC-9/10: the countdown set to 5 s, not started, so nothing in the game
 * reads it. Before 8.2c-4 no getHash read the countdown, so the hash of that tick stayed equal.
 */
function getCountdownRun() {
    countdownRun ??= runGame(PERTURB_RUN_TICKS, (game, tick) => {
        if (tick !== PERTURB_TICK) return;
        const timer = game.countdownTimer;
        const before = timer.ticks;
        timer.setSeconds(5);
        perturbedState.countdown = { tick, before, after: timer.ticks };
    });
    return countdownRun;
}

describe.skipIf(!gameRes.dir)('determinism double run (real games, one seed)', () => {
    test('AC-1: two games with one seed and one action log hash equal on every tick', async () => {
        const { a, b } = await getRuns();
        expect(a.hashes.length).toBe(TICKS);
        expect(b.hashes.length).toBe(TICKS);
        assertSameHashes(a.hashes, b.hashes);
        expect(a.botNames.length).toBeGreaterThanOrEqual(2);
    }, RUN_TIMEOUT_MS);

    test('AC-3: every bot owns more objects than at tick 0, and a building it built itself', async () => {
        const { a } = await getRuns();
        for (const bot of a.botNames) {
            const start = a.start.get(bot)!;
            const end = a.end.get(bot)!;
            expect({ bot, more: end.objects > start.objects }).toEqual({ bot, more: true });
            const produced = end.producedBuildingIds.filter((id) => !start.buildingIds.includes(id));
            expect({ bot, produced: produced.length > 0 }).toEqual({ bot, produced: true });
        }
    }, RUN_TIMEOUT_MS);

    test('AC-4: the scripted player owns what only its scripted actions create', async () => {
        const { a } = await getRuns();
        const end = a.end.get(SCRIPTED_PLAYER)!;
        expect(end.buildingNames).toContain('GACNST');
        expect(end.buildingNames).toContain('GAPOWR');
        expect(end.buildingNames).toContain('GAPILE');
        expect(a.scriptedActions.length).toBeGreaterThan(0);
    }, RUN_TIMEOUT_MS);

    test('AC-5: the hash takes more than 100 distinct values over the run', async () => {
        const { a } = await getRuns();
        expect(new Set(a.hashes).size).toBeGreaterThan(100);
    }, RUN_TIMEOUT_MS);

    test('AC-2: one extra random draw before update() of tick k fails the comparison at exactly tick k', async () => {
        const { a } = await getRuns();
        const perturbed = await getPrngRun();
        expect(perturbedState.prngAt).toBe(PERTURB_TICK);
        const mismatch = firstMismatch(a.hashes, perturbed.hashes, PERTURB_RUN_TICKS);
        expect(mismatch).toEqual({ tick: PERTURB_TICK, hashA: a.hashes[PERTURB_TICK], hashB: perturbed.hashes[PERTURB_TICK] });
        expect(() => assertSameHashes(a.hashes, perturbed.hashes, PERTURB_RUN_TICKS))
            .toThrow(`game hashes diverge first at tick ${PERTURB_TICK}: run A ${hex(a.hashes[PERTURB_TICK])}, run B ${hex(perturbed.hashes[PERTURB_TICK])}`);
    }, RUN_TIMEOUT_MS);

    test('AC-9: one object field changed before update() of tick k, the generator untouched, fails the comparison at exactly tick k', async () => {
        const { a } = await getRuns();
        const perturbed = await getHpRun();
        const changed = perturbedState.hp;
        expect(changed?.tick).toBe(PERTURB_TICK);
        expect(changed!.after).toBe(changed!.before - 1);
        const mismatch = firstMismatch(a.hashes, perturbed.hashes, PERTURB_RUN_TICKS);
        expect(mismatch).toEqual({ tick: PERTURB_TICK, hashA: a.hashes[PERTURB_TICK], hashB: perturbed.hashes[PERTURB_TICK] });
    }, RUN_TIMEOUT_MS);

    // Task desync-report (yr-port 8.2b): the hash parts and the diff, on the same real games.

    test('desync-report AC-1: hash parts fold to getHash on a real game, at every checked tick', async () => {
        const { a } = await getRuns();
        expect(a.foldChecks.length).toBeGreaterThan(5);
        // The object type is the name ("Building"), not the enum number.
        const types = new Set(a.report.checkpointParts!.objects.map((obj) => obj.type));
        expect([...types].every((type) => Object.hasOwn(ObjectType, type) && Number.isNaN(Number(type)))).toBe(true);
        for (const check of a.foldChecks) {
            expect({ tick: check.tick, fold: check.fold }).toEqual({ tick: check.tick, fold: check.hash });
        }
    }, RUN_TIMEOUT_MS);

    test('desync-report AC-2: runs A and B diff empty', async () => {
        const { a, b } = await getRuns();
        expect(a.report.stopTick).toBe(PERTURB_RUN_TICKS);
        expect(diffDesyncReports(a.report, b.report)).toEqual({ kind: 'none' });
    }, RUN_TIMEOUT_MS);

    test('desync-report AC-16: the report of a real game round-trips through JSON and parseDesyncReport', async () => {
        const { a } = await getRuns();
        expect(a.report.checkpointParts!.objects.length).toBeGreaterThan(10);
        expect(a.report.state!.objects.length).toBeGreaterThan(10);
        expect(parseDesyncReport(JSON.parse(JSON.stringify(a.report)))).toEqual(a.report);
    }, RUN_TIMEOUT_MS);

    test('desync-report AC-3/4/5: one hit point off the Construction Yard is named by object, trait and field', async () => {
        const { a } = await getRuns();
        const perturbed = await getHpRun();
        const conYardId = perturbedState.hp?.conYardId;
        const diff = diffDesyncReports(a.report, perturbed.report);
        expect(diff.kind).toBe('state');
        if (diff.kind !== 'state') return;
        expect(diff.object).toMatchObject({ id: conYardId, name: 'GACNST', owner: SCRIPTED_PLAYER });
        expect(diff.trait).toBe('HealthTrait');
        expect(diff.field).toBe('hitPoints');
        expect(diff.b).toBe((diff.a as number) - 1);
    }, RUN_TIMEOUT_MS);

    // Task hash-coverage (yr-port 8.2c-1): the wider hash on the same real games.

    test('hash-coverage AC-19: game.getHash() twice in a row returns one value', async () => {
        const { a, b } = await getRuns();
        for (const run of [a, b]) {
            // Three separate calls on one tick: first, second, and the one recorded in hashes.
            expect(run.hashTwice.second).toBe(run.hashTwice.first);
            expect(run.hashes[PERTURB_TICK]).toBe(run.hashTwice.second);
        }
    }, RUN_TIMEOUT_MS);

    test('hash-coverage AC-20: game.getHash() draws no random number', async () => {
        const { a } = await getRuns();
        expect(a.hashTwice.lastRandomAfter).toBe(a.hashTwice.lastRandomBefore);
    }, RUN_TIMEOUT_MS);

    test('hash-coverage AC-21: a quarter of xp on one object before update() of tick k fails the comparison at exactly tick k', async () => {
        const { a } = await getRuns();
        const perturbed = await getXpRun();
        const changed = perturbedState.xp;
        expect(changed?.tick).toBe(PERTURB_TICK);
        expect(changed!.after).toBe(changed!.before + 0.25);
        const mismatch = firstMismatch(a.hashes, perturbed.hashes, PERTURB_RUN_TICKS);
        expect(mismatch).toEqual({ tick: PERTURB_TICK, hashA: a.hashes[PERTURB_TICK], hashB: perturbed.hashes[PERTURB_TICK] });
    }, RUN_TIMEOUT_MS);

    test('hash-coverage AC-22: the diff of that run names the object, VeteranTrait and xp', async () => {
        const { a } = await getRuns();
        const perturbed = await getXpRun();
        const changed = perturbedState.xp!;
        const diff = diffDesyncReports(a.report, perturbed.report);
        expect(diff.kind).toBe('state');
        if (diff.kind !== 'state') return;
        expect(diff.object).toMatchObject({ id: changed.objectId, name: changed.name });
        expect(diff.trait).toBe('VeteranTrait');
        expect(diff.field).toBe('xp');
        expect(diff.b).toBe((diff.a as number) + 0.25);
    }, RUN_TIMEOUT_MS);

    test('8.2c-3 AC-11: one building\'s owner swapped before update() of tick k fails the comparison at exactly tick k', async () => {
        const { a } = await getRuns();
        const perturbed = await getOwnerRun();
        const changed = perturbedState.owner;
        expect(changed?.tick).toBe(PERTURB_TICK);
        expect(changed!.to).not.toBe(changed!.from);
        const mismatch = firstMismatch(a.hashes, perturbed.hashes, PERTURB_RUN_TICKS);
        expect(mismatch).toEqual({ tick: PERTURB_TICK, hashA: a.hashes[PERTURB_TICK], hashB: perturbed.hashes[PERTURB_TICK] });
    }, RUN_TIMEOUT_MS);

    test('8.2c-3 AC-12: the diff of that run names the building and the field owner', async () => {
        const { a } = await getRuns();
        const perturbed = await getOwnerRun();
        const changed = perturbedState.owner!;
        const diff = diffDesyncReports(a.report, perturbed.report);
        expect(diff.kind).toBe('state');
        if (diff.kind !== 'state') return;
        expect(diff.member).toBe('objects');
        expect(diff.object).toMatchObject({ id: changed.objectId, name: changed.name, owner: changed.from });
        expect(diff.field).toBe('owner');
        expect({ a: diff.a, b: diff.b }).toEqual({ a: changed.from, b: changed.to });
    }, RUN_TIMEOUT_MS);

    test('8.2c-4 AC-9: the countdown set to 5 s before update() of tick k fails the comparison at exactly tick k', async () => {
        const { a } = await getRuns();
        const perturbed = await getCountdownRun();
        const changed = perturbedState.countdown;
        expect(changed?.tick).toBe(PERTURB_TICK);
        expect(changed!.after).not.toBe(changed!.before);
        const mismatch = firstMismatch(a.hashes, perturbed.hashes, PERTURB_RUN_TICKS);
        expect(mismatch).toEqual({ tick: PERTURB_TICK, hashA: a.hashes[PERTURB_TICK], hashB: perturbed.hashes[PERTURB_TICK] });
    }, RUN_TIMEOUT_MS);

    test('8.2c-4 AC-10: the diff of that run names the member game and the field game.countdownTimer.ticks', async () => {
        const { a } = await getRuns();
        const perturbed = await getCountdownRun();
        const changed = perturbedState.countdown!;
        const diff = diffDesyncReports(a.report, perturbed.report);
        expect(diff).toMatchObject({ kind: 'state', member: 'game', field: 'game.countdownTimer.ticks', a: changed.before, b: changed.after });
    }, RUN_TIMEOUT_MS);

    test('desync-report AC-6: one extra random draw is named as the lastRandom member', async () => {
        const { a } = await getRuns();
        const perturbed = await getPrngRun();
        const diff = diffDesyncReports(a.report, perturbed.report);
        expect(diff).toMatchObject({ kind: 'state', member: 'lastRandom' });
    }, RUN_TIMEOUT_MS);
});
