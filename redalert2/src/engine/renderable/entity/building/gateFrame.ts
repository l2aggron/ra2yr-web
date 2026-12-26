import type { GateTrait } from "@/game/gameobject/trait/GateTrait";
import { X87Chop } from "@/game/math/X87Chop";

// SPEC-GATE-14/15, gamemd.exe.c:53989-54015. Progress runs from 0 to 1
// in either direction, so subtract the truncated stage when closing.
export function gateFrame(door: GateTrait, progress: number, stages: number, damaged: boolean): number {
    const stage = Math.trunc(X87Chop.mul(progress, stages));
    const frame = door.isDoorOpening() ? stage : door.isDoorClosing() ? stages - stage
        : door.isDoorOpen() ? stages - 1 : 0;
    return Math.max(0, Math.min(frame, stages - 1)) + (damaged ? stages + 1 : 0);
}
