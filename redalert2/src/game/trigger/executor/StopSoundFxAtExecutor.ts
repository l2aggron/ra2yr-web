import { TriggerStopSoundFxEvent } from '@/game/event/TriggerStopSoundFxEvent';
import { TriggerExecutor } from '@/game/trigger/TriggerExecutor';
import { resolveWaypointSoundTarget } from '@/game/trigger/waypointSoundTarget';
/**
 * Trigger action 116 (Stop Sounds At): stops the action-99 sounds at waypoint P7
 * (SPEC-TRIGSND-2, -3). P2 is ignored, as in retail 0x6E1980; stock maps write the
 * waypoint's index there.
 */
export class StopSoundFxAtExecutor extends TriggerExecutor {
    execute(context: any) {
        const waypoint = this.action.params[6];
        const tile = context.map.getTileAtWaypoint(waypoint);
        if (tile) {
            const { worldPos, object } = resolveWaypointSoundTarget(context.map, tile);
            context.events.dispatch(new TriggerStopSoundFxEvent(tile, worldPos, object));
        }
        else {
            console.warn(`No valid location found for waypoint ${waypoint}. ` +
                `Skipping action ${this.getDebugName()}.`);
        }
    }
}
