import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { TriggerExecutor } from '../TriggerExecutor';
import { actionHouse, type TriggerHouses } from '../triggerHouse';

export class DestroyNavalUnitsExecutor extends TriggerExecutor {
    execute(game: Game, _targets: unknown[], houses: TriggerHouses<Player>): void {
        const house = actionHouse(Number(this.action.params[1]), houses, game.getAllPlayers());
        if (!house) return;
        game.destroyHouseAssets(house, obj => !obj.isBuilding() && !!obj.rules.naval);
    }
}
