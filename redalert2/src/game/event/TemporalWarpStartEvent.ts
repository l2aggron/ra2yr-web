import { EventType } from "./EventType";
/**
 * A temporal weapon linked `target`, which no other temporal held: retail TemporalClass::Fire 0x71AF20 calls
 * HouseClass::NotifyUnderAttack there for a building target (c:654454-654467, asm:1367509-1367548), and the trigger
 * code raises 6 on the house list of `owner` (triggerRaise.ts `underAttackHouse`, SPEC-TRIG-124). `attacker` is the
 * object whose temporal linked. `owner` is the target's house at the link (retail reads `target+540` there).
 */
export class TemporalWarpStartEvent {
    public readonly type: EventType;
    public readonly owner: any;
    constructor(public readonly target: any, public readonly attacker: any) {
        this.type = EventType.TemporalWarpStart;
        this.owner = target.owner;
    }
}
