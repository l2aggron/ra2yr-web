import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { houseOfType } from "@/game/trigger/triggerHouse";
/**
 * Event 30 "Low power", P2 = a HouseType index. Retail 0x71E940 c:657740-657776: the first house of
 * that type is tested; with no such house the event goes to the last step and is true (SPEC-TRIG-25).
 */
export class LowPowerCondition extends TriggerCondition {
    private houseId: number;
    protected targetPlayer?: any;
    constructor(event: any, trigger: any) {
        super(event, trigger);
        this.houseId = Number(this.event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.targetPlayer = houseOfType(this.houseId, game.getAllPlayers());
    }
    check(): boolean {
        if (this.targetPlayer === undefined) {
            return true;
        }
        return !!this.targetPlayer.powerTrait?.isLowPower();
    }
}
