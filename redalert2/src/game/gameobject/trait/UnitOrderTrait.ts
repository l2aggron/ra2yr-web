import { fnv32a } from '@/util/math';
import type { StandingMissionTask } from "@/game/gameobject/task/StandingMission";
import { TaskRunner } from "@/game/gameobject/task/system/TaskRunner";
import { TaskStatus } from "@/game/gameobject/task/system/TaskStatus";
import { NotifyTick } from "@/game/gameobject/trait/interface/NotifyTick";
import { WaitTicksTask } from "@/game/gameobject/task/system/WaitTicksTask";
import { NotifyOwnerChange } from "@/game/gameobject/trait/interface/NotifyOwnerChange";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { NotifyTeleport } from "@/game/gameobject/trait/interface/NotifyTeleport";
import { NotifyOrder } from "@/game/gameobject/trait/interface/NotifyOrder";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { AttackTask } from "@/game/gameobject/task/AttackTask";
import { AttackMoveTask } from "@/game/gameobject/task/move/AttackMoveTask";
import { AttackMoveTargetTask } from "@/game/gameobject/task/move/AttackMoveTargetTask";
import { RescueTask } from "@/game/gameobject/task/RescueTask";
import { HuntTask } from "@/game/gameobject/task/HuntTask";
interface GameObject {
    isSpawned: boolean;
    resetGuardModeToIdle(): void;
    traits: {
        filter(type: any): any[];
    };
    unitOrderTrait: UnitOrderTrait;
}
interface Task {
    getSimulationFields?(): number[];
    isCancelling(): boolean;
    cancel(): void;
    status: TaskStatus;
    cancellable: boolean;
    useChildTargetLines?: boolean;
    children?: Task[];
    getTargetLinesConfig?(gameObject: GameObject): any;
}
function appendTaskFields(task: Task, out: number[]): void {
    if (task.getSimulationFields) out.push(...task.getSimulationFields());
    // A hull turn normally runs as a child of the order that requested it.
    if (task.children) for (const child of task.children) appendTaskFields(child, out);
}
interface Order {
    isValid(): boolean;
    isAllowed(): boolean;
    process(): Task[] | null;
    onAdd(tasks: Task[], queued: boolean): boolean | void;
    orderType: string;
}
interface Waypoint {
    next?: Waypoint;
}
interface WaypointPath {
    waypoints: Waypoint[];
    units: GameObject[];
}
export class UnitOrderTrait implements NotifyTick, NotifyOwnerChange, NotifyTeleport {
    private gameObject: GameObject;
    /** ExitUnit 0x62A4A0 paralysis expires independently of task execution. */
    paralyzedUntil = 0;
    private orders: Order[] = [];
    private queuedOrders = new Set<Order>();
    private tasks: Task[] = [];
    private taskRunner = new TaskRunner();
    private waypointPath?: WaypointPath;
    private currentWaypoint?: Waypoint;
    private targetLinesTask?: Task;
    private targetLinesConfig?: any;
    constructor(gameObject: GameObject) {
        this.gameObject = gameObject;
    }
    [NotifyTick.onTick](gameObject: GameObject, deltaTime: number): void {
        if (!gameObject.isSpawned)
            return;
        const hasTasks = this.hasTasks();
        const currentTask = this.tasks.find(task => !task.isCancelling());
        if (hasTasks) {
            this.taskRunner.tick(this.tasks as any, gameObject);
        }
        if (!gameObject.isSpawned)
            return;
        const orderCount = this.orders.length;
        if (orderCount && (!hasTasks || !currentTask)) {
            let processedOrder = false;
            while (this.orders.length > 0) {
                const order = this.orders[0];
                if (order.isValid() && order.isAllowed()) {
                    const newTasks = order.process();
                    if (newTasks) {
                        if (this.queuedOrders.has(order)) {
                            this.tasks.push(new WaitTicksTask(5) as any);
                            this.tasks.push(CallbackTask.from(new ResetGuard(gameObject)) as any);
                        }
                        this.tasks.push(...newTasks);
                        if (!hasTasks) {
                            this.taskRunner.tick(this.tasks as any, gameObject);
                        }
                    }
                    processedOrder = true;
                }
                this.orders.shift();
                this.queuedOrders.delete(order);
                if (!gameObject.isSpawned)
                    return;
                if (this.waypointPath) {
                    if (this.currentWaypoint) {
                        this.cleanupWaypoint(this.currentWaypoint, this.waypointPath);
                        this.currentWaypoint = this.currentWaypoint.next;
                    }
                    else {
                        this.currentWaypoint = this.waypointPath.waypoints[0];
                    }
                    if (!this.currentWaypoint) {
                        this.cleanupWaypointPath();
                    }
                }
                if (processedOrder)
                    break;
            }
        }
        if (!orderCount && !hasTasks && this.waypointPath && this.currentWaypoint) {
            this.cleanupWaypoint(this.currentWaypoint, this.waypointPath);
            this.cleanupWaypointPath();
        }
        let targetTask = currentTask;
        while (targetTask?.useChildTargetLines) {
            const childTask = targetTask.children?.find(child => !child.isCancelling());
            if (!childTask)
                break;
            targetTask = childTask;
        }
        if (this.targetLinesTask !== targetTask) {
            this.targetLinesTask = targetTask;
            this.targetLinesConfig = targetTask?.getTargetLinesConfig?.(this.gameObject);
        }
    }
    [NotifyOwnerChange.onChange](): void {
        this.clearOrders();
        this.cancelAllTasks();
    }
    [NotifyTeleport.onBeforeTeleport](gameObject: GameObject, gameState: any, fromTile: any, preserveMovement: boolean): void {
        if (fromTile && !preserveMovement) {
            this.clearOrders();
            this.tasks.length = 0;
        }
    }
    addOrder(order: Order, queued = false): void {
        const addResult = order.onAdd(this.tasks, queued);
        if (addResult === false) {
            this.targetLinesTask = undefined;
            return;
        }
        if (!queued) {
            this.clearOrders();
            this.tasks = this.tasks.filter(task => task.status !== TaskStatus.NotStarted);
            this.tasks.forEach(task => task.cancel());
        }
        this.orders.push(order);
        if (queued) {
            this.queuedOrders.add(order);
        }
        this.notifyOrderPush(order.orderType, order);
    }
    /**
     * Tells the object's traits that an order of `orderType` was given. addOrder
     * calls it for every order it queues; an order whose `onAdd` serves itself
     * from the running tasks (MoveOrder retargeting a drive) calls it too.
     */
    notifyOrderPush(orderType: string, order?: any): void {
        this.gameObject.traits
            .filter(NotifyOrder)
            .forEach(trait => {
            trait[NotifyOrder.onPush](this.gameObject, orderType, order);
        });
    }
    clearOrders(): void {
        this.orders.length = 0;
        this.queuedOrders.clear();
        if (this.currentWaypoint && this.waypointPath) {
            this.cleanupWaypoint(this.currentWaypoint, this.waypointPath);
        }
        this.cleanupWaypointPath();
        this.gameObject.resetGuardModeToIdle();
    }
    unmarkNextQueuedOrder(): void {
        if (this.orders.length > 0) {
            this.queuedOrders.delete(this.orders[0]);
        }
    }
    hasTasks(): boolean {
        return this.tasks.length > 0;
    }
    isIdle(): boolean {
        return this.orders.length === 0 && this.tasks.length === 0;
    }
    /**
     * True while the queue holds attacks and nothing else, none of them being
     * cancelled, and no order waits behind them. A pending order — one queued
     * with Shift — is more work, so the queue is not only attacking.
     */
    isOnlyAttacking(): boolean {
        return this.orders.length === 0 &&
            this.tasks.length > 0 &&
            this.tasks.every(task => task instanceof AttackTask && !task.isCancelling());
    }
    /** Action 81 ends only the current standing mission. A standing task has no
     * children or cleanup, so Guard can take effect before the next tick. */
    endStandingMission(task: StandingMissionTask): void {
        if (this.tasks[0] !== task) return;
        this.tasks.shift();
        task.status = TaskStatus.Cancelled;
    }
    getCurrentTask(): Task | undefined {
        return this.tasks[0];
    }
    /** Liberation ends even a running gather and releases its reserved path. */
    stopSlaveWork(): void {
        this.clearOrders();
        const finish = (task: Task) => {
            if (task.status !== TaskStatus.Running && task.status !== TaskStatus.Cancelling) return;
            task.children?.forEach(finish);
            if (task instanceof MoveTask) task.forceCancel(this.gameObject as any);
            else (task as any).onEnd(this.gameObject);
        };
        this.tasks.forEach(finish);
        this.tasks.length = 0;
        this.targetLinesTask = undefined;
        this.targetLinesConfig = undefined;
    }
    cancelAllTasks(): void {
        // Task.cancel leaves a task that has not started in the queue (and
        // throws for a group with children), so a cancel-then-add caller would
        // run the old queued task as well. Drop such tasks, the way addOrder
        // does; one that may not be cancelled stays. In place, because this
        // can run while the task runner walks the same array.
        for (let i = this.tasks.length - 1; i >= 0; i--) {
            const task = this.tasks[i];
            if (task.status === TaskStatus.NotStarted && task.cancellable) {
                this.tasks.splice(i, 1);
            }
        }
        this.tasks.forEach(task => task.cancel());
    }
    addTask(task: Task): void {
        this.tasks.push(task);
    }
    addTasks(...tasks: Task[]): void {
        tasks.forEach(task => this.addTask(task));
    }
    /**
     * Drop a task that has not started yet. A NotStarted group cannot be
     * cancelled (Task.cancel throws when it still has children), so a queued
     * task its owner no longer wants is removed rather than cancelled - the
     * same treatment addOrder gives the queue.
     */
    removeTask(task: Task): void {
        if (task.status !== TaskStatus.NotStarted) {
            throw new Error(`Attempted to remove a task with status ${TaskStatus[task.status]}`);
        }
        const index = this.tasks.indexOf(task);
        if (index !== -1) {
            this.tasks.splice(index, 1);
        }
    }
    addTaskToFront(task: Task): void {
        this.tasks.unshift(task);
    }
    addTaskNext(task: Task): void {
        this.tasks.splice(1, 0, task);
    }
    getTasks(): Task[] {
        return [...this.tasks];
    }
    /**
     * The task classes whose duplicate() restarts the same order after an
     * interruption (a ramp scatter, a crusher's warning). Listed by class, not
     * by the presence of duplicate(): ExitFactoryTask inherits MoveTask's and
     * must not be restarted. An instance method so MoveTask can ask it at run
     * time without importing this module (AttackMoveTask extends MoveTask, so
     * a static import from MoveTask would load it before its base class).
     */
    canResume(task: Task): boolean {
        return task.constructor === MoveTask ||
            task.constructor === AttackTask ||
            task.constructor === AttackMoveTask ||
            task.constructor === AttackMoveTargetTask ||
            task.constructor === HuntTask ||
            task.constructor === RescueTask;
    }
    dispose(): void {
        this.clearOrders();
        this.tasks.length = 0;
        this.gameObject = undefined as any;
    }
    private cleanupWaypointPath(): void {
        if (!this.waypointPath)
            return;
        const unitIndex = this.waypointPath.units.indexOf(this.gameObject);
        if (unitIndex !== -1) {
            this.waypointPath.units.splice(unitIndex, 1);
        }
        if (this.waypointPath.units.length === 0) {
            this.waypointPath.waypoints.forEach(waypoint => {
                waypoint.next = undefined;
            });
            this.waypointPath.waypoints.length = 0;
        }
        this.waypointPath = undefined;
        this.currentWaypoint = undefined;
    }
    private cleanupWaypoint(waypoint: Waypoint, waypointPath: WaypointPath): void {
        const isWaypointInUse = waypointPath.units.find(unit => {
            if (unit === this.gameObject)
                return false;
            const otherCurrentWaypoint = unit.unitOrderTrait.currentWaypoint ??
                unit.unitOrderTrait.waypointPath?.waypoints[0];
            return otherCurrentWaypoint === waypoint;
        });
        const isReferencedAsNext = waypointPath.waypoints.find(wp => wp.next === waypoint);
        if (!isWaypointInUse && !isReferencedAsNext) {
            const waypointIndex = waypointPath.waypoints.indexOf(waypoint);
            if (waypointIndex === -1) {
                throw new Error("Given waypoint not found in waypoint path");
            }
            waypointPath.waypoints.splice(waypointIndex, 1);
        }
    }

    /**
     * SPEC-NET-HASHCOV-2: the order types, the queued count, the task statuses and the
     * waypoint count (-1 with no path). Skipped: targetLinesTask and targetLinesConfig
     * (UI); taskRunner (no state of its own); currentWaypoint (one of the path's waypoints).
     * ceiling: only tasks with getSimulationFields expose more than their status.
     */
    getHash(): number {
        const out: number[] = [this.orders.length];
        for (const order of this.orders) {
            out.push(Number(order.orderType));
        }
        out.push(this.queuedOrders.size, this.tasks.length);
        for (const task of this.tasks) {
            out.push(task.status);
            appendTaskFields(task, out);
        }
        out.push(this.paralyzedUntil, this.waypointPath ? this.waypointPath.waypoints.length : -1);
        return fnv32a(out);
    }
    debugGetState(): { orders: number[]; queuedOrders: number; tasks: number[]; taskFields?: number[][]; waypoints: number; paralyzedUntil: number } {
        const taskFields = this.tasks.map((task) => {
            const fields: number[] = [];
            appendTaskFields(task, fields);
            return fields;
        });
        return {
            orders: this.orders.map((order) => Number(order.orderType)),
            queuedOrders: this.queuedOrders.size,
            tasks: this.tasks.map(task => task.status),
            ...(taskFields.some(fields => fields.length) && { taskFields }),
            paralyzedUntil: this.paralyzedUntil,
            waypoints: this.waypointPath ? this.waypointPath.waypoints.length : -1,
        };
    }
}

export class ResetGuard {
    constructor(private readonly gameObject: any) {}
    run(): void {
        const { gameObject } = this;
        gameObject.resetGuardModeToIdle();
    }
}
