import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import { actionHouse, type TriggerHouses } from '@/game/trigger/triggerHouse';
import { Game } from '@/game/Game';
import { Player } from '@/game/Player';
/**
 * Action 9 "Fire sale", P2 = an action house value: the house of 0x6E45E0 sells every building
 * (0x6DD8B0 case 9, asm:1267561; SPEC-TRIG-64). No house (-1, or 8997 before an entry event) sells nothing.
 */
export class FireSaleExecutor extends TriggerExecutor {
    private readonly houseId: number;
    constructor(action: any, game: Game) {
        super(action, game);
        this.houseId = Number(action.params[1]);
    }
    execute(game: Game, _targets: any[], houses: TriggerHouses<Player>): void {
        const targetPlayer = actionHouse(this.houseId, houses, game.getAllPlayers());
        if (targetPlayer) {
            for (const building of targetPlayer.buildings) {
                game.sellTrait.sell(building);
            }
        }
    }
}
