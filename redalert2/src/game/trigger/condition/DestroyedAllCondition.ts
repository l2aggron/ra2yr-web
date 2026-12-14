import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { activeUnitInfantryCount, houseOfType, ownedBuildingCount } from "@/game/trigger/triggerHouse";
/**
 * Event 11 "Destroyed, All": HasOccured 0x71E940 (c:657756-657759) holds while the value house's OwnedBuildings (+752),
 * Active unit total (+21860) and Active infantry total (+21880) are all 0 or less, a level read at every walk
 * (SPEC-TRIG-119): the building count of event 10 and the unit count of event 9. Aircraft are not read. It keeps no
 * latch.
 * Its tag has the house flag (0x71F680), so the house pass raises it every 8th frame (SPEC-TRIG-99).
 */
export class DestroyedAllCondition extends TriggerCondition {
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
        return ownedBuildingCount(this.valueHouse, context.rules) <= 0 &&
            activeUnitInfantryCount(this.valueHouse, context.rules) <= 0;
    }
}
