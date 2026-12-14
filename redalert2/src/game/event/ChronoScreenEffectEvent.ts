import { EventType } from "./EventType";
/** Trigger action 127: start the chrono screen for `frames` frames (retail 0x53B460, P2 = params[1]). */
export class ChronoScreenEffectEvent {
    public readonly type: EventType = EventType.ChronoScreenEffect;
    constructor(public readonly frames: number) {
    }
}
