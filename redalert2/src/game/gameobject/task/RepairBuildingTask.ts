import { Mission } from "@/game/type/Mission";
import { BuildingRepairFullEvent } from "@/game/event/BuildingRepairFullEvent";
import { BridgeRepairEvent } from "@/game/event/BridgeRepairEvent";
import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { RadarTrait } from "@/game/trait/RadarTrait";
import { RadarEventType } from "@/game/rules/general/RadarRules";
export class RepairBuildingTask extends EnterBuildingTask {
    /** Retail Capture: an engineer enters to repair (the stock [Capture] comment: engineer entry logic). */
    getMission(): Mission {
        return Mission.Capture;
    }
    isAllowed(e: any): boolean {
        return this.target.cabHutTrait
            ? !!this.target.cabHutTrait.findClosestBridgeBounds()
            : e.rules.engineer &&
                !this.target.isDestroyed &&
                this.target.rules.repairable &&
                this.target.healthTrait.health < 100 &&
                ((!this.target.owner.isCombatant() &&
                    !!this.target.garrisonTrait) ||
                    this.game.areFriendly(e, this.target));
    }
    onEnter(e: any): void {
        this.game.unspawnObject(e);
        if (this.target.cabHutTrait) {
            this.target.cabHutTrait.repairBridge(this.game, e.owner);
            this.game.events.dispatch(new BridgeRepairEvent(e.owner, this.target.centerTile));
            // Retail (c:237530-237538): radar event 14 at the engineer's cell, which is the hut's cell.
            this.game.traits.get(RadarTrait).addEventForPlayer(RadarEventType.BridgeRepaired, e.owner, this.target.tile, this.game, true);
        }
        else {
            this.target.healthTrait.healToFull(e, this.game);
            this.game.events.dispatch(new BuildingRepairFullEvent(this.target, e.owner));
        }
    }
}
