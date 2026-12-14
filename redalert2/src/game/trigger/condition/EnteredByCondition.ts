import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { TriggerEventType } from "@/data/map/trigger/TriggerEventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { entryHouseHolds, houseOfType } from "@/game/trigger/triggerHouse";
import { OVERFLIGHT } from "@/game/trigger/triggerRaise";
/**
 * Event 1 "Entered by" and event 59 "Entered or overflown by", P2 = a HouseType index or -1. Retail 0x71E940
 * c:657550-657573, one case for both: -1 takes any house; otherwise the first house of that type must exist and own
 * the entering object (SPEC-TRIG-27, SPEC-TRIG-63). When it holds, the event stores the owner (TEvent+0x54,
 * c:657568), which every later hold of the event, by its mask bit too, gives the trigger as its event house, read by
 * action value 8997 (SPEC-TRIG-65, -89).
 * The raise of 1 comes from an entry into an object (EnterObject) or a cell (EnterTile), the raise of 59 from a
 * cell entry (0x4D85D0 c:180435-180437) or an overflight (0x4DA530 c:181812-181818, triggerRaise.ts `OVERFLIGHT`); on the
 * one walk per tick the events of the tick stand for those raises.
 */
export class EnteredByCondition extends TriggerCondition {
    private houseId: number;
    private valueHouse?: any;
    /** Kind 1 answers an entry into an object as well as a cell; kind 59 a cell entry and an overflight. */
    private objectEntry: boolean;
    /** Retail TEvent+0x54: the owner of the object of the last hold of the check; undefined before any. */
    private storedHouse?: any;
    private players: readonly any[];
    constructor(event: any, targets: any) {
        super(event, targets);
        this.houseId = Number(this.event.params[1]);
        this.objectEntry = Number(this.event.type) === TriggerEventType.EnteredBy;
        this.players = [];
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.players = game.getAllPlayers();
        this.valueHouse = houseOfType(this.houseId, this.players);
    }
    check(_context: any, events: any[]): any[] {
        const matching = this.matching(events);
        if (matching.length > 0) {
            this.storedHouse = matching[matching.length - 1].source.owner;
        }
        return matching.map((event) => event.target);
    }
    /** The house the check stored when it last held (TEvent+0x54), or undefined. */
    getEventHouse(): any {
        return this.storedHouse;
    }
    getHashFields(out: number[]): void {
        out.push(this.storedHouse === undefined ? 0 : 1, this.players.indexOf(this.storedHouse));
    }
    debugGetFields(): Record<string, unknown> {
        return { storedHouse: this.storedHouse === undefined ? null : this.players.indexOf(this.storedHouse) };
    }
    private matching(events: any[]): any[] {
        return events.filter((event) => ((this.objectEntry && event.type === EventType.EnterObject) ||
            (!this.objectEntry && event.type === OVERFLIGHT) ||
            event.type === EventType.EnterTile) &&
            this.targets.includes(event.target) &&
            (event.type !== EventType.EnterTile ||
                event.source.zone !== ZoneType.Air) &&
            entryHouseHolds(this.houseId, this.valueHouse, event.source.owner));
    }
}
