import type { GameOpts } from './GameOpts';
import { NO_TEAM_ID, OBS_COUNTRY_ID } from './constants';

/** At least two sides: a match where every playing seat is on one team is over at its first check. */
export function meetsMinimumTeams(gameOpts: Pick<GameOpts, 'humanPlayers' | 'aiPlayers'>): boolean {
    const players = [...gameOpts.humanPlayers, ...gameOpts.aiPlayers]
        .filter((player) => player && player.countryId !== OBS_COUNTRY_ID);
    if (!players.length) {
        return false;
    }
    const firstTeamId = players[0]!.teamId;
    return firstTeamId === NO_TEAM_ID || players.some((player) => player!.teamId !== firstTeamId);
}
