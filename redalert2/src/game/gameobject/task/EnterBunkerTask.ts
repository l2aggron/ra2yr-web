import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { SpeedType } from "@/game/type/SpeedType";

/**
 * Retail's Tank Bunker gate @0x70FB50, the only reader of `Bunkerable` in the
 * exe, called by FootClass::EnterTankBunker @0x4DFF40. It returns false at the
 * first failing condition, in this order: Bunkerable, Turret, an armed turret
 * weapon, SpeedType != Hover, no parasite riding the vehicle.
 *
 * The bunker side is retail's search: it walks `Owner->Bunkers` only, so an
 * ally's bunker is never a candidate, and skips one that already holds a tank
 * or has an entrant on its radio link.
 */
export function canEnterBunker(unit: any, building: any): boolean {
    return !!building.tankBunkerTrait &&
        !building.isDestroyed &&
        !building.tankBunkerTrait.isOccupied() &&
        // Own house only - allies are not in Owner->Bunkers.
        unit.owner === building.owner &&
        unit.rules.bunkerable &&
        unit.rules.turret &&
        !!unit.rules.primary &&
        unit.rules.speedType !== SpeedType.Hover &&
        !unit.parasiteableTrait?.isInfested();
}

export class EnterBunkerTask extends EnterBuildingTask {
    isAllowed(e: any): boolean {
        return canEnterBunker(e, this.target);
    }
    onEnter(e: any): void {
        this.game.limboObject(e, {
            // Retail keeps the dug-in tank drawn between the bunker's halves.
            keepRendered: true,
            selected: false,
            controlGroup: this.game
                .getUnitSelection()
                .getOrCreateSelectionModel(e)
                .getControlGroupNumber(),
        });
        this.target.tankBunkerTrait.store(e, this.game);
    }
}
