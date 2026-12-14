import { NotifyTick } from './interface/NotifyTick';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';

import { fnv32a } from '@/util/math';
// Berserk state from Psychedelic warheads (Chaos Drone gas): retail
// TechnoClass::Berzerk (+0x298). The unit stops taking orders and runs
// Mission::Hunt, whose scan ignores alliances while the state lasts
// (AttackTrait.findGreatestThreat, HuntTask).
export class BerserkTrait implements NotifyTick {
    private gameObject: any;
    private remainingTicks: number = 0;
    private huntTask?: HuntTask;
    constructor(gameObject: any) {
        this.gameObject = gameObject;
    }
    isActive(): boolean {
        return this.remainingTicks > 0;
    }
    /** Frames of berserk left - retail TechnoClass::BerzerkDurationLeft (+0x29C). */
    getRemainingTicks(): number {
        return this.remainingTicks;
    }
    /**
     * Retail TechnoClass::ReceiveDamage 0x701900, the Psychedelic branch:
     * `this->BerzerkDurationLeft = *pDamage` - the new hit OVERWRITES whatever
     * was left, up or down, so a second weaker hit shortens the berserk. The
     * target reset and the Hunt order sit behind `if (!this->Berzerk)` and
     * therefore fire only on the rising edge: loc_701DA0 does SetTarget(0)
     * (vtable +0x3C8) and QueueMission(Hunt 0x0F) (vtable +0x1E8) for every
     * owner, human included.
     */
    refresh(durationTicks: number, game: any): void {
        if (durationTicks <= 0)
            return;
        const wasActive = this.isActive();
        this.remainingTicks = Math.floor(durationTicks);
        if (!wasActive && this.gameObject) {
            this.startHunt(this.gameObject, game);
        }
    }
    [NotifyTick.onTick](obj: any, game: any): void {
        if (!this.remainingTicks)
            return;
        this.remainingTicks--;
        if (!this.remainingTicks) {
            this.restoreControl(obj, game);
            return;
        }
        if (obj.isDestroyed || !obj.isSpawned)
            return;
        const orderTrait = obj.unitOrderTrait;
        if (!orderTrait)
            return;
        // Swallow any player/AI-issued orders while berserk. A direct order
        // cancels the running tasks the moment it is added
        // (UnitOrderTrait.addOrder), so a cancelled hunt is re-issued here.
        orderTrait.clearOrders();
        const tasks = orderTrait.getTasks();
        const hunt = this.huntTask;
        if (!hunt || hunt.isCancelling() || !tasks.includes(hunt)) {
            this.startHunt(obj, game);
            return;
        }
        for (const task of tasks) {
            if (task !== hunt && !task.isCancelling()) {
                this.dropTask(orderTrait, task);
            }
        }
    }
    /** Clear the order queue and the target, then queue one HuntTask - retail SetTarget(0) + QueueMission(Hunt). */
    private startHunt(obj: any, game: any): void {
        const orderTrait = obj.unitOrderTrait;
        if (!orderTrait)
            return;
        orderTrait.clearOrders();
        // A task that never started cannot be cancelled (Task.cancel leaves it
        // NotStarted), so it is removed, as UnitOrderTrait.addOrder does - unless
        // it may not be cancelled at all (setCancellable(false)): that one
        // stays and runs first.
        for (const task of orderTrait.getTasks()) {
            if (task.status === TaskStatus.NotStarted && task.cancellable) {
                orderTrait.removeTask(task);
            }
        }
        orderTrait.cancelAllTasks();
        this.clearTarget(obj, game);
        this.huntTask = new HuntTask(game);
        orderTrait.addTask(this.huntTask);
    }
    /** Remove or cancel `task`; one that may not be cancelled is left to run. */
    private dropTask(orderTrait: any, task: any): void {
        if (!task.cancellable) {
            return;
        }
        if (task.status === TaskStatus.NotStarted) {
            orderTrait.removeTask(task);
        }
        else {
            task.cancel();
        }
    }
    /** Retail TechnoClass::SetTarget(NULL) (vtable +0x3C8). */
    private clearTarget(obj: any, game: any): void {
        const attackTrait = obj.attackTrait;
        if (!attackTrait)
            return;
        attackTrait.cancelOpportunityFire();
        attackTrait.setCurrentTarget(obj, undefined, game);
    }
    /**
     * Retail TechnoClass::Update 0x6F9E50:62-73: `Berzerk = 0; SetTarget(0);
     * QueueMission(Owner->IsHumanPlayer ? Guard : Hunt)` (HouseClass+0x1EC).
     * A house that is not human - AI or neutral - hunts again, now with the
     * ordinary alliance filter; a human's unit is left on plain guard, where
     * it stands.
     */
    private restoreControl(obj: any, game: any): void {
        this.remainingTicks = 0;
        const orderTrait = obj.unitOrderTrait;
        const hunt = this.huntTask;
        this.huntTask = undefined;
        if (hunt && orderTrait?.getTasks().includes(hunt) && !hunt.isCancelling()) {
            this.dropTask(orderTrait, hunt);
        }
        this.clearTarget(obj, game);
        if (obj.isDestroyed || !obj.isSpawned || !orderTrait)
            return;
        const isHuman = !obj.owner.isAi && !obj.owner.isNeutral;
        // An interruption earlier in this frame (a ramp scatter, an override)
        // may have queued an unstarted duplicate of the berserk hunt.
        const queuedHunts = orderTrait.getTasks().filter((task: any) =>
            task instanceof HuntTask && task.status === TaskStatus.NotStarted);
        if (isHuman) {
            obj.guardMode = false;
            for (const task of queuedHunts) {
                this.dropTask(orderTrait, task);
            }
        }
        else if (!queuedHunts.length) {
            orderTrait.addTask(new HuntTask(game));
        }
    }
    dispose(): void {
        this.huntTask = undefined;
        this.gameObject = undefined;
    }
    /**
     * SPEC-NET-HASHCOV-6, in debugGetState key order.
     * ceiling: the hunt task folds as present only; the unit's order queue (UnitOrderTrait)
     * folds its status. Upgrade path: a getHash per task class.
     */
    getHash(): number {
        return fnv32a([this.remainingTicks, this.huntTask ? 1 : 0]);
    }
    debugGetState(): { remainingTicks: number; huntTask: boolean } {
        return { remainingTicks: this.remainingTicks, huntTask: !!this.huntTask };
    }
}
