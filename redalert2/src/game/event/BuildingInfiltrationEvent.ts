import { EventType } from "./EventType";
import type { InfiltrationOutcome } from "@/game/gameobject/trait/AgentTrait";
export class BuildingInfiltrationEvent {
    public readonly type: EventType;
    constructor(public readonly target: any, public readonly source: any, public readonly outcome?: InfiltrationOutcome) {
        this.type = EventType.BuildingInfiltration;
    }
}
