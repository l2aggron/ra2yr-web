import type { Game } from '../Game';
import type { Player } from '../Player';
import { AiDifficulty } from '../gameopts/GameOpts';
import { isHumanControlled } from './isHumanControlled';

export function isQuietAi(house: { quietAi?: boolean }, game: { isCampaign?: boolean }): boolean {
    return !game.isCampaign && !!house.quietAi;
}

export function isRetailAiHouse(house: Player, game: Pick<Game, 'isCampaign'>): boolean {
    if (house.isNeutral || isHumanControlled(house, game.isCampaign)) return false;
    if (game.isCampaign) return true;
    return !isQuietAi(house, game) && !house.isObserver && house.customBotId === undefined &&
        [AiDifficulty.Easy, AiDifficulty.Normal, AiDifficulty.Brutal].includes(house.aiDifficulty);
}
