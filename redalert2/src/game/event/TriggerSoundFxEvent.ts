import { EventType } from "./EventType";
/**
 * Where trigger action 99 (Play Sound At) put its sound: the waypoint coordinate and
 * the building, otherwise terrain object, on the waypoint cell (see waypointSoundTarget).
 * Its presence marks the sound as "from action 99", the only sounds action 116 stops
 * (retail flag bit 1 of 0x750E20).
 */
export interface TriggerSoundTarget {
    worldPos: any;
    object?: any;
}
export class TriggerSoundFxEvent {
    public readonly type: EventType;
    constructor(public readonly soundId: string, public readonly tile?: any, public readonly at?: TriggerSoundTarget) {
        this.type = EventType.TriggerSoundFx;
    }
}
