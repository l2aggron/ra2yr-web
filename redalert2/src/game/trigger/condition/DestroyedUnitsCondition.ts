import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
/**
 * Event 16 "Destroyed, Units, #". Retail TEventClass::Execute 0x71E940 (c:657652) tests the
 * house that owns the trigger (a3), not a parameter: its lost-unit counter (house+21556) >= P2.
 * The counter rises for a Unit, an Aircraft and an Infantry, with no Insignificant test.
 * Two gates: RegisterKill 0x702D40 (Unit, Aircraft) raises it at c:636259 only inside
 * `if (!type+3231)`, the DontScore flag (block c:636172-636301), so a DontScore vehicle or
 * aircraft (the V3ROCKET, DMISL and CMISL missiles) is not counted; the infantry copy
 * 0x703230 raises it at c:636404 with no DontScore gate, so every infantry counts.
 * The flag is read as `rules.dontScore`, as in Game.ts (Record_The_Kill).
 * ceiling: TriggerManager.update skips `check` while the trigger is disabled or finished, so a
 * loss from before the trigger is enabled is never counted; retail reads the house counter
 * whenever it polls. Upgrade path: a per-house whole-game counter matching retail +21556.
 * Player.getUnitsLost is not that counter: its DontScore gate in Game.ts also skips
 * infantry (SLAV), which retail counts.
 */
export class DestroyedUnitsCondition extends TriggerCondition {
    private count: number = 0;
    private threshold: number;
    private houseId: number = -1;
    constructor(event: any, context: any) {
        super(event, context);
        this.threshold = Number(event.params[1]);
    }
    init(game: any): void {
        super.init(game);
        this.houseId = this.player?.country?.id ?? -1;
    }
    check(events: any, eventList: any[]): boolean {
        if (!this.player)
            return false;
        if (this.count >= this.threshold)
            return true;
        for (const event of eventList) {
            if (event.type === EventType.ObjectDestroy) {
                const target = event.target;
                if (target.isUnit()
                    && target.owner?.country?.id === this.houseId
                    && (target.isInfantry() || !target.rules.dontScore)) {
                    this.count++;
                }
            }
        }
        return this.count >= this.threshold;
    }
    /** SPEC-NET-HASHCOV-8: the trigger's house and the destroyed units counted so far. */
    getHashFields(out: number[]): void {
        out.push(this.houseId, this.count);
    }
    debugGetFields(): Record<string, unknown> {
        return { houseId: this.houseId, count: this.count };
    }
}
