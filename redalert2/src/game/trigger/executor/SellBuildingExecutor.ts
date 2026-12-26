import { GameObject } from '@/game/gameobject/GameObject';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class SellBuildingExecutor extends TriggerExecutor {
    execute(trigger: any, targets: GameObject[]): void {
        for (const target of targets) {
            if (target instanceof GameObject &&
                target.isBuilding() &&
                !target.isDestroyed) {
                // Action 60 calls 0x447110 with 1 (c:610297-610314, 61288-61343).
                // Retail checks +0x6E9, mission 19 and +0x6DF. It ignores price and game mode.
                // ceiling: only campaign action 60 permits a zero refund in the port.
                // ceiling: the port lacks the already-selling and no-buildup-shape checks.
                // ceiling: SellTrait rejects Unsellable buildings. Retail action 60 does not.
                trigger.sellTrait.sell(target, trigger.isCampaign);
            }
        }
    }
}
