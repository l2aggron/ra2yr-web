import { EventType } from "./EventType";
export class BuildingPlaceEvent {
    public readonly type: EventType;
    /** `deployedFrom`: the vehicle that morphed into `target` (retail TechnoClass::Deploy 0x7393C0 plays its DeploySound); absent for sidebar placement. */
    constructor(public readonly target: any, public readonly deployedFrom?: any) {
        this.type = EventType.BuildingPlace;
    }
}
