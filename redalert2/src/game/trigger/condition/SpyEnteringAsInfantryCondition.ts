import { EventType } from "@/game/event/EventType";
import { ObjectType } from "@/engine/type/ObjectType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { NO_HOUSE_VALUE } from "@/game/trigger/triggerHouse";
import { isAgent } from "@/game/trigger/triggerRaise";
/**
 * Event 54 "Spy entering as infantry", P2 = an InfantryType index. Retail 0x71E940 c:657599-657614: the type the
 * entering object shows, vtbl+204(a4, 1), must be an InfantryType (WhatAmI 16), the value must not be -1, and the
 * type's index must be the value (SPEC-TRIG-115). The raise of 54 comes from the cell entry of an agent
 * (triggerRaise.ts `cellRaises`, c:180438-180445); the check reads the agent's entry into a cell of the tag, the one
 * game event of that raise. An entry into a building raises no 54 (fork 8 of `trigger-cell-raise`).
 * ceiling: the body of vtbl+204 with the argument 1 was not read; the port takes the type of the disguise, and the
 * object's own type when it has none (`disguiseTrait.getDisguise`). Upgrade path: read the slot at +204.
 */
export class SpyEnteringAsInfantryCondition extends TriggerCondition {
    private infantryIdx: number;
    constructor(event: any, targets: any[]) {
        super(event, targets);
        this.infantryIdx = Number(event.params[1]);
    }
    check(_context: any, events: any[]): any[] {
        if (this.infantryIdx === NO_HOUSE_VALUE) {
            return [];
        }
        return events
            .filter((event) => {
            if (event.type !== EventType.EnterTile || !this.targets.includes(event.target) ||
                event.source.zone === ZoneType.Air || !isAgent(event.source)) {
                return false;
            }
            const type = shownType(event.source);
            return type?.type === ObjectType.Infantry && type.index === this.infantryIdx;
        })
            .map((event) => event.target);
    }
}
/** The type an object shows: that of its disguise, else its own. */
function shownType(object: any): any {
    const disguise = object.disguiseTrait?.getDisguise();
    return disguise !== undefined ? disguise.rules : object.rules;
}
