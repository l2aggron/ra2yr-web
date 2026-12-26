import { Mission } from "@/game/type/Mission";
import { Task } from "@/game/gameobject/task/system/Task";
import { TaskStatus } from "./system/TaskStatus";
import { ObjectType } from "@/engine/type/ObjectType";
import { DeployOrder } from "@/game/order/DeployOrder";
import { MoveTask } from "./move/MoveTask";
import { PlantC4Task } from "./PlantC4Task";
import { CaptureBuildingTask } from "./CaptureBuildingTask";
import { GarrisonBuildingTask } from "./GarrisonBuildingTask";

import { isHumanControlled } from "@/game/team/Team";
import { greatestThreat, huntGarrison } from "@/game/team/greatestThreat";
/**
 * Retail Mission::Hunt (0x0F). Infantry 0x51F540 and Unit 0x73EFC0 end in the Foot body
 * 0x4D5350 -> 0x709820 -> GreatestThreat 0x6F8DF0 with flags 0; Aircraft 0x414A80 has its own.
 * The attack runs as a blocking AttackTask child, so the hunt resumes after the target is lost.
 * WHILE the techno is berserk the attack carries `force: true` and keeps a friendly victim
 * (TechnoClass::Update 0x6F9E50, SPEC-BSRK-11).
 */
export class HuntTask extends Task {
    /** Retail Hunt. */
    getMission(): Mission {
        return Mission.Hunt;
    }
    private game: any;
    private nextScanTick: number = Number.NEGATIVE_INFINITY;
    constructor(game: any) {
        super();
        this.game = game;
        this.useChildTargetLines = true;
    }
    /**
     * The same hunt, restarted: what an interruption (an AI unit's override
     * attack on its attacker, a ramp scatter) puts back once it is over, as
     * retail Restore_Mission returns to Mission::Hunt. It rescans at once.
     */
    duplicate(): HuntTask {
        return new HuntTask(this.game);
    }
    cancel(): void {
        // Stop can arrive between acquisition and TaskRunner starting the child.
        if (this.cancellable && this.isRunning()) {
            for (let i = this.children.length - 1; i >= 0; i--) {
                const child = this.children[i];
                if (child.status === TaskStatus.NotStarted && child.cancellable) this.children.splice(i, 1);
            }
        }
        super.cancel();
    }
    onTick(unit: any): boolean {
        if (this.isCancelling()) return true;
        const game = this.game;
        if (this.children.length || game.currentTick < this.nextScanTick) return false;

        const rules = unit.rules;
        const attack = unit.attackTrait;
        const force = !!unit.berserkTrait?.isActive();
        const infantry = unit.type === ObjectType.Infantry;
        const aircraft = unit.type === ObjectType.Aircraft;
        const cadence = () => {
            this.nextScanTick = game.currentTick + Math.trunc(game.rules.missionControl(Mission.Hunt).rate * 900)
                + game.generateRandomInt(0, 2);
        };
        // ceiling: BerserkTrait owns this exact HuntTask until expiry. Keep its
        // forced attack as a child and suppress mission changes until then.
        const deploy = rules?.deploysInto;
        if (unit.type === ObjectType.Vehicle && deploy && game.rules.ai.buildConst.includes(deploy)) {
            if (!force) {
                const order = new DeployOrder(game, false);
                order.sourceObject = unit;
                if (order.isValid() && order.isAllowed()) {
                    for (const task of order.process() ?? []) unit.unitOrderTrait.addTask(task);
                }
            }
            cadence(); // 0x73EFC0, including failed placement (Guard).
            return !force;
        }

        let target, weapon;
        if (aircraft) {
            // Aircraft 0x414A80 bypasses TargetAndEstimateDamage.
            if (unit.ammo === 0) {
                unit.team?.liberateMember(unit);
                cadence();
                return !force;
            }
            if (attack && !attack.isDisabled()) {
                if (!game.isCampaign) ({ target, weapon } = attack.findGreatestThreat(unit, game, 0x40));
                if (!target) ({ target, weapon } = attack.findGreatestThreat(unit, game, 0));
            }
            if (!target) {
                if (force) cadence();
                return !force;
            }
        } else if (!rules?.stupidHunt) {
            // F7: spend the passive targeting timer draw before selection.
            // The port has no timer state to store it in during Hunt.
            game.generateRandomInt(0, 2);
            if (attack && !attack.isDisabled()) {
                ({ target, weapon } = attack.findGreatestThreat(unit, game));
            } else if (!attack && infantry && rules.engineer) {
                target = greatestThreat(unit, game, 0, false, true);
            }
        }

        // ceiling: I3 undeploy animation, human Mirage behaviour and the
        // VehicleThief branch remain outside this pass.
        let next: Task | undefined;
        if (target) {
            const building = target.type === ObjectType.Building;
            if (!force && infantry && building && huntGarrison(unit, target, game)) {
                next = new GarrisonBuildingTask(game, target);
            } else if (!force && infantry && rules.engineer && !unit.c4 && !rules.c4) {
                const capture = new CaptureBuildingTask(game, target);
                if (target.rules.capturable && capture.isAllowed(unit)) next = capture;
            } else if (!force && infantry && (unit.c4 || rules.c4) && building &&
                target.c4ChargeTrait && (!game.areFriendly(target, unit) || target.cabHutTrait)) {
                next = new PlantC4Task(game, target);
            } else if (attack) {
                const shot = attack.createAttackTask(game, target, target.tile, weapon, { force });
                // Infantry and vehicles approach the target while the mission stays Hunt
                // (asm:371816-371834). Only an aircraft swaps Hunt for Attack (asm:38727-38751).
                if (!force && aircraft) next = shot;
                else this.children.push(shot);
            }
            if (next && infantry) Object.assign(next, { huntEntry: true });
        } else if (!force && game.isCampaign && !isHumanControlled(unit.owner, true)) {
            const human = game.getAllPlayers().find((p: any) => !p.isAi && !p.isNeutral && !p.isObserver);
            const tile = human && game.houseProduction?.base(human).tile;
            if (tile) next = new MoveTask(game, tile, false);
        }
        if (next) unit.unitOrderTrait.addTask(next);
        if (!aircraft) cadence();
        return !!next;
    }
}
