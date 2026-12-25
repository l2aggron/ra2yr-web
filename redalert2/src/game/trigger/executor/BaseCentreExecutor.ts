import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { TriggerExecutor } from '../TriggerExecutor';
import type { TriggerHouses } from '../triggerHouse';

export class SetBaseCentreExecutor extends TriggerExecutor {
    execute(game: Game, _targets: any[], houses: TriggerHouses<Player>): void {
        const tile = game.map.getTileAtWaypoint(this.action.params[6]);
        if (houses.house && tile) game.houseProduction?.setCentre(houses.house, tile);
    }
}

export class ClearBaseCentreExecutor extends TriggerExecutor {
    execute(game: Game, _targets: any[], houses: TriggerHouses<Player>): void {
        if (houses.house) game.houseProduction?.setCentre(houses.house);
    }
}
