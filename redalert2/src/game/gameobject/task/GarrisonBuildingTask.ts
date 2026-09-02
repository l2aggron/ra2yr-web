import { BuildingGarrisonEvent } from "@/game/event/BuildingGarrisonEvent";
import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
export class GarrisonBuildingTask extends EnterBuildingTask {
    isAllowed(e: any): boolean {
        return (!this.target.isDestroyed &&
            !!this.target.garrisonTrait?.canBeOccupied() &&
            this.target.garrisonTrait.units.length <
                this.target.garrisonTrait.maxOccupants &&
            !(this.target.garrisonTrait.units.length &&
                this.target.garrisonTrait.units[0].owner !== e.owner) &&
            (this.target.owner.isNeutral || this.game.areFriendly(e, this.target)) &&
            !e.mindControllableTrait?.isActive());
    }
    onEnter(e: any): void {
        this.game.limboObject(e, {
            selected: false,
            controlGroup: this.game
                .getUnitSelection()
                .getOrCreateSelectionModel(e)
                .getControlGroupNumber(),
        });
        let t = this.target.garrisonTrait;
        // Occupying a neutral (civilian) building claims it; entering an
        // own/allied garrisonable like a Battle Bunker must not.
        if (!t.units.length && this.target.owner.isNeutral) {
            e.owner.buildingsCaptured++;
            this.game.changeObjectOwner(this.target, e.owner);
            this.game.events.dispatch(new BuildingGarrisonEvent(this.target));
        }
        t.units.push(e);
        t.updateOccupantWeapons(this.game);
    }
}
