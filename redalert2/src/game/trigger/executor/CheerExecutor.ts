import { ObjectType } from '@/engine/type/ObjectType';
import { CheerTask } from '@/game/gameobject/task/CheerTask';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import { actionHouse, type TriggerHouses } from '@/game/trigger/triggerHouse';
/**
 * Action 113 "Cheer", P2 = an action house value: the idle infantry of the house that 0x6E45E0 names
 * cheer (0x6DD8B0 case 113, asm:1268976-1268981; SPEC-TRIG-64). No house (-1 included) does nothing.
 */
export class CheerExecutor extends TriggerExecutor {
    private houseId: number;
    constructor(action: any, trigger: any) {
        super(action, trigger);
        this.houseId = Number(action.params[1]);
    }
    execute(context: any, _targets: any[], houses: TriggerHouses<any>): void {
        const player = actionHouse(this.houseId, houses, context.getAllPlayers());
        if (!player) {
            return;
        }
        for (const infantry of player.getOwnedObjectsByType(ObjectType.Infantry)) {
            if (infantry.unitOrderTrait.isIdle()) {
                infantry.unitOrderTrait.addTask(new CheerTask());
            }
        }
    }
}
