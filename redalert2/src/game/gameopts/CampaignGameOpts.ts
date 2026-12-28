import type { IniFile } from '@/data/IniFile';
import type { RootController } from '@/gui/screen/RootController';
import { readCampaigns } from '../campaign/CampaignList';
import type { CampaignDifficulty, CampaignOpts, GameOpts } from './GameOpts';

/** The network game speed; the developer URL and the live checks run at it (CLAUDE.md, Verify gate). */
export const MISSION_DEFAULT_SPEED = 6;

/** The campaign screen's default, the classic speed: retail holds a campaign near 30 ticks per second (SPEC-SPEED-3). */
export const CAMPAIGN_DEFAULT_SPEED = 4;

/**
 * A mode id the registry knows, so lookups by id still resolve. A campaign
 * merges no mode rules override (GameLoader.createGame): retail reads no mp
 * mode ini where GameMode is 0.
 */
const CAMPAIGN_GAME_MODE_ID = 1;

/** A scenario file name: letters, digits, `_` and `-`, ending in `.map`. */
export const SCENARIO_FILE_NAME = /^[A-Za-z0-9_-]+\.map$/i;

/** The slider names of the URL, in slider order (0 Easy, 1 Normal, 2 Hard). */
const DIFFICULTY_NAMES = ['easy', 'normal', 'hard'] as const;
export function validTimestamp(value: unknown): value is number {
    return typeof value === 'number' && value >= 0 && value % 1000 === 0 && value / 1000 <= 0xFFFFFFFF;
}

export function validGameId(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
}

export function validSpeed(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6;
}

export function validDifficulty(value: unknown): value is CampaignDifficulty {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < DIFFICULTY_NAMES.length;
}

const DEFAULT_DIFFICULTY: CampaignDifficulty = 1;

export function campaignEntry(battles: IniFile, id: string, difficulty: CampaignDifficulty, speed = MISSION_DEFAULT_SPEED): MissionEntry | undefined {
    const campaign = readCampaigns(battles).find(entry => entry.id.toUpperCase() === id.toUpperCase());
    if (!campaign || !SCENARIO_FILE_NAME.test(campaign.scenario)) return undefined;
    return { campaignId: campaign.id, scenario: campaign.scenario, speed, difficulty };
}

export interface MissionEntry extends CampaignOpts {
    speed: number;
    timestamp?: number;
    gameId?: string;
}

/**
 * The developer entry `?mission=<file>.map[&speed=N][&difficulty=easy|normal|hard]`: or `?campaign=<id>`.
 * Returns undefined when neither is present. A file name that is not a plain `.map` name is
 * refused (it reaches the map loader, which falls back to an HTTP fetch). A
 * speed that is not an integer from 0 to 6 takes the default 6. A difficulty
 * that is not one of the three names (any case) takes Normal. Optional timestamp and gameId reproduce the simulation seeds.
 */
export function parseMissionEntry(search: string, loadBattles?: () => IniFile): MissionEntry | undefined {
    const params = new URLSearchParams(search);
    let scenario = params.get('mission');
    let campaignId: string | undefined;
    if (scenario === null) {
        const id = params.get('campaign');
        if (id === null) return undefined;
        const campaign = loadBattles && campaignEntry(loadBattles(), id, DEFAULT_DIFFICULTY);
        if (!campaign) throw new Error(`Unknown campaign "${id}"`);
        campaignId = campaign.campaignId;
        scenario = campaign.scenario;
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
        ...(campaignId ? { campaignId } : {}),
        ...(validTimestamp(timestamp) ? { timestamp } : {}),
        ...(validGameId(gameId) ? { gameId } : {}),
        speed: validSpeed(speed) ? speed : MISSION_DEFAULT_SPEED,
        difficulty: validDifficulty(named) ? named : DEFAULT_DIFFICULTY,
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

// ceiling: row 2.2 adds the briefing before the map loads.
export function startMission(controller: Pick<RootController, 'createGame'>, entry: MissionEntry): void {
    const { speed, timestamp, gameId, ...campaign } = entry;
    const opts = createCampaignGameOpts(campaign.scenario, speed, campaign.difficulty);
    opts.campaign = campaign;
    // Replay timestamps use whole seconds. GameScreen replaces the lobby
    // placeholder with the house named by [Basic] Player.
    const start = timestamp ?? Math.floor(Date.now() / 1000) * 1000;
    controller.createGame(gameId ?? '0', start, '', 'Player', opts, true, false, false, false, undefined);
}
