import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType, NO_HOUSE_VALUE } from "@/game/trigger/triggerHouse";
import { isAgent } from "@/game/trigger/triggerRaise";
/**
 * Event 53 "Spy entering as house", P2 = a HouseType index. Retail 0x71E940 c:657575-657598: the value must not
 * be -1, its first house must exist (c:657581-657583), and the house the entering object shows, vtbl+208(a4, 1),
 * must be that house (by house index, c:657585). So -1 and a HouseType with no house are false (SPEC-TRIG-27,
 * SPEC-TRIG-63, -115). The raise of 53 comes from the cell entry of an agent (triggerRaise.ts `cellRaises`,
 * c:180438-180445); the check reads the agent's entry into a cell of the tag, the one game event of that raise.
 * An entry into a building raises no 53 (fork 8 of `trigger-cell-raise`).
 * ceiling: the body of vtbl+208 with the argument 1 was not read; the port takes the house of the disguise, and
 * the object's own house when it has none (`disguiseTrait.getDisguise`). Upgrade path: read the slot at +208.
 */
export class SpyEnteringAsHouseCondition extends TriggerCondition {
    private houseId: number;
    private valueHouse?: any;
    constructor(event: any, targets: any[]) {
        super(event, targets);
        this.houseId = Number(event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.valueHouse = this.houseId === NO_HOUSE_VALUE ? undefined : houseOfType(this.houseId, game.getAllPlayers());
    }
    check(_context: any, events: any[]): any[] {
        if (this.valueHouse === undefined) {
            return [];
        }
        return events
            .filter((event) => event.type === EventType.EnterTile &&
            this.targets.includes(event.target) &&
            event.source.zone !== ZoneType.Air &&
            isAgent(event.source) &&
            shownHouse(event.source) === this.valueHouse)
            .map((event) => event.target);
    }
}
/** The house an object shows: that of its disguise, else its own. */
function shownHouse(object: any): any {
    const disguise = object.disguiseTrait?.getDisguise();
    return disguise !== undefined ? disguise.owner : object.owner;
}
