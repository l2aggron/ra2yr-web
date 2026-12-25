import { HuntTask } from "@/game/gameobject/task/HuntTask";
import { StandingMissionTask } from "./StandingMission";
import type { Task } from "./system/Task";
import { Mission } from "@/game/type/Mission";
export { StandingMissionTask, type StandingMission } from "./StandingMission";

/** What applyMapMission writes of an object (Techno satisfies it). */
interface MapMissionObject {
    rules?: { engineer?: boolean; deploysInto?: string };
    guardMode: boolean;
    attackTrait?: unknown;
    unitOrderTrait: { addTask(task: Task): void };
}

export function canHoldHunt(obj: Pick<MapMissionObject, "attackTrait" | "rules">): boolean {
    // ceiling: retail also runs Foot Hunt on other unarmed units. They can
    // march to the human base in a campaign, while the port leaves them on Guard.
    return !!(obj.attackTrait || obj.rules?.engineer || obj.rules?.deploysInto);
}

/**
 * The mission of a [Units], [Infantry] or [Aircraft] line, given to the object once it is on the
 * map: retail QueueMission (vtable +0x1E8) then NextMission (+0x1EC) after Unlimbo (units
 * c:686370-686372, infantry c:241611-241612, aircraft c:24242-24243), which make the mission the
 * current one at frame 0. `mission` is findMission of the line's field; QueueMission 0x5B35E0
 * ignores -1 (c:362265), and so does this.
 * - Sleep, Harmless, Sticky: a StandingMissionTask.
 * - Hunt: a HuntTask, for armed units, engineers and deployable vehicles.
 * - Area Guard: `guardMode` on, the port's Area Guard (GuardAreaOrder sets the same flag).
 * - Guard: nothing; a unit with no task is on Guard.
 * ceiling: every other mission of a map line is left as Guard: the port has no start of its own
 * for Harvest (a harvester starts by HarvesterTrait), Move, Attack, Unload and the rest with no
 * target or destination on the line. The stock campaign and co-op maps of Yuri's Revenge use
 * Guard, Area Guard, Sleep, Move, Harvest and Sticky only (census 2026-12-14, 57 maps). Upgrade
 * path: a case here per mission, when a map needs it.
 */
export function applyMapMission(obj: MapMissionObject, mission: Mission | -1, game: unknown): void {
    switch (mission) {
        case Mission.Sleep:
        case Mission.Harmless:
        case Mission.Sticky:
            obj.unitOrderTrait.addTask(new StandingMissionTask(mission));
            break;
        case Mission.Hunt:
            if (canHoldHunt(obj)) {
                obj.unitOrderTrait.addTask(new HuntTask(game));
            }
            break;
        case Mission.AreaGuard:
            obj.guardMode = true;
            break;
        default:
            break;
    }
}
