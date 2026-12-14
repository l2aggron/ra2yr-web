import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { entryHouseHolds, houseOfType } from "@/game/trigger/triggerHouse";
/**
 * Event 44 "Attacked by house", P2 = a HouseType index or -1.
 * ceiling: the retail case of kind 44 in 0x71E940 was not read; the house test follows the entry
 * kinds by analogy (-1 any house, else the first house of the type, by identity, SPEC-TRIG-63).
 */
export class AttackedByHouseCondition extends TriggerCondition {
    private houseId: number;
    private valueHouse?: any;
    constructor(event: any, trigger: any) {
        super(event, trigger);
        this.houseId = Number(event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.valueHouse = houseOfType(this.houseId, game.getAllPlayers());
    }
    check(context: any, events: any[]): any[] {
        return events
            .filter((event) => {
            if (event.type !== EventType.ObjectAttacked)
                return false;
            const target = event.target;
            if (!target.isTechno() || !this.targets.includes(target))
                return false;
            const attacker = event.attacker?.player;
            return !!attacker && entryHouseHolds(this.houseId, this.valueHouse, attacker);
        })
            .map((event) => event.target);
    }
}
