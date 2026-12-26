import { BuildingGarrisonEvent } from "@/game/event/BuildingGarrisonEvent";
import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { ObjectType } from "@/engine/type/ObjectType";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { HealthLevel } from "@/game/gameobject/unit/HealthLevel";
import type { TeamMember } from "@/game/team/Team";

export class GarrisonBuildingTask extends EnterBuildingTask {
    /** Script lines 63 and 64, 0x457CE0 (asm:152209-152300). */
    canOccupyForScript(unit: TeamMember): boolean {
        const b = this.target;
        // ceiling: no assault task for an Assaulter entering an enemy garrison.
        if (unit.type !== ObjectType.Infantry || !unit.rules.occupier || !b.rules.canBeOccupied ||
            b.buildStatus !== BuildStatus.Ready || b.warpedOutTrait?.isActive() ||
            b.healthTrait.level === HealthLevel.Red || !(b.owner === unit.owner || b.owner.isNeutral)) return false;
        const center = b.position.getMapPosition();
        if (!center) return false;
        const tile = this.game.map.tiles.getByMapCoords(Math.trunc(center.x / 256), Math.trunc(center.y / 256));
        return !!tile && this.game.map.isWithinBounds(tile) && this.isAllowed(unit);
    }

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
        if (!t.units.length && this.target.owner.isNeutral && this.target.owner !== e.owner) {
            e.owner.buildingsCaptured++;
            this.game.changeObjectOwner(this.target, e.owner);
            this.game.events.dispatch(new BuildingGarrisonEvent(this.target));
        }
        t.units.push(e);
        t.updateOccupantWeapons(this.game);
    }
}
