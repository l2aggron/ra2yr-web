import { NotifyDamage } from "@/game/gameobject/trait/interface/NotifyDamage";
import { MoveTargetTask } from "@/game/gameobject/task/move/MoveTargetTask";
import { GatherOreTask } from "@/game/gameobject/task/harvester/GatherOreTask";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { RangeHelper } from "@/game/gameobject/unit/RangeHelper";
import { AUTO_CRUSH_TARGET, autoCrushTargetOf, autoCrushVerdict } from "@/game/gameobject/unit/crush";

/**
 * Retail UnitClass::ReceiveDamage (gamemd.exe 0x737C90) at 0x738583: a damaged
 * computer vehicle that passes the caller's gate (shouldTryAutoCrush) and
 * UnitClass::ShouldCrashIt (shouldAutoCrush) calls SetDestination(attacker, 1)
 * (vtable +0x480) and QueueMission(Move) (vtable +0x1E8), then returns: it
 * drives at the attacker to crush it (RA2YR_ReSource gamemd.exe.c:678823-678834).
 *
 * Retail decides on every hit, with no memory of an earlier crush
 * (out/UnitClass_ReceiveDamage_0x737C90.c:67, :82-102): it first runs
 * TechnoClass::ReceiveDamage 0x701900, whose ValidateAttackTarget 0x7087C0
 * reads the current mission's `Retaliate=` for every house (stock `[Harvest]`,
 * `[Hunt]`, `[Sleep]` say no) and, when it passes, calls
 * Override_Mission(Attack, attacker); then ShouldCrashIt 0x7438F0 measures the
 * attacker anew. This trait computes that verdict (autoCrushVerdict) on every
 * hit:
 * - true, and the live order already drives at this attacker: nothing. The
 *   move goes on; AttackTrait, which hears the hit first, answers it as
 *   opportunity fire beside the move (fire on the move: UnitClass::Update
 *   0x7360C0 fires at the Target every frame with no mission test).
 * - true for another attacker, or with no crush move live: the move is queued
 *   as below.
 * - false while a crush move is live: the Override_Mission(Attack) stands, so
 *   the unit stops to attack and the crush move becomes the saved mission
 *   (AttackTrait.answerRefusedCrushHit, when shouldRetaliate passes).
 * - false with no crush move live: AttackTrait's own answer stands.
 * ceiling: for a unit that is already moving, UnitClass::ReadyToNextMission
 * 0x744270 (c:686956-686966) may hold a mission switch while the unit moves
 * with a target, and its result depends on 0x4D5690, which is not traced
 * (task 5.4zf F3). Here the switch is never held: a queued crush move starts
 * once the running task has cancelled, and an override attack once the crush
 * move has finished its cell step.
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

    [NotifyDamage.onDamage](unit: any, game: any, amount: number, source: any): void {
        const attacker = source?.obj;
        if (!attacker) {
            return;
        }
        this.rangeHelper ??= new RangeHelper(game.map.tileOccupation);
        const crushing = autoCrushTargetOf(unit);
        if (!autoCrushVerdict(unit, attacker, game, this.rangeHelper)) {
            if (crushing !== undefined && unit.healthTrait?.getHitPoints() > 0) {
                unit.attackTrait?.answerRefusedCrushHit(unit, game, amount, source);
            }
            return;
        }
        if (crushing === attacker) {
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
