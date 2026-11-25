import { Building, BuildStatus } from "@/game/gameobject/Building";
import { LocomotorType } from "@/game/type/LocomotorType";
import { MovementZone } from "@/game/type/MovementZone";
import { UnitRecycleEvent } from "@/game/event/UnitRecycleEvent";
import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
export class EnterRecyclerTask extends EnterBuildingTask {
    protected readonly playsEnterSound = true;
    isAllowed(e: any): boolean {
        return (e.rules.movementZone !== MovementZone.Fly &&
            e.rules.locomotor !== LocomotorType.Chrono &&
            !e.rules.engineer &&
            this.game.sellTrait.computeRefundValue(e) > 0 &&
            ((e.isInfantry() && this.target.rules.cloning) ||
                this.target.rules.grinding) &&
            !this.target.isDestroyed &&
            this.target.buildStatus === BuildStatus.Ready &&
            e.owner === this.target.owner);
    }
    onEnter(e: any): void {
        // Retail's Grinder (UnitClass 0x739EC0) pays and exits the riding parasite
        // before the vehicle's own teardown; see ParasiteableTrait.onConsumed.
        e.parasiteableTrait?.onConsumed(e, this.target.owner, this.game);
        this.game.sellTrait.sell(e);
        // A Grinder plays one pass of its SpecialAnim per unit fed in; the
        // Cloning Vats (the other user of this task) has no such anim.
        this.target.grinderTrait?.notifyUnitGround();
        this.game.events.dispatch(new UnitRecycleEvent(e));
    }
}
