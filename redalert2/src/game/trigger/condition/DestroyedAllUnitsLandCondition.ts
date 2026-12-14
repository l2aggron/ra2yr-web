import { ObjectType } from "@/engine/type/ObjectType";
import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType } from "@/game/trigger/triggerHouse";
export class DestroyedAllUnitsLandCondition extends TriggerCondition {
    private allDestroyed: boolean;
    private houseId: number;
    /** The first house of HouseType `houseId` (0x502D30), fixed at init; undefined when no house has it. */
    private valueHouse?: any;
    constructor(event: any, context: any) {
        super(event, context);
        this.allDestroyed = false;
        this.houseId = Number(event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.valueHouse = houseOfType(this.houseId, game.getAllPlayers());
    }
    check(_context: any, eventList: any[]): boolean {
        if (this.allDestroyed) {
            return true;
        }
        // 0x71E940 c:657740-657776: no house of the value's HouseType sends the event to the last
        // step, which returns true (SPEC-TRIG-25).
        if (this.valueHouse === undefined) {
            return true;
        }
        const hasDestroyedAll = eventList.some((event) => {
            if (event.type !== EventType.ObjectDestroy) {
                return false;
            }
            const target = event.target;
            if (!target.isUnit() || target.owner !== this.valueHouse) {
                return false;
            }
            return !this.hasLandUnitsLeft(target.owner);
        });
        if (hasDestroyedAll) {
            this.allDestroyed = true;
        }
        return hasDestroyedAll;
    }
    private hasLandUnitsLeft(owner: any): boolean {
        for (const type of [ObjectType.Vehicle, ObjectType.Infantry]) {
            const units = owner.getOwnedObjectsByType(type, true).filter((unit: any) => !unit.rules.naval);
            if (units.length > 0) {
                return true;
            }
        }
        return false;
    }
    /** SPEC-NET-HASHCOV-8: the latch that holds once the house lost everything the condition counts. */
    getHashFields(out: number[]): void {
        out.push(this.allDestroyed ? 1 : 0);
    }
    debugGetFields(): Record<string, unknown> {
        return { allDestroyed: this.allDestroyed };
    }
}
