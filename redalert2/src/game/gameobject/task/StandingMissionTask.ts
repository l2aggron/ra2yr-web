import { HuntTask } from "@/game/gameobject/task/HuntTask";
import { Task } from "@/game/gameobject/task/system/Task";
import { Mission } from "@/game/type/Mission";

/** The missions a unit holds with no order behind them: nothing ends them but another mission. */
export type StandingMission = Mission.Sleep | Mission.Harmless | Mission.Sticky;

/** What the standing task reads of its unit (Techno satisfies it). */
interface StandingUnit {
    /** The cell the unit stands on: one object per cell, so identity compares hold. */
    tile: unknown;
    unitOrderTrait: { getTasks(): readonly unknown[] };
}

/**
 * Retail Sleep (0), Harmless (23) and Sticky (6) as the mission a map line gives a unit
 * (SPEC-TEAM-70). This engine has no mission layer: the first task of the order queue names the
 * mission (crush.ts `currentMission`), so a mission that stands with no order is a task that
 * never ends on its own.
 * Retail's handlers: MissionClass::AI 0x5B3060 (the switch on +0xAC, c:362043-362216;
 * ReSource names it `ObjectClass_ProcessCloaking`) calls Mission_Sleep (vtable +0x204) for Sleep
 * (the default case, c:362209-362210) and Mission_Harmless (+0x208) for Harmless
 * (c:362161-362162), and both are 0x5B2E10 / 0x5B2E20 for Infantry, Unit and Aircraft
 * (tools/vtable.py): `return 450`, nothing else (c:361809-361819). For Sticky the switch shares
 * the case of Guard and calls Mission_Guard (+0x21C; `case 5: case 6:`, c:362063-362065): a
 * Sticky unit guards, and stock [Sticky] has `Paralyzed=yes`.
 * - `preventOpportunityFire`: on for Sleep and Harmless, whose handlers do not scan and whose
 *   stock sections state `Retaliate=no`; off for Sticky, so its answer to a hit and the scan of
 *   an `OpportunityFire` unit run beside the task (AttackTrait), with `holdGround` - the unit
 *   fires from its cell.
 * - `preventLanding` is off: no standing mission needs the unit in the air.
 * - The task ends WHEN it is cancelled (an order, the Stop, an owner change), WHEN an order
 *   waits in the queue (a Shift order is not processed while a task runs), WHEN another task is
 *   in the queue behind it (a blocking task that never ends would starve it: the ramp scatter of
 *   ExitFactoryTask), and WHEN the unit stands on another cell than at its start. The last is
 *   the scatter: InfantryClass::Scatter 0x51D0D0 ends in QueueMission(Move) (c:239893), which
 *   replaces the mission; here the ScatterTask goes in front of this task (queueScatter), which
 *   sees only that the unit has moved.
 * ceiling: a unit with a task skips the guard scan (AttackTrait.shouldPassiveAcquire), so a
 * Sticky unit that has no `OpportunityFire` picks no target of its own; retail's Mission_Guard
 * does. Upgrade path: the guard scan reads `currentMission` in place of "has no task".
 * ceiling: `NoThreat` of [Harmless] is not read: the target scan still picks a Harmless unit
 * (retail EvaluateTarget refuses it, asm:1311995-1311998). Upgrade path: MissionControlRules.
 * ceiling: a unit with a task does not scatter from a hit, and a vehicle with a task does not
 * scatter from a crush warning (crush.ts scattersFromDamage, scatterContent.ts). That holds for
 * Sleep and Sticky (stock `Scatter=no`) and not for Harmless, whose `Scatter` is yes. Upgrade
 * path: those two gates read the mission's `Scatter` key.
 * ceiling: the cell test also ends the mission after a move that is no scatter (a Magnetron
 * drop on another cell); what retail does to the mission there is unread. A teleport empties the
 * whole queue (UnitOrderTrait onBeforeTeleport), and an owner change is the port's Stop; retail
 * FootClass::SetOwningHouse 0x4DBED0 (c:182866-182905) writes no mission. Upgrade path: a
 * mission field on the unit, once more than the queue must read it.
 * ceiling: nothing wakes a Sleep or Harmless unit but an order, a scatter or a move: the trigger
 * actions 81 "Wakeup self" and 6 "All to Hunt" are not ported. Upgrade path: row 3.2
 * (actions-rest) ends this task when it ports them.
 * ceiling: a Sticky infantryman runs no idle action (IdleActionTrait reads "no task"); retail
 * runs ProcessIdleAction from Mission_Guard, which Sticky shares. Upgrade path: IdleActionTrait
 * reads `currentMission`.
 * A panicked Fraidycat still runs: PanicTrait treats a queue of standing tasks as no Destination.
 */
export class StandingMissionTask extends Task {
    /** The cell of the unit when the task started. */
    private tile: unknown;
    constructor(private readonly mission: StandingMission) {
        super();
        this.preventOpportunityFire = mission !== Mission.Sticky;
        this.preventLanding = false;
    }
    getMission(): Mission {
        return this.mission;
    }
    onStart(unit: StandingUnit): void {
        this.tile = unit.tile;
    }
    onTick(unit: StandingUnit): boolean {
        if (this.isCancelling()) {
            return true;
        }
        const queue = unit.unitOrderTrait;
        // `orders` is a TS-private field of UnitOrderTrait; the task reads it through this
        // structural type, as Team.ts reads MoveTask.targetTile.
        const waiting = (queue as unknown as { orders: readonly unknown[] }).orders.length;
        return waiting > 0 || queue.getTasks().length > 1 || unit.tile !== this.tile;
    }
}

/** What applyMapMission writes of an object (Techno satisfies it). */
interface MapMissionObject {
    guardMode: boolean;
    attackTrait?: unknown;
    unitOrderTrait: { addTask(task: Task): void };
}

/**
 * The mission of a [Units], [Infantry] or [Aircraft] line, given to the object once it is on the
 * map: retail QueueMission (vtable +0x1E8) then NextMission (+0x1EC) after Unlimbo (units
 * c:686370-686372, infantry c:241611-241612, aircraft c:24242-24243), which make the mission the
 * current one at frame 0. `mission` is findMission of the line's field; QueueMission 0x5B35E0
 * ignores -1 (c:362265), and so does this.
 * - Sleep, Harmless, Sticky: a StandingMissionTask.
 * - Hunt: a HuntTask, WHEN the object has a weapon (an AttackTrait).
 * - Area Guard: `guardMode` on, the port's Area Guard (GuardAreaOrder sets the same flag).
 * - Guard: nothing; a unit with no task is on Guard.
 * ceiling: Hunt on an object with no weapon is left as Guard. Retail runs Mission_Hunt on it:
 * UnitClass 0x73EFC0 deploys a unit whose DeploysInto is a construction yard
 * (c:683606-683636). Upgrade path: the deploy branch in HuntTask.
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
            if (obj.attackTrait) {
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
