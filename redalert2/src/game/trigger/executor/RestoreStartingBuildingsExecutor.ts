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
            const occupants = game.map.getGroundObjectsOnTile(tile);
            const building = occupants.find((obj: any) => obj.isBuilding() && !obj.isDestroyed);
            if (building?.owner === house && building.name === name) {
                // 0x50D320 sends negative Strength. Use the normal heal notifications.
                const health = building.healthTrait;
                health.healBy(health.getMaxHitPoints(), undefined, game);
            } else {
                // LeaveRubble already ran owner removal and unspawn notifications in destroyObject.
                const rubble = occupants.find((obj: any) => obj.isBuilding() && obj.isDestroyed &&
                    obj.rules.leaveRubble && obj.owner === house && obj.name === name);
                if (rubble) {
                    game.map.tileOccupation.unoccupyTileRange(rubble.tile, rubble);
                    game.map.technosByTile.remove(rubble);
                    game.world.removeObject(rubble);
                }
                placeMapBuilding(game, house, name, tile);
            }
        }
    }
}
