import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import { resolveWaypointSoundTarget } from '@/game/trigger/waypointSoundTarget';
/** Trigger action 99 (Play Sound At): sound P2 at waypoint P7 (SPEC-TRIGSND-6, -7). */
export class PlaySoundFxAtExecutor extends TriggerExecutor {
    execute(game: Game): void {
        const soundIndex = this.action.params[1];
        const waypoint = this.action.params[6];
        const tile = game.map.getTileAtWaypoint(waypoint);
        if (tile) {
            game.events.dispatch(new TriggerSoundFxEvent(soundIndex, tile, resolveWaypointSoundTarget(game.map, tile)));
        }
        else {
            console.warn(`No valid location found for waypoint ${waypoint}. ` +
                `Skipping action ${this.getDebugName()}.`);
        }
    }
}
