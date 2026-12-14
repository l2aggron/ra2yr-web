import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType, ownedBuildingCount } from "@/game/trigger/triggerHouse";
/**
 * Event 10 "Destroyed, Buildings, All": HasOccured 0x71E940 (c:657754-657755) reads OwnedBuildings (house+752) of the
 * value house and holds while it is 0 or less, a level read at every walk (SPEC-TRIG-119, SPEC-TRIG-51). The count
 * skips Insignificant and DontScore types and the buildings that count as units: a gatherer undeploy (YAREFN -> SMIN)
 * and a 1x1 undeploy (`ownedBuildingCount`). It keeps no latch: a house that gets a building back makes it false.
 * Its tag has the house flag (0x71F680), so the house pass raises it every 8th frame (SPEC-TRIG-99).
 */
export class DestroyedAllBuildingsCondition extends TriggerCondition {
    private houseId: number;
    /** The first house of HouseType `houseId` (0x502D30), fixed at init; undefined when no house has it. */
    private valueHouse?: any;
    constructor(event: any, trigger: any) {
        super(event, trigger);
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
        return ownedBuildingCount(this.valueHouse, context.rules) <= 0;
    }
}
