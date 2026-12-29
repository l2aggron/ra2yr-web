import { SlotOccupation } from '@/gui/screen/mainMenu/lobby/component/viewmodel/lobby';
import { describe, expect, test } from 'bun:test';
import { PregameController } from '@/gui/screen/mainMenu/lobby/PregameController';
import { SlotType as NetSlotType } from '@/network/gameopt/SlotInfo';
import { StorageKey } from '@/LocalPrefs';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID, OBS_COUNTRY_ID, RANDOM_COLOR_ID, RANDOM_COUNTRY_ID, RANDOM_START_POS } from '@/game/gameopts/constants';

// Task yr-ai-team-alliance-missing, AC-3: the team the skirmish lobby shows on
// a bot's slot is the teamId Game.createInitialTeams receives. The skirmish
// screen starts the game with PregameController.getGameOpts() as is
// (SkirmishScreen.handleStartGame), so the controller's gameOpts ARE what Game
// is handed. Users choose teams through the slot's team dropdown
// (handleTeamSelect) and the previous lobby's bots (_r_lastBots, read back
// through parseSavedBots + sanitizeLastBotSettings when the lobby is built).
// Retail rulesmd [MultiplayerDialogSettings] has AlliesAllowed=no and the
// Battle mode's MPBattle.ini turns it on, so the base rules alone would wipe
// every team: the lobby must read the mode-merged settings.

const COUNTRIES = ['Americans', 'Alliance', 'French', 'Germans', 'British', 'Africans', 'Arabs', 'Confederation', 'Russians', 'YuriCountry'];
const COLORS = ['#ff0', '#f00', '#00f', '#0f0', '#f80', '#0ff', '#f0f', '#888'];

const BATTLE = 1;
const FREE_FOR_ALL = 2;

function makeLobby(maxSlots: number, countries = COUNTRIES) {
    const prefs = new Map<string, string>();
    const localPrefs = {
        getItem: (k: string) => prefs.get(k),
        setItem: (k: string, v: string) => { prefs.set(k, v); },
        removeItem: (k: string) => { prefs.delete(k); },
    };
    const rules: any = {
        // rulesmd.ini [MultiplayerDialogSettings] AlliesAllowed=no (retail base).
        mpDialogSettings: { alliesAllowed: false, mustAlly: false },
        getMultiplayerCountries: () => countries.map((name) => ({ name })),
        getMultiplayerColors: () => new Map(COLORS.map((hex, i) => [i, { asHexString: () => hex }])),
    };
    const gameModes: any = {
        getById: (id: number) => ({
            // ra2cd.mix mpmodescd.ini: 1 = MPBattle.ini (allies allowed), 2 = MPFreeForAllMD.ini (AlliesAllowed=no).
            mpDialogSettings: id === BATTLE ? { alliesAllowed: true } : { alliesAllowed: false },
        }),
    };
    const lobby: any = new PregameController({ get: (k: string) => k }, rules, {} as any, {} as any, gameModes, localPrefs as any, 'Player 1');
    lobby.gameOpts = {
        gameMode: BATTLE,
        maxSlots,
        humanPlayers: [{ name: 'Player 1', countryId: OBS_COUNTRY_ID, colorId: RANDOM_COLOR_ID, startPos: RANDOM_START_POS, teamId: NO_TEAM_ID }],
        aiPlayers: [undefined, ...[0, 1, 2].map(() => ({
            difficulty: AiDifficulty.Brutal, countryId: RANDOM_COUNTRY_ID, colorId: RANDOM_COLOR_ID, startPos: RANDOM_START_POS, teamId: NO_TEAM_ID,
        })), undefined, undefined, undefined, undefined],
    };
    lobby.slotsInfo = [
        { type: NetSlotType.Player, name: 'Player 1' },
        { type: NetSlotType.Ai, difficulty: AiDifficulty.Brutal },
        { type: NetSlotType.Ai, difficulty: AiDifficulty.Brutal },
        { type: NetSlotType.Ai, difficulty: AiDifficulty.Brutal },
        { type: NetSlotType.Closed }, { type: NetSlotType.Closed }, { type: NetSlotType.Closed }, { type: NetSlotType.Closed },
    ];
    return { lobby, prefs };
}

const teamsOf = (aiPlayers: any[]) => aiPlayers.slice(1, 4).map((ai) => ai?.teamId);

describe('lobby bot teams reach Game (yr-ai-team-alliance-missing AC-3)', () => {
    test('AC-3: the team dropdown on two bot slots is the teamId in the game options, team D on a 3-player map included', () => {
        const { lobby } = makeLobby(3);
        lobby.handleTeamSelect(3, 1);
        lobby.handleTeamSelect(3, 2);
        lobby.handleTeamSelect(0, 3);
        expect(teamsOf(lobby.getGameOpts().aiPlayers)).toEqual([3, 3, 0]);
        // The form shows the same thing it will hand over.
        expect(lobby.buildPlayerSlots().slice(1, 4).map((s: any) => s.team)).toEqual([3, 3, 0]);
    });

    test('AC-3: the saved bots of the last lobby come back with their teams in a Battle lobby', () => {
        const { lobby, prefs } = makeLobby(3);
        lobby.handleTeamSelect(3, 1);
        lobby.handleTeamSelect(3, 2);
        lobby.handleTeamSelect(0, 3);
        // The dropdown path saves through Serializer.serializeAiOpts (no custom bot).
        const saved = prefs.get(StorageKey.LastBots)!;
        expect(saved.startsWith('[')).toBe(false);
        const bots = lobby.parseSavedBots(saved);
        lobby.sanitizeLastBotSettings(bots, undefined, undefined, 3, lobby.getEffectiveMpDialogSettings(BATTLE), true);
        expect(teamsOf(bots)).toEqual([3, 3, 0]);
    });

    test('AC-3: a Free For All lobby (AlliesAllowed=no) clears the saved teams, so the lobby and Game agree there is no team', () => {
        const { lobby, prefs } = makeLobby(4);
        lobby.handleTeamSelect(0, 1);
        lobby.handleTeamSelect(0, 2);
        lobby.handleTeamSelect(1, 3);
        const bots = lobby.parseSavedBots(prefs.get(StorageKey.LastBots)!);
        lobby.sanitizeLastBotSettings(bots, undefined, undefined, 4, lobby.getEffectiveMpDialogSettings(FREE_FOR_ALL), true);
        expect(teamsOf(bots)).toEqual([NO_TEAM_ID, NO_TEAM_ID, NO_TEAM_ID]);
    });
});

for (const [mode, team] of [[BATTLE, 3], [FREE_FOR_ALL, NO_TEAM_ID]]) {
    test('new computer seats use the mode default in mode ' + mode, () => {
        const { lobby } = makeLobby(4);
        lobby.gameOpts.gameMode = mode;
        for (const index of [1, 2, 3]) {
            lobby.handleSlotChange(SlotOccupation.Closed, index);
            lobby.handleSlotChange(SlotOccupation.Occupied, index, AiDifficulty.Brutal);
        }
        expect(teamsOf(lobby.getGameOpts().aiPlayers)).toEqual([team, team, team]);
        expect(lobby.meetsMinimumTeams()).toBe(team === NO_TEAM_ID);
    });
}

test('Battle preserves saved no team and defaults missing teams to D', () => {
    const { lobby, prefs } = makeLobby(4);
    lobby.handleTeamSelect(NO_TEAM_ID, 1);
    const bots = lobby.parseSavedBots(prefs.get(StorageKey.LastBots)!);
    delete bots[2].teamId;
    lobby.sanitizeLastBotSettings(bots, undefined, undefined, 4, lobby.getEffectiveMpDialogSettings(BATTLE), true);
    expect(teamsOf(bots)).toEqual([NO_TEAM_ID, 3, NO_TEAM_ID]);
});

test('switching from Free For All to Battle sets computers to D and leaves the human unteamed', () => {
    const { lobby } = makeLobby(4);
    lobby.gameOpts.gameMode = FREE_FOR_ALL;
    lobby.mapList = { getByName: () => ({ fileName: 'test', maxSlots: 4, getFullMapTitle: () => 'test' }) };
    lobby.currentMapFile = { getBytes: () => new Uint8Array(), getSize: () => 0 };
    lobby.applyMapSelection({ mapName: 'test', gameMode: { id: BATTLE } });
    expect(teamsOf(lobby.getGameOpts().aiPlayers)).toEqual([3, 3, 3]);
    expect(lobby.getGameOpts().humanPlayers[0].teamId).toBe(NO_TEAM_ID);
});

test('AC-37 classic lobby replaces saved Yuri bots and keeps Russian bots', () => {
    const { lobby } = makeLobby(4, COUNTRIES.slice(0, -1));
    const bots = lobby.parseSavedBots(JSON.stringify([null, ...['YuriCountry', 'Russians'].map(name =>
        ({ d: AiDifficulty.Brutal, c: COUNTRIES.indexOf(name) }))]));
    lobby.sanitizeLastBotSettings(bots, undefined, undefined, 4, lobby.getEffectiveMpDialogSettings(BATTLE));
    expect(bots[1].countryId).toBe(RANDOM_COUNTRY_ID);
    expect(bots[2].countryId).toBe(8);
});

test('the host publishes each departure setting to guests', () => {
    const { lobby } = makeLobby(4);
    lobby.rules.audioVisual = { conditionRed: 0.25 };
    const changes: unknown[] = [];
    const form = lobby.createLobbyFormProps({
        onStateChange: () => changes.push([lobby.gameOpts.leaveRule, lobby.gameOpts.leaveVote]),
    });
    form.onChangeLeaveRule('weakest');
    form.onToggleLeaveVote(true);
    expect(changes).toEqual([['weakest', undefined], ['weakest', true]]);
    expect(lobby.createLobbyFormProps({})).toMatchObject({ leaveRule: 'weakest', leaveVote: true });
});
