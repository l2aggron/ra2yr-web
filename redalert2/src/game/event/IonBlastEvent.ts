import { EventType } from './EventType';

export class IonBlastEvent {
    readonly type = EventType.IonBlast;
    constructor(readonly tile: { rx: number; ry: number; z: number; rampType?: number }) {}
}
