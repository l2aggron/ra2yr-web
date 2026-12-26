import { GameObject } from '@/game/gameobject/GameObject';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class SellBuildingExecutor extends TriggerExecutor {
    execute(trigger: any, targets: GameObject[]): void {
        for (const target of targets) {
            if (target instanceof GameObject &&
                target.isBuilding() &&
                !target.isDestroyed) {
                // all01umd action 60 sells YAPPET even though its map price is zero.
                // ceiling: inferred from the replacement node. Trace other sale paths
                // before extending zero-refund sales beyond campaign action 60.
                trigger.sellTrait.sell(target, trigger.isCampaign);
            }
        }
    }
}
