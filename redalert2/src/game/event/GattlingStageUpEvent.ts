import { EventType } from "./EventType";
/**
 * A gattling's firing timer stepped up to `stage` (0-based, the new stage).
 * Retail TechnoClass::GattlingRateUp 0x70DE70 starts the stage's Report= cue
 * at that moment; the simulation only announces it. The event holds no state
 * and is not read back by the simulation, so it stays out of the game hash.
 */
export class GattlingStageUpEvent {
    public readonly type: EventType;
    constructor(public readonly gameObject: any, public readonly stage: number) {
        this.type = EventType.GattlingStageUp;
    }
}
