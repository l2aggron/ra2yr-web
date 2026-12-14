import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType, ownedInfantryCount, ownedNavyCount, ownedUnitCount } from "@/game/trigger/triggerHouse";
/**
 * Event 56 "Destroyed Units, Land": HasOccured 0x71E940 (c:657765-657769) holds while the value house's unit count less
 * its naval count (+744 - +748) and its infantry count (+756) are both 0 or less, a level read at every walk
 * (SPEC-TRIG-119). Limbo counts; the unit count holds a building that undeploys into a gatherer (YAREFN) or whose type
 * IsVehicle (`ownedUnitCount`). It keeps no latch.
 * Its tag has the house flag (0x71F680), so the house pass raises it every 8th frame (SPEC-TRIG-99).
 */
export class DestroyedAllUnitsLandCondition extends TriggerCondition {
    private houseId: number;
    /** The first house of HouseType `houseId` (0x502D30), fixed at init; undefined when no house has it. */
    private valueHouse?: any;
    constructor(event: any, context: any) {
        super(event, context);
        this.houseId = Number(event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.valueHouse = houseOfType(this.houseId, game.getAllPlayers());
    }
    check(context: any, _events: any[]): boolean {
        // 0x71E940 c:657740-657776: no house of the value's HouseType sends the event to the last
        // step, which returns true (SPEC-TRIG-25).
        if (this.valueHouse === undefined) {
            return true;
        }
        return ownedUnitCount(this.valueHouse, context.rules) - ownedNavyCount(this.valueHouse) <= 0 &&
            ownedInfantryCount(this.valueHouse) <= 0;
    }
}
