import { EventType } from "./EventType";
/** House SpySat flag (+0x577A) changed: retail sub_508F60 asm:469646-469691. `target` is the house. */
export class SpySatChangeEvent {
    public readonly type: EventType;
    constructor(public readonly target: any, public readonly active: boolean) {
        this.type = EventType.SpySatChange;
    }
}
