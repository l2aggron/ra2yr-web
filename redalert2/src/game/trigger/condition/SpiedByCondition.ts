import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { entryHouseHolds, houseOfType } from "@/game/trigger/triggerHouse";
/**
 * Event 2 "Spied by", P2 = a HouseType index or -1.
 * ceiling: the retail case of kind 2 in 0x71E940 was not read; the house test follows the entry
 * kinds by analogy (-1 any house, else the first house of the type, by identity, SPEC-TRIG-63).
 */
export class SpiedByCondition extends TriggerCondition {
    private houseId: number;
    private valueHouse?: any;
    constructor(event: any, targets: any[]) {
        super(event, targets);
        this.houseId = Number(this.event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.valueHouse = houseOfType(this.houseId, game.getAllPlayers());
    }
    check(_context: any, events: any[]): any[] {
        return events
            .filter((event) => event.type === EventType.BuildingInfiltration &&
            this.targets.includes(event.target) &&
            entryHouseHolds(this.houseId, this.valueHouse, event.source.owner))
            .map((event) => event.target);
    }
}
