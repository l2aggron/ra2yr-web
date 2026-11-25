import { describe, expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';

// cancelAllTasks drops queued tasks that may be cancelled and leaves the
// rest: Task.cancel throws for a NotStarted group with children, so a
// non-cancellable group (unplace pack group, airstrike flight) must stay.
describe('UnitOrderTrait.cancelAllTasks', () => {
    test('cancels the running task, keeps a non-cancellable group, drops a cancellable queued task', () => {
        const trait = new UnitOrderTrait({} as any);
        const running = new Task();
        running.status = TaskStatus.Running;
        const group = new Task().setCancellable(false);
        group.children.push(new Task());
        const queued = new Task();
        trait.addTasks(running, group, queued);

        expect(() => trait.cancelAllTasks()).not.toThrow();

        expect(running.status).toBe(TaskStatus.Cancelling);
        expect(trait.tasks).toContain(group);
        expect(group.status).toBe(TaskStatus.NotStarted);
        expect(group.children.length).toBe(1);
        expect(trait.tasks).not.toContain(queued);
        expect(trait.tasks.length).toBe(2);
    });
});
