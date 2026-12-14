import { ObjectType } from "@/engine/type/ObjectType";
import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType } from "@/game/trigger/triggerHouse";
export class DestroyedAllUnitsNavalCondition extends TriggerCondition {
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
    check(event: any, events: any[]): boolean {
        if (this.allDestroyed) {
            return true;
        }
        // 0x71E940 c:657740-657776: no house of the value's HouseType sends the event to the last
        // step, which returns true (SPEC-TRIG-25).
        if (this.valueHouse === undefined) {
            return true;
        }
        const hasDestroyedAll = events.some((event) => {
            if (event.type !== EventType.ObjectDestroy) {
                return false;
            }
            const target = event.target;
            if (!target.isVehicle() || target.owner !== this.valueHouse) {
                return false;
            }
            const remainingNavalUnits = target.owner
                .getOwnedObjectsByType(ObjectType.Vehicle, true)
                .filter((unit) => unit.rules.naval).length;
            return remainingNavalUnits === 0;
        });
        if (hasDestroyedAll) {
            this.allDestroyed = true;
        }
        return hasDestroyedAll;
    }
    /** SPEC-NET-HASHCOV-8: the latch that holds once the house lost everything the condition counts. */
    getHashFields(out: number[]): void {
        out.push(this.allDestroyed ? 1 : 0);
    }
    debugGetFields(): Record<string, unknown> {
        return { allDestroyed: this.allDestroyed };
    }
}
