import { isHumanHouse, currentMission, type MissionCarrier } from "@/game/gameobject/unit/crush";
import { isEnslaved } from "@/game/gameobject/unit/isEnslaved";
import { ObjectType } from "@/engine/type/ObjectType";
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

type OrderedUnit = MapMissionObject & {
    unitOrderTrait: { clearOrders(): void; cancelAllTasks(): void };
};

/** Stop before a replacement mission, shared by script 11 and trigger 6. */
export function replaceMission(obj: OrderedUnit, mission: Mission, game: unknown): void {
    obj.unitOrderTrait.clearOrders();
    obj.unitOrderTrait.cancelAllTasks();
    obj.guardMode = false;
    applyMapMission(obj, mission, game);
}

export function crewShouldHunt(owner: { isAi?: boolean; isNeutral?: boolean; isInPlayerControl?: boolean }, game: { isCampaign: boolean }): boolean {
    return !isHumanHouse(owner) && !(game.isCampaign && owner.isInPlayerControl);
}

/** Foot orders in 0x501400 and UnloadUnits(1, 0) (c:74985-74990). */
export function queueAllToHunt<T extends OrderedUnit & MissionCarrier & {
    type: ObjectType;
    team?: { liberateMember(unit: T): void };
    slaveOwnerMiner?: { isDestroyed?: boolean; isSpawned?: boolean };
}>(
    obj: T, game: unknown,
): void {
    obj.team?.liberateMember(obj);
    // ceiling: retail queues Hunt, then ProcessSlaves sends the slave back
    // to ore (c:569879-569886, 569930-569943). Keep its work until the
    // miner can restore it in that step.
    if (isEnslaved(obj)) return;
    // QueueMission leaves an existing Hunt and its burst alone (c:362265-362270).
    // Read the pending orders as StandingMissionTask does.
    const queue = obj.unitOrderTrait as unknown as { orders?: readonly unknown[] };
    if (currentMission(obj) === Mission.Hunt && !queue.orders?.length) return;
    if (canHoldHunt(obj)) {
        replaceMission(obj, Mission.Hunt, game);
    } else if (obj.type === ObjectType.Vehicle) {
        // A miner without DeploysInto falls through to Foot Hunt (c:683606-683608).
        // HuntTask already marches campaign AI to the human base (c:178174-178184).
        replaceMission(obj, Mission.Guard, game);
        obj.unitOrderTrait.addTask(new HuntTask(game));
    }
    // ceiling: other unarmed types outside canHoldHunt keep their work.
    // Read their Hunt handlers before extending the vehicle case to them.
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
