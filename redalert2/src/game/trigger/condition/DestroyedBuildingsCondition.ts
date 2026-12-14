import { EventType } from "@/game/event/EventType";
import { TriggerCondition } from "@/game/trigger/TriggerCondition";
import { isHousePath } from "@/game/trigger/condition/DestroyCounterPath";
/**
 * Event 15 "Destroyed, Buildings, #". Retail TEventClass::Execute 0x71E940 (c:657648) tests the
 * house that owns the trigger (a3), not a parameter: its lost-building counter (house+21640) >= P2.
 * The path is chosen per event by 0x5F5390 (c:418993-419000, see DestroyCounterPath).
 * The techno path RegisterDestruction(TechnoClass*) 0x702D40 (decompile label
 * TechnoClass::RegisterKill) raises it in its building case (c:636272-636281) only for a type
 * that is not Insignificant (type+562), and that case sits inside the `if (!type+3231)` DontScore
 * block (c:636172-636301). The house path RegisterKill(HouseClass*) 0x703230 (c:636417-636422)
 * has no DontScore gate but keeps the Insignificant test.
 * The flags are read as `rules.insignificant` and `rules.dontScore`, as in Game.ts.
 * ceiling: producers whose attacker info differs from retail are listed in DestroyCounterPath.
 * ceiling: retail also requires the building field +0x53C (OwnerCountryIndex) != -1
 * (c:636277-636280); the port counts every building (SPEC-END-13 carries the same ceiling).
 * ceiling: TriggerManager.update skips `check` while the trigger is disabled or finished, so a
 * loss from before the trigger is enabled is never counted; retail reads the house counter
 * whenever it polls. Upgrade path: a per-house whole-game counter matching retail +21640.
 */
export class DestroyedBuildingsCondition extends TriggerCondition {
    private count: number = 0;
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
    check(context: any, events: any[]): boolean {
        // No trigger house: 0x71E940 skips the own-house tests (c:657639) and the last step returns
        // true (c:657740-657776, SPEC-TRIG-26).
        if (!this.player) {
            return true;
        }
        if (this.count >= this.threshold) {
            return true;
        }
        for (const event of events) {
            if (event.type === EventType.ObjectDestroy) {
                const target = event.target;
                if (target.isBuilding()
                    && target.owner === this.player
                    && !target.rules.insignificant
                    && (isHousePath(event.attackerInfo) || !target.rules.dontScore)) {
                    this.count++;
                }
            }
        }
        return this.count >= this.threshold;
    }
    /** SPEC-NET-HASHCOV-8: the trigger's house and the destroyed buildings counted so far. */
    getHashFields(out: number[]): void {
        out.push(this.houseId, this.count);
    }
    debugGetFields(): Record<string, unknown> {
        return { houseId: this.houseId, count: this.count };
    }
}
