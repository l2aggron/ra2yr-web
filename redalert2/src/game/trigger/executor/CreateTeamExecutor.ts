import type { Game } from '@/game/Game';
import { createTeam } from '@/game/team/Team';
import { findTeamType } from '@/game/team/reinforcements';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';

export class CreateTeamExecutor extends TriggerExecutor {
    execute(game: Game): void {
        const id = this.action.params[1];
        const type = findTeamType(game, id);
        if (!type) {
            console.warn(`${this.getDebugName()} Unknown TeamType "${id}"`);
            return;
        }
        createTeam(game, type, undefined, true);
    }
}
