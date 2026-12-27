import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import type { TeamMember, TeamTask, TeamTile } from "@/game/team/Team";

/** A task that has not started or runs: it is, or will be, the member's order. */
export function isLive(task: TeamTask): boolean {
    return task.status === TaskStatus.NotStarted || task.status === TaskStatus.Running;
}

/**
 * The NavCom (+0x5A4): the target tile of the first MoveTask of the queue that has not started or
 * runs, and no NavCom without one. Not only the first task: a running task that cannot be
 * cancelled (ExitFactoryTask, CheerTask) stays ahead of the MoveTask a send queued, and retail's
 * NavCom is set once (c:619560-619564, c:619616-619617), so the member must not read as having none.
 * ceiling: a MoveTask of that exact class only; the destination of another moving order (an
 * attack-move, a move into weapon range) is no NavCom here. Upgrade path: a destination on the unit.
 */
export function navCom(obj: TeamMember): TeamTile | undefined {
    const task = obj.unitOrderTrait?.getTasks().find((task) => isLive(task) && task.constructor === MoveTask);
    // `targetTile` is a TS-protected field of MoveTask; the team reads it through this structural type.
    return task ? (task as unknown as { targetTile: TeamTile }).targetTile : undefined;
}
