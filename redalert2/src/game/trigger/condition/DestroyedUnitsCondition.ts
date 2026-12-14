import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { isHousePath } from "@/game/trigger/condition/DestroyCounterPath";
/**
 * Event 16 "Destroyed, Units, #". Retail TEventClass::Execute 0x71E940 (c:657652) tests the
 * house that owns the trigger (a3), not a parameter: its lost-unit counter (house+21556) >= P2.
 * The counter rises for a Unit, an Aircraft and an Infantry, with no Insignificant test.
 * The path is chosen per event by 0x5F5390 (c:418993-419000, see DestroyCounterPath): the house
 * path RegisterKill(House) 0x703230 raises it at c:636404 with no DontScore gate; the techno path
 * RegisterDestruction(Techno) 0x702D40 raises it at c:636259 only inside `if (!type+3231)`, the
 * DontScore flag (block c:636172-636301), so a DontScore unit (V3ROCKET, DMISL, CMISL, and
 * infantry alike) is counted only on the house path.
 * The flag is read as `rules.dontScore`, as in Game.ts (Record_The_Kill).
 * ceiling: producers whose attacker info differs from retail are listed in DestroyCounterPath.
 * ceiling: TriggerManager.update skips `check` while the trigger is disabled or finished, so a
 * loss from before the trigger is enabled is never counted; retail reads the house counter
 * whenever it polls. Upgrade path: a per-house whole-game counter matching retail +21556.
 * Player.getUnitsLost is not that counter: its DontScore gate in Game.ts ignores the path.
 */
export class DestroyedUnitsCondition extends TriggerCondition {
    private count: number = 0;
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
    check(events: any, eventList: any[]): boolean {
        // No trigger house: 0x71E940 skips the own-house tests (c:657639) and the last step returns
        // true (c:657740-657776, SPEC-TRIG-26).
        if (!this.player)
            return true;
        if (this.count >= this.threshold)
            return true;
        for (const event of eventList) {
            if (event.type === EventType.ObjectDestroy) {
                const target = event.target;
                if (target.isUnit()
                    && target.owner === this.player
                    && (isHousePath(event.attackerInfo) || !target.rules.dontScore)) {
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
