import { ObjectType } from "@/engine/type/ObjectType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Event 15 "Destroyed, Buildings, #". Retail TEventClass::Execute 0x71E940 (c:657648) tests the
 * house that owns the trigger (a3), not a parameter: its lost-building counter (house+21640) >= P2,
 * a level read at every walk of the counter of the whole game (SPEC-TRIG-54). The port's counter is
 * `Player.getUnitsLost(Building)`, which Game.destroyObject raises by the retail fork 0x5F5390
 * (c:418993-419000, DestroyCounterPath): the techno path RegisterDestruction 0x702D40 counts a
 * building that is not Insignificant (type+562) inside the `if (!type+3231)` DontScore block
 * (c:636172-636301, c:636272-636281); the house path RegisterKill(HouseClass*) 0x703230
 * (c:636417-636422) has no DontScore gate but keeps the Insignificant test. A loss from before
 * the trigger is enabled counts.
 * ceiling: retail also requires the building field +0x53C (OwnerCountryIndex) != -1
 * (c:636277-636280); the counter counts every building (Game.ts carries the ceiling, SPEC-END-13).
 * ceiling: the walk runs once per tick (SPEC-TRIG-90); row 1.4b-2c-2 moves the event onto retail's
 * pass of the house list every 8th frame.
 */
export class DestroyedBuildingsCondition extends TriggerCondition {
    private threshold: number;
    private houseId: number = -1;
    constructor(event: any, trigger: any) {
        super(event, trigger);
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
    /** The trigger house's lost buildings of the whole game; -1 with no house. */
    private lost(): number {
        return this.player ? this.player.getUnitsLost(ObjectType.Building) : -1;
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
