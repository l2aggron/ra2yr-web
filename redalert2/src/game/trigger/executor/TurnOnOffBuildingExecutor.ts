import { GameObject } from '@/game/gameobject/GameObject';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
export class TurnOnOffBuildingExecutor extends TriggerExecutor {
    private turnOn: boolean;
    constructor(action: any, context: any, turnOn: boolean) {
        super(action, context);
        this.turnOn = turnOn;
    }
    execute(game: any, targets: GameObject[]): void {
        for (const target of targets) {
            if (target instanceof GameObject && target.isBuilding()) {
                target.poweredTrait?.setTurnedOn(this.turnOn);
                // Both GetPowerOutput and GetPowerDrain gate on the building's
                // own HasPower, so the house's totals move with the switch.
                if (target.poweredTrait && (target as any).rules.power) {
                    (target as any).owner.powerTrait?.updateFrom(target, "update", game);
                }
            }
        }
    }
}
