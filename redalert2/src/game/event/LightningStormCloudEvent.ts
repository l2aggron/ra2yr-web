import { EventType } from "./EventType";
export class LightningStormCloudEvent {
    public readonly type: EventType;
    constructor(public readonly position: any, public readonly animName: string) {
        this.type = EventType.LightningStormCloud;
    }
}
