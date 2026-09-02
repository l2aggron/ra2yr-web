import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";

/**
 * Retail's absorption gate, `BuildingClass::ReceiveCommand(QueryCanEnter=15)`
 * @0x43C2D0, in the order it tests. Each failing test answers negative:
 *
 *   1. the requester must be allied (handled by the order, which also owns the
 *      neutral/hostile cases),
 *   2. the building must not be selling or still under construction,
 *   3. `HasPower` - an unpowered or manually powered-down absorber refuses new
 *      entrants, though it keeps the ones it has,
 *   4. the requester's class must match the flag it comes in under: a vehicle
 *      needs `UnitAbsorb`, an infantryman `InfantryAbsorb`,
 *   5. a mind-controller with live slaves is refused,
 *   6. `NumPassengers + 1 <= Type->Passengers`, and
 *   7. `requesterType->Size <= Type->SizeLimit`.
 *
 * The last two are the transport keys applied to a building: `Passengers` is an
 * absolute head count (not a size budget), `SizeLimit` a per-entrant cap.
 */
export function canAbsorb(unit: any, building: any): boolean {
    const trait = building.absorbTrait;
    if (!trait || building.isDestroyed) {
        return false;
    }
    const rules = building.rules;
    if (building.poweredTrait && !building.poweredTrait.isTurnedOn()) {
        return false;
    }
    if (unit.isInfantry() ? !rules.infantryAbsorb : !(unit.isVehicle() && rules.unitAbsorb)) {
        return false;
    }
    if (unit.mindControllerTrait?.isActive()) {
        return false;
    }
    return trait.units.length + 1 <= rules.passengers &&
        unit.rules.size <= rules.sizeLimit;
}

/**
 * Absorption is a limbo, not a garrison: no radio link, no occupy weapon, and
 * the building's occupant count stays 0. The only visible consequence is the
 * house's power output, which `PowerTrait` recomputes off the passenger count.
 */
export class AbsorbIntoBuildingTask extends EnterBuildingTask {
    isAllowed(e: any): boolean {
        return canAbsorb(e, this.target);
    }
    onEnter(e: any): void {
        this.game.limboObject(e, {
            selected: false,
            controlGroup: this.game
                .getUnitSelection()
                .getOrCreateSelectionModel(e)
                .getControlGroupNumber(),
        });
        this.target.absorbTrait.store(e);
        if (this.target.rules.power > 0) {
            this.target.owner.powerTrait?.updateFrom(this.target, "update", this.game);
        }
    }
}
