import type { Game } from '@/game/Game';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';

export class FlashTeamExecutor extends TriggerExecutor {
    execute(game: Game): void {
        const type = game.teamData?.findTeamType(this.action.params[1]);
        if (!type) {
            return;
        }
        // FlashAllInstances (0x6F1F30) replaces even a longer running flash.
        for (const team of game.teams) {
            if (team.type === type) {
                for (const member of team.members) {
                    member.flashTicks = this.action.params[6];
                }
            }
        }
    }
}
