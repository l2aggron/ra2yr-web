import { EventType } from "./EventType";
export class ObjectAttackedEvent {
    public readonly type: EventType;
    /**
     * The hit killed the target: Warhead.inflictDamage sends the event after the damage and before the
     * kill, so health 0 here is the killing hit. Retail raises 6 and 44 only for a hit that does not
     * kill (`v13 != 4`, c:419005-419024, SPEC-TRIG-107).
     */
    public readonly targetDies: boolean;
    /**
     * The target's house at the hit. Retail BuildingClass::ReceiveDamage reads `this+540` when it calls
     * NotifyUnderAttack (c:57975); the port raises that house's list at the end of the tick, so a capture later
     * in the tick does not move the raise (SPEC-TRIG-123).
     */
    public readonly owner: any;
    /**
     * `damage` is the damage Warhead.inflictDamage was handed. Retail ReceiveDamage returns before any raise
     * when it is 0 (c:418888) and raises nothing in the heal branch below 0 (c:419037-419043), so 6 and 44
     * need it above 0 (SPEC-TRIG-107).
     */
    constructor(public readonly target: any, public readonly attacker: any, public readonly incidental: any, public readonly damage: number) {
        this.type = EventType.ObjectAttacked;
        this.targetDies = target.healthTrait.health === 0;
        this.owner = target.owner;
    }
}
