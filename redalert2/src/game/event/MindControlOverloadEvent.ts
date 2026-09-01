import { EventType } from "./EventType";
/**
 * A mind controller took an overload hit and this is the first one of the
 * episode. Retail plays MasterMindOverloadDeathSound right there in
 * CaptureManager::HandleOverload; the simulation has no sound API, so the cue
 * travels as an event and the sound layer plays it.
 */
export class MindControlOverloadEvent {
    public readonly type: EventType;
    constructor(public readonly target: any) {
        this.type = EventType.MindControlOverload;
    }
}
