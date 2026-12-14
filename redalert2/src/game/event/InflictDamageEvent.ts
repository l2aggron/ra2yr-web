import { EventType } from "./EventType";
/**
 * One hit that took hit points (HealthTrait.inflictDamage). `prevHitPoints`, `hitPoints` and `maxHitPoints`
 * are the strength before and after the hit and the full strength, which the damage raises of the
 * triggers compare as ObjectClass::ReceiveDamage does (c:418891-418987, SPEC-TRIG-107).
 */
export class InflictDamageEvent {
    public readonly type: EventType;
    constructor(public readonly target: any, public readonly attacker: any, public readonly damageHitPoints: any, public readonly currentHealth: any, public readonly prevHealth: any, public readonly prevHitPoints: number, public readonly hitPoints: number, public readonly maxHitPoints: number) {
        this.type = EventType.InflictDamage;
    }
}
