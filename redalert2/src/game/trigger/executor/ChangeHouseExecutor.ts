import { GameObject } from '@/game/gameobject/GameObject';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import { actionHouse, type TriggerHouses } from '@/game/trigger/triggerHouse';
/**
 * Action 14 "Change house", P2 = an action house value: the attached objects go to the house that
 * 0x6E45E0 names (inlined in 0x6E0AA0, c:611262-611290; SPEC-TRIG-64). No house changes nothing.
 */
export class ChangeHouseExecutor extends TriggerExecutor {
    private readonly houseId: number;
    constructor(action: any, context: any) {
        super(action, context);
        this.houseId = Number(action.params[1]);
    }
    execute(game: any, objects: any[], houses: TriggerHouses<any>): void {
        const targetPlayer = actionHouse(this.houseId, houses, game.getAllPlayers());
        if (targetPlayer) {
            for (const obj of objects) {
                if (obj instanceof GameObject && obj.isSpawned) {
                    game.changeObjectOwner(obj, targetPlayer);
                }
            }
        }
    }
}
