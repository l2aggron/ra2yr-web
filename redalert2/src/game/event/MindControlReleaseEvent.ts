import { EventType } from "./EventType";

export class MindControlReleaseEvent {
    public readonly type: EventType;
    constructor(public readonly target: any) {
        this.type = EventType.MindControlRelease;
    }
}
