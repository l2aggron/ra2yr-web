import { NotifyDamage } from "@/game/gameobject/trait/interface/NotifyDamage";
import { MoveTargetTask } from "@/game/gameobject/task/move/MoveTargetTask";
import { GatherOreTask } from "@/game/gameobject/task/harvester/GatherOreTask";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { AUTO_CRUSH_TARGET, isAutoCrushingOn, shouldAutoCrush, shouldTryAutoCrush } from "@/game/gameobject/unit/crush";

/**
 * Retail UnitClass::ReceiveDamage (gamemd.exe 0x737C90) at 0x738583: a damaged
 * computer vehicle that passes the caller's gate (shouldTryAutoCrush) and
 * UnitClass::ShouldCrashIt (shouldAutoCrush) calls SetDestination(attacker, 1)
 * (vtable +0x480) and QueueMission(Move) (vtable +0x1E8), then returns: it
 * drives at the attacker to crush it (RA2YR_ReSource gamemd.exe.c:678823-678834).
 *
 * It shoots on the way. The same ReceiveDamage has already run
 * TechnoClass::ReceiveDamage (0x701900, through 0x4D7330). When
 * ValidateAttackTarget 0x7087C0 passes the attacker (c:635985) - it reads the
 * current mission's `Retaliate=`, and stock `[Harvest]`, `[Hunt]` and
 * `[Sleep]` say no - its Override_Mission(Attack, attacker) (c:636004;
 * 0x4D8F40, 0x7013A0) makes the attacker the unit's target, and neither
 * SetDestination (0x741970), QueueMission (0x5B35E0) nor the Move mission
 * (0x740A90, 0x4D4200) clears it. UnitClass::Update (0x7360C0) calls the
 * unit's firing (0x736DF0) every frame with no test of the mission, and that
 * fires at the target whenever the fire error (0x740FD0) is OK. For a
 * standing unit the queued Move replaces the Attack the override started on
 * the next frame; for a unit that is already moving,
 * UnitClass::ReadyToNextMission 0x744270 (c:686956-686966) holds the switch
 * while it moves. So the answer is fire on the move and not an attack
 * order. Here AttackTrait hears the hit first; the move is not an order it
 * can suspend (UnitOrderTrait.canResume does not list MoveTargetTask), so it
 * answers as opportunity fire beside the move.
 * ceiling: retail decides on every hit. A later hit that fails the decision
 * (the attacker beyond `Crush`) can leave retail's Override_Mission(Attack)
 * standing: for a computer unit that already has a target, TechnoClass::
 * CanRetaliate (c:639950-639961) lets the new attacker take over only when it
 * scores at least as high as the current target. Then the unit stops for a
 * full attack and the crush move becomes the saved mission. Here the move
 * runs on and that hit is answered as opportunity fire. Making MoveTargetTask
 * resumable would also break AC-11; the divergence is queue row 5.4zf.
 *
 * The move replaces the running order as a fresh order does (UnitOrderTrait.
 * addOrder): queued tasks and orders go, the running task cancels, and the
 * move runs once that task has finished cancelling. Retail queues a new
 * mission with no saved one, so nothing is resumed - except a harvester's
 * gathering, which this engine restarts with a GatherOreTask behind the move.
 * ceiling: after the move retail falls back to Guard and the harvester mission
 * picks up again from its own state; this engine has no mission layer, so the
 * GatherOreTask stands for that.
 */
export class AutoCrushTrait implements NotifyDamage {
    [key: symbol]: any;
    private rangeHelper?: RangeHelper;

    [NotifyDamage.onDamage](unit: any, game: any, _amount: number, source: any): void {
        const attacker = source?.obj;
        if (!shouldTryAutoCrush(unit, attacker, game)) {
            return;
        }
        // ceiling: MoveTargetTask follows its target's tile and movement, so
        // an attacker without a movement trait (a Crushable=yes building) is
        // not driven at, where retail's SetDestination takes any object. A
        // plain MoveTask onto the attacker's cell would cover it.
        if (!attacker.moveTrait || isAutoCrushingOn(unit, attacker)) {
            return;
        }
        this.rangeHelper ??= new RangeHelper(game.map.tileOccupation);
        if (!shouldAutoCrush(unit, attacker, game, this.rangeHelper)) {
            return;
        }
        const orders = unit.unitOrderTrait;
        orders.clearOrders();
        for (const task of orders.getTasks()) {
            if (task.status === TaskStatus.NotStarted) {
                orders.removeTask(task);
            }
            else {
                task.cancel();
            }
        }
        const move = Object.assign(new MoveTargetTask(game, attacker), { [AUTO_CRUSH_TARGET]: attacker });
        orders.addTask(move);
        if (unit.harvesterTrait) {
            orders.addTask(new GatherOreTask(game, undefined));
        }
    }
}
