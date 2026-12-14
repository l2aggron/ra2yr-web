import { EventType } from "./EventType";
/**
 * Trigger action 116 (Stop Sounds At). With `object`, it stops the action-99 sound of that
 * building or terrain object; without, every action-99 sound at exactly `worldPos`.
 */
export class TriggerStopSoundFxEvent {
    public readonly type: EventType;
    constructor(public readonly tile: any, public readonly worldPos: any, public readonly object?: any) {
        this.type = EventType.TriggerStopSoundFx;
    }
}
