// Builds a real Game from the retail data in `gameres-export/`, with no
// browser: the same VirtualFileSystem, Engine statics and GameFactory.create
// call the game screen uses (GameRes.loadResources, GameLoader.createGame),
// minus everything that only feeds the renderer or the speakers.
//
// The retail archives are gitignored and live only in the main tree, so a
// test that uses this helper locates them first (`locateGameRes`) and skips
// itself, visibly, where they are absent.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { MapFile } from '@/data/MapFile';
import { MixFile } from '@/data/MixFile';
import { FileNotFoundError } from '@/data/vfs/FileNotFoundError';
import { VirtualFile } from '@/data/vfs/VirtualFile';
import type { VirtualFileSystem } from '@/data/vfs/VirtualFileSystem';
import { Engine } from '@/engine/Engine';
import { EngineType } from '@/engine/EngineType';
import { GameResSource } from '@/engine/gameRes/GameResSource';
import { IsoCoords } from '@/engine/IsoCoords';
import { TheaterType } from '@/engine/TheaterType';
import { ObjectArt } from '@/game/art/ObjectArt';
import { Coords } from '@/game/Coords';
import { GameFactory } from '@/game/GameFactory';
import type { GameOpts } from '@/game/gameopts/GameOpts';
import { MixinRules } from '@/game/ini/MixinRules';
import { TileSets } from '@/game/theater/TileSets';
import { BoxedVar } from '@/util/BoxedVar';
import { isNotNullOrUndefined } from '@/util/typeGuard';

export const GAMERES_DIR_NAME = 'gameres-export';

/** The checkout this file lives in: src/test/support -> redalert2 -> repo root. */
const WORKTREE_ROOT = path.resolve(import.meta.dir, '../../../..');
const CUSTOM_MIX_PATH = path.resolve(import.meta.dir, '../../../public/res/ra2cd.mix');

/**
 * Where `gameres-export/` may sit: this checkout first, then the main tree
 * (a worktree has none of its own; the common git dir is the main tree's
 * `.git`, and its parent is the main tree's root).
 */
export function defaultGameResCandidates(): string[] {
    const candidates = [path.join(WORKTREE_ROOT, GAMERES_DIR_NAME)];
    try {
        const commonDir = execFileSync('git',
            ['rev-parse', '--path-format=absolute', '--git-common-dir'],
            { cwd: import.meta.dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        const mainTreeCandidate = path.join(path.dirname(commonDir), GAMERES_DIR_NAME);
        if (!candidates.includes(mainTreeCandidate)) candidates.push(mainTreeCandidate);
    } catch (error) {
        console.warn(`[headlessGame] git could not locate the main worktree: ${(error as Error).message}`);
    }
    return candidates;
}

/** The first candidate that holds the retail ra2.mix, or null; `searched` lists every path tried. */
export function locateGameRes(candidates: string[] = defaultGameResCandidates()): { dir: string | null; searched: string[] } {
    const dir = candidates.find((candidate) => existsSync(path.join(candidate, 'ra2.mix'))) ?? null;
    return { dir, searched: candidates };
}

// MixFile prints three lines for each of the first five index entries of every
// archive, and Engine.loadRules/getRules print whole IniFile objects. Neither
// says anything about the simulation, and the IniFile dumps cost seconds, so
// console.log is muted while the data loads and while a game is created.
// Warnings and errors still print.
async function withQuietLog<T>(fn: () => Promise<T> | T): Promise<T> {
    const log = console.log;
    console.log = () => {};
    try {
        return await fn();
    } finally {
        console.log = log;
    }
}

/**
 * A RealFileSystem stand-in over one directory on disk, offering exactly what
 * VirtualFileSystem calls on it: `openFile` (case-insensitive, throwing
 * FileNotFoundError for a missing entry) and `getEntries`.
 */
class DiskFileSystem {
    private readonly entries: Map<string, string>;
    constructor(private readonly dir: string) {
        this.entries = new Map(readdirSync(dir).map((name) => [name.toLowerCase(), name]));
    }
    async openFile(filename: string): Promise<VirtualFile> {
        const name = this.entries.get(filename.toLowerCase());
        if (!name) throw new FileNotFoundError(`File "${filename}" not found in ${this.dir}`);
        return VirtualFile.fromBytes(new Uint8Array(readFileSync(path.join(this.dir, name))), name);
    }
    async *getEntries(): AsyncGenerator<string, void, undefined> {
        for (const name of this.entries.values()) yield name;
    }
}

// The console's warn, captured at module load: createHeadlessGame mutes
// console.warn around the theater load, and a missing archive must still print
// there (a theater mix that does not open is a broken game, not noise).
const consoleWarn = console.warn;
const vfsLogger = {
    info: () => {},
    warn: (message: string, ...args: unknown[]) => consoleWarn(`[headlessGame vfs] ${message}`, ...args),
    error: (message: string, ...args: unknown[]) => console.error(`[headlessGame vfs] ${message}`, ...args),
};

export interface HeadlessEngine {
    gameResDir: string;
    vfs: VirtualFileSystem;
}

let loadedEngine: Promise<HeadlessEngine> | undefined;
let loadedFrom: string | undefined;

/**
 * Fills the process-global Engine statics (VFS, Yuri's Revenge, rules, art,
 * ai) from `gameResDir`, once per process: the statics are global, so every
 * game the process creates shares them read-only. The archive order mirrors
 * GameRes.loadResources: standalone files, expansion mixes and map archives,
 * the port's own ra2cd.mix, then the implicit retail mixes (without audio.bag:
 * it holds only sound, and decoding it copies every sample).
 *
 * ceiling: the statics stay set after the test file ends (active engine Yuri's
 * Revenge, Engine.vfs, rules/art/ai, the IsoCoords origin set by
 * createHeadlessGame), so a later test file in the same bun process sees them;
 * no test reads them today. If one ever does, reset Engine in an afterAll of
 * the files that call this helper.
 */
export function loadHeadlessEngine(gameResDir: string): Promise<HeadlessEngine> {
    if (loadedEngine) {
        if (loadedFrom !== gameResDir) {
            throw new Error(`[headlessGame] Engine already loaded from ${loadedFrom}, not ${gameResDir}`);
        }
        return loadedEngine;
    }
    loadedFrom = gameResDir;
    loadedEngine = withQuietLog(async () => {
        Engine.setActiveEngine(EngineType.YurisRevenge);
        Engine.initGameResSource(GameResSource.Local);
        const rfs = new DiskFileSystem(gameResDir);
        const vfs = await Engine.initVfs(rfs as any, vfsLogger);
        await vfs.loadStandaloneFiles({
            exclude: ['keyboard.ini', 'theme.ini'].map((fileName) => Engine.getFileNameVariant(fileName)),
        });
        await vfs.loadExtraMixFiles(EngineType.YurisRevenge);
        vfs.addArchive(new MixFile(VirtualFile.fromBytes(readFileSync(CUSTOM_MIX_PATH), 'ra2cd.mix').stream), 'ra2cd.mix');
        await vfs.loadImplicitMixFiles(EngineType.YurisRevenge, { audioBag: false });
        await vfs.loadScenarioMixFiles(EngineType.YurisRevenge);
        Engine.loadRules();
        return { gameResDir, vfs };
    });
    return loadedEngine;
}

/** A multiplayer map by file name (a .map inside multimd.mix or a map archive), as GameScreen reads it. */
export function loadMapFile(engine: HeadlessEngine, mapName: string): MapFile {
    if (!engine.vfs.fileExists(mapName)) {
        throw new Error(`[headlessGame] Map "${mapName}" is in no loaded archive`);
    }
    return new MapFile(engine.vfs.openFile(mapName));
}

export interface HeadlessGameParams {
    mapFile: MapFile;
    gameOpts: GameOpts;
    /** randomSeed1 of GameFactory.create (the game id). */
    gameId: string;
    /** randomSeed2 of GameFactory.create (the start timestamp). */
    timestamp: number;
    /** The human player the game is initialised for (`game.init(localPlayer)`). */
    localPlayerName: string;
}

/**
 * GameLoader.createGame + game.init, for one game. The game is NOT started:
 * the caller wires its turn manager first and then calls `game.start()`, as
 * GameScreen does. `gameOpts` is consumed (GameOptSanitizer mutates it), so a
 * caller building several games passes a fresh copy to each.
 */
export async function createHeadlessGame(params: HeadlessGameParams): Promise<any> {
    return withQuietLog(async () => {
        const { mapFile, gameOpts } = params;
        const gameModes = Engine.getMpModes();
        const rulesIni = Engine.getIni(gameModes.getById(gameOpts.gameMode).rulesOverride);
        const mixinRulesInis = MixinRules.getTypes(gameOpts)
            .map((type) => Engine.mixinRulesFileNames.get(type))
            .filter(isNotNullOrUndefined)
            .map((fileName) => Engine.getIni(fileName));
        const activeEngine = Engine.getActiveEngine();
        const theaterSettings = Engine.getTheaterSettings(activeEngine, mapFile.theaterType);
        // Engine.getTheaterIni warns and returns an empty ini for a missing
        // file, which yields a game with no tile sets; under the muted block
        // below that warning would not print, so a missing ini fails here.
        if (!Engine.vfs!.fileExists(theaterSettings.theaterIni)) {
            throw new Error(`[headlessGame] Theater ini "${theaterSettings.theaterIni}" is in no loaded archive`);
        }
        // The theater and TileSets probe every lettered variant of every tile
        // (`ariz01a.tem`...), and the tile collection warns through
        // console.warn once per absent file, listing every archive: about a
        // thousand warnings per game. The browser prints the same; an absent
        // variant is the normal case, so console.warn is muted for this block
        // only. Still loud inside it: the VFS logger (an archive that does not
        // open; it holds the unmuted console.warn), and a missing palette,
        // which throws. A missing theater mix is checked right after.
        const warn = console.warn;
        console.warn = () => {};
        let tileSets: TileSets;
        try {
            await Engine.loadTheater(mapFile.theaterType);
            ObjectArt.inSnowTheater = mapFile.theaterType === TheaterType.Snow;
            tileSets = new TileSets(Engine.getTheaterIni(activeEngine, mapFile.theaterType));
            tileSets.loadTileData(Engine.getTileData(), theaterSettings.extension);
        } finally {
            console.warn = warn;
        }
        // Every mix of every Yuri's Revenge theater is present in the retail
        // data (probed 2026-12-14, all six theaters), so none is optional.
        const missingMixes = theaterSettings.mixes.filter((mixName) => !Engine.vfs!.hasArchive(mixName));
        if (missingMixes.length) {
            throw new Error(`[headlessGame] Theater mixes did not load: ${missingMixes.join(', ')}`);
        }
        // The browser passes the console as the ini logger. Its warnings (an
        // animation or overlay with no art section, about 160 per game) are
        // retail data facts that every game repeats, so only errors print here.
        const iniLogger = {
            debug: () => {}, info: () => {}, log: () => {}, warn: () => {},
            error: (...args: unknown[]) => console.error('[headlessGame ini]', ...args),
        };
        const game = GameFactory.create(
            mapFile as any, tileSets, Engine.getRules(), Engine.getArt(), Engine.getAi(), rulesIni, mixinRulesInis,
            params.gameId, params.timestamp, gameOpts, gameModes as any, true,
            // botsLib: the browser's SystemJS import fails outside the CDN build
            // and GameLoader falls back to `{ version }`; the built-in bots need nothing from it.
            {}, iniLogger, new BoxedVar(false), new BoxedVar(0), undefined,
        );
        IsoCoords.init({
            x: 0,
            y: (game.map.mapBounds.getFullSize().width * Coords.getWorldTileSize()) / 2,
        });
        game.init(game.getPlayerByName(params.localPlayerName));
        return game;
    });
}
