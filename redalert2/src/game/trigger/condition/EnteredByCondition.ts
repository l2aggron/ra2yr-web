import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { entryHouseHolds, houseOfType } from "@/game/trigger/triggerHouse";
/**
 * Event 1 "Entered by", P2 = a HouseType index or -1. Retail 0x71E940 c:657550-657573: -1 takes any
 * house; otherwise the first house of that type must exist and own the entering object (SPEC-TRIG-27,
 * SPEC-TRIG-63). The owner is the event house that action value 8997 reads (SPEC-TRIG-65).
 */
export class EnteredByCondition extends TriggerCondition {
    private houseId: number;
    private valueHouse?: any;
    constructor(event: any, targets: any) {
        super(event, targets);
        this.houseId = Number(this.event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.valueHouse = houseOfType(this.houseId, game.getAllPlayers());
    }
    check(_context: any, events: any[]): any[] {
        return this.matching(events).map((event) => event.target);
    }
    /** The owner of the object of the last event that holds, or undefined (retail TEvent+0x54, c:657568). */
    getEventHouse(events: any[]): any {
        const matching = this.matching(events);
        return matching[matching.length - 1]?.source.owner;
    }
    private matching(events: any[]): any[] {
        return events.filter((event) => (event.type === EventType.EnterObject ||
            event.type === EventType.EnterTile) &&
            this.targets.includes(event.target) &&
            (event.type !== EventType.EnterTile ||
                event.source.zone !== ZoneType.Air) &&
            entryHouseHolds(this.houseId, this.valueHouse, event.source.owner));
    }
}
