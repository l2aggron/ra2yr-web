import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { MoveTrait, MoveState } from "@/game/gameobject/trait/MoveTrait";
import { AUTO_CRUSH_TARGET } from "@/game/gameobject/unit/crush";
export class MoveTargetTask extends MoveTask {
    [AUTO_CRUSH_TARGET]?: any;
    private target: any;
    private tilesSinceTargetUpdate: number = 0;
    /** The target was destroyed before the task started: it ends where the unit stands. */
    private targetGone: boolean = false;
    constructor(game: any, target: any) {
        super(game, target.tile, target.onBridge, {
            forceMove: true,
            pathFinderIgnoredBlockers: [target],
        });
        this.target = target;
    }
    /**
     * The same move on the same object, from the object's tile now. An
     * auto-crush move keeps its AUTO_CRUSH_TARGET mark, so the copy an
     * override attack saves (AttackTrait.overrideOrderWithAttack) is a crush
     * move again once the attack is over - retail's saved Move mission with
     * its Destination. UnitOrderTrait.canResume does not list this class:
     * only the crush override duplicates it.
     */
    duplicate(): MoveTargetTask {
        const copy = new MoveTargetTask(this.game, this.target);
        if (this[AUTO_CRUSH_TARGET] !== undefined) {
            copy[AUTO_CRUSH_TARGET] = this[AUTO_CRUSH_TARGET];
        }
        return copy;
    }
    /**
     * A move whose target was destroyed before it started - the crush move an
     * override attack saved, whose attacker died meanwhile - ends on its first
     * tick without planning a path, and the unit stays in its cell. Retail's
     * saved Move mission has a Destination that the target's death clears
     * (task 5.4zf F6: reasoning, not a citation).
     */
    onStart(unit: any): void {
        if (this.target.isDestroyed) {
            this.targetGone = true;
            return;
        }
        super.onStart(unit);
    }
    onEnd(unit: any): void {
        if (!this.targetGone) {
            super.onEnd(unit);
        }
    }
    onTick(unit: any): boolean {
        if (this.targetGone) {
            return true;
        }
        if (!this.isCancelling() &&
            unit.moveTrait.moveState === MoveState.ReachedNextWaypoint &&
            !(this.target.tile === this.targetTile &&
                this.target.onBridge === this.toBridge &&
                this.target.moveTrait.isIdle())) {
            let shouldUpdate = false;
            let waypoint;
            if ((unit.tile === this.targetTile && this.target.tile !== this.targetTile) ||
                this.tilesSinceTargetUpdate++ > 10) {
                shouldUpdate = true;
            }
            if (shouldUpdate) {
                this.tilesSinceTargetUpdate = 0;
                waypoint = this.target.moveTrait.currentWaypoint;
                if (waypoint) {
                    this.updateTarget(waypoint.tile, !!waypoint.onBridge);
                }
                else {
                    this.updateTarget(this.target.tile, this.target.onBridge);
                }
            }
        }
        return super.onTick(unit);
    }
    forceCancel(unit: any): boolean {
        return super.forceCancel(unit);
    }
    getTargetLinesConfig(unit: any): {
        target: any;
        pathNodes: any[];
    } {
        return { target: this.target, pathNodes: [] };
    }
}
