import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType, NO_HOUSE_VALUE } from "@/game/trigger/triggerHouse";
import { hasShooter } from "@/game/trigger/triggerRaise";
/**
 * Event 44 "Attacked by house", P2 = a HouseType index. Retail 0x71E940 c:657637: false unless the raise
 * is of kind 44 and has a shooting techno (`!a7`) whose house matches the value (`*(this+13) != house+0x30`),
 * so -1 never holds, and neither does a hit whose attacker info names only a house (SPEC-TRIG-111).
 * ceiling: retail compares the raw value with the attacker house's index field +0x30; the port takes the
 * first house of HouseType value and compares by identity, as the other house events do (SPEC-TRIG-63).
 * Upgrade path: compare the value with the index field once its meaning is read.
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
        this.valueHouse = this.houseId === NO_HOUSE_VALUE ? undefined : houseOfType(this.houseId, game.getAllPlayers());
    }
    check(context: any, events: any[]): any[] {
        return events
            .filter((event) => {
            if (event.type !== EventType.ObjectAttacked)
                return false;
            const target = event.target;
            if (!target.isTechno() || !this.targets.includes(target))
                return false;
            // Retail raises 44 only for damage above 0 (c:418888, heal branch c:419037-419043).
            return this.valueHouse !== undefined && event.damage > 0 && hasShooter(event.attacker) && event.attacker.player === this.valueHouse;
        })
            .map((event) => event.target);
    }
}
