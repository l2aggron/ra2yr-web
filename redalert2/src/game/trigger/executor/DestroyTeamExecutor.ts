import type { Game } from '@/game/Game';
import { findTeamType } from '@/game/team/reinforcements';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';

/** 0x6F0A70, c:623348-623368. Destruction removes the team from the live list. */
export class DestroyTeamExecutor extends TriggerExecutor {
    execute(game: Game): void {
        const type = findTeamType(game, this.action.params[1]);
        if (!type) return;
        for (const team of [...game.teams]) {
            if (team.type === type) team.destroy();
        }
    }
}
