import { TriggerActionType } from '@/data/map/trigger/TriggerActionType';
import type { Game } from '@/game/Game';
import { findTeamType, reinforce } from '@/game/team/reinforcements';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';

export class ReinforcementExecutor extends TriggerExecutor {
    execute(game: Game): void {
        const id = this.action.params[1];
        const type = findTeamType(game, id);
        if (!type) {
            console.warn(`${this.getDebugName()} Unknown TeamType "${id}"`);
            return;
        }
        const atWaypoint = this.action.type === TriggerActionType.ReinforcementAtWaypoint;
        if (atWaypoint && !(this.action.params[6] >= 0)) return;
        reinforce(game, type, atWaypoint ? this.action.params[6] : undefined);
    }
}
