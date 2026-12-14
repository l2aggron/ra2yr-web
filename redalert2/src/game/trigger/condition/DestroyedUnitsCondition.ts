import { ObjectType } from "@/engine/type/ObjectType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Event 16 "Destroyed, Units, #". Retail TEventClass::Execute 0x71E940 (c:657652) tests the
 * house that owns the trigger (a3), not a parameter: its lost-unit counter (house+21556) >= P2,
 * a level read at every walk of the counter of the whole game (SPEC-TRIG-54). The counter rises
 * for a Unit, an Aircraft and an Infantry, with no Insignificant test; the port's counter is the
 * sum of `Player.getUnitsLost` over Vehicle, Infantry and Aircraft, which Game.destroyObject
 * raises by the retail fork 0x5F5390 (c:418993-419000, DestroyCounterPath): the house path
 * RegisterKill(House) 0x703230 raises it at c:636404 with no DontScore gate; the techno path
 * RegisterDestruction(Techno) 0x702D40 raises it at c:636259 only inside `if (!type+3231)`, the
 * DontScore flag (block c:636172-636301). A loss from before the trigger is enabled counts.
 * ceiling: the walk runs once per tick (SPEC-TRIG-90); row 1.4b-2c-2 moves the event onto retail's
 * pass of the house list every 8th frame.
 */
export class DestroyedUnitsCondition extends TriggerCondition {
    private threshold: number;
    private houseId: number = -1;
    constructor(event: any, context: any) {
        super(event, context);
        this.threshold = Number(event.params[1]);
    }
    init(game: any, house?: any): void {
        super.init(game, house);
        this.houseId = this.player?.country?.id ?? -1;
    }
    check(_context: any, _events: any[]): boolean {
        // No trigger house: 0x71E940 skips the own-house tests (c:657639) and the last step returns
        // true (c:657740-657776, SPEC-TRIG-26).
        if (!this.player) {
            return true;
        }
        return this.lost() >= this.threshold;
    }
    /** The trigger house's lost vehicles, infantry and aircraft of the whole game; -1 with no house. */
    private lost(): number {
        if (!this.player) {
            return -1;
        }
        return this.player.getUnitsLost(ObjectType.Vehicle) + this.player.getUnitsLost(ObjectType.Infantry) +
            this.player.getUnitsLost(ObjectType.Aircraft);
    }
    /**
     * SPEC-NET-HASHCOV-8: the trigger's house and the loss count the event reads. Player.getHash leaves the
     * score-screen counters out, so the condition folds the one it reads (1.4b-2c-1 AC-19).
     */
    getHashFields(out: number[]): void {
        out.push(this.houseId, this.lost());
    }
    debugGetFields(): Record<string, unknown> {
        return { houseId: this.houseId, count: this.lost() };
    }
}
