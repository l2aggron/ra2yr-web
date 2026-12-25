import type { CampaignDifficulty, GameOpts } from './GameOpts';

/** The network game speed; live checks run at it (CLAUDE.md, Verify gate). */
export const MISSION_DEFAULT_SPEED = 6;

/**
 * A mode id the registry knows, so lookups by id still resolve. A campaign
 * merges no mode rules override (GameLoader.createGame): retail reads no mp
 * mode ini where GameMode is 0.
 */
const CAMPAIGN_GAME_MODE_ID = 1;

/** A scenario file name: letters, digits, `_` and `-`, ending in `.map`. */
const SCENARIO_FILE_NAME = /^[A-Za-z0-9_-]+\.map$/i;

/** The slider names of the URL, in slider order (0 Easy, 1 Normal, 2 Hard). */
const DIFFICULTY_NAMES = ['easy', 'normal', 'hard'] as const;
const DEFAULT_DIFFICULTY: CampaignDifficulty = 1;

export interface MissionEntry {
    scenario: string;
    speed: number;
    difficulty: CampaignDifficulty;
    timestamp?: number;
    gameId?: string;
}

/**
 * The developer entry `?mission=<file>.map[&speed=N][&difficulty=easy|normal|hard]`: undefined when the URL
 * has no `mission` parameter. A file name that is not a plain `.map` name is
 * refused (it reaches the map loader, which falls back to an HTTP fetch). A
 * speed that is not an integer from 0 to 6 takes the default 6. A difficulty
 * that is not one of the three names (any case) takes Normal. Optional timestamp and gameId reproduce the simulation seeds.
 */
export function parseMissionEntry(search: string): MissionEntry | undefined {
    const params = new URLSearchParams(search);
    const scenario = params.get('mission');
    if (scenario === null) {
        return undefined;
    }
    if (!SCENARIO_FILE_NAME.test(scenario)) {
        throw new Error(`?mission= needs a scenario file name such as sov06lmd.map, not "${scenario}"`);
    }
    const speedText = params.get('speed');
    const speed = speedText === null ? NaN : Number(speedText);
    const named = DIFFICULTY_NAMES.indexOf((params.get('difficulty') ?? '').toLowerCase() as typeof DIFFICULTY_NAMES[number]);
    const ms = params.get('timestamp');
    // Saves store the start time as unsigned 32-bit seconds.
    const timestamp = ms && /^\d+$/.test(ms) ? Number(ms) : NaN;
    const gameId = params.get('gameId');
    return {
        scenario,
        ...(timestamp % 1000 === 0 && timestamp / 1000 <= 0xFFFFFFFF ? { timestamp } : {}),
        ...(gameId && /^[A-Za-z0-9_-]+$/.test(gameId) ? { gameId } : {}),
        speed: Number.isInteger(speed) && speed >= 0 && speed <= 6 ? speed : MISSION_DEFAULT_SPEED,
        difficulty: named < 0 ? DEFAULT_DIFFICULTY : (named as CampaignDifficulty),
    };
}

/**
 * Game options for a campaign game of `scenario`. No lobby slot: the player
 * house comes from the map's `[Basic] Player=` (GameFactory, SPEC-HSCN-10).
 */
export function createCampaignGameOpts(scenario: string, speed: number = MISSION_DEFAULT_SPEED, difficulty: CampaignDifficulty = DEFAULT_DIFFICULTY): GameOpts {
    return {
        gameMode: CAMPAIGN_GAME_MODE_ID,
        gameSpeed: speed,
        // Unused in a campaign: each house takes its own `Credits=`
        // (GameFactory.createCampaignHouses); the field is kept for the type.
        credits: 0,
        unitCount: 0,
        shortGame: false,
        superWeapons: true,
        buildOffAlly: false,
        mcvRepacks: true,
        cratesAppear: false,
        destroyableBridges: true,
        multiEngineer: false,
        noDogEngiKills: false,
        mapName: scenario,
        mapTitle: scenario,
        mapDigest: '',
        mapSizeBytes: 0,
        maxSlots: 1,
        mapOfficial: true,
        humanPlayers: [],
        aiPlayers: [],
        campaign: { scenario, difficulty },
    };
}
