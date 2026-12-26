import { StandingMissionTask } from '@/game/gameobject/task/StandingMission';
import { Mission } from '@/game/type/Mission';
import { TriggerExecutor } from '../TriggerExecutor';

/** 0x6E01C0. The manager gives all triggers on a tag the same current holders. */
export class WakeupSelfExecutor extends TriggerExecutor {
    execute(_game: unknown, targets: any[]): void {
        const units = targets.filter(obj => obj.unitOrderTrait).sort((a, b) => a.id - b.id);
        for (const obj of units) {
            if (obj.isBuilding() || obj.isDestroyed || !obj.isSpawned || !obj.healthTrait.health) continue;
            const queue = obj.unitOrderTrait;
            const task = queue.getCurrentTask();
            if (!(task instanceof StandingMissionTask)) continue;
            if (task.getMission() !== Mission.Sleep && task.getMission() !== Mission.Harmless) continue;
            queue.endStandingMission(task);
            obj.guardMode = false;
        }
    }
}
