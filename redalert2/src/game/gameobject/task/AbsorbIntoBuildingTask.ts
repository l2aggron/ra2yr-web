import { EnterBuildingTask } from "@/game/gameobject/task/EnterBuildingTask";
import { BuildStatus } from "@/game/gameobject/BuildStatus";

/**
 * Retail's absorption gate, `BuildingClass::ReceiveCommand(QueryCanEnter=15)`
 * @0x43C2D0 (`out/BuildingClass_ReceiveCommand_0x43C2D0.c`, case 0xf at :178),
 * in the order it tests. Each failing test answers negative:
 *
 *   1. the requester must be allied (:180, `IsAlliedWith`) - asked by the
 *      task's `isAllowed` and by the order, which have the game's alliances,
 *   2. the building must not be under construction (:184-187, mission 0x12)
 *      or selling (:188-191, mission 0x13); here `BuildStatus.BuildUp` and
 *      `BuildStatus.BuildDown`,
 *   3. `HasPower` (:212) - an unpowered or manually powered-down absorber
 *      refuses new entrants, though it keeps the ones it has,
 *   4. the requester's class must match the flag it comes in under (:216-221):
 *      a vehicle needs `UnitAbsorb`, an infantryman `InfantryAbsorb`,
 *   5. a mind-controller with live slaves is refused (:222-224),
 *   6. `NumPassengers + 1 <= Type->Passengers` (:227), and
 *   7. `requesterType->Size <= Type->SizeLimit` (:228-229).
 *
 * Between 2 and 3 retail also tests `+0x534` (:192), `0x65ADF0` (:195), a
 * `+0xCCE` mismatch between the two types (:200-206) and the entrant's
 * `+0xD6A` (:208); none of them is identified, and none is modelled.
 *
 * The warp test is the engine's own, as in EnterHospitalTask and
 * EnterTransportTask: a warped-out building is out of its house's power tally
 * (trait/PowerTrait.ts NotifyWarpChange), and the chain above has no term for
 * it. `TechnoClass_IsAbsorbAllowed_0x4598A0.c:7-11` answers off the two type
 * flags alone, which is the `absorbTrait` test.
 *
 * The last two are the transport keys applied to a building: `Passengers` is an
 * absolute head count (not a size budget), `SizeLimit` a per-entrant cap.
 */
export function canAbsorb(unit: any, building: any): boolean {
    const trait = building.absorbTrait;
    if (!trait || building.isDestroyed || building.warpedOutTrait?.isActive()) {
        return false;
    }
    if (building.buildStatus === BuildStatus.BuildUp || building.buildStatus === BuildStatus.BuildDown) {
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
    protected readonly playsEnterSound = true;
    /**
     * The door re-asks what the order asked once when it was issued: the
     * reactor may have changed hands, or the alliance broken, while the man
     * walked. Friendliness comes first, as in retail (@0x43C2D0:180).
     */
    isAllowed(e: any): boolean {
        return this.game.areFriendly(e, this.target) && canAbsorb(e, this.target);
    }
    onEnter(e: any): void {
        this.game.limboObject(e, {
            selected: false,
            controlGroup: this.game
                .getUnitSelection()
                .getOrCreateSelectionModel(e)
                .getControlGroupNumber(),
            // A passenger, as retail's AddPassenger makes him: he does not keep
            // his house alive, and on its defeat he passes to the civilians
            // (Game.updateDefeatedPlayers / removeAllPlayerAssets).
            inTransport: true,
        });
        this.target.absorbTrait.store(e);
        const powerTrait = this.target.owner.powerTrait;
        if (powerTrait?.tracks(this.target)) {
            powerTrait.updateFrom(this.target, "update", this.game);
        }
    }
}
