import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType, NO_HOUSE_VALUE } from "@/game/trigger/triggerHouse";
/**
 * Event 53 "Spy entering as house", P2 = a HouseType index. Retail 0x71E940 c:657575-657597: the
 * value must not be -1 and its first house must exist (c:657581-657583); the house the spy is
 * disguised as must be that house (identity through the house index, c:657585). So -1 and a
 * HouseType with no house are false (SPEC-TRIG-27, SPEC-TRIG-63).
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
            .filter((event) => event.type === EventType.BuildingInfiltration &&
            this.targets.includes(event.target) &&
            event.source.disguiseTrait?.getDisguise()?.owner === this.valueHouse)
            .map((event) => event.target);
    }
}
