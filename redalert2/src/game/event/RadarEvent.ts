import { EventType } from "./EventType";
export class RadarEvent {
    public readonly type: EventType;
    /**
     * `announce` is true when a game site raised the event and plays its EVA line (FootClass::Destroyed,
     * CompleteProduction, the 1.8n sites); false for a map trigger's TAction 55 (c:610277-610281), which
     * creates the event silently. It travels on the dispatched event only, never into the stored radar state.
     */
    constructor(public readonly target: any, public readonly radarEventType: any, public readonly tile: any, public readonly announce: boolean = false) {
        this.type = EventType.RadarEvent;
    }
}
