import { GameApi, PlayerData, TechnoRules, Vector2 } from "../../../game-api";
import { getEnemyStartLocations, getPointTowardsOtherPoint } from "../map/map";
import { getDefaultPlacementLocation } from "./buildingRules";

export const getStaticDefencePlacement = (
    game: GameApi,
    playerData: PlayerData,
    technoRules: TechnoRules,
    minSpace: number = 2,
) => {
    // Prefer front towards enemy.
    const { startLocation, name: currentName } = playerData;
    // Create a list of positions that point roughly towards hostile player start locatoins.
    const candidates = getEnemyStartLocations(game, currentName).map((enemyStart) =>
        getPointTowardsOtherPoint(game, startLocation, enemyStart, 4, 16, 1.5),
    );
    if (candidates.length === 0) {
        return undefined;
    }
    const selectedLocation = candidates[Math.floor(game.generateRandom() * candidates.length)];
    return getDefaultPlacementLocation(game, playerData, selectedLocation, technoRules, false, minSpace);
};
