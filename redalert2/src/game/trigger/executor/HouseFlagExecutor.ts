import { TriggerActionType } from '@/data/map/trigger/TriggerActionType';
import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import { actionHouse, type TriggerHouses } from '@/game/trigger/triggerHouse';

export class HouseFlagExecutor extends TriggerExecutor {
    execute(game: Game, _targets: unknown[], houses: TriggerHouses<Player>): void {
        const target = actionHouse(Number(this.action.params[1]), houses, game.getAllPlayers());
        if (!target) return;
        if (this.action.type === TriggerActionType.ProductionBegins) {
            target.productionBegun = true;
        } else {
            target.aiTriggersActive = this.action.type === TriggerActionType.AITriggersBegin;
        }
    }
}
