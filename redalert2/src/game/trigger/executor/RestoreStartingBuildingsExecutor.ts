import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { TriggerExecutor } from '../TriggerExecutor';
import { actionHouse, type TriggerHouses } from '../triggerHouse';
import { placeMapBuilding } from '../placeMapBuilding';

export class RestoreStartingBuildingsExecutor extends TriggerExecutor {
    execute(game: Game, _targets: unknown[], houses: TriggerHouses<Player>): void {
        const house = actionHouse(Number(this.action.params[1]), houses, game.getAllPlayers());
        if (!house) return;
        const lines = game.startingBuildings.get(house) ?? [];
        for (let i = lines.length - 1; i >= 0; i--) {
            const { name, rx, ry } = lines[i];
            const tile = game.map.tiles.getByMapCoords(rx, ry);
            if (!tile) continue;
            const building = game.map.getGroundObjectsOnTile(tile).find((obj: any) => obj.isBuilding());
            if (building?.owner === house && building.name === name) {
                // 0x50D320 sends negative Strength. Use the normal heal notifications.
                const health = building.healthTrait;
                health.healBy(health.getMaxHitPoints(), undefined, game);
            } else {
                placeMapBuilding(game, house, name, tile);
            }
        }
    }
}
