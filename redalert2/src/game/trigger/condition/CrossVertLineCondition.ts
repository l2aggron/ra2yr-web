import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { entryHouseHolds, houseOfType } from "@/game/trigger/triggerHouse";
/**
 * Event 26 "Crosses vertical line", P2 = a HouseType index or -1: an entry kind, so the house test is the one of event 1
 * (0x71E940 c:657550-657573, SPEC-TRIG-27, SPEC-TRIG-63). When it holds, the event stores the owner of the object
 * (TEvent+0x54, c:657568), which every later hold of the event, by its mask bit too, gives the trigger as its event
 * house, read by action value 8997 (SPEC-TRIG-65, -89).
 * The raise of 26 comes from the column scan of a cell entry (triggerRaise.ts `cellRaises`, SPEC-TRIG-114), which
 * finds the tagged cell; the test here, a cell of the tag in the column of the entered cell, reads the entry of that
 * raise, its one game event.
 */
export class CrossVertLineCondition extends TriggerCondition {
    private houseId: number;
    private valueHouse?: any;
    /** Retail TEvent+0x54: the owner of the object of the last hold of the check; undefined before any. */
    private storedHouse?: any;
    private players: readonly any[];
    constructor(event: any, targets: any) {
        super(event, targets);
        this.houseId = Number(this.event.params[1]);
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
        return events.filter((event) => event.type === EventType.EnterTile &&
            event.source.zone !== ZoneType.Air &&
            this.targets.some((target) => target.rx === event.target.rx) &&
            entryHouseHolds(this.houseId, this.valueHouse, event.source.owner));
    }
}
