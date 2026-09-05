import { EventType } from "./EventType";
/**
 * A mind controller took one damaging overload tick. Retail
 * CaptureManagerClass::HandleOverload @0x471A50 spawns five DefaultSparkSystem
 * bursts at Location + (rand(-200,200), rand(-200,200), +100) on every such
 * tick, the lethal one included; the simulation has no particle API, so it
 * raises this event and the fx layer spawns the spark burst on it.
 * `tier` is the index into OverloadCount (1 = 4-6 victims, 2 = 7-10, 3 = 11+).
 */
export class MindControlOverloadDamageEvent {
    public readonly type: EventType;
    constructor(public readonly target: any, public readonly tier: number, public readonly damage: number) {
        this.type = EventType.MindControlOverloadDamage;
    }
}
