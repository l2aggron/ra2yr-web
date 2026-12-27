import { EventType } from './EventType';

export class BunkerWallsEvent {
    readonly type = EventType.BunkerWalls;
    constructor(readonly building: any, readonly up: boolean) {}
}
