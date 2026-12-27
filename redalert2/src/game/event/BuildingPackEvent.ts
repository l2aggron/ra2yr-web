import type { Building } from "../gameobject/Building";
import { EventType } from "./EventType";

export class BuildingPackEvent {
    readonly type = EventType.BuildingPack;
    constructor(readonly building: Building, readonly voice?: string) {}
}
