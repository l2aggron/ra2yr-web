import { ObjectType } from "@/engine/type/ObjectType";
import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType } from "@/game/trigger/triggerHouse";
export class DestroyedAllBuildingsCondition extends TriggerCondition {
    private allDestroyed: boolean = false;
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
    check(context: any, events: any[]): boolean {
        if (this.allDestroyed) {
            return true;
        }
        // 0x71E940 c:657740-657776: no house of the value's HouseType sends the event to the last
        // step, which returns true (SPEC-TRIG-25).
        if (this.valueHouse === undefined) {
            return true;
        }
        // ceiling: fires only on a destroy event, so a house whose last counted building is sold or captured
        // never meets it; retail reads the counter whenever it polls (0x71E940). Upgrade path: a per-house
        // significant-building count updated on add/remove, read on every check.
        const hasDestroyedAll = events.some((event) => {
            if (event.type !== EventType.ObjectDestroy) {
                return false;
            }
            const target = event.target;
            const isTargetBuilding = target.isBuilding();
            const isTargetOwner = target.owner === this.valueHouse;
            return isTargetBuilding && isTargetOwner && !this.hasBuildingsLeft(target.owner, context.rules);
        });
        if (hasDestroyedAll) {
            this.allDestroyed = true;
        }
        return hasDestroyedAll;
    }
    /**
     * Retail reads the house counter OwnedBuildings (HouseClass+0x2F0, event 10 at 0x71E940 c:657755), which
     * skips a building whose type has Insignificant or DontScore (0x4FF700 c:216195-216260). A building whose
     * UndeploysInto unit (type+1032) has ResourceGatherer=yes (type+1516, read at c:649582) goes to the unit
     * counter +744 instead (0x4FF700 / 0x4FF550 c:216243-216250): YAREFN -> SMIN. A destroyed building is out
     * of the count already.
     * ceiling: the same branch also sends a building to the unit counter when its vtable slot +0x80 returns
     * true; that slot is unidentified and unported. Upgrade path: name the slot in the decompile and test it here.
     */
    private hasBuildingsLeft(owner: any, rules: any): boolean {
        for (const building of owner.buildings) {
            if (!building.isDestroyed && !building.rules.insignificant && !building.rules.dontScore &&
                !this.undeploysIntoGatherer(building, rules)) {
                return true;
            }
        }
        return false;
    }
    private undeploysIntoGatherer(building: any, rules: any): boolean {
        const undeploysInto: string = building.rules.undeploysInto;
        return !!undeploysInto && rules.hasObject(undeploysInto, ObjectType.Vehicle) &&
            rules.getObject(undeploysInto, ObjectType.Vehicle).resourceGatherer;
    }
    /** SPEC-NET-HASHCOV-8: the latch that holds once the house lost everything the condition counts. */
    getHashFields(out: number[]): void {
        out.push(this.allDestroyed ? 1 : 0);
    }
    debugGetFields(): Record<string, unknown> {
        return { allDestroyed: this.allDestroyed };
    }
}
