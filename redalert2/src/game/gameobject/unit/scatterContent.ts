import { ScatterTask } from "@/game/gameobject/task/ScatterTask";
import { LocomotorType } from "@/game/type/LocomotorType";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { passesScatterContentFilter, scattersFromCrushWarning } from "@/game/gameobject/unit/crush";
import type { Task } from "@/game/gameobject/task/system/Task";
import type { Game } from "@/game/Game";
import type { Tile } from "@/game/map/Tile";
import type { GameObject } from "@/game/gameobject/GameObject";

/** Ground occupants of a factory gate or its neighbours, excluding reservations. */
export function factoryGroundObjects(game: Game, tile: Tile): GameObject[] {
    return game.map.getGroundObjectsOnTile(tile).filter((obj: GameObject) =>
        obj.tile === tile && !obj.onBridge && !obj.isDestroyed && !obj.rules.invisibleInGame &&
        !obj.isOverlay() && !obj.isSmudge());
}

/** 0x449540 forces ScatterContent on the ground list, bypassing the mission and house filters. */
export function forceScatterCell(game: Game, tile: Tile, awayFrom?: { x: number; y: number }): void {
    for (const obj of factoryGroundObjects(game, tile)) {
        if (obj.isInfantry()) {
            // Both force flags set: InfantryClass::Scatter 0x51D0D0 undeploys the man first (c:239716).
            if (obj.deployerTrait?.isDeployed()) obj.deployerTrait.setDeployed(false);
        }
        // UnitClass::Scatter 0x743A50 returns at once for a hovercraft (c:686655).
        else if (!obj.isVehicle() || obj.rules.locomotor === LocomotorType.Hover) continue;
        queueScatter(game, obj, awayFrom);
    }
}

/**
 * Retail CellClass::ScatterContent (0x481670, RA2YR_ReSource gamemd.exe.c:
 * 103508-103610) as AircraftClass::Mission_Attack (0x417FE0) calls it after
 * every Fire (vtable +0x3CC): the cell of the target's coordinate, the filter
 * on, a4 = 0 (the ground list only) and a5 = 0 (not the bridge deck), at
 * gamemd.exe.asm:44472, :44701, :44824, :44924, :45027 and :45118.
 * - The cell's ground list is walked: what stands on the tile itself, never
 *   the bridge deck above it. TileOccupation also lists a mover that has only
 *   reserved the tile, so only those whose own tile is this one count.
 * - An infantryman or a vehicle that is not in the air is asked, of any house.
 *   It goes only IF it passes ScatterContent's own filter
 *   (passesScatterContentFilter).
 * - An infantryman then runs InfantryClass::Scatter's own filter
 *   (scattersFromCrushWarning) and queues its scatter by queueScatter.
 * - A vehicle scatters only WHEN it has no task.
 * ceiling: UnitClass::Scatter (0x743A50) is not read; the vehicle branch keeps
 * the old "no task" gate this engine used for an elite vehicle under an
 * aircraft. Upgrade path: decompile 0x743A50 and put its own tests here, as
 * scattersFromCrushWarning does for InfantryClass::Scatter.
 */
export function scatterCellContent(game: Game, tile: Tile): void {
    const cellOccupants: GameObject[] = game.map
        .getGroundObjectsOnTile(tile)
        .filter((obj: GameObject) => !obj.onBridge && obj.tile === tile);
    const playerScatter = game.rules.combatDamage.playerScatter;
    const iqScatter = game.rules.iq.scatter;
    for (const occupant of cellOccupants) {
        if (!occupant.isInfantry() && !occupant.isVehicle()) {
            continue;
        }
        if (!passesScatterContentFilter(occupant as any, cellOccupants as any[], playerScatter, iqScatter)) {
            continue;
        }
        if (occupant.isInfantry()) {
            if (scattersFromCrushWarning(occupant as any, playerScatter, game.rules)) {
                queueScatter(game, occupant);
            }
        }
        else if (!occupant.unitOrderTrait.hasTasks()) {
            occupant.unitOrderTrait.addTask(new ScatterTask(game, undefined, undefined));
        }
    }
}

/**
 * Queues one scatter on a unit that passed the caller's filters. One scatter
 * at a time, so a caller that warns every tick does not stack them.
 * - A running order the queue can restart (UnitOrderTrait.canResume, the
 *   list ExitFactoryTask clears a ramp with) is cancelled, which lets a move
 *   finish its step, and restarted after the scatter.
 * - Any other task - not started, not cancellable, or not restartable (an
 *   engineer on a capture, an Ivan planting, an infantryman entering a
 *   garrison) - waits behind the scatter, which goes in front of it and runs
 *   at once (TaskRunner stops at the first blocking task). A move inside it
 *   replans from wherever the scatter left the infantryman.
 * - In mid-step behind such a task the infantryman is left alone this time:
 *   a second move cannot start while a waypoint is live (MoveTask.onStart),
 *   and the caller warns again on its next pass.
 * - `awayFrom` is the coordinate a hit passes (Warhead, the attacker's
 *   position): the scatter then runs away from it (ScatterTask).
 * ceiling: a moving Fraidycat infantryman behind a task that cannot be
 * restarted waits for a pass that finds it standing, where retail's Scatter
 * gives it a new destination on the first warn; a nested move would carry it
 * over.
 */
export function queueScatter(game: Game, unit: GameObject, awayFrom?: { x: number; y: number }, options?: { excludedTiles?: Tile[] }): void {
    const orders = unit.unitOrderTrait;
    const tasks = orders.getTasks();
    // ceiling: a ScatterTask already in the queue keeps its own target; retail's
    // Scatter called again with a coordinate sets a new destination away from
    // the latest attacker. Replacing a ScatterTask that has not started with
    // the newer one would carry that over.
    if (tasks.some((task: Task) => task instanceof ScatterTask)) {
        return;
    }
    const scatter = new ScatterTask(game, undefined, awayFrom ? { ...options, awayFrom } : options);
    const current = tasks[0];
    if (!current) {
        orders.addTask(scatter);
        return;
    }
    if (current.isRunning() && current.cancellable && orders.canResume(current)) {
        const resumed = (current as any).duplicate();
        current.cancel();
        orders.addTaskNext(resumed);
        orders.addTaskNext(scatter);
        return;
    }
    const moveTrait = unit.moveTrait;
    if (moveTrait.isMoving()) {
        return;
    }
    // A move waiting in PlanMove holds its next waypoint; the scatter's own
    // move needs it clear, and the waiting move replans when it resumes.
    moveTrait.currentWaypoint = undefined;
    moveTrait.unreservePathNodes();
    requestReplan(current);
    orders.addTaskToFront(scatter);
}

/** Every move running inside `task` replans when it next ticks. */
function requestReplan(task: Task): void {
    if (task instanceof MoveTask && (task.isRunning() || task.isCancelling())) {
        task.requestPathUpdate();
    }
    task.children.forEach(requestReplan);
}
