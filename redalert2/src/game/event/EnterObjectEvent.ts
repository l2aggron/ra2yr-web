import { EventType } from "./EventType";
export class EnterObjectEvent {
    public readonly type: EventType;
    /** `playsEnterSound`: set by the grinder and bio-reactor absorb entries only (retail Mission_Enter grind/absorb branch). */
    constructor(public readonly target: any, public readonly source: any, public readonly playsEnterSound: boolean = false) {
        this.type = EventType.EnterObject;
    }
}
