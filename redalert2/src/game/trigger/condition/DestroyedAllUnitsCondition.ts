import { ObjectType } from "@/engine/type/ObjectType";
import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
export class DestroyedAllUnitsCondition extends TriggerCondition {
    private allDestroyed: boolean;
    private houseId: number;
    constructor(event: any, trigger: any) {
        super(event, trigger);
        this.allDestroyed = false;
        this.houseId = Number(event.params[1]);
    }
    check(_context: any, events: any[]): boolean {
        if (this.allDestroyed) {
            return true;
        }
        const hasDestroyedAll = events.some((event) => {
            if (event.type !== EventType.ObjectDestroy) {
                return false;
            }
            const target = event.target;
            if (!target.isUnit() || target.owner?.country?.id !== this.houseId) {
                return false;
            }
            return !this.hasUnitsLeft(target.owner);
        });
        if (hasDestroyedAll) {
            this.allDestroyed = true;
        }
        return hasDestroyedAll;
    }
    private hasUnitsLeft(owner: any): boolean {
        const unitTypes = [
            ObjectType.Aircraft,
            ObjectType.Vehicle,
            ObjectType.Infantry,
        ];
        for (const type of unitTypes) {
            if (owner.getOwnedObjectsByType(type, true).length) {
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
