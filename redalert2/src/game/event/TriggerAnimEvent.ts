import { EventType } from "./EventType";
export class TriggerAnimEvent {
    public readonly type: EventType;
    /** `worldPos`, when given, places the anim there instead of at the tile centre. */
    constructor(public readonly name: string, public readonly tile: any, public readonly worldPos?: any) {
        this.type = EventType.TriggerAnim;
    }
}
