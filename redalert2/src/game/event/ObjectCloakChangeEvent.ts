import { EventType } from "./EventType";
export class ObjectCloakChangeEvent {
    public readonly type: EventType;
    constructor(public readonly target: any, public readonly audible: boolean) {
        this.type = EventType.ObjectCloakChange;
    }
}
