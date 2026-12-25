import { EventType } from "./EventType";
/**
 * A gate's door started to move. Retail BuildingClass::Mission_Open 0x44E440
 * starts a sound at the gate's coordinate at that moment: Rules+0x408
 * (`[AudioVisual] GateDown`) when the door starts to open (asm 136561),
 * Rules+0x404 (`GateUp`) when it starts to close (asm 136622). `sound` is that
 * name, or undefined when the rules leave it empty. The event holds no state
 * and is not read back by the simulation, so it stays out of the game hash.
 * SPEC-GATE-8.
 */
export class GateDoorEvent {
    public readonly type: EventType;
    constructor(public readonly gameObject: any, public readonly sound: string | undefined, public readonly opening: boolean) {
        this.type = EventType.GateDoor;
    }
}
