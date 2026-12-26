import { EventType } from "./EventType";

export class MindControlCaptureEvent {
    public readonly type: EventType;
    constructor(public readonly target: any, public readonly controller: any, public readonly prevOwner: any) {
        this.type = EventType.MindControlCapture;
    }
}
