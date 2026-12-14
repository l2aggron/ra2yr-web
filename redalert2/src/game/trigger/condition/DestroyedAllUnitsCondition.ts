import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { activeUnitInfantryCount, houseOfType } from "@/game/trigger/triggerHouse";
/**
 * Event 9 "Destroyed, Units, All": HasOccured 0x71E940 (c:657750-657753) holds while the Active unit total (+21860) and
 * the Active infantry total (+21880) of the value house are both 0 or less, a level read at every walk
 * (SPEC-TRIG-119). Aircraft are not read; a unit or infantryman in limbo is not on the map and does not count, a
 * vehicle in a Tank Bunker does; DontScore is the only type test (`activeUnitInfantryCount`). It keeps no latch.
 * Its tag has the house flag (0x71F680), so the house pass raises it every 8th frame (SPEC-TRIG-99).
 */
export class DestroyedAllUnitsCondition extends TriggerCondition {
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
        return activeUnitInfantryCount(this.valueHouse, context.rules) <= 0;
    }
}
