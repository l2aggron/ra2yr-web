import { EventType } from "./EventType";
import type { Vector3 } from "@/game/math/Vector3";
export interface DiskLaserSegment {
    from: Vector3;
    to: Vector3;
    /** Lifetime in frames (retail LaserDrawClass Duration). */
    durationTicks: number;
    /** Retail LaserDrawClass EndIntensity: the segment fades from 1 to this. */
    endIntensity: number;
}
/**
 * One step of a live DiskLaser link (DiskLaserTrait): retail
 * DiskLaserClass::Update 0x4A7340 builds its LaserDrawClass segments there and
 * then, so the simulation raises this event and the fx layer draws them.
 * `final` is the step that fires the beam and applies the hit; step 0 is the
 * one that plays [AudioVisual] DiskLaserChargeUp, the final one the weapon's
 * Report, both at `segments[0].from` (the ring point, retail's v70).
 */
export class DiskLaserStepEvent {
    public readonly type: EventType;
    constructor(public readonly firer: any, public readonly weapon: any, public readonly step: number, public readonly final: boolean, public readonly segments: DiskLaserSegment[]) {
        this.type = EventType.DiskLaserStep;
    }
}
