import { TaskStatus } from "./TaskStatus";
import { Mission } from "@/game/type/Mission";
export class Task {
    public status: TaskStatus;
    public children: Task[];
    public cancellable: boolean;
    public useChildTargetLines: boolean;
    public blocking: boolean;
    public waitingForChildrenToFinish: boolean;
    public preventOpportunityFire: boolean;
    public preventLanding: boolean;
    public isAttackMove: boolean;
    constructor() {
        this.status = TaskStatus.NotStarted;
        this.children = [];
        this.cancellable = true;
        this.useChildTargetLines = false;
        this.blocking = true;
        this.waitingForChildrenToFinish = false;
        this.preventOpportunityFire = true;
        this.preventLanding = true;
        this.isAttackMove = false;
    }
    isRunning(): boolean {
        return this.status === TaskStatus.Running;
    }
    isCancelling(): boolean {
        return this.status === TaskStatus.Cancelling;
    }
    setCancellable(value: boolean): this {
        this.cancellable = value;
        return this;
    }
    setBlocking(value: boolean): this {
        this.blocking = value;
        return this;
    }
    onStart(object: any): void { }
    onEnd(object: any): void { }
    cancel(): void {
        if (this.cancellable) {
            if (this.status === TaskStatus.Running) {
                this.status = TaskStatus.Cancelling;
                if (this.children.length) {
                    this.children.forEach(child => child.cancel());
                }
            }
            else if (this.status === TaskStatus.NotStarted &&
                this.children.length) {
                this.status = TaskStatus.Cancelled;
                throw new Error("Should't have any children before starting a task");
            }
        }
    }
    getTargetLinesConfig(object: any): any { }
    /**
     * The retail mission (FootClass CurrentMission) this order stands for.
     * This engine has no mission layer, so each task reports its own; a task
     * that wraps a child reports its own mission, not the child's. An order
     * with no retail counterpart of its own stands for Guard, the mission a
     * unit returns to between orders.
     */
    getMission(): Mission {
        return Mission.Guard;
    }
}
