import type { GameOpts } from './GameOpts';

/** The network game speed; live checks run at it (CLAUDE.md, Verify gate). */
export const MISSION_DEFAULT_SPEED = 6;

/**
 * A mode id the registry knows, so lookups by id still resolve. A campaign
 * merges no mode rules override (GameLoader.createGame): retail reads no mp
 * mode ini where GameMode is 0.
 */
const CAMPAIGN_GAME_MODE_ID = 1;

/**
 * The money a campaign house starts with until the houses come from [Houses].
 * ceiling: retail gives each house its own `Credits=` (queue row 1.2).
 */
const CAMPAIGN_CREDITS = 10000;

/** A scenario file name: letters, digits, `_` and `-`, ending in `.map`. */
const SCENARIO_FILE_NAME = /^[A-Za-z0-9_-]+\.map$/i;

export interface MissionEntry {
    scenario: string;
    speed: number;
}

/**
 * The developer entry `?mission=<file>.map[&speed=N]`: undefined when the URL
 * has no `mission` parameter. A file name that is not a plain `.map` name is
 * refused (it reaches the map loader, which falls back to an HTTP fetch). A
 * speed that is not an integer from 0 to 6 takes the default 6.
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
    return {
        scenario,
        speed: Number.isInteger(speed) && speed >= 0 && speed <= 6 ? speed : MISSION_DEFAULT_SPEED,
    };
}

/**
 * Game options for a campaign game of `scenario`. No lobby slot: the player
 * house comes from the map's `[Basic] Player=` (GameFactory, SPEC-HSCN-10).
 */
export function createCampaignGameOpts(scenario: string, speed: number = MISSION_DEFAULT_SPEED): GameOpts {
    return {
        gameMode: CAMPAIGN_GAME_MODE_ID,
        gameSpeed: speed,
        credits: CAMPAIGN_CREDITS,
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
        campaign: { scenario },
    };
}
