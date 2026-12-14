import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType, ownedBuildingCount } from "@/game/trigger/triggerHouse";
/**
 * Event 10 "Destroyed, Buildings, All": HasOccured 0x71E940 (c:657754-657755) reads OwnedBuildings (house+752) of the
 * value house and holds while it is 0 or less, a level read at every walk (SPEC-TRIG-119, SPEC-TRIG-51). The count
 * skips Insignificant and DontScore types and the buildings that count as units: a gatherer undeploy (YAREFN -> SMIN)
 * and a 1x1 undeploy (`ownedBuildingCount`). It keeps no latch: a house that gets a building back makes it false.
 * ceiling: the walk runs once per tick (SPEC-TRIG-90), so the event can hold up to 7 ticks before retail's pass of the
 * house list every 8th frame; row 1.4b-2c-2 moves it onto that pass.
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
