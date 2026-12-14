import { EventType } from "@/game/event/EventType";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { entryHouseHolds, houseOfType } from "@/game/trigger/triggerHouse";
import { lastCell, mapZoneView, zoneEntryHolds } from "@/game/trigger/triggerRaise";
/**
 * Event 24 "Zone entry by", P2 = a HouseType index or -1: an entry kind, so the house test is the one of event 1
 * (0x71E940 c:657550-657573, SPEC-TRIG-27, SPEC-TRIG-63). When it holds, the event stores the owner of the object
 * (TEvent+0x54, c:657568), which every later hold of the event, by its mask bit too, gives the trigger as its event
 * house, read by action value 8997 (SPEC-TRIG-65, -89).
 * The raise of 24 comes from the zone raise of a cell entry (triggerRaise.ts `cellRaises`, SPEC-TRIG-116), which has
 * run the zone test already; the same test here, `zoneEntryHolds` against the zone cell of the tag (`lastCell` of the
 * targets), stands for that raise on the one walk per tick of a tag with the house flag, and repeats the raise site's
 * answer in a raise.
 * ceiling: retail HasOccured 24 is the house test of event 1 only; the zone test belongs to the raise site. The repeat
 * here gives the site's answer only while passability stays as it was: when one trigger of the chain fires an action
 * that changes it (a building on the zone cell, a destroyed bridge), a later event 24 of the same raise reads a new
 * island and can fail where retail holds. Upgrade path: pass the raised kind to `check` and skip the zone test in a
 * raise of 24 (no stock mission has an event 24, census of row 1.4b-2b-2b).
 */
export class ZoneEntryCondition extends TriggerCondition {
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
    check(context: any, events: any[]): any[] {
        const matching = this.matching(context, events);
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
    private matching(context: any, events: any[]): any[] {
        const zoneCell = lastCell(this.targets);
        if (zoneCell === undefined) {
            return [];
        }
        const view = mapZoneView(context.map);
        return events.filter((event) => event.type === EventType.EnterTile &&
            event.source.zone !== ZoneType.Air &&
            entryHouseHolds(this.houseId, this.valueHouse, event.source.owner) &&
            zoneEntryHolds(view, zoneCell, event.source, event.target));
    }
}
