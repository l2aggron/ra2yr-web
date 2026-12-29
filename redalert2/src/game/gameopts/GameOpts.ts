export function isHumanPlayerInfo(info: any): boolean {
    return "name" in info;
}
export enum AiDifficulty {
    Brutal = 0,
    Medium = 1,
    Easy = 2,
    MediumSea = 3,
    Normal = 4,
    Custom = 5,
}
export interface HumanPlayerInfo {
    name: string;
    countryId: number;
    colorId: number;
    startPos: number;
    teamId: number;
}
export interface AiPlayerInfo {
    difficulty: AiDifficulty;
    customBotId?: string;
    countryId: number;
    colorId: number;
    startPos: number;
    teamId: number;
}
/**
 * A single-player campaign game (retail GameMode 0). Its players come from the
 * scenario's houses, not from lobby slots (SPEC-HSCN-10..13).
 */
export interface CampaignOpts {
    campaignId?: string;
    /** Set global slots (0..49) on entry, also used when replaying a loss. */
    carryOver?: { globals: number[] };
    /** The scenario file name, e.g. `sov06lmd.map`. */
    scenario: string;
    /** The campaign slider, retail scenario+0x60C: 0 Easy, 1 Normal, 2 Hard (SPEC-HSCN-38). */
    difficulty: CampaignDifficulty;
}
export type CampaignDifficulty = 0 | 1 | 2;
export const leaveRules = ['classic', 'strongest', 'weakest', 'noBuild'] as const;
export type LeaveRule = typeof leaveRules[number];

export interface GameOpts {
    leaveRule?: LeaveRule;
    leaveVote?: boolean;
    gameMode: number;
    gameSpeed: number;
    credits: number;
    unitCount: number;
    shortGame: boolean;
    superWeapons: boolean;
    buildOffAlly: boolean;
    mcvRepacks: boolean;
    cratesAppear: boolean;
    hostTeams?: boolean;
    destroyableBridges: boolean;
    multiEngineer: boolean;
    noDogEngiKills: boolean;
    mapName: string;
    mapTitle: string;
    mapDigest: string;
    mapSizeBytes: number;
    maxSlots: number;
    mapOfficial: boolean;
    humanPlayers: HumanPlayerInfo[];
    aiPlayers: (AiPlayerInfo | undefined)[];
    unknown?: string;
    /** Set for a campaign game; absent for a skirmish or a network game. */
    campaign?: CampaignOpts;
}
